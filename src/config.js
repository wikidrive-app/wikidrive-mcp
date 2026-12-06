import { readFileSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_ENDPOINT = 'https://wikidrive.app/mcp';
export const DEFAULT_TIMEOUT_MS = 30000;

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
);
export const PACKAGE_VERSION = pkg.version;

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function validateEndpointUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new ConfigError('Endpoint URL must be a non-empty string.');
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConfigError(`Invalid endpoint URL: ${raw}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConfigError(`Unsupported endpoint protocol "${url.protocol}". Use http:// or https://.`);
  }
  if (url.username || url.password) {
    throw new ConfigError('Endpoint URL must not include credentials.');
  }
  return url.toString();
}

export function getConfigDir(env = process.env) {
  const customDir = typeof env.WIKIDRIVE_CONFIG_DIR === 'string' ? env.WIKIDRIVE_CONFIG_DIR.trim() : '';
  if (customDir) {
    if (customDir.includes('\0')) {
      throw new ConfigError('Invalid WIKIDRIVE_CONFIG_DIR path.');
    }
    return path.resolve(customDir);
  }
  return path.join(os.homedir(), '.wikidrive');
}

export function getCredentialsPath(env = process.env) {
  return path.join(getConfigDir(env), 'credentials.json');
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    endpoint: undefined,
    token: undefined,
    mode: undefined,
    oauth: false,
    login: false,
    logout: false,
    status: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--version' || arg === '-v') {
      opts.version = true;
    } else if (arg === '--oauth') {
      opts.oauth = true;
    } else if (arg === '--login') {
      opts.login = true;
    } else if (arg === '--logout') {
      opts.logout = true;
    } else if (arg === '--status') {
      opts.status = true;
    } else if (arg === '--endpoint' || arg.startsWith('--endpoint=')) {
      const value = arg.includes('=') ? arg.slice('--endpoint='.length) : argv[++i];
      if (!value || value.startsWith('--')) {
        throw new ConfigError('Missing value for --endpoint.');
      }
      opts.endpoint = value;
    } else if (arg === '--token' || arg.startsWith('--token' + '=')) {
      const flagPrefix = '--token' + '=';
      const parsedArg = arg.includes('=') ? arg.slice(flagPrefix.length) : argv[++i];
      if (!parsedArg || parsedArg.startsWith('--')) {
        throw new ConfigError('Missing value for --token.');
      }
      opts.token = parsedArg;
    } else if (arg === '--mode' || arg.startsWith('--mode=')) {
      const value = arg.includes('=') ? arg.slice('--mode='.length) : argv[++i];
      if (!value || value.startsWith('--')) {
        throw new ConfigError('Missing value for --mode.');
      }
      opts.mode = value;
    } else {
      throw new ConfigError(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

export async function loadCredentials(credentialsPath) {
  let raw;
  try {
    raw = await readFile(credentialsPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError(`Malformed credentials JSON at ${credentialsPath}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError(`Invalid credentials structure at ${credentialsPath}`);
  }

  return parsed;
}

export async function saveCredentials(credentialsPath, data) {
  const dir = path.dirname(credentialsPath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});

  const payload = {
    origin: data.origin ?? null,
    endpoint: data.endpoint ?? null,
    client_id: data.client_id ?? null,
    redirect_uri: data.redirect_uri ?? null,
    access_token: data.access_token ?? null,
    refresh_token: data.refresh_token ?? null,
    expires_at: data.expires_at ?? null,
    updated_at: data.updated_at || new Date().toISOString(),
  };

  await writeFile(credentialsPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(credentialsPath, 0o600).catch(() => {});
  return payload;
}

export async function clearCredentials(credentialsPath) {
  await rm(credentialsPath, { force: true });
}

export function maskToken(token) {
  if (!token || typeof token !== 'string') return '(none)';
  const trimmed = token.trim();
  if (trimmed.length <= 14) return '***';
  return `${trimmed.slice(0, 12)}...${trimmed.slice(-4)}`;
}

export async function resolveConfig({ argv = [], env = process.env, credentialsPath } = {}) {
  const cli = parseCliArgs(argv);
  const resolvedCredentialsPath = credentialsPath || getCredentialsPath(env);

  const rawEndpoint = cli.endpoint ?? (env.WIKIDRIVE_MCP_URL?.trim() || DEFAULT_ENDPOINT);
  const endpoint = validateEndpointUrl(rawEndpoint);
  const endpointOrigin = new URL(endpoint).origin;

  let creds = null;
  if (!cli.logout) {
    try {
      creds = await loadCredentials(resolvedCredentialsPath);
    } catch (err) {
      if (!cli.login && !cli.token && !env.WIKIDRIVE_ACCESS_TOKEN) {
        throw err;
      }
    }
  }

  const matchedCreds =
    creds && (!creds.origin || creds.origin === endpointOrigin) ? creds : null;

  const cliToken = cli.token?.trim() || null;
  const envToken = env.WIKIDRIVE_ACCESS_TOKEN?.trim() || null;
  const storedToken = typeof matchedCreds?.access_token === 'string' && matchedCreds.access_token.trim()
    ? matchedCreds.access_token.trim()
    : null;

  let token = null;
  let tokenSource = 'none';
  if (cliToken) {
    token = cliToken;
    tokenSource = 'cli';
  } else if (envToken) {
    token = envToken;
    tokenSource = 'env';
  } else if (storedToken) {
    token = storedToken;
    tokenSource = 'credentials';
  }

  const rawMode = cli.mode ?? (env.WIKIDRIVE_MODE?.trim() || null);
  const mode = rawMode ? rawMode.trim().toLowerCase() : null;

  const rawTimeout = env.WIKIDRIVE_TIMEOUT_MS ? Number(env.WIKIDRIVE_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.floor(rawTimeout) : DEFAULT_TIMEOUT_MS;

  return {
    endpoint,
    endpointOrigin,
    token,
    tokenSource,
    refreshToken: tokenSource === 'credentials' ? (matchedCreds?.refresh_token || null) : null,
    clientId: tokenSource === 'credentials' ? (matchedCreds?.client_id || null) : null,
    expiresAt: tokenSource === 'credentials' ? (matchedCreds?.expires_at || null) : null,
    mode,
    oauth: cli.oauth,
    login: cli.login,
    logout: cli.logout,
    status: cli.status,
    help: cli.help,
    version: cli.version,
    credentialsPath: resolvedCredentialsPath,
    timeoutMs,
  };
}
