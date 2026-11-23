// Cartes importées depuis le téléphone : PDF -> calage -> tuiles à la demande (plugin natif PdfMap)
const PdfMap = (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.PdfMap) || null;
const EMPTY_TILE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), c => c.charCodeAt(0)).buffer;
const b64buf = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

const Maps = (() => {
  const KEY = 'vfr.maps.v1'; let st = null;
  try { st = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (!st || !st.items) st = { active: null, items: [] };
  const save = () => localStorage.setItem(KEY, JSON.stringify(st));
  return { st, save,
    active: () => st.items.find(i => i.id === st.active) || null,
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
    const m = p.url.match(/pdfmap:\/\/(\d+)\/(\d+)\/(\d+)/), it = Maps.active();
    if (!m || !it || !it.model) return { data: EMPTY_TILE };
    try { const r = await PdfMap.tile({ id: it.id, z: +m[1], x: +m[2], y: +m[3], model: it.model }); return { data: r.data ? b64buf(r.data) : EMPTY_TILE }; }
    catch { return { data: EMPTY_TILE }; }
  });
}

// ---- liste des cartes ----
function renderMaps() {
  const box = $('maps-list');
  if (!PdfMap) { box.innerHTML = '<p>Import disponible uniquement dans l’appli Android.</p>'; return; }
  box.innerHTML = Maps.st.items.map(it => `<div class="mapitem ${it.id === Maps.st.active ? 'act' : ''}">
    <b>${it.name}</b><br><small>${it.model ? 'calée · erreur moyenne ' + it.model.rms + ' m' : 'à caler'}${it.id === Maps.st.active ? ' · <span class="green">active</span>' : ''}</small><br>
    ${it.model ? `<button data-a="use" data-id="${it.id}">Utiliser</button>` : ''}
    <button data-a="cal" data-id="${it.id}">Caler</button><button data-a="json" data-id="${it.id}">Calage .json</button><button data-a="del" data-id="${it.id}">Supprimer</button></div>`).join('') || '<p>Aucune carte importée.</p>';
}
async function activate(it) { Maps.st.active = it.id; Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap(); }
$('maps-list').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  const it = Maps.st.items.find(i => i.id === b.dataset.id); if (!it) return;
  try {
    if (b.dataset.a === 'use') await activate(it);
    else if (b.dataset.a === 'cal') calibrate(it);
    else if (b.dataset.a === 'json') {
      const r = await PdfMap.pick({ type: 'json' }), pts = JSON.parse(r.text);
      it.pts = pts.map(p => ({ x: +p.x, y: +p.y, lat: +p.lat, lon: +p.lon })); it.model = buildModel(it.pts, it.W, it.H);
      await PdfMap.clear({ id: it.id }); await activate(it);
    } else if (b.dataset.a === 'del') {
      if (!confirm('Supprimer « ' + it.name + ' » ?')) return;
      await PdfMap.remove({ id: it.id }); Maps.st.items = Maps.st.items.filter(i => i !== it);
      if (Maps.st.active === it.id) Maps.st.active = null; Maps.save(); renderMaps(); if (window.loadActiveMap) await loadActiveMap();
    }
  } catch (err) { if (!/annul/i.test(err.message || '')) alert(err.message || err); }
};
$('btn-import').onclick = async () => {
  try {
    const r = await PdfMap.pick({ type: 'pdf' });
    const it = { id: r.id, name: r.name.replace(/\.pdf$/i, ''), W: r.W, H: r.H, pts: [], model: null };
    Maps.st.items.push(it); Maps.save(); renderMaps(); calibrate(it);
  } catch (err) { if (!/annul/i.test(err.message || '')) alert(err.message || err); }
};

// ---- calage : on pose le réticule sur un point connu, on tape ses coordonnées (ou son code OACI) ----
const CK = 1e-6, CM0 = 0.5;   // la page est posée dans le plan Mercator : 1 point PDF = 1e-6
let cmap = null, cit = null, cpts = [], cmarks = [];
const pdfLL = (x, y) => new maplibregl.MercatorCoordinate(CM0 + x * CK, CM0 + y * CK, 0).toLngLat();
async function calibrate(it) {
  cit = it; cpts = (it.pts || []).slice(); $('calib').hidden = false; $('c-info').textContent = 'Chargement de la carte…';
  const r = await PdfMap.preview({ id: it.id, maxPx: 2600 });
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
  await PdfMap.clear({ id: cit.id }); $('c-cancel').onclick(); await activate(cit);
  document.querySelector('.tab[data-t="map"]').click();
};
renderMaps();
