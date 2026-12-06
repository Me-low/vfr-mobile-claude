// Cartes importées depuis le téléphone : PDF -> calage -> tuiles à la demande (plugin natif PdfMap)
const PdfMap = plug('PdfMap');
const EMPTY_TILE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), c => c.charCodeAt(0)).buffer;
const b64buf = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

const escM = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const Maps = (() => {
  const KEY = 'vfr.maps.v1'; let st = null;
  try { st = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (!st || !st.items) st = { active: null, items: [] };
  const save = () => localStorage.setItem(KEY, JSON.stringify(st));
  return { st, save,
    active: () => st.items.find(i => i.id === st.active) || null,
    vacItem: () => st.items.find(i => i.id === st.vac && i.model) || null,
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
  maplibregl.addProtocol('pdfmap', async p => {
    const m = p.url.match(/pdfmap:\/\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)/), it = m && Maps.st.items.find(i => i.id === m[1]);
    if (!m || !it || !it.model) return { data: EMPTY_TILE };
    try { const r = await PdfMap.tile({ id: it.file || it.id, page: it.page || 0, z: +m[2], x: +m[3], y: +m[4], model: it.model }); return { data: r.data ? b64buf(r.data) : EMPTY_TILE }; }
    catch { return { data: EMPTY_TILE }; }
  });
}

// ---- liste des cartes ----
function renderMaps() {
  const box = $('maps-list');
  if (!PdfMap) { box.innerHTML = '<p class="empty">Le module natif d’import n’est pas chargé. Ouvre Réglages > Diagnostic pour voir ce qui manque.</p>'; return; }
  const vacOp = Math.round((Maps.st.vacOpacity ?? 0.85) * 100);
  box.innerHTML = Maps.st.items.map(it => { const vac = it.kind === 'vac', on = vac ? it.id === Maps.st.vac : it.id === Maps.st.active;
    return `<div class="card mapitem ${on ? 'act' : ''}">
    <div class="title">${escM(it.name)}<span class="chipact">${vac ? 'VAC' : 'OACI'}</span>${on ? '<span class="chipact">' + (vac ? 'Affichée' : 'Active') + '</span>' : ''}</div>
    <div class="sup">${it.model ? (it.model.auto ? 'Géoréférencée automatiquement · ±' + it.model.rms + ' m' : 'Calée · erreur moyenne ' + it.model.rms + ' m') : 'À caler'}</div>
    ${vac && on ? `<input type="range" min="10" max="100" value="${vacOp}" data-a="op" aria-label="Opacité de la VAC">` : ''}
    <div class="actions">${it.model ? `<button class="btn tonal" data-a="use" data-id="${it.id}">${vac ? (on ? 'Masquer' : 'Afficher') : 'Utiliser'}</button>` : ''}
    <button class="btn text" data-a="cal" data-id="${it.id}">Caler</button><button class="btn text" data-a="json" data-id="${it.id}">Calage .json</button><button class="btn text" data-a="del" data-id="${it.id}">Supprimer</button></div></div>`; }).join('')
    || '<p class="empty">Aucune carte importée. Touche « Carte OACI » pour ajouter ta carte.</p>';
}
async function activate(it, forceOn) {
  if (it.kind === 'vac') { Maps.st.vac = (Maps.st.vac === it.id && !forceOn) ? null : it.id; Maps.save(); renderMaps(); if (window.loadVac) loadVac(); return; }
  Maps.st.active = it.id; Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap();
}
$('maps-list').oninput = e => { if (e.target.dataset.a === 'op') { Maps.st.vacOpacity = e.target.value / 100; Maps.save(); if (typeof map !== 'undefined' && map && map.getLayer('vac')) map.setPaintProperty('vac', 'raster-opacity', Maps.st.vacOpacity); } };
$('maps-list').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  const it = Maps.st.items.find(i => i.id === b.dataset.id); if (!it) return;
  try {
    if (b.dataset.a === 'use') await activate(it);
    else if (b.dataset.a === 'cal') calibrate(it);
    else if (b.dataset.a === 'json') {
      const r = await PdfMap.pick({ type: 'json' }), pts = JSON.parse(r.text);
      it.pts = pts.map(p => ({ x: +p.x, y: +p.y, lat: +p.lat, lon: +p.lon })); it.model = buildModel(it.pts, it.W, it.H);
      await PdfMap.clear({ id: it.file || it.id }); await activate(it, true);
    } else if (b.dataset.a === 'del') {
      if (!confirm('Supprimer « ' + it.name + ' » ?')) return;
      const fid = it.file || it.id; Maps.st.items = Maps.st.items.filter(i => i !== it);
      if (!Maps.st.items.some(i => (i.file || i.id) === fid)) await PdfMap.remove({ id: fid });
      if (Maps.st.active === it.id) Maps.st.active = null; if (Maps.st.vac === it.id) Maps.st.vac = null; Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap(); if (window.loadVac) loadVac();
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
