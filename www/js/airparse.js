// Lecture des données d'espaces aériens et d'aérodromes : OpenAIR, GeoJSON (openAIP), AIXM 4.5 (export officiel du SIA), ZIP.
// Aucune dépendance au navigateur : le même code tourne dans les tests.
const AirParse = (() => {
  const D2R = Math.PI / 180, RE = 6371008.8, NM = 1852, FT = 3.28084;
  // types ignorés : ils couvrent tout le ciel et noieraient la carte (FIR, secteurs de contrôle, routes…)
  const SKIP = new Set(['FIR', 'UIR', 'ACC', 'FIS', 'AWY', 'MTR', 'MRT', 'ADIZ', 'SECTOR', 'OCA', 'OTA']);
  const OAIP_TYPE = { 1: 'R', 2: 'D', 3: 'P', 4: 'CTR', 5: 'TMZ', 6: 'RMZ', 7: 'TMA', 8: 'TRA', 9: 'TSA', 10: 'FIR', 11: 'UIR', 12: 'ADIZ', 13: 'ATZ', 14: 'MATZ', 15: 'AWY', 16: 'MTR', 17: 'ALERT', 18: 'WARN', 19: 'PROT', 20: 'HTZ', 21: 'GLIDING', 22: 'TRP', 23: 'TIZ', 24: 'TIA', 25: 'MTA', 26: 'CTA', 27: 'ACC', 28: 'SPORT', 29: 'LOW', 30: 'MRT', 31: 'TFR', 32: 'VFR', 33: 'FIS', 34: 'LTA', 35: 'UTA', 36: 'MCTR' };
  const OAIP_CLASS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

  // ---------- géodésie sphérique ----------
  const dest = (lat, lon, brg, d) => { const a = d / RE, b = brg * D2R, p = lat * D2R, l = lon * D2R, p2 = Math.asin(Math.sin(p) * Math.cos(a) + Math.cos(p) * Math.sin(a) * Math.cos(b)), l2 = l + Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(p), Math.cos(a) - Math.sin(p) * Math.sin(p2)); return [p2 / D2R, ((l2 / D2R + 540) % 360) - 180]; };
  const bearing = (la1, lo1, la2, lo2) => { const p1 = la1 * D2R, p2 = la2 * D2R, dl = (lo2 - lo1) * D2R; return (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / D2R + 360) % 360; };
  const dist = (la1, lo1, la2, lo2) => { const p1 = la1 * D2R, p2 = la2 * D2R, dp = p2 - p1, dl = (lo2 - lo1) * D2R, a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2; return 2 * RE * Math.asin(Math.sqrt(a)); };
  function arc(cLat, cLon, p1, p2, cw) {   // points [lon,lat] de l'arc de p1 à p2 autour du centre
    const r = dist(cLat, cLon, p1[0], p1[1]), b1 = bearing(cLat, cLon, p1[0], p1[1]); let b2 = bearing(cLat, cLon, p2[0], p2[1]);
    return arcAngles(cLat, cLon, r, b1, b2, cw, p1, p2);
  }
  function arcAngles(cLat, cLon, r, b1, b2, cw, p1, p2) {
    let sweep = cw ? b2 - b1 : b1 - b2; while (sweep <= 0) sweep += 360; if (sweep > 359.9 && p1 && p2 && dist(p1[0], p1[1], p2[0], p2[1]) > 1) sweep = 360;
    const n = Math.max(2, Math.ceil(sweep / 5)), out = [];
    for (let i = 0; i <= n; i++) { const b = b1 + (cw ? 1 : -1) * sweep * i / n, q = dest(cLat, cLon, b, r); out.push([q[1], q[0]]); }
    if (p1) out[0] = [p1[1], p1[0]]; if (p2) out[out.length - 1] = [p2[1], p2[0]];
    return out;
  }
  const circle = (cLat, cLon, r) => { const out = []; for (let i = 0; i < 72; i++) { const q = dest(cLat, cLon, i * 5, r); out.push([q[1], q[0]]); } return out; };

  // ---------- altitudes : {v: pieds, r: 'G' sol | 'M' niveau de la mer | 'F' niveau de vol} ----------
  function altText(s) {
    s = String(s == null ? '' : s).trim().toUpperCase(); if (!s) return null;
    if (/^(GND|SFC|SURFACE|ASFC|SOL)\b/.test(s)) return { v: 0, r: 'G' };
    if (/^(UNL|UNLIM|ILLIM)/.test(s)) return { v: 99999, r: 'F' };
    let m = s.match(/^FL\s*(\d+)/); if (m) return { v: +m[1] * 100, r: 'F' };
    m = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:(FT|F|M)(?![A-Z]))?\s*(AGL|ASFC|GND|SFC|AMSL|MSL|STD|AAL)?/);
    if (m) { let v = parseFloat(m[1].replace(',', '.')); if (m[2] === 'M') v *= FT; const tail = m[3] || s; return { v: Math.round(v), r: /AGL|ASFC|GND|SFC|AAL/.test(tail) ? 'G' : /STD/.test(tail) ? 'F' : 'M' }; }
    return null;
  }
  const altNum = (value, unit, datum) => {   // format openAIP : unité 0 = m, 1 = ft, 6 = FL ; référence 0 = sol, 1 = mer, 2 = STD
    if (value == null) return null; const u = typeof unit === 'string' ? unit.toUpperCase() : unit, d = typeof datum === 'string' ? datum.toUpperCase() : datum;
    let v = +value; if (!isFinite(v)) return null;
    const fl = u === 6 || u === 'FL';
    if (fl) return { v: v * 100, r: 'F' };
    if (u === 0 || u === 'M') v *= FT;
    const r = d === 0 || d === 'GND' || d === 'AGL' ? 'G' : d === 2 || d === 'STD' ? 'F' : 'M';
    return { v: Math.round(v), r };
  };

  const ringBox = ring => { let w = 180, s = 90, e = -180, n = -90; for (const [x, y] of ring) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; } return [w, s, e, n]; };
  function mkItem(o) {   // fiche d'espace normalisée (compacte : sera stockée telle quelle)
    let ring = (o.p || []).filter(q => isFinite(q[0]) && isFinite(q[1])); if (ring.length < 3) return null;
    const a = ring[0], z = ring[ring.length - 1]; if (a[0] !== z[0] || a[1] !== z[1]) ring = ring.concat([a]);
    const t = String(o.t || 'OTHER').toUpperCase(); if (SKIP.has(t)) return null;
    const lo = o.lo || { v: 0, r: 'G' }, hi = o.hi || { v: 99999, r: 'F' };
    return { n: String(o.n || t).slice(0, 80), t, c: /^[A-G]$/.test(o.c || '') ? o.c : '', lo: lo.v, loR: lo.r, hi: hi.v, hiR: hi.r, h: o.h ? String(o.h).slice(0, 240) : '', f: o.f || '', p: ring.map(q => [Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5]), b: ringBox(ring) };
  }

  // ---------- coordonnées ----------
  function ll(str) {   // « 46:21:56 N 001:25:39 W », « 46:21.9 N … », « 46.36 N 1.42 W » -> [lat, lon]
    const re = /([0-9:.]+)\s*([NSEW])/gi, v = []; let m;
    while ((m = re.exec(str))) { const p = m[1].split(':').map(parseFloat); let d = p[0] + (p[1] || 0) / 60 + (p[2] || 0) / 3600; if (/[SW]/i.test(m[2])) d = -d; v.push([m[2].toUpperCase(), d]); }
    if (v.length < 2) return null; const la = v.find(x => /[NS]/.test(x[0])), lo = v.find(x => /[EW]/.test(x[0])); return la && lo ? [la[1], lo[1]] : null;
  }

  // ---------- OpenAIR ----------
  function parseOpenAir(txt) {
    const out = []; let cur = null, X = null, cw = true;
    const flush = () => { if (cur) { const it = mkItem({ n: cur.n, t: cur.t, c: cur.c, lo: cur.lo, hi: cur.hi, f: cur.f, p: cur.p }); if (it) out.push(it); } cur = null; };
    for (const raw of String(txt).split(/\r?\n/)) {
      const line = raw.replace(/\*.*$/, '').trim(); if (!line) continue;
      const m = line.match(/^([A-Za-z]{1,2})\s+(.*)$/), tag = (m ? m[1] : line.slice(0, 2)).toUpperCase(), rest = m ? m[2].trim() : '';
      if (tag === 'AC') { flush(); const ac = rest.toUpperCase(); cur = { n: '', t: ({ R: 'R', Q: 'D', P: 'P', W: 'GLIDING', GP: 'GP', GSEC: 'GLIDING' })[ac] || (/^[A-G]$/.test(ac) ? 'CTA' : ac), c: /^[A-G]$/.test(ac) ? ac : '', lo: null, hi: null, f: '', p: [] }; X = null; cw = true; continue; }
      if (!cur) continue;
      if (tag === 'AN') cur.n = rest; else if (tag === 'AH') cur.hi = altText(rest); else if (tag === 'AL') cur.lo = altText(rest);
      else if (tag === 'AY') { const y = rest.toUpperCase(); cur.t = y; } else if (tag === 'AF') cur.f = rest;
      else if (tag === 'V') { const mm = rest.match(/^([XD])\s*=\s*(.*)$/i); if (mm) { if (mm[1].toUpperCase() === 'X') X = ll(mm[2]); else cw = !/^-/.test(mm[2].trim()); } }
      else if (tag === 'DP') { const p = ll(rest); if (p) cur.p.push([p[1], p[0]]); }
      else if (tag === 'DC' && X) { const r = parseFloat(rest) * NM; if (r > 0) cur.p = circle(X[0], X[1], r); }
      else if (tag === 'DA' && X) { const a = rest.split(',').map(parseFloat); if (a.length >= 3) { const pts = arcAngles(X[0], X[1], a[0] * NM, a[1], a[2], cw); cur.p.push(...pts); } }
      else if (tag === 'DB' && X) { const parts = rest.split(','); if (parts.length >= 2) { const p1 = ll(parts[0]), p2 = ll(parts[1]); if (p1 && p2) cur.p.push(...arc(X[0], X[1], p1, p2, cw)); } }
    }
    flush(); return out;
  }

  // ---------- GeoJSON (format openAIP et variantes) ----------
  function parseGeoJson(obj) {
    const out = [], feats = obj && obj.type === 'FeatureCollection' ? obj.features : Array.isArray(obj) ? obj : obj && obj.items ? obj.items : [];
    for (const f of feats) {
      const pr = f.properties || f, g = f.geometry; if (!g) continue;
      const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
      const tv = pr.type, t = typeof tv === 'number' ? (OAIP_TYPE[tv] || 'OTHER') : String(tv || pr.category || 'OTHER').toUpperCase();
      const cv = pr.icaoClass != null ? pr.icaoClass : pr.class, c = typeof cv === 'number' ? (OAIP_CLASS[cv] || '') : String(cv || '').toUpperCase();
      const L = pr.lowerLimit, U = pr.upperLimit;
      const lo = L && typeof L === 'object' ? altNum(L.value, L.unit, L.referenceDatum) : altText(pr.lower || L), hi = U && typeof U === 'object' ? altNum(U.value, U.unit, U.referenceDatum) : altText(pr.upper || U);
      const hrs = Array.isArray(pr.hoursOfOperation) ? '' : (pr.hoursOfOperation && pr.hoursOfOperation.operatingHours ? JSON.stringify(pr.hoursOfOperation.operatingHours) : '');
      for (const r of rings) { const it = mkItem({ n: pr.name, t, c, lo, hi, h: hrs || pr.remarks || '', p: r }); if (it) out.push(it); }
    }
    return out;
  }

  // ---------- XML léger (le DOMParser n'existe pas hors navigateur, et celui-ci est assez rapide) ----------
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unent = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] || m));
  function xmlTree(txt) {
    const root = { tag: '#', a: {}, k: [], t: '' }, stack = [root];
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(txt))) {
      if (m[2]) { if (stack.length > 1) stack.pop(); }
      else if (m[3]) {
        const node = { tag: m[3], a: {}, k: [], t: '' };
        if (m[4]) for (const am of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.a[am[1]] = unent(am[2] != null ? am[2] : am[3]);
        stack[stack.length - 1].k.push(node); if (!m[5]) stack.push(node);
      } else if (m[1] != null) stack[stack.length - 1].t += m[1];
      else if (m[6] != null) { const s = m[6].trim(); if (s) stack[stack.length - 1].t += unent(s); }
    }
    return root;
  }
  const kid = (n, tag) => n && n.k.find(c => c.tag === tag) || null, kids = (n, tag) => n ? n.k.filter(c => c.tag === tag) : [];
  const txt = (n, tag) => { const c = kid(n, tag); return c ? c.t.trim() : ''; };
  const mid = (n, tag) => { const c = kid(n, tag); return c ? c.a.mid || '' : ''; };

  function geo(s) {   // « 463519.00N », « 0010530.50W », « 46.5886N » ou « 46.5886 » -> degrés
    s = String(s || '').trim(); let m = s.match(/^(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)\s*([NSEW])$/i);
    if (m) { const d = +m[1] + (+m[2]) / 60 + (+m[3]) / 3600; return /[SW]/i.test(m[4]) ? -d : d; }
    m = s.match(/^(-?\d+(?:\.\d+)?)\s*([NSEW])?$/i); if (m) { const d = parseFloat(m[1]); return m[2] && /[SW]/i.test(m[2]) ? -Math.abs(d) : d; }
    return NaN;
  }
  const lenM = (v, u) => { v = parseFloat(v); if (!isFinite(v)) return null; u = String(u || 'M').toUpperCase(); return u === 'FT' ? v / FT : u === 'KM' ? v * 1000 : u === 'NM' ? v * NM : v; };
  function aixmAlt(code, val, uom) {
    val = String(val || '').trim().toUpperCase(); code = String(code || '').toUpperCase(); uom = String(uom || '').toUpperCase();
    if (val === 'UNL') return { v: 99999, r: 'F' }; if (val === 'GND' || val === 'SFC') return { v: 0, r: 'G' };
    let v = parseFloat(val); if (!isFinite(v)) return null;
    if (uom === 'FL' || (code === 'STD' && !uom)) return { v: v * 100, r: 'F' };
    if (uom === 'M') v *= FT; else if (uom === 'KM') v *= 1000 * FT;
    return { v: Math.round(v), r: code === 'STD' ? 'F' : code === 'HEI' ? 'G' : 'M' };
  }
  const SURF = { ASPH: 'ASP', CONC: 'CON', GRASS: 'GRS', GRASSED: 'GRS', GRAVEL: 'GRV', SAND: 'SAN', WATER: 'WATER', SNOW: 'SNOW', ICE: 'ICE', TURF: 'GRS', EARTH: 'DIRT', MACADAM: 'ASP', BITUMEN: 'ASP' };
  const FQ = { TWR: 'TWR', GND: 'GND', APP: 'APP', ATIS: 'ATIS', AFIS: 'AFIS', INFO: 'AFIS', FIS: 'FIS', 'A/A': 'A/A', AD: 'A/A', RDO: 'A/A', CTAF: 'CTAF', DEP: 'DEP', ACC: 'ACC', CLD: 'CLNC', VOLMET: 'ATIS', ATZ: 'AFIS' };

  function parseAixm(text) {
    const root = xmlTree(text), snap = root.k.find(n => /AIXM/i.test(n.tag));
    if (!snap) throw new Error('fichier non reconnu : prends l’export AIXM 4.5 du SIA (AIXM4.5_all_FR_OM_….xml)');
    const cycle = (snap.a.effective || snap.a.origin || '').slice(0, 10), by = {};
    for (const n of snap.k) (by[n.tag] = by[n.tag] || []).push(n);
    const counts = { ase: (by.Ase || []).length, ahp: (by.Ahp || []).length, rwy: (by.Rwy || []).length, fqy: (by.Fqy || []).length };

    // --- frontières (segments FNT)
    const gbr = {};
    for (const g of by.Gbr || []) { const id = mid(g, 'GbrUid'); gbr[id] = kids(g, 'Gbv').map(v => [geo(txt(v, 'geoLong')), geo(txt(v, 'geoLat'))]).filter(p => isFinite(p[0]) && isFinite(p[1])); }
    const nearest = (pts, p) => { let bi = 0, bd = 1e18; pts.forEach((q, i) => { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; bi = i; } }); return bi; };

    // --- espaces aériens
    const ase = {};
    for (const a of by.Ase || []) { const u = kid(a, 'AseUid'); if (u) ase[u.a.mid || ''] = { u, a }; }
    const airspaces = [];
    for (const b of by.Abd || []) {
      const id = mid(kid(b, 'AbdUid'), 'AseUid'), A = ase[id]; if (!A) continue;
      const pts = []; let done = false;
      for (const v of kids(b, 'Avx')) {
        const ty = txt(v, 'codeType').toUpperCase(), la = geo(txt(v, 'geoLat')), lo = geo(txt(v, 'geoLong')), cla = geo(txt(v, 'geoLatArc')), clo = geo(txt(v, 'geoLongArc')), rad = lenM(txt(v, 'valRadiusArc'), txt(v, 'uomRadiusArc') || 'NM');
        if (ty === 'CIR' && isFinite(cla) && isFinite(clo) && rad) { pts.length = 0; pts.push(...circle(cla, clo, rad)); done = true; break; }
        if (!isFinite(la) || !isFinite(lo)) continue;
        const prev = pts.length ? pts[pts.length - 1] : null;
        if ((ty === 'CWA' || ty === 'CCA') && prev && isFinite(cla) && isFinite(clo)) pts.push(...arc(cla, clo, [prev[1], prev[0]], [la, lo], ty === 'CWA').slice(1));
        else if (ty === 'FNT') { const gid = mid(v, 'GbrUid'), g = gbr[gid]; if (prev && g && g.length > 1) { const i = nearest(g, prev), j = nearest(g, [lo, la]); pts.push(...(i <= j ? g.slice(i + 1, j + 1) : g.slice(j, i).reverse())); } pts.push([lo, la]); }
        else pts.push([lo, la]);
      }
      if (!pts.length) continue; void done;
      const t = A.u.k.find(c => c.tag === 'codeType'), a = A.a, ty = (t ? t.t.trim() : '').toUpperCase(), name = txt(a, 'txtName') || txt(A.u, 'codeId');
      const it = mkItem({ n: name, t: ty, c: txt(a, 'codeClass'), lo: aixmAlt(txt(a, 'codeDistVerLower'), txt(a, 'valDistVerLower'), txt(a, 'uomDistVerLower')), hi: aixmAlt(txt(a, 'codeDistVerUpper'), txt(a, 'valDistVerUpper'), txt(a, 'uomDistVerUpper')), h: txt(a, 'txtRmk'), p: pts });
      if (it) airspaces.push(it);
    }

    // --- aérodromes, pistes, fréquences
    const ahp = {}, aerodromes = {};
    for (const a of by.Ahp || []) {
      const u = kid(a, 'AhpUid'), code = (txt(a, 'codeIcao') || txt(u, 'codeId')).toUpperCase(); if (!/^[A-Z]{4}$/.test(code)) continue;
      const la = geo(txt(a, 'geoLat')), lo = geo(txt(a, 'geoLong')); if (!isFinite(la) || !isFinite(lo)) continue;
      const el = parseFloat(txt(a, 'valElev')), eu = txt(a, 'uomDistVer').toUpperCase();
      ahp[u.a.mid || ''] = code; aerodromes[code] = { name: txt(a, 'txtName'), lat: la, lon: lo, elev: isFinite(el) ? Math.round(eu === 'M' ? el * FT : el) : null, rw: [], fr: [] };
    }
    const rdn = {};   // cap vrai de chaque sens de piste
    for (const d of by.Rdn || []) { const u = kid(d, 'RdnUid'), rid = mid(u, 'RwyUid'), ds = txt(u, 'txtDesig'), h = parseFloat(txt(d, 'valTrueBrg')); if (rid && ds && isFinite(h)) rdn[rid + '|' + ds] = h; }
    for (const r of by.Rwy || []) {
      const u = kid(r, 'RwyUid'), code = ahp[mid(u, 'AhpUid')]; if (!code) continue;
      const ds = txt(u, 'txtDesig'), [le, he] = ds.split('/'), rid = u.a.mid || '';
      const len = lenM(txt(r, 'valLen'), txt(r, 'uomDimRwy')), wid = lenM(txt(r, 'valWid'), txt(r, 'uomDimRwy')), comp = txt(r, 'codeComposition').toUpperCase();
      aerodromes[code].rw.push([le || ds, he || '', len ? Math.round(len * FT) : null, wid ? Math.round(wid * FT) : null, SURF[comp] || comp || '', 0, /CLSD|CLOSED/i.test(txt(r, 'codeSts')) ? 1 : 0, rdn[rid + '|' + le] != null ? rdn[rid + '|' + le] : null, rdn[rid + '|' + he] != null ? rdn[rid + '|' + he] : null]);
    }
    // chaîne fréquence -> service -> unité -> aérodrome (le schéma varie un peu : on suit tous les liens connus)
    const serAhp = {}, uniAhp = {}, serUni = {}, serType = {};
    const walk = (x, d, out) => { if (d > 3) return out; for (const c of x.k) { out.push(c); walk(c, d + 1, out); } return out; };
    for (const n of snap.k) {   // éléments de liaison : tout élément qui cite un aérodrome avec un service ou une unité
      if (['Ahp', 'Rwy', 'Rdn', 'Fqy', 'Ase', 'Abd', 'Gbr'].includes(n.tag)) continue;
      const flat = walk(n, 0, []), ah = flat.find(c => c.tag === 'AhpUid'), un = flat.find(c => c.tag === 'UniUid'), se = flat.find(c => c.tag === 'SerUid'), code = ah && ahp[ah.a.mid || ''];
      if (!code) continue;
      if (se) serAhp[se.a.mid || ''] = code; else if (un) uniAhp[un.a.mid || ''] = code;
    }
    for (const s of by.Ser || []) { const su = kid(s, 'SerUid'); if (!su) continue; const id = su.a.mid || '', uu = kid(su, 'UniUid'); if (uu) serUni[id] = uu.a.mid || ''; serType[id] = (txt(su, 'codeType') || txt(s, 'codeType')).toUpperCase(); }
    let linked = 0;
    for (const f of by.Fqy || []) {
      const fu = kid(f, 'FqyUid'), sm = mid(fu, 'SerUid'), mhz = parseFloat(txt(f, 'valFreqTrans') || txt(fu, 'valFreqTrans') || txt(f, 'valFreqRec')); if (!sm || !isFinite(mhz)) continue;
      const code = serAhp[sm] || uniAhp[serUni[sm]]; if (!code || !aerodromes[code]) continue;
      const ty = serType[sm] || '', desc = txt(f, 'txtRmk') || ty; aerodromes[code].fr.push([FQ[ty] || ty || 'A/A', desc, Math.round(mhz * 1000) / 1000]); linked++;
    }
    counts.frLinked = linked; counts.aerodromes = Object.keys(aerodromes).length; counts.airspaces = airspaces.length;
    return { cycle, airspaces, aerodromes, counts };
  }

  // ---------- ZIP (le SIA livre ses exports zippés) ----------
  async function unzip(bytes, pick) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let e = bytes.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('archive ZIP illisible');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const ents = [];
    for (let i = 0; i < n && dv.getUint32(p, true) === 0x02014b50; i++) {
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      ents.push({ method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true), off: dv.getUint32(p + 42, true), name: new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl)) });
      p += 46 + nl + xl + cl;
    }
    const cand = ents.filter(x => pick.test(x.name)).sort((a, b) => b.usize - a.usize)[0]; if (!cand) throw new Error('aucun fichier XML dans l’archive : ' + ents.map(x => x.name).join(', '));
    const lo = cand.off, nl = dv.getUint16(lo + 26, true), xl = dv.getUint16(lo + 28, true), data = bytes.subarray(lo + 30 + nl + xl, lo + 30 + nl + xl + cand.csize);
    if (cand.method === 0) return { name: cand.name, bytes: data };
    if (cand.method !== 8) throw new Error('compression ZIP non gérée');
    if (typeof DecompressionStream === 'undefined') throw new Error('décompression indisponible sur ce téléphone : dézippe le fichier puis importe le .xml');
    const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(data); w.close();
    return { name: cand.name, bytes: new Uint8Array(await new Response(ds.readable).arrayBuffer()) };
  }

  // ---------- détection automatique du format ----------
  async function parseAny(bytes, name) {   // -> { kind, airspaces, aerodromes?, cycle?, counts? }
    let nm = name || '';
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) { const f = await unzip(bytes, /AIXM.*\.xml$/i.test(nm) ? /./ : /\.xml$/i); const inner = await unzip(bytes, /AIXM4\.5.*\.xml$/i).catch(() => f); bytes = inner.bytes; nm = inner.name; }
    const text = new TextDecoder('utf-8').decode(bytes), head = text.slice(0, 3000);
    if (/<AIXM/i.test(head) || /\.xml$/i.test(nm) && /AIXM/i.test(text.slice(0, 20000))) { const r = parseAixm(text); r.kind = 'aixm'; return r; }
    if (/^\s*[\[{]/.test(text)) { const j = JSON.parse(text); return { kind: 'geojson', airspaces: parseGeoJson(j) }; }
    if (/^\s*(AC|\*)\s/m.test(head) || /\nAC\s+\S/.test(head)) return { kind: 'openair', airspaces: parseOpenAir(text) };
    if (/<OPENAIP/i.test(head)) throw new Error('format openAIP XML non géré : prends le GeoJSON ou l’OpenAIR');
    throw new Error('format de fichier non reconnu (attendu : ZIP/XML du SIA, OpenAIR ou GeoJSON)');
  }

  return { parseOpenAir, parseGeoJson, parseAixm, parseAny, unzip, xmlTree, altText, mkItem, dest, bearing, dist, circle, ll, geo };
})();
