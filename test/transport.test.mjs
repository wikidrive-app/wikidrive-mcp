import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadCredentials, saveCredentials } from '../src/config.js';
import {
  createHttpTransport,
  parseSseMessages,
  TransportError,
  UnauthorizedError,
} from '../src/transport.js';

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      await handler(req, res, rawBody);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/mcp`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

test('parseSseMessages decodes single, multiline, and CRLF SSE events', () => {
  const raw = [
    ': keepalive\r\n\r\n',
    'event: message\r\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\r\n\r\n',
    'data: {"jsonrpc":"2.0","id":2,\ndata: "result":{"n":2}}\n\n',
    'data: [DONE]\n\n',
  ].join('');
  const msgs = parseSseMessages(raw);
  assert.equal(msgs.length, 2);
  assert.deepEqual(msgs[0], { jsonrpc: '2.0', id: 1, result: { ok: true } });
  assert.deepEqual(msgs[1], { jsonrpc: '2.0', id: 2, result: { n: 2 } });
});

test('createHttpTransport sends expected headers, handles JSON, SSE, 202, and 400', async () => {
  const seenHeaders = [];
  const server = await startMockServer((req, res, rawBody) => {
    seenHeaders.push({ ...req.headers });
    const msg = JSON.parse(rawBody);

    if (msg.method === 'initialize') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': 'sess_abc',
      });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { protocolVersion: '2025-11-25', capabilities: {} },
        })
      );
      return;
    }

    if (msg.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }

    if (msg.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': stream start\n\n');
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [] } })}\n\n`);
      res.end();
      return;
    }

    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'unsupported_protocol_version' }));
  });

  try {
    const fakeBearer = ['seed', 'at', 'b'.repeat(64)].join('_');
    const transport = createHttpTransport({
      endpoint: server.url,
      token: fakeBearer,
      tokenSource: 'cli',
      mode: 'directory',
      log: () => {},
    });

    const initRes = await transport.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25' },
    });
    assert.equal(initRes.body.result.protocolVersion, '2025-11-25');

    const notifyRes = await transport.send({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(notifyRes.status, 202);
    assert.equal(notifyRes.notification, true);

    const sseRes = await transport.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    assert.deepEqual(sseRes.body.result, { tools: [] });

    assert.equal(seenHeaders[0].accept, 'application/json, text/event-stream');
    assert.equal(seenHeaders[0]['x-wikidrive-mode'], 'directory');
    assert.equal(seenHeaders[0]['mcp-protocol-version'], undefined);

    assert.equal(seenHeaders[2]['mcp-protocol-version'], '2025-11-25');
    assert.equal(seenHeaders[2]['mcp-session-id'], 'sess_abc');
    assert.match(seenHeaders[2].authorization, /^Bearer seed_at_b+/);

    await assert.rejects(
      () => transport.send({ jsonrpc: '2.0', id: 3, method: 'bad/method' }),
      (err) => err instanceof TransportError && err.status === 400 && err.code === 'unsupported_protocol_version'
    );
  } finally {
    await server.close();
  }
});

test('createHttpTransport refreshes on 401 when refresh_token exists and clears stale creds otherwise', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-401-'));
  const credsPath = path.join(dir, 'credentials.json');

  const mockRefreshed = ['seed', 'at', 'refreshed'].join('_');
  const mockExpired = ['seed', 'at', 'expired'].join('_');
  const mockStale = ['seed', 'at', 'stale'].join('_');
  const mockRtNew = ['rt', 'new'].join('_');
  const mockRtOld = ['rt', 'old'].join('_');

  const server = await startMockServer((req, res) => {
    if (req.url === '/oauth/token') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: mockRefreshed,
          refresh_token: mockRtNew,
          token_type: 'Bearer',
          expires_in: 3600,
        })
      );
      return;
    }

    if (req.headers.authorization === `Bearer ${mockRefreshed}`) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
      return;
    }

    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'invalid_token' }));
  });

  try {
    const origin = new URL(server.url).origin;
    await saveCredentials(credsPath, {
      origin,
      endpoint: server.url,
      client_id: 'cid_1',
      access_token: mockExpired,
      refresh_token: mockRtOld,
    });

    const transportWithRefresh = createHttpTransport({
      endpoint: server.url,
      token: mockExpired,
      tokenSource: 'credentials',
      refreshToken: mockRtOld,
      clientId: 'cid_1',
      credentialsPath: credsPath,
      refreshFn: async () => {
        const res = await fetch(`${origin}/oauth/token`, { method: 'POST' });
        return res.json();
      },
      log: () => {},
    });

    const okRes = await transportWithRefresh.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    assert.deepEqual(okRes.body.result, {});
    const updatedCreds = await loadCredentials(credsPath);
    assert.equal(updatedCreds.access_token, mockRefreshed);
    assert.equal(updatedCreds.refresh_token, mockRtNew);

    // Now test 401 without refresh_token: clears stale cached credentials and throws UnauthorizedError
    const transportNoRefresh = createHttpTransport({
      endpoint: server.url,
      token: mockStale,
      tokenSource: 'credentials',
      refreshToken: null,
      credentialsPath: credsPath,
      log: () => {},
    });

    await assert.rejects(
      () => transportNoRefresh.send({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      UnauthorizedError
    );
    assert.equal(await loadCredentials(credsPath), null);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('createHttpTransport captures MCP-Protocol-Version from SSE initialize and forwards httpTimeoutMs to authenticateFn', async () => {
  const seenHeaders = [];
  let authorized = false;
  const server = await startMockServer((req, res, rawBody) => {
    seenHeaders.push({ ...req.headers });
    const msg = JSON.parse(rawBody);

    if (!authorized) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_token' }));
      return;
    }

    if (msg.method === 'initialize') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Mcp-Session-Id': 'sess_sse_init',
      });
      res.write(
        `data: ${JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { protocolVersion: '2025-11-25', capabilities: {} },
        })}\n\n`
      );
      res.end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
  });

  try {
    let seenAuthOpts = null;
    const transport = createHttpTransport({
      endpoint: server.url,
      timeoutMs: 12345,
      allowInteractiveOAuth: true,
      authenticateFn: async (opts) => {
        seenAuthOpts = opts;
        authorized = true;
        const mockOAuthSse = ['seed', 'at', 'oauth', 'sse'].join('_');
        return {
          origin: new URL(server.url).origin,
          endpoint: server.url,
          access_token: mockOAuthSse,
          refresh_token: null,
        };
      },
      log: () => {},
    });

    const initRes = await transport.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25' },
    });
    assert.equal(initRes.body.result.protocolVersion, '2025-11-25');
    assert.equal(seenAuthOpts?.httpTimeoutMs, 12345);

    const pingRes = await transport.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'ping',
    });
    assert.deepEqual(pingRes.body.result, {});
    assert.equal(seenHeaders[2]['mcp-protocol-version'], '2025-11-25');
    assert.equal(seenHeaders[2]['mcp-session-id'], 'sess_sse_init');
  } finally {
    await server.close();
  }
});
