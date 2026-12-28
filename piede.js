// PIEDE — trova la punta vera della scarpa e la segue in ogni fotogramma del video del salto.
// Il modello guarda tutto il corpo in piccolo: mette la punta circa 4 cm dietro quella vera, la fa ballare a piede fermo e in volo ruota poco il piede.
// Qui si guarda l'immagine attorno al piede:
//  1) si sceglie un fotogramma col piede fermo e nitido, prima dello stacco;
//  2) il suolo attorno (pedane o pavimento) si ritrova in ogni fotogramma: la stabilizzazione dell'iPad sposta l'immagine fino a 3 cm durante il salto;
//  3) la scarpa è quello che copre il suolo: piede fermo contro lo stesso punto quando il piede è in volo → suola, punta e tallone;
//     (dal vivo, o se il salto è troppo basso, il suolo vuoto non c'è: la scarpa è quello che non ha i colori del suolo)
//  4) quella scarpa si insegue avanti e indietro: posizione, rotazione e piega delle dita.
// Se un passo non riesce non si inventa niente: restano i punti del modello.
// Lo stesso file lavora come modulo (pagina) e come Worker, come pedane.js.
const med = a => { const b = a.filter(v => v != null && v === v).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
const hyp = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------- Immagine ----------
function blur(src, w, h, r) { // media mobile ripetuta due volte: quasi una sfocatura gaussiana
  let a = Float32Array.from(src); if (!r) return a;
  const n = 2 * r + 1;
  for (let k = 0; k < 2; k++) {
    const b = new Float32Array(w * h), c = new Float32Array(w * h), s = new Float64Array(w);
    for (let y = 0; y < h; y++) {
      const o = y * w; let t = 0;
      for (let x = -r; x <= r; x++) t += a[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { b[o + x] = t / n; t += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    for (let y = -r; y <= r; y++) { const o = Math.min(h - 1, Math.max(0, y)) * w; for (let x = 0; x < w; x++) s[x] += b[o + x]; }
    for (let y = 0; y < h; y++) {
      const o = y * w, p = Math.min(h - 1, y + r + 1) * w, m = Math.max(0, y - r) * w;
      for (let x = 0; x < w; x++) { c[o + x] = s[x] / n; s[x] += b[p + x] - b[m + x]; }
    }
    a = c;
  }
  return a;
}
const sfoca = (f, r) => ({ I: blur(f.g, f.w, f.h, r), w: f.w, h: f.h, x0: f.x0, y0: f.y0 });
function luce(k, x, y) { // valore in un punto qualsiasi (interpolato), NaN fuori dal ritaglio
  x -= k.x0; y -= k.y0; if (!(x >= 0 && y >= 0 && x < k.w - 1 && y < k.h - 1)) return NaN;
  const i = x | 0, j = y | 0, a = x - i, b = y - j, o = j * k.w + i, I = k.I;
  return (I[o] * (1 - a) + I[o + 1] * a) * (1 - b) + (I[o + k.w] * (1 - a) + I[o + k.w + 1] * a) * b;
}

// ---------- Forma da ritrovare ----------
// Punti attorno a un centro c, con la luce di riferimento V e quanto seguono la piega delle dita B (0 = piede, 1 = dita).
// Posa p = [x, y, rotazione, piega delle dita]; h = cerniera delle dita, dir = verso del piede.
function forma(k, c, dentro, passo, h = [0, 0], dir = 1, rampa = 1) {
  const X = [], Y = [], V = [], B = [];
  for (let y = 1; y < k.h - 1; y += passo) for (let x = 1 + (passo > 1 ? (y / passo & 1) : 0); x < k.w - 1; x += passo) {
    const u = x + k.x0, v = y + k.y0; if (!dentro(u, v)) continue;
    X.push(u - c[0]); Y.push(v - c[1]); V.push(k.I[y * k.w + x]); B.push(Math.min(1, Math.max(0, (u - c[0] - h[0]) * dir / rampa + 0.5)));
  }
  const n = X.length, F = a => Float32Array.from(a), Z = () => new Float32Array(n);
  return { X: F(X), Y: F(Y), V: F(V), B: F(B), n, h, dir, qx: Z(), qy: Z(), gx: Z(), gy: Z(), rs: Z(), vs: Z(), ok: new Uint8Array(n) };
}
function piega(T, f) { // punti della forma con le dita piegate di f
  const { qx, qy } = T; if (!f) { qx.set(T.X); qy.set(T.Y); return; }
  for (let i = 0; i < T.n; i++) {
    const b = T.B[i]; if (!b) { qx[i] = T.X[i]; qy[i] = T.Y[i]; continue; }
    const g = -f * b * T.dir, c = Math.cos(g), s = Math.sin(g), x = T.X[i] - T.h[0], y = T.Y[i] - T.h[1]; qx[i] = T.h[0] + c * x - s * y; qy[i] = T.h[1] + s * x + c * y;
  }
}
function porta(T, p, X, Y, dita) { // un punto del piede → immagine, nella posa p
  if (dita && p[3]) { const g = -p[3] * T.dir, c = Math.cos(g), s = Math.sin(g), x = X - T.h[0], y = Y - T.h[1]; X = T.h[0] + c * x - s * y; Y = T.h[1] + s * x + c * y; }
  const c = Math.cos(p[2]), s = Math.sin(p[2]); return [p[0] + c * X - s * Y, p[1] + s * X + c * Y];
}
function simile(T, k, p, salta) { // somiglianza da -1 a 1: non dipende dalla luce
  piega(T, p[3]); const { qx, qy } = T, { I, w, h } = k, c = Math.cos(p[2]), s = Math.sin(p[2]), u = p[0] - k.x0, v = p[1] - k.y0;
  let n = 0, m = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let i = 0; i < T.n; i++) {
    if (salta && salta[i]) continue; m++;
    const x = u + c * qx[i] - s * qy[i], y = v + s * qx[i] + c * qy[i]; if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) continue;
    const i0 = x | 0, j0 = y | 0, fx = x - i0, fy = y - j0, o = j0 * w + i0, z = (I[o] * (1 - fx) + I[o + 1] * fx) * (1 - fy) + (I[o + w] * (1 - fx) + I[o + w + 1] * fx) * fy, t = T.V[i];
    n++; a += t; b += z; aa += t * t; bb += z * z; ab += t * z;
  }
  if (n < m * 0.7 || n < 60) return -1;
  const d = Math.sqrt((aa - a * a / n) * (bb - b * b / n)); return d > 0 ? (ab - a * b / n) / d : -1;
}
function solve(A, b) { // sistema lineare piccolo (Gauss con pivot)
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; if (Math.abs(A[i][i]) < 1e-9) return null;
    for (let r = i + 1; r < n; r++) { const m = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= m * A[i][c]; b[r] -= m * b[i]; }
  }
  const x = Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
// Rifinitura sotto il pixel: minimi quadrati sulla luce (guadagno e livello liberi); i punti che non tornano non contano.
// K = 3: posizione e rotazione; K = 4: anche la piega delle dita.
function rifinisci(T, k, p0, K, giri, salta) {
  const p = p0.slice(), { I, w, h } = k, { qx, qy, gx, gy, rs, vs, ok } = T;
  for (let q = 0; q < giri; q++) {
    piega(T, p[3]); const c = Math.cos(p[2]), s = Math.sin(p[2]), u = p[0] - k.x0, v = p[1] - k.y0; let n = 0, m0 = 0, a = 0, b = 0, aa = 0, ab = 0;
    for (let i = 0; i < T.n; i++) {
      ok[i] = 0; if (salta && salta[i]) continue; m0++;
      const x = u + c * qx[i] - s * qy[i], y = v + s * qx[i] + c * qy[i]; if (!(x >= 1 && y >= 1 && x < w - 2 && y < h - 2)) continue;
      const i0 = x | 0, j0 = y | 0, fx = x - i0, fy = y - j0, o = j0 * w + i0, A = (1 - fx) * (1 - fy), B = fx * (1 - fy), C = (1 - fx) * fy, D = fx * fy;
      const z = I[o] * A + I[o + 1] * B + I[o + w] * C + I[o + w + 1] * D, t = T.V[i];
      gx[i] = ((I[o + 1] - I[o - 1]) * A + (I[o + 2] - I[o]) * B + (I[o + w + 1] - I[o + w - 1]) * C + (I[o + w + 2] - I[o + w]) * D) / 2;
      gy[i] = ((I[o + w] - I[o - w]) * A + (I[o + w + 1] - I[o - w + 1]) * B + (I[o + 2 * w] - I[o]) * C + (I[o + 2 * w + 1] - I[o + 1]) * D) / 2;
      vs[i] = z; ok[i] = 1; n++; a += t; b += z; aa += t * t; ab += t * z;
    }
    if (n < m0 * 0.65 || n < 60) return null;
    const G = Math.max(0.3, (ab - a * b / n) / Math.max(1e-6, aa - a * a / n)), L0 = (b - G * a) / n, ar = [];
    for (let i = 0; i < T.n; i++) if (ok[i]) { rs[i] = vs[i] - G * T.V[i] - L0; if (i % 4 === 0) ar.push(Math.abs(rs[i])); }
    const m = 1.4826 * med(ar) + 1.5, lim = 3 * m, A = Array.from({ length: K }, () => Array(K).fill(0)), bb = Array(K).fill(0), J = [0, 0, 0, 0];
    for (let i = 0; i < T.n; i++) if (ok[i]) {
      const e = Math.abs(rs[i]); if (e >= lim) continue;
      const W = (1 - (e / lim) ** 2) ** 2, X = qx[i], Y = qy[i];
      J[0] = gx[i]; J[1] = gy[i]; J[2] = gx[i] * (-s * X - c * Y) + gy[i] * (c * X - s * Y); J[3] = 0;
      if (K > 3 && T.B[i]) { const dX = T.dir * T.B[i] * (Y - T.h[1]), dY = -T.dir * T.B[i] * (X - T.h[0]); J[3] = gx[i] * (c * dX - s * dY) + gy[i] * (s * dX + c * dY); }
      for (let r = 0; r < K; r++) { bb[r] -= W * J[r] * rs[i]; for (let z = 0; z < K; z++) A[r][z] += W * J[r] * J[z]; }
    }
    A[0][0] += 1; A[1][1] += 1; A[2][2] += 50; if (K > 3) { const l = 0.15 * n * m * m; A[3][3] += l; bb[3] -= l * p[3]; } // le dita restano dritte se l'immagine non dice altro
    const d = solve(A, bb); if (!d) return null;
    const L = Math.max(Math.hypot(d[0], d[1]) / 3, Math.abs(d[2]) / 0.08, K > 3 ? Math.abs(d[3]) / 0.12 : 0, 1); for (let r = 0; r < K; r++) p[r] += d[r] / L; // passo limitato
    if (K > 3) p[3] = Math.min(1, Math.max(-0.35, p[3]));
    if (Math.hypot(d[0], d[1]) < 0.02 && Math.abs(d[2]) < 0.0005) break;
  }
  return p;
}

// ---------- Gambe del modello: zone da non scambiare per suolo ----------
const OSSA = [["hip", "kn", 0.3], ["kn", "an", 0.22], ["an", "he", 0.22], ["an", "toe", 0.2], ["he", "toe", 0.2], ["hipF", "knF", 0.3], ["knF", "anF", 0.22], ["anF", "heF", 0.22], ["anF", "toeF", 0.2], ["heF", "toeF", 0.2]]; // spessori in tibie
function gambe(p, Sh, dir, m) { // → funzione: il punto è coperto da gambe o piedi di quel fotogramma? (m = margine in più, in tibie)
  const S = OSSA.map(([a, b, r]) => { const A = p[a], dx = p[b][0] - A[0], dy = p[b][1] - A[1]; return [A[0], A[1], dx, dy, 1 / (dx * dx + dy * dy || 1), ((r + m) * Sh) ** 2]; });
  for (const t of [p.toe, p.toeF]) S.push([t[0] + dir * 0.1 * Sh, t[1], 0, 0, 0, ((0.2 + m) * Sh) ** 2]); // davanti alla punta del modello c'è ancora scarpa
  return (x, y) => { for (const [a, b, dx, dy, q, r] of S) { const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) * q)), u = x - a - t * dx, v = y - b - t * dy; if (u * u + v * v < r) return true; } return false; };
}

// ---------- Contorno della scarpa ----------
// D = differenza tra immagine col piede e suolo vuoto (griglia gw × gh, origine gx0, gy0); an, he, to = punti del modello.
// Il bordo è dove la differenza scende sotto metà di quella appena dentro. → { punta, tac, suola } o null
function contorno(D, gw, gh, gx0, gy0, rum, Sh, dir, he, to) {
  const min = Math.max(9, 4 * rum), val = (x, y) => { const i = Math.round(x - gx0), j = Math.round(y - gy0); return i >= 0 && j >= 0 && i < gw && j < gh ? D[j * gw + i] : 0; };
  const raggio = (x, y, dx, dy, len) => { // da un punto dentro la scarpa verso fuori → distanza del bordo
    const h = []; let fuori = 0, bordo = null;
    for (let t = 0; t <= len; t++) {
      const v = val(x + dx * t, y + dy * t); h.push(v);
      const m = Math.max(...h.slice(-Math.round(0.09 * Sh))); if (m < min) { if (t < 0.06 * Sh) continue; break; }
      if (v >= 0.5 * m) { fuori = 0; continue; }
      if (++fuori === 1) { const u = h[h.length - 2] ?? v; bordo = u > v ? t - (0.5 * m - v) / (u - v) : t; }
      if (fuori >= Math.max(3, 0.025 * Sh)) return bordo;
    }
    return null;
  };
  const giu = []; for (let f = 0.1; f <= 0.95; f += 0.05) { const x = he[0] + (to[0] - he[0]) * f, y = he[1] + (to[1] - he[1]) * f, t = raggio(x, y, 0, 1, 0.35 * Sh); if (t != null) giu.push(y + t); }
  if (giu.length < 8) return null;
  const mg = med(giu), suola = Math.max(...giu.filter(y => Math.abs(y - mg) < 0.08 * Sh)), punte = [], tal = [];
  for (let y = suola - 1; y > suola - 0.24 * Sh; y--) {
    const a = raggio(to[0] - dir * 0.06 * Sh, y, dir, 0, 0.5 * Sh), b = raggio(he[0] + dir * 0.08 * Sh, y, -dir, 0, 0.4 * Sh);
    if (a != null) punte.push([to[0] + dir * (a - 0.06 * Sh), y]); if (b != null) tal.push([he[0] - dir * (b - 0.08 * Sh), y]);
  }
  const estremo = (L, d) => { // il punto più in fuori, salendo dalla suola: ci si ferma dove il bordo salta o rientra (sopra c'è l'altro piede)
    let best = null, prec = null, dentro = 0;
    for (const q of L) {
      if (prec && (prec[1] - q[1] > 0.05 * Sh || (q[0] - prec[0]) * d > 0.09 * Sh)) break; prec = q;
      if (!best || (q[0] - best[0]) * d > 0) best = q;
      dentro = (best[0] - q[0]) * d > 0.04 * Sh ? dentro + 1 : 0; if (dentro > 2) break;
    }
    return best && [best[0], med(L.filter(q => (best[0] - q[0]) * d < 1.5 && Math.abs(q[1] - best[1]) < 0.08 * Sh).map(q => q[1]))];
  };
  const p = estremo(punte, dir), t = estremo(tal, -dir); if (!p || !t) return null;
  const len = Math.abs(p[0] - t[0]) / Sh, av = (p[0] - to[0]) * dir / Sh; // lunghezza della scarpa e quanto sta davanti al punto del modello, in tibie
  return len > 0.5 && len < 0.95 && av > -0.03 && av < 0.35 ? { punta: p, tac: [t[0], p[1]], suola } : null;
}

// ---------- Piede fermo, un fotogramma solo ----------
// Senza il suolo vuoto la scarpa è quello che non ha i colori del suolo attorno (pedana, gomma, parquet). Serve dal vivo e, nel report, ai salti troppo bassi.
// img = { d: pixel, c: canali (1 grigi, 4 rgba), w, h, x0, y0 }; p = punti del modello negli stessi px → { punta, tac, suola } o null
export function fermo(img, p) {
  const { d, c: nc, w, h, x0, y0 } = img, { an, he, toe: to } = p, Sh = hyp(p.kn, an), dir = Math.sign(to[0] - he[0]) || 1, c1 = nc > 2 ? 1 : 0, c2 = 2 * c1, col = o => [d[o], d[o + c1], d[o + c2]]; if (!(Sh > 40)) return null;
  const gx0 = Math.round(Math.min(he[0], to[0]) - (dir > 0 ? 0.45 : 0.6) * Sh), gx1 = Math.round(Math.max(he[0], to[0]) + (dir > 0 ? 0.6 : 0.45) * Sh), gy0 = Math.round(an[1] - 0.2 * Sh), gy1 = Math.round(Math.max(he[1], to[1]) + 0.3 * Sh);
  const gw = gx1 - gx0, gh = gy1 - gy0, cop = gambe(p, Sh, dir, 0.08), alto = to[1] - 0.12 * Sh, pos = (x, y) => { x -= x0; y -= y0; return x >= 0 && y >= 0 && x < w && y < h ? (y * w + x) * nc : -1; };
  const P = []; for (let y = Math.ceil(alto); y < gy1; y += 2) for (let x = gx0; x < gx1; x += 2) { const o = pos(x, y); if (o >= 0 && !cop(x, y)) P.push(col(o)); }
  if (P.length < 200) return null;
  // colori del suolo: 5 gruppi (k-medie), si tengono quelli con almeno il 5% dei punti
  const som = v => v[0] + v[1] + v[2], dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; P.sort((a, b) => som(a) - som(b));
  let C = [0, 1, 2, 3, 4].map(k => ({ m: P[Math.floor((k + 0.5) / 5 * P.length)], n: 0 }));
  for (let q = 0; q < 12; q++) {
    const S = C.map(() => [0, 0, 0, 0]); for (const v of P) { let b = 0, m = Infinity; for (let k = 0; k < 5; k++) { const e = dist(C[k].m, v); if (e < m) { m = e; b = k; } } S[b][0] += v[0]; S[b][1] += v[1]; S[b][2] += v[2]; S[b][3]++; }
    C = S.map((z, k) => z[3] ? { m: [z[0] / z[3], z[1] / z[3], z[2] / z[3]], n: z[3] } : { m: C[k].m, n: 0 });
  }
  C = C.filter(k => k.n > 0.05 * P.length).map(k => k.m);
  const D = new Float32Array(gw * gh); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const o = pos(x + gx0, y + gy0); if (o < 0) continue; const v = col(o); let m = Infinity; for (const k of C) m = Math.min(m, dist(k, v)); D[y * gw + x] = Math.sqrt(m / 3); }
  const Df = blur(D, gw, gh, 1), rum = med([...Df].filter((v, q) => { const x = q % gw + gx0, y = (q / gw | 0) + gy0; return q % 5 === 0 && y >= alto && !cop(x, y); })) || 1;
  return contorno(Df, gw, gh, gx0, gy0, rum, Sh, dir, he, to);
}

// ---------- Tutto il video ----------
// fr[i] = { g: grigi, w, h, x0, y0 } ritaglio attorno al piede; lm[i] = { hip, kn, an, he, toe, hipF, knF, anF, heF, toeF } in px (F = altra gamba); null se manca.
// → { toe, he: [x, y] nel fotogramma; su: [punta, tallone] y riportate al fotogramma di riferimento (suolo fermo); dove } o null = usare i punti del modello
export function segui(fr, lm) {
  const N = lm.length, buono = i => fr[i] && lm[i], vivi = []; for (let i = 0; i < N; i++) if (buono(i)) vivi.push(i);
  if (vivi.length < 20) return null;
  const Sh = med(vivi.map(i => hyp(lm[i].kn, lm[i].an))), run = med(vivi.map(i => lm[i].toe[0] - lm[i].he[0])), dir = Math.sign(run) || 1;
  if (!(Sh > 40) || Math.abs(run) < 0.25 * Sh) return null; // troppo lontano o non di lato
  const memo = new Map(), im = (i, r) => { const c = i * 4 + r; if (!memo.has(c)) { memo.set(c, sfoca(fr[i], r)); if (memo.size > 24) memo.delete(memo.keys().next().value); } return memo.get(c); }; // ultimi fotogrammi sfocati

  // 1) fotogramma di riferimento: piede fermo e nitido, prima che la caviglia si sposti
  const primi = vivi.slice(0, 12), x00 = med(primi.map(i => lm[i].an[0])), y00 = med(primi.map(i => lm[i].an[1])), alto = i => Math.abs(y00 - lm[i].an[1]) / Sh;
  const fine = vivi.find(i => alto(i) > 0.2) ?? N, cand = [];
  for (const i of vivi) {
    if (i >= fine - 6) break; if (!buono(i - 2) || alto(i) > 0.08 || Math.abs(lm[i].an[0] - x00) > 0.12 * Sh) continue;
    const p = lm[i], a = fr[i], b = fr[i - 2], xs = [p.an[0], p.he[0], p.toe[0]]; let s = 0, g = 0, n = 0;
    const u0 = Math.max(a.x0, b.x0, Math.min(...xs) - 0.1 * Sh | 0), u1 = Math.min(a.x0 + a.w, b.x0 + b.w, Math.max(...xs) + 0.2 * Sh | 0), v0 = Math.max(a.y0, b.y0, p.an[1] | 0), v1 = Math.min(a.y0 + a.h, b.y0 + b.h, Math.max(p.he[1], p.toe[1]) + 0.15 * Sh | 0);
    for (let y = v0; y < v1; y += 2) for (let x = u0; x < u1 - 2; x += 2) { const o = (y - a.y0) * a.w + x - a.x0; s += Math.abs(a.g[o] - b.g[(y - b.y0) * b.w + x - b.x0]); g += Math.abs(a.g[o + 2] - a.g[o]); n++; }
    if (n > 200) cand.push({ i, mov: s / n, net: g / n });
  }
  if (!cand.length) return null;
  const net = Math.max(...cand.map(c => c.net)), rif = cand.filter(c => c.net > 0.85 * net).sort((a, b) => a.mov - b.mov)[0].i;
  const vic = vivi.filter(i => Math.abs(i - rif) <= 4), M = k => [0, 1].map(c => med(vic.map(i => lm[i][k][c]))), an = M("an"), he = M("he"), to = M("toe"), basso = Math.max(he[1], to[1]);

  // 2) suolo: il riquadro attorno al piede fermo, senza le gambe, si ritrova in ogni fotogramma
  const gx0 = Math.min(he[0], to[0]) - (dir > 0 ? 0.45 : 0.6) * Sh, gx1 = Math.max(he[0], to[0]) + (dir > 0 ? 0.6 : 0.45) * Sh, gy0 = an[1] - 0.35 * Sh, gy1 = basso + 0.42 * Sh;
  const cg = [(gx0 + gx1) / 2, (gy0 + gy1) / 2], cop = gambe(lm[rif], Sh, dir, 0.04), suolo = Array(N).fill(null);
  const G = forma(im(rif, 2), cg, (x, y) => x > gx0 && x < gx1 && y > gy0 && y < gy1 && !cop(x, y), Math.max(2, Math.round(Sh / 60))), salta = new Uint8Array(G.n);
  const cerca = (i, p0) => {
    const k = im(i, 2), f = gambe(lm[i], Sh, dir, 0.02); for (let j = 0; j < G.n; j++) salta[j] = f(p0[0] + G.X[j], p0[1] + G.Y[j]) ? 1 : 0;
    let z = rifinisci(G, k, p0, 3, 10, salta), s = z ? simile(G, k, z, salta) : -1;
    if (s < 0.85) { // non torna: si riparte da una griglia di spostamenti
      let b = null; for (let dx = -8; dx <= 8; dx += 2) for (let dy = -8; dy <= 8; dy += 2) { const p = [p0[0] + dx, p0[1] + dy, 0, 0], q = simile(G, k, p, salta); if (!b || q > b.q) b = { q, p }; }
      const y = rifinisci(G, k, b.p, 3, 12, salta), t = y ? simile(G, k, y, salta) : -1; if (t > s) { z = y; s = t; }
    }
    return z && s > 0.55 && hyp(z, cg) < 0.25 * Sh && Math.abs(z[2]) < 0.06 ? { p: z, s } : null;
  };
  if (G.n > 200) for (const v of [1, -1]) { let p = [...cg, 0, 0]; for (let i = rif; i >= 0 && i < N; i += v) if (buono(i)) { const r = cerca(i, p); if (r) { suolo[i] = r; p = r.p; } } }

  // 3) contorno della scarpa: piede fermo contro lo stesso suolo quando il piede è lontano
  const vuoti = vivi.filter(i => { const p = lm[i], g = suolo[i]; return g && g.s > 0.7 && (Math.max(p.he[1], p.toe[1]) - (g.p[1] - cg[1]) < basso - 0.42 * Sh || Math.min(Math.abs(p.he[0] - he[0]), Math.abs(p.toe[0] - to[0])) > 1.1 * Sh); });
  const gw = Math.round(gx1 - gx0), gh = Math.round(gy1 - gy0);
  const nelSuolo = (i, m) => { // riquadro del suolo preso dal fotogramma i; dove passano le gambe NaN
    const k = im(i, 0), p = suolo[i].p, f = m == null ? null : gambe(lm[i], Sh, dir, m), o = new Float32Array(gw * gh), c = Math.cos(p[2]), s = Math.sin(p[2]);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const X = x + gx0 - cg[0], Y = y + gy0 - cg[1], u = p[0] + c * X - s * Y, v = p[1] + s * X + c * Y; o[y * gw + x] = f && f(u, v) ? NaN : luce(k, u, v); }
    return o;
  };
  let S = null;
  if (vuoti.length >= 4 && suolo[rif]) {
    const V = []; for (let q = 0; q < vuoti.length; q += Math.max(1, vuoti.length / 13)) V.push(nelSuolo(vuoti[q | 0], 0.06));
    const P = vic.filter(i => suolo[i]).map(i => nelSuolo(i, null)), D = new Float32Array(gw * gh);
    for (let q = 0; q < gw * gh; q++) { const b = V.map(o => o[q]).filter(v => v === v), t = med(P.map(o => o[q])); D[q] = b.length >= 2 && t != null ? Math.abs(t - med(b)) : 0; }
    const Df = blur(D, gw, gh, 1), rum = med([...Df].filter((v, q) => q % 7 === 0 && !cop((q % gw) + gx0, (q / gw | 0) + gy0))) || 1;
    S = contorno(Df, gw, gh, gx0, gy0, rum, Sh, dir, he, to);
  }
  let dove = S ? "contorno" : "modello";
  if (!S) { // salto troppo basso o suolo non trovato: contorno dai colori, su più fotogrammi col piede fermo
    const L = []; for (let q = 0; q < cand.length; q += Math.max(1, cand.length / 9)) { const i = cand[q | 0].i, f = fr[i], g = suolo[i] ? [suolo[i].p[0] - cg[0], suolo[i].p[1] - cg[1]] : [0, 0], r = fermo({ d: f.g, c: 1, w: f.w, h: f.h, x0: f.x0, y0: f.y0 }, lm[i]); if (r) L.push({ punta: r.punta.map((v, k) => v - g[k]), tac: r.tac.map((v, k) => v - g[k]), suola: r.suola - g[1] }); }
    const m = f => med(L.map(f)), x = m(r => r.punta[0]), y = m(r => r.punta[1]), vicini = L.filter(r => hyp(r.punta, [x, y]) < 0.06 * Sh).length;
    if (vicini > 2 && vicini > 0.6 * L.length) { S = { punta: [x, y], tac: [m(r => r.tac[0]), y], suola: m(r => r.suola) }; dove = "colori"; }
  }
  if (!S) { const y = to[1] + 0.02 * Sh; S = { punta: [to[0] + dir * 0.1 * Sh, y], tac: [he[0] - dir * 0.06 * Sh, y], suola: basso + 0.1 * Sh }; } // niente contorno: distanze medie dal punto del modello
  const { punta, tac, suola } = S, FL = Math.abs(punta[0] - tac[0]);

  // 4) inseguimento della scarpa, dal riferimento in avanti e indietro: prima in grande (sfocato), poi fine
  const c = [(tac[0] + punta[0]) / 2, (an[1] + suola) / 2], cern = [punta[0] - dir * 0.27 * FL - c[0], suola - 0.05 * Sh - c[1]], ys = suola - 0.012 * Sh, passo = n => Math.max(1, Math.round(Math.sqrt(0.14 * FL * Sh / n))); // passo per avere circa n punti
  const bordo = [[punta[0] - dir, punta[1]], [punta[0] - dir * 0.05 * FL, punta[1] - 0.03 * Sh], [an[0] + dir * 0.3 * FL, an[1] + 0.2 * Sh], [an[0] + dir * 0.12 * FL, an[1] + 0.15 * Sh], [he[0] + dir * 0.04 * FL, an[1] + 0.15 * Sh], [he[0] - dir * 0.01 * FL, he[1]], [tac[0] + dir * 1.5, suola - 0.1 * Sh], [tac[0] + dir * 0.05 * FL, ys - 0.02 * Sh], [punta[0] - dir * 0.3 * FL, ys], [punta[0] - dir * 0.08 * FL, Math.min(ys, punta[1] + 0.06 * Sh)]]; // scarpa senza caviglia né pantalone
  const dentro = (x, y) => { let q = false; for (let i = 0, j = bordo.length - 1; i < bordo.length; j = i++) { const [a, b] = bordo[i], [d, e] = bordo[j]; if ((b > y) !== (e > y) && x < (d - a) * (y - b) / (e - b) + a) q = !q; } return q; };
  const T1 = forma(im(rif, 3), c, dentro, passo(200), cern, dir, 0.12 * FL), T2 = forma(im(rif, 1), c, dentro, passo(600), cern, dir, 0.12 * FL);
  if (T1.n < 80 || T2.n < 150) return null;
  const pose = Array(N).fill(null);
  for (const v of [1, -1]) {
    let p = [...c, 0, 0], u = rif, persi = 0;
    for (let i = rif; i >= 0 && i < N && persi <= 12; i += v) {
      if (!buono(i)) continue;
      const k3 = im(i, 3), k1 = im(i, 1), dx0 = lm[i].an[0] - lm[u].an[0], dy0 = lm[i].an[1] - lm[u].an[1], g = [p[0] + dx0, p[1] + dy0, p[2], p[3]]; let best = null; // g = posa spostata come la caviglia del modello
      const prova = q => { let z = rifinisci(T1, k3, q, 4, 8); if (z) z = rifinisci(T2, k1, z, 4, 12); if (!z) return; const s = simile(T2, k1, z) - 0.02 * Math.abs(z[3]); if (!best || s > best.s) best = { p: z, s }; };
      prova(p); if (Math.hypot(dx0, dy0) > 1.5) prova(g);
      if (!best || best.s < 0.93) { // movimento veloce: più partenze
        const L = []; for (let dt = -0.36; dt <= 0.361; dt += 0.09) for (let dx = -12; dx <= 12; dx += 4) for (let dy = -12; dy <= 12; dy += 4) { const q = [g[0] + dx, g[1] + dy, g[2] + dt, g[3]]; L.push([simile(T1, k3, q) - 0.0005 * Math.hypot(dx, dy) - 0.1 * Math.abs(dt), q]); }
        L.sort((a, b) => b[0] - a[0]); for (const [, q] of L.slice(0, 3)) prova(q); for (const f of [0.3, 0.6]) prova([...L[0][1].slice(0, 3), f]);
      }
      if (!best || best.s < 0.45 || hyp(porta(T2, best.p, an[0] - c[0], an[1] - c[1]), lm[i].an) > 0.4 * Sh) { persi++; continue; } // non è lui: si riprova col prossimo
      persi = 0; p = best.p; u = i; pose[i] = best;
    }
  }
  const presi = pose.filter(Boolean); if (presi.length < 0.7 * vivi.length || med(presi.map(q => q.s)) < 0.75) return null;

  // Risultato: punta e tallone nel fotogramma e la loro altezza a suolo fermo
  const toe = pose.map(q => q && porta(T2, q.p, punta[0] - c[0], punta[1] - c[1], true)), tal = pose.map(q => q && porta(T2, q.p, tac[0] - c[0], tac[1] - c[1])); let ult = null;
  const su = pose.map((q, i) => { ult = suolo[i]?.p || ult; if (!q) return null; const g = ult || [...cg, 0], k = Math.cos(g[2]), z = Math.sin(g[2]); return [toe[i], tal[i]].map(t => cg[1] - z * (t[0] - g[0]) + k * (t[1] - g[1])); });
  return { toe, he: tal, su, dove, seguiti: presi.length, suolo: suolo.filter(Boolean).length };
}

// ---------- Worker ----------
if (typeof window === "undefined" && typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage = e => {
    const { id, fr, lm, img } = e.data; let r = null; // fr = tutto il video, img = un fotogramma dal vivo
    try { r = img ? fermo(img, lm) : segui(fr, lm); } catch (err) { console.warn("Piede", err); }
    self.postMessage({ id, r });
  };
}
