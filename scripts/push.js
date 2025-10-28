#!/usr/bin/env node

import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs-extra';
import slugify from 'slugify';
import { createApiClient } from './utils/api.js';

// Load environment variables from .env file
dotenv.config();

// Check if N8N_API_URL and N8N_API_KEY are set
if (!process.env.N8N_API_URL || !process.env.N8N_API_KEY) {
  console.error('Error: N8N_API_URL and N8N_API_KEY must be set in .env file');
  process.exit(1);
}

// Parse command line arguments (supports "all" and optional flags)
const args = process.argv.slice(2);
if (!args.length) {
  console.error('Error: Workflow target (name, ID, or "all") argument is required');
  console.log('Usage: npm run push <workflow-name-or-id> [--dry-run]');
  console.log('       npm run push -- all [--dry-run|--apply]');
  process.exit(1);
}

const [workflowTarget, ...flags] = args;
const supportedFlags = new Set(['--apply', '--dry-run']);
const unknownFlags = flags.filter(flag => !supportedFlags.has(flag));

if (unknownFlags.length) {
  console.error(`Error: Unknown flag${unknownFlags.length > 1 ? 's' : ''} ${unknownFlags.join(', ')}`);
  console.log('Supported flags: --dry-run, --apply');
  process.exit(1);
}

const hasApplyFlag = flags.includes('--apply');
const hasDryRunFlag = flags.includes('--dry-run');

if (hasApplyFlag && hasDryRunFlag) {
  console.error('Error: --apply and --dry-run cannot be used together');
  process.exit(1);
}

const targetingAll = workflowTarget.toLowerCase() === 'all';
const defaultDryRun = true;
const dryRun = hasDryRunFlag ? true : hasApplyFlag ? false : defaultDryRun;

if (dryRun && !hasDryRunFlag) {
  console.log('Running in dry-run mode (use "--apply" to push workflows).');
}

if (!targetingAll && !workflowTarget) {
  console.error('Error: Workflow name argument is required');
  process.exit(1);
}

// Set up API client with auth header
const apiClient = createApiClient(process.env.N8N_API_URL, process.env.N8N_API_KEY);

/**
 * Removes read-only properties from workflow data before API request
 * @param {Object} workflowData The workflow data to clean
 * @returns {Object} Cleaned workflow data
 */
function cleanWorkflowData(workflowData) {
  // Only include properties explicitly defined in the API schema
  const cleanData = {
    name: workflowData.name,
    nodes: workflowData.nodes.map(node => ({
      name: node.name,
      type: node.type,
      typeVersion: node.typeVersion,
      position: node.position,
      parameters: node.parameters,
      ...(node.webhookId && { webhookId: node.webhookId }),
      ...(node.disabled !== undefined && { disabled: node.disabled }),
      ...(node.notesInFlow !== undefined && { notesInFlow: node.notesInFlow }),
      ...(node.notes && { notes: node.notes }),
      ...(node.continueOnFail !== undefined && { continueOnFail: node.continueOnFail }),
      ...(node.credentials && { credentials: node.credentials }),
      ...(node.alwaysOutputData && { alwaysOutputData: node.alwaysOutputData }),
      ...(node.onError && { onError: node.onError }),
    })),
    connections: workflowData.connections,
    settings: workflowData.settings || {},
    staticData: workflowData.staticData,
  };

  return cleanData;
}

/**
 * Creates a new workflow in n8n
 * @param {Object} workflowData The workflow data to create
 * @returns {Promise<Object>} The created workflow
 */
async function createWorkflowInN8n(workflowData) {
  try {
    // Clean workflow data before sending
    const cleanedData = cleanWorkflowData(workflowData);
    const response = await apiClient.post('/workflows', cleanedData);
    const { data } = response;
    return data?.data ?? data;
  } catch (error) {
    console.error('Error creating workflow:', error.message);
    if (error.response) {
      console.error('API response:', error.response.data);
    }
    process.exit(1);
  }
}

/**
 * Updates an existing workflow in n8n
 * @param {string} id The workflow ID
 * @param {Object} workflowData The workflow data to update
 * @returns {Promise<Object>} The updated workflow
 */
async function updateWorkflowInN8n(id, workflowData) {
  try {
    // Clean workflow data before sending
    const cleanedData = cleanWorkflowData(workflowData);
    const response = await apiClient.put(`/workflows/${id}`, cleanedData);
    const { data } = response;
    return data?.data ?? data;
  } catch (error) {
    console.error('Error updating workflow:', error.message);
    if (error.response) {
      console.error('API response:', error.response.data);
    }
    process.exit(1);
  }
}

/**
 * Backup workflow file before pushing
 * @param {Object} workflowData The workflow data to backup
 * @param {string} folderPath Path to the workflow folder
 */
async function backupWorkflow(workflowData, folderPath) {
  // Check if backup is enabled - handle both string 'true' and boolean true
  const shouldBackup =
    process.env.BACKUP_WORKFLOWS_ON_PUSH === 'true' ||
    process.env.BACKUP_WORKFLOWS_ON_PUSH === true;
  if (!shouldBackup) return;

  try {
    // Create backups directory if it doesn't exist inside the workflow folder
    const backupsDir = path.join(folderPath, 'backups');
    await fs.ensureDir(backupsDir);

    // Get version history or create new
    const backupsFilePath = path.join(backupsDir, 'backups.json');
    let backupsData = { versions: [] };

    if (await fs.pathExists(backupsFilePath)) {
      backupsData = await fs.readJson(backupsFilePath);
      // Ensure versions array exists
      if (!backupsData.versions) {
        backupsData.versions = [];
      }
    }

    // Calculate new version number
    const version =
      backupsData.versions.length > 0
        ? Math.max(...backupsData.versions.map(v => v.version)) + 1
        : 1;

    // Create backup file name
    const backupFileName = `workflow_backup_v${version}_PUSH.json`;
    const backupFilePath = path.join(backupsDir, backupFileName);

    // Save backup
    await fs.writeJson(backupFilePath, workflowData, { spaces: 2 });

    // Add version info to backups.json
    backupsData.versions.push({
      version,
      file: backupFileName,
      datetime: new Date().toISOString(),
    });

    // Save updated backups data
    await fs.writeJson(backupsFilePath, backupsData, { spaces: 2 });

    console.log(`Workflow backup saved to ${backupFilePath}`);
  } catch (error) {
    console.error(`Error backing up workflow: ${error.message}`);
    // Continue with regular push even if backup fails
  }
}

/**
 * Updates the local workflow file with new data
 * @param {string} filePath Path to the workflow file
 * @param {Object} workflowData New workflow data
 */
async function updateWorkflowFile(filePath, workflowData) {
  try {
    await fs.writeJson(filePath, workflowData, { spaces: 2 });
    console.log('Local workflow file updated successfully');
  } catch (error) {
    console.error('Error updating workflow file:', error.message);
    process.exit(1);
  }
}

/**
 * Pushes a workflow folder to n8n
 * @param {string} folderName The slugified workflow folder name
 * @param {Object} options Additional options
 * @param {boolean} options.dryRun When true, only logs the intended action
 * @param {string} [options.displayName] The original workflow name (for error messaging)
 */
async function pushWorkflowByFolder(folderName, { dryRun = false, displayName } = {}) {
  try {
    const folderPath = path.join(process.cwd(), 'workflows', folderName);
    const filePath = path.join(folderPath, 'workflow.json');

    // Check if the workflow folder exists
    const folderExists = await fs.pathExists(folderPath);
    if (!folderExists) {
      const label = displayName ? `"${displayName}" (folder "${folderName}")` : `"${folderName}"`;
      console.error(`Error: Workflow folder ${label} not found`);
      process.exit(1);
    }

    // Read workflow data from file
    const workflowData = await fs.readJson(filePath);

    if (dryRun) {
      const action = workflowData.id ? 'update' : 'create';
      const idInfo = workflowData.id ? ` (ID: ${workflowData.id})` : '';
      console.log(
        `[dry-run] Would ${action} workflow: "${workflowData.name ?? displayName ?? folderName}"${idInfo}`
      );
      return;
    }

    // Backup workflow before pushing
    await backupWorkflow(workflowData, folderPath);

    console.log(`Pushing workflow: "${workflowData.name}" to n8n...`);

    let updatedWorkflow;
    if (!workflowData.id) {
      // Create new workflow if no ID exists
      console.log('No workflow ID found, creating new workflow...');
      updatedWorkflow = await createWorkflowInN8n(workflowData);
      console.log(`New workflow created with ID: ${updatedWorkflow.id}`);
    } else {
      // Update existing workflow
      console.log(`Updating existing workflow with ID: ${workflowData.id}`);
      updatedWorkflow = await updateWorkflowInN8n(workflowData.id, workflowData);
    }

    // Make sure to preserve the ID in our local file
    updatedWorkflow.id = updatedWorkflow.id || workflowData.id;

    // Update local file with latest data from n8n
    await updateWorkflowFile(filePath, updatedWorkflow);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

/**
 * Resolves the workflow folder for a given target (name, slug, or ID)
 * @param {string} target The requested workflow target
 * @returns {Promise<{ folderName: string, displayName?: string }>}
 */
async function resolveWorkflowFolder(target) {
  const workflowsDir = path.join(process.cwd(), 'workflows');

  const slugTarget = slugify(target, { lower: true });
  const directPath = path.join(workflowsDir, target);
  const slugPath = path.join(workflowsDir, slugTarget);

  if (await fs.pathExists(directPath)) {
    const stats = await fs.stat(directPath);
    if (stats.isDirectory()) {
      return { folderName: target };
    }
  }

  if (target !== slugTarget && (await fs.pathExists(slugPath))) {
    const stats = await fs.stat(slugPath);
    if (stats.isDirectory()) {
      return { folderName: slugTarget, displayName: target };
    }
  }

  // Look up by workflow ID
  const entries = await fs
    .readdir(workflowsDir, { withFileTypes: true })
    .catch(error => {
      if (error.code === 'ENOENT') {
        console.error('Error: Workflows directory not found.');
        process.exit(1);
      }
      throw error;
    });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const folderName = entry.name;
    const filePath = path.join(workflowsDir, folderName, 'workflow.json');

    try {
      const workflowData = await fs.readJson(filePath);
      if (workflowData?.id === target) {
        return { folderName, displayName: workflowData.name ?? undefined };
      }
    } catch {
      // Ignore invalid/missing workflow.json files during resolution
    }
  }

  console.error(
    `Error: Workflow folder "${target}" (folder "${slugTarget}") not found and no workflow with ID "${target}" exists.`
  );
  process.exit(1);
}

/**
 * Pushes a workflow by target (name, slug, or ID)
 * @param {string} target The workflow identifier provided by the user
 * @param {Object} options Additional options
 */
async function pushWorkflowByTarget(target, options = {}) {
  const { folderName, displayName } = await resolveWorkflowFolder(target);
  await pushWorkflowByFolder(folderName, { ...options, displayName });
}

/**
 * Pushes every workflow found in the local workflows directory
 * @param {Object} options Additional options
 * @param {boolean} options.dryRun When true, only logs intended actions
 */
async function pushAllWorkflows({ dryRun = false } = {}) {
  try {
    const workflowsDir = path.join(process.cwd(), 'workflows');

    const entries = await fs.readdir(workflowsDir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') {
        console.error('Error: Workflows directory not found.');
        process.exit(1);
      }
      throw error;
    });

    const workflowFolders = entries.filter(entry => entry.isDirectory()).map(entry => entry.name);

    if (!workflowFolders.length) {
      console.log('No workflows found to push.');
      return;
    }

    if (dryRun) {
      console.log('Dry-run enabled: Will not push updates to n8n.');
    }

    let processed = 0;
    for (const folderName of workflowFolders) {
      console.log(`\nProcessing workflow folder: ${folderName}`);
      await pushWorkflowByFolder(folderName, { dryRun });
      processed += 1;
    }

    console.log(
      `\nProcessed ${processed} workflow${processed === 1 ? '' : 's'}${dryRun ? ' (dry-run)' : ''}.`
    );
    if (dryRun) {
      console.log('Running in dry-run mode (use "--apply" to push workflows).');
    }
  } catch (error) {
    console.error('Error pushing workflows:', error.message);
    process.exit(1);
  }
}

// Execute the appropriate push command based on the target
if (targetingAll) {
  pushAllWorkflows({ dryRun });
} else {
  pushWorkflowByTarget(workflowTarget, { dryRun });
}
