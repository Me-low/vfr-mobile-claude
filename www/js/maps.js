// Cartes importées depuis le téléphone : PDF -> calage -> tuiles à la demande (plugin natif PdfMap)
const PdfMap = plug('PdfMap');
const EMPTY_TILE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), c => c.charCodeAt(0)).buffer;
const b64buf = s => { const bin = atob(s), n = bin.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u.buffer; };

const escM = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const Maps = (() => {
  const KEY = 'vfr.maps.v1'; let st = null;
  try { st = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (!st || !st.items) st = { active: null, items: [] };
  const save = () => localStorage.setItem(KEY, JSON.stringify(st));
  if (!Array.isArray(st.shown)) st.shown = st.vac ? [st.vac] : [];   // cartes VAC affichées (une page par aérodrome)
  const groupOf = it => it.vacGroup || (String(it.id).match(/^(vac-[A-Z0-9]{4})-p\d+/) || [])[1] || it.id;
  const clean = () => { st.shown = st.shown.filter(id => st.items.some(i => i.id === id)); if (!st.items.some(i => i.id === st.vac)) st.vac = st.shown[st.shown.length - 1] || null; };
  return { st, save, groupOf, clean,
    active: () => st.items.find(i => i.id === st.active) || null,
    isShown: it => st.shown.includes(it.id),
    show: it => { const g = groupOf(it); st.shown = st.shown.filter(id => { const o = st.items.find(i => i.id === id); return o && groupOf(o) !== g; }); st.shown.push(it.id); st.vac = it.id; },
    hide: it => { st.shown = st.shown.filter(id => id !== it.id); if (st.vac === it.id) st.vac = st.shown[st.shown.length - 1] || null; },
    vacItems: () => st.shown.map(id => st.items.find(i => i.id === id && i.model)).filter(Boolean),
    vacItem: () => st.items.find(i => i.id === st.vac && i.model && st.shown.includes(i.id)) || null,
    metaFor: it => modelMeta(it.model) };
})();

// ---- lecture de coordonnées : décimal, DMS compact (454923N 0010438W), DMS avec symboles, ou code OACI ----
function parsePos(s) {
  s = (s || '').trim();
  if (/^[A-Za-z]{4}$/.test(s)) { const a = AirDB.get(s); return a ? { lat: a.lat, lon: a.lon, src: a.icao } : null; }
  let m = s.match(/^(-?\d+(?:\.\d+)?)[\s,;]+(-?\d+(?:\.\d+)?)$/), lat, lon;
  if (m) { lat = +m[1]; lon = +m[2]; }
  else {
    m = s.match(/(\d{2})(\d{2})(\d{2}(?:\.\d+)?)\s*([NS])[\s,]*(\d{3})(\d{2})(\d{2}(?:\.\d+)?)\s*([EW])/i)
      || s.match(/(\d+)\s*[°d]\s*(\d+)\s*['’′m]\s*(\d+(?:\.\d+)?)\s*["”″s]?\s*([NS])[\s,]*(\d+)\s*[°d]\s*(\d+)\s*['’′m]\s*(\d+(?:\.\d+)?)\s*["”″s]?\s*([EW])/i);
    if (!m) return null;
    lat = (+m[1] + m[2] / 60 + m[3] / 3600) * (/s/i.test(m[4]) ? -1 : 1);
    lon = (+m[5] + m[6] / 60 + m[7] / 3600) * (/w/i.test(m[8]) ? -1 : 1);
  }
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

if (PdfMap && typeof maplibregl !== 'undefined') {
  // File d'attente : 3 tuiles en parallèle au plus, la dernière demandée d'abord (ce que l'écran montre maintenant),
  // et une tuile déjà sortie de l'écran (requête annulée par MapLibre) n'est jamais calculée.
  const tileQ = { wait: [], busy: 0, max: 3, hold: 0 };
  const tileLoad = async p => {
    const m = p.url.match(/pdfmap:\/\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)/), it = m && Maps.st.items.find(i => i.id === m[1]);
    if (!m || !it || !it.model) return { data: EMPTY_TILE };
    try {
      const r = await Promise.race([PdfMap.tile({ id: it.file || it.id, page: it.page || 0, z: +m[2], x: +m[3], y: +m[4], model: it.model }), new Promise((_, no) => setTimeout(() => no(new Error('délai')), 40000))]);
      return { data: r.data ? b64buf(r.data) : EMPTY_TILE };
    } catch { return { data: EMPTY_TILE }; }
  };
  const tilePump = () => {
    while (!tileQ.hold && tileQ.busy < tileQ.max && tileQ.wait.length) {
      const j = tileQ.wait.pop();
      if (j.abort && j.abort.signal && j.abort.signal.aborted) { j.res({ data: EMPTY_TILE }); continue; }
      tileQ.busy++; tileLoad(j.p).then(j.res).finally(() => { tileQ.busy--; tilePump(); });
    }
  };
  window.vacHold = d => { tileQ.hold = Math.max(0, tileQ.hold + d); tilePump(); };   // pendant le rendu d'une VAC, plus de nouvelles tuiles OACI (sinon elles monopolisent le moteur PDF)
  maplibregl.addProtocol('pdfmap', (p, abort) => new Promise(res => { tileQ.wait.push({ p, abort, res }); tilePump(); }));
}

// ---- liste des cartes : une fiche par aérodrome (avec ses pages) pour les VAC, une par carte OACI ----
function renderMaps() {
  const box = $('maps-list');
  if (!PdfMap) { box.innerHTML = '<p class="empty">Le module natif d’import n’est pas chargé. Ouvre Réglages > Diagnostic pour voir ce qui manque.</p>'; return; }
  const groups = new Map();
  for (const v of Maps.st.items.filter(i => i.kind === 'vac')) { const g = Maps.groupOf(v); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(v); }
  let html = '';
  for (const [g, list] of groups) {
    list.sort((x, y) => (x.page || 0) - (y.page || 0));
    const ok = list.filter(i => i.model), on = list.find(i => Maps.isShown(i)), cur = on || ok[0] || list[0], manuel = list.find(i => !i.auto);
    const title = list.every(i => i.auto) ? 'VAC ' + String(g).replace(/^vac-/, '') : cur.name;
    const etat = cur.model ? (cur.model.auto ? 'Géoréférencée automatiquement · ±' + cur.model.rms + ' m' : 'Calée à la main · erreur moyenne ' + cur.model.rms + ' m') : 'À caler';
    html += `<div class="card mapitem ${on ? 'act' : ''}"><div class="title">${escM(title)}${on ? '<span class="chipact">Affichée</span>' : ''}</div>
    <div class="sup">${etat}</div>
    ${ok.length > 1 ? `<div class="pages">${ok.map(i => `<button class="pg ${on === i ? 'on' : ''}" data-a="page" data-id="${i.id}">${escM(i.pageLabel || 'p.' + ((i.page || 0) + 1))}</button>`).join('')}</div>` : ''}
    <div class="actions">${ok.length ? `<button class="btn tonal" data-a="use" data-id="${cur.id}">${on ? 'Masquer' : 'Afficher'}</button>` : ''}
    ${manuel ? `<button class="btn text" data-a="cal" data-id="${manuel.id}">Caler</button>` : ''}<button class="btn text" data-a="del" data-id="${cur.id}">Supprimer</button></div></div>`;
  }
  for (const it of Maps.st.items.filter(i => i.kind !== 'vac')) { const on = it.id === Maps.st.active;
    html += `<div class="card mapitem ${on ? 'act' : ''}"><div class="title">${escM(it.name)}<span class="chipact">OACI</span>${on ? '<span class="chipact">Active</span>' : ''}</div>
    <div class="sup">${it.model ? 'Calée · erreur moyenne ' + it.model.rms + ' m' : 'À caler'}</div>
    <div class="actions">${it.model && !on ? `<button class="btn tonal" data-a="use" data-id="${it.id}">Utiliser</button>` : ''}
    <button class="btn text" data-a="cal" data-id="${it.id}">Caler</button><button class="btn text" data-a="del" data-id="${it.id}">Supprimer</button></div></div>`; }
  box.innerHTML = html || '<p class="empty">Aucune carte importée. Touche « Carte OACI » pour ajouter ta carte, ou ouvre une VAC depuis un terrain sur la carte.</p>';
}
async function activate(it, forceOn) {
  if (it.kind === 'vac') { if (forceOn || !Maps.isShown(it)) Maps.show(it); else Maps.hide(it); Maps.save(); renderMaps(); if (window.loadVac) loadVac(); return; }
  Maps.st.active = it.id; Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap();
}
// réglages VAC : affichage automatique (selon le zoom et la vue) et opacité, communs à toutes les VAC
const vacOpIn = $('vac-op'), vacAutoIn = $('sw-vacauto');
const showOp = () => { $('vac-op-val').textContent = Math.round((Maps.st.vacOpacity ?? 0.85) * 100) + ' %'; };
vacOpIn.value = Math.round((Maps.st.vacOpacity ?? 0.85) * 100); vacAutoIn.checked = Maps.st.vacAuto !== false; showOp();
vacOpIn.oninput = () => { Maps.st.vacOpacity = vacOpIn.value / 100; showOp(); if (window.applyVacLook) applyVacLook(); };
vacOpIn.onchange = () => Maps.save();
vacAutoIn.onchange = () => { Maps.st.vacAuto = vacAutoIn.checked; Maps.save(); if (window.loadVac) loadVac(); };
$('maps-list').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  const it = Maps.st.items.find(i => i.id === b.dataset.id); if (!it) return;
  try {
    if (b.dataset.a === 'use') await activate(it);
    else if (b.dataset.a === 'page') await activate(it, true);
    else if (b.dataset.a === 'cal') calibrate(it);
    else if (b.dataset.a === 'del') {
      const g = it.kind === 'vac' ? Maps.groupOf(it) : null, victimes = g ? Maps.st.items.filter(i => i.kind === 'vac' && Maps.groupOf(i) === g) : [it];
      if (!confirm(victimes.length > 1 ? 'Supprimer cette VAC et ses ' + victimes.length + ' pages ?' : 'Supprimer « ' + it.name + ' » ?')) return;
      Maps.st.items = Maps.st.items.filter(i => !victimes.includes(i));
      for (const fid of new Set(victimes.map(v => v.file || v.id))) if (!Maps.st.items.some(i => (i.file || i.id) === fid)) await PdfMap.remove({ id: fid });
      if (victimes.some(v => Maps.st.active === v.id)) Maps.st.active = null; Maps.clean(); Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap(); if (window.loadVac) loadVac();
    }
  } catch (err) { if (!/annul/i.test(err.message || '')) alert(err.message || err); }
};
async function importPdf(kind) {
  if (!PdfMap) return alert('Le module natif d’import n’est pas chargé. Ouvre Réglages > Diagnostic pour voir ce qui manque.');
  try {
    const r = await PdfMap.pick({ type: 'pdf' });
    const it = { id: r.id, name: r.name.replace(/\.pdf$/i, ''), W: r.W, H: r.H, pts: [], model: null, kind };
    Maps.st.items.push(it); Maps.save(); renderMaps(); calibrate(it);
  } catch (err) { if (!/annul/i.test(err.message || '')) alert(err.message || err); }
}
$('btn-import').onclick = () => importPdf('oaci');
$('btn-import-vac').onclick = () => importPdf('vac');

// ---- calage : on pose le réticule sur un point connu, on tape ses coordonnées (ou son code OACI) ----
const CK = 1e-6, CM0 = 0.5;   // la page est posée dans le plan Mercator : 1 point PDF = 1e-6
let cmap = null, cit = null, cpts = [], cmarks = [];
const pdfLL = (x, y) => new maplibregl.MercatorCoordinate(CM0 + x * CK, CM0 + y * CK, 0).toLngLat();
async function calibrate(it, hint) {
  cit = it; if (hint) $('c-pos').value = hint; cpts = (it.pts || []).slice(); $('calib').hidden = false; $('c-info').textContent = 'Chargement de la carte…';
  const r = await PdfMap.preview({ id: it.file || it.id, page: it.page || 0, maxPx: 4500 });
  if (r.W) { it.W = r.W; it.H = r.H; }
  const tl = pdfLL(0, 0), tr = pdfLL(it.W, 0), br = pdfLL(it.W, it.H), bl = pdfLL(0, it.H);
  if (cmap) cmap.remove();
  cmap = new maplibregl.Map({ container: 'cmap', attributionControl: false, maxZoom: 22, dragRotate: false, fadeDuration: 0,
    style: { version: 8, sources: { pg: { type: 'image', url: 'data:image/jpeg;base64,' + r.data, coordinates: [[tl.lng, tl.lat], [tr.lng, tr.lat], [br.lng, br.lat], [bl.lng, bl.lat]] } },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#222' } }, { id: 'pg', type: 'raster', source: 'pg', paint: { 'raster-fade-duration': 0 } }] },
    bounds: [[tl.lng, br.lat], [br.lng, tl.lat]], fitBoundsOptions: { padding: 5 } });
  cmap.touchZoomRotate.disableRotation();
  cmap.on('load', drawCalib);
}
function drawCalib() {
  cmarks.forEach(m => m.remove()); cmarks = cpts.map((p, i) => { const d = document.createElement('div'); d.className = 'cpt'; d.textContent = i + 1;
    return new maplibregl.Marker({ element: d }).setLngLat(pdfLL(p.x, p.y)).addTo(cmap); });
  let info = cpts.length + ' point(s). ';
  if (cpts.length >= 2) { try { const m = buildModel(cpts, cit.W, cit.H); info += `Erreur moyenne ${m.rms} m, max ${m.max} m.`; } catch (e) { info += e.message; } }
  else info += 'Il en faut au moins 2, bien écartés (3 ou 4 c’est mieux).';
  $('c-info').textContent = info;
  $('c-list').innerHTML = cpts.map((p, i) => `<span class="chip">${i + 1}: ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)} <a data-i="${i}">✕</a></span>`).join(' ');
}
$('c-add').onclick = () => {
  const pos = parsePos($('c-pos').value); if (!pos) { $('c-info').textContent = 'Coordonnées non reconnues (ex. 45.82 -1.07, 454923N 0010438W ou LFBI).'; return; }
  const mc = maplibregl.MercatorCoordinate.fromLngLat(cmap.getCenter());
  cpts.push({ x: (mc.x - CM0) / CK, y: (mc.y - CM0) / CK, lat: pos.lat, lon: pos.lon }); $('c-pos').value = ''; drawCalib();
};
$('c-list').onclick = e => { const a = e.target.closest('a'); if (a) { cpts.splice(+a.dataset.i, 1); drawCalib(); } };
$('c-cancel').onclick = () => { $('calib').hidden = true; if (cmap) { cmap.remove(); cmap = null; } };
$('c-ok').onclick = async () => {
  try { cit.pts = cpts; cit.model = buildModel(cpts, cit.W, cit.H); modelMeta(cit.model); }
  catch (e) { $('c-info').textContent = e.message; return; }
  await PdfMap.clear({ id: cit.file || cit.id }); Maps.save(); $('c-cancel').onclick(); await activate(cit, true);
  document.querySelector('.tab[data-t="map"]').click();
};
renderMaps();
