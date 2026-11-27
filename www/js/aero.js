// Fiche terrain : toucher un aérodrome -> météo (AviationWeather.gov, gratuit) + VAC (SIA, gratuit), avec préchargement et cache hors ligne
const snack = (t, ms = 3200) => { const s = $('snack'); s.textContent = t; s.hidden = false; clearTimeout(snack._t); snack._t = setTimeout(() => { s.hidden = true; }, ms); };
const escH = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const Aero = (() => {
  const WXK = 'vfr.wx.v1', AWC = 'https://aviationweather.gov/api/data', FRESH = 15 * 60e3;
  let wx = {}; try { wx = JSON.parse(localStorage.getItem(WXK)) || {}; } catch { }
  const cellT = {}; let cur = null, saveT = null, preT = null;
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(WXK, JSON.stringify(Object.fromEntries(Object.entries(wx).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 500)))); } catch { } }, 1500); };
  async function jget(url, ms = 7000) { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); try { const r = await fetch(url, { signal: c.signal }); const tx = await r.text(); return tx ? JSON.parse(tx) : []; } finally { clearTimeout(t); } }
  function ingest(metars, tafs) {
    for (const m of metars || []) if (m.icaoId) { const e = wx[m.icaoId] || (wx[m.icaoId] = {});
      e.metar = { raw: m.rawOb, obs: m.obsTime, wdir: m.wdir, wspd: m.wspd, wgst: m.wgst, visib: m.visib, temp: m.temp, dewp: m.dewp, altim: m.altim, cat: m.fltCat, clouds: m.clouds, wx: m.wxString, lat: m.lat, lon: m.lon, name: m.name }; e.t = Date.now(); }
    for (const t of tafs || []) if (t.icaoId) { const e = wx[t.icaoId] || (wx[t.icaoId] = {}); e.taf = t.rawTAF; e.tt = Date.now(); if (!e.t) e.t = e.tt; }
    persist();
  }
  // Préchargement par cellules de 2° autour de la vue : le toucher sur un terrain est alors instantané
  async function prefetch() {
    if (typeof map === 'undefined' || !map || !map.getBounds || navigator.onLine === false || (map.getZoom && map.getZoom() < 5.5)) return;
    const b = map.getBounds(), cells = [];
    for (let la = Math.floor(b.getSouth() / 2) * 2; la <= b.getNorth() && cells.length < 9; la += 2) for (let lo = Math.floor(b.getWest() / 2) * 2; lo <= b.getEast() && cells.length < 9; lo += 2) cells.push([la, lo]);
    for (const [la, lo] of cells) { const k = la + ',' + lo; if (Date.now() - (cellT[k] || 0) < 10 * 60e3) continue; cellT[k] = Date.now();
      const bb = `${la},${lo},${la + 2},${lo + 2}`;
      try { const [m, t] = await Promise.all([jget(`${AWC}/metar?bbox=${bb}&format=json`, 9000), jget(`${AWC}/taf?bbox=${bb}&format=json`, 9000)]); ingest(m, t); } catch { delete cellT[k]; } }
    if (cur) render();
  }
  const prefetchSoon = () => { clearTimeout(preT); preT = setTimeout(prefetch, 1200); };
  async function load(icao, lat, lon) {
    try {
      const [m, t] = await Promise.all([jget(`${AWC}/metar?ids=${icao}&format=json`), jget(`${AWC}/taf?ids=${icao}&format=json`)]); ingest(m, t);
      if (!(m && m.length)) { const bb = [lat - .5, lon - .7, lat + .5, lon + .7].map(v => v.toFixed(2)).join(','); const [m2, t2] = await Promise.all([jget(`${AWC}/metar?bbox=${bb}&format=json`), jget(`${AWC}/taf?bbox=${bb}&format=json`)]); ingest(m2, t2); }
      return true;
    } catch { return false; }
  }
  function station(icao, a) {   // le terrain lui-même, sinon la station la plus proche (≤ 45 NM)
    if (wx[icao] && wx[icao].metar) return { id: icao, d: 0 };
    let best = null; for (const [k, e] of Object.entries(wx)) { if (!e.metar || e.metar.lat == null) continue; const d = gcDistNm([a.lat, a.lon], [e.metar.lat, e.metar.lon]); if (d <= 45 && (!best || d < best.d)) best = { id: k, d }; }
    return best;
  }
  const kmVis = v => v == null ? '?' : (typeof v === 'string' ? (/\+/.test(v) ? '> 10 km' : (parseFloat(v) * 1.609).toFixed(1) + ' km') : (v * 1.609 >= 10 ? '> 10 km' : (v * 1.609).toFixed(1) + ' km'));
  function category(m) {
    if (m.cat) return m.cat;
    const sm = typeof m.visib === 'string' ? parseFloat(m.visib) : m.visib, ceil = (m.clouds || []).filter(c => ['BKN', 'OVC', 'OVX'].includes(c.cover) && c.base != null).reduce((a, c) => Math.min(a, c.base), 1e9);
    if (sm < 1 || ceil < 500) return 'LIFR'; if (sm < 3 || ceil < 1000) return 'IFR'; if (sm < 5 || ceil < 3000) return 'MVFR'; return 'VFR';
  }
  function decode(m) {
    const w = m.wspd === 0 ? 'Calme' : `${m.wdir === 'VRB' ? 'Variable' : String(m.wdir).padStart(3, '0') + '°'} ${m.wspd} kt${m.wgst ? ' (rafales ' + m.wgst + ')' : ''}`;
    const cl = (m.clouds || []).filter(c => c.cover && c.cover !== 'CLR' && c.cover !== 'SKC').map(c => `${c.cover} ${c.base != null ? c.base + ' ft' : ''}`).join(', ') || 'Dégagé';
    const age = m.obs ? Math.max(0, Math.round((Date.now() / 1000 - m.obs) / 60)) : null;
    return [['Vent', w], ['Visibilité', kmVis(m.visib)], ['Nuages', cl], ['Temp. / Rosée', `${m.temp ?? '?'}° / ${m.dewp ?? '?'}°`], ['QNH', m.altim ? Math.round(m.altim) + ' hPa' : '?'], ['Phénomènes', m.wx || '—'], ['Observation', age == null ? '?' : age < 90 ? `il y a ${age} min` : `il y a ${Math.round(age / 60)} h`]];
  }
  const prettyTaf = t => escH(t || '').replace(/ (BECMG|TEMPO|PROB\d\d|FM\d{6})/g, '\n$1');
  function render() {
    if (!cur) return; const a = AirDB.get(cur); if (!a) return; const e = wx[cur], st = station(cur, a), body = $('ad-body'), S = st && wx[st.id], sub = [];
    let h = '';
    if (S && S.metar) {
      const m = S.metar, cat = category(m);
      h += `<div class="adwx"><div class="adcat"><span class="chipsev cat-${cat}">${cat}</span>${st.d ? `<span class="sup" style="margin:0">station ${escH(st.id)} à ${Math.round(st.d)} NM</span>` : `<span class="sup" style="margin:0">METAR ${escH(st.id)}</span>`}</div>
        <div class="dgrid">${decode(m).map(([k, v]) => `<div><small>${k}</small><b>${escH(v)}</b></div>`).join('')}</div><pre>${escH(m.raw)}</pre>`;
      const taf = S.taf || (e && e.taf); if (taf) h += `<div class="sup" style="margin-top:10px"><b>TAF ${escH(st.id)}</b></div><pre>${prettyTaf(taf)}</pre>`;
      if (Date.now() - (S.t || 0) > FRESH) sub.push('données en cache');
    } else h += `<div class="sup" style="margin:8px 0">${navigator.onLine === false ? 'Hors ligne : pas de météo en cache pour ce terrain.' : (loading ? 'Chargement de la météo…' : 'Aucune station METAR proche (45 NM).')}</div>`;
    body.innerHTML = h; $('ad-qnh').disabled = !(S && S.metar && S.metar.altim);
  }
  let loading = false;
  function open(icao) {
    const a = AirDB.get(icao); if (!a) return; cur = icao; loading = false;
    let d = ''; if (typeof shownPos !== 'undefined' && shownPos) d = ` · ${Math.round(gcDistNm(shownPos, [a.lat, a.lon]))} NM au ${String(Math.round(trueCourse(shownPos, [a.lat, a.lon]))).padStart(3, '0')}° de toi`;
    $('ad-title').textContent = `${a.icao} · ${a.name}`; $('ad-sub').textContent = `Élévation ${a.elev ?? '?'} ft${d}`; $('ad-vac').disabled = !/^LF/.test(icao);
    $('adsheet').hidden = false; $('scrim').hidden = false; requestAnimationFrame(() => $('adsheet').classList.add('open')); render();
    const e = wx[icao]; if (!(e && e.metar && Date.now() - e.t < FRESH) && navigator.onLine !== false) { loading = true; render(); load(icao, a.lat, a.lon).then(() => { loading = false; if (cur === icao) render(); }); }
  }
  function close() { cur = null; $('adsheet').classList.remove('open'); $('scrim').hidden = true; setTimeout(() => { if (!cur) $('adsheet').hidden = true; }, 220); }
  $('ad-close').onclick = $('scrim').onclick = close;
  (() => { let y0 = null; const h = $('adsheet'); h.addEventListener('touchstart', e => { y0 = e.target.closest('.grab,.adhead') ? e.touches[0].clientY : null; }, { passive: true });
    h.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) close(); y0 = null; }, { passive: true }); })();
  $('ad-vac').onclick = () => { const i = cur; if (i) Vac.show(i); };
  $('ad-route').onclick = () => { const i = cur, el = $('in-route'), l = el.value.toUpperCase().split(/[\s,>-]+/).filter(Boolean); if (i && l[l.length - 1] !== i) { el.value = (l.concat(i)).join(' '); snack(`${i} ajouté à la route : ${el.value}`); } else snack('Déjà en fin de route.'); };
  $('ad-qnh').onclick = () => { const e = cur && wx[(station(cur, AirDB.get(cur)) || {}).id]; if (e && e.metar && e.metar.altim) { $('in-qnh').value = Math.round(e.metar.altim); if (typeof refresh === 'function') refresh(); snack(`QNH ${Math.round(e.metar.altim)} hPa appliqué`); } };
  return { open, close, prefetchSoon, prefetch, isOpen: () => !!cur, _wx: () => wx };
})();

// VAC du SIA : téléchargement du PDF du terrain (copie gardée sur le téléphone), lecteur plein écran, superposition à la carte
const Vac = (() => {
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], KEY = 'vfr.vac.v1';
  let reg = {}; try { reg = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { }
  const folder = d => `eAIP_${String(d.getUTCDate()).padStart(2, '0')}_${MON[d.getUTCMonth()]}_${d.getUTCFullYear()}`;
  function urls(icao) {   // dossier = date du cycle AIRAC (en cours, puis précédent si pas encore / plus en ligne)
    const cur = AirDB.airac(), prev = AirDB.airac(new Date(cur.start.getTime() - 864e5)), out = [];
    for (const c of [cur, prev]) for (const base of ['media/dvd', 'dvd']) out.push(`https://www.sia.aviation-civile.gouv.fr/${base}/${folder(c.start)}/Atlas-VAC/PDF_AIPparSSection/VAC/AD/AD-2.${icao}.pdf`);
    return out;
  }
  let vmap = null, st = null, busy = false;
  const status = t => { $('vac-status').textContent = t; };
  async function show(icao) {
    if (!PdfMap) return snack('Module PDF natif indisponible (Réglages > Diagnostic).');
    if (!/^LF/.test(icao)) return snack('La VAC du SIA n’existe que pour les aérodromes français (LF…).');
    if (busy) return; busy = true;
    $('vacview').hidden = false; $('vac-title').textContent = `VAC ${icao}`; $('vac-pages').innerHTML = ''; status('Téléchargement de la VAC…');
    try {
      const cyc = AirDB.airac().id, id = `vac-${icao}-${cyc}`, old = reg[icao];
      if (old && old.id !== id) { try { await PdfMap.remove({ id: old.id }); } catch { } }
      const r = await PdfMap.download({ id, urls: urls(icao) });
      const cycle = (r.url.match(/eAIP_(\d\d_[A-Z]{3}_\d{4})/) || [])[1];
      reg[icao] = { id, pages: r.pages, page: (reg[icao] && reg[icao].id === id && reg[icao].page) || 0, cycle: cycle || (reg[icao] && reg[icao].cycle) || '' }; localStorage.setItem(KEY, JSON.stringify(reg));
      st = { icao, id, pages: r.pages, page: reg[icao].page };
      status(`${r.pages} page(s)${r.cached ? ' · copie locale' : ''}${reg[icao].cycle ? ' · eAIP ' + reg[icao].cycle.replace(/_/g, ' ') : ''}`);
      await page(st.page); thumbs();
    } catch (e) { status('VAC indisponible : ' + (e.message || e) + (navigator.onLine === false ? ' (hors ligne et pas de copie locale)' : '')); }
    finally { busy = false; }
  }
  async function page(i) {
    if (!st) return; st.page = i; reg[st.icao].page = i; localStorage.setItem(KEY, JSON.stringify(reg));
    document.querySelectorAll('#vac-pages .thumb').forEach(b => b.classList.toggle('on', +b.dataset.p === i));
    const r = await PdfMap.preview({ id: st.id, page: i, maxPx: 3200 }); st.W = r.W; st.H = r.H;
    const tl = pdfLL(0, 0), tr = pdfLL(r.W, 0), br = pdfLL(r.W, r.H), bl = pdfLL(0, r.H), url = 'data:image/jpeg;base64,' + r.data;
    if (vmap) vmap.remove();
    vmap = new maplibregl.Map({ container: 'vmap', attributionControl: false, maxZoom: 22, dragRotate: false, fadeDuration: 0,
      style: { version: 8, sources: { pg: { type: 'image', url, coordinates: [[tl.lng, tl.lat], [tr.lng, tr.lat], [br.lng, br.lat], [bl.lng, bl.lat]] } },
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#fff' } }, { id: 'pg', type: 'raster', source: 'pg', paint: { 'raster-fade-duration': 0 } }] },
      bounds: [[tl.lng, br.lat], [br.lng, tl.lat]], fitBoundsOptions: { padding: 4 } });
    vmap.touchZoomRotate.disableRotation();
  }
  async function thumbs() {   // miniatures pour reconnaître la carte parmi les pages du PDF
    const box = $('vac-pages'), id = st && st.id; box.innerHTML = '';
    for (let i = 0; i < st.pages && st && st.id === id; i++) {
      const b = document.createElement('button'); b.className = 'thumb' + (i === st.page ? ' on' : ''); b.dataset.p = i; b.innerHTML = `<span>${i + 1}</span>`; box.appendChild(b);
      try { const r = await PdfMap.preview({ id, page: i, maxPx: 150 }); b.innerHTML = `<img alt="" src="data:image/jpeg;base64,${r.data}"><span>${i + 1}</span>`; } catch { }
    }
  }
  $('vac-pages').onclick = e => { const b = e.target.closest('.thumb'); if (b) page(+b.dataset.p).catch(err => status('Erreur : ' + (err.message || err))); };
  function close() { $('vacview').hidden = true; if (vmap) { vmap.remove(); vmap = null; } }
  $('vac-close').onclick = close;
  $('vac-overlay').onclick = () => {   // superposer cette page sur la carte : création d'une carte VAC, puis calage (code OACI proposé)
    if (!st) return; const iid = `vac-${st.icao}-p${st.page}`; let it = Maps.st.items.find(i => i.id === iid);
    if (!it) { it = { id: iid, file: st.id, page: st.page, name: `VAC ${st.icao} (p. ${st.page + 1})`, W: st.W, H: st.H, pts: [], model: null, kind: 'vac' }; Maps.st.items.push(it); Maps.save(); renderMaps(); }
    const icao = st.icao; close(); Aero.close(); calibrate(it, icao);
  };
  return { show, close, isOpen: () => !$('vacview').hidden };
})();
