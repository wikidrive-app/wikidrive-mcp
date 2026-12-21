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
    assert.ok(lines[2].result.tools.some((t) => t.name === 'wikidrive_download_file'));
    assert.equal(lines[2].result.tools[0].name, 'wikidrive_recall');
    const teamPostTool = lines[2].result.tools.find((t) => t.name === 'wikidrive_team_post');
    const dlTool = lines[2].result.tools.find((t) => t.name === 'wikidrive_download_file');
    assert.ok(teamPostTool.inputSchema.properties.local_path);
    assert.ok(dlTool.inputSchema.properties.save_dir);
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

test('stdio bridge transparently uploads local_path and downloads save_dir in one tool call with SHA-256 verification', async () => {
  const { createHash } = await import('node:crypto');
  const { readFile, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-transfer-'));
  const roomId = '5075371d-1528-456f-b751-066a309de0d9';
  const assetId = '11111111-1111-4111-8111-111111111111';
  const fileBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x01, 0x02, 0x03]);
  const fileSha = createHash('sha256').update(fileBytes).digest('hex');
  const fileName = '계획서_원본.hwpx';
  const srcPath = path.join(dir, fileName);
  const outDir = path.join(dir, 'downloaded', 'nested');
  await writeFile(srcPath, fileBytes);

  let uploadedBytes = null;
  let receivedTicket = null;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const reqUrl = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === 'PUT' && reqUrl.pathname === '/mcp/upload') {
      receivedTicket = req.headers['x-wikidrive-upload'];
      uploadedBytes = raw;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'sent',
          workspace_id: roomId,
          room_url: `https://wikidrive.app/ko-kr/studio#team/${roomId}/chat?ql=msg-1`,
          message_id: 'msg-1',
          asset_id: assetId,
          filename: fileName,
          size_bytes: raw.length,
          sha256: createHash('sha256').update(raw).digest('hex'),
        })
      );
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === `/v2/rooms/${roomId}/assets/${assetId}/content`) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.hancom.hwpx', 'Content-Length': String(fileBytes.length) });
      res.end(fileBytes);
      return;
    }

    const body = JSON.parse(raw.toString('utf8'));
    if (body.method === 'tools/call' && body.params?.name === 'wikidrive_team_post') {
      assert.equal(body.params.arguments.local_path, undefined);
      assert.equal(body.params.arguments.local_file.filename, fileName);
      assert.equal(body.params.arguments.local_file.mime_type, 'application/vnd.hancom.hwpx');
      assert.equal(body.params.arguments.local_file.sha256, fileSha);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            structuredContent: {
              status: 'awaiting_bytes',
              upload_url: `http://${req.headers.host}/mcp/upload`,
              filename: fileName,
              size_bytes: fileBytes.length,
              sha256: fileSha,
              upload_ticket: 'ticket_abc123.payload_xyz',
              expires_in: 180,
            },
            content: [{ type: 'text', text: 'Pending' }],
          },
        })
      );
      return;
    }

    if (body.method === 'tools/call' && body.params?.name === 'wikidrive_download_file') {
      assert.equal(body.params.arguments.save_dir, undefined);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            structuredContent: {
              status: 'ready',
              filename: fileName,
              size_bytes: fileBytes.length,
              sha256: fileSha,
              download_url: `http://${req.headers.host}/v2/rooms/${roomId}/assets/${assetId}/content?pt=signed123&download=1`,
              room_url: `https://wikidrive.app/ko-kr/studio#team/${roomId}/chat`,
              expires_in: 180,
            },
            content: [{ type: 'text', text: 'Ready' }],
          },
        })
      );
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const endpoint = `http://127.0.0.1:${port}/mcp`;

  try {
    const input = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'wikidrive_team_post',
          arguments: {
            workspace_id: roomId,
            message: 'HWPX 원본 올렸어요.',
            local_path: srcPath,
          },
        },
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'wikidrive_download_file',
          arguments: {
            workspace_id: roomId,
            asset_id: assetId,
            save_dir: outDir,
          },
        },
      }),
    ].join('\n') + '\n';

    const res = await runCli(['--endpoint', endpoint, '--token', FAKE_TEST_BEARER], {
      input,
      env: { WIKIDRIVE_CONFIG_DIR: dir },
    });
    assert.equal(res.code, 0, res.stderr);
    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].result.structuredContent.status, 'sent');
    assert.equal(lines[0].result.structuredContent.sha256, fileSha);
    assert.equal(receivedTicket, 'ticket_abc123.payload_xyz');
    assert.deepEqual(uploadedBytes, fileBytes);

    assert.equal(lines[1].result.structuredContent.status, 'downloaded');
    assert.equal(lines[1].result.structuredContent.verified, true);
    assert.equal(lines[1].result.structuredContent.sha256, fileSha);
    assert.doesNotMatch(lines[1].result.content[0].text, /pt=signed123/);
    const savedBytes = await readFile(lines[1].result.structuredContent.path);
    assert.deepEqual(savedBytes, fileBytes);
  } finally {
    await new Promise((done) => {
      server.closeAllConnections?.();
      server.close(() => done());
    });
    await rm(dir, { recursive: true, force: true });
  }
});
