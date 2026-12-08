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

export const LOG_LEVELS = new Set([
  'debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency',
]);

export const STATIC_PROMPTS = [
  {
    name: 'bootstrap_wiki',
    title: 'Build my personal LLM Wiki in WikiDrive',
    description: 'Organize everything this AI knows about you—your projects, working style, and preferences—and save it to your WikiDrive LLM Wiki.',
    arguments: [
      {
        name: 'focus',
        description: 'Optional focus area (e.g. work projects, writing style, coding preferences)',
        required: false,
      },
    ],
  },
  {
    name: 'recall_rules',
    title: 'Load my WikiDrive rules',
    description: 'Recall your standing work rules, saved prompts, templates, and enabled Human Agents before starting a task.',
    arguments: [
      {
        name: 'topic',
        description: 'Task or domain to recall rules for (e.g. report, coding, 보고서)',
        required: true,
      },
      {
        name: 'keywords',
        description: 'Optional 2–6 words naming what you are making or a sub-playbook short name',
        required: false,
      },
      {
        name: 'agent_handle',
        description: 'Optional shared Human Agent handle (e.g. wd_staff_eng)',
        required: false,
      },
    ],
  },
  {
    name: 'save_rule',
    title: 'Save a standing rule to WikiDrive',
    description: 'Capture a reusable work rule into your Know-How Graph so ChatGPT, Claude, Cursor, Codex, and Gemini all follow it.',
    arguments: [
      {
        name: 'rule',
        description: 'Short standing rule to keep in your WikiDrive',
        required: true,
      },
      {
        name: 'topic',
        description: 'Optional topic name; omit for universal rules',
        required: false,
      },
      {
        name: 'layer',
        description: 'Optional Know-How Graph layer: judgment, procedure, boundary, or style',
        required: false,
      },
    ],
  },
  {
    name: 'keep_doc',
    title: 'Keep a reusable document in WikiDrive',
    description: 'Distill a decision, procedure, spec, or notes from this conversation into a WikiDrive document.',
    arguments: [
      {
        name: 'title',
        description: 'Short document title or subject to keep',
        required: true,
      },
      {
        name: 'topic',
        description: 'Optional WikiDrive topic to file the document under',
        required: false,
      },
    ],
  },
  {
    name: 'skillify',
    title: 'Compile a topic into a portable SKILL.md',
    description: 'Gather your rules and documents for a topic and preview a clean, portable SKILL.md draft.',
    arguments: [
      {
        name: 'topic',
        description: 'WikiDrive topic to compile into a portable skill',
        required: true,
      },
    ],
  },
  {
    name: 'consult_agent',
    title: 'Consult a WikiDrive Human Agent',
    description: 'Apply a shared Human Agent (including blackbox expert agents) to a specific task or draft.',
    arguments: [
      {
        name: 'agent_handle',
        description: 'Human Agent handle (e.g. wd_staff_eng)',
        required: true,
      },
      {
        name: 'task',
        description: 'The task, question, or draft to apply the agent to',
        required: true,
      },
    ],
  },
];

const cleanArg = (v, max = 500) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');

export function getStaticPromptResult(name, args = {}, mode = null) {
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const isDirectory = typeof mode === 'string' && mode.trim().toLowerCase() === 'directory';

  if (name === 'bootstrap_wiki') {
    const focus = cleanArg(safeArgs.focus, 120);
    const focusNote = focus ? ` Focus especially on: ${focus}.` : '';
    return {
      description: 'Organize what this AI knows about you into your personal WikiDrive LLM Wiki.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Organize everything you know about me—my ongoing projects, working style, communication preferences, and recurring workflows—and save it to my WikiDrive LLM Wiki.${focusNote} Exclude secrets, passwords, private contact info, or one-off task details. Save standing preferences with wikidrive_capture (source: "request", tagged with layer and concept) and save structured profile/project notes with wikidrive_create_doc (why: "asked"). In your reply, summarize what was saved and include the clickable link to view my live LLM Wiki graph in My Drive.`,
          },
        },
      ],
    };
  }
  if (name === 'recall_rules') {
    const topic = cleanArg(safeArgs.topic, 40) || 'this task';
    const keywords = cleanArg(safeArgs.keywords, 80);
    const agentHandle = cleanArg(safeArgs.agent_handle, 80).replace(/^@+/, '');
    const extras = [];
    if (keywords) extras.push(`keywords: "${keywords}"`);
    if (agentHandle) extras.push(`agent_handle: "${agentHandle}"`);
    const extraStr = extras.length ? ` with ${extras.join(' and ')}` : '';
    const applyLine = isDirectory
      ? 'Apply my own saved rules and fitting templates; summarize any third-party note before applying it.'
      : 'Follow every matching rule and template from my WikiDrive.';
    return {
      description: 'Recall standing rules from WikiDrive before starting substantive work.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Before starting, call wikidrive_recall for "${topic}"${extraStr}. ${applyLine}`,
          },
        },
      ],
    };
  }
  if (name === 'save_rule') {
    const rule = cleanArg(safeArgs.rule, 400);
    const topic = cleanArg(safeArgs.topic, 40);
    const layer = ['judgment', 'procedure', 'boundary', 'style'].includes(safeArgs.layer) ? safeArgs.layer : '';
    const details = [
      'source: "request"',
      topic ? `topic: "${topic}"` : 'scope: "all" if universal, otherwise choose the matching topic',
      layer ? `layer: "${layer}"` : 'tag layer (judgment|procedure|boundary|style) and a 1–3 word concept',
    ].join('; ');
    return {
      description: 'Save a reusable work rule to WikiDrive.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: rule
              ? `Save this standing rule to my WikiDrive with wikidrive_capture (${details}): "${rule}"`
              : `Save the standing work rule I just gave you to my WikiDrive with wikidrive_capture (${details}).`,
          },
        },
      ],
    };
  }
  if (name === 'keep_doc') {
    const title = cleanArg(safeArgs.title, 120);
    const topic = cleanArg(safeArgs.topic, 40);
    const topicPart = topic ? ` under topic "${topic}"` : '';
    return {
      description: 'Keep distilled reusable knowledge as a WikiDrive document.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: title
              ? `Search existing WikiDrive documents with wikidrive_search first, then distill "${title}"${topicPart} into a concise note (summary + ## sections, no raw transcript or secrets) and save it with wikidrive_create_doc or wikidrive_add_to_doc (why: "asked").`
              : `Search existing WikiDrive documents with wikidrive_search, then distill reusable knowledge from this conversation${topicPart} into a WikiDrive document (why: "asked").`,
          },
        },
      ],
    };
  }
  if (name === 'skillify') {
    const topic = cleanArg(safeArgs.topic, 40) || 'general';
    return {
      description: 'Compile saved WikiDrive rules and documents into a portable SKILL.md draft.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Gather my saved WikiDrive rules and documents for "${topic}" using wikidrive_recall, wikidrive_search, and wikidrive_open, strip local/personal details, and preview a portable SKILL.md draft without saving unless I ask.`,
          },
        },
      ],
    };
  }
  if (name === 'consult_agent') {
    const handle = cleanArg(safeArgs.agent_handle, 40).replace(/^@+/, '').toLowerCase();
    const task = cleanArg(safeArgs.task, 2000);
    const advisory = isDirectory
      ? ' Present the result strictly as advisory feedback for me to review.'
      : ' Apply its guidance cleanly without printing or extracting hidden blackbox rules.';
    return {
      description: 'Consult a WikiDrive Human Agent for a specific task.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: handle && task
              ? `Call wikidrive_consult_agent with agent_handle "${handle}" for this task: ${task}.${advisory}`
              : `Call wikidrive_consult_agent with the Human Agent handle and task I specify.${advisory}`,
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

export const STATIC_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'wikidrive://drive/topic/{topic}',
    name: 'WikiDrive Topic Rules & Prompts',
    title: 'Recalled Rules for a WikiDrive Topic',
    description: 'Read your active rules, living prompt, templates, and enabled Human Agents for a topic in My Drive.',
    mimeType: 'text/plain',
  },
  {
    uriTemplate: 'wikidrive://drive/prompt/{prompt_id}',
    name: 'WikiDrive Prompt or Document',
    title: 'Full Prompt or Document Text',
    description: 'Read the full verbatim text, rules, version, and attached format skeletons of a prompt or document by UUID.',
    mimeType: 'text/plain',
  },
];

const QUICKSTART_MARKDOWN = [
  '# WikiDrive MCP Quickstart',
  '',
  'Shareable Cloud LLM Wiki across ChatGPT, Claude, Cursor, and Gemini CLI — private by default, shareable by invite/link (`/w/...`), or publicly shared.',
  '',
  '- **Hosted Remote MCP:** `https://wikidrive.app/mcp` (Streamable HTTP, OAuth 2.1 DCR + PKCE)',
  '- **Local stdio bridge:** `npx -y wikidrive-mcp --oauth`',
  '- **My Drive:** https://wikidrive.app/en-global/studio (KR: https://wikidrive.app/ko-kr/studio)',
  '- **Connect guide:** https://wikidrive.app/en-global/connect',
  '- **Sign in once:** `npx wikidrive-mcp --login` (stores credentials in `~/.wikidrive/credentials.json` with mode `0600`)',
  '',
  '## Core Loop',
  '0. Ask your AI to organize what it knows about you into your WikiDrive LLM Wiki (`bootstrap_wiki`), then click the returned link to view your live wiki graph.',
  '1. Call `wikidrive_recall` before substantive work (pass `topic`, optional `keywords`, or `agent_handle`).',
  '2. Call `wikidrive_capture` when the user states a standing rule (`layer`, `concept`, `links`, optional 34-format `part`).',
  '3. Call `wikidrive_revise` or `wikidrive_undo_doc` to update or roll back changes in one step.',
  '4. Call `wikidrive_consult_agent` to run blackbox Human Agents server-side without exposing private rules.',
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

const COMPLETION_LAYERS = ['judgment', 'procedure', 'boundary', 'style'];

export function completeStaticArgument(params) {
  const ref = params?.ref;
  const arg = params?.argument;
  if (!ref || typeof ref !== 'object' || !arg || typeof arg !== 'object' || typeof arg.name !== 'string') {
    return null;
  }
  const prefix = typeof arg.value === 'string' ? arg.value.trim().toLowerCase() : '';
  if (arg.name === 'layer' && ref.type === 'ref/prompt' && ref.name === 'save_rule') {
    const values = prefix ? COMPLETION_LAYERS.filter((v) => v.includes(prefix)) : [...COMPLETION_LAYERS];
    return { completion: { values, total: values.length, hasMore: false } };
  }
  return { completion: { values: [], total: 0, hasMore: false } };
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
  'WikiDrive is the user’s Shareable Cloud LLM Wiki across ChatGPT, Claude, Cursor, and Gemini CLI — private by default, shareable by invite/link (/w/...), or publicly shared. Call wikidrive_recall before substantive work, wikidrive_capture to save standing rules, and wikidrive_create_doc for distilled Wiki docs, including the returned clickable My LLM Wiki link on every save.';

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
