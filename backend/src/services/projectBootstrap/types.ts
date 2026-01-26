/**
 * Project Bootstrapper Types
 *
 * Types for initializing projects for the debugging pipeline.
 */

export type ProjectType = 'react' | 'next' | 'vue' | 'angular' | 'node' | 'express' | 'python' | 'unknown';
export type PackageManager = 'npm' | 'yarn' | 'pnpm' | 'bun';

export interface ProjectAnalysis {
  id: string;
  projectRoot: string;
  projectName: string;
  projectType: ProjectType;
  packageManager: PackageManager;
  hasTests: boolean;
  hasPlaywright: boolean;
  hasVitest: boolean;
  hasJest: boolean;
  hasEslint: boolean;
  hasTypescript: boolean;
  hasPrettier: boolean;
  hasGit: boolean;
  structure: ProjectStructure;
  dependencies: DependencyInfo;
  scripts: Record<string, string>;
  configFiles: string[];
  sourceFiles: FileCount;
  analyzedAt: string;
}

export interface ProjectStructure {
  rootFiles: string[];
  directories: DirectoryInfo[];
  entryPoints: string[];
  testDirectories: string[];
  sourceDirectories: string[];
}

export interface DirectoryInfo {
  path: string;
  name: string;
  fileCount: number;
  type: 'source' | 'test' | 'config' | 'build' | 'other';
}

export interface DependencyInfo {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  totalCount: number;
  outdatedCount?: number;
}

export interface FileCount {
  total: number;
  byExtension: Record<string, number>;
}

export interface BootstrapConfig {
  installPlaywright: boolean;
  installVitest: boolean;
  installEslint: boolean;
  installPrettier: boolean;
  createTestConfig: boolean;
  createCiConfig: boolean;
  generateModules: boolean;
  initGit: boolean;
  dryRun: boolean;
}

export interface BootstrapResult {
  success: boolean;
  projectId: string;
  analysis: ProjectAnalysis;
  actions: BootstrapAction[];
  modules?: ModuleDefinition[];
  errors: string[];
  warnings: string[];
  duration: number;
}

export interface BootstrapAction {
  type: 'install' | 'create' | 'modify' | 'run' | 'skip';
  description: string;
  target?: string;
  success: boolean;
  error?: string;
  output?: string;
}

export interface ModuleDefinition {
  id: string;
  name: string;
  description: string;
  type: 'feature' | 'component' | 'service' | 'util' | 'config' | 'test';
  files: string[];
  dependencies: string[];
  estimatedComplexity: 'low' | 'medium' | 'high';
}

export interface ProjectTemplate {
  name: string;
  type: ProjectType;
  files: TemplateFile[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
}

export interface TemplateFile {
  path: string;
  content: string;
  condition?: string;
}
