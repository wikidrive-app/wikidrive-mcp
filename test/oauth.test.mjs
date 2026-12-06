import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  authenticate,
  createPkcePair,
  OAuthError,
  openSystemBrowser,
  startLoopbackCallbackServer,
} from '../src/auth.js';
import { loadCredentials } from '../src/config.js';

function startMockOAuthServer() {
  const registeredClients = new Map();
  const authCodes = new Map();
  let origin = '';

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', origin);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');

    if (req.method === 'GET' && reqUrl.pathname === '/.well-known/oauth-protected-resource/mcp') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          resource: `${origin}/mcp`,
          authorization_servers: [origin],
          scopes_supported: ['seed:read', 'seed:write'],
        })
      );
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/.well-known/oauth-authorization-server') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/oauth/authorize`,
          token_endpoint: `${origin}/oauth/token`,
          registration_endpoint: `${origin}/oauth/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: ['none'],
          code_challenge_methods_supported: ['S256'],
        })
      );
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/oauth/register') {
      const body = JSON.parse(rawBody);
      assert.equal(body.client_name, 'wikidrive-mcp');
      assert.equal(body.token_endpoint_auth_method, 'none');
      assert.ok(Array.isArray(body.redirect_uris) && body.redirect_uris.length === 1);
      const clientId = 'wd_client_' + registeredClients.size;
      registeredClients.set(clientId, body.redirect_uris[0]);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          client_id: clientId,
          client_name: body.client_name,
          redirect_uris: body.redirect_uris,
          token_endpoint_auth_method: 'none',
        })
      );
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/oauth/authorize') {
      const clientId = reqUrl.searchParams.get('client_id');
      const redirectUri = reqUrl.searchParams.get('redirect_uri');
      const challenge = reqUrl.searchParams.get('code_challenge');
      const method = reqUrl.searchParams.get('code_challenge_method');
      const state = reqUrl.searchParams.get('state');
      assert.equal(registeredClients.get(clientId), redirectUri);
      assert.equal(method, 'S256');
      assert.match(challenge || '', /^[A-Za-z0-9_-]{43}$/);

      const code = 'code_' + crypto.randomBytes(8).toString('hex');
      authCodes.set(code, { clientId, redirectUri, challenge });
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', code);
      callbackUrl.searchParams.set('state', state);
      res.writeHead(302, { Location: callbackUrl.toString() });
      res.end();
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/oauth/token') {
      const params = new URLSearchParams(rawBody);
      assert.equal(params.get('grant_type'), 'authorization_code');
      const code = params.get('code');
      const verifier = params.get('code_verifier');
      const saved = authCodes.get(code);
      assert.ok(saved, 'auth code must exist');
      assert.equal(params.get('client_id'), saved.clientId);
      assert.equal(params.get('redirect_uri'), saved.redirectUri);

      const expectedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      assert.equal(expectedChallenge, saved.challenge);

      const fakeIssued = ['seed', 'at', 'f'.repeat(64)].join('_');
      const fakeRefresh = ['seed', 'rt', '12345'].join('_');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: fakeIssued,
          refresh_token: fakeRefresh,
          token_type: 'Bearer',
          expires_in: 7200,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      origin = `http://127.0.0.1:${port}`;
      resolve({
        origin,
        endpoint: `${origin}/mcp`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

test('createPkcePair produces RFC 7636 S256 43-char verifier and challenge', () => {
  const { codeVerifier, codeChallenge, state } = createPkcePair();
  assert.match(codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(codeChallenge, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(state.length >= 24);
  const recomputed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  assert.equal(recomputed, codeChallenge);
});

test('authenticate executes OAuth 2.1 discovery, DCR, PKCE loopback, and saves credentials', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-oauth-'));
  const credsPath = path.join(dir, 'credentials.json');
  const oauthServer = await startMockOAuthServer();

  try {
    const logs = [];
    const record = await authenticate({
      endpoint: oauthServer.endpoint,
      credentialsPath: credsPath,
      timeoutMs: 10000,
      log: (line) => logs.push(line),
      openBrowser: async (authUrl) => {
        // Simulate browser navigating to /oauth/authorize and following the 302 to loopback /callback
        const res = await fetch(authUrl, { redirect: 'follow' });
        assert.equal(res.status, 200);
      },
    });

    assert.equal(record.origin, oauthServer.origin);
    assert.equal(record.access_token, ['seed', 'at', 'f'.repeat(64)].join('_'));
    assert.equal(record.refresh_token, ['seed', 'rt', '12345'].join('_'));
    assert.ok(logs.some((l) => l.includes('/oauth/authorize')));

    const saved = await loadCredentials(credsPath);
    assert.equal(saved.client_id, record.client_id);
    assert.equal(saved.access_token, record.access_token);
  } finally {
    await oauthServer.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('loopback callback server rejects mismatched OAuth state', async () => {
  const loopback = await startLoopbackCallbackServer({
    expectedState: 'expected_state_value',
    timeoutMs: 5000,
  });

  try {
    const pending = assert.rejects(
      () => loopback.waitForCallback(),
      (err) => err instanceof OAuthError && err.code === 'state_mismatch'
    );
    const badUrl = new URL(loopback.redirectUri);
    badUrl.searchParams.set('code', 'some_code');
    badUrl.searchParams.set('state', 'wrong_state');
    const res = await fetch(badUrl.toString());
    assert.equal(res.status, 400);
    await pending;
  } finally {
    await loopback.close();
  }
});

test('openSystemBrowser on win32 passes full OAuth URL with & query params via rundll32 without cmd.exe', () => {
  const oauthUrl =
    'https://wikidrive.app/oauth/authorize?response_type=code&client_id=wd_client_1&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&code_challenge=abc123&code_challenge_method=S256&state=xyz789';
  const calls = [];
  const fakeChild = {
    on: () => {},
    unref: () => {},
  };

  const launched = openSystemBrowser(oauthUrl, {
    platform: 'win32',
    spawnFn: (command, args, options) => {
      calls.push({ command, args, options });
      return fakeChild;
    },
  });

  assert.equal(launched, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'rundll32.exe');
  assert.deepEqual(calls[0].args, ['url.dll,FileProtocolHandler', oauthUrl]);
  assert.deepEqual(calls[0].options, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });

  // Reject non-http(s) protocols cleanly without spawning
  assert.equal(
    openSystemBrowser('file:///C:/Windows/win.ini', {
      platform: 'win32',
      spawnFn: () => {
        throw new Error('should not spawn');
      },
    }),
    false
  );
  assert.equal(
    openSystemBrowser('javascript:alert(1)', {
      platform: 'win32',
      spawnFn: () => {
        throw new Error('should not spawn');
      },
    }),
    false
  );
});

test('authenticate handles premature state_mismatch callback inside async openBrowser without unhandledRejection', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-oauth-premature-'));
  const credsPath = path.join(dir, 'credentials.json');
  const oauthServer = await startMockOAuthServer();
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  try {
    await assert.rejects(
      () =>
        authenticate({
          endpoint: oauthServer.endpoint,
          credentialsPath: credsPath,
          timeoutMs: 10000,
          log: () => {},
          openBrowser: async (authUrl) => {
            const parsed = new URL(authUrl);
            const redirectUri = parsed.searchParams.get('redirect_uri');
            const tampered = new URL(redirectUri);
            tampered.searchParams.set('code', 'forged_code');
            tampered.searchParams.set('state', 'tampered');
            const res = await fetch(tampered.toString());
            assert.equal(res.status, 400);
            // Yield a macrotask while openBrowser is still pending so any unattached rejection would surface
            await new Promise((resolve) => setTimeout(resolve, 25));
          },
        }),
      (err) => err instanceof OAuthError && err.code === 'state_mismatch'
    );

    assert.equal(unhandled.length, 0);
    assert.equal(await loadCredentials(credsPath), null);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    await oauthServer.close();
    await rm(dir, { recursive: true, force: true });
  }
});
