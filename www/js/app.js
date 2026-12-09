const Geolocation = plug('Geolocation');
const gsMin = () => +localStorage.getItem('vfr.gsmin') || 20;   // kt : en dessous la boussole commande, au-dessus la route GPS
let map, me, route = [], follow = true, trackUp = false, lastRefresh = 0;
const S = { gs: null, trk: null, hdgMag: null, hdgTrue: null, hdgTarget: null, lat: null, lon: null, altGps: null, hpa: null };
const mv = () => +$('in-mv').value || 0;
const norm = a => ((a % 360) + 360) % 360, dAng = (a, b) => ((a - b + 540) % 360) - 180, pad3 = a => String(Math.round(norm(a))).padStart(3, '0');
const baroAlt = (h, ref) => 145366.45 * (1 - Math.pow(h / ref, 0.190284));

// Télémétrie (texte) ; la carte est animée séparément dans frame()
function curAltFt() {   // altitude utilisée pour les alertes d'espaces aériens (QNH si baromètre, sinon GPS)
  if (S.hpa) return baroAlt(S.hpa, +$('in-qnh').value || 1013.25);
  return S.altGps != null ? S.altGps * 3.28084 : null;
}
function refresh() {
  const gps = S.gs != null && S.gs >= gsMin() && S.trk != null;
  S.hdgTarget = gps ? S.trk : (S.hdgMag != null ? norm(S.hdgMag + mv()) : null);
  const trkMag = S.trk != null && S.gs >= 5 ? norm(S.trk - mv()) : null;
  $('t-gs').textContent = S.gs != null ? Math.round(S.gs) : '--';
  $('t-hdg').textContent = S.hdgMag != null ? pad3(S.hdgMag) : '---';
  $('t-trk').textContent = trkMag != null ? pad3(trkMag) : '---';
  const dr = trkMag != null && S.hdgMag != null ? Math.round(dAng(trkMag, S.hdgMag)) : null;
  $('t-drift').textContent = dr != null ? (dr > 0 ? '+' : '') + dr + '°' : '--';
  let alt = null, pa = null, lab = 'ALT GPS';
  if (S.hpa) { alt = baroAlt(S.hpa, +$('in-qnh').value || 1013.25); pa = baroAlt(S.hpa, 1013.25); lab = 'ALT QNH'; }
  else if (S.altGps != null) alt = S.altGps * 3.28084;
  $('t-alt-l').textContent = lab;
  $('t-alt').textContent = alt != null ? Math.round(alt) : '--';
  $('t-fl').textContent = pa != null ? 'FL' + String(Math.max(0, Math.round(pa / 100))).padStart(3, '0') : '---';
}
const throttled = () => { const t = Date.now(); if (t - lastRefresh > 100) { lastRefresh = t; refresh(); } };

// ---------- Carte GPU (MapLibre GL, tuiles Web Mercator 1024 px HD) ----------
const EMPTY = { type: 'FeatureCollection', features: [] };
const line = c => ({ type: 'FeatureCollection', features: c.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: c } }] : [] });
let meta, trailC = [], fix = null, shownPos = null, lastFixLine = 0;
const geo = (id, data) => map.getSource(id).setData(data);

const BASE = location.origin + location.pathname.replace(/[^/]*$/, '');   // URL absolue (les workers n'acceptent pas les relatives)
let pendingFit = false;
let hpV = 0, hpT = -1e9;
const hudPad = () => {
  const n = performance.now();
  if (n - hpT > 400) {
    hpT = n;
    const t = $('tele'), sw = $('vac-switcher');
    const swH = (sw && !sw.hidden) ? sw.offsetHeight + 12 : 0;
    hpV = (window.innerHeight > window.innerWidth && t) ? t.offsetHeight + swH + 24 : 0;
  }
  return hpV;
};   // le bandeau d'instruments et le sélecteur VAC ne doivent pas masquer l'avion
function fitChart() {
  pendingFit = false; if (!meta) return;
  const [w, s, e, n] = meta.bounds, px = (e - w) * .08, py = (n - s) * .08;
  map.setMaxBounds(null); map.setMinZoom(0); map.setMaxZoom(19);
  map.fitBounds(meta.bounds, { padding: { top: 10, left: 10, right: 10, bottom: hudPad() + 10 }, animate: false });
  map.setMinZoom(Math.max(0, map.getZoom() - 0.8));
  map.setMaxBounds([[w - px, s - py], [e + px, n + py]]);       // impossible de sortir de la carte
}
function setOaci(tiles, m) {
  meta = m; $('hint').hidden = true;
  if (map.getLayer('oaci')) map.removeLayer('oaci');
  if (map.getSource('oaci')) map.removeSource('oaci');
  const isPdf = tiles.startsWith('pdfmap://');
  const oaciMaxZ = isPdf ? Math.max(m.maxzoom || 12, 16) : m.maxzoom;
  const oaciTileSz = isPdf ? 512 : m.tileSize;
  map.addSource('oaci', { type: 'raster', tileSize: oaciTileSz, minzoom: m.minzoom, maxzoom: oaciMaxZ, bounds: m.bounds, tiles: [tiles] });
  map.addLayer({ id: 'oaci', type: 'raster', source: 'oaci', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, vacLayerIds()[0] || (map.getLayer('asp-fill') ? 'asp-fill' : 'airports'));
  if ($('maprot').style.display === 'none') pendingFit = true; else fitChart();
  drawAirports(); applyMapTheme();
}
let vacShown = true;
function renderVacSwitcher() {   // l'ancienne pilule du haut est remplacée par une commande sur chaque VAC (voir renderVacCtl)
  const wrap = $('vac-switcher'); if (wrap && !wrap.hidden) { wrap.hidden = true; hpT = -1e9; }
}

// Swipe gauche/droite sur la pilule Material 3 pour basculer entre les cartes de la VAC
(() => {
  const wrap = $('vac-switcher'); if (!wrap) return;
  let x0 = 0, y0 = 0;
  wrap.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  wrap.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    const btns = [...$('vac-pills').querySelectorAll('button')], cur = btns.findIndex(b => b.classList.contains('on'));
    const next = btns[cur + (dx < 0 ? 1 : -1)];
    if (next) next.click();
  }, { passive: true });
})();

// ---- VAC : plusieurs cartes d'aérodrome affichées en même temps, chacune sur sa propre couche « vac:<id> » ----
// Affichage automatique : chaque VAC apparaît quand elle occupe assez de place à l'écran. Le seuil est calculé d'après sa taille
// réelle (une grande carte apparaît de plus loin qu'une petite).
const vacPending = new Set(), vacZonCache = {};
const vacLayerIds = () => (map && map.getStyle ? map.getStyle().layers.map(l => l.id).filter(id => id.startsWith('vac:')) : []);
function vacZon(it) {   // zoom où la racine carrée de sa surface vaut 60 % du petit côté de l'écran
  if (vacZonCache[it.id] != null) return vacZonCache[it.id];
  let z = 10;
  try {
    const b = modelMeta(it.model).bounds, la = (b[1] + b[3]) / 2, wm = AirParse.dist(la, b[0], la, b[2]), hm = AirParse.dist(b[1], b[0], b[3], b[0]);
    const ref = Math.min(window.innerWidth || 400, window.innerHeight || 800) || 400;
    z = Math.log2(0.6 * ref * 40075016.686 * Math.cos(la * Math.PI / 180) / (512 * Math.sqrt(Math.max(wm, 50) * Math.max(hm, 50))));
  } catch { }
  return (vacZonCache[it.id] = Math.max(3, Math.min(15, z)));
}
function vacOpacityExpr(it) {
  const op = Maps.st.vacOpacity ?? 0.85; if (Maps.st.vacAuto === false || !it) return op;
  const z0 = vacZon(it); return ['interpolate', ['linear'], ['zoom'], z0, 0, z0 + 1, op];
}
function applyVacLook() {   // opacité (curseur du menu Cartes) et mode auto, sur toutes les VAC déjà à l'écran
  if (!map) return;
  for (const l of vacLayerIds()) map.setPaintProperty(l, 'raster-opacity', vacOpacityExpr(Maps.st.items.find(i => i.id === l.slice(4))));
}
let vacSoonT = 0;
function loadVacSoon() { clearTimeout(vacSoonT); vacSoonT = setTimeout(loadVac, 250); }
async function loadVac() {
  if (!map || !map.getSource || !map.getSource('airports')) return;
  const shown = Maps.vacItems(), auto = Maps.st.vacAuto !== false;
  const prim = Maps.vacItem(); $('btn-vac').style.display = $('btn-vacfit').style.display = prim ? 'grid' : 'none';
  renderVacSwitcher();
  const layers = vacLayerIds();
  if (!vacShown) { for (const l of layers) map.setLayoutProperty(l, 'visibility', 'none'); renderVacCtl(); return; }
  const z = map.getZoom(), bnd = map.getBounds(), want = new Set();
  for (const it of shown) {
    if (auto) {   // on ne charge que ce qui est assez grand à l'écran et dans la vue : peu de mémoire même avec beaucoup de VAC
      if (z < vacZon(it) - 1.2) continue;
      try { const b = modelMeta(it.model).bounds; if (b[2] < bnd.getWest() || b[0] > bnd.getEast() || b[3] < bnd.getSouth() || b[1] > bnd.getNorth()) continue; } catch { continue; }
    }
    want.add(it.id);
  }
  for (const l of layers) { const id = l.slice(4); if (!want.has(id)) { map.removeLayer(l); if (map.getSource(l)) map.removeSource(l); } else map.setLayoutProperty(l, 'visibility', 'visible'); }
  applyVacLook();
  const todo = shown.filter(it => want.has(it.id) && !map.getLayer('vac:' + it.id) && !vacPending.has(it.id));
  renderVacCtl();
  await Promise.all(todo.map(addVacLayer));
  renderVacCtl();
}
// ---- commande locale à chaque VAC : nom (recentre), pages, masquer. Suit la VAC à l'écran (reste dans la partie visible).
const vacCtl = new Map();
const vacLabel = it => { const g = Maps.groupOf(it); return /^vac-/.test(g) ? g.slice(4) : String(it.name || 'VAC').slice(0, 14); };
function renderVacCtl() {
  const box = $('vacctl'); if (!box || !map) return;
  const shown = vacShown ? Maps.vacItems().filter(it => map.getLayer('vac:' + it.id) || vacPending.has(it.id)) : [], keep = new Set(shown.map(i => Maps.groupOf(i)));
  for (const [g, el] of vacCtl) if (!keep.has(g)) { el.remove(); vacCtl.delete(g); }
  for (const it of shown) {
    const g = Maps.groupOf(it), pages = Maps.st.items.filter(i => i.kind === 'vac' && i.model && Maps.groupOf(i) === g).sort((a, b) => (a.page || 0) - (b.page || 0));
    let el = vacCtl.get(g); if (!el) { el = document.createElement('div'); el.className = 'vc'; box.appendChild(el); vacCtl.set(g, el); }
    const sig = it.id + '|' + pages.map(p => p.id).join() + '|' + vacPending.has(it.id);
    if (el.dataset.sig === sig) continue; el.dataset.sig = sig; el.dataset.g = g;
    el.innerHTML = `<button class="nm" data-a="fit" data-id="${it.id}">${escM(vacLabel(it))}${vacPending.has(it.id) ? ' …' : ''}</button>` +
      (pages.length > 1 ? pages.map(p => `<button class="${p.id === it.id ? 'on' : ''}" data-a="page" data-id="${p.id}">${escM(p.pageLabel || 'p.' + ((p.page || 0) + 1))}</button>`).join('') : '') +
      `<button class="x" data-a="hide" data-id="${it.id}" aria-label="Masquer cette VAC">✕</button>`;
  }
  placeVacCtl();
}
function placeVacCtl() {
  const box = $('vacctl'); if (!box || !map || !vacCtl.size) return;
  const W = box.clientWidth, H = box.clientHeight, top = 64, bot = (typeof hudPad === 'function' ? hudPad() : 120) + 8, placed = [], z = map.getZoom();
  for (const [g, el] of vacCtl) {
    const it = Maps.vacItems().find(i => Maps.groupOf(i) === g); let b; try { b = modelMeta(it.model).bounds; } catch { el.style.display = 'none'; continue; }
    if (Maps.st.vacAuto !== false && z < vacZon(it) + 0.3) { el.style.display = 'none'; continue; }   // VAC encore (presque) invisible : pas de commande
    const nw = map.project([b[0], b[3]]), se = map.project([b[2], b[1]]);
    const x0 = Math.max(Math.min(nw.x, se.x), 8), y0 = Math.max(Math.min(nw.y, se.y), top), x1 = Math.min(Math.max(nw.x, se.x), W - 8), y1 = Math.min(Math.max(nw.y, se.y), H - bot);
    if (x1 - x0 < 60 || y1 - y0 < 44) { el.style.display = 'none'; continue; }
    el.style.display = 'flex';
    const w = el.offsetWidth || 130, h = el.offsetHeight || 36; let x = Math.min(x0 + 6, W - w - 8), y = y0 + 6;
    for (let k = 0; k < 8 && placed.some(r => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y); k++) y += h + 6;
    placed.push({ x, y, w, h }); el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
}
let vacPlaceRaf = 0;
$('vacctl').onclick = async e => {
  const bt = e.target.closest('button'); if (!bt) return; const it = Maps.st.items.find(i => i.id === bt.dataset.id); if (!it) return;
  if (bt.dataset.a === 'fit') { Maps.st.vac = it.id; fitVac(); }
  else if (bt.dataset.a === 'hide') { Maps.hide(it); Maps.save(); renderMaps(); loadVac(); }
  else if (bt.dataset.a === 'page' && !Maps.isShown(it)) { if (navigator.vibrate) navigator.vibrate(10); await activate(it, true); }
};
async function addVacLayer(it) {
  const lid = 'vac:' + it.id; vacPending.add(it.id); renderVacCtl(); if (window.vacHold) window.vacHold(1);
  try {
    let m; try { m = modelMeta(it.model); } catch { return; }
    const still = () => vacShown && Maps.vacItems().some(i => i.id === it.id) && !map.getLayer(lid);
    const paint = { 'raster-opacity': vacOpacityExpr(it), 'raster-fade-duration': 0, 'raster-resampling': 'linear' };
    if (PdfMap && PdfMap.vacImage) {
      try {
        const img = await PdfMap.vacImage({ id: it.file || it.id, page: it.page || 0, model: it.model, maxPx: 3200 });
        if (!still()) return;
        const [w, s, e, n] = img.bounds;
        map.addSource(lid, { type: 'image', url: 'data:image/webp;base64,' + img.data, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
        map.addLayer({ id: lid, type: 'raster', source: lid, paint }, map.getLayer('asp-fill') ? 'asp-fill' : 'airports');
        return;
      } catch { }
    }
    if (!still()) return;
    const vacZ = Math.max(m.maxzoom || 15, 16);
    map.addSource(lid, { type: 'raster', tileSize: 512, minzoom: Math.max(5, vacZ - 6), maxzoom: vacZ, bounds: m.bounds, tiles: [`pdfmap://${it.id}/{z}/{x}/{y}`] });
    map.addLayer({ id: lid, type: 'raster', source: lid, paint }, map.getLayer('asp-fill') ? 'asp-fill' : 'airports');
  } finally { vacPending.delete(it.id); if (window.vacHold) window.vacHold(-1); }
}
function fitVac() {   // cadre la carte d'aérodrome affichée (et arrête le suivi GPS)
  const it = Maps.vacItem(); if (!it || !it.model || !map) return;
  let b; try { b = modelMeta(it.model).bounds; } catch { return; }
  if (!vacShown) $('btn-vac').onclick();
  follow = false; $('btn-follow').classList.remove('on');
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 70, left: 30, right: 30, bottom: hudPad() + 30 }, maxZoom: 16 });
}
$('btn-vacfit').onclick = fitVac;
$('btn-vac').onclick = () => {   // masque / réaffiche toutes les VAC d'un coup
  vacShown = !vacShown;
  $('btn-vac').classList.toggle('on', vacShown);
  loadVac();
};
async function loadActiveMap() {
  const it = Maps.active();
  if (it && it.model && PdfMap) return setOaci(`pdfmap://${it.id}/{z}/{x}/{y}`, Maps.metaFor(it));
  try { const m = await (await fetch('map/meta.json')).json(); if (m && m.bounds) return setOaci(BASE + 'map/{z}/{x}/{y}.webp', m); } catch { }
  meta = null; if (map.getLayer('oaci')) { map.removeLayer('oaci'); map.removeSource('oaci'); }
  $('hint').hidden = false;
}
function initMap() {
  map = new maplibregl.Map({ container: 'map', attributionControl: false, renderWorldCopies: false, fadeDuration: 0, maxTileCacheSize: 300,
    pitchWithRotate: false, dragRotate: false, center: [1.5, 46.5], zoom: 5,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0f172a' } }] } });
  map.touchZoomRotate.disableRotation();
  map.on('load', () => {
    for (const id of ['airports', 'bzones', 'bpts', 'navline', 'acc', 'trail', 'ahead', 'aheadpts', 'route', 'routepts']) map.addSource(id, { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'airports', type: 'circle', source: 'airports', paint: { 'circle-radius': 12, 'circle-color': ['match', ['get', 'cat'], 'VFR', '#2e7d32', 'MVFR', '#1565c0', 'IFR', '#c62828', 'LIFR', '#ad1457', '#facc15'], 'circle-opacity': ['match', ['get', 'cat'], '', .1, .3], 'circle-stroke-color': ['match', ['get', 'cat'], 'VFR', '#2e7d32', 'MVFR', '#1565c0', 'IFR', '#c62828', 'LIFR', '#ad1457', '#facc15'], 'circle-stroke-width': 2, 'circle-stroke-opacity': .85 } });
    try { Air.attach(map); Wx.attach(map); } catch (e) { console.error('couches espaces aériens / SIGMET', e); }
    const zc = ['match', ['get', 'status'], 'ACTIVE', '#e53935', 'PLANIFIEE', '#fb8c00', '#fdd835'];
    map.addLayer({ id: 'bzones-fill', type: 'fill', source: 'bzones', paint: { 'fill-color': zc, 'fill-opacity': 0.26 } }, 'airports');
    map.addLayer({ id: 'bzones-line', type: 'line', source: 'bzones', paint: { 'line-color': zc, 'line-width': 2.5 } }, 'airports');
    map.addLayer({ id: 'bpts', type: 'circle', source: 'bpts', paint: { 'circle-radius': 7, 'circle-color': ['match', ['get', 'cat'], 'CRITIQUE', '#e53935', '#fb8c00'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    for (const l of ['bzones-fill', 'bpts']) map.on('click', l, e => { const f = e.features[0].properties;
      new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML(`<b>${f.name}</b><br>${f.sub || ''}`).addTo(map); });
    map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#3b82f6', 'fill-opacity': .18 } });
    map.addLayer({ id: 'trail', type: 'line', source: 'trail', paint: { 'line-color': '#22d3ee', 'line-width': 2 } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#e11d48', 'line-width': 3.5 } });
    map.addLayer({ id: 'routepts', type: 'circle', source: 'routepts', paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#e11d48', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'navline', type: 'line', source: 'navline', paint: { 'line-color': '#d500f9', 'line-width': 3.5, 'line-dasharray': [3, 2] } });
    map.addLayer({ id: 'ahead-case', type: 'line', source: 'ahead', paint: { 'line-color': '#000', 'line-width': 7, 'line-opacity': .55 } });
    map.addLayer({ id: 'ahead', type: 'line', source: 'ahead', paint: { 'line-color': '#22d3ee', 'line-width': 3.5 } });
    map.addLayer({ id: 'aheadpts', type: 'circle', source: 'aheadpts', paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#0891b2', 'circle-stroke-width': 2 } });
    map.on('click', 'airports', e => { Aero.open(e.features[0].properties.icao); });   // fiche terrain : météo + VAC
    map.on('move', () => { if (!vacPlaceRaf) vacPlaceRaf = requestAnimationFrame(() => { vacPlaceRaf = 0; placeVacCtl(); }); });
  map.on('moveend', e => { loadVacSoon(); if (e.originalEvent || !follow) Aero.prefetchSoon(); }); Aero.prefetchSoon();   // pas à chaque recentrage automatique
    const el = document.createElement('div');
    el.innerHTML = '<svg viewBox="-14 -14 28 28" width="48" height="48"><circle r="13" fill="#2563eb" fill-opacity=".25"/><path d="M0-12 L9 10 L0 6 L-9 10Z" fill="#2563eb" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>';
    me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    loadActiveMap(); loadVac(); if (typeof Briefing !== 'undefined') Briefing.drawMap(); startSensors(); requestAnimationFrame(frame);
  });
  map.on('dragstart', () => { follow = false; $('btn-follow').classList.remove('on'); });
}
function drawAirports() {
  if (!map || !meta || !map.getSource('airports') || !AirDB.ready()) return;
  const [w, s, e, n] = meta.bounds;
  geo('airports', { type: 'FeatureCollection', features: AirDB.list().filter(a => a[3] >= w && a[3] <= e && a[2] >= s && a[2] <= n).map(a =>
    ({ type: 'Feature', properties: { icao: a[0], name: a[1], elev: a[4], cat: Aero.catOf(a[0]) || '' }, geometry: { type: 'Point', coordinates: [a[3], a[2]] } })) });
}

// Boucle d'affichage 60 Hz : position extrapolée entre deux fixes GPS + cap lissé (comme les apps de navigation)
let lastT = 0, lastVec = 0, lastCam = null, lastPre = 0;
function vector(pos, dir, gs) {   // route projetée : 10 min de vol (2 NM mini), repères toutes les 2 min
  if (dir == null) { geo('ahead', EMPTY); geo('aheadpts', EMPTY); return; }
  const end = destPoint(pos[0], pos[1], dir, gs >= 5 ? Math.max(2, gs / 6) : 2), ticks = [];
  if (gs >= 5) for (let k = 2; k <= 10; k += 2) { const q = destPoint(pos[0], pos[1], dir, gs * k / 60); ticks.push(pt(q[1], q[0])); }
  geo('ahead', line([[pos[1], pos[0]], [end[1], end[0]]])); geo('aheadpts', fc(ticks));
}
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  if (S.hdgTarget != null) S.hdgTrue = S.hdgTrue == null ? S.hdgTarget : norm(S.hdgTrue + dAng(S.hdgTarget, S.hdgTrue) * Math.min(1, dt * 8));
  if (!fix) return;
  const moving = fix.gs >= 5 && fix.trk != null;
  let pos = [fix.lat, fix.lon];
  if (moving) pos = destPoint(fix.lat, fix.lon, fix.trk, fix.gs / 3600 * Math.max(0, Math.min(2.5, (t - fix.t) / 1000)));
  shownPos = pos; const ll = [pos[1], pos[0]];
  me.setLngLat(ll).setRotation(S.hdgTrue != null ? S.hdgTrue : (moving ? fix.trk : 0)); if (!me._map) me.addTo(map);
  if (t - lastVec > 100) { lastVec = t; vector(pos, moving ? fix.trk : S.hdgTrue, moving ? fix.gs : 0); }
  // Suivi de la carte : jamais pendant un geste (glisser, pincer) ni une animation (boutons de zoom), sinon la carte reste figée ;
  // et seulement si la vue doit réellement changer (économise la batterie).
  if (follow && !map.isMoving()) {
    const bearing = trackUp && S.hdgTrue != null ? S.hdgTrue : 0, top = trackUp ? $('map').clientHeight * 0.3 : 0, bottom = hudPad(), cam = [ll[0], ll[1], bearing, top, bottom];
    if (!lastCam || Math.abs(cam[0] - lastCam[0]) > 1e-7 || Math.abs(cam[1] - lastCam[1]) > 1e-7 || Math.abs(cam[2] - lastCam[2]) > 0.05 || cam[3] !== lastCam[3] || cam[4] !== lastCam[4]) {
      map.jumpTo({ center: ll, bearing, padding: { top, bottom, left: 0, right: 0 } }); lastCam = cam; }
  } else lastCam = null;
  if (follow && t - lastPre > 30000) { lastPre = t; Aero.prefetchSoon(); }   // météo des terrains rafraîchie en vol
}

// ---------- Capteurs ----------
const gpsFix = t => /Missing the following permissions/i.test(t) ? 'Permissions de localisation absentes de l’APK : mets à jour tout le dépôt (dossier plugins/ et .github/), puis réinstalle l’appli' : t;
const gpsSt = (t, s) => { t = gpsFix(t); $('gpsst').textContent = t; $('gpsst').dataset.s = s || (/refus|impossible|Error|erreur|absentes/i.test(t) ? 'err' : 'warn'); };
function onGps(p) {
  if (!p) return; const c = p.coords;
  S.lat = c.latitude; S.lon = c.longitude; S.gs = c.speed != null && c.speed >= 0 ? c.speed * 1.94384 : null;
  S.trk = c.heading != null && !isNaN(c.heading) ? c.heading : null; S.altGps = c.altitude;
  fix = { lat: S.lat, lon: S.lon, gs: S.gs || 0, trk: S.trk, t: performance.now() };
  const out = meta && (S.lon < meta.bounds[0] || S.lon > meta.bounds[2] || S.lat < meta.bounds[1] || S.lat > meta.bounds[3]);
  gpsSt(out ? 'Position hors de la carte' : 'GPS ±' + Math.round(c.accuracy || 0) + ' m', out ? 'warn' : 'ok');
  if (map && map.getSource('trail')) {
    trailC.push([S.lon, S.lat]); if (trailC.length > 3000) trailC.shift(); geo('trail', line(trailC));
    geo('acc', circlePoly(S.lat, S.lon, c.accuracy || 0));
  }
  refresh(); if (!route.length) autoDecl(S.lat, S.lon);
  Nav.update(S.lat, S.lon, S.gs || 0, S.trk);
  Air.check(S.lat, S.lon, S.trk, S.gs || 0, curAltFt());
}
async function startGps() {
  gpsSt('GPS : demande d’autorisation…');
  try {
    if (Geolocation) {
      let p = await Geolocation.checkPermissions();
      if (p.location !== 'granted') p = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (p.location !== 'granted') { gpsSt('GPS refusé : Réglages Android > Applications > VFR Prévol > Autorisations > Position', 'err'); return; }
      gpsSt('GPS : recherche du signal…');
      await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }, (pos, err) => { if (err) gpsSt('GPS : ' + (err.message || err)); else onGps(pos); });
    } else if (navigator.geolocation) navigator.geolocation.watchPosition(onGps, e => gpsSt('GPS refusé : module de localisation natif absent (voir Réglages > Diagnostic)', 'err'), { enableHighAccuracy: true });
  } catch (e) { gpsSt('GPS : ' + (e.message || e)); }
}
function startSensors() {
  startGps();
  Sensors.startCompass(h => { S.hdgMag = h; throttled(); });
  Sensors.startBaro(h => { S.hpa = S.hpa == null ? h : S.hpa * 0.9 + h * 0.1; throttled(); });
}
$('btn-follow').onclick = () => { follow = true; $('btn-follow').classList.add('on'); if (shownPos && map) map.easeTo({ center: [shownPos[1], shownPos[0]], duration: 300 }); };
$('btn-mode').onclick = () => { trackUp = !trackUp; $('btn-mode').innerHTML = svgIcon(trackUp ? 'navigation' : 'north'); if (!trackUp && map) map.easeTo({ bearing: 0, padding: { top: 0, bottom: hudPad(), left: 0, right: 0 }, duration: 300 }); };
$('btn-zin').onclick = () => map && map.zoomIn(); $('btn-zout').onclick = () => map && map.zoomOut();
let mvManual = false;
function autoDecl(lat, lon) {   // déclinaison magnétique du lieu et du jour, hors ligne (WMM2025)
  if (mvManual || !isFinite(lat) || !isFinite(lon)) return;
  const now = new Date(), d = WMM.declination(lat, lon, 0, now), old = now.getUTCFullYear() >= WMM.validUntil;
  $('in-mv').value = d.toFixed(1);
  $('mv-hint').textContent = `Auto WMM2025 : ${Math.abs(d).toFixed(1)}° ${d >= 0 ? 'Est' : 'Ouest'}${old ? ' (modèle expiré)' : ''}`; refresh();
}
$('in-qnh').oninput = refresh;
$('in-mv').oninput = () => { mvManual = true; $('mv-hint').textContent = 'Valeur saisie à la main'; refresh(); };
$('btn-mvauto').onclick = () => { mvManual = false; const p = route[0] && route[0].ll || shownPos || (meta && [(meta.bounds[1] + meta.bounds[3]) / 2, (meta.bounds[0] + meta.bounds[2]) / 2]); if (p) autoDecl(p[0], p[1]); };

// ---------- Réseau : METAR/TAF, QNH auto ----------
const AWC = 'https://aviationweather.gov/api/data';
async function awc(kind, q) { try { const t = await (await fetch(`${AWC}/${kind}?${q}&format=json`)).text(); return t ? JSON.parse(t) : []; } catch { return []; } }
$('btn-qnh').onclick = async () => {
  const at = shownPos || (route[0] && route[0].ll);
  if (!at) { $('btn-qnh').textContent = 'GPS ?'; return; }
  const ms = await awc('metar', `bbox=${[at[0] - 1.5, at[1] - 1.5, at[0] + 1.5, at[1] + 1.5].map(v => v.toFixed(2)).join(',')}`);
  let best = null, bd = 1e9;
  for (const m of ms) { let a = +m.altim; if (!a) continue; if (a < 100) a *= 33.8639;
    const d = gcDistNm(at, [m.lat, m.lon]); if (d < bd) { bd = d; best = { icao: m.icaoId, q: Math.round(a) }; } }
  if (best) { $('in-qnh').value = best.q; $('btn-qnh').textContent = best.icao; refresh(); } else $('btn-qnh').textContent = 'hors ligne';
};

// ---------- Prévol ----------
async function planRoute() {
  const ids = $('in-route').value.toUpperCase().split(/[\s,>-]+/).filter(s => /^[A-Z]{4}$/.test(s));
  if (ids.length < 2) { $('out').textContent = 'Entre au moins 2 codes OACI (ex. LFBI LFBH).'; return; }
  $('out').textContent = 'Chargement…';
  const [metars, tafs] = await Promise.all([awc('metar', `ids=${ids.join(',')}`), awc('taf', `ids=${ids.join(',')}`)]);
  const by = (arr, k) => Object.fromEntries(arr.map(i => [i.icaoId, i[k]]));
  const pos = Object.fromEntries(metars.map(m => [m.icaoId, [m.lat, m.lon]])), raw = by(metars, 'rawOb'), taf = by(tafs, 'rawTAF');
  route = ids.map(id => { const a = AirDB.get(id); return { id, ll: a ? [a.lat, a.lon] : pos[id] }; }).filter(r => r.ll);
  const inconnus = ids.filter(id => !route.some(r => r.id === id));
  if (route.length < 2) { $('out').textContent = 'Terrains introuvables : ' + (inconnus.join(', ') || ids.join(', ')) + (AirDB.ready() ? '.' : ' (base d’aérodromes absente : touche « Mettre à jour » plus bas).'); return; }
  const vp = +$('in-vp').value || 100, mwd = +$('in-wd').value || 0, mws = +$('in-ws').value || 0, altFt = +$('in-alt').value || 3500;
  let lw = null, wnote = 'Vent saisi à la main';
  if ($('sw-autowind').checked && route.length > 1) {
    $('out').textContent = 'Vents en altitude…';
    const sv = $('in-start').value, st0 = sv ? new Date(sv + ':00Z') : new Date();
    try { lw = await Winds.legWinds(route, isNaN(st0) ? new Date() : st0, altFt, vp); } catch { lw = null; }
    wnote = lw && lw.some(Boolean) ? `Vents Open-Meteo à ${altFt} ft, à l’heure de passage estimée` : 'Vent saisi à la main (prévision indisponible)';
  }
  let html = '<table><tr><th>Branche</th><th>Rm</th><th>NM</th><th>GS</th><th>min</th><th>Vent</th></tr>', tot = 0, tt = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const W = (lw && lw[i]) || { dir: mwd, spd: mws }, wd = W.dir, ws = W.spd, a = route[i].ll, b = route[i + 1].ll, tc = trueCourse(a, b), d = gcDistNm(a, b);
    const wca = Math.asin(Math.max(-1, Math.min(1, ws * Math.sin(rad(wd - tc)) / vp))), th = tc + wca * 180 / Math.PI;
    const gs = Math.sqrt(vp * vp - Math.pow(ws * Math.sin(rad(wd - tc)), 2)) - ws * Math.cos(rad(wd - tc)), t = gs > 0 ? d / gs * 60 : 0;
    tot += d; tt += t;
    html += `<tr><td>${route[i].id}→${route[i + 1].id}</td><td>${pad3(th - mv())}°</td><td>${d.toFixed(1)}</td><td>${Math.round(gs)}</td><td>${Math.round(t)}</td><td>${pad3(wd)}/${Math.round(ws)}</td></tr>`;
  }
  html += `<tr><th>Total</th><td></td><td>${tot.toFixed(1)}</td><td></td><td>${Math.round(tt)}</td><td></td></tr></table><div class="sup" style="margin-top:6px">${wnote}${inconnus.length ? ' · terrain(s) ignoré(s) car introuvable(s) : ' + inconnus.join(', ') : ''}</div>`;
  const conso = +$('in-conso').value, load = +$('in-fuel').value, resMin = +$('in-res').value;
  try { localStorage.setItem('vfr.fuel', JSON.stringify({ conso, load, resMin })); } catch { }
  if (conso > 0 && load > 0) {   // carburant : trajet + réserve réglementaire saisie
    const trip = conso * tt / 60, res = conso * resMin / 60, left = load - trip - res, okF = left >= 0;
    html += `<div class="fuel ${okF ? 'ok' : 'bad'}"><b>Carburant</b> : trajet ${Math.round(trip)} L + réserve ${Math.round(res)} L = ${Math.round(trip + res)} L pour ${Math.round(load)} L embarqués ` +
      `→ ${okF ? 'marge ' + Math.round(left) + ' L (autonomie totale ' + hm0(load / conso * 60) + ')' : '<b>INSUFFISANT : il manque ' + Math.ceil(-left) + ' L</b>'}</div>`;
  }
  for (const r of route) html += `<h4>${r.id}${AirDB.get(r.id) ? ' ' + AirDB.get(r.id).name : ''}</h4><pre>${raw[r.id] || 'METAR indisponible'}\n${taf[r.id] || 'TAF indisponible'}</pre>`;
  $('out').innerHTML = html;
  if (route.length) autoDecl(route[0].ll[0], route[0].ll[1]);
  if (route.length > 1) Nav.setRoute(route);   // le guidage vise le premier point de la route
  if (map && map.getSource('route')) {
    const c = route.map(r => [r.ll[1], r.ll[0]]);
    geo('route', line(c));
    geo('routepts', { type: 'FeatureCollection', features: c.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })) });
    const lo = c.map(p => p[0]), la = c.map(p => p[1]);
    map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 60, maxZoom: Math.max(meta ? meta.maxzoom : 0, 15) });
    follow = false; $('btn-follow').classList.remove('on'); }
}
$('btn-go').onclick = planRoute;
const hm0 = min => { const m = Math.round(min); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
// valeurs partagées avec l'onglet Briefing (heure de départ, altitude) et mémorisation du carburant
$('in-start').value = new Date().toISOString().slice(0, 16);
$('in-start').oninput = () => { $('nb-start').value = $('in-start').value; };
$('in-alt').oninput = () => { $('nb-alt').value = $('in-alt').value; };
try { const f = JSON.parse(localStorage.getItem('vfr.fuel')); if (f) { $('in-conso').value = f.conso; $('in-fuel').value = f.load; $('in-res').value = f.resMin; } } catch { }

// ---------- Base aéro / AIRAC ----------
function renderAirac() { const s = AirDB.status(); $('airac').className = s.lvl; $('airac').textContent = '● ' + s.txt; }
$('btn-db').onclick = async () => { $('airac').textContent = 'Mise à jour…'; const ok = await AirDB.ensureFresh(true); renderAirac(); if (!ok) $('airac').textContent += ' (échec : réseau ?)'; drawAirports(); };
Air.bindUi(); Wx.bindUi(); Air.load();
renderAirac(); AirDB.ensureFresh().then(() => { renderAirac(); drawAirports(); });

const PANELS = { map: 'maprot', prevol: 'prevol', maps: 'mapsui', brief: 'briefui', set: 'setui' };
document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b));
  for (const [t, id] of Object.entries(PANELS)) $(id).style.display = b.dataset.t === t ? 'block' : 'none';
  if (b.dataset.t === 'map') setTimeout(() => { if (map) { map.resize(); if (pendingFit) fitChart(); } }, 60);
});
initMap();

// ---------- Encoche / barres système : marges réelles fournies par Android ----------
const Insets = plug('Insets');
async function applyInsets() {
  if (Insets) { try { const i = await Insets.get(), st = document.documentElement.style;
    st.setProperty('--sat', i.top + 'px'); st.setProperty('--sar', i.right + 'px'); st.setProperty('--sab', i.bottom + 'px'); st.setProperty('--sal', i.left + 'px'); } catch { } }
  if (map) map.resize();
}
[0, 300, 1200].forEach(ms => setTimeout(applyInsets, ms));
window.addEventListener('resize', () => setTimeout(applyInsets, 250));
if (screen.orientation) screen.orientation.addEventListener('change', () => setTimeout(applyInsets, 400));

// Carte en mode sombre : fond adapté sans assombrir les tuiles OACI / VAC
function applyMapTheme() {
  if (!map || !map.getLayer || !map.getLayer('oaci')) return;
  try { map.setPaintProperty('oaci', 'raster-brightness-max', 1);
    map.setPaintProperty('bg', 'background-color', getComputedStyle(document.documentElement).getPropertyValue('--md-surface-highest').trim() || '#e2e2e9'); } catch { }
}
window.addEventListener('themechange', applyMapTheme);

// ---------- Confort d'usage : écran allumé, bouton retour ----------
let wake = null;
async function keepAwake() {
  try { if (navigator.wakeLock && localStorage.getItem('vfr.awake') !== '0' && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch { }
}
$('sw-awake').checked = localStorage.getItem('vfr.awake') !== '0';
$('sw-awake').onchange = e => { localStorage.setItem('vfr.awake', e.target.checked ? '1' : '0'); if (!e.target.checked && wake) { wake.release(); wake = null; } else keepAwake(); };
document.addEventListener('visibilitychange', keepAwake); keepAwake();
const AppPlug = plug('App');
if (AppPlug) AppPlug.addListener('backButton', () => {   // retour : ferme le calage, revient à la carte, puis met en arrière-plan (jamais de fermeture accidentelle en vol)
  if (!$('profui').hidden) return ($('profui').hidden = true);
  if (!$('windui').hidden) return ($('windui').hidden = true);
  if (Vac.isOpen()) return Vac.close();
  if (!$('calib').hidden) return $('c-cancel').onclick();
  if (Aero.isOpen()) return Aero.close();
  const cur = document.querySelector('.tab.on');
  if (cur && cur.dataset.t !== 'map') return document.querySelector('.tab[data-t="map"]').click();
  if (AppPlug.minimizeApp) AppPlug.minimizeApp();
});

// ---------- Diagnostic (Réglages) : ce que l'appli voit du côté natif ----------
function renderDiag() {
  const C = window.Capacitor, L = [];
  L.push('Moteur Capacitor : ' + (C ? 'présent' : 'ABSENT') + (C && C.getPlatform ? ' · plateforme ' + C.getPlatform() : ''));
  L.push('Mode natif : ' + (isNative() ? 'oui' : 'NON'));
  for (const p of ['Geolocation', 'PdfMap', 'NetSession', 'Insets', 'Baro', 'App']) L.push(`${pluginAvailable(p) ? '✓' : '✗'} ${p}${pluginAvailable(p) ? '' : ' (non installé dans l’APK)'}`);
  if (typeof Vac !== 'undefined' && Vac.report()) L.push(Vac.report());
  L.push('Écran allumé : ' + (navigator.wakeLock ? 'pris en charge' : 'non pris en charge'));
  $('diag').textContent = L.join('\n');
  const I = plug('Insets');
  if (I && I.perms) I.perms().then(r => { $('diag').textContent = L.join('\n') + `\nPermission de position : ${r.declared ? 'déclarée' : 'ABSENTE de l’APK (mets à jour tout le dépôt, y compris plugins/)'}${r.declared ? ' · ' + (r.granted ? 'accordée' : 'pas encore accordée') : ''}`; }).catch(() => { });
}
renderDiag(); setTimeout(renderDiag, 1500); document.querySelector('.tab[data-t="set"]').addEventListener('click', renderDiag);
