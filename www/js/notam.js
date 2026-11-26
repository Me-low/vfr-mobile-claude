// NOTAM : récupération SOFIA (session native avec cookies), classement par règles, zones à afficher.
// Port de notam.py / geo.py. Les SUP AIP (PDF) et l'analyse par IA restent côté PC : à importer via le briefing PC.
const NOTAM = (() => {
  const SOFIA = 'https://sofia-briefing.aviation-civile.gouv.fr';
  const AD_ROLES = { ADDep: 'départ', ADDes: 'arrivée', ADDeg: 'dégagement', ADSur: 'survolé' };
  const SUBJ = { MR: 'piste', MX: 'taxiway', MA: 'aire de manœuvre', FA: 'aérodrome', FF: 'sauvetage/incendie', IL: 'ILS', IG: 'glide', CA: 'radio air-sol', OB: 'obstacle',
    OL: 'balisage obstacle', RR: 'zone réglementée', RT: 'zone réglementée temporaire', RP: 'zone interdite', RD: 'zone dangereuse', WU: 'drones/aéromodélisme', WP: 'parachutisme', AT: 'services ATS', SE: "service d'information de vol" };
  const COND = { LC: 'fermé(e)', AS: 'hors service', AU: 'non disponible', LT: 'limité(e)', CE: 'érigé(e)' };
  const SEV = { INFO: 0, IMPORTANT: 1, CRITIQUE: 2 };
  const plain = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const texte = n => (n.multiLanguage && n.multiLanguage.itemE) || n.itemE || '';
  const int = (v, d = 0) => { const x = parseInt(v, 10); return isNaN(x) ? d : x; };
  const nid = n => `${n.nof || ''}-${n.series || ''}${String(int(n.number)).padStart(4, '0')}/${String(int(n.year)).padStart(2, '0')}`;
  const decodeQ = n => { const q = n.qLine || {}, a = q.code23 || '', b = q.code45 || ''; return `${SUBJ[a] || a || '?'} / ${COND[b] || b || '?'}`; };
  function parseDt(s) {
    if (typeof s !== 'string' || /^PERM/i.test(s.trim())) return null;
    let t = s.trim(); if (!/(Z|[+-]\d\d:?\d\d)$/i.test(t)) t += 'Z';
    const d = new Date(t); return isNaN(d) ? null : d;
  }

  // ---- SOFIA ----
  async function fetchPib(route, start, duree, flLower, flUpper, couloir, rayon) {
    const NS = plug('NetSession'); if (!NS) throw new Error('module réseau natif indisponible (voir Réglages > Diagnostic)');
    const p2 = n => String(n).padStart(2, '0'), iso = start.toISOString().slice(0, 19) + 'Z';
    const uuid = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
    const form = [[':operation', 'postNarrowRoutePibRequest'], ['operation', 'postNarrowRoutePibRequest'], ['valid_from', iso], ['duration', String(duree).padStart(4, '0')], ['traffic', 'V'],
      ['fl_lower', String(flLower)], ['fl_upper', String(flUpper)], ['width', String(couloir)], ['radiusAD', String(rayon)], ...route.map(r => ['route[]', r]), ['uuid', uuid],
      ['isFromSofia', 'true'], ['target', '#aside-target'], ['href', '/sofia/pages/notamroute.html'], ['typeVol', 'N'],
      ['departure_date', `${p2(start.getUTCDate())}-${p2(start.getUTCMonth() + 1)}-${start.getUTCFullYear()}`], ['departure_time', p2(start.getUTCHours()) + p2(start.getUTCMinutes())],
      ['lang', 'fr'], ['routeVal', 'false']];
    const r = await NS.run({ steps: [{ method: 'GET', url: SOFIA + '/sofia/pages/notamform.html', timeout: 20 },
      { method: 'POST', url: SOFIA + '/sofia', form, timeout: 60, headers: { Referer: SOFIA + '/sofia/pages/notamform.html', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' } }] });
    if (r.status >= 400) throw new Error('SOFIA a répondu ' + r.status);
    const j = JSON.parse(r.body);
    if (String(j['status.code']) !== '200') throw new Error('Réponse SOFIA inattendue : ' + r.body.slice(0, 200));
    return JSON.parse(j['status.message']);
  }
  function walk(node, role, out) {
    if (Array.isArray(node)) node.forEach(v => walk(v, role, out));
    else if (node && typeof node === 'object') {
      if ('qLine' in node && 'itemE' in node) { out.push([role, node]); return; }
      for (const [k, v] of Object.entries(node)) walk(v, (k in AD_ROLES || k === 'FIR' || k === 'Other') ? k : role, out);
    }
  }
  function collect(pib, ws, we, dep, arr) {
    const raw = []; walk((pib && pib.listnotams) || {}, null, raw);
    const seen = new Set(), out = [];
    for (let [role, n] of raw) {
      if (!(role in AD_ROLES)) { const lieu = (n.itemA || '').trim().toUpperCase(); if (lieu && lieu === dep) role = 'ADDep'; else if (lieu && lieu === arr) role = 'ADDes'; }
      const id = nid(n); if (seen.has(id)) continue; seen.add(id);
      const a = parseDt(n.startValidity), b = parseDt(n.endValidity);
      if ((a && a > we) || (b && b < ws)) continue;
      out.push({ id, role, n });
    }
    return out;
  }

  // ---- horaires et altitudes ----
  const FR_DAYS = { LUN: 'MON', MAR: 'TUE', MER: 'WED', JEU: 'THU', VEN: 'FRI', SAM: 'SAT', DIM: 'SUN' }, DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  function creneauHint(itemD, ws, we, vf, vt) {
    let d = (itemD || '').trim().toUpperCase().replace(/\s+/g, ' ');
    for (const [fr, en] of Object.entries(FR_DAYS)) d = d.replace(new RegExp(`\\b${fr}\\b`, 'g'), en);
    if (/^(?:\d{4}-\d{4}\s*)+$/.test(d)) {
      const slots = [...d.matchAll(/(\d{4})-(\d{4})/g)].map(m => [int(m[1]), int(m[2])]); let overlap = false;
      let day = Date.UTC(ws.getUTCFullYear(), ws.getUTCMonth(), ws.getUTCDate()) - 864e5;
      while (day <= we.getTime() && !overlap) {
        for (const [a, b] of slots) {
          let s0 = day + (Math.floor(a / 100) * 60 + a % 100) * 6e4, e0 = day + (Math.floor(b / 100) * 60 + b % 100) * 6e4;
          if (e0 <= s0) e0 += 864e5; if (vf && s0 < vf) s0 = vf.getTime(); if (vt && e0 > vt) e0 = vt.getTime();
          if (s0 < e0 && s0 < we && e0 > ws) { overlap = true; break; }
        }
        day += 864e5;
      }
      return `Créneau ${d} UTC : ${overlap ? 'RECOUPE' : 'ne recoupe pas'} la fenêtre de vol.`;
    }
    const m = d.match(/^([A-Z]{3})-([A-Z]{3}) H24$/);
    if (m && DAYS.includes(m[1]) && DAYS.includes(m[2])) {
      const i = DAYS.indexOf(m[1]), j = DAYS.indexOf(m[2]), wanted = new Set();
      if (i <= j) for (let k = i; k <= j; k++) wanted.add(k); else { for (let k = i; k < 7; k++) wanted.add(k); for (let k = 0; k <= j; k++) wanted.add(k); }
      const wd = x => (new Date(x).getUTCDay() + 6) % 7, touched = new Set(); let t = ws.getTime();
      while (t <= we.getTime()) { touched.add(wd(t)); t += 6 * 36e5; } touched.add(wd(we.getTime()));
      return `${d} : ${[...touched].some(x => wanted.has(x)) ? 'RECOUPE' : 'ne recoupe pas'} la fenêtre de vol.`;
    }
    return null;
  }
  function calcOverlaps(it, ws, we, altVol) {
    const n = it.n, q = n.qLine || {}, lowFt = int(q.lower, 0) * 100, upperFl = int(q.upper, 999), upFt = upperFl < 999 ? upperFl * 100 : 99999;
    let alt;
    if (lowFt <= altVol && altVol <= upFt) alt = 'DANS';
    else if (altVol - 1000 <= upFt && upFt < altVol) alt = 'ZONE_JUSTE_SOUS';
    else if (altVol < lowFt && lowFt <= altVol + 700) alt = 'ZONE_JUSTE_AU_DESSUS';
    else alt = 'LOIN';
    const itemD = (n.itemD || '').trim().toUpperCase(); let timeOk;
    if (!itemD) timeOk = true;
    else { timeOk = null; const c = creneauHint(itemD, ws, we, parseDt(n.startValidity), parseDt(n.endValidity)); if (c) timeOk = !c.includes('ne recoupe pas'); }
    return [alt, timeOk];
  }
  const limStr = it => { const q = it.n.qLine || {}, lo = int(q.lower, 0), up = int(q.upper, 999), l = lo ? lo * 100 : 0, u = up < 999 ? up * 100 : 99999; return [l ? `${l} ft` : 'SFC', u < 99999 ? `${u} ft` : 'UNL']; };
  function natureOf(it) {
    const q = it.n.qLine || {}, c23 = q.code23 || '', c45 = q.code45 || '', t = texte(it.n).toUpperCase().trimStart();
    if (/^(NOTAM TRIGGER|TRIGGER NOTAM)/.test(t)) return 'NOTAM_TRIGGER';
    if ('RDP'.includes(c23[0] || '-')) { if (c45 === 'CA') return 'ZONE_ACTIVEE'; if (c45 === 'TT' && /\bACTIV/.test(t)) return 'ZONE_ACTIVEE'; }
    if (c23[0] === 'W') return 'ACTIVITE';
    return 'AUTRE';
  }

  // ---- classement par règles (identique à rule_class de notam.py) ----
  const TRIGGER_RE = /ACTIV[A-Z]{0,8}\s[^.]{0,60}PAR NOTAM|ANNONCEE? PAR NOTAM/;
  function ruleClass(it, flMax, altVol, ws, we) {
    const n = it.n, q = n.qLine || {};
    if (!(q.traffic || '').includes('V')) return ['INFO', 'réservé aux vols IFR (Q-line)'];
    if (int(q.lower, 0) > flMax) return ['INFO', `au-dessus du FL${flMax}`];
    const c23 = q.code23 || '', c45 = q.code45 || '', roleLbl = AD_ROLES[it.role], nearAd = ['ADDep', 'ADDes', 'ADDeg'].includes(it.role), t = texte(n).toUpperCase();
    if (it.alt_status === undefined || !('time_ok' in it)) { [it.alt_status, it.time_ok] = calcOverlaps(it, ws, we, altVol); }
    const alt = it.alt_status, timeOk = it.time_ok, [lo, up] = limStr(it);
    if (roleLbl && (c23 === 'MR' || c23 === 'FA') && ['LC', 'AS', 'AU'].includes(c45)) return ['CRITIQUE', `${SUBJ[c23] || c23} ${COND[c45] || c45} (${roleLbl})`];
    if (roleLbl && c23 === 'MR' && c45 === 'LT') return ['CRITIQUE', `piste limitée (${roleLbl})`];
    if (c23 === 'RP') return ['CRITIQUE', 'zone interdite'];
    if (/AERODROME FERME|AD FERME|PISTE FERMEE?|ZONE INTERDITE/.test(t)) return ['CRITIQUE', 'fermeture ou interdiction explicite dans le texte'];
    if (c23 === 'SE' && ['AU', 'AS'].includes(c45)) return ['IMPORTANT', "service d'information de vol indisponible ou dégradé"];
    if (c23 === 'AF' && /GREVE|PERTURBATION|CAPACITE|REDUCTION|RETARD/.test(t)) return ['IMPORTANT', 'perturbation des services ATS annoncée'];
    if (c23[0] === 'R' && c45 === 'CA') {
      if (timeOk === false) return ['INFO', 'zone activée mais hors de tes horaires de vol'];
      if (alt === 'LOIN') return ['INFO', `zone activée mais hors de ton altitude (zone ${lo} à ${up}, ton altitude ${altVol} ft)`];
      if (alt === 'ZONE_JUSTE_AU_DESSUS') return ['IMPORTANT', `zone activée juste au-dessus de toi (plancher ${lo}, ton altitude ${altVol} ft) : ne monte pas dedans`];
      if (alt === 'ZONE_JUSTE_SOUS') return ['IMPORTANT', `zone activée juste sous toi (plafond ${up}, ton altitude ${altVol} ft) : ne descends pas dedans`];
      return ['CRITIQUE', `zone activée (Q${c23}${c45})`];
    }
    if (c23 === 'OB' || c23 === 'OL') {
      const hs = [...t.matchAll(/(?:HEIGHT|HAUTEUR|HAUT)\s*:?\s*(\d+)\s*FT/g)].map(m => +m[1]), ts = [...t.matchAll(/(?:ELEV|ALT AU SOMMET|ALT SOMMET)\s*:?\s*(\d+)\s*FT/g)].map(m => +m[1]);
      const hAgl = hs.length ? Math.max(...hs) : null, top = ts.length ? Math.max(...ts) : hAgl;
      if (top !== null && top < altVol - 1000) {
        if (nearAd && hAgl !== null && hAgl >= 100) return ['IMPORTANT', `obstacle de ${hAgl} ft près de l'aérodrome (${roleLbl})`];
        if (nearAd) return ['INFO', `obstacle bas (< 100 ft) près de l'aérodrome (${roleLbl}), sans effet en croisière`];
        return ['INFO', `obstacle sous ton altitude de vol (sommet ${top} ft, ton altitude ${altVol} ft)`];
      }
      if (top === null && alt === 'LOIN') return ['INFO', `obstacle hors de ton altitude (limite Q : ${up}, ton altitude ${altVol} ft)`];
      if (roleLbl) return ['IMPORTANT', `obstacle près de l'aérodrome (${roleLbl})`];
      if (c23 === 'OL' || c45 === 'AS') return ['IMPORTANT', "balisage d'obstacle hors service"];
      if (/BALISAGE\s*:?\s*NIL|NON BALISE/.test(t)) return ['IMPORTANT', 'obstacle NON balisé (BALISAGE : NIL)'];
      return ['IMPORTANT', 'obstacle balisé'];
    }
    if (/OISEAUX|MOUETTES|BIRDS|ANIMAUX/.test(t)) return ['IMPORTANT', 'danger animalier signalé (oiseaux)'];
    if (c23[0] === 'W') {
      if (timeOk === false) return ['INFO', 'activité hors de tes horaires de vol'];
      if (alt === 'LOIN') return ['INFO', `activité hors de ton altitude (limites ${lo} à ${up}, ton altitude ${altVol} ft)`];
      if (alt === 'ZONE_JUSTE_SOUS') return ['IMPORTANT', `activité juste sous toi (max ${up}) : ne descends pas dedans`];
      if (alt === 'ZONE_JUSTE_AU_DESSUS') return ['IMPORTANT', `activité juste au-dessus de toi (min ${lo}) : ne monte pas dedans`];
      return ['IMPORTANT', 'activité aérienne signalée sur ton altitude'];
    }
    if (/^(NOTAM TRIGGER|TRIGGER NOTAM)/.test(t.trimStart())) {
      if (alt === 'LOIN') return ['INFO', `NOTAM trigger : zones hors de ton altitude (limites ${lo} à ${up}, ton altitude ${altVol} ft)`];
      if (TRIGGER_RE.test(t)) return ['IMPORTANT', 'NOTAM trigger : activation annoncée par NOTAM — zone peut être activée pendant le vol'];
      return ['IMPORTANT', 'NOTAM trigger : zone créée par SUP AIP, potentiellement activable — à vérifier dans le SUP AIP'];
    }
    if (c23 === 'MP') return ['INFO', 'aire de stationnement (sans effet sur le vol)'];
    if (c23 === 'FF') return ['INFO', 'service de sauvetage/incendie (sans effet sur un vol VFR léger)'];
    if (c23[0] === 'N') return ['INFO', 'aide radio à la navigation (VOR/TACAN/NDB...)'];
    if (c23 === 'AT') return ['INFO', 'information sur les services ATS'];
    if (/^(REF AIP|FREQ INFO SUR CARTE|LIRE |MODIFICATION DE FREQ|CHANGEMENT DE FREQ)/.test(t)) return ['INFO', 'correction de publication / information générale'];
    if (['AH', 'AK'].includes(c45) && !roleLbl) return ['INFO', "modification d'horaires de service en route"];
    return [null, ''];
  }

  // ---- coordonnées et géométries dans le texte ----
  const dms = g => { const la = +g[0] + g[1] / 60 + g[2] / 3600, lo = +g[3] + g[4] / 60 + g[5] / 3600;
    if (+g[0] > 90 || +g[1] >= 60 || +g[2] >= 60 || +g[3] > 180 || +g[4] >= 60 || +g[5] >= 60) return null; return [la, /W/i.test(g[6]) ? -lo : lo]; };
  const R_DMS = /(\d{2})(\d{2})(\d{2}(?:\.\d+)?)\s*N[\s,]+(\d{3})(\d{2})(\d{2}(?:\.\d+)?)\s*([WE])/gi;
  const R_SYM = /(\d{2})[°\s](\d{2})['’′\s](\d{2}(?:\.\d+)?)["'’′″”\s]*N[\s,]+(\d{3})[°\s](\d{2})['’′\s](\d{2}(?:\.\d+)?)["'’′″”\s]*([WE])/gi;
  const R_CIRCLE = /CERCLE\s+DE\s+([\d.,]+)\s*(NM|KM)?\s+DE\s+RAYON\s+CENTR[EÉ]\s+SUR\s+(\d{2})[°\s]?(\d{2})['\s]?(\d{2}(?:\.\d+)?)['\s]*N[\s,]+(\d{3})[°\s]?(\d{2})['\s]?(\d{2}(?:\.\d+)?)['\s]*([WE])/i;
  function allCoords(text) { const out = []; for (const re of [R_DMS, R_SYM]) for (const m of (text || '').matchAll(re)) { const c = dms(m.slice(1)); if (c) out.push(c); } return out; }
  const firstCoord = text => { const c = allCoords(text); return c.length ? c[0] : null; };
  function extractGeometry(text) {
    const m = (text || '').match(R_CIRCLE);
    if (m) { const r = parseFloat(m[1].replace(',', '.')), c = dms(m.slice(3)); if (r > 0 && c) return { type: 'circle', center: c, radius_m: (m[2] || 'NM').toUpperCase() === 'NM' ? r * 1852 : r * 1000 }; }
    const seen = new Set(), pts = []; for (const c of allCoords(text)) { const k = c.map(v => v.toFixed(6)).join(','); if (!seen.has(k)) { seen.add(k); pts.push(c); } }
    if (pts.length < 3) return null;
    const la = pts.map(p => p[0]), lo = pts.map(p => p[1]);
    if (Math.max(...la) - Math.min(...la) > 5 || Math.max(...lo) - Math.min(...lo) > 8) return null;
    return { type: 'polygon', coords: pts };
  }
  const MODE_RE = /ACTIVABLES?\b|PREAVIS|ACTIV[A-Z]{0,8}\s[^.]{0,80}PAR NOTAM|ANNONCEE? PAR NOTAM|PAR NOTAM/;
  const STATUS_LABEL = { ACTIVE: 'ACTIVE (NOTAM)', PLANIFIEE: 'Active selon horaires du NOTAM', POTENTIELLE: 'Potentiellement active (activable par NOTAM / statut à vérifier)' };
  function zonesFor(it) {   // zones dont le contour est publié dans le NOTAM lui-même
    const n = it.n, q = n.qLine || {}, c23 = q.code23 || '', c45 = q.code45 || '', t = texte(n), tp = plain(t);
    const trigger = /^(NOTAM TRIGGER|TRIGGER NOTAM)/.test(tp.trimStart()), active = c45 === 'CA' || (c23[0] === 'W' && !trigger && c45 !== 'TT');
    const g = extractGeometry(t); if (!g) return [];
    let status, why;
    if (active) [status, why] = ['ACTIVE', 'Activée par ce NOTAM (contour publié dans le NOTAM)'];
    else if (trigger && MODE_RE.test(tp)) [status, why] = ['POTENTIELLE', 'Activable par NOTAM (contour modifié dans ce NOTAM trigger)'];
    else if (c23[0] === 'R' || c23[0] === 'W') [status, why] = ['PLANIFIEE', 'Contour publié dans le NOTAM (horaires du NOTAM)'];
    else return [];
    const mn = tp.match(/(?:ZONE|ZRT|ZDT|TSA)\s+([A-Z0-9][A-Z0-9\-' ]{1,40}?)\s*(?::|ACTIV|PAR\b|\.|\n|$)/), mc = tp.match(/\b(LF-?[A-Z]{1,2}\s?\d+[A-Z0-9]*|[A-Z]{3,4}\d{2}[A-Z])\b/);
    const name = mn ? mn[1].trim() : mc ? mc[1] : `Zone du NOTAM ${it.id}`;
    const [lo, up] = limStr(it), loFt = int(q.lower, 0) * 100, upFl = int(q.upper, 999), upFt = upFl < 999 ? upFl * 100 : 99999;
    const visible = it.alt_status !== 'LOIN' && it.time_ok !== false;
    return [{ id: `${it.id}|${name}`, name, notam_ids: [it.id], geometry: g, lower_ft: loFt, upper_ft: upFt, limits: `${lo} → ${up}`, status, status_label: STATUS_LABEL[status], why,
      alt_status: it.alt_status, visible, hidden_reason: visible ? '' : (it.alt_status === 'LOIN' ? 'hors de ton altitude' : 'créneau hors de ta fenêtre de vol') }];
  }

  // ---- briefing complet ----
  const GROUP = { CRITIQUE: 0, IMPORTANT: 1, INFO: 2 };
  function build(pib, p) {
    const ws = p.start, we = new Date(p.start.getTime() + (Math.floor(p.duree / 100) * 60 + p.duree % 100) * 6e4);
    const items = collect(pib, ws, we, p.dep, p.arr), adNames = Object.assign({}, (pib && pib.adNames) || {});
    for (const k of ['ADDep', 'ADDes', 'ADDeg']) { const nd = pib && pib.listnotams && pib.listnotams[k]; if (nd && nd.code && nd.name) adNames[nd.code] = nd.name; }
    const notams = [], zones = [];
    for (const it of items) {
      const n = it.n, q = n.qLine || {}, c23 = q.code23 || '', obst = c23 === 'OB' || c23 === 'OL';
      [it.alt_status, it.time_ok] = calcOverlaps(it, ws, we, p.altVol); it.nature = natureOf(it);
      let [cat, why] = ruleClass(it, p.flMax, p.altVol, ws, we), expl = why, impact = 'Classé par règle fixe. Lire le texte officiel.';
      if (!cat) { cat = 'IMPORTANT'; expl = 'Non classé par règle fixe : à lire dans le texte officiel.'; impact = 'À lire attentivement avant le vol.'; }
      else if (cat === 'INFO') impact = `Classé sans effet par une règle fixe : ${why}.`;
      if (!obst && !/^(réservé aux vols IFR|au-dessus du FL)/.test(why)) { try { zones.push(...zonesFor(it)); } catch { } }
      const lieu = (n.itemA || '').trim(), ad = AirDB.get(lieu), txt = texte(n), pos = firstCoord(txt) || (ad ? [ad.lat, ad.lon] : null);
      notams.push({ id: it.id, categorie: cat, role: (AD_ROLES[it.role] || 'en route').toUpperCase(), role_key: it.role, lieu,
        nom_complet: adNames[lieu] ? `${lieu} ${adNames[lieu]}` : (ad ? `${lieu} ${ad.name}` : lieu), sujet: decodeQ(n), fl_range: `FL${q.lower}-${q.upper}`,
        valide: `${n.startValidityFormat || ''} -> ${n.endValidityFormat || ''} UTC`, horaires: (n.itemD || '').trim(), explication: expl, impact,
        texte: txt, nature: it.nature, creneau: cat !== 'INFO' ? creneauHint(n.itemD, ws, we, parseDt(n.startValidity), parseDt(n.endValidity)) : null,
        lat: pos ? pos[0] : null, lon: pos ? pos[1] : null, is_obst: obst });
    }
    notams.sort((a, b) => (GROUP[a.categorie] - GROUP[b.categorie]) || (a.role_key ? 0 : 1) - (b.role_key ? 0 : 1) || a.id.localeCompare(b.id));
    const rank = { ACTIVE: 0, PLANIFIEE: 1, POTENTIELLE: 2 }; zones.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name));
    return { version: 1, source: 'phone', generated: new Date().toISOString(), depart: p.dep, arrivee: p.arr, win_start: ws.toISOString(), win_end: we.toISOString(),
      altitude_vol: p.altVol, total: items.length, notams, zones, meteo: {}, route_points: (p.routePoints || []) };
  }
  return { fetchPib, build, collect, ruleClass, calcOverlaps, creneauHint, extractGeometry, firstCoord, natureOf, parseDt, texte };
})();
