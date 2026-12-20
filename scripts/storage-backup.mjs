// Encrypted, read-only backup of ALL Supabase Storage files (every bucket, original paths kept).
// Nothing is written to disk unencrypted: each file is downloaded into memory, written as a tar
// entry into a pipe, and GnuPG (AES-256, symmetric) writes ONE encrypted .tar.gpg file.
//
// Usage (Termux):
//   node ~/scripts/storage-backup.mjs backup              -> creates ~/vbp-backup/storage-<stamp>.tar.gpg
//   node ~/scripts/storage-backup.mjs verify <file.tar.gpg> -> decrypts in memory and checks every SHA-256
//
// Config: ~/.vbp-backup.env (mode 600) with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Never printed.
// Only GET and list (POST /object/list) requests are sent. Nothing in Supabase is changed.
// Test hook: VBP_LOCAL_TEST=1 allows http://127.0.0.1:<port> (sandbox only).
import { readFileSync, mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

process.umask(0o077); // archives and README readable by owner only
const [MODE, FILE] = process.argv.slice(2);
const LOCAL = process.env.VBP_LOCAL_TEST === '1';
const fail = (msg) => { console.error(`FAILED: ${msg}`); process.exit(1); };

const env = {};
for (const line of readFileSync(join(homedir(), '.vbp-backup.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].replace(/\r$/, '');
}
const BASE = env.SUPABASE_URL || '';
const KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const urlOk = LOCAL ? /^http:\/\/127\.0\.0\.1:\d+$/.test(BASE) : /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(BASE);
if (!urlOk || !/^[A-Za-z0-9._-]{20,}$/.test(KEY)) fail('config check failed (URL or key malformed; values not shown)');
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

// GnuPG options. VBP_GPG_PASSFILE is for sandbox tests only; in Termux GnuPG asks for the passphrase.
const gpgExtra = process.env.VBP_GPG_PASSFILE ? ['--batch', '--pinentry-mode', 'loopback', '--passphrase-file', process.env.VBP_GPG_PASSFILE] : [];

async function get(path) {
  const r = await fetch(BASE + path, { headers: H });
  if (!r.ok) throw new Error(`GET ${path.split('/').slice(0, 4).join('/')} -> HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`POST ${path} -> HTTP ${r.status}`);
  return r.json();
}
async function listAll(bucket, prefix) {
  let offset = 0; const out = [];
  for (;;) {
    const items = await post(`/storage/v1/object/list/${bucket}`, { prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    out.push(...items);
    if (items.length < 1000) return out;
    offset += 1000;
  }
}
async function walk(bucket, prefix, acc) {
  for (const it of await listAll(bucket, prefix)) {
    const path = prefix ? `${prefix}/${it.name}` : it.name;
    if (it.id === null) await walk(bucket, path, acc); // folder
    else acc.push({ path, size: it.metadata?.size ?? null, mime: it.metadata?.mimetype ?? null });
  }
  return acc;
}

// ---- minimal ustar tar writer/reader (enough for regular files, names up to 255 bytes) -----
function splitName(name) {
  const b = Buffer.from(name, 'utf8');
  if (b.length <= 100) return { name, prefix: '' };
  const parts = name.split('/');
  for (let i = 1; i < parts.length; i++) {
    const prefix = parts.slice(0, i).join('/'), rest = parts.slice(i).join('/');
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return { name: rest, prefix };
  }
  throw new Error('path too long for tar header (kept out of backup; not secret)');
}
function tarHeader(name, size) {
  const { name: n, prefix } = splitName(name);
  const h = Buffer.alloc(512, 0);
  h.write(n, 0, 100, 'utf8');
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.fill(0x20, 148, 156); // checksum field counts as spaces
  h.write('0', 156);
  h.write('ustar\0', 257); h.write('00', 263);
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0; for (const byte of h) sum += byte;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
async function putTar(stdin, name, data) {
  const pad = (512 - (data.length % 512)) % 512;
  const chunks = [tarHeader(name, data.length), data, Buffer.alloc(pad)];
  for (const c of chunks) if (c.length && !stdin.write(c)) await once(stdin, 'drain');
}

class Reader {
  constructor(stream) { this.it = stream[Symbol.asyncIterator](); this.buf = Buffer.alloc(0); }
  async read(n) {
    while (this.buf.length < n) {
      const { value, done } = await this.it.next();
      if (done) throw new Error('unexpected end of archive (file truncated or wrong passphrase)');
      this.buf = Buffer.concat([this.buf, value]);
    }
    const out = Buffer.from(this.buf.subarray(0, n)); this.buf = this.buf.subarray(n); return out;
  }
  async atEnd() { // true when no more bytes at all
    while (this.buf.length === 0) {
      const { value, done } = await this.it.next();
      if (done) return true;
      this.buf = value;
    }
    return false;
  }
}

function runGpg(args, stdio) {
  return spawn('gpg', [...gpgExtra, ...args], { stdio });
}
async function waitExit(child, what, partialFile) {
  const [code] = await once(child, 'close');
  if (code !== 0) {
    if (partialFile && existsSync(partialFile)) unlinkSync(partialFile); // never keep a broken archive
    fail(`${what} exited with code ${code}; no archive kept`);
  }
}

// ---- backup -------------------------------------------------------------------------------------
async function backup() {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z`;
  const dir = join(homedir(), 'vbp-backup');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const out = join(dir, `storage-${stamp}.tar.gpg`);

  const r = await fetch(BASE + '/storage/v1/bucket', { headers: H });
  if (!r.ok) fail(`bucket list -> HTTP ${r.status}`);
  const buckets = await r.json();

  const gpg = runGpg(['--yes', '--symmetric', '--cipher-algo', 'AES256', '-o', out], ['pipe', 'inherit', 'inherit']);
  const stdin = gpg.stdin;
  const manifest = [];
  await putTar(stdin, 'buckets.json', Buffer.from(JSON.stringify(buckets, null, 2)));
  for (const b of buckets) {
    for (const f of await walk(b.id, '', [])) {
      const data = await get(`/storage/v1/object/${b.id}/${f.path.split('/').map(encodeURIComponent).join('/')}`);
      if (f.size !== null && data.length !== f.size) fail(`size mismatch in ${b.id}`);
      const name = `files/${b.id}/${f.path}`;
      await putTar(stdin, name, data);
      manifest.push({ entry: name, bucket: b.id, path: f.path, contentType: f.mime, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
    }
  }
  const mf = Buffer.from(JSON.stringify({ createdUtc: stamp, files: manifest.length, entries: manifest }, null, 2));
  await putTar(stdin, 'MANIFEST.json', mf);
  stdin.write(Buffer.alloc(1024)); // end-of-archive marker
  stdin.end();
  await waitExit(gpg, 'gpg encryption', out);

  const total = manifest.reduce((s, x) => s + x.bytes, 0);
  const readme = join(dir, `storage-${stamp}.RESTORE.txt`);
  writeFileSync(readme, restoreText(stamp, out), { mode: 0o600 });
  console.log(`STORAGE OK: ${buckets.length} buckets, ${manifest.length} files, ${total} bytes -> ${out}`);
  console.log(`Restore guide: ${readme}`);
  console.log(`Next: node ~/scripts/storage-backup.mjs verify ${out}`);
}

// ---- verify (decrypts in memory, checks every file's SHA-256 against the manifest) -------------
async function verify() {
  if (!FILE) fail('usage: verify <file.tar.gpg>');
  const gpg = runGpg(['--decrypt', FILE], ['ignore', 'pipe', 'inherit']);
  const reader = new Reader(gpg.stdout);
  const seen = new Map(); let manifest = null; let count = 0;
  for (;;) {
    if (await reader.atEnd()) break;
    const h = await reader.read(512);
    if (h.every((x) => x === 0)) break; // end-of-archive block
    let sum = 0; for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 0x20 : h[i];
    const stored = parseInt(h.subarray(148, 156).toString('ascii').replace(/\0.*$/s, '').trim(), 8);
    if (sum !== stored) fail('tar header checksum mismatch');
    const name0 = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const prefix = h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
    const name = prefix ? `${prefix}/${name0}` : name0;
    const size = parseInt(h.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim(), 8);
    const data = await reader.read(size);
    const padN = (512 - (size % 512)) % 512;
    if (padN) await reader.read(padN);
    if (name === 'MANIFEST.json') manifest = JSON.parse(data.toString('utf8'));
    else seen.set(name, { bytes: size, sha256: createHash('sha256').update(data).digest('hex') });
    count++;
  }
  await waitExit(gpg, 'gpg decryption');
  if (!manifest) fail('MANIFEST.json missing from archive');
  let bad = 0;
  for (const e of manifest.entries) {
    const got = seen.get(e.entry);
    if (!got || got.sha256 !== e.sha256 || got.bytes !== e.bytes) { bad++; console.error(`MISMATCH: ${e.entry}`); }
  }
  const extra = [...seen.keys()].filter((k) => k !== 'buckets.json' && !manifest.entries.some((e) => e.entry === k));
  if (bad || extra.length) fail(`${bad} files do not match the manifest; ${extra.length} unexpected files`);
  console.log(`VERIFY OK: ${manifest.files} files; every SHA-256 matches the manifest; archive decrypts cleanly.`);
}

function restoreText(stamp, file) {
  return `VoiceBill Pro storage backup ${stamp}
Archive: ${file}

What it contains
- buckets.json: the bucket settings at backup time (public or private, size limits).
- files/<bucket>/<original path>: every storage file, at its original path.
- MANIFEST.json: for each file, its bucket, original path, content type, size and SHA-256.

Restore steps (never restore to production without owner approval)
1. Decrypt and unpack into an EMPTY folder on a PRIVATE location:
     mkdir -p ~/restore-test && gpg --decrypt "${file}" | tar -x -C ~/restore-test
   Enter the passphrase when asked. Nothing is written unencrypted except this unpacked folder: delete it when done.
2. Check the files: node ~/scripts/storage-backup.mjs verify "${file}"
   Every file must report a matching SHA-256.
3. Re-create buckets from buckets.json (same id, public flag and size limit).
4. Upload each file in files/<bucket>/ to the same bucket and path, using the content type in MANIFEST.json.
5. Test in an isolated Supabase project or a local instance first. Compare file counts and checksums afterwards.
6. Delete the unpacked folder after the test.
`;
}

try {
  if (MODE === 'backup') await backup();
  else if (MODE === 'verify') await verify();
  else fail('usage: node storage-backup.mjs backup | verify <file.tar.gpg>');
} catch (err) {
  fail(`${err.message} (archive treated as NOT verified; keep the original file and ask before retrying)`);
}
