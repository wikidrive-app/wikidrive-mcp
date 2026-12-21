// Local original-file streaming transfer for wikidrive-mcp stdio bridge (Node 18.18+).
// Keeps OAuth tokens isolated from transfer endpoints and verifies SHA-256 end-to-end.
import dns from 'node:dns';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

try { dns.setDefaultResultOrder('ipv4first'); } catch {}

const MAX_LOCAL_BYTES = 90 * 1024 * 1024;
const BUFFER_UPLOAD_MAX = 16 * 1024 * 1024;
const OFFICE = 'application/vnd.openxmlformats-officedocument.';
const EXT_TYPES = {
  pdf: 'application/pdf',
  hwpx: 'application/vnd.hancom.hwpx',
  hwp: 'application/haansofthwp',
  docx: OFFICE + 'wordprocessingml.document',
  xlsx: OFFICE + 'spreadsheetml.sheet',
  pptx: OFFICE + 'presentationml.presentation',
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

export async function inspectLocalFile(filePath) {
  const absPath = resolve(String(filePath || ''));
  const info = await stat(absPath);
  if (!info.isFile() || !info.size || info.size > MAX_LOCAL_BYTES) {
    throw new Error('Expected a non-empty local file up to 90 MiB.');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(absPath)) hash.update(chunk);
  return {
    absPath,
    meta: {
      filename: basename(absPath),
      size_bytes: info.size,
      sha256: hash.digest('hex'),
      mime_type: EXT_TYPES[extname(absPath).slice(1).toLowerCase()] || 'application/octet-stream',
    },
  };
}

export function extractTransferJob(toolResult) {
  if (toolResult?.structuredContent && typeof toolResult.structuredContent === 'object') {
    const sc = toolResult.structuredContent;
    if (sc.upload_ticket || sc.download_url) return sc;
  }
  const text = toolResult?.content?.[0]?.text;
  if (typeof text === 'string') {
    const lines = text.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (line.startsWith('{') && line.endsWith('}')) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === 'object' && (parsed.upload_ticket || parsed.download_url)) {
            return parsed;
          }
        } catch {}
      }
    }
  }
  return null;
}

export async function uploadLocalFile(filePath, job, { endpointOrigin = 'https://wikidrive.app', fetchFn = fetch } = {}) {
  if (!job || job.status !== 'awaiting_bytes' || !job.upload_ticket) {
    throw new Error('Missing upload grant from WikiDrive.');
  }
  const absPath = resolve(String(filePath || ''));
  const info = await stat(absPath);
  if (!info.isFile() || !info.size || info.size > MAX_LOCAL_BYTES) {
    throw new Error('Expected a non-empty local file up to 90 MiB.');
  }
  const filename = basename(absPath);
  let buf = null;
  let sha256;
  if (info.size <= BUFFER_UPLOAD_MAX) {
    buf = await readFile(absPath);
    sha256 = createHash('sha256').update(buf).digest('hex');
  } else {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(absPath)) hash.update(chunk);
    sha256 = hash.digest('hex');
  }
  if (
    (job.sha256 && sha256 !== job.sha256)
    || (job.filename && filename !== job.filename)
    || (Number.isSafeInteger(job.size_bytes) && info.size !== job.size_bytes)
  ) {
    throw new Error('Local file changed before upload completed.');
  }
  const uploadUrl = job.upload_url ? new URL(job.upload_url) : new URL('/mcp/upload', endpointOrigin);
  if (uploadUrl.origin !== endpointOrigin || uploadUrl.pathname !== '/mcp/upload') {
    throw new Error('Refusing upload to unexpected endpoint origin.');
  }
  const fetchInit = buf
    ? {
        method: 'PUT',
        redirect: 'error',
        body: buf,
        headers: {
          'content-length': String(info.size),
          'x-wikidrive-upload': job.upload_ticket,
        },
      }
    : {
        method: 'PUT',
        redirect: 'error',
        duplex: 'half',
        body: createReadStream(absPath),
        headers: {
          'content-length': String(info.size),
          'x-wikidrive-upload': job.upload_ticket,
        },
      };
  const response = await fetchFn(uploadUrl.href, fetchInit);
  const result = await response.json();
  if (!response.ok || result.status !== 'sent' || result.sha256 !== sha256 || !result.message_id) {
    throw new Error(result?.error || 'Upload delivery was not confirmed.');
  }
  return result;
}

export async function downloadLocalFile(folder, job, { endpointOrigin = 'https://wikidrive.app', fetchFn = fetch } = {}) {
  if (!job || !job.download_url) throw new Error('Missing download URL from WikiDrive.');
  const url = new URL(job.download_url);
  const name = job.filename;
  if (
    url.origin !== endpointOrigin
    || !/^\/v2\/rooms\/[a-f\d-]{36}\/assets\/[a-f\d-]{36}\/content$/i.test(url.pathname)
    || url.searchParams.get('download') !== '1'
    || !url.searchParams.has('pt')
  ) {
    throw new Error('Invalid or untrusted download URL.');
  }
  if (
    !name
    || /[<>:"/\\|?*\x00-\x1f\x7f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
    || basename(name) !== name
  ) {
    throw new Error('Unsafe filename.');
  }
  const response = await fetchFn(url.href, { redirect: 'error' });
  if (response.status !== 200 || !response.body || !Number.isSafeInteger(job.size_bytes) || job.size_bytes <= 0) {
    throw new Error('Download unavailable.');
  }
  const dirPath = resolve(String(folder || ''));
  await mkdir(dirPath, { recursive: true });
  const target = resolve(dirPath, name);
  const handle = await open(target, 'wx', 0o600);
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > job.size_bytes) throw new Error('Unexpected download length.');
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
    const digest = hash.digest('hex');
    if (size !== job.size_bytes || (job.sha256 && digest !== job.sha256)) {
      throw new Error('Downloaded file integrity check failed.');
    }
    await handle.close();
    return { path: target, filename: name, size_bytes: size, sha256: digest, verified: Boolean(job.sha256) };
  } catch (err) {
    await handle.close().catch(() => {});
    await unlink(target).catch(() => {});
    throw err;
  }
}
