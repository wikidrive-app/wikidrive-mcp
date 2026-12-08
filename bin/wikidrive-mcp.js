#!/usr/bin/env node
import {
  authenticate,
  clearCredentials,
  ConfigError,
  createBridge,
  maskToken,
  PACKAGE_VERSION,
  resolveConfig,
} from '../src/index.js';

function printHelp() {
  process.stdout.write(`wikidrive-mcp v${PACKAGE_VERSION}
MCP stdio bridge for WikiDrive (https://wikidrive.app/mcp)

Usage:
  wikidrive-mcp [options]

Options:
  --endpoint <url>   Remote MCP endpoint (default: https://wikidrive.app/mcp or WIKIDRIVE_MCP_URL)
  --token <token>    WikiDrive OAuth access token (or WIKIDRIVE_ACCESS_TOKEN)
  --mode <mode>      Optional mode header (e.g. "directory" -> X-WikiDrive-Mode: directory)
  --oauth            Allow interactive browser OAuth during tools/call or on HTTP 401
  --login            Run OAuth 2.1 DCR+PKCE login, save credentials, and exit
  --logout           Remove cached credentials from ~/.wikidrive/credentials.json and exit
  --status           Print resolved endpoint and masked credential status and exit
  -h, --help         Show this help message
  -v, --version      Show version number

Environment Variables:
  WIKIDRIVE_MCP_URL       Override remote MCP endpoint
  WIKIDRIVE_ACCESS_TOKEN  Bearer access token (seed_at_...)
  WIKIDRIVE_MODE          Optional mode override (e.g. "directory")
  WIKIDRIVE_CONFIG_DIR    Override credential directory (default: ~/.wikidrive)
  WIKIDRIVE_TIMEOUT_MS    HTTP timeout in milliseconds (default: 30000)
`);
}

async function main() {
  let config;
  try {
    config = await resolveConfig({ argv: process.argv.slice(2), env: process.env });
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`[wikidrive-mcp] Configuration error: ${err.message}\n`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  if (config.help) {
    printHelp();
    return;
  }

  if (config.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return;
  }

  if (config.logout) {
    await clearCredentials(config.credentialsPath);
    process.stdout.write(`Cleared credentials at ${config.credentialsPath}\n`);
    return;
  }

  if (config.status) {
    const expired = Boolean(config.expiresAt && Number.isFinite(Date.parse(config.expiresAt)) && Date.parse(config.expiresAt) <= Date.now());
    process.stdout.write(
      JSON.stringify(
        {
          version: PACKAGE_VERSION,
          endpoint: config.endpoint,
          authenticated: Boolean(config.token),
          tokenSource: config.tokenSource,
          tokenMasked: maskToken(config.token),
          mode: config.mode || 'default',
          credentialsPath: config.credentialsPath,
          expiresAt: config.expiresAt,
          expired,
        },
        null,
        2
      ) + '\n'
    );
    return;
  }

  if (config.login) {
    try {
      const record = await authenticate({
        endpoint: config.endpoint,
        credentialsPath: config.credentialsPath,
        httpTimeoutMs: config.timeoutMs,
      });
      process.stdout.write(
        `Connected to ${record.origin} (${maskToken(record.access_token)}). Saved credentials to ${config.credentialsPath}\n`
      );
    } catch (err) {
      process.stderr.write(`[wikidrive-mcp] Login failed: ${err.message}\n`);
      process.exitCode = 1;
    }
    return;
  }

  const bridge = createBridge({ config });
  await bridge.start();
}

main().catch((err) => {
  process.stderr.write(`[wikidrive-mcp] Fatal error: ${err?.stack || err}\n`);
  process.exitCode = 1;
});
