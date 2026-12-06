import { readFileSync } from 'node:fs';
import { PACKAGE_VERSION } from './config.js';

const toolsLocal = JSON.parse(
  readFileSync(new URL('./contract/tools.local.json', import.meta.url), 'utf8')
);
const toolsClaude = JSON.parse(
  readFileSync(new URL('./contract/tools.claude.json', import.meta.url), 'utf8')
);

const skillMarkdown = readFileSync(new URL('../skills/wikidrive/SKILL.md', import.meta.url), 'utf8');

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const STATIC_PROMPTS = [
  {
    name: 'recall_rules',
    title: 'Load my WikiDrive rules',
    description: 'Recall your standing work rules, saved prompts, and templates before starting a task.',
    arguments: [
      {
        name: 'topic',
        description: 'Task or domain to recall rules for (e.g. report, code-review, email)',
        required: true,
      },
    ],
  },
  {
    name: 'save_rule',
    title: 'Save a standing rule to WikiDrive',
    description: 'Capture a reusable work rule so ChatGPT, Claude, Cursor, Codex, and Gemini all follow it.',
    arguments: [
      {
        name: 'rule',
        description: 'Short standing rule to keep in your WikiDrive',
        required: true,
      },
    ],
  },
];

export function getStaticPromptResult(name, args = {}) {
  if (name === 'recall_rules') {
    const topic = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim() : 'this task';
    return {
      description: 'Recall standing rules from WikiDrive before starting substantive work.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Before starting, call wikidrive_recall for "${topic}" and follow every matching rule from my WikiDrive.`,
          },
        },
      ],
    };
  }
  if (name === 'save_rule') {
    const rule = typeof args.rule === 'string' && args.rule.trim() ? args.rule.trim() : '';
    return {
      description: 'Save a reusable work rule to WikiDrive.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: rule
              ? `Save this standing rule to my WikiDrive with wikidrive_capture: "${rule}"`
              : 'Save the standing work rule I just gave you to my WikiDrive with wikidrive_capture.',
          },
        },
      ],
    };
  }
  return null;
}

export const STATIC_RESOURCES = [
  {
    uri: 'wikidrive://guide/quickstart',
    name: 'WikiDrive Quickstart Guide',
    title: 'WikiDrive Quickstart & Cross-AI Connect Guide',
    description: 'How to connect WikiDrive MCP across ChatGPT, Claude, Cursor, Claude Code, Codex, and Gemini CLI.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'wikidrive://guide/skill',
    name: 'WikiDrive Agent Skill (SKILL.md)',
    title: 'WikiDrive Agent Skill Specification',
    description: 'Agent instructions for recalling rules before work and saving standing preferences cleanly.',
    mimeType: 'text/markdown',
  },
];

const QUICKSTART_MARKDOWN = [
  '# WikiDrive MCP Quickstart',
  '',
  'Your AI forgets. WikiDrive does not.',
  '',
  '- **Hosted Remote MCP:** `https://wikidrive.app/mcp` (Streamable HTTP, OAuth 2.1 DCR + PKCE)',
  '- **Local stdio bridge:** `npx -y wikidrive-mcp --oauth`',
  '- **Connect guide:** https://wikidrive.app/en-global/connect',
  '- **Sign in once:** `npx wikidrive-mcp --login` (stores credentials in `~/.wikidrive/credentials.json` with mode `0600`)',
  '',
  '## Core Loop',
  '1. Call `wikidrive_recall` before substantive work.',
  '2. Call `wikidrive_capture` when the user states a standing rule.',
  '3. Call `wikidrive_revise` or `wikidrive_undo_doc` to update or roll back changes in one step.',
].join('\n');

export function readStaticResource(uri) {
  if (uri === 'wikidrive://guide/quickstart') {
    return {
      uri,
      mimeType: 'text/markdown',
      text: QUICKSTART_MARKDOWN,
    };
  }
  if (uri === 'wikidrive://guide/skill') {
    return {
      uri,
      mimeType: 'text/markdown',
      text: skillMarkdown,
    };
  }
  return null;
}

export const SERVER_INFO = {
  name: 'wikidrive-mcp',
  title: 'WikiDrive',
  version: PACKAGE_VERSION,
  websiteUrl: 'https://wikidrive.app/en-global',
  icons: [
    {
      src: 'https://wikidrive.app/icon-192.png',
      mimeType: 'image/png',
      sizes: ['192x192'],
    },
  ],
};

export const INSPECTOR_INSTRUCTIONS =
  'WikiDrive keeps the user’s working rules (judgment, procedure, boundary, style), saved prompts and documents in My Drive, with automatic secret masking, for every connected AI. Call wikidrive_recall before substantive work, wikidrive_capture to save standing rules, and wikidrive_create_doc for distilled reusable knowledge.';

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
