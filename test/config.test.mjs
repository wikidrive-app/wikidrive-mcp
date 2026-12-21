import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  clearCredentials,
  ConfigError,
  DEFAULT_ENDPOINT,
  loadCredentials,
  maskToken,
  PACKAGE_VERSION,
  parseCliArgs,
  resolveConfig,
  saveCredentials,
  validateEndpointUrl,
} from '../src/config.js';

test('parseCliArgs parses space and equals flags cleanly', () => {
  const sampleArg = ['seed', 'at', '0123456789abcdef'].join('_');
  const parsed = parseCliArgs([
    '--endpoint',
    'http://127.0.0.1:8787/mcp',
    `--token=${sampleArg}`,
    '--mode',
    'directory',
    '--oauth',
    '--status',
  ]);
  assert.equal(parsed.endpoint, 'http://127.0.0.1:8787/mcp');
  assert.equal(parsed.token, sampleArg);
  assert.equal(parsed.mode, 'directory');
  assert.equal(parsed.oauth, true);
  assert.equal(parsed.status, true);
  assert.equal(parsed.login, false);
});

test('parseCliArgs rejects unknown flags and missing flag values', () => {
  assert.throws(() => parseCliArgs(['--unknown']), ConfigError);
  assert.throws(() => parseCliArgs(['--endpoint']), ConfigError);
  assert.throws(() => parseCliArgs(['--token', '--oauth']), ConfigError);
});

test('validateEndpointUrl rejects non-http protocols and embedded credentials', () => {
  assert.equal(validateEndpointUrl('https://wikidrive.app/mcp'), 'https://wikidrive.app/mcp');
  assert.throws(() => validateEndpointUrl('ftp://wikidrive.app/mcp'), ConfigError);
  const badCredUrl = ['https://', 'user', ':', 'pass', '@wikidrive.app/mcp'].join('');
  assert.throws(() => validateEndpointUrl(badCredUrl), ConfigError);
  assert.throws(() => validateEndpointUrl('not-a-url'), ConfigError);
});

test('saveCredentials, loadCredentials, and clearCredentials manage 0600 credentials', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-cfg-'));
  try {
    const credsPath = path.join(dir, 'nested', 'credentials.json');
    const fakeCred = ['seed', 'at', 'a'.repeat(64)].join('_');
    const fakeRt = ['rt', '123'].join('_');
    await saveCredentials(credsPath, {
      origin: 'https://wikidrive.app',
      endpoint: DEFAULT_ENDPOINT,
      client_id: 'client_123',
      redirect_uri: 'http://127.0.0.1:4321/callback',
      access_token: fakeCred,
      refresh_token: fakeRt,
    });

    if (process.platform !== 'win32') {
      const info = await stat(credsPath);
      assert.equal(info.mode & 0o777, 0o600);
    }

    const loaded = await loadCredentials(credsPath);
    assert.equal(loaded.client_id, 'client_123');
    assert.equal(loaded.access_token, fakeCred);

    await clearCredentials(credsPath);
    assert.equal(await loadCredentials(credsPath), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('loadCredentials rejects malformed JSON', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-bad-'));
  try {
    const { writeFile } = await import('node:fs/promises');
    const credsPath = path.join(dir, 'credentials.json');
    await writeFile(credsPath, '{not valid json', 'utf8');
    await assert.rejects(() => loadCredentials(credsPath), ConfigError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveConfig enforces CLI > env > credentials precedence and origin isolation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wikidrive-mcp-prec-'));
  try {
    const credsPath = path.join(dir, 'credentials.json');
    const mockSaved = ['seed', 'at', 'saved'].join('_');
    const mockSavedRt = ['rt', 'saved'].join('_');
    const mockEnv = ['seed', 'at', 'env'].join('_');
    const mockCli = ['seed', 'at', 'cli'].join('_');
    await saveCredentials(credsPath, {
      origin: 'https://wikidrive.app',
      endpoint: DEFAULT_ENDPOINT,
      client_id: 'cid_saved',
      access_token: mockSaved,
      refresh_token: mockSavedRt,
    });

    // 1. Credentials fallback
    const fromCreds = await resolveConfig({ argv: [], env: { WIKIDRIVE_CONFIG_DIR: dir } });
    assert.equal(fromCreds.token, mockSaved);
    assert.equal(fromCreds.tokenSource, 'credentials');
    assert.equal(fromCreds.refreshToken, mockSavedRt);

    // 2. Env overrides credentials
    const fromEnv = await resolveConfig({
      argv: [],
      env: {
        WIKIDRIVE_CONFIG_DIR: dir,
        WIKIDRIVE_ACCESS_TOKEN: mockEnv,
        WIKIDRIVE_MODE: 'directory',
      },
    });
    assert.equal(fromEnv.token, mockEnv);
    assert.equal(fromEnv.tokenSource, 'env');
    assert.equal(fromEnv.mode, 'directory');

    // 3. CLI overrides env and credentials
    const fromCli = await resolveConfig({
      argv: ['--token', mockCli, '--mode', 'default'],
      env: {
        WIKIDRIVE_CONFIG_DIR: dir,
        WIKIDRIVE_ACCESS_TOKEN: mockEnv,
        WIKIDRIVE_MODE: 'directory',
      },
    });
    assert.equal(fromCli.token, mockCli);
    assert.equal(fromCli.tokenSource, 'cli');
    assert.equal(fromCli.mode, 'default');

    // 4. Origin isolation: credentials for wikidrive.app are not used for a different endpoint origin
    const otherEndpoint = await resolveConfig({
      argv: ['--endpoint', 'http://127.0.0.1:9999/mcp'],
      env: { WIKIDRIVE_CONFIG_DIR: dir },
    });
    assert.equal(otherEndpoint.token, null);
    assert.equal(otherEndpoint.tokenSource, 'none');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('maskToken masks long and short tokens safely and PACKAGE_VERSION is present', async () => {
  assert.equal(maskToken(null), '(none)');
  assert.equal(maskToken('short'), '***');
  const sampleLong = ['seed', 'at', '0123456789abcdef'].join('_');
  assert.equal(maskToken(sampleLong), 'seed_at_0123...cdef');
  assert.match(PACKAGE_VERSION, /^\d+\.\d+\.\d+/);
  const { readFile } = await import('node:fs/promises');
  const pkgJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const serverJson = JSON.parse(await readFile(new URL('../server.json', import.meta.url), 'utf8'));
  assert.ok(serverJson.description.length <= 100, `server.json description must be <= 100 chars, got ${serverJson.description.length}`);
  assert.equal(serverJson.version, PACKAGE_VERSION);
  assert.equal(serverJson.packages[0].version, PACKAGE_VERSION);
  assert.equal(serverJson.name, pkgJson.mcpName);
});
