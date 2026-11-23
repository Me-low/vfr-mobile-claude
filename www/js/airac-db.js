// Base aérodromes locale (OurAirports, comme ton appli PC) + cycle AIRAC (28 jours)
const AirDB = (() => {
  const KEY = 'vfr.airdb.v1', EPOCH = Date.UTC(2025, 0, 23), D = 28 * 864e5;
  const SRC = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv';
  let db = null, idx = {};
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
  async function ensureFresh(force) {
    if (force || !db || db.airac !== airac().id) { try { await update(); return true; } catch (e) { return false; } }
    return true;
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
  return { airac, ensureFresh, status, ready: () => !!db, list: () => (db ? db.list : []),
    get: icao => { const a = idx[(icao || '').toUpperCase()]; return a ? { icao: a[0], name: a[1], lat: a[2], lon: a[3], elev: a[4] } : null; } };
})();
