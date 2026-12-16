const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e;
};
const store = {
  get(k){ try { return localStorage.getItem(k); } catch { return null; } },
  set(k,v){ try { localStorage.setItem(k,v); } catch {} }
};
/* accounts, favorites and queue live in this browser only */
const readJSON = (k, d) => { try { return JSON.parse(store.get(k)) ?? d; } catch { return d; } };
function writeJSON(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { throw new Error('This browser is blocking storage, so nothing can be saved'); }
}
async function hashPw(p, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(p), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 210000 }, k, 256);
  return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
}
async function local(path, method, d = {}) {
  const users = readJSON('pv_users', {}), email = readJSON('pv_session', null), u = users[email];
  const setPw = async (x, p) => {
    if (!p || p.length < 8) throw new Error('Password must be at least 8 characters');
    x.salt = crypto.randomUUID(); x.hash = await hashPw(p, x.salt);
  };
  if (path === '/me') return { user: u ? { email, name: u.name } : null };
  if (path === '/signup') {
    const e = d.email.trim().toLowerCase();
    if (users[e]) throw new Error('That email already has an account on this device');
    if (!d.name.trim()) throw new Error('Enter your name');
    const x = { name: d.name.trim(), saved: [] }; await setPw(x, d.password);
    users[e] = x; writeJSON('pv_users', users); writeJSON('pv_session', e); return {};
  }
  if (path === '/signin') {
    const e = d.email.trim().toLowerCase(), x = users[e];
    if (!x || x.hash !== await hashPw(d.password, x.salt)) throw new Error('Wrong email or password');
    writeJSON('pv_session', e); return {};
  }
  if (path === '/signout') { writeJSON('pv_session', null); return {}; }
  if (!u) throw new Error('Please sign in');
  if (path === '/password') {
    if (u.hash !== await hashPw(d.current, u.salt)) throw new Error('Current password is wrong');
    await setPw(u, d.password);
  } else if (path === '/account') {
    if (u.hash !== await hashPw(d.password, u.salt)) throw new Error('Password is wrong');
    delete users[email]; writeJSON('pv_session', null);
  } else if (path === '/saved') return u.saved;
  else {
    const [, , kind, id] = path.split('/');
    u.saved = u.saved.filter(s => !(s.kind === kind && s.id === +id));
    if (method === 'PUT') u.saved.unshift({ ...d, id: +id, kind, done: !!d.done });
  }
  writeJSON('pv_users', users); return {};
}
async function api(path, method = 'GET', data) {
  if (!path.startsWith('/things')) return local(path, method, data);
  const r = await fetch('/api' + path);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
let toastT;
function toast(t) {
  const e = $('#toast'); e.textContent = t; e.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 2400);
}

/* quiet synthesized sounds */
let ac, muted = store.get('pv_muted') === '1';
const tones = { tap: [[420,0]], open: [[330,0],[440,.06]], save: [[392,0],[523,.08]], remove: [[392,0],[294,.08]] };
function sound(name) {
  if (muted) return;
  try {
    ac ||= new AudioContext(); ac.resume();
    for (const [f, d] of tones[name]) {
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + d;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(.012, t + .02);
      g.gain.exponentialRampToValueAtTime(.0001, t + .28);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .3);
    }
  } catch {}
}
const muteLabel = () => $('#mute').textContent = muted ? 'Sound off' : 'Sound on';
$('#mute').onclick = () => { muted = !muted; store.set('pv_muted', muted ? '1' : '0'); muteLabel(); sound('tap'); };
muteLabel();
document.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
  if (e.target.closest('nav button, .chips button, .btn:not(label)')) sound('tap');
});

let me = null, live = false, saved = { fav: new Map(), queue: new Map() };
let items = [], page = 1, query = '', req = 0, tab = 'explore';

function card(t, inQueue = false) {
  const c = el('article', { className: 'thing' });
  if (saved.queue.get(t.id)?.done && inQueue) c.classList.add('done');
  const pic = el('div', { className: 'pic' });
  if (/^https?:\/\//.test(t.image)) pic.style.backgroundImage = `url(${JSON.stringify(t.image)})`;
  const acts = el('div', { className: 'acts' });
  for (const [kind, off, on] of [['fav','Favorite','Favorited'],['queue','Add to queue','In queue']]) {
    const has = saved[kind].has(t.id);
    const b = el('button', { textContent: has ? on : off, className: has ? 'on' : '' });
    b.onclick = e => { e.stopPropagation(); toggle(kind, t); };
    acts.append(b);
  }
  if (inQueue) {
    const q = saved.queue.get(t.id), b = el('button', { textContent: q.done ? 'Printed ✓' : 'Mark printed', className: q.done ? 'on' : '' });
    b.onclick = async e => { e.stopPropagation();
      try { await api(`/saved/queue/${t.id}`, 'PUT', { ...q, done: !q.done }); q.done = !q.done; sound('save'); render(); } catch (x) { toast(x.message); } };
    acts.append(b);
  }
  c.append(pic, el('div', { className: 'info' }, el('h3', { textContent: t.name, title: t.name }),
    el('div', { className: 'meta' }, el('span', { textContent: t.author }), el('span', { textContent: '♥ ' + (t.likes || 0).toLocaleString() })), acts));
  c.onclick = () => detail(t);
  return c;
}
function render() {
  $('#nFav').textContent = saved.fav.size; $('#nQueue').textContent = saved.queue.size;
  $('#grid').replaceChildren(...items.map(t => card(t)));
  if (tab === 'fav' || tab === 'queue') {
    $('#listGrid').replaceChildren(...[...saved[tab].values()].map(t => card(t, tab === 'queue')));
    $('#listMsg').textContent = !me ? 'Sign in to see your saved models.' : saved[tab].size ? '' :
      tab === 'fav' ? 'No favorites yet. Save some from Explore.' : 'Your print queue is empty.';
  }
}
async function toggle(kind, t) {
  if (!me) return openAuth();
  const has = saved[kind].has(t.id);
  try {
    await api(`/saved/${kind}/${t.id}`, has ? 'DELETE' : 'PUT', t);
    has ? saved[kind].delete(t.id) : saved[kind].set(t.id, { ...t, done: false });
    sound(has ? 'remove' : 'save'); render();
  } catch (x) { toast(x.message); }
}
async function load(reset) {
  const id = ++req;
  if (reset) { page = 1; items = []; render(); $('#count').textContent = ''; }
  $('#msg').textContent = 'Loading…'; $('#more').hidden = true;
  try {
    const d = await api('/things?' + new URLSearchParams({ q: query, page, sort: $('#sort').value }));
    if (id !== req) return;
    const seen = new Set(items.map(t => t.id));
    items.push(...d.items.filter(t => !seen.has(t.id)));
    if (d.total) $('#count').textContent = d.total.toLocaleString() + ' models';
    $('#msg').textContent = items.length ? '' : 'Nothing found. Try another search.';
    $('#more').hidden = !d.items.length; render();
  } catch (x) {
    if (id !== req) return;
    $('#msg').textContent = x.message;
  }
}
async function detail(t) {
  sound('open');
  const d = $('#detail'), body = el('div', { className: 'files' }, el('p', { className: 'muted', textContent: 'Loading…' }));
  const x = el('button', { className: 'x', textContent: '✕' }); x.dataset.close = '';
  d.replaceChildren(el('div', { className: 'form' }, x, el('h2', { textContent: t.name }),
    el('p', { className: 'muted', textContent: 'by ' + t.author }), body));
  d.showModal();
  try {
    const f = await api('/things/' + t.id);
    const main = el('img', { className: 'hero', alt: f.name, src: f.images[0] || f.image });
    const thumbs = el('div', { className: 'thumbs' }, ...f.images.map(src => {
      const i = el('img', { src, alt: '', loading: 'lazy' });
      i.onclick = () => { main.src = src; sound('tap'); }; return i;
    }));
    const text = new DOMParser().parseFromString(f.description.replace(/<\/(p|li|h\d)>|<br\s*\/?>/g, '$&\n'), 'text/html').body.textContent.trim();
    const n = v => v.toLocaleString();
    body.replaceChildren(main, thumbs,
      el('div', { className: 'nums', textContent: `♥ ${n(f.likes)}   ↓ ${n(f.downloads)} downloads   ${n(f.makes)} makes` }),
      el('div', { className: 'desc', textContent: text || f.summary }),
      el('small', { textContent: 'License: ' + f.license }),
      ...(f.files.length ? [el('b', { textContent: `Files (${f.files.length})` })] : []),
      ...f.files.map(k => el('div', {}, el('span', { textContent: k.name }), el('small', { textContent: (k.size / 1e6).toFixed(1) + ' MB' }))),
      el('a', { className: 'btn', textContent: 'Download on Printables', href: f.url, target: '_blank', rel: 'noopener' }));
  } catch (e) { body.replaceChildren(el('p', { className: 'err', textContent: e.message })); }
}

/* tabs */
function show(name) {
  tab = name;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  $('#explore').hidden = name !== 'explore';
  $('#list').hidden = !['fav','queue'].includes(name);
  $('#lab').hidden = name !== 'lab';
  render(); if (name === 'lab') resize();
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => show(b.dataset.tab));
$('#search').onsubmit = e => { e.preventDefault(); query = $('#q').value.trim(); show('explore'); load(true); };
$('#sort').onchange = () => load(true);
$('#more').onclick = () => { page++; load(false); };
for (const c of ['All','Gadgets','Toys','Home decor','Organizers','Tools','Miniatures','Articulated','Planters','Cosplay','Phone stand','Printer upgrades']) {
  const b = el('button', { textContent: c, className: c === 'All' ? 'on' : '' });
  b.onclick = () => { document.querySelectorAll('.chips button').forEach(o => o.classList.toggle('on', o === b));
    query = c === 'All' ? '' : c; $('#q').value = query; load(true); };
  $('#cats').append(b);
}

/* auth */
let signup = false;
function authMode() {
  $('#authTitle').textContent = signup ? 'Create your account' : 'Welcome back';
  $('#authGo').textContent = signup ? 'Sign up' : 'Sign in';
  $('#authSwap').textContent = signup ? 'Already have an account? Sign in' : 'New here? Create an account';
  $('#nameRow').hidden = !signup; $('#authErr').textContent = '';
}
function openAuth() { $('#detail').close(); authMode(); $('#auth').showModal(); }
$('#authSwap').onclick = () => { signup = !signup; authMode(); };
async function session() {
  const d = await api('/me'); me = d.user; live = d.live;
  saved = { fav: new Map(), queue: new Map() };
  if (me) for (const s of await api('/saved')) saved[s.kind].set(s.id, s);
  $('#userBtn').textContent = me ? me.name.split(' ')[0] : 'Sign in'; render();
}
$('#userBtn').onclick = () => {
  if (!me) return openAuth();
  $('#accName').textContent = me.name; $('#accEmail').textContent = me.email; $('#accErr').textContent = '';
  $('#account').showModal();
};
$('#authForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await api(signup ? '/signup' : '/signin', 'POST', Object.fromEntries(new FormData(e.target)));
    e.target.reset(); $('#auth').close(); await session(); sound('save'); toast(`Hi ${me.name}`);
  } catch (x) { $('#authErr').textContent = x.message; }
};
$('#signout').onclick = async () => { await api('/signout', 'POST'); $('#account').close(); await session(); toast('Signed out'); };
$('#pwForm').onsubmit = async e => {
  e.preventDefault();
  try { await api('/password', 'POST', Object.fromEntries(new FormData(e.target))); e.target.reset(); $('#account').close(); toast('Password updated'); }
  catch (x) { $('#accErr').textContent = x.message; }
};
$('#delForm').onsubmit = async e => {
  e.preventDefault();
  if (!confirm('Delete your account, favorites and queue? This cannot be undone.')) return;
  try { await api('/account', 'DELETE', Object.fromEntries(new FormData(e.target))); e.target.reset(); $('#account').close(); await session(); toast('Account deleted'); }
  catch (x) { $('#accErr').textContent = x.message; }
};

/* 3D viewer + estimates */
let renderer, scene, camera, controls, mesh, geo = null;
function initViewer() {
  if (renderer) return;
  const { THREE, OrbitControls } = VENDOR;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  $('#viewer').replaceChildren(renderer.domElement);
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30302c, 2.2));
  const l = new THREE.DirectionalLight(0xffffff, 2); l.position.set(1, -1, 2); scene.add(l);
  camera = new THREE.PerspectiveCamera(40, 1, .1, 1e6); camera.up.set(0, 0, 1);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', draw);
  resize();
}
function draw() { renderer.render(scene, camera); }
function resize() {
  if (!renderer || $('#lab').hidden) return;
  const v = $('#viewer'), w = v.clientWidth, h = v.clientHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw();
}
addEventListener('resize', resize);
function setGeometry(g) {
  const { THREE } = VENDOR;
  const p = g.getAttribute('position');
  if (!p || !p.count) throw new Error('empty');
  initViewer();
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3());
  let vol = 0, area = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const o = g.boundingBox.getCenter(new THREE.Vector3());
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i).sub(o); b.fromBufferAttribute(p, i+1).sub(o); c.fromBufferAttribute(p, i+2).sub(o);
    vol += a.dot(n.crossVectors(b, c)) / 6;
    area += n.crossVectors(b.sub(a), c.sub(a)).length() / 2;
  }
  geo = { vol: Math.abs(vol), area, size };
  g.center(); g.computeVertexNormals();
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
  mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd9a07a, roughness: .65, side: THREE.DoubleSide }));
  scene.add(mesh);
  const r = size.length() || 1;
  camera.position.set(r, -r * 1.3, r * .9); camera.near = r / 1000; camera.far = r * 100; camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0); controls.update(); draw(); estimate();
}
function estimate() {
  const s = $('#scale').value / 100, fill = $('#infill').value / 100;
  $('#infillOut').value = $('#infill').value + '%'; $('#scaleOut').value = $('#scale').value + '%';
  if (!geo) return;
  const vol = geo.vol * s ** 3, shell = Math.min(vol, geo.area * s * s * .9);
  const used = shell + (vol - shell) * fill;
  const grams = used / 1000 * $('#mat').value;
  const min = used / Math.max(1, $('#flow').value) / 60 * 1.25;
  const rows = [['Size', geo.size.toArray().map(x => (x * s).toFixed(1)).join(' × ') + ' mm'],
    ['Filament', grams.toFixed(1) + ' g'],
    ['Print time', '~' + Math.floor(min / 60) + 'h ' + Math.round(min % 60) + 'm'],
    ['Cost', $('#cur').value + (grams / 1000 * $('#price').value).toFixed(2)]];
  $('#stats').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}
['mat','infill','scale','price','cur','flow'].forEach(i => $('#' + i).oninput = estimate);
function openBuffer(buf) {
  try { setGeometry(new VENDOR.STLLoader().parse(buf)); $('#labMsg').textContent = ''; }
  catch { $('#labMsg').textContent = "That file couldn't be read as an STL."; }
}
async function openRemote(file) {
  $('#labMsg').textContent = 'Loading ' + file.name + '…';
  try { openBuffer(await getFile(file.id)); } catch (e) { $('#labMsg').textContent = e.message; }
}
$('#stlFile').onchange = async e => { if (e.target.files[0]) openBuffer(await e.target.files[0].arrayBuffer()); };
$('#sample').onclick = () => setGeometry(new VENDOR.THREE.TorusKnotGeometry(20, 6, 180, 24).toNonIndexed());

session(); load(true);
