// Tools that aren't part of Pane.app: they live in tools/<id>/ in Pane's GitHub repo, and a Mac only gets one
// when you press Download on the More page.
//
//   1. Pane knows each tool's files, sizes and SHA-256s from tools-catalog.json, written into the app when
//      it's built (scripts/package.js) and covered by the app's signature. A working copy of Pane reads
//      tools/ itself instead.
//   2. download() fetches those files from the repo at this version's tag, checks every one, and puts them in
//      <userData>/tools/<id>/. Anything that doesn't match is thrown away.
//   3. load() reads the files again, checks them again, and runs the tool's main.js from memory. A tool has
//      Pane's own permissions, so nothing runs that this build of Pane doesn't vouch for.
//   4. Its windows come from memory too, at pane://<id>/…, along with the few files it shares with Pane.
//      A tool can also answer for files of its own, like pictures you gave it (provide).
//   5. unload() lets all of that go. Nothing was put in Node's module cache, so nothing of it stays behind.
//
// After an update, a tool whose files changed no longer matches: main.js downloads it again by itself.
const { app, net, protocol } = require('electron');
const Module = require('module');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REPO = 'HFang1012/Pane-Mac';
const SCHEME = 'pane';
// What a tool's pages may use from Pane itself.
const SHARED = new Set(['base.css', 'platform.js', 'tools.js']);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.apng': 'image/apng', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.cur': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const isText = (type) => /^text\/|svg|json/.test(type);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Before the app is ready: pane:// pages get an origin of their own, like a website's.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// ---------- the catalog: { <id>: [{ name, size, sha }] } ----------
const sourceDir = path.join(__dirname, 'tools');
let catalog = null;
function files(id) {
  if (!catalog) catalog = app.isPackaged ? JSON.parse(fs.readFileSync(path.join(__dirname, 'tools-catalog.json'), 'utf8')) : require('./scripts/tool-catalog.js').readCatalog(sourceDir);
  return catalog[id] || null;
}
const sizeOf = (id) => (files(id) || []).reduce((n, f) => n + f.size, 0);

// ---------- on this Mac ----------
const home = () => path.join(app.getPath('userData'), 'tools');
const dirOf = (id) => path.join(home(), id);
// The tool's files as { name -> bytes }, or null unless every one is there and is what this Pane expects.
function read(id) {
  const list = files(id);
  if (!list?.length) return null;
  const out = new Map();
  for (const f of list) {
    let buf;
    try { buf = fs.readFileSync(path.join(dirOf(id), f.name)); } catch { return null; }
    if (buf.length !== f.size || sha(buf) !== f.sha) return null;
    out.set(f.name, buf);
  }
  return out;
}
const remove = (id) => fs.rmSync(dirOf(id), { recursive: true, force: true });

// ---------- downloading ----------
// PANE_TOOLS_URL tries another host (the files must still match). A working copy takes them from tools/.
const urlOf = (id, name) => `${process.env.PANE_TOOLS_URL || `https://raw.githubusercontent.com/${REPO}/v${app.getVersion()}/tools`}/${id}/${name}`;
async function fetchFile(id, f, got) {
  if (!app.isPackaged && !process.env.PANE_TOOLS_URL) {
    const buf = fs.readFileSync(path.join(sourceDir, id, f.name));
    got(buf.length);
    return buf;
  }
  let res;
  try { res = await net.fetch(urlOf(id, f.name), { headers: { 'User-Agent': 'Pane' }, cache: 'no-store' }); } catch { throw new Error('GitHub didn’t answer. Check your connection and try again.'); }
  if (!res.ok || !res.body) throw new Error(res.status === 404 ? 'This version’s files aren’t on GitHub. Update Pane and try again.' : `GitHub answered ${res.status}. Try again in a little while.`);
  const chunks = [];
  let n = 0;
  try {
    for await (const c of res.body) {
      n += c.length;
      if (n > f.size) break; // longer than it should be: no need to see the rest
      chunks.push(Buffer.from(c));
      got(c.length);
    }
  } catch { throw new Error('The download was cut short. Try again.'); }
  return Buffer.concat(chunks);
}
async function download(id, onProgress = () => {}) {
  const list = files(id);
  if (!list?.length) throw new Error('Pane doesn’t know that tool.');
  const total = sizeOf(id);
  let have = 0;
  const bufs = await Promise.all(list.map((f) => fetchFile(id, f, (n) => { have += n; onProgress(Math.min(1, have / total)); })));
  list.forEach((f, i) => {
    if (bufs[i].length !== f.size || sha(bufs[i]) !== f.sha) throw new Error('The download didn’t match what this version of Pane expects, so it wasn’t kept.');
  });
  // Written beside its place and then moved in, so a half-written tool is never found there.
  fs.mkdirSync(home(), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(home(), '.new-'));
  try {
    list.forEach((f, i) => fs.writeFileSync(path.join(tmp, f.name), bufs[i]));
    remove(id);
    fs.renameSync(tmp, dirOf(id));
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

// ---------- running ----------
const loaded = new Map(); // id -> Map(name -> bytes), for the tools that are running
// Runs the tool's main.js from its checked bytes. `require('./x.js')` inside it finds the tool's own files,
// `require('pane:platform')` one of Pane's (PARTS), and anything else (electron, node's modules) is Pane's too.
const PARTS = { 'pane:platform': './platform.js', 'pane:system': './system.js', 'pane:debug-win': './debug-win.js' };
function load(id, bytes) {
  const made = new Map();
  const run = (name) => {
    if (made.has(name)) return made.get(name).exports;
    const buf = bytes.get(name);
    if (!buf) throw new Error(`${id} has no ${name}`);
    const m = new Module(path.join(dirOf(id), name), null);
    m.filename = m.id;
    m.paths = [];
    made.set(name, m);
    m.require = (want) => (want.startsWith('./') ? run(want.slice(2)) : require(PARTS[want] || want));
    m._compile(buf.toString('utf8'), m.filename);
    m.loaded = true;
    return m.exports;
  };
  const exports = run('main.js');
  loaded.set(id, bytes);
  return exports;
}
const unload = (id) => { loaded.delete(id); provided.delete(id); };
const provided = new Map(); // id -> (name) => bytes or null: files a running tool answers for itself
const provide = (id, fn) => { provided.set(id, fn); };
const text = (id, name) => loaded.get(id)?.get(name)?.toString('utf8') ?? '';
const pageUrl = (id, name, query = {}) => {
  const u = new URL(`${SCHEME}://${id}/${name}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u.href;
};

// Once the app is ready: answer pane://<id>/<file> for running tools, and nothing else.
function serve() {
  protocol.handle(SCHEME, (req) => {
    const u = new URL(req.url);
    const name = decodeURIComponent(u.pathname.slice(1));
    const own = loaded.get(u.hostname);
    let body = own?.get(name);
    if (!body && own && SHARED.has(name)) body = fs.readFileSync(path.join(__dirname, name));
    if (!body && own) body = provided.get(u.hostname)?.(name);
    if (!body) return new Response('Not here', { status: 404 });
    const type = TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
    return new Response(body, { headers: { 'Content-Type': isText(type) ? `${type}; charset=utf-8` : type, 'Cache-Control': 'no-store' } });
  });
}

module.exports = { REPO, sizeOf, read, remove, download, load, unload, provide, text, pageUrl, serve };
