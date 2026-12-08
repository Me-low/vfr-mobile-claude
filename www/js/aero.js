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
    if (typeof drawAirports === 'function') drawAirports();   // couleurs par catégorie de vol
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
  const FT = 0.3048, TYPES = ['TWR', 'AFIS', 'A/A', 'CTAF', 'ATIS', 'GND', 'APP', 'DEP', 'UNIC', 'FSS', 'RDO'];
  function comps(hdg, wdir, wspd) { const th = rad(wdir - hdg); return { head: wspd * Math.cos(th), cross: wspd * Math.sin(th) }; }   // travers > 0 : vent venant de la droite
  const ctext = c => `${c.head >= 0 ? 'face' : 'arrière'} ${Math.abs(Math.round(c.head))} kt · travers ${Math.abs(Math.round(c.cross))} kt${Math.abs(c.cross) < 0.5 ? '' : (c.cross > 0 ? ' droite' : ' gauche')}`;
  function rwHtml(rws, m) {   // pistes + composantes du vent METAR (direction vraie, comme le cap des pistes)
    const wind = m && m.wspd > 0 && typeof m.wdir === 'number' ? m : null; let best = null, h = '';
    h += '<div class="sup" style="margin-top:12px"><b>Pistes</b></div>';
    for (const r of rws) { const [le, he, len, wid, surf, lit, closed, h1, h2] = r;
      h += `<div class="rw"><b>${escH(le)}/${escH(he)}</b> · ${len ? Math.round(len * FT / 10) * 10 : '?'} × ${wid ? Math.round(wid * FT) : '?'} m · ${escH(surf || '?')}${lit ? ' · balisée' : ''}${closed ? ' · <span style="color:var(--md-error)">fermée</span>' : ''}`;
      if (wind && !closed) for (const [id, hd] of [[le, h1], [he, h2]]) if (hd != null) { const c = comps(hd, wind.wdir, wind.wspd); if (!best || c.head > best.c.head) best = { id, c };
        h += `<br><span class="sup">piste ${escH(id)} : ${ctext(c)}${wind.wgst ? ` (rafales : travers ${Math.abs(Math.round(comps(hd, wind.wdir, wind.wgst).cross))} kt)` : ''}</span>`; }
      h += '</div>'; }
    if (best) h += `<div class="sup" style="margin-top:6px">Piste la plus face au vent : <b>${escH(best.id)}</b></div>`;
    else if (rws.length && m) h += `<div class="sup" style="margin-top:6px">${m.wspd === 0 ? 'Vent calme.' : 'Vent variable : composantes non calculées.'}</div>`;
    return h;
  }
  function frHtml(fr) {
    const sorted = fr.slice().sort((a, b) => (TYPES.indexOf(a[0]) < 0 ? 99 : TYPES.indexOf(a[0])) - (TYPES.indexOf(b[0]) < 0 ? 99 : TYPES.indexOf(b[0])) || a[2] - b[2]);
    return `<div class="sup" style="margin-top:12px"><b>Fréquences</b></div><div class="fch">${sorted.map(f => `<span class="fchip"><small>${escH(f[0])}</small>${f[2].toFixed(3)}</span>`).join('')}</div>`;
  }
  const catOf = icao => { const e = wx[icao]; return e && e.metar && Date.now() - e.t < 90 * 60e3 ? category(e.metar) : null; };   // catégorie de vol du terrain lui-même (couleur sur la carte)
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
    const X = AirDB.extra(cur); if (X.rw.length) h += rwHtml(X.rw, S && S.metar && (!st || st.d <= 5) ? S.metar : null); if (X.fr.length) h += frHtml(X.fr);
    body.innerHTML = h; $('ad-qnh').disabled = !(S && S.metar && S.metar.altim);
  }
  let loading = false;
  function open(icao) {
    const a = AirDB.get(icao); if (!a) return; cur = icao; loading = false;
    let d = ''; if (typeof shownPos !== 'undefined' && shownPos) d = ` · ${Math.round(gcDistNm(shownPos, [a.lat, a.lon]))} NM au ${String(Math.round(trueCourse(shownPos, [a.lat, a.lon]))).padStart(3, '0')}° de toi`;
    $('ad-title').textContent = `${a.icao} · ${a.name}`; $('ad-sub').textContent = `Élévation ${a.elev ?? '?'} ft${d}`; $('ad-vac').disabled = $('ad-read').disabled = !/^LF/.test(icao);
    $('adsheet').hidden = false; $('scrim').hidden = false; requestAnimationFrame(() => $('adsheet').classList.add('open')); render();
    const e = wx[icao]; if (!(e && e.metar && Date.now() - e.t < FRESH) && navigator.onLine !== false) { loading = true; render(); load(icao, a.lat, a.lon).then(() => { loading = false; if (cur === icao) render(); }); }
  }
  function close() { cur = null; $('adsheet').classList.remove('open'); $('scrim').hidden = true; setTimeout(() => { if (!cur) $('adsheet').hidden = true; }, 220); }
  $('ad-close').onclick = $('scrim').onclick = close;
  (() => { let y0 = null; const h = $('adsheet'); h.addEventListener('touchstart', e => { y0 = e.target.closest('.grab,.adhead') ? e.touches[0].clientY : null; }, { passive: true });
    h.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) close(); y0 = null; }, { passive: true }); })();
  $('ad-vac').onclick = () => { const i = cur; if (i) Vac.overlay(i); };
  $('ad-read').onclick = () => { const i = cur; if (i) Vac.show(i); };
  $('ad-route').onclick = () => { const i = cur, el = $('in-route'), l = el.value.toUpperCase().split(/[\s,>-]+/).filter(Boolean); if (i && l[l.length - 1] !== i) { el.value = (l.concat(i)).join(' '); snack(`${i} ajouté à la route : ${el.value}`); } else snack('Déjà en fin de route.'); };
  $('ad-direct').onclick = () => { const i = cur, a = i && AirDB.get(i), p = (typeof shownPos !== 'undefined' && shownPos) || (S.lat != null ? [S.lat, S.lon] : null); if (!a) return; if (!p) return snack('Pas encore de position GPS : le guidage a besoin de ta position.'); Nav.direct(i, [a.lat, a.lon], p); close(); snack(`Direct vers ${i}`); };
  $('ad-qnh').onclick = () => { const e = cur && wx[(station(cur, AirDB.get(cur)) || {}).id]; if (e && e.metar && e.metar.altim) { $('in-qnh').value = Math.round(e.metar.altim); if (typeof refresh === 'function') refresh(); snack(`QNH ${Math.round(e.metar.altim)} hPa appliqué`); } };
  return { open, close, prefetchSoon, prefetch, catOf, comps, isOpen: () => !!cur, _wx: () => wx };
})();

// VAC du SIA : téléchargement du PDF du terrain (copie gardée sur le téléphone), lecteur plein écran, superposition à la carte
const Vac = (() => {
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], KEY = 'vfr.vac.v1';
  let reg = {}; try { reg = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { }
  const folder = d => `eAIP_${String(d.getUTCDate()).padStart(2, '0')}_${MON[d.getUTCMonth()]}_${d.getUTCFullYear()}`;
  function urls(icao) {   // dossier = date du cycle AIRAC (en cours, puis précédent si pas encore / plus en ligne)
    const cur = AirDB.airac(), prev = AirDB.airac(new Date(cur.start.getTime() - 864e5)), out = [];
    const bases = ['media/dvd', 'dvd']; try { if (localStorage.getItem('vfr.vac.base') === 'dvd') bases.reverse(); } catch { }
    for (const c of [cur, prev]) for (const base of bases) out.push(`https://www.sia.aviation-civile.gouv.fr/${base}/${folder(c.start)}/Atlas-VAC/PDF_AIPparSSection/VAC/AD/AD-2.${icao}.pdf`);
    return out;
  }
  let vmap = null, st = null, busy = false, report = '';
  async function ensure(icao) {   // PDF de la VAC : téléchargé (ou copie locale du cycle) -> { id, r }
    const cyc = AirDB.airac().id, id = `vac-${icao}-${cyc}`, old = reg[icao];
    if (old && old.id !== id) {
      try { await PdfMap.remove({ id: old.id }); } catch { } delete reg[icao];
      Maps.st.items = Maps.st.items.filter(i => i.file !== old.id);   // cartes VAC de l'ancien cycle : leur PDF n'existe plus
      Maps.clean(); Maps.save(); renderMaps();
    }
    const r = await PdfMap.download({ id, urls: urls(icao) });
    try { if (r.url) localStorage.setItem('vfr.vac.base', /\/media\/dvd\//.test(r.url) ? 'media/dvd' : 'dvd'); } catch { }
    const cycle = (r.url.match(/eAIP_(\d\d_[A-Z]{3}_\d{4})/) || [])[1], prev = reg[icao] && reg[icao].id === id ? reg[icao] : {};
    reg[icao] = Object.assign(prev, { id, pages: r.pages, cycle: cycle || prev.cycle || '', page: prev.page || 0 }); localStorage.setItem(KEY, JSON.stringify(reg)); return { id, r };
  }
  async function georef(icao, id) {   // lecture des graduations bleues et des étiquettes dans le PDF (VacGeo), résultat gardé pour ce cycle
    const e = reg[icao]; if (e.geo && e.geo.id === id) return e.geo;
    const bytes = new Uint8Array(b64buf((await PdfMap.read({ id })).data));
    const a = await VacGeo.analyseAsync(bytes), lines = [];
    const pages = a.pages.map((p, i) => { const o = { ok: !!p.ok, reason: p.reason || '', label: p.label || `Page ${i + 1}` };
      if (p.ok) { try { o.model = affineModel(p, p.W, p.H); modelMeta(o.model); } catch (err) { o.ok = false; o.reason = String(err.message || err); delete o.model; } }
      lines.push(`p.${i + 1} : ${o.ok ? `✓ ±${o.model.rms} m (${p.nLat}+${p.nLon} amorces, échelle ${p.echelle.toFixed(1)} m/pt)` : o.reason}`); return o; });
    const geo = { id, arp: a.arp, pages }; e.geo = geo; localStorage.setItem(KEY, JSON.stringify(reg)); report = `VAC ${icao} · ${lines.join(' | ')}`; return geo;
  }
  function syncVacItems(icao, id, geo) {   // crée ou met à jour toutes les pages géoréférencées de cette VAC dans Maps.st.items
    geo.pages.forEach((pg, idx) => {
      if (!pg.ok || !pg.model) return;
      const m = pg.model, iid = `vac-${icao}-p${idx}`;
      let it = Maps.st.items.find(i => i.id === iid);
      const f = { file: id, page: idx, vacGroup: `vac-${icao}`, pageLabel: pg.label || `Page ${idx + 1}`, name: `VAC ${icao} · ${pg.label || 'p.' + (idx + 1)}`, W: m.W, H: m.H, model: m, kind: 'vac', auto: true, pts: [] };
      if (it) Object.assign(it, f); else { it = Object.assign({ id: iid }, f); Maps.st.items.push(it); }
    });
    Maps.save();
  }
  function putOnMap(icao, id, geo, k, keepView = false) {   // crée (ou met à jour) les cartes VAC calées et affiche la page k par-dessus la carte OACI
    syncVacItems(icao, id, geo);
    const m = geo.pages[k].model, it = Maps.st.items.find(i => i.id === `vac-${icao}-p${k}`);
    vacShown = true; $('btn-vac').classList.add('on'); activate(it, true);
    if (!keepView) {
      const b = modelMeta(m).bounds;
      if (typeof map !== 'undefined' && map) { follow = false; $('btn-follow').classList.remove('on'); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 70, left: 30, right: 30, bottom: hudPad() + 30 }, maxZoom: 16 }); }
    }
    return m;
  }
  async function overlay(icao) {   // un toucher : téléchargement, analyse, superposition automatique ; sinon lecteur + repli manuel
    if (!PdfMap) return snack('Module PDF natif indisponible (Réglages > Diagnostic).');
    if (!/^LF/.test(icao)) return snack('La VAC du SIA n’existe que pour les aérodromes français (LF…).');
    if (busy) return; busy = true;
    try {
      snack(`VAC ${icao} : téléchargement…`, 15000); const { id } = await ensure(icao);
      snack(`VAC ${icao} : lecture des graduations…`, 15000); const geo = await georef(icao, id);
      let k = geo.pages.findIndex(p => p.ok && /^ATT/i.test(p.label));
      if (k < 0) k = geo.pages.findIndex(p => p.ok);
      if (k < 0) { busy = false; snack('Géoréférencement automatique impossible : voir le lecteur.', 5000); await show(icao); status('Calage automatique impossible — ' + geo.pages.map((p, i) => `p.${i + 1} : ${p.reason}`).join(' | ')); return; }
      Aero.close(); const m = putOnMap(icao, id, geo, k);
      const nbOk = geo.pages.filter(p => p.ok).length;
      snack(`VAC ${icao} superposée (${geo.pages[k].label}, ±${m.rms} m${nbOk > 1 ? ` · ${nbOk} cartes dispo` : ''})`, 5000);
    } catch (e) { snack('VAC indisponible : ' + (e.message || e) + (navigator.onLine === false ? ' (hors ligne et pas de copie locale)' : ''), 6000); }
    finally { busy = false; }
  }
  const status = t => { $('vac-status').textContent = t; };
  async function show(icao) {
    if (!PdfMap) return snack('Module PDF natif indisponible (Réglages > Diagnostic).');
    if (!/^LF/.test(icao)) return snack('La VAC du SIA n’existe que pour les aérodromes français (LF…).');
    if (busy) return; busy = true;
    $('vacview').hidden = false; $('vac-title').textContent = `VAC ${icao}`; $('vac-pages').innerHTML = ''; status('Téléchargement de la VAC…'); $('vac-overlay').textContent = 'Superposer';
    try {
      const { id, r } = await ensure(icao); st = { icao, id, pages: r.pages, page: reg[icao].page, geo: null };
      status(`${r.pages} page(s)${r.cached ? ' · copie locale' : ''}${reg[icao].cycle ? ' · eAIP ' + reg[icao].cycle.replace(/_/g, ' ') : ''} · analyse des graduations…`);
      await page(st.page); thumbs();
      st.geo = await georef(icao, id); markGeo();
      let k = st.geo.pages.findIndex(p => p.ok && /^ATT/i.test(p.label));
      if (k < 0) k = st.geo.pages.findIndex(p => p.ok);
      if (k >= 0 && !(st.geo.pages[st.page] && st.geo.pages[st.page].ok)) await page(k);   // on affiche d'emblée une page géoréférencée
      status(k >= 0 ? `✓ Carte géoréférencée automatiquement (page ${k + 1}, ±${st.geo.pages[k].model.rms} m) : « Superposer » la place sur la carte` : 'Pas de calage automatique : ' + st.geo.pages.map((p, i) => `p.${i + 1} ${p.reason}`).join(' | '));
    } catch (e) { status('VAC indisponible : ' + (e.message || e) + (navigator.onLine === false ? ' (hors ligne et pas de copie locale)' : '')); }
    finally { busy = false; }
  }
  function markGeo() {   // pastille ✓ sur les miniatures des pages géoréférencées + libellé du bouton
    if (!st || !st.geo) return;
    document.querySelectorAll('#vac-pages .thumb').forEach(b => b.classList.toggle('geo', !!(st.geo.pages[+b.dataset.p] && st.geo.pages[+b.dataset.p].ok)));
    $('vac-overlay').textContent = st.geo.pages[st.page] && st.geo.pages[st.page].ok ? 'Superposer' : 'Caler à la main';
  }
  async function page(i) {
    if (!st) return; st.page = i; reg[st.icao].page = i; localStorage.setItem(KEY, JSON.stringify(reg));
    document.querySelectorAll('#vac-pages .thumb').forEach(b => b.classList.toggle('on', +b.dataset.p === i)); markGeo();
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
      const b = document.createElement('button'); b.className = 'thumb'; if (i === st.page) b.classList.add('on'); if (st.geo && st.geo.pages[i] && st.geo.pages[i].ok) b.classList.add('geo'); b.dataset.p = i; b.innerHTML = `<span>${i + 1}</span>`; box.appendChild(b);
      try { const r = await PdfMap.preview({ id, page: i, maxPx: 150 }); b.innerHTML = `<img alt="" src="data:image/jpeg;base64,${r.data}"><span>${i + 1}</span>`; } catch { }
    }
  }
  $('vac-pages').onclick = e => { const b = e.target.closest('.thumb'); if (b) page(+b.dataset.p).catch(err => status('Erreur : ' + (err.message || err))); };
  function close() { $('vacview').hidden = true; if (vmap) { vmap.remove(); vmap = null; } }
  $('vac-close').onclick = close;
  $('vac-overlay').onclick = () => {   // superposer cette page : automatique si ses graduations ont été lues, sinon calage manuel (code OACI proposé)
    if (!st) return;
    const g = st.geo && st.geo.pages[st.page]; if (g && g.ok) { const icao = st.icao; close(); Aero.close(); const m = putOnMap(icao, st.id, st.geo, st.page); snack(`VAC ${icao} superposée automatiquement (±${m.rms} m)`, 5000); return; }
    const iid = `vac-${st.icao}-p${st.page}`; let it = Maps.st.items.find(i => i.id === iid);
    if (!it) { it = { id: iid, file: st.id, page: st.page, vacGroup: `vac-${st.icao}`, pageLabel: `Page ${st.page + 1}`, name: `VAC ${st.icao} · p.${st.page + 1}`, W: st.W, H: st.H, pts: [], model: null, kind: 'vac' }; Maps.st.items.push(it); Maps.save(); renderMaps(); }
    const icao = st.icao; close(); Aero.close(); calibrate(it, icao);
  };
  return { show, overlay, close, report: () => report, isOpen: () => !$('vacview').hidden };
})();
