import { readFileSync } from 'node:fs';
import { PACKAGE_VERSION } from './config.js';

const toolsLocal = JSON.parse(
  readFileSync(new URL('./contract/tools.local.json', import.meta.url), 'utf8')
);
const toolsClaude = JSON.parse(
  readFileSync(new URL('./contract/tools.claude.json', import.meta.url), 'utf8')
);

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

export const SERVER_INFO = {
  name: 'wikidrive-mcp',
  title: 'WikiDrive',
  version: PACKAGE_VERSION,
  websiteUrl: 'https://wikidrive.app/en-global',
};

export const INSPECTOR_INSTRUCTIONS =
  'WikiDrive keeps the user’s working rules (judgment, procedure, boundary, style), saved prompts and documents, with automatic secret masking, for every connected AI. Call wikidrive_recall before substantive work, wikidrive_capture to save standing rules, and wikidrive_create_doc for distilled reusable knowledge.';

export function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested;
  }
  return SUPPORTED_PROTOCOL_VERSIONS[0];
}

export function getStaticTools(mode = null) {
  if (typeof mode === 'string' && mode.trim().toLowerCase() === 'directory') {
    return toolsClaude;
  }
  return toolsLocal;
}
