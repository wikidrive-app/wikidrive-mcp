import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import { saveCredentials } from './config.js';

export class OAuthError extends Error {
  constructor(message, code = 'oauth_error') {
    super(message);
    this.name = 'OAuthError';
    this.code = code;
  }
}

export function createPkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  const state = crypto.randomBytes(24).toString('base64url');
  return { codeVerifier, codeChallenge, state };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function callbackHtml(title, body, ok = true) {
  const accent = ok ? '#16a34a' : '#dc2626';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 48px auto; max-width: 520px; padding: 0 20px; color: #111827; }
    .card { border: 1px solid #e5e7eb; border-top: 4px solid ${accent}; border-radius: 12px; padding: 24px; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; line-height: 1.5; color: #4b5563; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(body)}</p>
  </div>
</body>
</html>`;
}

export async function discoverOAuthMetadata(endpoint, { fetchFn = fetch, timeoutMs = 30000 } = {}) {
  const endpointUrl = new URL(endpoint);
  const origin = endpointUrl.origin;

  let protectedResource = null;
  for (const candidate of [
    `${origin}/.well-known/oauth-protected-resource/mcp`,
    `${origin}/.well-known/oauth-protected-resource`,
  ]) {
    try {
      const res = await fetchFn(candidate, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        protectedResource = await res.json();
        break;
      }
    } catch {
      // Try next discovery URL
    }
  }

  let authOrigin = origin;
  if (Array.isArray(protectedResource?.authorization_servers) && protectedResource.authorization_servers[0]) {
    try {
      authOrigin = new URL(protectedResource.authorization_servers[0]).origin;
    } catch {
      authOrigin = origin;
    }
  }

  let authServer = null;
  const authMetadataUrl = `${authOrigin}/.well-known/oauth-authorization-server`;
  const authRes = await fetchFn(authMetadataUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (authRes.ok) {
    authServer = await authRes.json();
  } else if (authRes.status !== 404) {
    throw new OAuthError(`Failed to fetch OAuth metadata (${authRes.status})`, 'discovery_failed');
  }

  const authorizationEndpoint = authServer?.authorization_endpoint || `${authOrigin}/oauth/authorize`;
  const tokenEndpoint = authServer?.token_endpoint || `${authOrigin}/oauth/token`;
  const registrationEndpoint = authServer?.registration_endpoint || `${authOrigin}/oauth/register`;
  const scopes = Array.isArray(protectedResource?.scopes_supported) && protectedResource.scopes_supported.length
    ? protectedResource.scopes_supported.filter((s) => s === 'seed:read' || s === 'seed:write')
    : ['seed:read', 'seed:write'];

  return {
    origin,
    authOrigin,
    resource: protectedResource?.resource || endpoint,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint,
    scope: scopes.length ? scopes.join(' ') : 'seed:read seed:write',
  };
}

export async function registerDynamicClient({
  registrationEndpoint,
  redirectUri,
  clientName = 'wikidrive-mcp',
  fetchFn = fetch,
  timeoutMs = 30000,
}) {
  const res = await fetchFn(registrationEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || typeof payload.client_id !== 'string' || !payload.client_id) {
    const code = payload.error || `http_${res.status}`;
    throw new OAuthError(`Dynamic client registration failed (${code})`, 'registration_failed');
  }
  return payload;
}

export async function startLoopbackCallbackServer({ expectedState, timeoutMs = 120000 }) {
  let resolveCallback;
  let rejectCallback;
  let settled = false;

  const callbackPromise = new Promise((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  // Attach a no-op rejection handler immediately so premature /callback errors
  // arriving before waitForCallback() is awaited never trigger unhandledRejection.
  callbackPromise.catch(() => {});

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const state = reqUrl.searchParams.get('state');
    const code = reqUrl.searchParams.get('code');
    const error = reqUrl.searchParams.get('error');
    const errorDescription = reqUrl.searchParams.get('error_description');

    if (!state || state !== expectedState) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(callbackHtml('Authorization Failed', 'Invalid or missing OAuth state parameter.', false));
      if (!settled) {
        settled = true;
        rejectCallback(new OAuthError('OAuth state mismatch on callback.', 'state_mismatch'));
      }
      return;
    }

    if (error) {
      const msg = errorDescription ? `${error}: ${errorDescription}` : error;
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(callbackHtml('Authorization Denied', msg, false));
      if (!settled) {
        settled = true;
        rejectCallback(new OAuthError(`Authorization failed: ${msg}`, error));
      }
      return;
    }

    if (!code) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(callbackHtml('Authorization Failed', 'Missing authorization code in callback.', false));
      if (!settled) {
        settled = true;
        rejectCallback(new OAuthError('Missing authorization code in callback.', 'missing_code'));
      }
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      callbackHtml(
        'WikiDrive Connected',
        'Authentication succeeded. You can close this browser tab and return to your AI client.',
        true
      )
    );
    if (!settled) {
      settled = true;
      resolveCallback({ code, state });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const redirectUri = `http://127.0.0.1:${addr.port}/callback`;

  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      rejectCallback(new OAuthError('Timed out waiting for OAuth callback.', 'timeout'));
    }
  }, timeoutMs);
  timer.unref?.();

  async function close() {
    clearTimeout(timer);
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    redirectUri,
    waitForCallback: () => callbackPromise,
    close,
  };
}

export function openSystemBrowser(url, { platform = process.platform, spawnFn = spawn } = {}) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const safeUrl = parsed.toString();
    let child;
    if (platform === 'win32') {
      child = spawnFn('rundll32.exe', ['url.dll,FileProtocolHandler', safeUrl], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (platform === 'darwin') {
      child = spawnFn('open', [safeUrl], { detached: true, stdio: 'ignore' });
    } else {
      child = spawnFn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore' });
    }
    child.on?.('error', () => {});
    child.unref?.();
    return true;
  } catch {
    return false;
  }
}

export async function exchangeAuthorizationCode({
  tokenEndpoint,
  clientId,
  code,
  redirectUri,
  codeVerifier,
  resource,
  fetchFn = fetch,
  timeoutMs = 30000,
}) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  if (resource) form.set('resource', resource);

  const res = await fetchFn(tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || typeof payload.access_token !== 'string' || !payload.access_token) {
    const codeName = payload.error || `http_${res.status}`;
    throw new OAuthError(`Token exchange failed (${codeName})`, 'token_exchange_failed');
  }
  return payload;
}

export async function refreshAccessToken({
  endpoint,
  tokenEndpoint,
  clientId,
  refreshToken,
  resource,
  fetchFn = fetch,
  timeoutMs = 30000,
}) {
  let resolvedTokenEndpoint = tokenEndpoint;
  let resolvedResource = resource;
  if (!resolvedTokenEndpoint) {
    const meta = await discoverOAuthMetadata(endpoint, { fetchFn, timeoutMs });
    resolvedTokenEndpoint = meta.tokenEndpoint;
    resolvedResource = resolvedResource || meta.resource;
  }

  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (clientId) form.set('client_id', clientId);
  if (resolvedResource) form.set('resource', resolvedResource);

  const res = await fetchFn(resolvedTokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || typeof payload.access_token !== 'string' || !payload.access_token) {
    const codeName = payload.error || `http_${res.status}`;
    throw new OAuthError(`Token refresh failed (${codeName})`, 'refresh_failed');
  }
  return payload;
}

export async function authenticate({
  endpoint,
  credentialsPath,
  clientName = 'wikidrive-mcp',
  timeoutMs = 120000,
  httpTimeoutMs = 30000,
  openBrowser = openSystemBrowser,
  log = (line) => process.stderr.write(`${line}\n`),
  fetchFn = fetch,
}) {
  const meta = await discoverOAuthMetadata(endpoint, { fetchFn, timeoutMs: httpTimeoutMs });
  const { codeVerifier, codeChallenge, state } = createPkcePair();

  const loopback = await startLoopbackCallbackServer({
    expectedState: state,
    timeoutMs,
  });
  const callbackPromise = loopback.waitForCallback();
  callbackPromise.catch(() => {});

  try {
    const reg = await registerDynamicClient({
      registrationEndpoint: meta.registrationEndpoint,
      redirectUri: loopback.redirectUri,
      clientName,
      fetchFn,
      timeoutMs: httpTimeoutMs,
    });

    const authUrl = new URL(meta.authorizationEndpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', reg.client_id);
    authUrl.searchParams.set('redirect_uri', loopback.redirectUri);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    if (meta.resource) authUrl.searchParams.set('resource', meta.resource);
    if (meta.scope) authUrl.searchParams.set('scope', meta.scope);

    log(`[wikidrive-mcp] Open this URL to connect your WikiDrive account:\n${authUrl.toString()}`);
    await Promise.resolve(openBrowser(authUrl.toString()));

    const { code } = await callbackPromise;
    const tokenPayload = await exchangeAuthorizationCode({
      tokenEndpoint: meta.tokenEndpoint,
      clientId: reg.client_id,
      code,
      redirectUri: loopback.redirectUri,
      codeVerifier,
      resource: meta.resource,
      fetchFn,
      timeoutMs: httpTimeoutMs,
    });

    const expiresAt =
      typeof tokenPayload.expires_in === 'number' && Number.isFinite(tokenPayload.expires_in)
        ? new Date(Date.now() + tokenPayload.expires_in * 1000).toISOString()
        : null;

    const record = {
      origin: meta.origin,
      endpoint,
      client_id: reg.client_id,
      redirect_uri: loopback.redirectUri,
      access_token: tokenPayload.access_token,
      refresh_token: tokenPayload.refresh_token || null,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    };

    if (credentialsPath) {
      await saveCredentials(credentialsPath, record);
    }

    return record;
  } finally {
    await loopback.close();
  }
}
