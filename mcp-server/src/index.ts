#!/usr/bin/env node
/**
 * Vibecoder MCP Server
 *
 * An MCP server that helps Claude Code follow codebase conventions.
 * Provides tools to:
 * - Get codebase rules (naming, structure, existing resources)
 * - Validate file names before creation
 * - Check if resources already exist
 * - Get project structure guidance
 *
 * Usage:
 *   claude mcp add vibecoder -- node /path/to/mcp-server/dist/index.js
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { analyzeCodebase, type CodebaseAnalysis } from './analyzer.js';

// Current project state
let currentProject: string | null = null;
let cachedAnalysis: CodebaseAnalysis | null = null;

// Create the MCP server
const server = new Server(
  {
    name: 'vibecoder',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'set_project',
        description: 'Set the current project root path. Call this first before using other tools.',
        inputSchema: {
          type: 'object',
          properties: {
            projectRoot: {
              type: 'string',
              description: 'Absolute path to the project root directory',
            },
          },
          required: ['projectRoot'],
        },
      },
      {
        name: 'get_codebase_rules',
        description: 'Get the codebase rules including naming conventions, tech stack, existing services/components, and code style. Use this before creating new files.',
        inputSchema: {
          type: 'object',
          properties: {
            refresh: {
              type: 'boolean',
              description: 'Force refresh the analysis (default: false)',
            },
          },
        },
      },
      {
        name: 'check_file_name',
        description: 'Check if a proposed file name follows the project naming conventions. Returns whether the name is valid and suggests corrections if not.',
        inputSchema: {
          type: 'object',
          properties: {
            fileName: {
              type: 'string',
              description: 'The proposed file name (e.g., "UserService.ts" or "user-service.ts")',
            },
            fileType: {
              type: 'string',
              enum: ['service', 'component', 'util', 'other'],
              description: 'The type of file being created',
            },
          },
          required: ['fileName'],
        },
      },
      {
        name: 'check_resource_exists',
        description: 'Check if a service, component, or utility with a similar name already exists. Use this before creating new resources to avoid duplication.',
        inputSchema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'The name to check (e.g., "auth", "Button", "formatDate")',
            },
            type: {
              type: 'string',
              enum: ['service', 'component', 'util', 'any'],
              description: 'The type of resource to check (default: any)',
            },
          },
          required: ['name'],
        },
      },
      {
        name: 'get_file_location',
        description: 'Get the recommended location for a new file based on its type.',
        inputSchema: {
          type: 'object',
          properties: {
            fileType: {
              type: 'string',
              enum: ['service', 'component', 'util', 'route', 'model', 'type', 'test', 'config'],
              description: 'The type of file',
            },
            fileName: {
              type: 'string',
              description: 'The file name (optional, for context)',
            },
          },
          required: ['fileType'],
        },
      },
      {
        name: 'validate_before_create',
        description: 'Comprehensive validation before creating a file. Checks naming, location, and duplicates in one call.',
        inputSchema: {
          type: 'object',
          properties: {
            filePath: {
              type: 'string',
              description: 'The full proposed file path (e.g., "src/services/UserService.ts")',
            },
            fileType: {
              type: 'string',
              enum: ['service', 'component', 'util', 'route', 'model', 'type', 'test', 'config', 'other'],
              description: 'The type of file being created',
            },
          },
          required: ['filePath'],
        },
      },
    ],
  };
});

// List available resources
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const resources = [];

  if (currentProject && cachedAnalysis) {
    resources.push({
      uri: `vibecoder://analysis/${encodeURIComponent(currentProject)}`,
      name: 'Codebase Analysis',
      description: `Analysis of ${currentProject}`,
      mimeType: 'application/json',
    });
  }

  return { resources };
});

// Read resources
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;

  if (uri.startsWith('vibecoder://analysis/') && cachedAnalysis) {
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(cachedAnalysis, null, 2),
        },
      ],
    };
  }

  throw new Error(`Resource not found: ${uri}`);
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case 'set_project': {
      const { projectRoot } = args as { projectRoot: string };
      currentProject = projectRoot;
      cachedAnalysis = null; // Clear cache when project changes

      // Immediately analyze
      try {
        cachedAnalysis = await analyzeCodebase(projectRoot);
        return {
          content: [
            {
              type: 'text',
              text: `Project set to: ${projectRoot}\n\nAnalysis complete:\n- ${cachedAnalysis.fileCount} files scanned\n- Tech stack: ${cachedAnalysis.techStack.join(', ') || 'unknown'}\n- Naming: ${cachedAnalysis.namingPatterns.files}\n- ${cachedAnalysis.existingServices.length} services, ${cachedAnalysis.existingComponents.length} components found`,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: 'text',
              text: `Project set to: ${projectRoot}\n\nWarning: Could not analyze codebase: ${error}`,
            },
          ],
          isError: true,
        };
      }
    }

    case 'get_codebase_rules': {
      if (!currentProject) {
        return {
          content: [{ type: 'text', text: 'Error: No project set. Call set_project first.' }],
          isError: true,
        };
      }

      const { refresh } = args as { refresh?: boolean };

      if (refresh || !cachedAnalysis) {
        cachedAnalysis = await analyzeCodebase(currentProject);
      }

      const rules = formatRulesForClaude(cachedAnalysis);
      return {
        content: [{ type: 'text', text: rules }],
      };
    }

    case 'check_file_name': {
      if (!currentProject || !cachedAnalysis) {
        return {
          content: [{ type: 'text', text: 'Error: No project set. Call set_project first.' }],
          isError: true,
        };
      }

      const { fileName, fileType } = args as { fileName: string; fileType?: string };
      const result = validateFileName(fileName, fileType || 'other', cachedAnalysis);

      return {
        content: [{ type: 'text', text: result }],
      };
    }

    case 'check_resource_exists': {
      if (!currentProject || !cachedAnalysis) {
        return {
          content: [{ type: 'text', text: 'Error: No project set. Call set_project first.' }],
          isError: true,
        };
      }

      const { name: resourceName, type: resourceType } = args as { name: string; type?: string };
      const result = checkResourceExists(resourceName, resourceType || 'any', cachedAnalysis);

      return {
        content: [{ type: 'text', text: result }],
      };
    }

    case 'get_file_location': {
      if (!currentProject || !cachedAnalysis) {
        return {
          content: [{ type: 'text', text: 'Error: No project set. Call set_project first.' }],
          isError: true,
        };
      }

      const { fileType, fileName } = args as { fileType: string; fileName?: string };
      const result = getFileLocation(fileType, cachedAnalysis, fileName);

      return {
        content: [{ type: 'text', text: result }],
      };
    }

    case 'validate_before_create': {
      if (!currentProject || !cachedAnalysis) {
        return {
          content: [{ type: 'text', text: 'Error: No project set. Call set_project first.' }],
          isError: true,
        };
      }

      const { filePath, fileType } = args as { filePath: string; fileType?: string };
      const result = validateBeforeCreate(filePath, fileType || 'other', cachedAnalysis);

      return {
        content: [{ type: 'text', text: result }],
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
});

// Helper functions

function formatRulesForClaude(analysis: CodebaseAnalysis): string {
  return `# Codebase Rules for ${analysis.projectRoot}

## Naming Conventions (FOLLOW EXACTLY)
- Files: ${analysis.namingPatterns.files} (e.g., ${getExample(analysis.namingPatterns.files, 'file')})
- Folders: ${analysis.namingPatterns.folders}
- Components: ${analysis.namingPatterns.components} (e.g., ${getExample(analysis.namingPatterns.components, 'component')})
- Functions: ${analysis.namingPatterns.functions}

## Tech Stack
${analysis.techStack.map(t => `- ${t}`).join('\n') || '- Not detected'}

## Existing Services (DO NOT RECREATE)
${analysis.existingServices.map(s => `- ${s}`).join('\n') || '- None found'}

## Existing Components (DO NOT RECREATE)
${analysis.existingComponents.slice(0, 20).map(c => `- ${c}`).join('\n') || '- None found'}
${analysis.existingComponents.length > 20 ? `... and ${analysis.existingComponents.length - 20} more` : ''}

## Existing Utilities (DO NOT RECREATE)
${analysis.existingUtils.map(u => `- ${u}`).join('\n') || '- None found'}

## Project Structure
${analysis.folderStructure.map(f => `- ${f}/`).join('\n') || '- Flat structure'}

## Code Style
- Pattern: ${analysis.codeStyle}
- Uses Classes: ${analysis.usesClasses ? 'Yes' : 'No'}
- Uses Functions: ${analysis.usesFunctions ? 'Yes' : 'No'}
- TypeScript: ${analysis.hasTypes ? 'Yes' : 'No'}
- Tests: ${analysis.hasTests ? 'Yes' : 'No'}

## CRITICAL RULES
1. ALWAYS use ${analysis.namingPatterns.files} for file names
2. CHECK existing services/components before creating new ones
3. PLACE files in the correct folder based on type
4. MATCH the code style (${analysis.usesClasses ? 'class-based' : 'functional'})
`;
}

function getExample(pattern: string, type: 'file' | 'component'): string {
  const examples: Record<string, Record<string, string>> = {
    'kebab-case': { file: 'user-service.ts', component: 'user-card.tsx' },
    'camelCase': { file: 'userService.ts', component: 'userCard.tsx' },
    'PascalCase': { file: 'UserService.ts', component: 'UserCard.tsx' },
    'snake_case': { file: 'user_service.ts', component: 'user_card.tsx' },
  };
  return examples[pattern]?.[type] || 'example.ts';
}

function validateFileName(fileName: string, fileType: string, analysis: CodebaseAnalysis): string {
  const baseName = fileName.replace(/\.[^.]+$/, ''); // Remove extension
  const pattern = analysis.namingPatterns.files;

  const isKebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(baseName);
  const isCamel = /^[a-z][a-zA-Z0-9]*$/.test(baseName);
  const isPascal = /^[A-Z][a-zA-Z0-9]*$/.test(baseName);
  const isSnake = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(baseName);

  let isValid = false;
  let detectedPattern = 'unknown';

  if (isKebab) detectedPattern = 'kebab-case';
  else if (isPascal) detectedPattern = 'PascalCase';
  else if (isCamel) detectedPattern = 'camelCase';
  else if (isSnake) detectedPattern = 'snake_case';

  isValid = detectedPattern === pattern;

  if (isValid) {
    return `✓ VALID: "${fileName}" follows the ${pattern} convention.`;
  } else {
    const suggested = convertToPattern(baseName, pattern);
    const ext = fileName.includes('.') ? fileName.split('.').pop() : 'ts';
    return `✗ INVALID: "${fileName}" uses ${detectedPattern}, but this project uses ${pattern}.

SUGGESTED: ${suggested}.${ext}

Please rename the file to follow the convention.`;
  }
}

function convertToPattern(name: string, targetPattern: string): string {
  // Normalize to words
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2') // camelCase/PascalCase
    .replace(/[-_]/g, ' ') // kebab/snake
    .toLowerCase()
    .split(' ')
    .filter(Boolean);

  switch (targetPattern) {
    case 'kebab-case':
      return words.join('-');
    case 'camelCase':
      return words[0] + words.slice(1).map(w => w[0].toUpperCase() + w.slice(1)).join('');
    case 'PascalCase':
      return words.map(w => w[0].toUpperCase() + w.slice(1)).join('');
    case 'snake_case':
      return words.join('_');
    default:
      return name;
  }
}

function checkResourceExists(name: string, type: string, analysis: CodebaseAnalysis): string {
  const nameLower = name.toLowerCase();
  const matches: string[] = [];

  if (type === 'service' || type === 'any') {
    const serviceMatches = analysis.existingServices.filter(s =>
      s.toLowerCase().includes(nameLower) || nameLower.includes(s.toLowerCase())
    );
    if (serviceMatches.length > 0) {
      matches.push(`Services: ${serviceMatches.join(', ')}`);
    }
  }

  if (type === 'component' || type === 'any') {
    const componentMatches = analysis.existingComponents.filter(c =>
      c.toLowerCase().includes(nameLower) || nameLower.includes(c.toLowerCase())
    );
    if (componentMatches.length > 0) {
      matches.push(`Components: ${componentMatches.join(', ')}`);
    }
  }

  if (type === 'util' || type === 'any') {
    const utilMatches = analysis.existingUtils.filter(u =>
      u.toLowerCase().includes(nameLower) || nameLower.includes(u.toLowerCase())
    );
    if (utilMatches.length > 0) {
      matches.push(`Utilities: ${utilMatches.join(', ')}`);
    }
  }

  if (matches.length > 0) {
    return `⚠️ SIMILAR RESOURCES FOUND:
${matches.join('\n')}

Consider using or extending the existing resource instead of creating a new one.`;
  } else {
    return `✓ No existing resources match "${name}". Safe to create.`;
  }
}

function getFileLocation(fileType: string, analysis: CodebaseAnalysis, fileName?: string): string {
  const folders = analysis.folderStructure;
  const hasFolder = (names: string[]) => names.some(n => folders.includes(n));

  const locationMap: Record<string, string[]> = {
    'service': ['services', 'lib', 'src/services', 'src/lib'],
    'component': ['components', 'src/components', 'app/components'],
    'util': ['utils', 'helpers', 'lib', 'src/utils', 'src/lib'],
    'route': ['routes', 'api', 'pages', 'src/routes', 'src/api'],
    'model': ['models', 'types', 'src/models', 'src/types'],
    'type': ['types', 'interfaces', 'src/types'],
    'test': ['tests', '__tests__', 'test', 'src/__tests__'],
    'config': ['config', 'src/config', '.'],
  };

  const suggestions = locationMap[fileType] || ['src'];
  const existing = suggestions.filter(s => {
    const baseName = s.split('/').pop()!;
    return folders.includes(baseName) || folders.some(f => f.includes(baseName));
  });

  if (existing.length > 0) {
    return `📁 Recommended location for ${fileType}: ${existing[0]}/

Based on existing project structure:
${existing.map(e => `- ${e}/`).join('\n')}`;
  } else {
    return `📁 Suggested location for ${fileType}: ${suggestions[0]}/

Note: This folder may not exist yet. Consider creating it to match common conventions.`;
  }
}

function validateBeforeCreate(filePath: string, fileType: string, analysis: CodebaseAnalysis): string {
  const parts = filePath.split('/');
  const fileName = parts.pop()!;
  const baseName = fileName.replace(/\.[^.]+$/, '');

  const issues: string[] = [];
  const suggestions: string[] = [];

  // 1. Check naming
  const pattern = analysis.namingPatterns.files;
  const isKebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(baseName);
  const isCamel = /^[a-z][a-zA-Z0-9]*$/.test(baseName);
  const isPascal = /^[A-Z][a-zA-Z0-9]*$/.test(baseName);
  const isSnake = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(baseName);

  let detectedPattern = 'unknown';
  if (isKebab) detectedPattern = 'kebab-case';
  else if (isPascal) detectedPattern = 'PascalCase';
  else if (isCamel) detectedPattern = 'camelCase';
  else if (isSnake) detectedPattern = 'snake_case';

  if (detectedPattern !== pattern && detectedPattern !== 'unknown') {
    const suggested = convertToPattern(baseName, pattern);
    issues.push(`❌ NAMING: "${fileName}" uses ${detectedPattern}, should be ${pattern}`);
    suggestions.push(`Rename to: ${suggested}${fileName.includes('.') ? '.' + fileName.split('.').pop() : ''}`);
  }

  // 2. Check for duplicates
  const nameLower = baseName.toLowerCase();
  const allResources = [
    ...analysis.existingServices,
    ...analysis.existingComponents,
    ...analysis.existingUtils,
  ];
  const duplicates = allResources.filter(r =>
    r.toLowerCase() === nameLower ||
    r.toLowerCase().replace(/[-_]/g, '') === nameLower.replace(/[-_]/g, '')
  );

  if (duplicates.length > 0) {
    issues.push(`⚠️ DUPLICATE: Similar resource already exists: ${duplicates.join(', ')}`);
    suggestions.push(`Consider using or extending the existing resource`);
  }

  // 3. Check location
  const folder = parts.join('/') || '.';
  const expectedLocations: Record<string, string[]> = {
    'service': ['services', 'lib'],
    'component': ['components'],
    'util': ['utils', 'helpers', 'lib'],
  };

  if (expectedLocations[fileType]) {
    const isCorrectLocation = expectedLocations[fileType].some(loc =>
      folder.includes(loc)
    );
    if (!isCorrectLocation) {
      issues.push(`📁 LOCATION: ${fileType}s typically go in ${expectedLocations[fileType].join(' or ')}/`);
      suggestions.push(`Consider: ${expectedLocations[fileType][0]}/${fileName}`);
    }
  }

  // Format response
  if (issues.length === 0) {
    return `✅ VALID: "${filePath}" passes all checks.

- Naming: ✓ Follows ${pattern} convention
- Duplicates: ✓ No conflicts found
- Location: ✓ Appropriate for ${fileType}

Safe to create this file.`;
  } else {
    return `⛔ ISSUES FOUND with "${filePath}":

${issues.join('\n')}

SUGGESTIONS:
${suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Please address these issues before creating the file.`;
  }
}

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Vibecoder MCP server running');
}

main().catch(console.error);
