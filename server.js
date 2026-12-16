// PrintVault — zero-dependency server. Needs Node.js 22.13+
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const PORT = process.env.PORT || 3000;
const API = process.env.PRINTABLES_API || 'https://api.printables.com/graphql/';

class Err extends Error { constructor(code, msg) { super(msg); this.code = code; } }
function json(res, obj, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const cache = new Map();
async function gql(query, variables) {
  const key = query + JSON.stringify(variables), hit = cache.get(key);
  if (hit && hit.t > Date.now()) return hit.v;
  let r;
  try {
    r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20000) });
  } catch { throw new Err(502, "Couldn't reach Printables. Try again in a moment."); }
  if (!r.ok) throw new Err(502, 'Printables returned an error (' + r.status + ')');
  const j = await r.json();
  if (j.errors || !j.data) { console.error(JSON.stringify(j.errors)); throw new Err(502, 'Printables: ' + (j.errors?.[0]?.message || 'empty answer')); }
  if (cache.size > 500) cache.clear();
  cache.set(key, { v: j.data, t: Date.now() + 3e5 });
  return j.data;
}
const img = p => p ? 'https://media.printables.com/' + p : '';
const slim = t => ({ id: +t.id, name: t.name, image: img(t.image?.filePath), author: t.user?.publicUsername || 'Unknown',
  likes: t.likesCount || 0, hours: +t.printDuration || 0, grams: +t.weight || 0, url: `https://www.printables.com/model/${t.id}-${t.slug}` });
const SORTS = ['popular', 'best_match', 'latest', 'makes_count', 'rating'];
// AI generator: relays to Meshy using the visitor's own key. Nothing is stored.
const MESHY = process.env.MESHY_API || 'https://api.meshy.ai';
const AI_PATH = { text: '/openapi/v2/text-to-3d', image: '/openapi/v1/image-to-3d' };
async function readJSON(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new Err(415, 'Expected JSON');
  const chunks = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > 12e6) throw new Err(413, 'That photo is too large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks)); } catch { throw new Err(400, 'Invalid JSON'); }
}
async function aiRoute(req, res, x) {
  const key = String(req.headers['x-meshy-key'] || '');
  if (!/^[\w-]{8,200}$/.test(key)) throw new Err(400, "That doesn't look like a Meshy API key");
  const [, kind, id, stl] = x, base = MESHY + AI_PATH[kind], headers = { Authorization: 'Bearer ' + key };
  const call = async (u, opt = {}) => {
    const r = await fetch(u, { ...opt, headers: { ...headers, ...opt.headers }, signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Err(502, r.status === 401 ? 'Meshy rejected that API key' : r.status === 402 ? 'Your Meshy account is out of credits' : 'Meshy: ' + (j.message || r.status));
    return j;
  };
  if (!id && req.method === 'POST') {
    const b = await readJSON(req);
    const payload = kind === 'text'
      ? { mode: 'preview', prompt: String(b.prompt || '').slice(0, 600), target_formats: ['stl'] }
      : { image_url: String(b.image || ''), should_texture: false, target_formats: ['stl'] };
    return json(res, { result: (await call(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })).result });
  }
  if (!id || req.method !== 'GET') throw new Err(405, 'Method not allowed');
  const t = await call(base + '/' + id);
  if (!stl) return json(res, { status: t.status, progress: t.progress, error: t.task_error?.message || '' });
  const u = new URL(t.model_urls?.stl || 'invalid:');
  if (u.origin !== new URL(MESHY).origin && !(u.protocol === 'https:' && u.hostname === 'assets.meshy.ai')) throw new Err(502, 'Meshy did not return an STL');
  const f = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  if (!f.ok) throw new Err(502, 'Could not download the generated model');
  const chunks = []; let n = 0;
  for await (const c of f.body) { if ((n += c.length) > 150e6) throw new Err(413, 'The generated model is too large'); chunks.push(c); }
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': n });
  res.end(Buffer.concat(chunks));
}

async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  let x;
  if ((x = /^\/api\/ai\/(text|image)(?:\/([\w-]+)(\/stl)?)?$/.exec(p))) return aiRoute(req, res, x);
  if (p === '/api/things' && m === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
    const page = Math.min(334, Math.max(1, parseInt(url.searchParams.get('page')) || 1));
    let sort = url.searchParams.get('sort');
    if (!SORTS.includes(sort)) sort = 'popular';
    // sort is whitelisted above; the search text goes in as a variable
    const d = await gql(`query S($q: String!, $offset: Int) { r: searchPrints2(query: $q, printType: print, limit: 30, offset: $offset, ordering: ${sort}) {
      totalCount items { id name slug likesCount printDuration weight image { filePath } user { publicUsername } } } }`, { q, offset: (page - 1) * 30 });
    return json(res, { total: d.r.totalCount, items: d.r.items.map(slim) });
  }
  if ((x = /^\/api\/things\/(\d+)$/.exec(p)) && m === 'GET') {
    const { print: t } = await gql(`query P($id: ID!) { print(id: $id) { id name slug summary description likesCount downloadCount makesCount printDuration weight
      license { name } images { filePath } stls { name fileSize filePreviewPath } gcodes { name printDuration weight printer { name } } user { publicUsername } } }`, { id: x[1] });
    if (!t) throw new Err(404, 'That model is no longer on Printables');
    return json(res, { ...slim(t), summary: t.summary || '', description: t.description || '', license: t.license?.name || 'See Printables',
      downloads: t.downloadCount || 0, makes: t.makesCount || 0, images: (t.images || []).map(i => img(i.filePath)),
      files: (t.stls || []).map(f => ({ name: f.name, size: f.fileSize, preview: img(f.filePreviewPath) })),
      sliced: (t.gcodes || []).map(g => ({ name: g.name, hours: +g.printDuration || 0, grams: +g.weight || 0, printer: g.printer?.name || 'Printer not specified' })) });
  }
  throw new Err(404, 'Not found');
}

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const pub = path.join(__dirname, 'public');
http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const f = path.join(pub, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!f.startsWith(pub + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Err(404, 'Not found');
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    const code = Number.isInteger(e.code) ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) json(res, { error: code === 500 ? 'Something went wrong on the server' : e.message }, code);
  }
}).listen(PORT, () => {
  console.log(`\n  PrintVault is running: http://localhost:${PORT}`);
});
