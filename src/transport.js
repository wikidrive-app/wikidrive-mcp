import dns from 'node:dns';
import { authenticate, refreshAccessToken } from './auth.js';
import { clearCredentials, saveCredentials } from './config.js';

try { dns.setDefaultResultOrder('ipv4first'); } catch {}

export class TransportError extends Error {
  constructor(message, { status = 500, code = 'transport_error', body = null } = {}) {
    super(message);
    this.name = 'TransportError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class UnauthorizedError extends TransportError {
  constructor(message = 'WikiDrive is not authenticated (HTTP 401). Set WIKIDRIVE_ACCESS_TOKEN or run `npx wikidrive-mcp --login`.') {
    super(message, { status: 401, code: 'unauthorized' });
    this.name = 'UnauthorizedError';
  }
}

export function parseSseMessages(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\n+/);
  const messages = [];

  for (const block of blocks) {
    const lines = block.split('\n');
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (!dataLines.length) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    try {
      const parsed = JSON.parse(joined);
      if (Array.isArray(parsed)) {
        messages.push(...parsed);
      } else if (parsed && typeof parsed === 'object') {
        messages.push(parsed);
      }
    } catch {
      throw new TransportError(`Invalid JSON payload inside SSE frame: ${joined.slice(0, 120)}`, {
        status: 502,
        code: 'invalid_sse_json',
      });
    }
  }

  return messages;
}

export function createHttpTransport({
  endpoint,
  token = null,
  tokenSource = 'none',
  refreshToken = null,
  clientId = null,
  credentialsPath = null,
  mode = null,
  timeoutMs = 30000,
  allowInteractiveOAuth = false,
  fetchFn = fetch,
  authenticateFn = authenticate,
  refreshFn = refreshAccessToken,
  log = (line) => process.stderr.write(`${line}\n`),
}) {
  let currentToken = token;
  let currentTokenSource = tokenSource;
  let currentRefreshToken = refreshToken;
  let currentClientId = clientId;
  let protocolVersion = null;
  let sessionId = null;

  function setCredentials({ access_token, refresh_token = null, client_id = null, source = 'credentials' }) {
    currentToken = access_token || null;
    currentRefreshToken = refresh_token || null;
    currentClientId = client_id || currentClientId;
    currentTokenSource = currentToken ? source : 'none';
  }

  async function tryRecover401() {
    if (currentRefreshToken) {
      try {
        const refreshed = await refreshFn({
          endpoint,
          clientId: currentClientId,
          refreshToken: currentRefreshToken,
          fetchFn,
          timeoutMs,
        });
        const nextRecord = {
          origin: new URL(endpoint).origin,
          endpoint,
          client_id: currentClientId,
          redirect_uri: null,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || currentRefreshToken,
          expires_at:
            typeof refreshed.expires_in === 'number'
              ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
              : null,
          updated_at: new Date().toISOString(),
        };
        setCredentials({ ...nextRecord, source: 'credentials' });
        if (credentialsPath) {
          await saveCredentials(credentialsPath, nextRecord);
        }
        return true;
      } catch (err) {
        log(`[wikidrive-mcp] Token refresh failed: ${err.message}`);
      }
    }

    if (currentTokenSource === 'credentials' && credentialsPath) {
      await clearCredentials(credentialsPath).catch(() => {});
      setCredentials({ access_token: null, refresh_token: null, source: 'none' });
    }

    if (allowInteractiveOAuth) {
      const record = await authenticateFn({
        endpoint,
        credentialsPath,
        httpTimeoutMs: timeoutMs,
        fetchFn,
        log,
      });
      setCredentials({ ...record, source: 'credentials' });
      return true;
    }

    return false;
  }

  async function send(message, { retried = false } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };

    if (currentToken) {
      headers.Authorization = `Bearer ${currentToken}`;
    }
    if (protocolVersion && message?.method !== 'initialize') {
      headers['MCP-Protocol-Version'] = protocolVersion;
    }
    if (mode) {
      headers['X-WikiDrive-Mode'] = mode;
    }
    if (sessionId) {
      headers['Mcp-Session-Id'] = sessionId;
    }

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const returnedSessionId = res.headers?.get?.('mcp-session-id');
    if (returnedSessionId) {
      sessionId = returnedSessionId;
    }

    if (res.status === 202) {
      return { status: 202, notification: true, body: null };
    }

    if (res.status === 401) {
      if (!retried && (await tryRecover401())) {
        return send(message, { retried: true });
      }
      throw new UnauthorizedError();
    }

    const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();

    if (res.status === 400) {
      const rawText = await res.text();
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
      if (parsed && parsed.jsonrpc === '2.0') {
        return { status: 400, body: parsed };
      }
      const errCode = parsed?.error || 'bad_request';
      throw new TransportError(`Upstream MCP rejected request (400 ${errCode})`, {
        status: 400,
        code: errCode,
        body: parsed,
      });
    }

    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
      throw new TransportError(
        `Upstream MCP HTTP ${res.status}${parsed?.error ? ` (${parsed.error})` : ''}`,
        { status: res.status, code: parsed?.error || `http_${res.status}`, body: parsed || rawText }
      );
    }

    if (contentType.includes('text/event-stream')) {
      const rawSse = await res.text();
      const events = parseSseMessages(rawSse);
      if (!events.length) {
        return { status: 200, body: null };
      }
      const body =
        'id' in message && message.id !== null && message.id !== undefined
          ? events.find((e) => e.id === message.id) || events[events.length - 1]
          : events[events.length - 1];
      if (message?.method === 'initialize' && body?.result?.protocolVersion) {
        protocolVersion = body.result.protocolVersion;
      }
      return { status: 200, body };
    }

    const parsed = await res.json();
    if (message?.method === 'initialize' && parsed?.result?.protocolVersion) {
      protocolVersion = parsed.result.protocolVersion;
    }
    return { status: res.status, body: parsed };
  }

  return {
    send,
    setCredentials,
    getState: () => ({
      token: currentToken,
      tokenSource: currentTokenSource,
      protocolVersion,
      sessionId,
      mode,
    }),
  };
}
