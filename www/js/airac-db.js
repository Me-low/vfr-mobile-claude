// Base aérodromes locale (OurAirports, comme ton appli PC) + cycle AIRAC (28 jours)
const AirDB = (() => {
  const KEY = 'vfr.airdb.v1', EPOCH = Date.UTC(2025, 0, 23), D = 28 * 864e5;
  const SRC = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv';
  const XKEY = 'vfr.airdb.x.v1', SRC_RW = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/runways.csv', SRC_FR = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airport-frequencies.csv';
  let db = null, idx = {}, ex = null; try { ex = JSON.parse(localStorage.getItem(XKEY)); } catch { }
  function airac(now = new Date()) {
    const k = Math.floor((now - EPOCH) / D), start = new Date(EPOCH + k * D), end = new Date(EPOCH + (k + 1) * D);
    const y = start.getUTCFullYear(); let first = k;
    while (new Date(EPOCH + (first - 1) * D).getUTCFullYear() === y) first--;
    return { id: String(y % 100).padStart(2, '0') + String(k - first + 1).padStart(2, '0'), start, end, daysLeft: Math.ceil((end - now) / 864e5) };
  }
  function index() { idx = {}; if (db) for (const a of db.list) idx[a[0]] = a; }
  function load() { try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; } index(); }
  function parseCsv(t) {
    const rows = []; let r = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { r.push(f); f = ''; }
      else if (c === '\n') { r.push(f); rows.push(r); r = []; f = ''; }
      else if (c !== '\r') f += c;
    }
    if (f || r.length) { r.push(f); rows.push(r); }
    return rows;
  }
  async function update() {
    const rows = parseCsv(await (await fetch(SRC)).text()), h = rows[0], c = n => h.indexOf(n);
    const [iT, iN, iLa, iLo, iE, iI, iG] = ['type', 'name', 'latitude_deg', 'longitude_deg', 'elevation_ft', 'icao_code', 'gps_code'].map(c);
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i], code = (r[iI] || r[iG] || '').toUpperCase();
      if (!/^(small|medium|large)_airport$/.test(r[iT]) || !/^[A-Z]{4}$/.test(code)) continue;
      const la = parseFloat(r[iLa]), lo = parseFloat(r[iLo]);
      if (isFinite(la) && isFinite(lo)) list.push([code, r[iN], la, lo, parseInt(r[iE]) || null]);
    }
    if (list.length < 1000) throw new Error('base incomplète');           // contrôle d'intégrité
    const nd = { airac: airac().id, date: Date.now(), list };
    localStorage.setItem(KEY, JSON.stringify(nd));                         // l'ancienne base reste si ça échoue
    db = nd; index();
  }
  async function updateExtra() {   // pistes et fréquences des aérodromes d'Europe (contrôle d'intégrité avant remplacement)
    const eu = new Set(db.list.filter(a => a[2] > 34 && a[2] < 72 && a[3] > -25 && a[3] < 45).map(a => a[0]));
    const [rt, ft] = await Promise.all([fetch(SRC_RW).then(r => r.text()), fetch(SRC_FR).then(r => r.text())]);
    const R = parseCsv(rt), F = parseCsv(ft), rh = R[0], fh = F[0], rc = n => rh.indexOf(n), fc = n => fh.indexOf(n), num = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
    const rw = {}, fr = {};
    for (let i = 1; i < R.length; i++) { const r = R[i], id = r[rc('airport_ident')]; if (!eu.has(id)) continue;
      (rw[id] = rw[id] || []).push([r[rc('le_ident')], r[rc('he_ident')], num(r[rc('length_ft')]), num(r[rc('width_ft')]), r[rc('surface')] || '', r[rc('lighted')] === '1' ? 1 : 0, r[rc('closed')] === '1' ? 1 : 0, num(r[rc('le_heading_degT')]), num(r[rc('he_heading_degT')])]); }
    for (let i = 1; i < F.length; i++) { const r = F[i], id = r[fc('airport_ident')]; if (!eu.has(id)) continue; const m = num(r[fc('frequency_mhz')]); if (m) (fr[id] = fr[id] || []).push([r[fc('type')], r[fc('description')], m]); }
    if (Object.keys(rw).length < 500) throw new Error('pistes incomplètes');
    const nx = { t: Date.now(), airac: airac().id, rw, fr }; localStorage.setItem(XKEY, JSON.stringify(nx)); ex = nx;
  }
  async function ensureFresh(force) {
    let ok = true;
    if (force || !db || db.airac !== airac().id) { try { await update(); } catch (e) { ok = false; } }
    if (db && (force || !ex || ex.airac !== airac().id)) { try { await updateExtra(); } catch (e) { } }
    return ok;
  }
  function status() {
    const cur = airac();
    if (!db) return { lvl: 'red', txt: `AIRAC ${cur.id} : aucune base, mise à jour requise` };
    const dt = new Date(db.date).toLocaleDateString('fr-FR');
    return db.airac === cur.id
      ? { lvl: 'green', txt: `AIRAC ${cur.id} : base à jour (${dt}), fin du cycle dans ${cur.daysLeft} j` }
      : { lvl: 'orange', txt: `Base du cycle ${db.airac}, cycle actuel ${cur.id} : mise à jour nécessaire` };
  }
  load();
  // Données officielles du SIA (export AIXM 4.5 importé depuis l'onglet Réglages) : elles priment sur OurAirports pour les terrains qu'elles couvrent
  const SKEY = 'vfr.sia.v1'; let sia = null, merged = null; try { sia = JSON.parse(localStorage.getItem(SKEY)); } catch { }
  const mergedList = () => {
    if (!sia) return db ? db.list : []; if (merged && merged.src === (db && db.list)) return merged.v;
    const sl = Object.entries(sia.ad).map(([k, a]) => [k, a.name, a.lat, a.lon, a.elev]);
    merged = { src: db && db.list, v: (db ? db.list.filter(a => !sia.ad[a[0]]) : []).concat(sl) }; return merged.v;
  };
  const siaOf = icao => sia && sia.ad[(icao || '').toUpperCase()];
  const setSia = d => { sia = d && d.ad && Object.keys(d.ad).length ? d : null; merged = null; if (sia) localStorage.setItem(SKEY, JSON.stringify(sia)); else localStorage.removeItem(SKEY); };
  const extra = icao => { const k = (icao || '').toUpperCase(), s = siaOf(k);
    return { rw: s && s.rw.length ? s.rw : (ex && ex.rw[k]) || [], fr: s && s.fr.length ? s.fr : (ex && ex.fr[k]) || [] }; };
  const statusBase = status;
  const statusAll = () => { const b = statusBase(); if (sia) b.txt += ` · données SIA officielles du ${sia.cycle || '?'} (${Object.keys(sia.ad).length} terrains)`; return b; };
  return { airac, ensureFresh, status: statusAll, extra, setSia, sia: () => sia, ready: () => !!db || !!sia, list: () => mergedList(),
    get: icao => { const k = (icao || '').toUpperCase(), s = siaOf(k); if (s) return { icao: k, name: s.name, lat: s.lat, lon: s.lon, elev: s.elev, src: 'SIA' };
      const a = idx[k]; return a ? { icao: a[0], name: a[1], lat: a[2], lon: a[3], elev: a[4] } : null; } };
})();
