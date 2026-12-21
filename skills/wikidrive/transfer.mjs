// Run only for a user-requested transfer. Node 20+, no credentials on disk.
import dns from 'node:dns';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

try { dns.setDefaultResultOrder('ipv4first'); } catch {}

const origin = 'https://wikidrive.app';
const BUFFER_UPLOAD_MAX = 16 * 1024 * 1024;
const office = 'application/vnd.openxmlformats-officedocument.';
const types = {
  pdf: 'application/pdf',
  hwpx: 'application/vnd.hancom.hwpx',
  hwp: 'application/haansofthwp',
  docx: office + 'wordprocessingml.document',
  xlsx: office + 'spreadsheetml.sheet',
  pptx: office + 'presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  rtf: 'application/rtf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  tar: 'application/x-tar',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  avi: 'video/x-msvideo',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/x-m4a',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  ipynb: 'application/x-ipynb+json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  xml: 'application/xml',
  sql: 'application/sql',
  tex: 'application/x-tex',
  latex: 'application/x-latex',
  mmd: 'text/x-mermaid',
  mermaid: 'text/x-mermaid',
  diff: 'text/x-diff',
  patch: 'text/x-patch',
  ts: 'text/typescript',
  tsx: 'text/tsx',
  py: 'text/plain',
  rb: 'text/plain',
  go: 'text/plain',
  rs: 'text/plain',
  java: 'text/plain',
  kt: 'text/plain',
  swift: 'text/plain',
  c: 'text/plain',
  h: 'text/plain',
  cpp: 'text/plain',
  hpp: 'text/plain',
  cs: 'text/plain',
  sh: 'text/plain',
  bash: 'text/plain',
  ps1: 'text/plain',
  toml: 'text/plain',
  ini: 'text/plain',
  cfg: 'text/plain',
  css: 'text/plain',
  scss: 'text/plain',
  r: 'text/plain',
  jl: 'text/plain',
};

export async function inspect(filePath) {
  const info = await stat(filePath);
  if (!info.isFile() || !info.size || info.size > 90 * 1024 * 1024) {
    throw Error('Expected a nonempty file up to 90 MiB');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return {
    filename: basename(filePath),
    size_bytes: info.size,
    sha256: hash.digest('hex'),
    mime_type: types[extname(filePath).slice(1).toLowerCase()] || 'application/octet-stream',
  };
}

export async function send(filePath, job) {
  if (!job || job.status !== 'awaiting_bytes' || !job.upload_ticket) throw Error('Missing upload grant');
  const info = await stat(filePath);
  if (!info.isFile() || !info.size || info.size > 90 * 1024 * 1024) {
    throw Error('Expected a nonempty file up to 90 MiB');
  }
  const filename = basename(filePath);
  let buf = null;
  let sha256;
  if (info.size <= BUFFER_UPLOAD_MAX) {
    buf = await readFile(filePath);
    sha256 = createHash('sha256').update(buf).digest('hex');
  } else {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    sha256 = hash.digest('hex');
  }
  if ((job.sha256 && sha256 !== job.sha256)
    || (job.filename && filename !== job.filename)
    || (Number.isSafeInteger(job.size_bytes) && info.size !== job.size_bytes)) {
    throw Error('Original file changed');
  }
  const uploadUrl = job.upload_url ? new URL(job.upload_url) : new URL('/mcp/upload', origin);
  if (uploadUrl.origin !== origin || uploadUrl.pathname !== '/mcp/upload') throw Error('Invalid upload target');
  const fetchInit = buf
    ? {
        method: 'PUT',
        redirect: 'error',
        body: buf,
        headers: { 'content-length': String(info.size), 'x-wikidrive-upload': job.upload_ticket },
      }
    : {
        method: 'PUT',
        redirect: 'error',
        duplex: 'half',
        body: createReadStream(filePath),
        headers: { 'content-length': String(info.size), 'x-wikidrive-upload': job.upload_ticket },
      };
  const response = await fetch(uploadUrl.href, fetchInit);
  const result = await response.json();
  if (!response.ok || result.status !== 'sent' || result.sha256 !== sha256 || !result.message_id) {
    throw Error(result.error || 'Delivery unconfirmed');
  }
  return result;
}

export async function get(folder, job) {
  if (!job || !job.download_url) throw Error('Invalid download');
  const url = new URL(job.download_url);
  const name = job.filename;
  if (
    url.origin !== origin
    || !/^\/v2\/rooms\/[a-f\d-]{36}\/assets\/[a-f\d-]{36}\/content$/i.test(url.pathname)
    || url.searchParams.get('download') !== '1'
    || !url.searchParams.has('pt')
  ) {
    throw Error('Invalid download');
  }
  if (
    !name
    || /[<>:"/\\|?*\x00-\x1f\x7f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
    || basename(name) !== name
  ) {
    throw Error('Unsafe filename');
  }
  const response = await fetch(url, { redirect: 'error' });
  if (response.status !== 200 || !response.body || !Number.isSafeInteger(job.size_bytes) || job.size_bytes <= 0) {
    throw Error('Download unavailable');
  }
  const dirPath = resolve(folder);
  await mkdir(dirPath, { recursive: true });
  const target = resolve(dirPath, name);
  const handle = await open(target, 'wx', 0o600);
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > job.size_bytes) throw Error('Unexpected length');
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
    const digest = hash.digest('hex');
    if (size !== job.size_bytes || (job.sha256 && digest !== job.sha256)) {
      throw Error('File integrity check failed');
    }
    await handle.close();
    return { path: target, size_bytes: size, sha256: digest, verified: Boolean(job.sha256) };
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(target).catch(() => {});
    throw error;
  }
}

async function readJobInput(extraArgs) {
  const flagIdx = extraArgs.indexOf('--job-file');
  if (flagIdx >= 0) {
    const jobFile = extraArgs[flagIdx + 1];
    if (!jobFile) throw Error('Missing path after --job-file');
    const raw = await readFile(jobFile, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  }
  if (process.env.WIKIDRIVE_TRANSFER_JOB) {
    return JSON.parse(process.env.WIKIDRIVE_TRANSFER_JOB.replace(/^\uFEFF/, ''));
  }
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data.replace(/^\uFEFF/, ''));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , op, targetPath, ...rest] = process.argv;
  try {
    if (!targetPath || !['inspect', 'get', 'send'].includes(op)) {
      throw Error('Usage: transfer.mjs inspect|send FILE [--job-file JSON] or get DIRECTORY [--job-file JSON]');
    }
    const result = op === 'inspect'
      ? await inspect(targetPath)
      : await (op === 'get' ? get : send)(targetPath, await readJobInput(rest));
    console.log(JSON.stringify(result));
  } catch (e) {
    console.error(e.code || (e instanceof TypeError || e instanceof SyntaxError ? 'Invalid input or network error' : e.message));
    process.exitCode = 1;
  }
}
