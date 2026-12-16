/* Modeller + AI generator */
function toLab(buf) {
  show('lab');
  openBuffer(buf);
}
function saveBlob(buf, name) {
  const u = URL.createObjectURL(new Blob([buf], { type: 'model/stl' }));
  el('a', { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
}

/* ---------- modeller (Z up, millimetres) ---------- */
let M = null;
function initModeller() {
  if (M) return M.resize();
  const { THREE, OrbitControls, TransformControls } = VENDOR;
  const box = $('#mView');
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); box.replaceChildren(r.domElement);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 1, 10000);
  cam.up.set(0, 0, 1); cam.position.set(180, -220, 160);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30302c, 2.2));
  const l = new THREE.DirectionalLight(0xffffff, 2); l.position.set(1, -1, 2); scene.add(l);
  const grid = new THREE.GridHelper(220, 22, 0x56605c, 0x2e3533); grid.rotation.x = Math.PI / 2; scene.add(grid);
  const orbit = new OrbitControls(cam, r.domElement);
  const tc = new TransformControls(cam, r.domElement); tc.setSize(1.1); scene.add(tc);
  const draw = () => r.render(scene, cam);
  orbit.addEventListener('change', draw);
  tc.addEventListener('change', () => { fields(); draw(); });
  tc.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; if (e.value) snapshot(); });
  const solid = new THREE.MeshStandardMaterial({ color: 0xd9a07a, roughness: .65 });
  const hole = new THREE.MeshStandardMaterial({ color: 0x6f9c94, transparent: true, opacity: .45 });
  const make = {
    Cube: () => new THREE.BoxGeometry(30, 30, 30),
    Sphere: () => new THREE.SphereGeometry(18, 48, 32),
    Cylinder: () => new THREE.CylinderGeometry(15, 15, 30, 64).rotateX(Math.PI / 2),
    Cone: () => new THREE.ConeGeometry(17, 35, 64).rotateX(Math.PI / 2),
    Pyramid: () => new THREE.ConeGeometry(22, 32, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2),
    Donut: () => new THREE.TorusGeometry(20, 7, 32, 72),
  };
  let parts = [], sel = null; const history = [];
  const state = () => parts.map(p => ({ kind: p.userData.kind, hole: p.userData.hole,
    p: p.position.toArray(), r: p.rotation.toArray(), s: p.scale.toArray() }));
  function snapshot() { history.push(state()); if (history.length > 60) history.shift(); }
  function build(d) {
    const m = new THREE.Mesh(make[d.kind](), d.hole ? hole : solid);
    m.userData = { kind: d.kind, hole: d.hole };
    m.position.fromArray(d.p); m.rotation.fromArray(d.r); m.scale.fromArray(d.s);
    scene.add(m); parts.push(m); return m;
  }
  function select(m) { sel = m; m ? tc.attach(m) : tc.detach(); fields(); draw(); }
  function fields() {
    $('#mProps').hidden = !sel;
    if (!sel) return;
    sel.geometry.computeBoundingBox();
    const size = sel.geometry.boundingBox.getSize(new THREE.Vector3()).multiply(sel.scale);
    ['x','y','z'].forEach(a => {
      const s = $('#m-s' + a), p = $('#m-p' + a);
      if (document.activeElement !== s) s.value = +Math.abs(size[a]).toFixed(1);
      if (document.activeElement !== p) p.value = +sel.position[a].toFixed(1);
    });
    $('#mHole').textContent = sel.userData.hole ? 'Make solid' : 'Make it a hole';
  }
  ['x','y','z'].forEach(a => {
    $('#m-s' + a).onchange = e => { if (!sel || !(+e.target.value > 0)) return; snapshot();
      const base = sel.geometry.boundingBox.getSize(new THREE.Vector3())[a]; sel.scale[a] = e.target.value / base; fields(); draw(); };
    $('#m-p' + a).onchange = e => { if (!sel || !isFinite(e.target.value)) return; snapshot(); sel.position[a] = +e.target.value; draw(); };
  });
  for (const kind of Object.keys(make)) {
    const b = el('button', { textContent: '+ ' + kind });
    b.onclick = () => { snapshot(); select(build({ kind, hole: false, p: [0, 0, kind === 'Donut' ? 7 : kind === 'Sphere' ? 18 : kind === 'Cone' ? 17.5 : kind === 'Pyramid' ? 16 : 15], r: [0, 0, 0], s: [1, 1, 1] })); };
    $('#mAdd').append(b);
  }
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    tc.setMode(b.dataset.mode);
    document.querySelectorAll('[data-mode]').forEach(o => o.classList.toggle('on', o === b)); draw();
  });
  let down = null;
  r.domElement.addEventListener('pointerdown', e => { down = tc.axis ? null : [e.clientX, e.clientY]; });
  r.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const b = r.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1), cam);
    select(ray.intersectObjects(parts)[0]?.object || null);
  });
  $('#mHole').onclick = () => { if (!sel) return; snapshot(); sel.userData.hole = !sel.userData.hole; sel.material = sel.userData.hole ? hole : solid; fields(); draw(); };
  $('#mCopy').onclick = () => { if (!sel) return; snapshot();
    select(build({ kind: sel.userData.kind, hole: sel.userData.hole, p: [sel.position.x + 15, sel.position.y + 15, sel.position.z], r: sel.rotation.toArray(), s: sel.scale.toArray() })); };
  $('#mDel').onclick = () => { if (!sel) return; snapshot(); scene.remove(sel); sel.geometry.dispose(); parts = parts.filter(p => p !== sel); select(null); };
  $('#mUndo').onclick = () => { const prev = history.pop(); if (!prev) return;
    parts.forEach(p => { scene.remove(p); p.geometry.dispose(); }); parts = []; prev.forEach(build); select(null); };
  function stl() {
    const { Brush, Evaluator, ADDITION, SUBTRACTION, STLExporter } = VENDOR;
    const solids = parts.filter(p => !p.userData.hole), holes = parts.filter(p => p.userData.hole);
    if (!solids.length) throw new Error('Add at least one solid shape first');
    const ev = new Evaluator(); ev.attributes = ['position', 'normal']; ev.useGroups = false;
    const brush = p => { const b = new Brush(p.geometry.clone(), solid);
      b.position.copy(p.position); b.rotation.copy(p.rotation); b.scale.copy(p.scale); b.updateMatrixWorld(); return b; };
    let out = brush(solids[0]);
    out.geometry.applyMatrix4(out.matrixWorld); out.position.set(0,0,0); out.rotation.set(0,0,0); out.scale.set(1,1,1); out.updateMatrixWorld();
    for (const p of solids.slice(1)) { out = ev.evaluate(out, brush(p), ADDITION); out.updateMatrixWorld(); }
    for (const p of holes) { out = ev.evaluate(out, brush(p), SUBTRACTION); out.updateMatrixWorld(); }
    let g = out.geometry;
    const n = g.drawRange.count, total = Number.isFinite(n) ? n : (g.index ? g.index.count : g.attributes.position.count);
    const pos = [], P = g.attributes.position;
    for (let i = 0; i < total; i++) { const k = g.index ? g.index.getX(i) : i; pos.push(P.getX(k), P.getY(k), P.getZ(k)); }
    if (!pos.length) throw new Error('The holes removed the whole model');
    g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return new STLExporter().parse(new THREE.Mesh(g), { binary: true }).buffer;
  }
  const run = fn => () => { try { fn(stl()); } catch (e) { toast(e.message); } };
  $('#mExport').onclick = run(b => saveBlob(b, 'my-model.stl'));
  $('#mLab').onclick = run(toLab);
  $('#mSlice').onclick = run(b => { stlBuf = b; show('slicer'); });
  function resize() {
    if ($('#model').hidden) return;
    r.setSize(box.clientWidth, box.clientHeight); cam.aspect = box.clientWidth / box.clientHeight; cam.updateProjectionMatrix(); draw();
  }
  addEventListener('resize', resize);
  M = { resize }; resize();
}

/* ---------- AI generator (Meshy) ---------- */
let aiImage = null, aiBusy = false;
$('#aiKey').value = store.get('pv_meshy') || '';
$('#aiKey').onchange = e => store.set('pv_meshy', e.target.value.trim());
$('#aiImg').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(), u = URL.createObjectURL(f);
  img.onload = () => {
    const k = Math.min(1, 1024 / Math.max(img.width, img.height));
    const c = el('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    aiImage = c.toDataURL('image/jpeg', .88); URL.revokeObjectURL(u);
    $('#aiThumb').src = aiImage; $('#aiThumb').hidden = $('#aiClear').hidden = false;
  };
  img.onerror = () => toast("Couldn't read that image");
  img.src = u;
};
$('#aiClear').onclick = () => { aiImage = null; $('#aiImg').value = ''; $('#aiThumb').hidden = $('#aiClear').hidden = true; };
async function ai(path, body) {
  const key = $('#aiKey').value.trim();
  const r = await fetch('/api/ai' + path, { method: body ? 'POST' : 'GET',
    headers: { 'x-meshy-key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json()).error);
  return r;
}
function resizeSTL(buf, mm) {
  const { THREE, STLLoader, STLExporter } = VENDOR, g = new STLLoader().parse(buf);
  g.computeBoundingBox();
  const s = g.boundingBox.getSize(new THREE.Vector3()), k = mm / (Math.max(s.x, s.y, s.z) || 1);
  g.scale(k, k, k); g.computeVertexNormals();
  return new STLExporter().parse(new THREE.Mesh(g), { binary: true }).buffer;
}
$('#aiGo').onclick = async () => {
  if (aiBusy) return;
  const msg = $('#aiMsg'), prompt = $('#aiText').value.trim();
  if (!$('#aiKey').value.trim()) return msg.textContent = 'Add your Meshy API key first, or use the free option below.';
  if (!prompt && !aiImage) return msg.textContent = 'Describe the model or add a photo.';
  aiBusy = true; $('#aiGo').disabled = true; msg.textContent = 'Starting…';
  const kind = aiImage ? 'image' : 'text';
  try {
    const { result } = await (await ai('/' + kind, aiImage ? { image: aiImage } : { prompt })).json();
    for (let i = 0; ; i++) {
      if (i > 180) throw new Error('This is taking too long. Check your Meshy dashboard.');
      await new Promise(r => setTimeout(r, i ? 4000 : 500));
      const t = await (await ai(`/${kind}/${encodeURIComponent(result)}`)).json();
      if (t.status === 'SUCCEEDED') break;
      if (['FAILED', 'CANCELED', 'EXPIRED'].includes(t.status)) throw new Error(t.error || 'Generation failed. Try a different description.');
      msg.textContent = `Generating… ${t.progress || 0}%`;
    }
    msg.textContent = 'Loading your model…';
    const raw = await (await ai(`/${kind}/${encodeURIComponent(result)}/stl`)).arrayBuffer();
    toLab(resizeSTL(raw, Math.max(10, +$('#aiSize').value || 80)));
    msg.textContent = 'Done. It opened in STL lab.'; sound('save');
  } catch (e) { msg.textContent = e.message; }
  aiBusy = false; $('#aiGo').disabled = false;
};
