/**
 * Security Checker (AI + Static)
 *
 * Checks the plan for common security issues:
 * - Hardcoded secrets/API keys
 * - SQL injection risks
 * - XSS vulnerabilities
 * - Missing authentication/authorization
 * - Insecure data handling
 *
 * Uses a hybrid approach: static pattern matching + AI analysis.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';
import { messageCompletionWithUsage } from '../../../providers/anthropic.js';
import { trackApiCall } from '../../costTracker.js';

// Patterns that indicate potential security issues
const SECURITY_PATTERNS = {
  hardcodedSecrets: [
    /api[_-]?key\s*[:=]\s*['"][^'"]{10,}['"]/gi,
    /secret\s*[:=]\s*['"][^'"]{10,}['"]/gi,
    /password\s*[:=]\s*['"][^'"]+['"]/gi,
    /token\s*[:=]\s*['"][^'"]{20,}['"]/gi,
    /auth[_-]?token\s*[:=]\s*['"][^'"]+['"]/gi,
    /private[_-]?key\s*[:=]\s*['"][^'"]+['"]/gi,
    /aws[_-]?access/gi,
    /stripe[_-]?key/gi,
  ],
  sqlInjection: [
    /\$\{.*\}.*(?:SELECT|INSERT|UPDATE|DELETE|DROP)/gi,
    /`.*\$\{.*\}.*(?:SELECT|INSERT|UPDATE|DELETE|DROP)/gi,
    /query\s*\(\s*['"`].*\+/gi,
    /execute\s*\(\s*['"`].*\+/gi,
  ],
  xss: [
    /innerHTML\s*=/gi,
    /dangerouslySetInnerHTML/gi,
    /document\.write/gi,
    /eval\s*\(/gi,
  ],
  insecureAuth: [
    /localStorage\.setItem\s*\(\s*['"]token/gi,
    /localStorage\.setItem\s*\(\s*['"]auth/gi,
    /password.*plain/gi,
    /md5\s*\(/gi,
  ],
};

const CHECKER_PROMPT = `You are a security auditor reviewing an implementation plan. Check for security issues.

FOCUS ON:
1. Authentication/authorization gaps - is auth being implemented properly?
2. Data validation - is input being validated at API boundaries?
3. Secrets management - are secrets being hardcoded or properly managed?
4. SQL/NoSQL injection - are queries parameterized?
5. XSS risks - is user input being sanitized before rendering?
6. CSRF protection - are forms protected?
7. Sensitive data exposure - is PII being handled properly?

OUTPUT FORMAT (JSON only):
{
  "issues": [
    {
      "severity": "error" | "warning",
      "type": "hardcoded-secret" | "injection" | "xss" | "auth-gap" | "data-exposure" | "other",
      "message": "description of the security issue",
      "file": "affected file if known",
      "fix": "how to fix it"
    }
  ],
  "riskLevel": "low" | "medium" | "high",
  "analysis": "brief security assessment"
}

If no issues found, return:
{
  "issues": [],
  "riskLevel": "low",
  "analysis": "No obvious security issues detected"
}`;

export const securityChecker: MicroAgent = {
  name: 'security-checker',
  description: 'Checks for security vulnerabilities in the plan',
  type: 'ai',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const { plan } = context;
    const issues: MicroAgentIssue[] = [];

    // Step 1: Static pattern matching on plan text
    const staticIssues = runStaticChecks(plan.rawText);
    issues.push(...staticIssues);

    // Step 2: AI-powered analysis for deeper issues
    try {
      const aiIssues = await runAICheck(context);
      issues.push(...aiIssues);
    } catch (error) {
      console.error('security-checker AI analysis failed:', error);
      // Continue with static results only
    }

    return issues;
  },
};

/**
 * Run static pattern matching checks
 */
function runStaticChecks(planText: string): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];

  // Check for hardcoded secrets
  for (const pattern of SECURITY_PATTERNS.hardcodedSecrets) {
    pattern.lastIndex = 0;
    if (pattern.test(planText)) {
      issues.push({
        agent: 'security-checker',
        severity: 'error',
        category: 'security',
        message: 'Plan may include hardcoded secrets or API keys',
        fix: 'Use environment variables for secrets. Never commit secrets to code.',
        context: { pattern: pattern.source, type: 'hardcoded-secret' },
      });
      break; // One issue is enough for this category
    }
  }

  // Check for SQL injection risks
  for (const pattern of SECURITY_PATTERNS.sqlInjection) {
    pattern.lastIndex = 0;
    if (pattern.test(planText)) {
      issues.push({
        agent: 'security-checker',
        severity: 'error',
        category: 'security',
        message: 'Plan may include SQL injection vulnerabilities',
        fix: 'Use parameterized queries or an ORM. Never concatenate user input into SQL.',
        context: { pattern: pattern.source, type: 'sql-injection' },
      });
      break;
    }
  }

  // Check for XSS risks
  for (const pattern of SECURITY_PATTERNS.xss) {
    pattern.lastIndex = 0;
    if (pattern.test(planText)) {
      issues.push({
        agent: 'security-checker',
        severity: 'warning',
        category: 'security',
        message: 'Plan may include XSS vulnerabilities (innerHTML, eval, etc.)',
        fix: 'Sanitize user input before rendering. Avoid innerHTML and eval.',
        context: { pattern: pattern.source, type: 'xss' },
      });
      break;
    }
  }

  // Check for insecure auth patterns
  for (const pattern of SECURITY_PATTERNS.insecureAuth) {
    pattern.lastIndex = 0;
    if (pattern.test(planText)) {
      issues.push({
        agent: 'security-checker',
        severity: 'warning',
        category: 'security',
        message: 'Plan may include insecure authentication patterns',
        fix: 'Use httpOnly cookies for tokens. Use bcrypt for password hashing.',
        context: { pattern: pattern.source, type: 'insecure-auth' },
      });
      break;
    }
  }

  // Check for .env files being created without .gitignore mention
  if (
    planText.toLowerCase().includes('.env') &&
    !planText.toLowerCase().includes('.gitignore')
  ) {
    issues.push({
      agent: 'security-checker',
      severity: 'warning',
      category: 'security',
      message: 'Plan creates .env file but may not update .gitignore',
      fix: 'Ensure .env is added to .gitignore to prevent committing secrets',
      context: { type: 'env-exposure' },
    });
  }

  return issues;
}

/**
 * Run AI-powered security analysis
 */
async function runAICheck(context: ValidationContext): Promise<MicroAgentIssue[]> {
  const { plan, brief } = context;

  // Build context for AI
  const analysisPrompt = buildSecurityPrompt(plan, brief);

  const response = await messageCompletionWithUsage(
    CHECKER_PROMPT + '\n\nRespond with JSON only.',
    analysisPrompt,
    'opus-4.5'
  );

  trackApiCall(response, 'micro-agent/security-checker');

  // Parse response
  const result = JSON.parse(response.content);
  const issues: MicroAgentIssue[] = [];

  if (result.issues && Array.isArray(result.issues)) {
    for (const issue of result.issues) {
      issues.push({
        agent: 'security-checker',
        severity: issue.severity === 'error' ? 'error' : 'warning',
        category: 'security',
        message: issue.message,
        file: issue.file,
        fix: issue.fix,
        context: {
          type: issue.type,
          riskLevel: result.riskLevel,
        },
      });
    }
  }

  return issues;
}

/**
 * Build the security analysis prompt
 */
function buildSecurityPrompt(
  plan: ValidationContext['plan'],
  brief: string
): string {
  const lines: string[] = [];

  lines.push('## BRIEF (what is being built):');
  lines.push(brief.slice(0, 1000));
  lines.push('');

  lines.push('## PLAN TO ANALYZE FOR SECURITY:');
  lines.push('');
  lines.push(`Title: ${plan.title}`);
  lines.push(`Files: ${plan.files.length}`);
  lines.push('');

  // List files being created/modified
  lines.push('### Files:');
  for (const file of plan.files) {
    lines.push(`  - [${file.action.toUpperCase()}] ${file.path}`);
  }
  lines.push('');

  // Include phase descriptions for context
  lines.push('### Implementation Steps:');
  for (const phase of plan.phases) {
    lines.push(`\nPhase ${phase.number}: ${phase.name}`);
    phase.steps.slice(0, 5).forEach((s) => lines.push(`  - ${s.slice(0, 150)}`));
  }
  lines.push('');

  lines.push('### Check for:');
  lines.push('1. Are API endpoints protected with authentication?');
  lines.push('2. Is user input validated before use?');
  lines.push('3. Are database queries parameterized?');
  lines.push('4. Is sensitive data (passwords, tokens) handled securely?');
  lines.push('5. Are there any obvious security gaps?');

  return lines.join('\n');
}
