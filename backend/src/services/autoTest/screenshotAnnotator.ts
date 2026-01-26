/**
 * Screenshot Annotator
 *
 * Uses AI vision to analyze test screenshots and provide:
 * - Detailed description of what's visible
 * - Identification of potential problems
 * - Element locations and states
 * - Comparison between expected and actual states
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { visionCompletionWithUsage, visionMultiImageWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';

const VISION_MODEL = 'opus-4.5';

export interface ScreenshotAnnotation {
  id: string;
  screenshotPath: string;
  description: string;
  visibleElements: VisibleElement[];
  potentialIssues: PotentialIssue[];
  uiState: UIState;
  rawAnalysis: string;
  analyzedAt: string;
}

export interface VisibleElement {
  type: 'button' | 'input' | 'text' | 'image' | 'link' | 'form' | 'modal' | 'error' | 'loading' | 'other';
  description: string;
  state?: 'enabled' | 'disabled' | 'loading' | 'error' | 'hidden' | 'visible';
  approximateLocation?: 'top-left' | 'top-center' | 'top-right' | 'center-left' | 'center' | 'center-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
}

export interface PotentialIssue {
  severity: 'critical' | 'warning' | 'info';
  description: string;
  possibleCause: string;
  suggestedAction: string;
}

export interface UIState {
  pageLoaded: boolean;
  hasErrors: boolean;
  hasLoadingIndicators: boolean;
  hasEmptyState: boolean;
  hasModal: boolean;
  overallHealth: 'good' | 'warning' | 'error';
}

export interface ScreenshotComparison {
  id: string;
  beforePath: string;
  afterPath: string;
  differences: string[];
  changedElements: string[];
  unexpectedChanges: string[];
  analysisMarkdown: string;
  comparedAt: string;
}

/**
 * Analyze a single screenshot
 */
export async function analyzeScreenshot(
  screenshotPath: string,
  context?: {
    testName?: string;
    expectedBehavior?: string;
    previousSteps?: string[];
  }
): Promise<ScreenshotAnnotation> {
  const imageBuffer = await fs.readFile(screenshotPath);
  const imageBase64 = imageBuffer.toString('base64');
  const ext = path.extname(screenshotPath).toLowerCase();
  const mediaType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';

  const systemPrompt = `You are a UI testing expert who analyzes screenshots to identify issues.

Analyze the screenshot and provide:
1. A description of what's visible on the page
2. A list of visible UI elements (buttons, inputs, text, etc.)
3. Any potential issues or problems you can identify
4. The overall UI state

Respond in JSON format:
{
  "description": "Brief description of what the page shows",
  "visibleElements": [
    {
      "type": "button|input|text|image|link|form|modal|error|loading|other",
      "description": "What this element is/does",
      "state": "enabled|disabled|loading|error|hidden|visible",
      "approximateLocation": "top-left|top-center|top-right|center-left|center|center-right|bottom-left|bottom-center|bottom-right"
    }
  ],
  "potentialIssues": [
    {
      "severity": "critical|warning|info",
      "description": "What the issue is",
      "possibleCause": "Why this might be happening",
      "suggestedAction": "What to do about it"
    }
  ],
  "uiState": {
    "pageLoaded": true|false,
    "hasErrors": true|false,
    "hasLoadingIndicators": true|false,
    "hasEmptyState": true|false,
    "hasModal": true|false,
    "overallHealth": "good|warning|error"
  }
}`;

  let userPrompt = 'Analyze this UI screenshot for potential issues.';

  if (context?.testName) {
    userPrompt += `\n\nTest: ${context.testName}`;
  }
  if (context?.expectedBehavior) {
    userPrompt += `\n\nExpected behavior: ${context.expectedBehavior}`;
  }
  if (context?.previousSteps?.length) {
    userPrompt += `\n\nPrevious steps taken:\n${context.previousSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  }

  try {
    const response = await visionCompletionWithUsage(
      systemPrompt,
      userPrompt,
      imageBase64,
      mediaType as 'image/png' | 'image/jpeg',
      VISION_MODEL
    );
    trackApiCall(response, 'screenshot-annotator/analyze');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return createFallbackAnnotation(screenshotPath, response.content);
    }

    const parsed = JSON.parse(jsonMatch[0]);

    return {
      id: uuidv4(),
      screenshotPath,
      description: parsed.description || 'Unable to describe',
      visibleElements: parsed.visibleElements || [],
      potentialIssues: parsed.potentialIssues || [],
      uiState: parsed.uiState || {
        pageLoaded: true,
        hasErrors: false,
        hasLoadingIndicators: false,
        hasEmptyState: false,
        hasModal: false,
        overallHealth: 'good',
      },
      rawAnalysis: response.content,
      analyzedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Failed to analyze screenshot:', error);
    return createFallbackAnnotation(screenshotPath, String(error));
  }
}

/**
 * Compare two screenshots (before/after)
 */
export async function compareScreenshots(
  beforePath: string,
  afterPath: string,
  context?: {
    actionTaken?: string;
    expectedChange?: string;
  }
): Promise<ScreenshotComparison> {
  const beforeBuffer = await fs.readFile(beforePath);
  const afterBuffer = await fs.readFile(afterPath);

  const beforeBase64 = beforeBuffer.toString('base64');
  const afterBase64 = afterBuffer.toString('base64');

  const systemPrompt = `You are a UI testing expert who compares screenshots to identify changes.

You are given two screenshots: BEFORE and AFTER an action was taken.
Analyze the differences and identify:
1. What changed between the screenshots
2. Which elements changed
3. Any unexpected changes that might indicate a bug

Respond in JSON format:
{
  "differences": ["List of all visible differences"],
  "changedElements": ["List of UI elements that changed"],
  "unexpectedChanges": ["Any changes that seem wrong or unexpected"],
  "summary": "Brief summary of the comparison"
}`;

  let userPrompt = 'Compare these two screenshots (first is BEFORE, second is AFTER).';

  if (context?.actionTaken) {
    userPrompt += `\n\nAction taken between screenshots: ${context.actionTaken}`;
  }
  if (context?.expectedChange) {
    userPrompt += `\n\nExpected change: ${context.expectedChange}`;
  }

  try {
    const response = await visionMultiImageWithUsage(
      systemPrompt,
      userPrompt,
      [
        { base64: beforeBase64, mediaType: 'image/png' },
        { base64: afterBase64, mediaType: 'image/png' },
      ],
      VISION_MODEL
    );
    trackApiCall(response, 'screenshot-annotator/compare');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return createFallbackComparison(beforePath, afterPath, response.content);
    }

    const parsed = JSON.parse(jsonMatch[0]);

    const analysisMarkdown = generateComparisonMarkdown(
      beforePath,
      afterPath,
      parsed,
      context
    );

    return {
      id: uuidv4(),
      beforePath,
      afterPath,
      differences: parsed.differences || [],
      changedElements: parsed.changedElements || [],
      unexpectedChanges: parsed.unexpectedChanges || [],
      analysisMarkdown,
      comparedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Failed to compare screenshots:', error);
    return createFallbackComparison(beforePath, afterPath, String(error));
  }
}

/**
 * Analyze a failure screenshot with specific context about what went wrong
 */
export async function analyzeFailure(
  screenshotPath: string,
  failureContext: {
    testName: string;
    failedStep: string;
    expectedResult: string;
    actualError?: string;
  }
): Promise<{
  annotation: ScreenshotAnnotation;
  diagnosis: string;
  suggestedFixes: string[];
}> {
  const imageBuffer = await fs.readFile(screenshotPath);
  const imageBase64 = imageBuffer.toString('base64');

  const systemPrompt = `You are a UI testing expert diagnosing test failures.

A test has failed. Analyze the screenshot to understand what went wrong.

Respond in JSON format:
{
  "description": "What the page currently shows",
  "visibleElements": [...],
  "potentialIssues": [...],
  "uiState": {...},
  "diagnosis": "Your analysis of why the test failed based on what you see",
  "suggestedFixes": [
    "Specific fix 1",
    "Specific fix 2"
  ]
}`;

  const userPrompt = `TEST: ${failureContext.testName}
FAILED STEP: ${failureContext.failedStep}
EXPECTED: ${failureContext.expectedResult}
${failureContext.actualError ? `ERROR: ${failureContext.actualError}` : ''}

Analyze this screenshot to diagnose the failure.`;

  try {
    const response = await visionCompletionWithUsage(
      systemPrompt,
      userPrompt,
      imageBase64,
      'image/png',
      VISION_MODEL
    );
    trackApiCall(response, 'screenshot-annotator/failure');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      const annotation = await analyzeScreenshot(screenshotPath);
      return {
        annotation,
        diagnosis: 'Could not diagnose from screenshot',
        suggestedFixes: ['Review the screenshot manually'],
      };
    }

    const parsed = JSON.parse(jsonMatch[0]);

    return {
      annotation: {
        id: uuidv4(),
        screenshotPath,
        description: parsed.description || 'Unable to describe',
        visibleElements: parsed.visibleElements || [],
        potentialIssues: parsed.potentialIssues || [],
        uiState: parsed.uiState || {
          pageLoaded: true,
          hasErrors: false,
          hasLoadingIndicators: false,
          hasEmptyState: false,
          hasModal: false,
          overallHealth: 'error',
        },
        rawAnalysis: response.content,
        analyzedAt: new Date().toISOString(),
      },
      diagnosis: parsed.diagnosis || 'Unknown',
      suggestedFixes: parsed.suggestedFixes || [],
    };
  } catch (error) {
    console.error('Failed to analyze failure:', error);
    const annotation = createFallbackAnnotation(screenshotPath, String(error));
    return {
      annotation,
      diagnosis: 'Analysis failed',
      suggestedFixes: ['Review the screenshot manually'],
    };
  }
}

/**
 * Analyze multiple screenshots from a test run
 */
export async function analyzeTestRun(
  screenshots: string[],
  testContext: {
    testName: string;
    steps: string[];
  }
): Promise<{
  annotations: ScreenshotAnnotation[];
  timeline: string;
  issues: PotentialIssue[];
}> {
  // Analyze each screenshot
  const annotations: ScreenshotAnnotation[] = [];
  const allIssues: PotentialIssue[] = [];

  for (let i = 0; i < screenshots.length; i++) {
    const annotation = await analyzeScreenshot(screenshots[i], {
      testName: testContext.testName,
      expectedBehavior: testContext.steps[i],
      previousSteps: testContext.steps.slice(0, i),
    });

    annotations.push(annotation);
    allIssues.push(...annotation.potentialIssues);
  }

  // Generate timeline
  const timeline = generateTimeline(annotations, testContext.steps);

  return {
    annotations,
    timeline,
    issues: allIssues,
  };
}

/**
 * Format annotation as markdown
 */
export function formatAnnotationMarkdown(annotation: ScreenshotAnnotation): string {
  const lines: string[] = [
    `## Screenshot Analysis`,
    '',
    `**File:** ${path.basename(annotation.screenshotPath)}`,
    `**Analyzed:** ${annotation.analyzedAt}`,
    '',
    `### Description`,
    annotation.description,
    '',
  ];

  if (annotation.potentialIssues.length > 0) {
    lines.push('### Potential Issues');
    lines.push('');
    for (const issue of annotation.potentialIssues) {
      const icon = issue.severity === 'critical' ? '🔴' :
                   issue.severity === 'warning' ? '🟡' : '🔵';
      lines.push(`${icon} **${issue.description}**`);
      lines.push(`   - Cause: ${issue.possibleCause}`);
      lines.push(`   - Action: ${issue.suggestedAction}`);
      lines.push('');
    }
  }

  const health = annotation.uiState.overallHealth;
  const healthIcon = health === 'good' ? '✅' : health === 'warning' ? '⚠️' : '❌';
  lines.push(`### UI State ${healthIcon}`);
  lines.push('');
  lines.push(`- Page Loaded: ${annotation.uiState.pageLoaded ? 'Yes' : 'No'}`);
  lines.push(`- Has Errors: ${annotation.uiState.hasErrors ? 'Yes' : 'No'}`);
  lines.push(`- Loading: ${annotation.uiState.hasLoadingIndicators ? 'Yes' : 'No'}`);
  lines.push(`- Empty State: ${annotation.uiState.hasEmptyState ? 'Yes' : 'No'}`);
  lines.push(`- Modal Open: ${annotation.uiState.hasModal ? 'Yes' : 'No'}`);

  return lines.join('\n');
}

// Helper functions

function createFallbackAnnotation(screenshotPath: string, rawAnalysis: string): ScreenshotAnnotation {
  return {
    id: uuidv4(),
    screenshotPath,
    description: 'Could not analyze screenshot',
    visibleElements: [],
    potentialIssues: [],
    uiState: {
      pageLoaded: true,
      hasErrors: false,
      hasLoadingIndicators: false,
      hasEmptyState: false,
      hasModal: false,
      overallHealth: 'warning',
    },
    rawAnalysis,
    analyzedAt: new Date().toISOString(),
  };
}

function createFallbackComparison(
  beforePath: string,
  afterPath: string,
  rawAnalysis: string
): ScreenshotComparison {
  return {
    id: uuidv4(),
    beforePath,
    afterPath,
    differences: [],
    changedElements: [],
    unexpectedChanges: [],
    analysisMarkdown: `Could not compare screenshots: ${rawAnalysis}`,
    comparedAt: new Date().toISOString(),
  };
}

function generateComparisonMarkdown(
  beforePath: string,
  afterPath: string,
  parsed: {
    differences?: string[];
    changedElements?: string[];
    unexpectedChanges?: string[];
    summary?: string;
  },
  context?: { actionTaken?: string; expectedChange?: string }
): string {
  const lines: string[] = [
    '## Screenshot Comparison',
    '',
    `**Before:** ${path.basename(beforePath)}`,
    `**After:** ${path.basename(afterPath)}`,
    '',
  ];

  if (context?.actionTaken) {
    lines.push(`**Action:** ${context.actionTaken}`);
  }
  if (context?.expectedChange) {
    lines.push(`**Expected:** ${context.expectedChange}`);
  }

  if (parsed.summary) {
    lines.push('');
    lines.push(`### Summary`);
    lines.push(parsed.summary);
  }

  if (parsed.differences?.length) {
    lines.push('');
    lines.push('### Differences');
    for (const diff of parsed.differences) {
      lines.push(`- ${diff}`);
    }
  }

  if (parsed.unexpectedChanges?.length) {
    lines.push('');
    lines.push('### ⚠️ Unexpected Changes');
    for (const change of parsed.unexpectedChanges) {
      lines.push(`- ${change}`);
    }
  }

  return lines.join('\n');
}

function generateTimeline(
  annotations: ScreenshotAnnotation[],
  steps: string[]
): string {
  const lines: string[] = ['## Test Timeline', ''];

  for (let i = 0; i < annotations.length; i++) {
    const annotation = annotations[i];
    const step = steps[i] || `Step ${i + 1}`;
    const health = annotation.uiState.overallHealth;
    const icon = health === 'good' ? '✅' : health === 'warning' ? '⚠️' : '❌';

    lines.push(`### ${i + 1}. ${step} ${icon}`);
    lines.push('');
    lines.push(annotation.description);

    if (annotation.potentialIssues.length > 0) {
      lines.push('');
      lines.push('**Issues:**');
      for (const issue of annotation.potentialIssues) {
        lines.push(`- ${issue.description}`);
      }
    }

    lines.push('');
  }

  return lines.join('\n');
}
