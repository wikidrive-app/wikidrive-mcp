import readline from 'node:readline';
import { authenticate } from './auth.js';
import {
  completeStaticArgument,
  getStaticPromptResult,
  getStaticTools,
  INSPECTOR_INSTRUCTIONS,
  LOG_LEVELS,
  negotiateProtocolVersion,
  readStaticResource,
  SERVER_INFO,
  chatPrompts,
  STATIC_RESOURCES,
  STATIC_RESOURCE_TEMPLATES,
} from './contract.js';
import { createHttpTransport, UnauthorizedError } from './transport.js';

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id, error: err };
}

function isValidRequest(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return false;
  if ('id' in msg && msg.id !== null) {
    const idOk = typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isFinite(msg.id));
    if (!idOk) return false;
  }
  return true;
}

export function createBridge({
  config,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  transport = null,
  authenticateFn = authenticate,
  fetchFn = fetch,
}) {
  const log = (msg) => {
    stderr.write(`${msg}\n`);
  };

  const httpTransport =
    transport ||
    createHttpTransport({
      endpoint: config.endpoint,
      token: config.token,
      tokenSource: config.tokenSource,
      refreshToken: config.refreshToken,
      clientId: config.clientId,
      credentialsPath: config.credentialsPath,
      mode: config.mode,
      timeoutMs: config.timeoutMs,
      allowInteractiveOAuth: config.oauth,
      fetchFn,
      authenticateFn,
      log,
    });

  let lastInitializeParams = null;

  function writeMessage(msg) {
    if (!msg) return;
    stdout.write(`${JSON.stringify(msg)}\n`);
  }

  function localFallbackFor(msg) {
    if (msg.method === 'prompts/list') {
      return rpcResult(msg.id, { prompts: chatPrompts(msg.params?._meta?.['openai/locale'] || process.env.LC_ALL || process.env.LANG) });
    }
    if (msg.method === 'prompts/get') {
      const promptResult = getStaticPromptResult(msg.params?.name, msg.params?.arguments, config.mode);
      return promptResult
        ? rpcResult(msg.id, promptResult)
        : rpcError(msg.id, -32602, `Unknown prompt: ${msg.params?.name || ''}`);
    }
    if (msg.method === 'resources/templates/list') {
      return rpcResult(msg.id, { resourceTemplates: STATIC_RESOURCE_TEMPLATES });
    }
    if (msg.method === 'resources/read') {
      const resource = readStaticResource(msg.params?.uri);
      return resource ? rpcResult(msg.id, { contents: [resource] }) : null;
    }
    if (msg.method === 'completion/complete') {
      const completed = completeStaticArgument(msg.params);
      return completed ? rpcResult(msg.id, completed) : rpcError(msg.id, -32602, 'Invalid params');
    }
    if (msg.method === 'logging/setLevel') {
      const lvl = msg.params?.level;
      return typeof lvl === 'string' && LOG_LEVELS.has(lvl)
        ? rpcResult(msg.id, {})
        : rpcError(msg.id, -32602, 'Invalid params');
    }
    return null;
  }

  async function forwardAuthenticated(msg) {
    const isNotification = !('id' in msg) || msg.id === null;
    try {
      const res = await httpTransport.send(msg);
      if (!isNotification && res?.body) {
        const body = res.body;
        if (body?.error && (body.error.code === -32601 || (msg.method === 'resources/read' && body.error.code === -32602))) {
          const fallback = localFallbackFor(msg);
          if (fallback) {
            writeMessage(fallback);
            return;
          }
        }
        writeMessage(body);
      }
    } catch (err) {
      if (isNotification) {
        log(`[wikidrive-mcp] Notification error (${msg.method}): ${err.message}`);
        return;
      }
      if (err instanceof UnauthorizedError) {
        if (msg.method === 'tools/call') {
          writeMessage(
            rpcResult(msg.id, {
              isError: true,
              content: [{ type: 'text', text: err.message }],
            })
          );
        } else {
          writeMessage(rpcError(msg.id, -32001, err.message));
        }
        return;
      }
      writeMessage(rpcError(msg.id, -32603, err.message || 'Upstream transport error'));
    }
  }

  async function handleInspectorMode(msg) {
    const isNotification = !('id' in msg) || msg.id === null;

    if (msg.method === 'initialize') {
      lastInitializeParams = msg.params || {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'wikidrive-mcp', version: SERVER_INFO.version },
      };
      const protocolVersion = negotiateProtocolVersion(msg.params?.protocolVersion);
      if (!isNotification) {
        writeMessage(
          rpcResult(msg.id, {
            protocolVersion,
            capabilities: { tools: {}, prompts: {}, resources: {}, completions: {} },
            serverInfo: SERVER_INFO,
            instructions: INSPECTOR_INSTRUCTIONS,
          })
        );
      }
      return;
    }

    if (msg.method === 'notifications/initialized') {
      return;
    }

    if (isNotification) {
      return;
    }

    if (msg.method === 'ping') {
      writeMessage(rpcResult(msg.id, {}));
      return;
    }

    if (msg.method === 'tools/list') {
      writeMessage(
        rpcResult(msg.id, {
          tools: getStaticTools(config.mode),
        })
      );
      return;
    }

    if (msg.method === 'prompts/list') {
      writeMessage(rpcResult(msg.id, { prompts: chatPrompts(msg.params?._meta?.['openai/locale'] || process.env.LC_ALL || process.env.LANG) }));
      return;
    }

    if (msg.method === 'prompts/get') {
      const promptResult = getStaticPromptResult(msg.params?.name, msg.params?.arguments, config.mode);
      if (!promptResult) {
        writeMessage(rpcError(msg.id, -32602, `Unknown prompt: ${msg.params?.name || ''}`));
        return;
      }
      writeMessage(rpcResult(msg.id, promptResult));
      return;
    }

    if (msg.method === 'resources/list') {
      writeMessage(rpcResult(msg.id, { resources: STATIC_RESOURCES }));
      return;
    }

    if (msg.method === 'resources/templates/list') {
      writeMessage(rpcResult(msg.id, { resourceTemplates: STATIC_RESOURCE_TEMPLATES }));
      return;
    }

    if (msg.method === 'resources/read') {
      const resource = readStaticResource(msg.params?.uri);
      if (!resource) {
        writeMessage(rpcError(msg.id, -32602, 'Resource unavailable in unauthenticated inspector mode.'));
        return;
      }
      writeMessage(rpcResult(msg.id, { contents: [resource] }));
      return;
    }

    if (msg.method === 'completion/complete') {
      const completed = completeStaticArgument(msg.params);
      if (!completed) {
        writeMessage(rpcError(msg.id, -32602, 'Invalid params'));
        return;
      }
      writeMessage(rpcResult(msg.id, completed));
      return;
    }

    if (msg.method === 'logging/setLevel') {
      const lvl = msg.params?.level;
      if (typeof lvl !== 'string' || !LOG_LEVELS.has(lvl)) {
        writeMessage(rpcError(msg.id, -32602, 'Invalid params'));
        return;
      }
      writeMessage(rpcResult(msg.id, {}));
      return;
    }

    if (msg.method === 'tools/call') {
      if (config.oauth) {
        try {
          const record = await authenticateFn({
            endpoint: config.endpoint,
            credentialsPath: config.credentialsPath,
            httpTimeoutMs: config.timeoutMs,
            fetchFn,
            log,
          });
          httpTransport.setCredentials({ ...record, source: 'credentials' });
          if (lastInitializeParams) {
            await httpTransport.send({
              jsonrpc: '2.0',
              id: '__init__',
              method: 'initialize',
              params: lastInitializeParams,
            });
          }
          await forwardAuthenticated(msg);
          return;
        } catch (err) {
          writeMessage(
            rpcResult(msg.id, {
              isError: true,
              content: [{ type: 'text', text: `OAuth login failed: ${err.message}` }],
            })
          );
          return;
        }
      }

      writeMessage(
        rpcResult(msg.id, {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'WikiDrive is not authenticated. Set WIKIDRIVE_ACCESS_TOKEN or run `npx wikidrive-mcp --login` (or pass `--oauth`) to connect your WikiDrive account at https://wikidrive.app/en-global/connect.',
            },
          ],
        })
      );
      return;
    }

    writeMessage(rpcError(msg.id, -32601, 'Method not found'));
  }

  async function handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      writeMessage(rpcError(null, -32700, 'Parse error'));
      return;
    }

    if (!isValidRequest(msg)) {
      const hasValidId =
        msg &&
        typeof msg === 'object' &&
        !Array.isArray(msg) &&
        (typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isFinite(msg.id)));
      const id = hasValidId ? msg.id : null;
      writeMessage(rpcError(id, -32600, 'Invalid Request'));
      return;
    }

    const hasToken = Boolean(httpTransport.getState().token);
    if (hasToken) {
      await forwardAuthenticated(msg);
    } else {
      await handleInspectorMode(msg);
    }
  }

  function start() {
    return new Promise((resolve) => {
      const rl = readline.createInterface({
        input: stdin,
        crlfDelay: Infinity,
      });

      let queue = Promise.resolve();
      rl.on('line', (line) => {
        queue = queue
          .then(() => handleLine(line))
          .catch((err) => {
            log(`[wikidrive-mcp] Unexpected bridge error: ${err?.message || err}`);
          });
      });

      rl.on('close', () => {
        queue.finally(() => resolve());
      });
    });
  }

  return {
    start,
    handleLine,
    transport: httpTransport,
  };
}
