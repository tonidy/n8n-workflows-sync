# N8N Workflows Sync

This project helps manage n8n workflows as code, allowing version control and collaborative workflow management through Git. It provides scripts to pull workflows from your n8n instance and store them as JSON files.

This project is a hard fork of https://github.com/mfyz/n8n-workflows-as-code. Upstream updates, new features, and any necessary code changes will likely be tracked and pulled in here when they land.

## Setup

1. Clone this repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a `.env` file in the root directory with your n8n credentials:

   ```
   N8N_API_URL=your_n8n_instance_url
   N8N_API_KEY=your_n8n_api_key

   # Workflow Backup Configuration
   BACKUP_WORKFLOWS_ON_PULL=false
   BACKUP_WORKFLOWS_ON_PUSH=false
   ```

## Available Scripts

### Pull Workflows

Pull down one workflow (by ID, name, or slug) or every workflow from your n8n instance.

```bash
npm run pull -- <workflow-id-or-name>
npm run pull -- all
```

- Tries the identifier as an ID first, then falls back to case-insensitive/slug matches
- `all` pulls every workflow available via the API
- Creates/updates `workflows/<slug>/workflow.json` for each workflow
- Keeps optional backups (see below) before overwriting local files
- Shows the list of remote workflows when the target cannot be resolved

### Push Workflows

Publish local workflow definitions back to n8n.

```bash
npm run push -- <workflow-name-or-id> [--dry-run|--apply]
npm run push -- all [--dry-run|--apply]
```

- Accepts a folder name, display name, slug, or stored workflow ID
- Resolves the correct folder under `workflows/` automatically
- Defaults to dry-run mode; use `--apply` to actually push changes
- Uses `--dry-run` to explicitly preview without modifying n8n
- Cleans the payload to match the API schema and updates local `workflow.json` with the response
- Creates optional backups before pushing when enabled

### Execute Workflow

Trigger a workflow directly from the command line.

```bash
npm run execute -- <workflow-identifier>
```

- Looks up the workflow by ID, name, slug, or local `workflow.json`
- Automatically activates webhook-based workflows and calls their webhook URL
- Falls back to triggering manual workflows via the API
- Prints the execution result when available

## Workflow Backup System

This project includes an automatic backup system for workflows during push and pull operations.

### How Backups Work

- When enabled, each workflow folder gets a `backups/` directory
- A `backups.json` manifest keeps the version history and timestamps
- Pull operations create files named `workflow_backup_v<NUMBER>_PULL.json`
- Push operations create files named `workflow_backup_v<NUMBER>_PUSH.json`

### Enabling Backups

To enable the backup functionality, set the following variables in your `.env` file:

```
BACKUP_WORKFLOWS_ON_PULL=true
BACKUP_WORKFLOWS_ON_PUSH=true
```

## Project Structure

```
.
├── workflows/                 # Directory containing workflow files
│   ├── workflow-name/         # Each workflow in its own directory
│   │   ├── workflow.json      # The workflow definition file
│   │   └── backups/           # Backup storage directory (when enabled)
│   │       ├── backups.json   # Manifest of stored versions
│   │       ├── workflow_backup_v1_PULL.json
│   │       └── workflow_backup_v2_PUSH.json
├── scripts/                   # Automation scripts
│   ├── pull.js                # Pull workflows from n8n
│   ├── push.js                # Push workflows to n8n
│   └── execute.js             # Run workflows directly against n8n
└── .env                       # Environment variables
```
