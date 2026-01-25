/**
 * Context File Generator
 *
 * Generates a .claude-context.md file that Claude Code reads automatically.
 * Contains codebase rules, naming conventions, existing resources, and constraints.
 *
 * Usage:
 *   POST /api/context/generate { projectRoot: "/path/to/project" }
 *
 * Creates:
 *   /path/to/project/.claude-context.md
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { analyzeCodebase, CodebaseAnalysis } from './codebaseAnalyzer.js';

export interface ContextGeneratorOptions {
  projectRoot: string;
  includeExamples?: boolean;      // Include code examples (default: true)
  includeDriftRules?: boolean;    // Include drift prevention rules (default: true)
  customRules?: string[];         // Additional custom rules to include
  forceRefresh?: boolean;         // Force fresh analysis (default: false)
  planText?: string;              // Optional plan to include for execution
  planTitle?: string;             // Optional title for the plan section
}

export interface GeneratedContext {
  filePath: string;
  content: string;
  analysis: CodebaseAnalysis;
  generatedAt: string;
}

/**
 * Generate the .claude-context.md file for a project
 */
export async function generateContextFile(
  options: ContextGeneratorOptions
): Promise<GeneratedContext> {
  const {
    projectRoot,
    includeExamples = true,
    includeDriftRules = true,
    customRules = [],
    forceRefresh = false,
    planText,
    planTitle,
  } = options;

  // Analyze the codebase
  const analysis = await analyzeCodebase(projectRoot, {
    forceRefresh,
    timeout: 15000, // Give it more time for context generation
  });

  // Generate the markdown content
  const content = generateContextMarkdown(analysis, {
    includeExamples,
    includeDriftRules,
    customRules,
    planText,
    planTitle,
  });

  // Write to file
  const filePath = path.join(projectRoot, '.claude-context.md');
  await fs.writeFile(filePath, content, 'utf-8');

  return {
    filePath,
    content,
    analysis,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Generate the markdown content for the context file
 */
function generateContextMarkdown(
  analysis: CodebaseAnalysis,
  options: {
    includeExamples: boolean;
    includeDriftRules: boolean;
    customRules: string[];
    planText?: string;
    planTitle?: string;
  }
): string {
  const sections: string[] = [];

  // Header - different if plan is included
  if (options.planText) {
    sections.push(`# Execution Context for Claude Code

> **Auto-generated** on ${new Date().toISOString()}
> This file contains the plan to execute AND codebase rules to follow.
> **IMPORTANT**: Execute the plan below while following all rules in this file.

---`);
  } else {
    sections.push(`# Project Context for Claude

> **Auto-generated** on ${new Date().toISOString()}
> This file helps Claude understand this codebase. Do not edit manually.
> Regenerate with: \`POST /api/context/generate\`

---`);
  }

  // If plan is included, put it FIRST (most important)
  if (options.planText) {
    sections.push(generatePlanSection(options.planText, options.planTitle));
  }

  // Tech Stack
  sections.push(generateTechStackSection(analysis));

  // Naming Conventions (Critical)
  sections.push(generateNamingSection(analysis, options.includeExamples));

  // Existing Resources (Critical)
  sections.push(generateResourcesSection(analysis));

  // Project Structure
  sections.push(generateStructureSection(analysis));

  // Code Style
  sections.push(generateCodeStyleSection(analysis));

  // Drift Prevention Rules
  if (options.includeDriftRules) {
    sections.push(generateDriftRulesSection(analysis));
  }

  // Custom Rules
  if (options.customRules.length > 0) {
    sections.push(generateCustomRulesSection(options.customRules));
  }

  // Warnings
  if (analysis.warnings.length > 0) {
    sections.push(generateWarningsSection(analysis));
  }

  return sections.join('\n\n');
}

/**
 * Generate the plan section for the context file
 */
function generatePlanSection(planText: string, planTitle?: string): string {
  const title = planTitle || 'Implementation Plan';

  return `## 🎯 ${title}

**EXECUTE THIS PLAN** while following all the rules below.

---

${planText}

---

**END OF PLAN** - Now follow the codebase rules below while implementing.`;
}

function generateTechStackSection(analysis: CodebaseAnalysis): string {
  if (analysis.techStack.length === 0) {
    return `## Tech Stack

No specific technologies detected.`;
  }

  const techList = analysis.techStack.map(tech => {
    const descriptions: Record<string, string> = {
      'node': 'Node.js runtime',
      'typescript': 'TypeScript for type safety',
      'react': 'React for UI components',
      'vue': 'Vue.js framework',
      'express': 'Express.js server',
      'fastify': 'Fastify server',
      'nextjs': 'Next.js framework',
      'prisma': 'Prisma ORM for database',
      'tailwind': 'Tailwind CSS for styling',
      'vite': 'Vite for bundling',
      'python': 'Python',
      'go': 'Go',
      'rust': 'Rust',
    };
    return `- **${tech}**: ${descriptions[tech] || tech}`;
  }).join('\n');

  return `## Tech Stack

${techList}`;
}

function generateNamingSection(analysis: CodebaseAnalysis, includeExamples: boolean): string {
  const { namingPatterns } = analysis;

  let section = `## Naming Conventions

**CRITICAL: Follow these patterns exactly.**

| Type | Pattern | Example |
|------|---------|---------|
| Files | ${namingPatterns.files} | ${getPatternExample(namingPatterns.files, 'file')} |
| Folders | ${namingPatterns.folders} | ${getPatternExample(namingPatterns.folders, 'folder')} |
| Components | ${namingPatterns.components} | ${getPatternExample(namingPatterns.components, 'component')} |
| Functions | ${namingPatterns.functions} | ${getPatternExample(namingPatterns.functions, 'function')} |`;

  if (includeExamples) {
    section += `

### Naming Rules

1. **Files**: Use \`${namingPatterns.files}\` for all new files
   - Correct: \`${getPatternExample(namingPatterns.files, 'file')}\`
   - Wrong: \`${getWrongExample(namingPatterns.files, 'file')}\`

2. **Components**: Use \`${namingPatterns.components}\` for React/Vue components
   - Correct: \`${getPatternExample(namingPatterns.components, 'component')}\`
   - Wrong: \`${getWrongExample(namingPatterns.components, 'component')}\`

3. **Functions**: Use \`${namingPatterns.functions}\` for function names
   - Correct: \`${getPatternExample(namingPatterns.functions, 'function')}\`
   - Wrong: \`${getWrongExample(namingPatterns.functions, 'function')}\``;
  }

  return section;
}

function getPatternExample(pattern: string, type: 'file' | 'folder' | 'component' | 'function'): string {
  const examples: Record<string, Record<string, string>> = {
    'kebab-case': {
      file: 'user-service.ts',
      folder: 'user-management',
      component: 'user-card.tsx',
      function: 'get-user-data',
    },
    'camelCase': {
      file: 'userService.ts',
      folder: 'userManagement',
      component: 'userCard.tsx',
      function: 'getUserData',
    },
    'PascalCase': {
      file: 'UserService.ts',
      folder: 'UserManagement',
      component: 'UserCard.tsx',
      function: 'GetUserData',
    },
    'snake_case': {
      file: 'user_service.ts',
      folder: 'user_management',
      component: 'user_card.tsx',
      function: 'get_user_data',
    },
    'unknown': {
      file: 'example.ts',
      folder: 'example',
      component: 'Example.tsx',
      function: 'example',
    },
  };

  return examples[pattern]?.[type] || 'example';
}

function getWrongExample(pattern: string, type: 'file' | 'folder' | 'component' | 'function'): string {
  // Return an example in a DIFFERENT pattern
  const wrongPatterns: Record<string, string> = {
    'kebab-case': 'PascalCase',
    'camelCase': 'kebab-case',
    'PascalCase': 'kebab-case',
    'snake_case': 'camelCase',
    'unknown': 'kebab-case',
  };

  const wrongPattern = wrongPatterns[pattern] || 'camelCase';
  return getPatternExample(wrongPattern, type);
}

function generateResourcesSection(analysis: CodebaseAnalysis): string {
  const hasServices = analysis.existingServices.length > 0;
  const hasComponents = analysis.existingComponents.length > 0;
  const hasUtils = analysis.existingUtils.length > 0;

  if (!hasServices && !hasComponents && !hasUtils) {
    return `## Existing Resources

No services, components, or utilities detected yet. You may create new ones following the naming conventions above.`;
  }

  let section = `## Existing Resources

**CRITICAL: Check these before creating new files. Do not duplicate.**

`;

  if (hasServices) {
    section += `### Services
${analysis.existingServices.map(s => `- \`${s}\``).join('\n')}

`;
  }

  if (hasComponents) {
    section += `### Components
${analysis.existingComponents.map(c => `- \`${c}\``).join('\n')}

`;
  }

  if (hasUtils) {
    section += `### Utilities
${analysis.existingUtils.map(u => `- \`${u}\``).join('\n')}

`;
  }

  section += `
**Before creating a new service/component/utility:**
1. Check if one already exists above
2. Consider extending existing code instead of creating new
3. If you must create new, follow the naming conventions`;

  return section;
}

function generateStructureSection(analysis: CodebaseAnalysis): string {
  const folders = analysis.folderStructure;

  if (folders.length === 0) {
    return `## Project Structure

No folder structure detected.`;
  }

  // Infer folder purposes
  const folderDescriptions: Record<string, string> = {
    'src': 'Source code',
    'lib': 'Library code',
    'components': 'UI components',
    'services': 'Business logic services',
    'utils': 'Utility functions',
    'helpers': 'Helper functions',
    'hooks': 'React hooks',
    'api': 'API routes/handlers',
    'routes': 'Route definitions',
    'models': 'Data models',
    'types': 'Type definitions',
    'interfaces': 'Interface definitions',
    'tests': 'Test files',
    '__tests__': 'Test files',
    'test': 'Test files',
    'config': 'Configuration',
    'public': 'Static assets',
    'assets': 'Media assets',
    'styles': 'CSS/styles',
    'pages': 'Page components',
    'views': 'View components',
    'layouts': 'Layout components',
    'middleware': 'Middleware',
    'store': 'State management',
    'context': 'React context',
    'constants': 'Constants',
    'data': 'Data files',
    'scripts': 'Build/utility scripts',
    'docs': 'Documentation',
    'backend': 'Backend code',
    'frontend': 'Frontend code',
    'server': 'Server code',
    'client': 'Client code',
  };

  const folderList = folders.map(f => {
    const desc = folderDescriptions[f.toLowerCase()] || 'Project folder';
    return `- \`${f}/\` - ${desc}`;
  }).join('\n');

  return `## Project Structure

\`\`\`
${analysis.projectRoot}/
${folders.map(f => `├── ${f}/`).join('\n')}
\`\`\`

### Folder Purposes
${folderList}

**Place new files in the appropriate folder based on their purpose.**`;
}

function generateCodeStyleSection(analysis: CodebaseAnalysis): string {
  return `## Code Style

- **Pattern**: ${analysis.codeStyle || 'Not detected'}
- **Uses Classes**: ${analysis.usesClasses ? 'Yes' : 'No'}
- **Uses Functions**: ${analysis.usesFunctions ? 'Yes' : 'No'}
- **TypeScript**: ${analysis.hasTypes ? 'Yes - use proper types' : 'No'}
- **Tests**: ${analysis.hasTests ? 'Yes - add tests for new code' : 'No tests detected'}

${analysis.usesClasses && !analysis.usesFunctions ?
  '**Prefer class-based patterns when adding new code.**' :
  analysis.usesFunctions && !analysis.usesClasses ?
  '**Prefer functional patterns when adding new code.**' :
  '**Match the style of surrounding code.**'}`;
}

function generateDriftRulesSection(analysis: CodebaseAnalysis): string {
  return `## Drift Prevention Rules

**These rules prevent common mistakes. Follow them strictly.**

### 1. Naming Drift
- ALWAYS use \`${analysis.namingPatterns.files}\` for file names
- NEVER invent new naming conventions
- If unsure, look at similar existing files

### 2. Resource Duplication
- ALWAYS check existing services/components before creating new ones
- NEVER create \`UserService\` if \`userService\` exists
- PREFER extending existing code over creating new files

### 3. Location Drift
- ALWAYS place files in the correct folder
- Services go in \`services/\` or \`lib/\`
- Components go in \`components/\`
- Utilities go in \`utils/\` or \`helpers/\`

### 4. Scope Creep
- ONLY implement what was explicitly requested
- NEVER add "nice to have" features
- STICK to the plan

### 5. Convention Mismatch
- MATCH the code style of existing files
- ${analysis.usesClasses ? 'Use classes like existing code' : 'Use functions like existing code'}
- ${analysis.hasTypes ? 'Always add TypeScript types' : 'Follow existing type patterns'}

### 6. Unexpected Deletions
- NEVER delete files unless explicitly requested
- WARN before removing or renaming existing code
- PRESERVE backwards compatibility`;
}

function generateCustomRulesSection(customRules: string[]): string {
  return `## Custom Project Rules

${customRules.map((rule, i) => `${i + 1}. ${rule}`).join('\n')}`;
}

function generateWarningsSection(analysis: CodebaseAnalysis): string {
  return `## Warnings

${analysis.warnings.map(w => `- ⚠️ ${w}`).join('\n')}`;
}

/**
 * Export a plan with context for Claude Code
 * Creates a .claude-context.md with both the plan AND codebase rules
 */
export async function exportPlanForClaudeCode(
  projectRoot: string,
  planText: string,
  planTitle?: string
): Promise<GeneratedContext> {
  return generateContextFile({
    projectRoot,
    planText,
    planTitle,
    includeExamples: true,
    includeDriftRules: true,
    forceRefresh: false,
  });
}

/**
 * Check if a context file exists for a project
 */
export async function contextFileExists(projectRoot: string): Promise<boolean> {
  const filePath = path.join(projectRoot, '.claude-context.md');
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read existing context file
 */
export async function readContextFile(projectRoot: string): Promise<string | null> {
  const filePath = path.join(projectRoot, '.claude-context.md');
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return null;
  }
}

/**
 * Delete context file
 */
export async function deleteContextFile(projectRoot: string): Promise<boolean> {
  const filePath = path.join(projectRoot, '.claude-context.md');
  try {
    await fs.unlink(filePath);
    return true;
  } catch {
    return false;
  }
}
