// Géoréférencement automatique des cartes VAC (SIA) : port de georef_vac.py.
// Les amorces de latitude/longitude bleues tracées sur le cadre de la carte sont lues dans les vecteurs du PDF ;
// les étiquettes (45°50') donnent leurs valeurs ; un ajustement aux moindres carrés relie points PDF et (lon, lat).
const VacGeo = (() => {
  // ---------------------------------------------------------------- inflate (RFC 1951), synchrone
  const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function huff(lengths) {
    const count = new Uint16Array(16), symbol = new Uint16Array(lengths.length), offs = new Uint16Array(16);
    for (const l of lengths) count[l]++; count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (let s = 0; s < lengths.length; s++) if (lengths[s]) symbol[offs[lengths[s]]++] = s;
    return { count, symbol };
  }
  let FIXL = null, FIXD = null;
  function inflateRaw(data, start) {
    let pos = start, bb = 0, bc = 0, out = new Uint8Array(Math.max(1024, data.length * 4)), op = 0;
    const bit = () => { if (!bc) { if (pos >= data.length) throw new Error('fin de flux'); bb = data[pos++]; bc = 8; } const v = bb & 1; bb >>= 1; bc--; return v; };
    const bits = n => { let v = 0; for (let i = 0; i < n; i++) v |= bit() << i; return v; };
    const sym = h => { let code = 0, first = 0, index = 0; for (let len = 1; len <= 15; len++) { code |= bit(); const c = h.count[len]; if (code - c < first) return h.symbol[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; } throw new Error('code invalide'); };
    const put = b => { if (op >= out.length) { const n = new Uint8Array(out.length * 2); n.set(out); out = n; } out[op++] = b; };
    try {
      let last;
      do {
        last = bit(); const type = bits(2);
        if (type === 0) { bc = 0; const len = data[pos] | (data[pos + 1] << 8); pos += 4; for (let i = 0; i < len; i++) put(data[pos++]); continue; }
        let hl, hd;
        if (type === 1) {
          if (!FIXL) { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288); FIXL = huff(l); FIXD = huff(new Uint8Array(30).fill(5)); }
          hl = FIXL; hd = FIXD;
        } else if (type === 2) {
          const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4, lens = new Uint8Array(320);
          for (let i = 0; i < ncode; i++) lens[CLORD[i]] = bits(3);
          const hc = huff(lens.slice(0, 19)); let idx = 0; const ll = new Uint8Array(nlen + ndist);
          while (idx < nlen + ndist) { const s = sym(hc); if (s < 16) ll[idx++] = s; else { let prev = 0, rep; if (s === 16) { prev = ll[idx - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); while (rep--) ll[idx++] = prev; } }
          hl = huff(ll.slice(0, nlen)); hd = huff(ll.slice(nlen));
        } else throw new Error('bloc invalide');
        for (;;) {
          const s = sym(hl); if (s < 256) put(s); else if (s === 256) break; else {
            const li = s - 257, len = LBASE[li] + bits(LEXT[li]), di = sym(hd), dist = DBASE[di] + bits(DEXT[di]);
            for (let i = 0; i < len; i++) put(out[op - dist]);
          }
        }
      } while (!last);
    } catch (e) { /* flux tronqué : on garde ce qui a été décodé */ }
    return out.subarray(0, op);
  }
  const inflate = d => inflateRaw(d, 2);   // en-tête zlib de 2 octets

  // ---------------------------------------------------------------- lecture PDF
  class Name { constructor(n) { this.n = n; } }
  class Ref { constructor(num) { this.num = num; } }
  class Op { constructor(op) { this.op = op; } }
  class Str { constructor(s) { this.s = s; } }
  class Dict { constructor() { this.m = new Map(); } get(k) { return this.m.get(k); } }
  const EOF = { eof: 1 };
  const isWs = c => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const isDel = c => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
  class Lex {
    constructor(b, p = 0) { this.b = b; this.p = p; }
    ws() { const b = this.b; for (;;) { const c = b[this.p]; if (c === 37) { while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++; } else if (isWs(c)) this.p++; else break; } }
    read() {
      this.ws(); const b = this.b; let c = b[this.p]; if (c === undefined) return EOF;
      if (c === 47) { this.p++; let s = ''; while (this.p < b.length && !isWs(b[this.p]) && !isDel(b[this.p])) { let ch = b[this.p++]; if (ch === 35 && this.p + 1 < b.length) { const h = parseInt(String.fromCharCode(b[this.p], b[this.p + 1]), 16); if (!isNaN(h)) { ch = h; this.p += 2; } } s += String.fromCharCode(ch); } return new Name(s); }
      if (c === 40) { this.p++; let depth = 1, s = ''; while (this.p < b.length) { c = b[this.p++]; if (c === 92) { const n = b[this.p++]; if (n === 110) s += '\n'; else if (n === 114) s += '\r'; else if (n === 116) s += '\t'; else if (n === 98) s += '\b'; else if (n === 102) s += '\f'; else if (n >= 48 && n <= 55) { let o = n - 48, k = 0; while (k < 2 && b[this.p] >= 48 && b[this.p] <= 55) { o = o * 8 + b[this.p++] - 48; k++; } s += String.fromCharCode(o & 255); } else if (n === 13) { if (b[this.p] === 10) this.p++; } else if (n !== 10) s += String.fromCharCode(n); } else if (c === 40) { depth++; s += '('; } else if (c === 41) { if (--depth === 0) break; s += ')'; } else s += String.fromCharCode(c); } return new Str(s); }
      if (c === 60) {
        if (b[this.p + 1] === 60) { this.p += 2; const d = new Dict(); for (;;) { this.ws(); if (b[this.p] === 62 && b[this.p + 1] === 62) { this.p += 2; break; } const k = this.read(); if (k === EOF) break; if (!(k instanceof Name)) continue; d.m.set(k.n, this.value()); } return d; }
        this.p++; let h = ''; while (this.p < b.length && b[this.p] !== 62) { const ch = String.fromCharCode(b[this.p++]); if (/[0-9a-fA-F]/.test(ch)) h += ch; } this.p++; if (h.length % 2) h += '0'; let s = ''; for (let i = 0; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.substr(i, 2), 16)); return new Str(s);
      }
      if (c === 91) { this.p++; const a = []; for (;;) { this.ws(); if (b[this.p] === 93) { this.p++; break; } const v = this.value(); if (v === EOF) break; a.push(v); } return a; }
      if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) { this.p++; return new Op(String.fromCharCode(c)); }
      let s = ''; while (this.p < b.length && !isWs(b[this.p]) && !isDel(b[this.p])) s += String.fromCharCode(b[this.p++]);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return parseFloat(s);
      if (s === 'true') return true; if (s === 'false') return false; if (s === 'null') return null;
      return new Op(s);
    }
    value() {   // valeur d'objet, avec références « n g R »
      const v = this.read();
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) {
        const save = this.p, g = this.read();
        if (typeof g === 'number' && Number.isInteger(g)) { const r = this.read(); if (r instanceof Op && r.op === 'R') return new Ref(v); }
        this.p = save;
      }
      return v;
    }
  }
  const latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return s; };

  function loadPdf(bytes) {
    const s = latin1(bytes), objs = new Map(), re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
    while ((m = re.exec(s))) {
      const lex = new Lex(bytes, m.index + m[0].length); let val; try { val = lex.value(); } catch (e) { continue; }
      let stream = null;
      if (val instanceof Dict) { lex.ws(); if (s.startsWith('stream', lex.p)) { let st = lex.p + 6; if (bytes[st] === 13) st++; if (bytes[st] === 10) st++; let en = s.indexOf('endstream', st); if (en < 0) en = bytes.length; let e2 = en; if (bytes[e2 - 1] === 10) e2--; if (bytes[e2 - 1] === 13) e2--; stream = { start: st, end: e2 }; re.lastIndex = en; } }
      objs.set(+m[1], { val, stream });
    }
    const doc = { bytes, objs, cache: new Map() };
    for (const [, o] of [...objs]) {   // objets compressés (flux d'objets)
      if (o.val instanceof Dict && nm(deref(doc, o.val.get('Type'))) === 'ObjStm') {
        const data = streamData(doc, o), n = deref(doc, o.val.get('N')), first = deref(doc, o.val.get('First')); if (!data) continue;
        const hl = new Lex(data, 0), pairs = []; for (let i = 0; i < n; i++) pairs.push([hl.read(), hl.read()]);
        for (const [num, off] of pairs) if (!objs.has(num)) { try { objs.set(num, { val: new Lex(data, first + off).value(), stream: null }); } catch (e) { } }
      }
    }
    return doc;
  }
  const nm = v => (v instanceof Name ? v.n : null);
  function deref(doc, v) { let g = 0; while (v instanceof Ref && g++ < 20) { const o = doc.objs.get(v.num); v = o ? o.val : null; } return v; }
  function predictor(data, parms) {
    const pred = parms && deref(parms.doc, parms.get('Predictor')); if (!pred || pred < 10) return data;
    const cols = deref(parms.doc, parms.get('Columns')) || 1, colors = deref(parms.doc, parms.get('Colors')) || 1, bpc = deref(parms.doc, parms.get('BitsPerComponent')) || 8;
    const bpp = Math.max(1, (colors * bpc) >> 3), rowLen = (cols * colors * bpc + 7) >> 3, rows = Math.floor(data.length / (rowLen + 1)), out = new Uint8Array(rows * rowLen);
    for (let r = 0; r < rows; r++) {
      const f = data[r * (rowLen + 1)], src = r * (rowLen + 1) + 1, dst = r * rowLen;
      for (let i = 0; i < rowLen; i++) {
        const x = data[src + i], a = i >= bpp ? out[dst + i - bpp] : 0, b = r ? out[dst - rowLen + i] : 0, c = (r && i >= bpp) ? out[dst - rowLen + i - bpp] : 0; let v;
        if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
        else { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
        out[dst + i] = v & 255;
      }
    }
    return out;
  }
  function ascii85(raw) {   // filtre ASCII85Decode
    const out = []; let g = [], i = 0;
    for (; i < raw.length; i++) {
      const c = raw[i]; if (c === 126) break; if (isWs(c)) continue;
      if (c === 122 && !g.length) { out.push(0, 0, 0, 0); continue; }
      if (c < 33 || c > 117) continue; g.push(c - 33);
      if (g.length === 5) { let v = 0; for (const d of g) v = v * 85 + d; out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); g = []; }
    }
    if (g.length > 1) { const n = g.length; while (g.length < 5) g.push(84); let v = 0; for (const d of g) v = v * 85 + d; const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; for (let k = 0; k < n - 1; k++) out.push(b[k]); }
    return Uint8Array.from(out);
  }
  function streamData(doc, o) {
    if (!o || !o.stream) return null; if (o.dec !== undefined) return o.dec;
    let raw = doc.bytes.subarray(o.stream.start, o.stream.end); const d = o.val;
    let f = deref(doc, d.get('Filter')), parms = deref(doc, d.get('DecodeParms')); f = f == null ? [] : Array.isArray(f) ? f.map(x => nm(deref(doc, x))) : [nm(f)];
    if (!Array.isArray(parms)) parms = [parms]; else parms = parms.map(x => deref(doc, x));
    for (let i = 0; i < f.length; i++) {
      if (f[i] === 'FlateDecode' || f[i] === 'Fl') { raw = inflate(raw); const pm = parms[i]; if (pm instanceof Dict) { pm.doc = doc; raw = predictor(raw, pm); } }
      else if (f[i] === 'ASCII85Decode' || f[i] === 'A85') raw = ascii85(raw);
      else if (f[i] === 'ASCIIHexDecode') { const t = latin1(raw).replace(/[^0-9a-fA-F]/g, ''); const a = new Uint8Array(t.length >> 1); for (let k = 0; k < a.length; k++) a[k] = parseInt(t.substr(k * 2, 2), 16); raw = a; }
      else { o.dec = null; return null; }   // image ou filtre non pris en charge
    }
    o.dec = raw; return raw;
  }
  const num = (doc, v) => { v = deref(doc, v); return typeof v === 'number' ? v : null; };
  const nums = (doc, a) => { a = deref(doc, a); return Array.isArray(a) ? a.map(x => num(doc, x)) : null; };

  function pageList(doc) {
    let root = null; for (const [, o] of doc.objs) if (o.val instanceof Dict && nm(deref(doc, o.val.get('Type'))) === 'Catalog') root = o.val;
    const out = [];
    const walk = (node, inh) => {
      node = deref(doc, node); if (!(node instanceof Dict)) return; const d = Object.assign({}, inh);
      for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node.get(k) !== undefined) d[k] = node.get(k);
      const kids = deref(doc, node.get('Kids')); if (Array.isArray(kids)) kids.forEach(k => walk(k, d)); else out.push({ node, inh: d });
    };
    if (root) walk(root.get('Pages'), {});
    if (!out.length) for (const [, o] of doc.objs) if (o.val instanceof Dict && nm(deref(doc, o.val.get('Type'))) === 'Page') out.push({ node: o.val, inh: { Resources: o.val.get('Resources'), MediaBox: o.val.get('MediaBox'), CropBox: o.val.get('CropBox') } });
    return out;
  }

  // ---------------------------------------------------------------- polices : codes -> caractères
  const CP1252 = [0x20AC, 0, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017D, 0, 0, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0, 0x017E, 0x0178];
  const cp = n => (n >= 128 && n < 160 ? String.fromCharCode(CP1252[n - 128] || 63) : String.fromCharCode(n));
  const AGL = { space: ' ', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', degree: '°', quotesingle: "'", quoteright: "'", minute: "'", quotedbl: '"', quotedblright: '"', second: '"', period: '.', comma: ',', colon: ':', hyphen: '-', minus: '-', slash: '/', parenleft: '(', parenright: ')' };
  function glyphChar(name) {
    let m = /^MT(\d+)$/.exec(name); if (m) return cp(+m[1]) ; m = /^uni([0-9A-Fa-f]{4})$/.exec(name); if (m) return String.fromCharCode(parseInt(m[1], 16));
    if (AGL[name]) return AGL[name]; if (/^[A-Za-z]$/.test(name)) return name; return '?';
  }
  function parseFont(doc, ref) {
    const d = deref(doc, ref); const f = { widths: new Map(), table: new Map(), missing: 500, composite: false };
    if (!(d instanceof Dict)) return f;
    if (nm(deref(doc, d.get('Subtype'))) === 'Type0') { f.composite = true; f.missing = 1000; return f; }
    const first = num(doc, d.get('FirstChar')) || 0, w = nums(doc, d.get('Widths')); if (w) w.forEach((x, i) => { if (x != null) f.widths.set(first + i, x); });
    const fd = deref(doc, d.get('FontDescriptor')); if (fd instanceof Dict) { const mw = num(doc, fd.get('MissingWidth')); if (mw) f.missing = mw; }
    const enc = deref(doc, d.get('Encoding'));
    if (enc instanceof Dict) { const diffs = deref(doc, enc.get('Differences')); if (Array.isArray(diffs)) { let code = 0; for (const it of diffs) { if (typeof it === 'number') code = it; else if (it instanceof Name) { f.table.set(code, glyphChar(it.n)); code++; } } } }
    return f;
  }

  // ---------------------------------------------------------------- interprétation du flux de contenu
  const I6 = [1, 0, 0, 1, 0, 0];
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  const tp = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
  function csComps(doc, res, name) {
    if (name === 'DeviceGray' || name === 'G' || name === 'CalGray') return 1; if (name === 'DeviceRGB' || name === 'RGB' || name === 'CalRGB') return 3; if (name === 'DeviceCMYK' || name === 'CMYK') return 4; if (name === 'Pattern') return 0;
    const cs = res && deref(doc, res.get('ColorSpace')); const v = cs instanceof Dict ? deref(doc, cs.get(name)) : null;
    if (Array.isArray(v)) { const k = nm(deref(doc, v[0])); if (k === 'ICCBased') { const st = deref(doc, v[1]); return (st instanceof Dict && num(doc, st.get('N'))) || 3; } if (k === 'DeviceN') return (deref(doc, v[1]) || []).length; if (k === 'Separation' || k === 'Indexed') return 1; if (k === 'DeviceCMYK') return 4; if (k === 'DeviceRGB') return 3; if (k === 'DeviceGray') return 1; if (k === 'CalRGB') return 3; if (k === 'CalGray') return 1; }
    return 1;
  }
  function interpret(doc, content, res, ctm0, out, box, depth) {
    const lex = new Lex(content, 0), fontCache = out.fontCache;
    let gs = { ctm: ctm0, fill: [0], stroke: [0], font: null, fs: 0, Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0 }; const stack = []; let sub = null, path = [], tm = I6, tlm = I6, ops = [];
    const page = (x, y) => [x - box[0], box[3] - y];   // origine : coin haut-gauche de la boîte de recadrage
    const num6 = () => ops.slice(-6).map(Number);
    function paint(stroke, fill, close) {
      if (close && sub) sub.closed = true;
      const sc = gs.stroke.slice();
      for (const sp of path) {
        const pts = sp.pts.map(p => { const q = tp(gs.ctm, p[0], p[1]); return page(q[0], q[1]); });
        if (!pts.length) continue; const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
        const base = { x0, x1, top, bottom, width: x1 - x0, height: bottom - top, stroke: !!stroke, fill: !!fill, stroking_color: sc };
        const axis = pts.length >= 4 && pts.length <= 5 && sp.closed && pts.every((p, i) => { const q = pts[(i + 1) % pts.length]; return Math.abs(p[0] - q[0]) < 1e-3 || Math.abs(p[1] - q[1]) < 1e-3; });
        if (sp.rect || axis) out.rects.push(base);
        else if (pts.length === 2 && !sp.curve) out.lines.push(Object.assign(base, { pts }));
        else out.curves.push(Object.assign(base, { pts }));
      }
    }
    function show(str, fontObj) {
      const f = fontObj || { widths: new Map(), table: new Map(), missing: 500, composite: false }, step = f.composite ? 2 : 1;
      for (let i = 0; i < str.length; i += step) {
        const code = step === 2 ? (str.charCodeAt(i) << 8) | (str.charCodeAt(i + 1) || 0) : str.charCodeAt(i);
        const w = f.widths.has(code) ? f.widths.get(code) : f.missing;
        const txt = f.table.has(code) ? f.table.get(code) : (code >= 32 && code < 127 ? String.fromCharCode(code) : code >= 128 && code < 256 ? cp(code) : '?');   // sinon : WinAnsi
        const m = mul(tm, gs.ctm), adv = w / 1000 * gs.fs, c = [[0, gs.Ts - gs.fs * 0.2], [adv * gs.Th, gs.Ts - gs.fs * 0.2], [0, gs.Ts + gs.fs * 0.8], [adv * gs.Th, gs.Ts + gs.fs * 0.8]].map(p => tp(m, p[0], p[1]));
        const xs = c.map(p => p[0]), ys = c.map(p => p[1]), a = page(Math.min(...xs), Math.max(...ys)), b = page(Math.max(...xs), Math.min(...ys));
        if (txt !== ' ' || true) out.chars.push({ text: txt, x0: a[0], x1: b[0], top: a[1], bottom: b[1], non_stroking_color: gs.fill.slice() });
        const tx = (adv + gs.Tc + (code === 32 && step === 1 ? gs.Tw : 0)) * gs.Th; tm = mul([1, 0, 0, 1, tx, 0], tm);
      }
    }
    for (;;) {
      const t = lex.read(); if (t === EOF) break; if (!(t instanceof Op)) { ops.push(t); if (ops.length > 600) ops.shift(); continue; }
      const op = t.op, n = ops.map(Number);
      switch (op) {
        case 'q': stack.push(Object.assign({}, gs, { fill: gs.fill.slice(), stroke: gs.stroke.slice() })); break;
        case 'Q': if (stack.length) gs = stack.pop(); break;
        case 'cm': if (ops.length >= 6) gs.ctm = mul(num6(), gs.ctm); break;
        case 'm': sub = { pts: [[n[0], n[1]]] }; path.push(sub); break;
        case 'l': if (!sub) { sub = { pts: [] }; path.push(sub); } sub.pts.push([n[0], n[1]]); break;
        case 'c': if (sub) { sub.pts.push([n[4], n[5]]); sub.curve = true; } break;
        case 'v': case 'y': if (sub) { sub.pts.push([n[2], n[3]]); sub.curve = true; } break;
        case 'h': if (sub) sub.closed = true; break;
        case 're': { const [x, y, w, h] = n.slice(-4); sub = { pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, rect: true }; path.push(sub); break; }
        case 'S': paint(true, false, false); path = []; sub = null; break;
        case 's': paint(true, false, true); path = []; sub = null; break;
        case 'f': case 'F': case 'f*': paint(false, true, false); path = []; sub = null; break;
        case 'B': case 'B*': paint(true, true, false); path = []; sub = null; break;
        case 'b': case 'b*': paint(true, true, true); path = []; sub = null; break;
        case 'n': path = []; sub = null; break;
        case 'g': gs.fill = [n[0]]; gs.fillN = 1; break; case 'G': gs.stroke = [n[0]]; break;
        case 'rg': gs.fill = n.slice(-3); break; case 'RG': gs.stroke = n.slice(-3); break;
        case 'k': gs.fill = n.slice(-4); break; case 'K': gs.stroke = n.slice(-4); break;
        case 'cs': gs.fillN = csComps(doc, res, nm(ops[ops.length - 1])); gs.fill = new Array(gs.fillN || 1).fill(0); if (gs.fillN === 4) gs.fill = [0, 0, 0, 1]; break;
        case 'CS': gs.strokeN = csComps(doc, res, nm(ops[ops.length - 1])); gs.stroke = new Array(gs.strokeN || 1).fill(0); if (gs.strokeN === 4) gs.stroke = [0, 0, 0, 1]; break;
        case 'sc': case 'scn': { const v = ops.filter(x => typeof x === 'number'); if (v.length) gs.fill = v; break; }
        case 'SC': case 'SCN': { const v = ops.filter(x => typeof x === 'number'); if (v.length) gs.stroke = v; break; }
        case 'BT': tm = I6; tlm = I6; break;
        case 'Tc': gs.Tc = n[0]; break; case 'Tw': gs.Tw = n[0]; break; case 'Tz': gs.Th = n[0] / 100; break; case 'TL': gs.TL = n[0]; break; case 'Ts': gs.Ts = n[0]; break;
        case 'Tf': { const nmF = nm(ops[ops.length - 2]); gs.fs = Number(ops[ops.length - 1]) || 0; const fonts = res && deref(doc, res.get('Font')); const ref = fonts instanceof Dict ? fonts.get(nmF) : null;
          const key = ref instanceof Ref ? ref.num : null; if (key != null && fontCache.has(key)) gs.font = fontCache.get(key); else { gs.font = parseFont(doc, ref); if (key != null) fontCache.set(key, gs.font); } break; }
        case 'Td': tlm = mul([1, 0, 0, 1, n[0], n[1]], tlm); tm = tlm; break;
        case 'TD': gs.TL = -n[1]; tlm = mul([1, 0, 0, 1, n[0], n[1]], tlm); tm = tlm; break;
        case 'Tm': if (ops.length >= 6) { tlm = num6(); tm = tlm; } break;
        case 'T*': tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; break;
        case 'Tj': { const s = ops[ops.length - 1]; if (s instanceof Str) show(s.s, gs.font); break; }
        case "'": { tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; const s = ops[ops.length - 1]; if (s instanceof Str) show(s.s, gs.font); break; }
        case '"': { gs.Tw = Number(ops[0]); gs.Tc = Number(ops[1]); tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm); tm = tlm; const s = ops[ops.length - 1]; if (s instanceof Str) show(s.s, gs.font); break; }
        case 'TJ': { const a = ops[ops.length - 1]; if (Array.isArray(a)) for (const it of a) { if (it instanceof Str) show(it.s, gs.font); else if (typeof it === 'number') tm = mul([1, 0, 0, 1, -it / 1000 * gs.fs * gs.Th, 0], tm); } break; }
        case 'Do': {
          const xo = res && deref(doc, res.get('XObject')); const ref = xo instanceof Dict ? xo.get(nm(ops[ops.length - 1])) : null, o = ref instanceof Ref ? doc.objs.get(ref.num) : null;
          if (o && o.val instanceof Dict && nm(deref(doc, o.val.get('Subtype'))) === 'Form' && depth < 8) {
            const data = streamData(doc, o); if (data) { const mtx = nums(doc, o.val.get('Matrix')) || I6, r2 = deref(doc, o.val.get('Resources')); interpret(doc, data, r2 instanceof Dict ? r2 : res, mul(mtx, gs.ctm), out, box, depth + 1); }
          } break;
        }
        case 'BI': { for (;;) { const k = lex.read(); if (k === EOF || (k instanceof Op && k.op === 'ID')) break; } lex.p++; const b = lex.b; for (; lex.p < b.length; lex.p++) { if (b[lex.p] === 69 && b[lex.p + 1] === 73 && isWs(b[lex.p - 1]) && (isWs(b[lex.p + 2]) || b[lex.p + 2] === undefined)) { lex.p += 2; break; } } break; }
        default: break;
      }
      ops = [];
    }
  }
  function extractPages(bytes) {   // -> [{ lines, curves, rects, chars, W, H, ok }]
    const doc = loadPdf(bytes), pages = pageList(doc), fontCache = new Map(), res = [];
    for (const pg of pages) {
      const mb = nums(doc, pg.inh.MediaBox) || [0, 0, 595, 842], cb = nums(doc, pg.inh.CropBox) || mb;
      const box = [Math.max(mb[0], cb[0]), Math.max(mb[1], cb[1]), Math.min(mb[2], cb[2]), Math.min(mb[3], cb[3])], rot = num(doc, pg.inh.Rotate) || 0;
      const out = { lines: [], curves: [], rects: [], chars: [], fontCache, W: box[2] - box[0], H: box[3] - box[1], rotate: rot };
      const rawC = pg.node.get('Contents'), tgt = deref(doc, rawC), parts = [];
      for (const c of (Array.isArray(tgt) ? tgt : [rawC])) { const r = c instanceof Ref ? doc.objs.get(c.num) : null, d = r && streamData(doc, r); if (d) { parts.push(d); parts.push(new Uint8Array([10])); } }
      let len = 0; parts.forEach(p => { len += p.length; }); const all = new Uint8Array(len); let o = 0; parts.forEach(p => { all.set(p, o); o += p.length; });
      const r = deref(doc, pg.inh.Resources);
      try { interpret(doc, all, r instanceof Dict ? r : new Dict(), I6, out, box, 0); } catch (e) { out.error = String(e && e.message || e); }
      delete out.fontCache; res.push(out);
    }
    return res;
  }

  // ---------------------------------------------------------------- lecture du texte
  function dedupe(chars) { const m = new Map(); for (const c of chars) m.set(`${Math.round(c.x0 * 10) / 10}|${Math.round(c.top * 10) / 10}|${c.text}`, c); return [...m.values()].map(c => Object.assign({}, c, { text: c.text.replace(/[’′]/g, "'") })); }
  function texte(chars) {
    const lignes = [];
    for (const c of chars.slice().sort((a, b) => a.top - b.top)) { if (lignes.length && c.top - lignes[lignes.length - 1][0].top < 3) lignes[lignes.length - 1].push(c); else lignes.push([c]); }
    return lignes.map(l => { let s = '', fin = null; for (const c of l.slice().sort((a, b) => a.x0 - b.x0)) { if (fin !== null && c.x0 - fin > 1.0) s += ' '; s += c.text; fin = c.x1; } return s; }).join('\n');
  }
  function lireArp(chars) {
    const t = texte(chars), v = [];
    for (const [nom, h] of [['LAT', 'NS'], ['LONG', 'EW']]) {
      const m = new RegExp(`\\b${nom}\\s*:\\s*(\\d{2,3})\\s+(\\d\\d)\\s+(\\d\\d)\\s*([${h}])`).exec(t); if (!m) return null;
      const x = +m[1] + m[2] / 60 + m[3] / 3600; v.push('SW'.includes(m[4]) ? -x : x);
    }
    return v;
  }

  // ---------------------------------------------------------------- amorces de graduation
  function estBleu(c) {
    if (!Array.isArray(c)) return false;
    if (c.length === 4) return c[0] > 0.6 && c[1] < 0.85 && c[3] < 0.3;
    if (c.length === 3) return c[2] > 0.5 && c[0] < 0.4;
    return false;
  }
  const segmentsBleus = page => [...page.lines, ...page.curves].filter(o => o.stroke && estBleu(o.stroking_color) && o.pts && o.pts.length === 2).map(o => [o.pts[0], o.pts[1], o.stroking_color]);
  function cadresPossibles(page) {
    const boites = [...page.rects, ...page.curves].filter(o => o.stroke && o.width > 150 && o.height > 150).map(o => [o.x0, o.top, o.x1, o.bottom]);
    const traits = page.lines.filter(o => o.stroke && o.height < 0.5), parties = [], seen = new Set();
    for (const [x0, y0, x1, y1] of boites) {
      const k = [x0, y0, x1, y1].join(','); if (seen.has(k)) continue; seen.add(k);
      const ys = [...new Set(traits.filter(o => o.x0 < x0 + 2 && o.x1 > x1 - 2 && y0 + 5 < o.top && o.top < y1 - 5).map(o => o.top))].sort((a, b) => a - b), bornes = [y0, ...ys, y1];
      bornes.forEach((h, i) => bornes.slice(i + 1).forEach(b => { if (b - h > 150) parties.push([x0, h, x1, b]); }));
    }
    const all = new Map(); [...boites, ...parties].forEach(b => all.set(b.join(','), b));
    return [...all.values()].sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
  }
  const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const pyRound = x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r; };   // arrondi « au pair » comme Python/numpy
  function amorces(page, cadre) {
    const [x0, y0, x1, y1] = cadre, cotes = { gauche: ['lat', 0, x0], droite: ['lat', 0, x1], haut: ['lon', 1, y0], bas: ['lon', 1, y1] }, resultat = { lat: [], lon: [] }, segments = segmentsBleus(page);
    for (const [nom, [axe, i, bord]] of Object.entries(cotes)) {
      const j = 1 - i, trouves = new Map();
      for (const [p, q, couleur] of segments) {
        const longueur = Math.abs(p[i] - q[i]);
        if (!(2 < longueur && longueur < 20 && Math.abs(p[j] - q[j]) < 0.05 * longueur)) continue;
        const [a] = [p, q].slice().sort((r, s) => Math.abs(r[i] - bord) - Math.abs(s[i] - bord)), [lo, hi] = j === 1 ? [y0, y1] : [x0, x1];
        if (Math.abs(a[i] - bord) > 1.2 || !(lo + 1 < a[j] && a[j] < hi - 1)) continue;
        trouves.set(Math.round(a[j] * 10) / 10, { cote: nom, pos: a[j], x: a[0], y: a[1], longueur, couleur });
      }
      let liste = [...trouves.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
      if (liste.length >= 3) {
        const pos = liste.map(t => t.pos), diffs = pos.slice(1).map((v, k) => v - pos[k]), pas = median(diffs);
        const accord = pos.map(a => pos.map(b => { const e = (a - b) / pas; return Math.abs(e - pyRound(e)) < 0.04; }));
        let ref = 0, best = -1; accord.forEach((row, k) => { const s = row.filter(Boolean).length; if (s > best) { best = s; ref = k; } });
        liste = liste.filter((t, k) => accord[ref][k]); liste.forEach(t => { t.pas_pt = pas; }); resultat[axe].push(...liste);
      }
    }
    return resultat;
  }
  function meilleurCadre(page) {
    let meilleur = null, max = [0, 0];
    for (const cadre of cadresPossibles(page)) {
      const ticks = amorces(page, cadre); if (ticks.lat.length < 3 || ticks.lon.length < 3) continue;
      const toutes = [...ticks.lat, ...ticks.lon], score = [new Set(toutes.map(t => t.cote)).size, toutes.length];
      if (score[0] > max[0] || (score[0] === max[0] && score[1] > max[1])) { meilleur = { cadre, ticks }; max = score; }
    }
    return meilleur;
  }

  // ---------------------------------------------------------------- valeurs des amorces
  const ETIQ = /(\d{2,3})\s*°\s*(\d\d)\s*'(?:\s*(\d\d)\s*(?:''|"))?/;
  const memeCouleur = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-3);
  function lireEtiquette(chars, t) {
    const { x, y, cote } = t; let bx, by;
    if (cote === 'gauche' || cote === 'droite') { bx = cote === 'gauche' ? [x, x + 46] : [x - 46, x]; by = [y - 26, y + 22]; }
    else { bx = [x - 28, x + 28]; by = cote === 'haut' ? [y, y + 24] : [y - 24, y]; }
    const zone = chars.filter(c => { const cx = (c.x0 + c.x1) / 2, cy = (c.top + c.bottom) / 2; return bx[0] <= cx && cx <= bx[1] && by[0] <= cy && cy <= by[1] && memeCouleur(c.non_stroking_color, t.couleur); });
    const m = ETIQ.exec(texte(zone).replace(/\n/g, ' ')); if (!m) return null;
    return +m[1] + +m[2] / 60 + (m[3] ? +m[3] : 0) / 3600;
  }
  function compterEtiquettes(axe, liste, chars, arp) {
    const ia = axe === 'lat' ? 0 : 1, etiquettes = [];
    for (const t of liste) {
      let v = lireEtiquette(chars, t);
      if (v !== null && arp && Math.abs(Math.abs(v) - Math.abs(arp[ia])) > 2) v = null;
      const voisines = liste.filter(u => u.cote === t.cote && Math.abs(u.pos - t.pos) < 0.6 * t.pas_pt);
      if (v !== null && t.longueur >= Math.max(...voisines.map(u => u.longueur))) etiquettes.push([t, v]);
    }
    return etiquettes;
  }
  function valuer(axe, liste, chars, arp, pasForce) {
    const sens = axe === 'lat' ? -1 : 1, ia = axe === 'lat' ? 0 : 1;
    const etiquettes = compterEtiquettes(axe, liste, chars, arp);
    if (!etiquettes.length) throw new Error(`aucune étiquette de ${axe} lisible`);
    const signer = v => { if (!arp) return v; const a = arp[ia]; return Math.abs(v - a) <= Math.abs(-v - a) ? v : -v; };
    // Chaque étiquette est essayée comme référence : on garde l'hypothèse que le plus d'étiquettes confirment.
    // Une étiquette mal lue (texte recouvert, trait parasite) est écartée au lieu de faire échouer toute la page.
    function essai(k) {
      const [ref, v0] = etiquettes[k]; let vref = signer(v0);
      const rang = t => pyRound(sens * (t.pos - ref.pos) / ref.pas_pt);
      let pas = pasForce ? pasForce / 3600 : null;
      if (pas === null) {
        const est = etiquettes.filter((e, i) => i !== k && rang(e[0])).map(([t, v]) => Math.abs(signer(v) - vref) / Math.abs(rang(t)));
        if (!est.length) return { err: `une seule étiquette de ${axe}` };
        pas = pyRound(median(est) * 3600) / 3600; if (pas === 0) return { err: `étiquettes de ${axe} incohérentes` };
      }
      if (!arp) {
        let done = false; for (const [t, v] of etiquettes) if (t !== ref && rang(t) && v !== vref) { vref *= Math.sign((v - vref) / rang(t)); done = true; break; }
        if (!done) return { err: `hémisphère de ${axe} indéterminable (ARP illisible)` };
      }
      const bons = etiquettes.filter(([t, v]) => Math.abs(Math.abs(vref + rang(t) * pas) - v) <= 1 / 7200);
      return { k, ref, vref, pas, rang, nb: bons.length };
    }
    let best = null, err = null;
    for (let k = 0; k < etiquettes.length; k++) { const r = essai(k); if (r.err) { err = err || r.err; continue; } if (!best || r.nb > best.nb) best = r; }
    if (best && (etiquettes.length < 2 || best.nb >= 2)) {
      for (const t of liste) t.valeur = best.vref + best.rang(t) * best.pas;
      return { pas: best.pas, vref: best.vref, pas_pt: median(liste.map(t => t.pas_pt)) };
    }
    // Repli : droite valeur = f(position) ajustée directement sur les étiquettes (sans passer par le pas des graduations)
    const pts = etiquettes.map(([t, v]) => [t.pos, signer(v)]);
    if (pts.length >= 2) {
      let bestFit = null;
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const dp = pts[j][0] - pts[i][0]; if (Math.abs(dp) < 1e-6) continue;
        const m = (pts[j][1] - pts[i][1]) / dp; if (!m) continue;
        const inl = pts.filter(q => Math.abs(q[1] - (pts[i][1] + m * (q[0] - pts[i][0]))) <= 1.5 * Math.abs(m));
        if (inl.length >= 2 && (!bestFit || inl.length > bestFit.length)) bestFit = inl;
      }
      if (bestFit) {
        const n = bestFit.length, mp = bestFit.reduce((a, q) => a + q[0], 0) / n, mv = bestFit.reduce((a, q) => a + q[1], 0) / n;
        let sxx = 0, sxy = 0; for (const q of bestFit) { sxx += (q[0] - mp) ** 2; sxy += (q[0] - mp) * (q[1] - mv); }
        const m = sxy / sxx, f = pos => mv + m * (pos - mp), pasPt = median(liste.map(t => t.pas_pt));
        for (const t of liste) t.valeur = Math.round(f(t.pos) * 3600) / 3600;
        return { pas: Math.abs(m) * pasPt, vref: f(etiquettes[0][0].pos), pas_pt: pasPt };
      }
    }
    const detail = ' [' + etiquettes.map(([t, v]) => v.toFixed(3) + '@' + Math.round(t.pos)).join(' ') + ' ; pas ' + (best ? (best.pas * 3600).toFixed(1) : '?') + '\u2033]';
    if (!best) throw new Error((err || `étiquettes de ${axe} incohérentes`) + detail);
    throw new Error(`étiquettes de ${axe} contradictoires avec le pas déduit` + detail);
  }

  // ---------------------------------------------------------------- ajustement
  function lstsq(rows, vals) {   // moindres carrés (équations normales)
    const n = rows[0].length, A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
    rows.forEach((r, k) => { for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; A[i][n] += r[i] * vals[k]; } });
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      if (Math.abs(A[p][i]) < 1e-12) throw new Error('ajustement impossible (amorces alignées)');
      [A[i], A[p]] = [A[p], A[i]]; for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  function metresParDegre(lat) { const phi = lat * Math.PI / 180; return [111413 * Math.cos(phi) - 94 * Math.cos(3 * phi), 111133 - 560 * Math.cos(2 * phi)]; }
  function ajuster(ticks) {
    const coef = [], ecarts = {};
    for (const [axe, croise] of [['lon', 1], ['lat', 0]]) {
      const M = ticks[axe].map(t => [t.x, t.y, 1]), v = ticks[axe].map(t => t.valeur), deuxCotes = new Set(ticks[axe].map(t => t.cote)).size === 2;
      const libres = deuxCotes ? [0, 1, 2] : [0, 1, 2].filter(i => i !== croise), sol = [0, 0, 0], r = lstsq(M.map(row => libres.map(i => row[i])), v);
      libres.forEach((i, k) => { sol[i] = r[k]; }); coef.push(...sol); ecarts[axe] = M.map((row, k) => row[0] * sol[0] + row[1] * sol[1] + row[2] * sol[2] - v[k]);
    }
    const [a, b, , d, e] = coef, mlat = ticks.lat.reduce((s, t) => s + t.valeur, 0) / ticks.lat.length, [kx, ky] = metresParDegre(mlat);
    return { coef, residus: [...ecarts.lon.map(x => x * kx), ...ecarts.lat.map(x => x * ky)], ex: Math.hypot(a * kx, d * ky), ey: Math.hypot(b * kx, e * ky), rotation: Math.atan2(d * ky, a * kx) * 180 / Math.PI };
  }

  // ---------------------------------------------------------------- une page
  function analysePage(page, arp, opt) {
    opt = opt || {}; const tolerance = opt.tolerance || 0.5;
    const trouve = meilleurCadre(page); if (!trouve) return { ok: false, reason: 'aucune graduation (page de texte ou de légende)' };
    const { cadre, ticks } = trouve; let m;
    try {
      const nEtLat = compterEtiquettes('lat', ticks.lat, page.chars, arp).length;
      const nEtLon = compterEtiquettes('lon', ticks.lon, page.chars, arp).length;
      const inferLatFromLon = () => {
        const resLon = valuer('lon', ticks.lon, page.chars, arp, null);
        const latRef = arp ? arp[0] : compterEtiquettes('lat', ticks.lat, page.chars, arp)[0][1];
        const [kx, ky] = metresParDegre(latRef);
        const echelleMParPt = (resLon.pas * kx) / resLon.pas_pt;
        const pasLatPt = median(ticks.lat.map(t => t.pas_pt));
        const pasLatSec = pyRound((echelleMParPt * pasLatPt / ky) * 3600);
        valuer('lat', ticks.lat, page.chars, arp, pasLatSec);
      };
      const inferLonFromLat = () => {
        const resLat = valuer('lat', ticks.lat, page.chars, arp, null);
        const [kx, ky] = metresParDegre(resLat.vref);
        const echelleMParPt = (resLat.pas * ky) / resLat.pas_pt;
        const pasLonPt = median(ticks.lon.map(t => t.pas_pt));
        const pasLonSec = pyRound((echelleMParPt * pasLonPt / kx) * 3600);
        valuer('lon', ticks.lon, page.chars, arp, pasLonSec);
      };

      if (!opt.pas && nEtLat === 1 && nEtLon >= 2) inferLatFromLon();
      else if (!opt.pas && nEtLon === 1 && nEtLat >= 2) inferLonFromLat();
      else {
        try { valuer('lat', ticks.lat, page.chars, arp, opt.pas); }
        catch (eLat) { if (!opt.pas && nEtLat >= 1 && nEtLon >= 2) inferLatFromLon(); else throw eLat; }
        try { valuer('lon', ticks.lon, page.chars, arp, opt.pas); }
        catch (eLon) { if (!opt.pas && nEtLon >= 1 && nEtLat >= 2) inferLonFromLat(); else throw eLon; }
      }
      m = ajuster(ticks);
    }
    catch (e) { return { ok: false, reason: String(e.message || e) }; }
    const echelle = (m.ex + m.ey) / 2, rms = Math.sqrt(m.residus.reduce((s, r) => s + r * r, 0) / m.residus.length), maxi = Math.max(...m.residus.map(Math.abs));
    const titreM = /\b(APP|ATT|VLC|IAC|SID|STAR)\s*\d{2}\b/.exec(texte(page.chars));
    const label = titreM ? titreM[0].replace(/\s+/, ' ') : null;
    const info = { cadre, coef: m.coef, ex: m.ex, ey: m.ey, rotation: m.rotation, rms, max: maxi, nLat: ticks.lat.length, nLon: ticks.lon.length, echelle, label };
    if (Math.abs(m.ex / m.ey - 1) > 0.02) return Object.assign(info, { ok: false, reason: 'échelles x et y incohérentes (étiquettes mal lues ?)' });
    if (maxi / echelle > tolerance) return Object.assign(info, { ok: false, reason: `résidu max ${(maxi / echelle).toFixed(2)} pt > ${tolerance} : calage non fiable` });
    return Object.assign(info, { ok: true });
  }
  // lit un PDF (octets) et géoréférence chaque page : [{ ok, reason, cadre, coef, rms, ... }]
  function analyse(bytes, opt) {
    const pages = extractPages(bytes).map(p => Object.assign(p, { chars: dedupe(p.chars) }));
    let arp = null; for (const p of pages) { const a = lireArp(p.chars); if (a) { arp = a; break; } }
    return { arp, pages: pages.map((p, i) => { let r; try { r = p.rotate ? { ok: false, reason: `page tournée de ${p.rotate}° : non prise en charge` } : analysePage(p, arp, opt); } catch (e) { r = { ok: false, reason: String(e.message || e) }; } r.W = p.W; r.H = p.H; r.nChars = p.chars.length; r.nLines = p.lines.length; r.index = i; return r; }) };
  }
  let worker = null, wid = 0;
  async function analyseAsync(bytes, opt) {   // même résultat que analyse(), calculé hors du fil principal quand c'est possible
    try {
      if (typeof Worker === 'undefined') throw new Error('pas de worker');
      if (!worker) {
        const src = await (await fetch('js/vacgeo.js')).text();
        const code = src + '\nself.onmessage = e => { try { self.postMessage({ id: e.data.id, r: VacGeo.analyse(e.data.bytes, e.data.opt) }); } catch (err) { self.postMessage({ id: e.data.id, err: String(err && err.message || err) }); } };';
        worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      }
      const w = worker, id = ++wid;
      return await new Promise((res, rej) => {
        const fin = () => { w.removeEventListener('message', on); w.removeEventListener('error', bad); };
        const on = e => { if (e.data.id !== id) return; fin(); e.data.err ? rej(new Error(e.data.err)) : res(e.data.r); };
        const bad = () => { fin(); rej(new Error('worker')); };
        w.addEventListener('message', on); w.addEventListener('error', bad); w.postMessage({ id, bytes, opt });
      });
    } catch (e) { worker = null; return analyse(bytes, opt); }
  }
  return { analyse, analyseAsync, analysePage, extractPages, inflate, loadPdf, texte, lireArp, dedupe, meilleurCadre, amorces, valuer, ajuster };
})();
