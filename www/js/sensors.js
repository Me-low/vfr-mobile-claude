// Boussole (magnétique) et baromètre natif (plugin Baro)
const Sensors = {
  // Cap magnétique compensé de l'inclinaison : téléphone à plat (haut de l'écran vers l'avant) OU posé à la verticale face au pilote
  // (cap = direction opposée à l'écran). L'angle alpha seul devient faux dès que le téléphone se redresse.
  heading(alpha, beta, gamma, screenAngle) {
    const r = Math.PI / 180, a = alpha * r, b = beta * r, g = gamma * r;
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    const X = [cA * cG - sA * sB * sG, cG * sA + cA * sB * sG, -cB * sG];    // axes de l'appareil dans le repère terrestre (est, nord, haut)
    const Y = [-cB * sA, cA * cB, sB];
    const Z = [cA * sG + cG * sA * sB, sA * sG - cA * cG * sB, cB * cG];
    const k = ((Math.round((screenAngle || 0) / 90) % 4) + 4) % 4, up = [[0, 1], [1, 0], [0, -1], [-1, 0]][k];   // haut de l'écran (0° / 90° / 180° / 270°)
    const unit = (x, y) => { const n = Math.hypot(x, y); return n > 1e-6 ? [x / n, y / n] : null; };
    const flat = unit(X[0] * up[0] + Y[0] * up[1], X[1] * up[0] + Y[1] * up[1]), upright = unit(-Z[0], -Z[1]);
    const w = Math.max(0, Math.min(1, (Math.abs(Z[2]) - 0.5) / 0.3));          // 1 : à plat, 0 : debout
    let vx = 0, vy = 0; if (flat) { vx += w * flat[0]; vy += w * flat[1]; } if (upright) { vx += (1 - w) * upright[0]; vy += (1 - w) * upright[1]; }
    if (Math.hypot(vx, vy) < 1e-6) return null;
    return (Math.atan2(vx, vy) / r + 360) % 360;
  },
  startCompass(cb) {
    const ang = () => (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    window.addEventListener('deviceorientationabsolute', e => {
      if (e.alpha == null) return;
      const h = e.beta == null || e.gamma == null ? (360 - e.alpha + ang() + 360) % 360 : Sensors.heading(e.alpha, e.beta, e.gamma, ang());
      if (h != null) cb(h);
    }, true);
  },
  async startBaro(cb) {
    const B = plug('Baro');
    if (!B) return false;
    try { await B.addListener('pressure', e => cb(e.hpa)); await B.start(); return true; } catch { return false; }
  }
};
