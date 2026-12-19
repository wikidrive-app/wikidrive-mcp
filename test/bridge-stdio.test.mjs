import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '..', 'bin', 'wikidrive-mcp.js');
const FAKE_TEST_BEARER = ['seed', 'at', 'c'.repeat(64)].join('_');

function runCli(args, { input = '', env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_PATH, ...args], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

function startMockMcpServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ headers: { ...req.headers }, body });

    if (req.headers.authorization !== `Bearer ${FAKE_TEST_BEARER}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_token' }));
      return;
    }

    if (!('id' in body) || body.id === null) {
      res.writeHead(202);
      res.end();
      return;
    }

    if (body.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: 'WikiDrive', version: '7.9.0' },
          },
        })
      );
      return;
    }

    if (body.method === 'ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
      return;
    }

    if (body.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              { name: 'wikidrive_recall', inputSchema: { type: 'object' } },
              { name: 'wikidrive_capture', inputSchema: { type: 'object' } },
            ],
          },
        })
      );
      return;
    }

    if (body.method === 'tools/call') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: `Executed ${body.params?.name} for topic=${body.params?.arguments?.topic || 'none'}`,
              },
            ],
          },
        })
      );
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        error: { code: -32601, message: 'Method not found' },
      })
    );
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/mcp`,
        requests,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

test('CLI --version, --help, --status, and --logout work cleanly', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-cli-'));
  try {
    const ver = await runCli(['--version'], { env: { WIKIDRIVE_CONFIG_DIR: dir } });
    assert.equal(ver.code, 0);
    assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+/);

    const help = await runCli(['--help'], { env: { WIKIDRIVE_CONFIG_DIR: dir } });
    assert.equal(help.code, 0);
    assert.match(help.stdout, /--endpoint/);
    assert.match(help.stdout, /WIKIDRIVE_ACCESS_TOKEN/);

    const status = await runCli(['--status'], {
      env: { WIKIDRIVE_CONFIG_DIR: dir, WIKIDRIVE_ACCESS_TOKEN: '' },
    });
    assert.equal(status.code, 0);
    const parsedStatus = JSON.parse(status.stdout);
    assert.equal(parsedStatus.authenticated, false);
    assert.equal(parsedStatus.endpoint, 'https://wikidrive.app/mcp');

    const logout = await runCli(['--logout'], { env: { WIKIDRIVE_CONFIG_DIR: dir } });
    assert.equal(logout.code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio bridge unauthenticated inspector mode serves initialize, tools/list, and safe tools/call guidance', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-insp-'));
  try {
    const input = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'inspector', version: '1.0' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'resources/list' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'wikidrive_recall', arguments: { topic: 'report' } },
      }),
    ].join('\n') + '\n';

    const res = await runCli(['--mode', 'directory'], {
      input,
      env: { WIKIDRIVE_CONFIG_DIR: dir, WIKIDRIVE_ACCESS_TOKEN: '' },
    });
    assert.equal(res.code, 0);
    assert.equal(res.stderr.trim(), '');

    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 5);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.protocolVersion, '2025-11-25');
    assert.deepEqual(lines[1], { jsonrpc: '2.0', id: 2, result: {} });
    assert.equal(lines[2].id, 3);
    assert.equal(lines[2].result.tools.length, 14);
    assert.ok(lines[2].result.tools.some((t) => t.name === 'wikidrive_team_post'));
    assert.equal(lines[2].result.tools[0].name, 'wikidrive_recall');
    assert.equal(lines[2].result.tools[0].annotations.title, 'Load my WikiDrive prompt');
    assert.equal(lines[3].result.resources.length, 2);
    assert.equal(lines[3].result.resources[0].uri, 'wikidrive://guide/quickstart');
    assert.equal(lines[4].id, 5);
    assert.equal(lines[4].result.isError, true);
    assert.match(lines[4].result.content[0].text, /--login/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio bridge unauthenticated inspector mode serves prompts/list, prompts/get, resources/read, and 2024-11-05 handshake', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-prompts-'));
  try {
    const input = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'scanner', version: '1.0' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'prompts/list' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'prompts/get',
        params: { name: 'bootstrap_wiki', arguments: { focus: 'coding style' } },
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'prompts/get',
        params: { name: 'recall_rules', arguments: { topic: 'reports' } },
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'resources/read',
        params: { uri: 'wikidrive://guide/skill' },
      }),
    ].join('\n') + '\n';

    const res = await runCli([], {
      input,
      env: { WIKIDRIVE_CONFIG_DIR: dir, WIKIDRIVE_ACCESS_TOKEN: '' },
    });
    assert.equal(res.code, 0);
    assert.equal(res.stderr.trim(), '');

    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 5);
    assert.equal(lines[0].result.protocolVersion, '2024-11-05');
    assert.ok(lines[0].result.capabilities.prompts);
    assert.ok(lines[0].result.capabilities.completions);
    assert.equal(lines[1].result.prompts.length, 7);
    assert.equal(lines[1].result.prompts[0].name, 'bootstrap_wiki');
    assert.equal(lines[1].result.prompts[1].name, 'recall_rules');
    assert.equal(lines[1].result.prompts.at(-1).name, 'team_handoff');
    assert.match(lines[2].result.messages[0].content.text, /WikiDrive LLM Wiki/);
    assert.match(lines[2].result.messages[0].content.text, /coding style/);
    assert.match(lines[3].result.messages[0].content.text, /wikidrive_recall/);
    assert.equal(lines[4].result.contents[0].uri, 'wikidrive://guide/skill');
    assert.match(lines[4].result.contents[0].text, /wikidrive/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio bridge supports resources/templates/list, completion/complete, logging/setLevel, and authenticated fallback', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-prim-'));
  const mockServer = await startMockMcpServer();
  const syntheticToken = FAKE_TEST_BEARER;

  try {
    const input = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cursor', version: '1.0' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'prompts/list' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/templates/list' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'completion/complete',
        params: { ref: { type: 'ref/prompt', name: 'save_rule' }, argument: { name: 'layer', value: 'j' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'logging/setLevel', params: { level: 'info' } }),
      JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'wikidrive://guide/quickstart' } }),
    ].join('\n') + '\n';

    const res = await runCli(
      ['--endpoint', mockServer.url, '--token', syntheticToken],
      { input, env: { WIKIDRIVE_CONFIG_DIR: dir } }
    );
    assert.equal(res.code, 0);
    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 6);
    assert.equal(lines[1].result.prompts.length, 7);
    assert.equal(lines[2].result.resourceTemplates.length, 2);
    assert.deepEqual(lines[3].result.completion.values, ['judgment']);
    assert.deepEqual(lines[4].result, {});
    assert.equal(lines[5].result.contents[0].uri, 'wikidrive://guide/quickstart');
  } finally {
    await mockServer.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio bridge authenticated mode forwards initialize, tools/list, tools/call, and ping with X-WikiDrive-Mode', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-auth-'));
  const mockServer = await startMockMcpServer();
  const syntheticToken = FAKE_TEST_BEARER;

  try {
    const input = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cursor', version: '1.0' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/list' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'wikidrive_recall', arguments: { topic: 'coding' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'ping' }),
    ].join('\n') + '\n';

    const res = await runCli(
      ['--endpoint', mockServer.url, '--token', syntheticToken, '--mode', 'directory'],
      { input, env: { WIKIDRIVE_CONFIG_DIR: dir } }
    );
    assert.equal(res.code, 0);

    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);
    assert.equal(lines[0].id, 10);
    assert.equal(lines[0].result.protocolVersion, '2025-11-25');
    assert.equal(lines[1].id, 11);
    assert.equal(lines[1].result.tools.length, 2);
    assert.equal(lines[2].id, 12);
    assert.equal(lines[2].result.content[0].text, 'Executed wikidrive_recall for topic=coding');
    assert.deepEqual(lines[3], { jsonrpc: '2.0', id: 13, result: {} });

    assert.equal(mockServer.requests.length, 5);
    assert.equal(mockServer.requests[2].headers['x-wikidrive-mode'], 'directory');
    assert.equal(mockServer.requests[2].headers['mcp-protocol-version'], '2025-11-25');
    assert.equal(mockServer.requests[3].headers.authorization, `Bearer ${syntheticToken}`);
  } finally {
    await mockServer.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio bridge normalizes invalid id types to null in -32600 Invalid Request errors', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-invalid-id-'));
  try {
    const input = [
      JSON.stringify({ jsonrpc: '2.0', id: true, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: { nested: 1 }, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 'req-42' }),
    ].join('\n') + '\n';

    const res = await runCli([], {
      input,
      env: { WIKIDRIVE_CONFIG_DIR: dir, WIKIDRIVE_ACCESS_TOKEN: '' },
    });
    assert.equal(res.code, 0);
    assert.equal(res.stderr.trim(), '');

    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 3);
    assert.deepEqual(lines[0], { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    assert.deepEqual(lines[1], { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    assert.deepEqual(lines[2], { jsonrpc: '2.0', id: 'req-42', error: { code: -32600, message: 'Invalid Request' } });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
