// PEDANE — riconosce le due VALD ForceDecks Lite nell'immagine e ne ricava la posizione della camera.
// Serve a misurare tibia e femore senza metro: le pedane hanno misure note (scheda VALD FDLite: piastra 485 × 300 mm,
// gomma morbida 848 × 848 mm la coppia) e stanno proprio dove poggia l'atleta. Si usa il bordo della piastra di metallo, non quello della gomma.
// Lo stesso file lavora in due modi: modulo (geometria, usata dalla pagina) e Worker (ricerca nell'immagine, ~0,2 s a fotogramma).
//
// Mondo in mm: x lungo la pedana, y in alto (0 = piano d'appoggio), z allontanandosi dall'iPad; origine = angolo vicino sinistro della gomma.
// Camera q = [focale px, beccheggio, rollio, imbardata, x, y, z]; centro ottico = centro dell'immagine.
export const FM = 848, PL = 485, PW = 300;                 // gomma (coppia), piastra: lungo e largo
const MX = (FM - PL) / 2, MZ = (FM / 2 - PW) / 2;          // margini di gomma attorno alla piastra
export const NEAR = [[MX, MZ], [MX + PL, MZ], [MX + PL, MZ + PW], [MX, MZ + PW]]; // piastra vicina all'iPad
export const FAR = NEAR.map(([x, z]) => [x, z + FM / 2]);
const FOAM = [[0, 0], [FM, 0], [FM, FM], [0, FM]];
const Z_ANK = FM / 4, Z_HIP = FM / 2 - 95, Z_KNEE = (Z_ANK + Z_HIP) / 2; // profondità della gamba vicina: caviglia a metà piastra, anca a 9,5 cm dal centro
export const focal = (W, H) => 0.85 * Math.max(W, H);      // valore di partenza, poi lo corregge la rifinitura

// ---------- Geometria ----------
function rot(p, r, y) { // Rz(rollio) · Rx(beccheggio) · Ry(imbardata)
  const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r), cy = Math.cos(y), sy = Math.sin(y);
  const a = [cy, 0, sy, sp * sy, cp, -sp * cy, -cp * sy, sp, cp * cy];
  return [cr * a[0] - sr * a[3], cr * a[1] - sr * a[4], cr * a[2] - sr * a[5], sr * a[0] + cr * a[3], sr * a[1] + cr * a[4], sr * a[2] + cr * a[5], a[6], a[7], a[8]];
}
export function proj(q, W, H, X, out) { // [x,y,z, …] mm → [u,v, …] px; null se un punto è dietro la camera
  const R = rot(q[1], q[2], q[3]), n = X.length / 3; out = out || new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const dx = X[3 * i] - q[4], dy = -(X[3 * i + 1] - q[5]), dz = X[3 * i + 2] - q[6];
    const x = R[0] * dx + R[1] * dy + R[2] * dz, y = R[3] * dx + R[4] * dy + R[5] * dz, z = R[6] * dx + R[7] * dy + R[8] * dz;
    if (z < 200) return null;
    out[2 * i] = W / 2 + q[0] * x / z; out[2 * i + 1] = H / 2 + q[0] * y / z;
  }
  return out;
}
export const corners = (q, W, H, rect = NEAR) => proj(q, W, H, rect.flatMap(([x, z]) => [x, 0, z]));
function ray(q, W, H, u, v) { // direzione nel mondo di un pixel
  const R = rot(q[1], q[2], q[3]), a = (u - W / 2) / q[0], b = (v - H / 2) / q[0];
  return [R[0] * a + R[3] * b + R[6], -(R[1] * a + R[4] * b + R[7]), R[2] * a + R[5] * b + R[8]];
}
function atDepth(q, W, H, u, v, z) { const d = ray(q, W, H, u, v), t = (z - q[6]) / d[2]; return [q[4] + t * d[0], q[5] + t * d[1], z]; }
function onFloor(q, W, H, u, v, y) { const d = ray(q, W, H, u, v), t = (y - q[5]) / d[1]; return t > 0 ? [q[4] + t * d[0], q[6] + t * d[2]] : null; }

// ---------- Gambe (punti del modello, 0-1) ----------
const SX = { hip: 23, kn: 25, an: 27, he: 29, toe: 31 }, DX = { hip: 24, kn: 26, an: 28, he: 30, toe: 32 };
// Da dove partire: piede vicino (il più basso nell'immagine), tibia in px, gambe da coprire. null se l'atleta non è di lato o non si vede bene.
export function feet(lm, W, H) {
  const p = i => [lm[i].x * W, lm[i].y * H], low = S => p(S.he)[1] + p(S.toe)[1];
  const N = low(DX) > low(SX) ? DX : SX, F = N === DX ? SX : DX;
  if (Math.min(...Object.values(N).map(i => lm[i].visibility ?? 0)) < 0.5) return null;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), shankPx = d(p(N.kn), p(N.an));
  if (shankPx < 40 || Math.abs(p(N.hip)[0] - p(F.hip)[0]) > 0.6 * shankPx) return null;
  const segs = [];
  for (const S of [N, F]) for (const [a, b] of [["hip", "kn"], ["kn", "an"], ["kn", "he"], ["an", "he"]]) segs.push([...p(S[a]), ...p(S[b]), shankPx * 0.3]);
  for (const S of [N, F]) segs.push([...p(S.he), ...p(S.toe), shankPx * 0.3]);
  return { near: [(p(N.he)[0] + p(N.toe)[0]) / 2, (p(N.he)[1] + p(N.toe)[1]) / 2 + 4], shankPx, segs };
}
// Tibia e femore in cm con la camera nota; on = piede vicino appoggiato sulla piastra vicina
export function measure(q, W, H, lm) {
  const p = i => [lm[i].x * W, lm[i].y * H], low = S => p(S.he)[1] + p(S.toe)[1], N = low(DX) > low(SX) ? DX : SX;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 10;
  const a = atDepth(q, W, H, ...p(N.an), Z_ANK), k = atDepth(q, W, H, ...p(N.kn), Z_KNEE), h = atDepth(q, W, H, ...p(N.hip), Z_HIP);
  const f = onFloor(q, W, H, (p(N.he)[0] + p(N.toe)[0]) / 2, (p(N.he)[1] + p(N.toe)[1]) / 2, 20);
  return { tib: d(a, k), fem: d(k, h), on: !!f && f[0] > MX - 60 && f[0] < MX + PL + 60 && f[1] > MZ - 110 && f[1] < MZ + PW + 110 };
}

// ---------- Immagine ----------
function gray(rgba, n) { const g = new Float32Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]; return g; }
function blur(src, W, H, r) { // media mobile ripetuta due volte ≈ sfocatura gaussiana
  let a = src; const n = 2 * r + 1;
  for (let k = 0; k < 2; k++) {
    const b = new Float32Array(W * H), c = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      let s = 0; const o = y * W;
      for (let x = -r; x <= r; x++) s += a[o + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) { b[o + x] = s / n; s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    const s = new Float64Array(W); // colonne insieme, riga per riga: molto più veloce che una colonna alla volta
    for (let y = -r; y <= r; y++) { const o = Math.min(H - 1, Math.max(0, y)) * W; for (let x = 0; x < W; x++) s[x] += b[o + x]; }
    for (let y = 0; y < H; y++) {
      const o = y * W, p = Math.min(H - 1, y + r + 1) * W, m = Math.max(0, y - r) * W;
      for (let x = 0; x < W; x++) { c[o + x] = s[x] / n; s[x] += b[p + x] - b[m + x]; }
    }
    a = c;
  }
  return a;
}
function samp(I, W, H, x, y) { // valore interpolato, NaN fuori dall'immagine
  if (!(x >= 0 && y >= 0 && x < W - 1 && y < H - 1)) return NaN;
  const i = x | 0, j = y | 0, a = x - i, b = y - j, o = j * W + i;
  return (I[o] * (1 - a) + I[o + 1] * a) * (1 - b) + (I[o + W] * (1 - a) + I[o + W + 1] * a) * b;
}
function maskOf(segs, W, H) { // 1 = gambe e piedi: lì il bordo della pedana non si vede
  const m = new Uint8Array(W * H);
  for (const [a, b, c, d, t] of segs) {
    const L = Math.max(1, Math.ceil(Math.hypot(c - a, d - b))), r = t / 2;
    for (let i = 0; i <= L; i += 2) {
      const x = a + (c - a) * i / L, y = b + (d - b) * i / L, u0 = Math.max(0, x - r | 0), u1 = Math.min(W - 1, x + r | 0);
      for (let v = Math.max(0, y - r | 0); v <= Math.min(H - 1, y + r); v++) if (u1 >= u0) m.fill(1, v * W + u0, v * W + u1 + 1);
    }
  }
  return m;
}

// ---------- Ricerca ----------
// Punti a cavallo dei bordi: un punto dentro e uno fuori, a distanza d. La piastra è più chiara della gomma.
function edges(rect, n, wt, metal, out) {
  for (let i = 0; i < 4; i++) {
    const a = rect[i], b = rect[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L; // verso l'interno
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; out.push({ x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, nx, nz, wt, metal }); }
  }
  return out;
}
function model(d) {
  const e = edges(FOAM, 12, 0.35, false, edges(FAR, 12, 1, true, edges(NEAR, 12, 1, true, [])));
  return { e, P: new Float64Array(e.flatMap(p => [p.x + p.nx * d, 0, p.z + p.nz * d, p.x - p.nx * d, 0, p.z - p.nz * d])) };
}
// Quanti punti del bordo tornano (0-1): il contrasto è relativo e limitato, quindi non dipende dalla luce né da un solo bordo molto netto
function score(q, W, H, I, M, mask, tmp) {
  const u = proj(q, W, H, M.P, tmp); if (!u) return -1;
  let s = 0, w = 0;
  for (let i = 0; i < M.e.length; i++) {
    const e = M.e[i], a = samp(I, W, H, u[4 * i], u[4 * i + 1]), b = samp(I, W, H, u[4 * i + 2], u[4 * i + 3]);
    w += e.wt; if (a !== a || b !== b) continue;
    if (mask[(u[4 * i + 1] | 0) * W + (u[4 * i] | 0)] || mask[(u[4 * i + 3] | 0) * W + (u[4 * i + 2] | 0)]) { s += e.wt * 0.5; continue; }
    const c = (a - b) / (a + b + 24);
    s += e.wt * (e.metal ? Math.max(-1, Math.min(1, c / 0.11)) : Math.min(1, Math.abs(c) / 0.1));
  }
  return s / w;
}
function nelder(f, n, it) { // minimo senza derivate (Nelder–Mead), partenza da 0 con passo 1
  let S = Array.from({ length: n + 1 }, (_, i) => { const x = Array(n).fill(0); if (i) x[i - 1] = 1; return { x, v: f(x) }; });
  for (let k = 0; k < it; k++) {
    S.sort((a, b) => a.v - b.v); if (Math.abs(S[n].v - S[0].v) < 1e-6) break;
    const c = Array.from({ length: n }, (_, i) => { let s = 0; for (let j = 0; j < n; j++) s += S[j].x[i]; return s / n; }), w = S[n];
    const at = t => { const x = c.map((v, i) => v + t * (w.x[i] - v)); return { x, v: f(x) }; }, r = at(-1);
    if (r.v < S[0].v) { const e = at(-2); S[n] = e.v < r.v ? e : r; }
    else if (r.v < S[n - 1].v) S[n] = r;
    else {
      const o = at(r.v < w.v ? -0.5 : 0.5);
      if (o.v < Math.min(r.v, w.v)) S[n] = o;
      else for (let j = 1; j <= n; j++) { const x = S[j].x.map((v, i) => S[0].x[i] + 0.5 * (v - S[0].x[i])); S[j] = { x, v: f(x) }; }
    }
  }
  return S.sort((a, b) => a.v - b.v)[0].x;
}
export function find(I0, W, H, hint) {
  const f0 = focal(W, H), k = Math.max(W, H) / 1280, mask = maskOf(hint.segs.slice(0, 8), W, H);
  const L = [[6, 30, 140], [2, 16, 140], [0, 9, 160]].map(([r, d, it]) => [blur(I0, W, H, Math.max(1, Math.round(r * k))), model(d), it]); // dal grossolano al fine
  const tmp = new Float64Array(L[0][1].e.length * 4), [uf, vf] = hint.near, Z0 = f0 * 410 / hint.shankPx, B = [];
  // griglia: distanza (dalla tibia in px), inclinazione, rotazione, posizione del piede sulla piastra
  for (const kz of [0.85, 0.92, 1, 1.08, 1.16]) for (let al = 10; al <= 36; al += 3) for (const yaw of [-0.12, 0, 0.12]) for (let ox = 260; ox <= 590; ox += 33) for (const oz of [110, 170, 230, 290]) {
    const Z = Z0 * kz, pit = al * Math.PI / 180 - Math.atan((vf - H / 2) / f0);
    if (Math.abs(pit) > 0.2) continue;
    const q = [f0, pit, 0, yaw, 0, 0, 0], d = ray(q, W, H, uf, vf), t = Z / d[2]; q[4] = ox - d[0] * t; q[5] = -d[1] * t; q[6] = oz - Z;
    B.push([score(q, W, H, L[0][0], L[0][1], mask, tmp), q]);
  }
  if (!B.length) return null;
  B.sort((a, b) => b[0] - a[0]);
  const C = [];
  for (const [, q] of B) { if (C.length >= 14) break; if (C.every(c => Math.abs(c[4] - q[4]) + Math.abs(c[6] - q[6]) + 1500 * Math.abs(c[1] - q[1]) + 800 * Math.abs(c[3] - q[3]) > 90)) C.push(q); }
  const st = [0.02, 0.015, 0.04, 30, 30, 60], prior = q => 0.04 * ((q[1] / 0.12) ** 2 + (q[2] / 0.035) ** 2 + (q[3] / 0.15) ** 2); // iPad più o meno dritto
  let best = null;
  for (let q of C) {
    for (const [I, M, it] of L) {
      const b = q, at = x => [f0, ...x.map((v, i) => b[i + 1] + v * st[i])];
      q = at(nelder(x => { const p = at(x); return prior(p) - score(p, W, H, I, M, mask, tmp); }, 6, it));
    }
    const s = score(q, W, H, L[2][0], L[2][1], mask, tmp), tot = s + score(q, W, H, L[1][0], L[1][1], mask, tmp) - 2 * prior(q);
    if (!best || tot > best.tot) best = { q, s, tot };
  }
  return best;
}

// ---------- Rifinitura: ogni punto del bordo cerca il salto di luce lungo la normale, poi minimi quadrati su posa e focale ----------
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const m = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= m * A[i][c]; b[r] -= m * b[i]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
const RE = edges(FAR, 20, 1, true, edges(NEAR, 20, 1, true, []));
const RX = new Float64Array(RE.flatMap(e => [e.x, 0, e.z])), RN = new Float64Array(RE.flatMap(e => [e.x + 6 * e.nx, 0, e.z + 6 * e.nz]));
export function refine(q0, I0, W, H, segs) {
  const f0 = focal(W, H), I = blur(I0, W, H, 1), mask = maskOf(segs.slice(0, 8), W, H), sd = [0.06 * f0, 0.1, 0.05, 0.3], h = [1, 1e-4, 1e-4, 1e-4, 0.5, 0.5, 0.5];
  let q = q0.slice(), rms = 9, n = 0;
  for (let it = 0; it < 8; it++) {
    const R = it < 2 ? 7 : it < 4 ? 4 : 2.5, u = proj(q, W, H, RX), un = proj(q, W, H, RN), row = [];
    if (!u || !un) return null;
    for (let i = 0; i < RE.length; i++) {
      let nx = un[2 * i] - u[2 * i], ny = un[2 * i + 1] - u[2 * i + 1]; const l = Math.hypot(nx, ny); nx /= l; ny /= l;
      if (mask[(u[2 * i + 1] | 0) * W + (u[2 * i] | 0)]) continue;
      let best = 0, bt = 0; const g = [];
      for (let t = -R; t <= R + 0.01; t += 0.5) {
        const a = samp(I, W, H, u[2 * i] + nx * (t + 1.2), u[2 * i + 1] + ny * (t + 1.2)), b = samp(I, W, H, u[2 * i] + nx * (t - 1.2), u[2 * i + 1] + ny * (t - 1.2)), c = (a - b) / (a + b + 24);
        g.push(c); if (c > best) { best = c; bt = t; }
      }
      if (best < 0.06) continue;
      const k = g.indexOf(best); if (k > 0 && k < g.length - 1) { const d = g[k - 1] - 2 * best + g[k + 1]; if (d < 0) bt += 0.25 * (g[k - 1] - g[k + 1]) / d; } // vertice della parabola: sotto il pixel
      row.push([i, nx, ny, bt, Math.min(1, best / 0.15)]);
    }
    if (row.length < 40) return null;
    const J = h.map((d, k) => { const p = q.slice(); p[k] += d; return proj(p, W, H, RX); });
    if (J.some(x => !x)) return null;
    const A = h.map(() => Array(7).fill(0)), b = Array(7).fill(0); let ss = 0, sw = 0;
    for (const [i, nx, ny, t, w0] of row) {
      const w = w0 * (Math.abs(t) < 1 ? 1 : 1 / Math.abs(t)), g = h.map((d, k) => ((J[k][2 * i] - u[2 * i]) * nx + (J[k][2 * i + 1] - u[2 * i + 1]) * ny) / d);
      for (let a = 0; a < 7; a++) { b[a] += w * g[a] * t; for (let c = 0; c < 7; c++) A[a][c] += w * g[a] * g[c]; }
      ss += w * t * t; sw += w;
    }
    for (let k = 0; k < 7; k++) { const s2 = k < 4 ? 1 / sd[k] ** 2 : 1e-8; A[k][k] += s2; if (k < 4) b[k] += ((k ? 0 : f0) - q[k]) * s2; }
    const dq = solve(A, b); q = q.map((v, k) => v + dq[k]); rms = Math.sqrt(ss / sw); n = row.length / RE.length;
  }
  return { q, rms, n };
}
// Si accetta solo una posa credibile: bordi ritrovati, iPad dritto, altezza e distanza plausibili. Nel dubbio niente misura.
const good = r => !!r && r.rms < 1.3 && r.n >= 0.45 && Math.abs(r.q[2]) < 0.07 && r.q[5] > 400 && r.q[5] < 1700 && r.q[6] < -900 && r.q[6] > -7000;
export function run(kind, rgba, W, H, hint, q0) { // kind: "find" = cerca da zero, "check" = la camera di prima vale ancora?
  const I = gray(rgba, W * H);
  if (kind === "check") {
    const r = refine(q0, I, W, H, hint.segs); if (!good(r)) return null;
    const a = corners(q0, W, H), b = corners(r.q, W, H); return a && b && Math.max(...a.map((v, i) => Math.abs(v - b[i]))) < 8 * Math.max(W, H) / 1280 ? r : null;
  }
  const f = find(I, W, H, hint); if (!f || f.s < 0.58) return null;
  const r = refine(f.q, I, W, H, hint.segs); return good(r) ? { ...r, s: f.s } : null;
}

// ---------- Worker ----------
if (typeof window === "undefined" && typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage = e => {
    const { id, kind, buf, W, H, hint, q } = e.data; let r = null;
    try { r = run(kind, new Uint8ClampedArray(buf), W, H, hint, q); } catch (err) { console.warn("Pedane", err); }
    self.postMessage({ id, r });
  };
}
