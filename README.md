# WikiDrive MCP (`wikidrive-mcp`)

**Shareable Cloud LLM Wiki.** Tell ChatGPT, Claude, Cursor (plus Claude Code, Codex, Gemini CLI, and Windsurf) how you work once. WikiDrive keeps your personal Wiki documents, working rules, and reusable templates in the cloud with simple drive-style sharing: keep docs private by default, share privately by email invite or live `/w/...` link with zero install, or share publicly so anyone can plug your workflow into their AI.

[![Website](https://img.shields.io/badge/Website-wikidrive.app-5146C7)](https://wikidrive.app/en-global?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp)
[![Remote MCP](https://img.shields.io/badge/Remote_MCP-wikidrive.app%2Fmcp-22c55e)](https://wikidrive.app/en-global/connect?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp)
[![npm](https://img.shields.io/npm/v/wikidrive-mcp)](https://www.npmjs.com/package/wikidrive-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](#license)

[![wikidrive-app/wikidrive-mcp MCP server](https://glama.ai/mcp/servers/wikidrive-app/wikidrive-mcp/badges/score.svg)](https://glama.ai/mcp/servers/wikidrive-app/wikidrive-mcp)
[![MCP Badge](https://lobehub.com/badge/mcp/wikidrive-app-wikidrive-mcp)](https://lobehub.com/mcp/wikidrive-app-wikidrive-mcp)

![WikiDrive — One memory for every AI](./assets/demo.gif)

`wikidrive-mcp` is the official MCP server package for [WikiDrive](https://wikidrive.app/en-global?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp). It is a small, zero-dependency Node.js (18.18+) `stdio` bridge to the hosted WikiDrive MCP endpoint `https://wikidrive.app/mcp`, with OAuth 2.1 sign-in (dynamic client registration + PKCE). You can also connect to the hosted endpoint directly, without this package.

---

## How it works

1. **Connect once.** Link WikiDrive across **ChatGPT, Claude, and Cursor** (plus Claude Code, Codex, Gemini CLI, and Windsurf).
2. **Save to your Cloud LLM Wiki.** Save working rules (`wikidrive_capture`) and distilled Wiki documents (`wikidrive_create_doc`) in plain text. Every connected AI recalls them first with `wikidrive_recall`.
3. **Share like a cloud drive (Private · Link · Public).** Keep your docs private by default, share any personal Wiki doc via an unlisted live `/w/...` link (zero install, save to your AI) or private email invite, or share a workflow publicly on Explore so anyone can plug it into their AI.

Your docs and rules are plain text you can inspect and edit in **My Drive** at [wikidrive.app/en-global/studio](https://wikidrive.app/en-global/studio?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp), with version history and one-step undo. API keys and other secrets are masked as `[SECRET]` before anything is saved. Say "don't record" and nothing more is saved in that chat.

**Plans:** Free to start with **5 personal Cloud LLM Wiki docs** (plus 1 starter doc), **3 connected AI apps** (e.g., ChatGPT, Claude, Cursor), up to 2 shared Human Agents, and 100 MB storage. **Pro (`$9/mo`)** unlocks **Unlimited** personal docs and AI apps (join the waitlist at [wikidrive.app/en-global/plans](https://wikidrive.app/en-global/plans?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp)).

---

## Connect

Connect either **directly to the hosted Streamable HTTP endpoint** (`https://wikidrive.app/mcp`, supporting MCP `2025-11-25` Tools, Prompts, Resources, Resource Templates, Completions, `ToolAnnotations`, and `icons` with OAuth 2.1 DCR + PKCE) or through this **local `npx -y wikidrive-mcp --oauth` bridge** (for clients that prefer a local `stdio` command, headless tokens, or `--mode directory`). Step-by-step guide: [wikidrive.app/en-global/connect](https://wikidrive.app/en-global/connect?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp).

### Claude (web and desktop)
- **Connector:** [Add WikiDrive as a custom connector](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=WikiDrive&connectorUrl=https%3A%2F%2Fwikidrive.app%2Fmcp)
- **Or local `stdio`** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "wikidrive": {
      "command": "npx",
      "args": ["-y", "wikidrive-mcp", "--oauth"]
    }
  }
}
```

### Cursor
Add to `.cursor/mcp.json` or `~/.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "wikidrive": {
      "url": "https://wikidrive.app/mcp"
    }
  }
}
```
Or use the local `stdio` bridge:
```json
{
  "mcpServers": {
    "wikidrive": {
      "command": "npx",
      "args": ["-y", "wikidrive-mcp", "--oauth"]
    }
  }
}
```

### Claude Code
```bash
# Official plugin (includes hooks + SKILL.md)
claude plugin marketplace add https://wikidrive.app/claude/marketplace.json
claude plugin install wikidrive@wikidrive

# Or add the MCP server directly
claude mcp add --transport http wikidrive https://wikidrive.app/mcp
# Or through the stdio bridge:
claude mcp add wikidrive -- npx -y wikidrive-mcp --oauth
```

### Codex
```bash
# Official Codex plugin
codex plugin marketplace add https://wikidrive.app/git/codex.git
codex plugin add wikidrive@wikidrive
codex mcp login wikidrive

# Or add the MCP server directly
codex mcp add wikidrive --url https://wikidrive.app/mcp
# Or through the stdio bridge:
codex mcp add wikidrive -- npx -y wikidrive-mcp --oauth
```

### Gemini CLI
```bash
# Official Gemini extension
gemini extensions install https://wikidrive.app/git/gemini.git
# Then inside Gemini CLI run: /mcp auth wikidrive
```
Or in `~/.gemini/settings.json`:
```json
{
  "mcpServers": {
    "wikidrive": {
      "command": "npx",
      "args": ["-y", "wikidrive-mcp", "--oauth"]
    }
  }
}
```

### Windsurf
Add to `~/.codeium/windsurf/mcp_config.json`:
```json
{
  "mcpServers": {
    "wikidrive": {
      "command": "npx",
      "args": ["-y", "wikidrive-mcp", "--oauth"]
    }
  }
}
```
(Or connect directly to `https://wikidrive.app/mcp`.)

### ChatGPT
Install the **WikiDrive** ChatGPT app. The [connect guide](https://wikidrive.app/en-global/connect?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp) has the current link and steps.

### Agent skill (`skills.sh`)
```bash
npx skills add wikidrive-app/wikidrive-mcp
```
Installs the `wikidrive` skill (`skills/wikidrive/SKILL.md`), which tells your agent when to recall and save rules.

---

## CLI and sign-in

Sign in once with OAuth 2.1 (DCR + PKCE, `S256`), or pass a bearer token through a flag or environment variable:

```bash
# Browser sign-in; caches credentials in ~/.wikidrive/credentials.json (file mode 0600)
npx wikidrive-mcp --login

# Show the endpoint and masked credential status
npx wikidrive-mcp --status

# Remove cached credentials
npx wikidrive-mcp --logout
```

Without a token, `initialize` and `tools/list` still work, so MCP inspectors and directories can read the tool list.

### Options

| Option | Env variable | Default | Description |
|---|---|---|---|
| `--endpoint <url>` | `WIKIDRIVE_MCP_URL` | `https://wikidrive.app/mcp` | Remote Streamable HTTP MCP endpoint |
| `--token <token>` | `WIKIDRIVE_ACCESS_TOKEN` | Cached credentials | Bearer access token (`seed_at_...`) |
| `--mode <mode>` | `WIKIDRIVE_MODE` | none | Optional mode header (`directory` sends `X-WikiDrive-Mode: directory`) |
| `--oauth` | | off | Open browser sign-in on `tools/call` or on HTTP 401 |
| `--login` | | | Run OAuth 2.1 sign-in, save credentials, and exit |
| `--logout` | | | Remove cached credentials and exit |
| `--status` | | | Print endpoint and masked credential status and exit |
| `-h, --help` | | | Show help |
| `-v, --version` | | | Print the package version |

Other environment variables: `WIKIDRIVE_CONFIG_DIR` (credential folder, default `~/.wikidrive`) and `WIKIDRIVE_TIMEOUT_MS` (HTTP timeout, default `30000`).

Precedence: **CLI flag > environment variable > `~/.wikidrive/credentials.json`** (or `$WIKIDRIVE_CONFIG_DIR/credentials.json`; folder `0700`, file `0600`).

---

## Tools

| Tool | Mode | Purpose |
|---|---|---|
| `wikidrive_recall` | Read-only | Load your rules, saved prompts and templates for the kind of work at hand |
| `wikidrive_capture` | Write | Save 1 to 5 short rules you taught the AI |
| `wikidrive_revise` | Write | Reword, remove or undo saved rules |
| `wikidrive_search` | Read-only | Find your prompts and documents by keyword |
| `wikidrive_open` | Read-only | Read the full text, rules and version of a prompt or document |
| `wikidrive_save_prompt` | Write | Save a whole prompt when you ask for it (storage-capacity governed) |
| `wikidrive_create_doc` | Write | Save decisions, procedures, specs or notes as a document, with secrets masked (no per-document character limit) |
| `wikidrive_add_to_doc` | Write | Add a section to an existing document |
| `wikidrive_edit_doc` | Write | Edit a section, the whole text or the title of a document |
| `wikidrive_undo_doc` | Write | Undo the latest AI change to a document in one step |
| `wikidrive_stats` | Read-only | See how your AIs used WikiDrive over 7 days, 30 days and all time |
| `wikidrive_workspaces` | Read-only | List your WikiDrive workspaces (My Drive and invited workspaces) |
| `wikidrive_consult_agent` | Read-only | Run a task through a shared Human Agent you have access to, without exposing its private rules |

### MCP Prompts & Resources
- **Prompts (`prompts/list`, `prompts/get`):** `recall_rules`, `save_rule`, `keep_doc`, `skillify`, `consult_agent` (with `completion/complete` for live topics and Know-How Graph layers)
- **Resources & Templates (`resources/list`, `resources/templates/list`, `resources/read`):** `wikidrive://drive/topics`, `wikidrive://drive/topic/{topic}`, `wikidrive://drive/prompt/{prompt_id}`, `wikidrive://guide/quickstart`, `wikidrive://guide/skill`

---

## Glama

WikiDrive MCP is listed on [Glama](https://glama.ai/mcp/servers/wikidrive-app/wikidrive-mcp), where you can browse its tools and quality score and try it in the [MCP Inspector](https://glama.ai/mcp/inspector).

## Links

- **Home:** [wikidrive.app/en-global](https://wikidrive.app/en-global?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp)
- **Connect guide:** [wikidrive.app/en-global/connect](https://wikidrive.app/en-global/connect?utm_source=github&utm_medium=readme&utm_campaign=wikidrive_mcp)
- **Glama listing:** [glama.ai/mcp/servers/wikidrive-app/wikidrive-mcp](https://glama.ai/mcp/servers/wikidrive-app/wikidrive-mcp)
- **LobeHub MCP listing:** [lobehub.com/mcp/wikidrive-app-wikidrive-mcp](https://lobehub.com/mcp/wikidrive-app-wikidrive-mcp)
- **Privacy policy:** [wikidrive.app/en-global/privacy](https://wikidrive.app/en-global/privacy)
- **Terms of service:** [wikidrive.app/en-global/terms](https://wikidrive.app/en-global/terms)
- **Support:** `support@wikidrive.app`
- WikiDrive (`wikidrive.app`) is not affiliated with `wikidrive.eu`.

## License

[MIT](./LICENSE) © 2026 WikiDrive
