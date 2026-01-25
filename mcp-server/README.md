# Vibecoder MCP Server

An MCP (Model Context Protocol) server that helps Claude Code follow your codebase conventions and prevent drift.

## What It Does

When connected to Claude Code, this server provides tools that let Claude:

- **Get codebase rules** - naming conventions, tech stack, existing resources
- **Validate file names** - check if a proposed name follows your conventions
- **Check for duplicates** - see if a service/component already exists
- **Get file locations** - know where files should be placed
- **Validate before create** - comprehensive check before creating any file

## Installation

```bash
cd mcp-server
npm install
npm run build
```

## Adding to Claude Code

Add the MCP server to your Claude Code settings:

```bash
claude mcp add vibecoder -- node /path/to/vibecoder-roundtable/mcp-server/dist/index.js
```

Or add manually to `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "vibecoder": {
      "command": "node",
      "args": ["/path/to/vibecoder-roundtable/mcp-server/dist/index.js"]
    }
  }
}
```

## Usage

Once connected, Claude Code can use these tools:

### 1. Set Project (Required First)

```
Tool: set_project
Args: { "projectRoot": "/path/to/your/project" }
```

This analyzes your codebase and caches the results.

### 2. Get Codebase Rules

```
Tool: get_codebase_rules
Args: { "refresh": false }
```

Returns naming conventions, tech stack, existing services/components, and code style.

### 3. Check File Name

```
Tool: check_file_name
Args: { "fileName": "UserService.ts", "fileType": "service" }
```

Returns whether the name is valid and suggests corrections if not.

### 4. Check Resource Exists

```
Tool: check_resource_exists
Args: { "name": "auth", "type": "service" }
```

Checks if a similar service/component/utility already exists.

### 5. Get File Location

```
Tool: get_file_location
Args: { "fileType": "service", "fileName": "userService.ts" }
```

Returns the recommended folder for the file type.

### 6. Validate Before Create (Comprehensive)

```
Tool: validate_before_create
Args: { "filePath": "src/services/UserService.ts", "fileType": "service" }
```

Checks naming, location, and duplicates in one call. Use this before creating any file.

## Example Workflow

When Claude Code is about to create a new file:

1. Claude calls `set_project` with your project path
2. Claude calls `validate_before_create` with the proposed file path
3. If issues found, Claude adjusts the file name/location
4. Claude creates the file following your conventions

## Tools Summary

| Tool | Purpose |
|------|---------|
| `set_project` | Set the project root (required first) |
| `get_codebase_rules` | Get all naming conventions and existing resources |
| `check_file_name` | Validate a file name against conventions |
| `check_resource_exists` | Check if a resource already exists |
| `get_file_location` | Get recommended location for a file type |
| `validate_before_create` | Comprehensive validation before creating |

## Benefits

- **Prevention over detection** - catches issues before files are created
- **No copy-paste** - Claude gets the rules directly
- **Automatic** - works seamlessly during normal Claude Code usage
- **Project-aware** - adapts to your specific codebase conventions
