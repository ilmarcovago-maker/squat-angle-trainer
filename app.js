// SQUAT ANGLE TRAINER — camera, scheletro, angolo ginocchio live, serie, test salto
import { FilesetResolver, PoseLandmarker }
  from "./vendor/mediapipe/vision_bundle.mjs"; // tasks-vision 1.3.0, copia locale

// Pagina e codice devono essere della stessa versione: se in cache resta una pagina vecchia mentre il codice
// è nuovo, l'app si bloccherebbe. 1° tentativo: ricarica. 2°: svuota la cache dell'app (non le serie) e
// ricarica. 3°: messaggio. È il primo controllo: prima di toccare qualsiasi elemento della pagina.
const BUILD = "54.15";
if (document.querySelector('meta[name="app-build"]')?.content !== BUILD) {
  const n = Number(sessionStorage.getItem("sat_rl") || 0);
  sessionStorage.setItem("sat_rl", String(n + 1));
  const go = () => location.replace(location.pathname + "?r=" + Date.now());
  document.getElementById("status").textContent = "Aggiorno l'app…";
  if (n === 0) go();
  else if (n === 1) {
    Promise.all([
      caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))),
      navigator.serviceWorker?.getRegistrations().then(rs => Promise.all(rs.map(r => r.unregister()))),
    ]).finally(go);
  } else document.getElementById("status").textContent = "Versione non allineata: chiudi e riapri l'app";
  throw new Error("Pagina e codice di versioni diverse");
}
sessionStorage.removeItem("sat_rl");

// Tutto servito dal repo (niente CDN): con il service worker l'app parte anche offline
const WASM_URL  = new URL("./vendor/mediapipe/wasm", import.meta.url).href;
const MODEL_URL = new URL("./models/pose_landmarker_full.task", import.meta.url).href;

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d = 2) => v == null || !isFinite(v) ? "–" : Number(v).toFixed(d).replace(".", ","); // numeri all'italiana (solo a schermo)
const cm1 = v => num(v, 1).replace(",0", ""); // 40,3 · 41
// Campi numerici larghi quanto il numero scritto (Safari non lo fa da solo)
const FIT = ["barIn", "tibiaIn", "femIn", "bodyIn", "tsTibia", "tsFem", "tsArto"].map($), fitC = document.createElement("canvas").getContext("2d");
function fitIns() {
  for (const el of FIT) {
    el.classList.toggle("lungo", el.value.length > 4); // 142,5
    const s = getComputedStyle(el); fitC.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const w = Math.ceil(fitC.measureText(el.value || el.placeholder || "0").width + 2);
    el.style.width = (el === document.activeElement ? Math.max(w, el.clientWidth) : w) + "px"; // mentre si scrive non si stringe
  }
}
for (const ev of ["input", "change", "focusout"]) document.addEventListener(ev, e => { if (FIT.includes(e.target)) setTimeout(fitIns); });
addEventListener("resize", fitIns);
const FONT = "Geist, -apple-system, system-ui, sans-serif"; // lo stesso della pagina, per i disegni su canvas e il PDF
document.fonts?.ready.then(fitIns); // i campi si misurano di nuovo quando il carattere è pronto
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const isToday = ts => new Date(ts).toDateString() === new Date().toDateString();

// ---------- Avviso breve in basso, con pulsante facoltativo ----------
let toastT = 0, toastOn = null;
function toast(txt, { btn = "", on = null, ms = 3500, ko = false } = {}) {
  const el = $("toast");
  el.querySelector("span").textContent = txt; el.querySelector("button").textContent = btn;
  const sopra = ["modeScreen", "testScreen", "anaOverlay", "taOv", "tgOv", "athOverlay", "serOverlay", "setBox"].some(id => !$(id).classList.contains("hidden"));
  el.classList.toggle("ko", ko); el.classList.toggle("qui", !sopra); el.classList.remove("hidden"); toastOn = on; // in allenamento sta sulla camera, mai sul pannello
  el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.add("hidden"), ms);
}
const toastOff = () => $("toast").classList.add("hidden");
$("toast").querySelector("button").addEventListener("click", () => { toastOff(); toastOn?.(); });

// ---------- Aggiornamenti ----------
// La versione nuova del service worker resta in attesa: pallino rosso sull'ingranaggio e si applica
// solo con "Aggiorna ora". All'apertura dell'app la pagina è già nuova (navigazione dalla rete),
// quindi un SW in attesa trovato all'avvio si attiva subito, senza ricaricare.
const updBtn = document.getElementById("updBtn"), setBox = document.getElementById("setBox");
const updTxt = document.getElementById("updTxt"), updNow = document.getElementById("updNow");
let updReg = null, updAsked = false;
function updUi() {
  const ready = !!updReg?.waiting;
  updBtn.classList.toggle("dot", ready);
  updTxt.textContent = ready ? "Nuova versione disponibile" : `Versione ${BUILD}${updReg ? " · aggiornata" : ""}`;
  updNow.textContent = ready ? "Aggiorna ora" : "Controlla";
  updNow.classList.toggle("ready", ready);
}
updBtn.addEventListener("click", () => { setBox.classList.remove("hidden"); updUi(); mvUi(); misUi(); }); // impostazioni
$("setClose").addEventListener("click", () => setBox.classList.add("hidden"));
setBox.addEventListener("click", e => { if (e.target === setBox) setBox.classList.add("hidden"); });

// ---------- Schermata iniziale: Allenamento / Test salto / Analisi ----------
// All'apertura si sceglie sempre (non si ricorda).
const modeScreen = document.getElementById("modeScreen"), testScreen = document.getElementById("testScreen");
function showMode() { testScreen.classList.add("hidden"); modeScreen.classList.remove("hidden"); homeUi(); }
$("modeTrain").addEventListener("click", () => { modeScreen.classList.add("hidden"); startCam(); });
$("modeTest").addEventListener("click", () => { modeScreen.classList.add("hidden"); testScreen.classList.remove("hidden"); tsRender(); });
$("modeAna").addEventListener("click", () => athlete ? openAnalysis(athlete) : openMosaic("analisi"));
$("testBack").addEventListener("click", showMode);
$("homeBtn").addEventListener("click", showMode); // durante la serie non si vede
$("hmSend").addEventListener("click", () => syncSeries());
function homeUi() { // testi vivi sotto i titoli
  const all = loadSeries(), oggi = athlete ? all.filter(s => isToday(s.ts) && ofAthlete(s, athlete)) : [];
  $("hmTrain").textContent = athlete ? `${athlete.cognome}${oggi.length ? ` · ${oggi.length} serie oggi` : ""}` : "Squat, ripetizioni e velocità";
  $("hmTest").textContent = testAthlete ? `${testAthlete.cognome} · ${tipoTxt(testCfg.tipo, testCfg.ang)}` : "SJ e CMJ con video";
  $("hmAna").textContent = athlete ? `${athlete.cognome} · carico, velocità, massimale` : "Carico, velocità, massimale";
  const on = !!localStorage.getItem(TOKEN_KEY), mv = $("hmMv");
  mv.textContent = on ? "MV collegato" : "MV non collegato"; mv.className = "chip " + (on ? "ok" : "");
  const n = all.filter(x => x.athleteId != null && !x.sent).length, b = $("hmSend");
  b.classList.toggle("hidden", !n || !on); b.querySelector("span").textContent = `Invia ${n} serie a MV`;
  modeUpdSync();
}
// Aggiornamento anche nella schermata iniziale: copia testo e stato di quello delle Impostazioni
const modeUpdTxt = document.getElementById("modeUpdTxt"), modeUpdBtn = document.getElementById("modeUpdBtn");
function modeUpdSync() {
  modeUpdTxt.textContent = updTxt.textContent; modeUpdBtn.textContent = updNow.textContent;
  modeUpdBtn.disabled = updNow.disabled; modeUpdBtn.classList.toggle("ready", updNow.classList.contains("ready"));
}
new MutationObserver(modeUpdSync).observe(updTxt, { childList: true, characterData: true, subtree: true });
new MutationObserver(modeUpdSync).observe(updNow, { childList: true, attributes: true });
modeUpdBtn.addEventListener("click", () => updNow.click());
updNow.addEventListener("click", () => {
  if (!updReg?.waiting) {
    updTxt.textContent = "Controllo…";
    Promise.resolve(updReg?.update()).catch(() => {}).finally(() => setTimeout(updUi, 1500));
    return;
  }
  let busy = false;
  try { busy = active; } catch {}
  if (busy) { updTxt.textContent = "Termina la serie, poi aggiorna"; return; }
  updAsked = true;
  updNow.disabled = true; updTxt.textContent = "Aggiorno…";
  updReg.waiting.postMessage("skipWaiting");
});
updUi();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").then(r => {
    updReg = r;
    if (r.waiting) r.waiting.postMessage("skipWaiting"); // avvio: pagina già nuova, attiva in silenzio
    r.addEventListener("updatefound", () => {
      const sw = r.installing;
      sw?.addEventListener("statechange", async () => {
        if (sw.state !== "installed") return;
        // appena riaperta l'app la pagina è già quella nuova: si attiva in silenzio, senza chiedere "Aggiorna ora"
        const ks = await caches.keys().catch(() => []);
        if (r.waiting && ks.filter(k => k.startsWith("sat-")).pop() === `sat-v${BUILD}`) r.waiting.postMessage("skipWaiting"); else updUi();
      });
    });
    r.update().catch(() => {});
    // l'app installata spesso riprende dal background senza ricaricarsi: controllo anche al ritorno
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") r.update().catch(() => {}); });
    updUi();
  }).catch(e => console.warn("SW non registrato", e));
  // Ricarica solo se l'aggiornamento l'ha chiesto l'utente
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (updAsked) location.reload(); updUi(); });
}

// Chiede al browser di non cancellare i dati salvati (serie) in automatico
navigator.storage?.persist?.().then(ok => console.log("Storage persistente:", ok)).catch(() => {});
const MIN_VIS = 0.5; // sotto questa visibilità l'angolo non viene mostrato
const SIDE_HYST = 0.1; // margine di visibilità per cambiare lato (evita sfarfallio)
const REARM_ANGLE = 150; // sopra questo angolo: ripetizione contata + beep riarmato
const THR_STEP = 5, THR_MIN = 30, THR_MAX = 170;
const REC_STEP = 15, REC_MIN = 15, REC_MAX = 600;
const STORE_KEY = "sat_series";
const TIBIA_KEY = "sat_tibia_cm";
const BODY_KEY = "sat_body_kg", BAR_KEY = "sat_bar_kg";
const G = 9.81;

// Indici BlazePose: anca, ginocchio, caviglia
const LEFT  = [23, 25, 27];
const RIGHT = [24, 26, 28];

const video  = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx    = canvas.getContext("2d");
const angEl  = document.getElementById("ang");
const sideEl = document.getElementById("side");
const fpsEl  = document.getElementById("fps");
const camMsg = document.getElementById("camMsg"), statusEl = document.getElementById("status"), retryBtn = document.getElementById("startBtn");

let landmarker = null;
let threshold = 90;   // soglia beep (°)
let active = false;   // sessione Start/Stop
let armed = true;     // true = può suonare alla prossima discesa
let reps = 0;
let repMins = [];      // angolo minimo di ogni ripetizione
let repVels = [];      // velocità media concentrica di ogni ripetizione (m/s)
let bottom = null;     // { t, hipY } al punto più basso della ripetizione in corso
let shankPx = [];      // lunghezze ginocchio-caviglia (px) durante la concentrica
let concPts = [];      // [t, hipY px] dal punto più basso: per la velocità massima
let repVmax = [];      // velocità massima concentrica di ogni ripetizione (m/s, media su 0,1 s)
const VMAX_WIN = 0.1;  // finestra (s) della velocità massima
let tibiaCm = Number(localStorage.getItem(TIBIA_KEY)) || 40;
let repPows = [];      // potenza media concentrica di ogni ripetizione (W)
let bodyKg = Number(localStorage.getItem(BODY_KEY)) || 0;
let barKg  = Number(localStorage.getItem(BAR_KEY)) || 0;
let curMin = Infinity; // minimo della ripetizione in corso
let recSec = 90;       // recupero impostato (s)
let recTimer = null;
let audioCtx = null;
let side = null; // "SX" | "DX": lato più vicino alla camera
let lastVideoTime = -1;
let frameT = 0, lastMT = NaN, lastClk = 0;          // tempo esatto del frame (mediaTime) in s
const SEG_TOL = 0.15;    // scarto frame se femore/tibia cambiano > 15% dalla mediana
const SEG_N = 15;        // frame buoni usati per la mediana
let segBuf = [];         // [[femorePx, tibiaPx], ...] del lato corrente
let segBad = 0;
let lastLeg = null;      // ultimo arto disegnato (per i frame scartati)
let fpsCount = 0, fpsT0 = performance.now();

// Avviso al centro della camera: avvio, caricamento del modello, errore (con Riprova)
function camState(msg, err = false) {
  camMsg.classList.toggle("hidden", !msg); statusEl.textContent = msg || "";
  camMsg.querySelector(".spin").classList.toggle("hidden", err); retryBtn.classList.toggle("hidden", !err);
}

// ---------- Modello ----------
async function initModel() {
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });
  try {
    landmarker = await PoseLandmarker.createFromOptions(vision, opts("GPU"));
    return "GPU";
  } catch (e) {
    console.warn("GPU non disponibile, fallback CPU", e);
    landmarker = await PoseLandmarker.createFromOptions(vision, opts("CPU"));
    return "CPU";
  }
}

// ---------- Camera ----------
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera non disponibile (serve HTTPS e un browser recente).");
  }
  const cam = fps => ({ audio: false, video: {
    facingMode: { ideal: "environment" },
    width:  { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: fps },
  } });
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia(cam(60)); }
  catch (e) {
    if (e.name === "NotAllowedError") throw e;
    stream = await navigator.mediaDevices.getUserMedia(cam(30)); // fallback se i 60 fps non sono accettati
  }
  video.srcObject = stream;
  await video.play();
  // Il canvas lavora alla risoluzione nativa del video: niente distorsione d'aspetto
  canvas.width  = video.videoWidth;
  canvas.height = video.videoHeight;
  camView.fit();
}

// Se l'iPad ruota, la risoluzione del video cambia
video.addEventListener("resize", () => {
  if (video.videoWidth && video.videoHeight) {
    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;
    camView.fit();
  }
});

// ---------- Vista ----------
// L'immagine riempie lo spazio in altezza e si taglia solo ai lati, seguendo l'atleta in orizzontale.
// Riguarda solo lo schermo: modello e calcoli usano sempre il fotogramma intero. full = fotogramma intero a vista.
// I disegni (gamba, barra, pedane) stanno su un canvas a parte, alla risoluzione dello schermo.
class View {
  constructor(box, cam, ovl, anchor = 0.5) {
    Object.assign(this, { box, cam, ovl, anchor, ctx: ovl.getContext("2d"), x: 0.5, moving: false, full: false, k: 0, ox: 0, oy: 0, w: 0, h: 0, dpr: 1 });
    new ResizeObserver(() => this.fit()).observe(box);
  }
  fit() {
    const w = this.box.clientWidth, h = this.box.clientHeight, W = this.cam.width, H = this.cam.height;
    if (!w || !h || !W || !H) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1); this.w = w; this.h = h;
    const ow = Math.round(w * this.dpr), oh = Math.round(h * this.dpr);
    if (this.ovl.width !== ow || this.ovl.height !== oh) { this.ovl.width = ow; this.ovl.height = oh; }
    this.k = this.full ? Math.min(w / W, h / H) : h / H;
    this.cam.style.width = `${W * this.k}px`; this.cam.style.height = `${H * this.k}px`;
    this.place();
  }
  place() {
    const iw = this.cam.width * this.k, ih = this.cam.height * this.k;
    this.ox = iw <= this.w ? (this.w - iw) / 2 : clamp(this.w * this.anchor - this.x * iw, this.w - iw, 0);
    this.oy = (this.h - ih) / 2;
    this.cam.style.transform = `translate3d(${this.ox}px, ${this.oy}px, 0)`;
  }
  follow(x) { // x dell'atleta (0-1): si muove solo se esce dalla zona centrale, senza tremolii
    if (this.full || x == null || !this.k) return;
    const d = (x - this.x) * this.cam.width * this.k;
    if (Math.abs(d) > 48) this.moving = true;
    if (!this.moving) return;
    this.x += (x - this.x) * 0.07; if (Math.abs(d) < 3) this.moving = false;
    this.place();
  }
  setFull(on) { if (this.full !== on) { this.full = on; this.fit(); } }
  get u() { return clamp(Math.sqrt(this.w * this.h) / 880, 0.7, 1.3); } // spessore dei disegni in base alla grandezza della vista
  pt(p) { return [p.x * this.cam.width * this.k + this.ox, p.y * this.cam.height * this.k + this.oy]; }      // 0-1 → schermo
  px(u, v) { return [u * this.k + this.ox, v * this.k + this.oy]; }                                            // px del video → schermo
  clear() { this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); this.ctx.clearRect(0, 0, this.w, this.h); return this.ctx; }
}
const camView = new View($("camWrap"), canvas, $("ovl"), 0.56); // un po' a destra: a sinistra c'è l'angolo

// ---------- Angolo ----------
// Angolo interno anca-ginocchio-caviglia in gradi (180 = estensione completa).
// Calcolato in pixel 2D (x,y normalizzati riscalati su larghezza/altezza reali).
function kneeAngle(lm, [h, k, a]) {
  const H = lm[h], K = lm[k], A = lm[a];
  if (Math.min(H.visibility ?? 0, K.visibility ?? 0, A.visibility ?? 0) < MIN_VIS) return null;
  const W = canvas.width, Hh = canvas.height;
  const v1x = (H.x - K.x) * W, v1y = (H.y - K.y) * Hh;
  const v2x = (A.x - K.x) * W, v2y = (A.y - K.y) * Hh;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return null;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n));
  return Math.acos(cos) * 180 / Math.PI;
}

// Lato più vicino alla camera = visibilità media anca-ginocchio-caviglia più alta.
// Cambia lato solo se l'altro supera di SIDE_HYST.
function meanVis(lm, idx) { return idx.reduce((s, i) => s + (lm[i].visibility ?? 0), 0) / idx.length; }
function pickSide(lm) {
  const vL = meanVis(lm, LEFT), vR = meanVis(lm, RIGHT);
  if (side === null) side = vL >= vR ? "SX" : "DX";
  else if (side === "SX" && vR > vL + SIDE_HYST) side = "DX";
  else if (side === "DX" && vL > vR + SIDE_HYST) side = "SX";
  return side;
}

// ---------- Filtro One Euro (Casiez 2012) ----------
// Liscia il jitter da fermo, poca latenza in movimento. t in secondi.
class OneEuro {
  constructor(minCutoff, beta, dCutoff = 1.0) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.reset();
  }
  reset() { this.x = null; this.dx = 0; this.t = null; }
  static alpha(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
  filter(x, t) {
    if (this.x === null || t <= this.t) { this.x = x; this.t = t; this.dx = 0; return x; }
    const dt = t - this.t;
    const dxRaw = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dxRaw - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    this.t = t;
    return this.x;
  }
}
const angleFilter = new OneEuro(1.0, 0.02);  // angolo in gradi
const hipFilter   = new OneEuro(1.0, 5.0);   // y anca normalizzata (0-1)
let filterSide = null;

function fmt(a) { return a == null ? "--" : `${Math.round(a)}°`; }

// ---------- Piede dal vivo ----------
// Il modello fa ballare la punta anche a piede fermo, la mette un po' indietro e ogni tanto la perde. Ma il piede è rigido:
//  - appoggiato: la punta resta dov'è finché il malleolo sta alla distanza giusta (anche se si alza solo il tallone);
//  - in movimento: malleolo + lunghezza del piede, nella direzione vista dal modello;
//  - punta non vista: si tiene l'ultima direzione. Sparisce solo se sparisce il malleolo.
// A piede fermo pieGuarda cerca sull'immagine il bordo vero della scarpa: da lì viene di quanto correggere il modello.
const PIE_AV = 0.1; // finché il bordo non è trovato: la punta vera sta in media 0,1 tibie davanti a quella del modello
const pt2d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), verso = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
class Piede {
  constructor() { this.reset(); }
  reset() { Object.assign(this, { t: null, S: 0, dir: 0, h: null, v: null, buf: [], o: null, P: null, L: 0, w: 0 }); this.stacca(); }
  stacca() { this.T = this.M = this.R = null; this.V = []; this.buf = []; this.via = this.altra = 0; } // T = punta a terra, M = [punta del modello, malleolo] medi, R = punta sull'immagine
  passo(kn, an, he, to, t) { // px del video, t in secondi; he e to = null se il modello non li vede → [tallone, punta], null se non si sono mai visti
    if (this.t != null && (t - this.t > 0.5 || t < this.t)) this.reset(); // atleta perso o cambiato
    const dt = this.t == null ? 0 : t - this.t, k = tau => 1 - Math.exp(-dt / tau), S0 = pt2d(kn, an), S = this.S = this.S ? this.S + 0.05 * (S0 - this.S) : S0; this.t = t;
    if (he) { const x = [he[0] - an[0], he[1] - an[1]]; this.h = this.h ? verso(this.h, x, k(0.05)) : x; }
    let g = null, m = null; // punta del modello portata un po' avanti lungo il piede, poi corretta con quella vista sull'immagine
    if (to) {
      const l = he ? pt2d(he, to) : 0; if (l > 0.2 * S) this.dir = Math.sign(to[0] - he[0]) || this.dir;
      g = l > 0.2 * S ? to.map((x, i) => x + (x - he[i]) / l * PIE_AV * S) : [to[0] + this.dir * PIE_AV * S, to[1]]; m = g;
      if (this.o) { const l = pt2d(g, an) || 1, x = (g[0] - an[0]) / l, y = (g[1] - an[1]) / l; m = [g[0] + this.o[0] * x - this.o[1] * y, g[1] + this.o[0] * y + this.o[1] * x]; }
      this.buf.push([t, an, m, g]); while (t - this.buf[0][0] > 0.35) this.buf.shift();
    }
    if (this.T) { // appoggiato: si stacca quando il malleolo si allontana o la punta è altrove da un po'
      const F = this.R || this.T, q = m ? pt2d(m, F) / S : 0; if (q > 0.15) this.via += q > 0.3 ? 1 : dt; else this.via = 0;
      if (this.R) this.T = verso(this.T, this.R, k(0.1)); else if (m && q <= 0.15) this.T = verso(this.T, m, k(2)); // la media lenta toglie il ballo
      if (m && q <= 0.15) this.M = [verso(this.M[0], g, k(0.7)), verso(this.M[1], an, k(0.7))];
      this.P = this.T; if (Math.abs(pt2d(an, F) / this.L - 1) > 0.16 || this.via > 0.12) this.stacca();
    } else if (this.buf.length > 5 && t - this.buf[0][0] > 0.25) { // fermo da un quarto di secondo?
      const c = j => [0, 1].map(i => median(this.buf.map(b => b[j][i]))), A = c(1), Q = c(2), fuori = (j, x, r) => this.buf.filter(b => pt2d(b[j], x) > r * S).length;
      if (!fuori(1, A, 0.05) && fuori(2, Q, 0.08) < 0.1 * this.buf.length) { this.T = this.P = Q; this.M = [c(3), A]; this.L = pt2d(Q, A); }
    }
    if (m) { const l = pt2d(m, an) || 1, L = this.L || l, x = [(m[0] - an[0]) / l * L, (m[1] - an[1]) / l * L]; this.v = this.v ? verso(this.v, x, k(0.025)) : x; }
    this.w = clamp(this.w + (this.T ? dt / 0.1 : -dt / 0.04), 0, 1); // passaggio morbido tra fermo e in movimento
    const mov = this.v && [an[0] + this.v[0], an[1] + this.v[1]];
    return [this.h && [an[0] + this.h[0], an[1] + this.h[1]], mov && this.P ? verso(mov, this.P, this.w) : mov];
  }
  vista(p) { // punta trovata sull'immagine a piede fermo: vale se almeno 3 su 5 sono d'accordo
    if (!this.T) return; const S = this.S, m = () => [0, 1].map(i => median(this.V.map(q => q[i])));
    if (this.V.length > 2 && pt2d(p, m()) > 0.05 * S) { if (++this.altra < 2) return; this.V = []; } // due volte altrove: il piede si è spostato
    this.altra = 0; this.V.push(p); if (this.V.length > 5) this.V.shift();
    const T = m(); if (this.V.filter(q => pt2d(q, T) < 0.04 * S).length < 3) return;
    const [M, A] = this.M, l = pt2d(M, A) || 1, x = (M[0] - A[0]) / l, y = (M[1] - A[1]) / l, a = T[0] - M[0], b = T[1] - M[1];
    this.R = T; this.L = pt2d(T, A); this.o = [a * x + b * y, b * x - a * y]; // correzione nel verso del piede: vale anche in volo
  }
}

// Ritagli dell'immagine attorno al piede, per piede.js: k = riduzione, punti nei px ridotti (0 = centro del primo pixel)
const pieCv = document.createElement("canvas"), pieCx = pieCv.getContext("2d", { willReadFrequently: true });
const piePunti = (l, C, O, W, H) => { const q = {}; for (const j of ["hip", "kn", "an", "he", "toe"]) { q[j] = [l[C[j]].x * W, l[C[j]].y * H]; q[j + "F"] = [l[O[j]].x * W, l[O[j]].y * H]; } return q; }; // C = lato camera, O = altra gamba (…F)
const pieBox = (q, S, W, H) => { const x = [q.an[0], q.he[0], q.toe[0]], y = [q.an[1], q.he[1], q.toe[1]]; return [clamp(Math.min(...x) - 0.65 * S, 0, W), clamp(Math.min(...y) - 0.45 * S, 0, H), clamp(Math.max(...x) + 0.65 * S, 0, W), clamp(Math.max(...y) + 0.45 * S, 0, H)]; }; // S = tibia in px
const pieDentro = (q, k) => Object.fromEntries(Object.entries(q).map(([j, p]) => [j, p.map(x => x * k - 0.5)])), pieFuori = (p, k) => p.map(x => Math.round((x + 0.5) / k * 10) / 10);
function pieFoto(v, x0, y0, w, h, k) {
  if (pieCv.width !== w || pieCv.height !== h) { pieCv.width = w; pieCv.height = h; }
  pieCx.drawImage(v, x0 / k, y0 / k, w / k, h / k, 0, 0, w, h); return pieCx.getImageData(0, 0, w, h).data;
}
// A piede fermo un fotogramma ogni 0,3 s, poi ogni 2 s, va a un Worker che cerca il bordo della scarpa: la camera non aspetta mai.
// Se il Worker non parte o il bordo non si trova, resta la correzione media.
const pieV = { wk: null, no: false, busy: false, t: 0, ko: false, pie: null, k: 1 };
function pieGuarda(pie, lm, lato) {
  if (pieV.no || pieV.busy || !pie.T || performance.now() - pieV.t < (pieV.ko ? 1000 : pie.V.length < 5 ? 300 : 2000)) return;
  if (!pieV.wk) try {
    pieV.wk = new Worker(new URL(`./piede.js?v=${BUILD}`, import.meta.url).href, { type: "module" });
    pieV.wk.onerror = () => { pieV.no = true; };
    pieV.wk.onmessage = ({ data: { r } }) => { if (r) pieV.pie.vista(pieFuori(r.punta, pieV.k)); Object.assign(pieV, { busy: false, ko: !r, t: performance.now() }); };
  } catch { pieV.no = true; return; }
  const W = video.videoWidth, H = video.videoHeight, q = piePunti(lm, TL_IDX[lato], TL_IDX[lato === "SX" ? "DX" : "SX"], W, H), k = Math.min(1, 120 / pie.S);
  const [a, b, c, d] = pieBox(q, pie.S, W, H).map(x => Math.floor(x * k)); if (c - a < 40 || d - b < 40) return;
  const px = pieFoto(video, a, b, c - a, d - b, k); Object.assign(pieV, { busy: true, pie, k });
  pieV.wk.postMessage({ img: { d: px, c: 4, w: c - a, h: d - b, x0: a, y0: b }, lm: pieDentro(q, k) }, [px.buffer]);
}

// ---------- Disegno (solo arto inferiore lato camera) ----------
const FOOT = { SX: [29, 31], DX: [30, 32] }; // tallone, punta
const camPie = new Piede(); // piede dell'allenamento
function camFoot(lm, [, k, a], s, t) { // → [tallone, punta] in px del video
  const p = i => [lm[i].x * canvas.width, lm[i].y * canvas.height], [he, to] = FOOT[s].map(i => (lm[i].visibility ?? 0) >= MIN_VIS ? p(i) : null);
  if (camPie.lato !== s) { camPie.reset(); camPie.lato = s; }
  return camPie.passo(p(k), p(a), he, to, t);
}
const C_THIGH = "#0a84ff", C_SHANK = "#64d2ff", C_KNEE = "#ffd60a", C_OK = "#30d158", C_FOOT = "#e9e9ee"; // colori di linee, grafici e punti

// Linee sottili con un filo di bordo scuro: si leggono su muro chiaro, legno e pantaloni neri
function strokeLine(g, pts, col, w) {
  const path = () => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); };
  g.lineCap = g.lineJoin = "round";
  path(); g.strokeStyle = "rgba(0,0,0,.4)"; g.lineWidth = w + Math.max(2, w * 0.7); g.stroke();
  path(); g.strokeStyle = col; g.lineWidth = w; g.stroke();
}
function joint(g, p, r, col) {
  g.beginPath(); g.arc(p[0], p[1], r * 1.45, 0, 2 * Math.PI); g.fillStyle = "rgba(0,0,0,.4)"; g.fill();
  g.beginPath(); g.arc(p[0], p[1], r, 0, 2 * Math.PI); g.fillStyle = "#fff"; g.fill(); g.lineWidth = r * 0.4; g.strokeStyle = col; g.stroke();
}
function drawLeg(lm, idx, foot, angle) { // foot = [tallone, punta] in px del video
  const g = camView.ctx, u = camView.u;
  const [H, K, A] = idx.map(i => camView.pt(lm[i])), hit = angle != null && angle <= threshold; // sotto la soglia la gamba diventa verde
  g.save();
  // arco dell'angolo al ginocchio (lato interno)
  if (angle != null) {
    const a1 = Math.atan2(H[1] - K[1], H[0] - K[0]), a2 = Math.atan2(A[1] - K[1], A[0] - K[0]);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const r = 46 * u, arco = () => { g.beginPath(); g.arc(K[0], K[1], r, a1, a1 + d, d < 0); };
    arco(); g.lineTo(K[0], K[1]); g.fillStyle = hit ? "rgba(48,209,88,.24)" : "rgba(255,214,10,.13)"; g.fill();
    g.lineCap = "round"; arco(); g.lineWidth = 4 * u; g.strokeStyle = "rgba(0,0,0,.35)"; g.stroke();
    arco(); g.lineWidth = 2 * u; g.strokeStyle = hit ? C_OK : C_KNEE; g.stroke();
  }
  if (foot[0] && foot[1]) {
    const [He, Ft] = foot.map(p => camView.px(...p));
    strokeLine(g, [A, He, Ft, A], hit ? C_OK : C_FOOT, 1.8 * u);
  }
  strokeLine(g, [K, A], hit ? C_OK : C_SHANK, 3.4 * u);
  strokeLine(g, [H, K], hit ? C_OK : C_THIGH, 3.4 * u);
  joint(g, H, 4.2 * u, hit ? C_OK : C_THIGH); joint(g, A, 4.2 * u, hit ? C_OK : C_SHANK); joint(g, K, 5.4 * u, hit ? C_OK : C_KNEE);
  g.restore();
}
// Barra della profondità a sinistra: 180° in alto, tacca sulla soglia, pallino = angolo di adesso
function drawGauge(angle) {
  const g = camView.ctx, h = camView.h, lo = Math.min(60, threshold - 20), x = 36;
  const top = $("hud").offsetTop + $("hud").offsetHeight + 34, bot = Math.min(h - 40, top + 560); if (bot - top < 120) return;
  const Y = a => top + (bot - top) * clamp((180 - a) / (180 - lo), 0, 1), hit = angle != null && angle <= threshold, W = 4;
  const bar = (y0, y1, col) => { g.beginPath(); g.moveTo(x, y0); g.lineTo(x, Math.max(y0 + 0.1, y1)); g.strokeStyle = col; g.stroke(); };
  g.save(); g.lineCap = "round"; g.lineWidth = W + 3; bar(top, bot, "rgba(0,0,0,.35)");
  g.lineWidth = W; bar(top, bot, "rgba(255,255,255,.24)");
  if (angle != null) bar(top, Y(angle), hit ? C_OK : C_KNEE);
  const yt = Y(threshold); g.lineWidth = 2; g.strokeStyle = "#fff"; g.beginPath(); g.moveTo(x - 10, yt); g.lineTo(x + 20, yt); g.stroke();
  g.font = `400 18px ${FONT}`; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.shadowColor = "rgba(0,0,0,.8)"; g.shadowBlur = 8; g.fillText(`${threshold}°`, x + 32, yt + 1); g.shadowBlur = 0;
  if (angle != null) joint(g, [x, Y(angle)], 7, hit ? C_OK : C_KNEE);
  g.restore();
}

// ---------- Sessione: soglia + beep ----------
const thrValEl = document.getElementById("thrVal");
const sessBtn  = document.getElementById("sessBtn");
const repsEl   = document.getElementById("reps");

// Soglia, recupero, velocità minima e carico si ricordano per ogni atleta (profilo); l'ultimo valore usato fa da base
const THR_KEY = "sat_thr", REC_KEY = "sat_rec";
function setThreshold(v, save = true) {
  threshold = Math.max(THR_MIN, Math.min(THR_MAX, v));
  thrValEl.textContent = `${threshold}°`;
  localStorage.setItem(THR_KEY, String(threshold));
  if (save) saveProfile({ thr: threshold });
}
document.getElementById("thrMinus").addEventListener("click", () => setThreshold(threshold - THR_STEP));
document.getElementById("thrPlus").addEventListener("click",  () => setThreshold(threshold + THR_STEP));

const sidePanel = $("sidePanel");
function popEl(el) { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); } // piccolo scatto quando il numero cambia
sessBtn.addEventListener("click", () => {
  // AudioContext creato/sbloccato dentro un gesto utente (obbligatorio su iOS)
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state !== "running") audioCtx.resume(); // anche "interrupted" (iPad bloccato, chiamata)
  if (!active && voiceOn && "speechSynthesis" in window) speechSynthesis.speak(new SpeechSynthesisUtterance("")); // sblocca la voce su iOS
  if (!active && !video.srcObject) { startCam(); return; } // camera spenta o negata: prima quella
  if (!active && !training && !startTraining()) return; // la serie parte dentro un allenamento
  active = !active;
  armed = true;
  sidePanel.classList.toggle("live", active); // il pannello diventa il tabellone della serie
  if (active) {
    setRoiEdit(false); stopRecovery();
    reps = 0; repMins = []; repVels = []; repVmax = []; concPts = []; repPows = []; powEl.textContent = "--"; curMin = Infinity; bottom = null; shankPx = [];
    velEl.textContent = "--"; velEl.style.color = "";
    repsEl.textContent = "0"; $("lvMin").textContent = "--"; $("lvMax").textContent = "--";
    $("lvAth").textContent = athlete?.cognome || ""; $("lvKg").textContent = barKg ? `${cm1(barKg)} kg` : "senza carico";
    $("lvVmin").textContent = vminTarget ? `min ${num(vminTarget)}` : "";
    hideSummary();
  } else {
    misEndSerie(); // misura con le pedane arrivata durante la serie: prima di salvare
    const vuota = reps === 0;
    saveSeries();
    if (vuota) toast("Nessuna ripetizione: serie non salvata"); else startRecovery();
  }
  if (active) serieStart = Date.now();
  renderTraining();
  renderLiveBars();
  sessBtn.textContent = active ? "Fine serie" : "Start serie";
  sessBtn.classList.toggle("on", active);
});

// Beep on/off (soglia angolo e fine recupero), dal pannello Impostazioni
const BEEP_KEY = "sat_beep";
let beepOn = localStorage.getItem(BEEP_KEY) !== "0";
const beepBtn = document.getElementById("beepBtn");
function swUi(b, on) { b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
function beepUi() { swUi(beepBtn, beepOn); }
beepUi();
beepBtn.addEventListener("click", () => { beepOn = !beepOn; localStorage.setItem(BEEP_KEY, beepOn ? "1" : "0"); beepUi(); });
// Voce "Più veloce" on/off (Impostazioni)
const VOICE_KEY = "sat_voice";
let voiceOn = localStorage.getItem(VOICE_KEY) !== "0";
const voiceBtn = document.getElementById("voiceBtn");
function voiceUi() { swUi(voiceBtn, voiceOn); }
voiceUi();
voiceBtn.addEventListener("click", () => { voiceOn = !voiceOn; localStorage.setItem(VOICE_KEY, voiceOn ? "1" : "0"); voiceUi(); });
function speak(txt) {
  if (!voiceOn || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(txt);
  u.lang = "it-IT"; u.rate = 1.05;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
function beep(freq = 1000, dur = 0.2, delay = 0) {
  if (!audioCtx || !beepOn) return;
  const t = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = "square";
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

// ---------- Velocità concentrica (indicativa) ----------
// Dal punto più basso (angolo minimo) al ritorno a REARM_ANGLE:
// spostamento verticale dell'anca / tempo, scala px→m dalla tibia (mediana dei frame).
const velEl = document.getElementById("vel");
const tibiaIn = document.getElementById("tibiaIn");
tibiaIn.value = tibiaCm;
tibiaIn.addEventListener("change", () => {
  const v = Number(tibiaIn.value);
  if (v >= 20 && v <= 70) {
    tibiaCm = v; localStorage.setItem(TIBIA_KEY, String(v)); saveProfile({ tibiaCm: v, tibiaPending: true, ...misMano() });
    if (athlete) tibiaToMv(athlete.id, v);
  }
  else tibiaIn.value = loadProfile().tibiaCm || "";
});
const femIn = $("femIn"); // femore: solo sull'iPad (in MV non c'è il campo)
femIn.addEventListener("change", () => {
  const v = Number(femIn.value);
  if (v >= 20 && v <= 70) saveProfile({ femoreCm: v, ...misMano() }); else renderAthlete();
});
// Potenza media concentrica = (bilanciere + peso corporeo) × g × velocità media
const powEl = document.getElementById("pow");
function bindKg(id, key, get, set, max) {
  const el = document.getElementById(id);
  el.value = get();
  el.addEventListener("change", () => {
    const v = Number(el.value);
    if (v >= 0 && v <= max) { set(v); localStorage.setItem(key, String(v)); }
    else el.value = get();
  });
}
// Peso corporeo: per atleta (profilo), con l'ultimo valore come default
const bodyIn = document.getElementById("bodyIn");
bodyIn.value = bodyKg;
bodyIn.addEventListener("change", () => {
  const v = Number(bodyIn.value);
  if (v >= 0 && v <= 200) { bodyKg = v; localStorage.setItem(BODY_KEY, String(v)); saveProfile({ bodyKg: v }); }
  else bodyIn.value = bodyKg;
});
bindKg("barIn",  BAR_KEY,  () => barKg,  v => { barKg = v; saveProfile({ barKg: v }); }, 400);
// Bilanciere: ± 2,5 kg (dischi più piccoli tipici)
function setBar(v, save = true) {
  barKg = v; document.getElementById("barIn").value = v; fitIns(); localStorage.setItem(BAR_KEY, String(v));
  if (save) saveProfile({ barKg: v });
}
function stepBar(d) { setBar(Math.max(0, Math.min(400, Math.round((barKg + d) * 2) / 2))); }
document.getElementById("barMinus").addEventListener("click", () => stepBar(-2.5));
document.getElementById("barPlus").addEventListener("click", () => stepBar(2.5));
function powerOf(v) {
  const m = bodyKg + barKg;
  return v == null || m <= 0 ? null : m * G * v;
}

function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
function concentricVel(hipY, t) {
  if (!bottom || shankPx.length < 3) return null;
  const dt = t - bottom.t;
  const dyPx = bottom.hipY - hipY; // y cresce verso il basso
  if (dt <= 0 || dyPx <= 0) return null;
  const mPerPx = (tibiaCm / 100) / median(shankPx);
  return dyPx * mPerPx / dt;
}
// Velocità massima: miglior salita dell'anca su una finestra di 0,1 s (frame per frame è troppo instabile)
function concentricVmax() {
  if (concPts.length < 3 || shankPx.length < 3) return null;
  const mPerPx = (tibiaCm / 100) / median(shankPx);
  let best = null;
  for (let i = 1, j = 0; i < concPts.length; i++) {
    while (j < i - 1 && concPts[i][0] - concPts[j + 1][0] >= VMAX_WIN) j++;
    const dt = concPts[i][0] - concPts[j][0];
    if (dt < VMAX_WIN * 0.8) continue;
    const v = (concPts[j][1] - concPts[i][1]) * mPerPx / dt;
    if (best == null || v > best) best = v;
  }
  return best != null && best > 0 ? best : null;
}

function checkThreshold(angle, lm, idx, hipYn) {
  if (!active || angle == null) return;
  const [h, k, a] = idx;
  const hipY = (hipYn ?? lm[h].y) * canvas.height;
  const t = frameT;
  if (angle < curMin) { curMin = angle; bottom = { t, hipY }; shankPx = []; concPts = []; }
  concPts.push([t, hipY]);
  shankPx.push(Math.hypot((lm[k].x - lm[a].x) * canvas.width, (lm[k].y - lm[a].y) * canvas.height));
  if (armed && angle <= threshold) { beep(); armed = false; }
  else if (!armed && angle >= REARM_ANGLE) {
    armed = true;
    reps++;
    repMins.push(Math.round(curMin));
    const v = concentricVel(hipY, t);
    repVels.push(v == null ? null : Math.round(v * 100) / 100);
    const vm = concentricVmax();
    repVmax.push(vm == null ? null : Math.round(vm * 100) / 100);
    velEl.textContent = v == null ? "--" : num(v); velEl.style.color = vminTarget && v != null ? velColor(v) : "";
    $("lvMax").textContent = repVmax.some(x => x != null) ? num(Math.max(...repVmax.filter(x => x != null))) : "--";
    $("lvMin").textContent = `${Math.min(...repMins)}°`;
    if (vminTarget > 0 && v != null && v < vminTarget) speak("Più veloce");
    renderLiveBars();
    const p = powerOf(v);
    repPows.push(p == null ? null : Math.round(p));
    powEl.textContent = p == null ? "--" : String(Math.round(p));
    curMin = Infinity; bottom = null; shankPx = []; concPts = [];
    repsEl.textContent = String(reps); popEl(repsEl); popEl(velEl);
  }
}

// ---------- Salvataggio serie (localStorage) ----------
function mean(arr, dec) {
  const v = arr.filter(x => x != null);
  if (!v.length) return null;
  const k = 10 ** dec;
  return Math.round(v.reduce((s, x) => s + x, 0) / v.length * k) / k;
}
function loadSeries() {
  const all = loadSeriesRaw();
  if (all.some(x => !x.cid)) { all.forEach(x => { if (!x.cid) x.cid = newId(); }); try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch {} }
  return all;
}
function loadSeriesRaw() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function saveSeries() {
  if (reps === 0) return; // niente serie vuote
  const all = loadSeries(), pr0 = loadProfile();
  const meanVel = mean(repVels, 2);
  all.push({ cid: newId(), ts: new Date().toISOString(), reps, threshold, side, repMins: [...repMins],
             repVels: [...repVels], meanVel, tibiaCm, athlete: athlete?.cognome || "", athleteId: athlete?.id ?? null, trainingId: training?.id ?? null,
             repVmax: [...repVmax], vmin: vminTarget || null, maxVmax: repVmax.some(x => x != null) ? Math.max(...repVmax.filter(x => x != null)) : null,
             bodyKg, barKg, repPows: [...repPows], meanPow: mean(repPows, 0),
             misura: !pr0.tibiaCm ? "nessuna" : pr0.mis?.src || "mano" }); // da dove viene la tibia ("nessuna" = 40 cm provvisori)
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); }
  catch (e) { console.error("Salvataggio serie fallito", e); }
  if (training) { training.series++; training.reps += reps; saveTraining(); }
  const mp = mean(repPows, 0);
  showSummary(athlete?.cognome || "", [
    [meanVel == null ? "--" : num(meanVel), "velocità media m/s"],
    [mp == null ? "--" : String(mp), "potenza media W"],
    [String(reps), "ripetizioni"], [barKg ? cm1(barKg) : "–", "carico kg"]], { sub: `Serie ${training ? training.series : ""}${pr0.tibiaCm ? "" : " · tibia provvisoria 40 cm"}`, bars: [...repVels], btn: "Prossima serie", nextAth: true });
  document.querySelector("#summary .quad > div b").style.color = vminTarget && meanVel != null ? velColor(meanVel) : "";
  // Profilo atleta: angolo minimo più basso + velocità massima più alta
  const pr = loadProfile();
  const vms = repVmax.filter(x => x != null);
  saveProfile({
    minAng: Math.min(pr.minAng ?? Infinity, ...repMins),
    vmax: vms.length ? Math.max(pr.vmax ?? 0, ...vms) : pr.vmax ?? null });
  renderSeries();
}
// ---------- Pannello: atleta, filtri, lista ----------
const ATHLETE_KEY = "sat_athlete";

// ---------- Atleta: mosaico dalla rosa di MV Performance ----------
const MV_API = "https://mv-performance-2.onrender.com";
const TOKEN_KEY = "sat_mv_token", ROSTER_KEY = "sat_roster", PROFILES_KEY = "sat_profiles";
const athBtn = document.getElementById("athBtn"), athImg = document.getElementById("athImg");
const athName = document.getElementById("athName"), athProf = document.getElementById("athProf");
const athOverlay = document.getElementById("athOverlay"), athGrid = document.getElementById("athGrid");
const mvLogin = document.getElementById("mvLogin"), athMsg = document.getElementById("athMsg");
let athlete = null; // { id, cognome, nome, foto }
try { const a = JSON.parse(localStorage.getItem(ATHLETE_KEY)); if (a && typeof a === "object") athlete = a; } catch {}

function fotoUrl(p) { return !p ? "" : p.startsWith("http") ? p : MV_API + p; }
function loadProfiles() { try { return JSON.parse(localStorage.getItem(PROFILES_KEY)) || {}; } catch { return {}; } }
function loadProfile() { return athlete?.id != null ? loadProfiles()[athlete.id] || {} : {}; }
function saveProfile(patch) {
  if (athlete?.id == null) return;
  const all = loadProfiles();
  all[athlete.id] = { ...(all[athlete.id] || {}), ...patch };
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(all)); } catch (e) { console.error(e); }
  renderAthlete();
}
const ofAthlete = (s, a) => s.athleteId != null ? s.athleteId === a.id : s.athlete === (a.cognome || a.nickname); // serie di quell'atleta
function avatar(img, ini, a) { // foto oppure iniziale
  const f = a && fotoUrl(a.foto);
  img.classList.toggle("hidden", !f); if (f) img.src = f;
  ini.textContent = a ? (a.cognome || a.nickname || "?")[0] : "";
}
function renderAthlete() {
  athName.textContent = athlete ? athlete.cognome : "Scegli l'atleta";
  avatar(athImg, $("athIni"), athlete);
  const pr = loadProfile(), bits = [];
  if (pr.minAng != null && isFinite(pr.minAng)) bits.push(`${pr.minAng}°`);
  if (pr.vmax != null) bits.push(`${num(pr.vmax)} m/s`);
  athProf.textContent = bits.length ? "Record " + bits.join(" · ") : "";
  if (document.activeElement !== femIn) femIn.value = pr.femoreCm || "";
  const auto = pr.mis?.src === "pedane"; // pallino verde: misurate con le pedane
  tibiaIn.closest("label").className = auto && pr.tibiaCm ? "auto" : athlete && !pr.tibiaCm ? "miss" : ""; femIn.closest("label").className = auto && pr.femoreCm ? "auto" : "";
  fitIns();
}
// Valori dell'atleta scelto: mai quelli del precedente
function applyProfile() {
  const pr = loadProfile();
  tibiaCm = pr.tibiaCm || 40; tibiaIn.value = pr.tibiaCm || ""; // senza misura: 40 cm provvisori, campo vuoto
  if (pr.tibiaCm) localStorage.setItem(TIBIA_KEY, String(tibiaCm));
  bodyKg = pr.bodyKg ?? 0; bodyIn.value = pr.bodyKg != null ? bodyKg : "";
  if (pr.bodyKg != null) localStorage.setItem(BODY_KEY, String(bodyKg));
  if (pr.vminTarget != null) setVmin(pr.vminTarget, false);
  if (pr.thr) setThreshold(pr.thr, false);
  if (pr.rec) setRec(pr.rec, false);
  setBar(pr.barKg ?? (athlete ? loadSeries().filter(s => ofAthlete(s, athlete)).pop()?.barKg : 0) ?? 0, false); // ultimo carico usato
  misReset();
}
function selectAthlete(g) {
  if (training && training.athleteId !== g.id) stopTraining(false); // cambio atleta = chiude il suo allenamento
  athlete = { id: g.id, cognome: g.cognome || g.nickname || "", nome: g.nome || "", foto: g.foto || "" };
  localStorage.setItem(ATHLETE_KEY, JSON.stringify(athlete));
  toastOff(); applyProfile();
  renderAthlete();
  renderSeries();
  athOverlay.classList.add("hidden");
  bodyFromMv(g.id);
  tibiaFromMv(g.id);
}
// Peso corporeo dall'ultima BIA in MV (ultimi 180 giorni); senza rete o senza misura resta quello dell'iPad
async function bodyFromMv(id) {
  bodyIn.title = "";
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    const from = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
    const r = await fetch(MV_API + "/bia?giocatore_id=" + id + "&data_from=" + from, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) return;
    const row = (await r.json()).find(b => Number(b.peso) > 0);
    if (!row || athlete?.id !== id) return;
    const kg = Math.round(Number(row.peso) * 10) / 10;
    bodyKg = kg; bodyIn.value = kg; fitIns(); localStorage.setItem(BODY_KEY, String(kg));
    saveProfile({ bodyKg: kg });
    bodyIn.title = "Ultima BIA in MV: " + String(row.data).slice(0, 10);
  } catch {}
}
function pickTile(g) { if (athMode === "analisi") openAnalysis(g); else if (athMode === "test") selectTestAthlete(g); else selectAthlete(g); }
const avaHtml = g => { const f = fotoUrl(g.foto); return `<span class="ava">${f ? `<img src="${esc(f)}" alt="">` : ""}${esc((g.cognome || g.nickname || "?")[0])}</span>`; };
function renderGrid(list) {
  athGrid.innerHTML = "";
  const extra = loadExtra().filter(x => !list.some(g => g.id === x.id)); // atleti di prova: non sono nella rosa MV
  const sorted = [...list, ...extra].sort((a, b) => (a.cognome || "").localeCompare(b.cognome || "", "it"));
  const cur = athMode === "test" ? testAthlete : athlete;
  for (const g of sorted) {
    const b = document.createElement("button");
    b.className = "tile" + (cur?.id === g.id ? " sel" : "");
    b.innerHTML = avaHtml(g) + `<span>${esc(g.cognome || g.nickname || "")}</span>` + (g.prova ? `<small class="prova">di prova</small>` : "");
    b.addEventListener("click", () => pickTile(g));
    athGrid.appendChild(b);
  }
  // In cima chi si è allenato oggi, dall'ultimo: nelle rotazioni il cambio è un tocco
  const box = $("athTodayRow"), day = new Map();
  if (athMode === "scegli") for (const s of loadSeries()) if (s.athleteId != null && isToday(s.ts)) { const d = day.get(s.athleteId) || { n: 0 }; d.n++; d.ts = s.ts; d.kg = s.barKg; day.set(s.athleteId, d); }
  box.innerHTML = "";
  for (const [id, d] of [...day].sort((a, b) => a[1].ts < b[1].ts ? 1 : -1)) {
    const g = sorted.find(x => x.id === id); if (!g) continue;
    const b = document.createElement("button"); b.className = "tday";
    b.innerHTML = avaHtml(g) + `<span><b>${esc(g.cognome || g.nickname || "")}</b><small>${d.n} serie${d.kg ? ` · ${cm1(d.kg)} kg` : ""}</small></span>`;
    b.addEventListener("click", () => pickTile(g)); box.appendChild(b);
  }
  $("athToday").classList.toggle("hidden", !box.children.length);
}
function showLogin(msg) {
  mvLogin.classList.remove("hidden");
  athMsg.textContent = msg || "Accedi con le credenziali di MV Performance";
}
// ---------- Atleti di prova: creati in MV (POST /giocatori), senza contratto quindi fuori dalla rosa ----------
// L'iPad li ricorda in sat_extra_athletes e li aggiunge al mosaico.
const EXTRA_KEY = "sat_extra_athletes";
const athNew = document.getElementById("athNew");
function loadExtra() { try { return JSON.parse(localStorage.getItem(EXTRA_KEY)) || []; } catch { return []; } }
document.getElementById("athAdd").addEventListener("click", () => {
  if (!localStorage.getItem(TOKEN_KEY)) { showLogin("Per creare un atleta di prova accedi a MV"); return; }
  athNew.classList.toggle("hidden"); athMsg.textContent = "";
  if (!athNew.classList.contains("hidden")) document.getElementById("newCog").focus();
});
document.getElementById("newCancel").addEventListener("click", () => athNew.classList.add("hidden"));
document.getElementById("newSave").addEventListener("click", async () => {
  const cognome = document.getElementById("newCog").value.trim(), nome = document.getElementById("newNome").value.trim();
  if (!cognome) { athMsg.textContent = "Scrivi almeno il cognome"; return; }
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) { showLogin("Per creare un atleta di prova accedi a MV"); return; }
  athMsg.textContent = "Creo l'atleta in MV…";
  try {
    const r = await fetch(MV_API + "/giocatori", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ nickname: ("PROVA " + cognome).toUpperCase(), cognome, nome: nome || null,
                             note: "Atleta di prova (Squat Angle Trainer)" }) });
    if (r.status === 401) { localStorage.removeItem(TOKEN_KEY); showLogin("Accesso scaduto, rientra"); return; }
    if (r.status === 403) { athMsg.textContent = "Il tuo utente MV non può creare atleti (serve il permesso Anagrafica)"; return; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const { id } = await r.json();
    const g = { id, cognome, nome, nickname: ("PROVA " + cognome).toUpperCase(), foto: null, prova: true };
    localStorage.setItem(EXTRA_KEY, JSON.stringify([...loadExtra(), g]));
    document.getElementById("newCog").value = ""; document.getElementById("newNome").value = "";
    athNew.classList.add("hidden");
    athMsg.textContent = `Creato in MV: ${cognome}`;
    let roster = []; try { roster = JSON.parse(localStorage.getItem(ROSTER_KEY)) || []; } catch {}
    renderGrid(roster);
  } catch (e) { athMsg.textContent = "Atleta non creato (" + e.message + ")"; }
});
async function loadRoster(force) {
  const cached = (() => { try { return JSON.parse(localStorage.getItem(ROSTER_KEY)) || []; } catch { return []; } })();
  if (cached.length) renderGrid(cached);
  if (cached.length && !force) return;
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) { showLogin(); return; }
  athMsg.textContent = "Carico la rosa…";
  try {
    const r = await fetch(MV_API + "/giocatori/roster", { headers: { Authorization: "Bearer " + token } });
    if (r.status === 401) { localStorage.removeItem(TOKEN_KEY); showLogin("Accesso scaduto, rientra"); return; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const list = await r.json();
    localStorage.setItem(ROSTER_KEY, JSON.stringify(list));
    renderGrid(list);
    mvLogin.classList.add("hidden");
    athMsg.textContent = "";
  } catch (e) {
    athMsg.textContent = cached.length ? "Senza rete: rosa salvata" : "Rosa non raggiungibile (" + e.message + ")";
  }
}
// Accesso MV Performance dal pannello Impostazioni: Esci toglie il token, Accedi apre il login nel mosaico
const mvBtn = document.getElementById("mvBtn");
function mvUi() {
  const on = !!localStorage.getItem(TOKEN_KEY);
  mvBtn.textContent = on ? "Esci" : "Accedi";
  document.getElementById("mvMsg").textContent = on ? "Collegato: rosa, pesi e tibie da MV" : "Non collegato";
  if (!modeScreen.classList.contains("hidden")) homeUi();
}
mvBtn.addEventListener("click", () => {
  if (localStorage.getItem(TOKEN_KEY)) { localStorage.removeItem(TOKEN_KEY); mvUi(); return; }
  setBox.classList.add("hidden"); openMosaic("scegli"); showLogin();
});
document.getElementById("mvLoginBtn").addEventListener("click", async () => {
  const username = document.getElementById("mvUser").value.trim();
  const password = document.getElementById("mvPass").value;
  if (!username || !password) return;
  athMsg.textContent = "Accesso…";
  try {
    const r = await fetch(MV_API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
                                                  body: JSON.stringify({ username, password }) });
    if (!r.ok) { athMsg.textContent = "Utente o password errati"; return; }
    localStorage.setItem(TOKEN_KEY, (await r.json()).token);
    mvUi();
    document.getElementById("mvPass").value = "";
    mvLogin.classList.add("hidden");
    loadRoster(true);
  } catch (e) { athMsg.textContent = "MV Performance non raggiungibile (" + e.message + ")"; }
});
$("mvUser").addEventListener("keydown", e => { if (e.key === "Enter") $("mvPass").focus(); }); // Invio della tastiera
$("mvPass").addEventListener("keydown", e => { if (e.key === "Enter") { $("mvPass").blur(); $("mvLoginBtn").click(); } });
// ---------- Allenamento: Start/Stop per atleta, contiene le serie ----------
const TRAIN_KEY = "sat_training", TRAINS_KEY = "sat_trainings";
const trainInfo = document.getElementById("trainInfo");
let training = null; // { id, athleteId, athlete, start, series, reps }
try { training = JSON.parse(localStorage.getItem(TRAIN_KEY)); } catch {}
let trainTick = null;
function saveTraining() {
  if (training) localStorage.setItem(TRAIN_KEY, JSON.stringify(training)); else localStorage.removeItem(TRAIN_KEY);
  renderTraining();
}
function startTraining() {
  if (!athlete) { openMosaic("scegli"); return false; }
  training = { id: Date.now(), athleteId: athlete.id, athlete: athlete.cognome, start: new Date().toISOString(), series: 0, reps: 0 };
  saveTraining();
  return true;
}
// Chiude l'allenamento dell'atleta (salvato in sat_trainings, visibile in Analisi) e libera l'atleta.
// nextAthlete: apre subito il mosaico per scegliere il prossimo.
function stopTraining(nextAthlete = true) {
  if (!training) return;
  if (active) sessBtn.click(); // chiude e salva la serie in corso
  stopRecovery();
  let all = [];
  try { all = JSON.parse(localStorage.getItem(TRAINS_KEY)) || []; } catch {}
  const ser = loadSeries().filter(x => x.trainingId === training.id);
  const vels = ser.flatMap(x => x.repVels || []), pows = ser.flatMap(x => x.repPows || []);
  const sum = { series: ser.length, reps: ser.reduce((n, x) => n + x.reps, 0), meanVel: mean(vels, 2), meanPow: mean(pows, 0) };
  all.push({ ...training, ...sum, end: new Date().toISOString() });
  try { localStorage.setItem(TRAINS_KEY, JSON.stringify(all)); } catch (e) { console.error(e); }
  training = null;
  saveTraining();
  if (!nextAthlete) return; // cambio atleta dal mosaico: l'atleta nuovo lo imposta selectAthlete
  athlete = null;
  localStorage.removeItem(ATHLETE_KEY);
  applyProfile(); renderAthlete();
  renderSeries();
  openMosaic("scegli");
}
const sumEl = document.getElementById("summary");
const sumBars = document.getElementById("sumBars"), sumRec = document.getElementById("sumRec");
// Resoconto sulla camera: cells = 4 coppie [valore, etichetta]; bars = velocità per ripetizione (solo serie)
function showSummary(title, cells, { sub = "", bars = null, btn = "Chiudi", nextAth = false } = {}) {
  document.getElementById("sumName").textContent = title; $("sumSub").textContent = sub;
  document.querySelectorAll("#summary .quad > div").forEach((d, k) => {
    d.querySelector("b").textContent = cells[k][0]; d.querySelector("b").style.color = ""; d.querySelector("span").textContent = cells[k][1];
  });
  document.getElementById("sumClose").textContent = btn;
  sumBars.classList.toggle("hidden", !bars);
  sumEl.classList.remove("hidden");
  if (bars) drawBars(sumBars, bars);
  document.getElementById("sumNext").classList.toggle("hidden", !nextAth);
  sumRec.classList.add("hidden");
}
function hideSummary() {
  sumEl.classList.add("hidden");
  if (recTimer) cdEl.classList.remove("hidden"); // il recupero resta in basso sulla camera
}
document.getElementById("sumClose").addEventListener("click", hideSummary); // Prossima serie: il recupero continua
document.getElementById("sumNext").addEventListener("click", () => { hideSummary(); stopTraining(true); });
// Grafico a barre delle velocità medie per ripetizione: verde sopra la minima, rosso sotto
function velColor(v) { return !vminTarget || v == null ? "#f5f5f7" : v >= vminTarget ? "#30d158" : "#ff4d57"; }
function drawBars(cv, vels) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || H < 70) return; // troppo basso per le barre (telefono)
  cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const n = Math.max(vels.length, 6), top = 32, bot = 28, px = 12, h = H - top - bot;
  const vmax = Math.max(0.4, vminTarget * 1.25, ...vels.filter(v => v != null));
  const bw = (W - 2 * px) / n, y = v => top + h - (v / vmax) * h, w = Math.min(bw * 0.62, 54);
  c.textAlign = "center";
  if (vminTarget) { // linea della velocità minima
    c.strokeStyle = "rgba(255,255,255,.4)"; c.setLineDash([3, 6]); c.lineCap = "round"; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(px, y(vminTarget)); c.lineTo(W - px, y(vminTarget)); c.stroke(); c.setLineDash([]);
  }
  vels.forEach((v, k) => {
    const x = px + k * bw + (bw - w) / 2, yy = v == null ? top + h - 4 : y(v), r = Math.min(9, w / 3, top + h - yy);
    c.fillStyle = velColor(v); c.globalAlpha = v == null ? 0.25 : 1;
    c.beginPath(); c.roundRect ? c.roundRect(x, yy, w, top + h - yy, [r, r, 3, 3]) : c.rect(x, yy, w, top + h - yy); c.fill();
    c.globalAlpha = 1; c.font = `400 ${bw < 40 ? 12 : 15}px ${FONT}`; c.fillStyle = "#f5f5f7";
    if (v != null) c.fillText(num(v), x + w / 2, yy - 8);
    c.font = `400 13px ${FONT}`; c.fillStyle = "#8b8d96"; c.fillText(String(k + 1), x + w / 2, H - 9);
  });
}
const liveBars = document.getElementById("liveBars");
function renderLiveBars() {
  if (active) drawBars(liveBars, repVels);
}

// Il tempo scorre SOLO durante una serie (durata della serie); fuori dalla serie restano le rep dell'allenamento
let serieStart = 0;
function renderTraining() {
  clearInterval(trainTick); trainTick = null;
  trainInfo.classList.toggle("hidden", !training);
  if (!training) return;
  trainInfo.textContent = training.series ? `${training.reps} rep` : ""; // le serie sono numerate nell'elenco
  if (!active) return;
  const upd = () => { $("lvT").textContent = mmss(Math.max(0, Math.round((Date.now() - serieStart) / 1000))); };
  upd(); trainTick = setInterval(upd, 1000);
}

let athMode = "scegli"; // il mosaico serve a scegliere l'atleta o ad aprire la sua analisi
function openMosaic(mode) {
  athMode = mode;
  document.getElementById("athTitle").textContent = mode === "analisi" ? "Analisi · scegli l'atleta" : "Scegli l'atleta";
  athOverlay.classList.toggle("top", mode === "test" || !modeScreen.classList.contains("hidden") || !anaEl.classList.contains("hidden")); // sopra TEST, inizio e Analisi
  athMsg.textContent = ""; mvLogin.classList.add("hidden"); athNew.classList.add("hidden");
  athOverlay.classList.remove("hidden"); athOverlay.scrollTop = 0; loadRoster(false);
}
athBtn.addEventListener("click", () => openMosaic("scegli"));
document.getElementById("anaBtn").addEventListener("click", () => athlete ? openAnalysis(athlete) : openMosaic("analisi"));

// ---------- Analisi atleta: valori medi, carico-velocità con massimale stimato, andamento ----------
const MVT = 0.30; // velocità media al massimale (m/s) per la stima dell'1RM
const anaEl = document.getElementById("anaOverlay");
document.getElementById("anaBack").addEventListener("click", () => openMosaic("analisi"));
document.getElementById("anaClose").addEventListener("click", () => anaEl.classList.add("hidden"));
// Retta velocità = a + b·carico sulle serie con carico > 0; 1RM dove la retta scende a MVT
function loadVelFit(ser) {
  const pts = ser.filter(x => x.barKg > 0 && x.meanVel != null).map(x => [x.barKg, x.meanVel]);
  if (new Set(pts.map(p => p[0])).size < 3) return { pts, ok: false };
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  const b = sxy / sxx, a = my - b * mx;
  const r2 = syy ? (sxy * sxy) / (sxx * syy) : 0;
  if (!(b < 0)) return { pts, ok: false, why: "la velocità non cala con il carico" };
  return { pts, ok: true, a, b, r2, rm: (MVT - a) / b };
}
const niceStep = (max, n) => { for (const s of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 5, 10, 20, 25, 50, 100]) if (max / s <= n) return s; return 200; };
const vCol = (v, vm) => !vm || v == null ? "#0a84ff" : v >= vm ? "#30d158" : "#ff4d57";
function svgAxisY(yMax, Y, x0, x1) {
  let g = ""; const st = niceStep(yMax, 6);
  for (let y = 0; y <= yMax + 1e-9; y += st) g += `<line x1="${x0}" x2="${x1}" y1="${Y(y)}" y2="${Y(y)}" class="gl"/><text x="${x0 - 9}" y="${Y(y) + 4}" text-anchor="end">${num(y)}</text>`;
  return g;
}
function svgLoadVel(f, vm) {
  const W = 540, H = 310, L = 44, R = 20, T = 26, B = 42;
  const xs = f.pts.map(p => p[0]), ys = f.pts.map(p => p[1]);
  const xMax = Math.max(...xs, f.ok ? f.rm : 0) * 1.1 || 100, yMax = Math.max(...ys, 0.5) * 1.15;
  const X = x => L + x / xMax * (W - L - R), Y = y => T + (1 - y / yMax) * (H - T - B);
  let g = svgAxisY(yMax, Y, L, W - R); const sx = niceStep(xMax, 7);
  for (let x = 0; x <= xMax; x += sx) g += `<text x="${X(x)}" y="${H - B + 21}" text-anchor="middle">${x}</text>`;
  g += `<text x="${W - R}" y="${H - 3}" text-anchor="end">carico kg</text>`;
  g += `<line x1="${L}" x2="${W - R}" y1="${Y(MVT)}" y2="${Y(MVT)}" class="mvt"/><text x="${L + 6}" y="${Y(MVT) + 17}">${num(MVT)} m/s</text>`;
  if (f.ok) {
    const x0 = Math.max(Math.min(...xs) * 0.5, (yMax * 0.98 - f.a) / f.b, 0), l = `x1="${X(x0)}" y1="${Y(f.a + f.b * x0)}" x2="${X(f.rm)}" y2="${Y(MVT)}"`;
    g += `<line ${l} class="halo"/><line ${l} class="fit"/>`;
  }
  for (const [x, y] of f.pts) g += `<circle cx="${X(x)}" cy="${Y(y)}" r="6.5" class="pt" style="fill:${vm ? vCol(y, vm) : "#f5f5f7"}"/>`;
  if (f.ok) {
    const t = `${Math.round(f.rm)} kg`, w = t.length * 7.4 + 18, x = Math.min(W - R - w, X(f.rm) - w / 2);
    g += `<circle cx="${X(f.rm)}" cy="${Y(MVT)}" r="8" class="rm"/><rect x="${x}" y="${Y(MVT) - 40}" width="${w}" height="24" rx="12" class="pl"/><text x="${x + w / 2}" y="${Y(MVT) - 23.5}" text-anchor="middle" class="plt">${t}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg>`;
}
function svgTrend(ser, vm) {
  const last = ser.slice(-24), W = 540, H = 310, L = 44, R = 10, T = 26, B = 42;
  const yMax = Math.max(0.5, (vm || 0) * 1.25, ...last.map(x => x.meanVel || 0)) * 1.12;
  const Y = y => T + (1 - y / yMax) * (H - T - B), bw = (W - L - R) / Math.max(last.length, 8), w = Math.min(bw * 0.64, 30);
  let g = svgAxisY(yMax, Y, L, W - R), prevDay = "", lastX = -99;
  last.forEach((x, k) => {
    const v = x.meanVel, cx = L + k * bw + bw / 2, y = v == null ? Y(0) - 2 : Y(v);
    g += `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="${Y(0) - y}" rx="${Math.min(6, w / 3)}" style="fill:${vCol(v, vm)};opacity:${v == null ? .25 : 1}"><title>${x.barKg || 0} kg · ${x.reps} rep · ${num(v)} m/s</title></rect>`;
    const day = new Date(x.ts).toLocaleDateString("it-IT", { day: "numeric", month: "numeric" });
    if (day !== prevDay) { if (cx - lastX > 34) { g += `<text x="${cx}" y="${H - B + 21}" text-anchor="middle">${day}</text>`; lastX = cx; } prevDay = day; }
  });
  if (vm) g += `<line x1="${L}" x2="${W - R}" y1="${Y(vm)}" y2="${Y(vm)}" class="mvt"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg>`;
}
// Le velocità sono proporzionali alla tibia usata: quando l'atleta ha quella misurata con le pedane, le serie fatte
// con un altro valore si riportano a questa, così lo storico resta confrontabile. Solo a schermo: i dati salvati non cambiano.
function sameScale(ser, pr) {
  if (pr.mis?.src !== "pedane" || !pr.tibiaCm) return [ser, 0];
  let n = 0;
  return [ser.map(s => {
    const k = s.tibiaCm ? pr.tibiaCm / s.tibiaCm : 1; if (Math.abs(k - 1) < 0.004) return s;
    n++; return scaleSerie(s, k);
  }), n];
}
function scaleSerie(s, k) { // velocità e potenze × k
  const v = (x, d) => x == null ? x : Math.round(x * k * d) / d;
  return { ...s, meanVel: v(s.meanVel, 100), maxVmax: v(s.maxVmax, 100), meanPow: v(s.meanPow, 1), repVels: s.repVels?.map(x => v(x, 100)), repVmax: s.repVmax?.map(x => v(x, 100)), repPows: s.repPows?.map(x => v(x, 1)) };
}
function openAnalysis(g) {
  athOverlay.classList.add("hidden");
  const cog = g.cognome || g.nickname || "", pr = loadProfiles()[g.id] || {}, vm = pr.vminTarget ?? vminTarget;
  const [ser, nScala] = sameScale(loadSeries().filter(x => ofAthlete(x, g)).sort((a, b) => new Date(a.ts) - new Date(b.ts)), pr);
  avatar($("anaImg"), $("anaIni"), g);
  document.getElementById("anaName").textContent = `${cog} ${g.nome || ""}`.trim();
  $("anaSub").textContent = nScala ? `Velocità riportate alla tibia delle pedane (${cm1(pr.tibiaCm)} cm)` : ser.length ? `Dal ${new Date(ser[0].ts).toLocaleDateString("it-IT", { day: "numeric", month: "long" })}` : "";
  const reps = ser.reduce((n, x) => n + x.reps, 0);
  const vels = ser.flatMap(x => x.repVels || []), pows = ser.flatMap(x => x.repPows || []);
  const mins = ser.flatMap(x => x.repMins || []), vmx = ser.flatMap(x => x.repVmax || []).filter(v => v != null);
  const mv = mean(vels, 2);
  const kpi = [[String(ser.length), "serie"], [String(reps), "ripetizioni"], [num(mv), "velocità media m/s", mv],
               [mean(pows, 0) ?? "–", "potenza media W"], [mins.length ? Math.round(mean(mins, 0)) + "°" : "–", "angolo minimo medio"],
               [vmx.length ? num(Math.max(...vmx)) : "–", "velocità max m/s"]];
  document.getElementById("anaKpi").innerHTML = kpi.map(([v, l, c]) =>
    `<div><b${c != null && vm ? ` style="color:${vCol(c, vm)}"` : ""}>${esc(String(v))}</b><span>${l}</span></div>`).join("");
  const fit = loadVelFit(ser);
  document.getElementById("anaRm").innerHTML = fit.ok
    ? `<b>${Math.round(fit.rm)} kg</b><span>massimale stimato · R² ${num(fit.r2)} · ${fit.pts.length} serie</span>`
    : `<span>${fit.why ? "Dati non coerenti: " + fit.why : "Il massimale stimato compare con almeno 3 carichi diversi"}</span>`;
  document.getElementById("anaLv").innerHTML = fit.pts.length ? svgLoadVel(fit, vm) : '<p class="empty">Nessuna serie con carico</p>';
  const ult = ser[ser.length - 1];
  $("anaTr").innerHTML = ult?.meanVel != null ? `<b${vm ? ` style="color:${vCol(ult.meanVel, vm)}"` : ""}>${num(ult.meanVel)} m/s</b><span>ultima serie${vm ? ` · minima ${num(vm)}` : ""}</span>` : "";
  document.getElementById("anaTrend").innerHTML = ser.length ? svgTrend(ser, vm) : '<p class="empty">Nessuna serie</p>';
  document.getElementById("anaList").innerHTML = ser.slice().reverse().map(x => {
    const d = new Date(x.ts);
    return `<tr><td>${d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" })} · ${d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${x.barKg ? cm1(x.barKg) : "–"}</td><td>${x.reps}</td><td class="${velCls(x)}">${num(x.meanVel)}</td><td>${x.meanPow ?? "–"}</td></tr>`;
  }).join("") || '<tr><td colspan="5" class="empty">Nessuna serie</td></tr>';
  anaEl.classList.remove("hidden"); anaEl.scrollTop = 0;
}
document.getElementById("athClose").addEventListener("click", () => athOverlay.classList.add("hidden"));
document.getElementById("athReload").addEventListener("click", () => loadRoster(true));
renderAthlete(); // valori del profilo: applyProfile() in fondo, quando è tutto pronto
renderTraining();

function esc(t) { return String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

// Colore della vel. media della serie rispetto alla minima impostata in quel momento (o a quella attuale)
function velCls(s) {
  const vm = s.vmin ?? vminTarget;
  return !vm || s.meanVel == null ? "" : s.meanVel >= vm ? "vok" : "vko";
}
function renderSeries() {
  const ul = document.getElementById("seriesList");
  // Solo le serie di oggi dell'atleta scelto (lo storico è in Analisi)
  const list = athlete ? loadSeries().filter(s => isToday(s.ts) && ofAthlete(s, athlete)) : [];
  ul.innerHTML = list.length ? "" : `<li class="none">${athlete ? "Nessuna serie oggi" : "Prima scegli l'atleta"}</li>`;
  list.map((s, k) => [s, k + 1]).reverse().forEach(([s, n]) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="n">${n}</span><span class="w"><b>${s.reps} × ${s.barKg ? cm1(s.barKg) + " kg" : "corpo libero"}</b><small>${new Date(s.ts).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}${s.rej ? " · rifiutata da MV" : ""}</small></span>
      <span class="v ${velCls(s)}">${num(s.meanVel)}<em>m/s</em></span>${syncDot(s)}`;
    li.addEventListener("click", () => openSerie(s.cid));
    ul.appendChild(li);
  });
  renderSendBtn();
}
// (primo disegno dell'elenco più sotto, dopo vminTarget: prima dava errore all'avvio)

// ---------- MV Performance: invio serie (coda) e tibia ----------
// Le serie restano sempre sull'iPad; quelle con l'atleta di MV partono quando c'è rete (anche dopo ore).
// MV non crea doppioni (client_id): un reinvio è innocuo.
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function syncDot(s) { // pallino MV: pieno verde = inviata, vuoto = da inviare, rosso = rifiutata
  const [c, t] = s.athleteId == null ? ["no", ""] : s.sent ? ["ok", "Inviata a MV"] : s.rej ? ["ko", s.rej] : ["", "Da inviare a MV"];
  return `<i class="sync ${c}" title="${esc(t)}" aria-label="${esc(t)}"></i>`;
}
function toMv(s) {
  const n = v => (v == null || !isFinite(v) ? null : v);
  return { client_id: s.cid, giocatore_id: s.athleteId, ts: s.ts, lato: s.side, soglia_deg: s.threshold, rip: s.reps,
    tibia_cm: n(s.tibiaCm), peso_kg: s.bodyKg || null, bilanciere_kg: n(s.barKg), vel_media: n(s.meanVel), vel_max: n(s.maxVmax),
    vel_min_obiettivo: s.vmin || null, pot_media: n(s.meanPow),
    rip_dati: (s.repMins || []).map((m, k) => ({ n: k + 1, min_deg: n(m), vel: n(s.repVels?.[k]), vmax: n(s.repVmax?.[k]), pot: n(s.repPows?.[k]) })),
    allenamento_id: s.trainingId != null ? String(s.trainingId) : null, app_versione: BUILD };
}
let syncing = false;
// Invio a MV quando lo decide l'utente: tutte le serie da inviare, oppure una sola (cid)
async function syncSeries(onlyCid) {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) { sendMsg("Prima accedi a MV", { btn: "Accedi", on: () => { openMosaic("scegli"); showLogin(); } }); return; }
  if (syncing) return;
  const all = loadSeries();
  const todo = all.filter(x => x.athleteId != null && !x.sent && (!onlyCid || x.cid === onlyCid)).slice(0, 200);
  if (!todo.length) { sendMsg("Niente da inviare"); return; }
  syncing = true; sendMsg("Invio…");
  try {
    const r = await fetch(MV_API + "/squat-trainer/serie", { method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ serie: todo.map(toMv) }) });
    if (r.status === 401) { localStorage.removeItem(TOKEN_KEY); mvUi(); sendMsg("Accesso scaduto: rientra in MV"); return; }
    if (r.status === 403) { sendMsg("Il tuo utente MV non ha Forza in modifica"); return; }
    if (!r.ok) { sendMsg("MV non raggiungibile, riprova tra poco"); return; }
    const res = await r.json();
    const ok = new Set(res.ok || []), rej = new Map((res.scartate || []).map(x => [x.client_id, x.motivo || "scartata"]));
    const cur = loadSeries(); // riletto: intanto può essere arrivata un'altra serie
    for (const x of cur) { if (ok.has(x.cid)) { x.sent = true; delete x.rej; } else if (rej.has(x.cid)) x.rej = rej.get(x.cid); }
    localStorage.setItem(STORE_KEY, JSON.stringify(cur));
    sendMsg(`${ok.size} serie inviate a MV` + (rej.size ? ` · ${rej.size} rifiutate` : ""), { ko: rej.size > 0 });
    if (serCid) openSerie(serCid);
  } catch { sendMsg("Senza rete: riprova"); } finally { syncing = false; renderSeries(); if (!modeScreen.classList.contains("hidden")) homeUi(); }
}
function sendMsg(t, o) { toast(t, o); }
function renderSendBtn() {
  const sendBtn = document.getElementById("sendBtn");
  const n = loadSeries().filter(x => x.athleteId != null && !x.sent).length;
  sendBtn.querySelector(".bdg").textContent = n || "";
}
document.getElementById("sendBtn").addEventListener("click", () => syncSeries());

// ---------- Dettaglio serie: elimina ripetizione / serie, invio della sola serie ----------
const serEl = document.getElementById("serOverlay");
let serCid = null;
function saveAll(all) { try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch (e) { console.error(e); } }
function openSerie(cid) {
  const s = loadSeries().find(x => x.cid === cid);
  if (!s) { closeSerie(); return; }
  serCid = cid;
  const d = new Date(s.ts), locked = !!s.sent;
  document.getElementById("serTitle").textContent = `${s.athlete || "—"} · ${d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`;
  document.getElementById("serSub").textContent = `${s.reps} rep · ${s.barKg ? cm1(s.barKg) + " kg" : "senza carico"} · ${num(s.meanVel)} m/s · tibia ${s.misura === "nessuna" ? "provvisoria " : ""}${cm1(s.tibiaCm)} cm`
    + (locked ? " · inviata a MV" : s.rej ? " · rifiutata da MV: " + s.rej : "");
  const f = num;
  document.getElementById("serReps").innerHTML = (s.repMins || []).map((m, k) => `<tr>
    <td>${k + 1}</td><td>${f(m, 0)}°</td><td class="${velCls({ vmin: s.vmin, meanVel: s.repVels?.[k] })}">${f(s.repVels?.[k], 2)}</td>
    <td>${f(s.repVmax?.[k], 2)}</td><td>${s.repPows?.[k] ?? "–"}</td>
    <td>${locked ? "" : `<button class="del" data-k="${k}" aria-label="Elimina ripetizione">Togli</button>`}</td></tr>`).join("");
  document.getElementById("serDel").classList.toggle("hidden", locked);
  document.getElementById("serSend").classList.toggle("hidden", locked || s.athleteId == null);
  document.getElementById("serLock").classList.toggle("hidden", !locked);
  serEl.classList.remove("hidden");
}
function closeSerie() { serEl.classList.add("hidden"); serCid = null; armDel(null); }
// Doppio tocco per eliminare (niente finestre del browser)
let armedDel = null, armT = 0;
function armDel(btn) {
  document.querySelectorAll("#serOverlay .armed").forEach(b => { b.classList.remove("armed"); if (b.dataset.lbl) b.textContent = b.dataset.lbl; });
  armedDel = btn; clearTimeout(armT);
  if (!btn) return;
  btn.dataset.lbl = btn.textContent; btn.classList.add("armed");
  btn.textContent = btn.id === "serDel" ? "Tocca ancora per eliminare" : "Elimina?";
  armT = setTimeout(() => armDel(null), 3000);
}
function recompute(s) {
  const vv = (s.repVels || []).filter(v => v != null), pp = (s.repPows || []).filter(v => v != null), vm = (s.repVmax || []).filter(v => v != null);
  s.reps = (s.repMins || []).length;
  s.meanVel = vv.length ? Math.round(vv.reduce((a, b) => a + b, 0) / vv.length * 100) / 100 : null;
  s.meanPow = pp.length ? Math.round(pp.reduce((a, b) => a + b, 0) / pp.length) : null;
  s.maxVmax = vm.length ? Math.max(...vm) : null;
}
function fixTraining(s, dSeries, dReps) {
  if (training && s.trainingId === training.id) { training.series += dSeries; training.reps += dReps; saveTraining(); }
}
document.getElementById("serReps").addEventListener("click", e => {
  const b = e.target.closest(".del"); if (!b) return;
  if (armedDel !== b) { armDel(b); return; }
  const all = loadSeries(), s = all.find(x => x.cid === serCid); if (!s || s.sent) return;
  const k = Number(b.dataset.k);
  for (const key of ["repMins", "repVels", "repVmax", "repPows"]) if (Array.isArray(s[key])) s[key].splice(k, 1);
  recompute(s);
  if (s.reps === 0) { all.splice(all.indexOf(s), 1); fixTraining(s, -1, -1); saveAll(all); closeSerie(); renderSeries(); return; }
  fixTraining(s, 0, -1);
  saveAll(all); renderSeries(); openSerie(serCid);
});
document.getElementById("serDel").addEventListener("click", e => {
  if (armedDel !== e.currentTarget) { armDel(e.currentTarget); return; }
  const all = loadSeries(), i = all.findIndex(x => x.cid === serCid); if (i < 0 || all[i].sent) return;
  fixTraining(all[i], -1, -all[i].reps);
  all.splice(i, 1); saveAll(all); closeSerie(); renderSeries();
});
document.getElementById("serSend").addEventListener("click", () => syncSeries(serCid));
document.getElementById("serClose").addEventListener("click", closeSerie);
renderSendBtn();

// Tibia: vale quella di MV (uguale su tutti gli iPad); una modifica fatta qui senza rete parte al primo collegamento
const TIBIA_MV_KEY = "sat_tibia_mv";
function setProf(id, patch) {
  const all = loadProfiles(); all[id] = { ...(all[id] || {}), ...patch };
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(all)); } catch {}
}
async function tibiaToMv(id, v) {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    const r = await fetch(MV_API + "/squat-trainer/tibia", { method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ giocatore_id: id, tibia_cm: v }) });
    if (r.ok) setProf(id, { tibiaPending: false });
  } catch {}
}
async function tibiaFromMv(id) {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  const pr = loadProfiles()[id] || {};
  if (pr.tibiaPending && pr.tibiaCm) return tibiaToMv(id, pr.tibiaCm); // vince la modifica fatta qui
  let map;
  try {
    const r = await fetch(MV_API + "/squat-trainer/tibia", { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) return;
    map = await r.json(); localStorage.setItem(TIBIA_MV_KEY, JSON.stringify(map));
  } catch { return; }
  const v = Number(map[id]);
  if (v >= 20 && v <= 70) {
    const same = pr.tibiaCm != null && Math.abs(pr.tibiaCm - v) < (pr.mis?.src === "pedane" ? 1.5 : 0.06); // vicino a quella delle pedane: misurata su un altro iPad, non si rimisura
    setProf(id, { tibiaCm: v, tibiaPending: false, ...(same ? {} : { mis: null }) });
    if (athlete?.id === id) { tibiaCm = v; tibiaIn.value = v; localStorage.setItem(TIBIA_KEY, String(v)); renderAthlete(); if (!same && !testOn) misReset(); }
  } else if (pr.tibiaCm) tibiaToMv(id, pr.tibiaCm); // MV non ce l'ha: le mando quella dell'iPad
}

// ---------- Recupero ----------
const recValEl = document.getElementById("recVal");
const cdEl = document.getElementById("countdown");
function setRec(v, save = true) {
  recSec = Math.max(REC_MIN, Math.min(REC_MAX, v));
  recValEl.textContent = mmss(recSec);
  localStorage.setItem(REC_KEY, String(recSec));
  if (save) saveProfile({ rec: recSec });
}
// ---------- Velocità minima (0 = spenta): colora verde/rosso le velocità, sotto la voce dice "Più veloce" ----------
const VMIN_KEY = "sat_vmin";
const vminValEl = document.getElementById("vminVal");
let vminTarget = Number(localStorage.getItem(VMIN_KEY)) || 0;
function setVmin(v, save = true) {
  vminTarget = Math.round(Math.max(0, Math.min(2, v)) * 100) / 100;
  vminValEl.textContent = vminTarget ? num(vminTarget) : "off";
  localStorage.setItem(VMIN_KEY, String(vminTarget));
  if (save) saveProfile({ vminTarget });
}
document.getElementById("vminMinus").addEventListener("click", () => setVmin(vminTarget - 0.05));
document.getElementById("vminPlus").addEventListener("click",  () => setVmin(vminTarget + 0.05));
setVmin(vminTarget, false);
setThreshold(Number(localStorage.getItem(THR_KEY)) || threshold, false);
setRec(Number(localStorage.getItem(REC_KEY)) || recSec, false);
renderSeries();

document.getElementById("recMinus").addEventListener("click", () => setRec(recSec - REC_STEP));
document.getElementById("recPlus").addEventListener("click",  () => setRec(recSec + REC_STEP));

const RING = 119.4; // lunghezza dell'anello (raggio 19)
function recUi(left, tot) { // anello + tempo, nel resoconto oppure in basso sulla camera
  const open = !sumEl.classList.contains("hidden"), off = String(RING * (1 - left / tot)), col = left <= 10 ? "#ff4d57" : "";
  for (const el of [cdEl, sumRec]) { el.querySelector(".p").style.strokeDashoffset = off; el.style.setProperty("--rc", col); }
  $("cdTxt").textContent = $("sumRecTxt").textContent = mmss(left);
  cdEl.classList.toggle("hidden", open); sumRec.classList.toggle("hidden", !open);
}
function startRecovery() {
  stopRecovery();
  const tot = recSec, end = performance.now() + tot * 1000;
  const tick = () => {
    const left = Math.ceil((end - performance.now()) / 1000);
    if (left <= 0) {
      stopRecovery();
      beep(600, 0.3); beep(600, 0.3, 0.45); // fine recupero: doppio beep grave
      if (sumEl.classList.contains("hidden")) { // "Via" verde per 4 secondi
        cdEl.classList.add("end"); cdEl.querySelector("small").textContent = "Recupero finito"; $("cdTxt").textContent = "Via"; cdEl.classList.remove("hidden");
        recEndT = setTimeout(stopRecovery, 4000);
      }
      return;
    }
    recUi(left, tot);
  };
  tick();
  recTimer = setInterval(tick, 250);
}
let recEndT = 0;
function stopRecovery() {
  if (recTimer) clearInterval(recTimer);
  recTimer = null; clearTimeout(recEndT);
  cdEl.classList.add("hidden"); cdEl.classList.remove("end"); cdEl.querySelector("small").textContent = "Recupero";
  sumRec.classList.add("hidden");
}
// Allenamento rimasto aperto da un altro giorno: chiuso all'avvio (resta nello storico sat_trainings)
if (training && new Date(training.start).toDateString() !== new Date().toDateString()) stopTraining(false);

// ---------- Controllo posizione iPad (una volta, atleta in piedi di lato per 2 s) ----------
const SETUP_KEY = "sat_setup";
const setupMsg = document.getElementById("setupMsg");
let setupT0 = 0, setupData = [];
function showSetup(r) {
  setupMsg.textContent = r ? r.txt + (r.ts ? ` · ${new Date(r.ts).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" })}` : "") : "";
  setupMsg.className = r ? (r.ok ? "ok" : "ko") : "";
}
try { showSetup(JSON.parse(localStorage.getItem(SETUP_KEY))); } catch {}
document.getElementById("setupBtn").addEventListener("click", () => {
  setBox.classList.add("hidden");
  if (!video.srcObject || !landmarker) { toast("La camera non è ancora pronta"); return; }
  setupData = []; setupT0 = performance.now(); camView.setFull(true); // fotogramma intero durante il controllo
  toast("Atleta in piedi, di lato, fermo per 2 secondi", { ms: 2200 });
});
function setupCollect(lm, s) {
  if (lm) {
    const [h, k, a] = s === "SX" ? LEFT : RIGHT;
    const heel = s === "SX" ? 29 : 30, toe = s === "SX" ? 31 : 32;
    const pts = [h, k, a, heel, toe].map(i => lm[i]);
    setupData.push({
      vis: Math.min(...pts.map(p => p.visibility ?? 0)),
      top: lm[h].y, bottom: Math.max(lm[heel].y, lm[toe].y, lm[a].y),
      xmin: Math.min(...pts.map(p => p.x)), xmax: Math.max(...pts.map(p => p.x)),
      hipDx: Math.abs(lm[23].x - lm[24].x) * canvas.width / canvas.height,
    });
  } else setupData.push(null);
  if (performance.now() - setupT0 < 2000) return;
  setupT0 = 0;
  const ok = setupData.filter(d => d && d.vis >= MIN_VIS);
  let r;
  if (ok.length < setupData.length / 2) r = { ok: false, txt: "Non vedo bene la gamba: atleta intero e di lato davanti all'iPad" };
  else {
    const m = key => median(ok.map(d => d[key]));
    const leg = m("bottom") - m("top"); // anca→piede in frazione dell'altezza
    if (m("bottom") > 0.96 || m("xmin") < 0.03 || m("xmax") > 0.97 || m("top") < 0.04)
      r = { ok: false, txt: "La gamba esce dall'inquadratura: allontana l'iPad" };
    else if (m("hipDx") > 0.35 * leg) r = { ok: false, txt: "L'atleta non è di lato: ruotalo di 90° verso l'iPad" };
    else if (leg > 0.6) r = { ok: false, txt: "Troppo vicino: allontana l'iPad" };
    else if (leg < 0.25) r = { ok: false, txt: "Troppo lontano: avvicina l'iPad, la misura perde precisione" };
    else r = { ok: true, txt: "Posizione corretta" };
  }
  r.ts = new Date().toISOString();
  localStorage.setItem(SETUP_KEY, JSON.stringify(r));
  showSetup(r); camView.setFull(roiEditing);
  toast(r.txt, { ko: !r.ok, ms: r.ok ? 3000 : 6000 });
}

// ---------- Area di analisi (ROI) ----------
// Rettangolo spostabile/ridimensionabile: il modello vede solo il ritaglio, il resto è oscurato.
// Coordinate normalizzate sul frame intero, salvate in localStorage.
const ROI_KEY = "sat_roi";
const ROI_MIN = 0.15;
let roi = { on: false, x: 0.3, y: 0.05, w: 0.4, h: 0.9 };
try { Object.assign(roi, JSON.parse(localStorage.getItem(ROI_KEY)) || {}); } catch {}
const roiBtn = document.getElementById("roiBtn");
const roiCanvas = document.createElement("canvas");
const roiCtx = roiCanvas.getContext("2d");
function roiSave() { localStorage.setItem(ROI_KEY, JSON.stringify(roi)); }
function roiUi() { swUi(roiBtn, roi.on); $("roiEdit").classList.toggle("hidden", !roi.on); }
roiUi();
// Il riquadro si sposta solo in modifica (fotogramma intero a vista, "Fatto" per chiudere): niente spostamenti per sbaglio
let roiEditing = false;
function setRoiEdit(on) { roiEditing = on && roi.on; $("roiBar").classList.toggle("hidden", !roiEditing); camView.setFull(roiEditing); if (roiEditing) { setBox.classList.add("hidden"); toastOff(); } }
roiBtn.addEventListener("click", () => { roi.on = !roi.on; roiSave(); roiUi(); segBuf = []; setRoiEdit(roi.on); });
$("roiEdit").addEventListener("click", () => setRoiEdit(true));
$("roiDone").addEventListener("click", () => setRoiEdit(false));

// Ritaglio del frame da passare a MediaPipe
function roiInput() {
  const vw = video.videoWidth, vh = video.videoHeight;
  const w = Math.max(1, Math.round(roi.w * vw)), h = Math.max(1, Math.round(roi.h * vh));
  if (roiCanvas.width !== w || roiCanvas.height !== h) { roiCanvas.width = w; roiCanvas.height = h; }
  roiCtx.drawImage(video, Math.round(roi.x * vw), Math.round(roi.y * vh), w, h, 0, 0, w, h);
  return roiCanvas;
}
// Landmark del ritaglio → coordinate normalizzate del frame intero
function roiRemap(lm) {
  return lm.map(p => ({ ...p, x: roi.x + p.x * roi.w, y: roi.y + p.y * roi.h }));
}
// Oscura il fuori-area; in modifica anche bordo e maniglia di ridimensionamento (angolo in basso a destra)
function drawRoi() {
  const g = camView.ctx, [x, y] = camView.pt(roi), [x1, y1] = camView.pt({ x: roi.x + roi.w, y: roi.y + roi.h }), w = x1 - x, h = y1 - y;
  g.save();
  g.fillStyle = "rgba(8,9,11,.6)";
  g.beginPath(); g.rect(0, 0, camView.w, camView.h); g.rect(x, y, w, h); g.fill("evenodd");
  if (roiEditing) {
    g.strokeStyle = "#fff"; g.lineWidth = 3; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 10) : g.rect(x, y, w, h); g.stroke();
    g.fillStyle = "#fff"; g.beginPath(); g.arc(x1, y1, 16, 0, 2 * Math.PI); g.fill();
  }
  g.restore();
}
// Tocco sul canvas → coordinate normalizzate del frame
function roiPoint(e) {
  const r = canvas.getBoundingClientRect(); // il canvas ha già misura e posizione dell'immagine
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
}
let roiDrag = null;
canvas.addEventListener("pointerdown", e => {
  if (!roiEditing || !canvas.width) return;
  const [px0, py0] = roiPoint(e);
  const nearCorner = Math.abs(px0 - (roi.x + roi.w)) < 0.06 && Math.abs(py0 - (roi.y + roi.h)) < 0.08;
  const inside = px0 >= roi.x && px0 <= roi.x + roi.w && py0 >= roi.y && py0 <= roi.y + roi.h;
  if (!nearCorner && !inside) return;
  roiDrag = { mode: nearCorner ? "size" : "move", px0, py0, r0: { ...roi } };
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();
});
canvas.addEventListener("pointermove", e => {
  if (!roiDrag) return;
  const [px1, py1] = roiPoint(e);
  const dx = px1 - roiDrag.px0, dy = py1 - roiDrag.py0, r0 = roiDrag.r0;
  if (roiDrag.mode === "move") {
    roi.x = Math.min(Math.max(r0.x + dx, 0), 1 - r0.w);
    roi.y = Math.min(Math.max(r0.y + dy, 0), 1 - r0.h);
  } else {
    roi.w = Math.min(Math.max(r0.w + dx, ROI_MIN), 1 - r0.x);
    roi.h = Math.min(Math.max(r0.h + dy, ROI_MIN), 1 - r0.y);
  }
});
const roiEnd = () => { if (roiDrag) { roiDrag = null; segBuf = []; roiSave(); } };
canvas.addEventListener("pointerup", roiEnd);
canvas.addEventListener("pointercancel", roiEnd);

// ---------- Tibia e femore dalle pedane VALD (ForceDecks Lite) ----------
// Le pedane hanno misure note: pedane.js le riconosce nell'immagine e ne ricava la posizione della camera, quindi i cm sul piano della gamba.
// Parte da sola per chi non ha ancora la misura e si ferma quando l'ha presa. I campioni si raccolgono solo durante la serie (o la prova):
// così la gamba è sicuramente quella dell'atleta scelto. Si usa il ginocchio piegato: in piedi i punti del modello sono ambigui.
// Fuori dalle pedane non misura niente: resta la tibia salvata sull'atleta (a mano o da MV).
const MIS_K = [75, 145], MIS_N = 45, MIS_MAX = 400, MIS_IQR = 0.06;  // angoli usati (°), frame necessari e tenuti, dispersione massima
const MIS_TIB = [30, 52], MIS_RAP = [0.75, 1.3];                      // limiti di buon senso: tibia (cm), femore/tibia
const MIS_EVERY = 350, MIS_AGREE = 4;                                 // ms tra due ricerche; accordo tra le soluzioni (px su 1280)
const mis = { mod: null, load: null, wk: null, req: 0, busy: false,   // modulo e Worker
  q: null, W: 0, H: 0, out: null, sol: [], chk: false, ko: 0, next: 0, foot: [0, 0], still: 0, at: [0, 0], // camera trovata e ricerca
  id: null, on: false, manca: false, now: false, buf: [], res: null, show: 0, undo: null };                 // atleta in misura
const misCv = document.createElement("canvas"), misCx = misCv.getContext("2d", { willReadFrequently: true });
const misMano = () => ({ mis: { src: "mano", no: true } }); // valore scritto a mano: vince, le pedane non lo cambiano (si rimisura dalle Impostazioni)
const misDa = pr => pr.mis?.src === "pedane" ? `Prese con le pedane, ${new Date(pr.mis.ts).toLocaleDateString("it-IT", { day: "numeric", month: "short" })}` : pr.tibiaCm ? "Scritte a mano" : "Si prendono da sole sulle pedane";

function misReset(a = testOn ? testAthlete : athlete) { // atleta nuovo: campioni azzerati, le pedane già trovate si ricontrollano soltanto
  const pr = a?.id != null ? loadProfiles()[a.id] || {} : {};
  Object.assign(mis, { id: a?.id ?? null, on: a?.id != null && pr.mis?.src !== "pedane" && !pr.mis?.no && !(testOn && !conMis(testCfg.tipo)), manca: a?.id != null && !pr.tibiaCm, now: false, buf: [], res: null, chk: !!mis.q, ko: 0, next: 0 });
  misChip();
}
function misLoad() { // la prima volta che serve; se non parte, l'app funziona lo stesso senza misura automatica
  const url = new URL(`./pedane.js?v=${BUILD}`, import.meta.url).href;
  return import(url).then(m => {
    mis.mod = m;
    try {
      mis.wk = new Worker(url, { type: "module" });
      mis.wk.onmessage = e => misGot(e.data.id, e.data.r);
      mis.wk.onerror = () => { mis.wk = null; mis.busy = false; }; // Worker non disponibile: stesso calcolo nella pagina
    } catch { mis.wk = null; }
  }).catch(e => { console.warn("Misura con le pedane non disponibile", e); });
}
// Chiamata a ogni fotogramma buono: lm = punti del modello, K = angolo del ginocchio
function misFrame(lm, K) {
  if (!mis.on || K == null) return;
  const s = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight)), W = Math.round(video.videoWidth * s), H = Math.round(video.videoHeight * s);
  if (W !== mis.W || H !== mis.H) Object.assign(mis, { W, H, q: null, out: null, sol: [], chk: false, ko: 0, next: 0, buf: [], res: null }); // iPad ruotato
  const inProva = testOn && (tl?.state === "vai" || tl?.state === "cmj");
  if (!mis.mod) mis.load ||= misLoad(); // intanto i campioni si raccolgono
  else if (!mis.busy && !inProva && performance.now() > mis.next && (K >= MIS_K[1] || (!active && !testOn) || (testOn && !mis.q))) misSearch(lm);
  if (K < MIS_K[0] || K > MIS_K[1]) return;
  if (!(active || mis.now || inProva || (testOn && (!conAng(testCfg.tipo) || Math.abs(K - testCfg.ang) <= 10)))) return;
  mis.buf.push(lm); if (mis.buf.length > MIS_MAX) mis.buf.shift();
  if (mis.buf.length % 15 === 0) misCalc();
}
function misSearch(lm) { // un fotogramma al Worker: "find" cerca le pedane, "check" controlla che l'iPad non si sia mosso
  const now = performance.now(), hint = mis.mod.feet(lm, mis.W, mis.H); if (!hint) return; // atleta non di lato o piede coperto
  const far = (a, b, k) => Math.hypot(a[0] - b[0], a[1] - b[1]) > k * Math.max(mis.W, mis.H);
  if (far(hint.near, mis.foot, 0.02)) { mis.foot = hint.near; mis.still = now; return; } // sta camminando: si aspetta che si fermi
  if (now - mis.still < 400) return;
  if (far(hint.near, mis.at, 0.05)) { mis.at = hint.near; mis.ko = 0; }                  // fermo in un punto nuovo: ricerche ravvicinate
  else if (mis.ko >= 10 && now < mis.next) return;
  if (misCv.width !== mis.W || misCv.height !== mis.H) { misCv.width = mis.W; misCv.height = mis.H; }
  misCx.drawImage(video, 0, 0, mis.W, mis.H);
  const buf = misCx.getImageData(0, 0, mis.W, mis.H).data.buffer, kind = mis.q ? "check" : "find", id = ++mis.req, q = mis.q;
  mis.busy = true; mis.kind = kind;
  if (mis.wk) mis.wk.postMessage({ id, kind, buf, W: mis.W, H: mis.H, hint, q }, [buf]);
  else setTimeout(() => misGot(id, mis.mod.run(kind, new Uint8ClampedArray(buf), mis.W, mis.H, hint, q)));
}
function misGot(id, r) {
  if (id !== mis.req) return;
  mis.busy = false; const now = performance.now(), { corners, NEAR, FAR } = mis.mod, C = q => corners(q, mis.W, mis.H);
  mis.ko = r ? 0 : mis.ko + 1;
  if (mis.kind === "check") {
    mis.next = now + (r ? 5000 : MIS_EVERY);
    if (r) { mis.q = r.q; mis.chk = false; }
    else if (mis.ko >= 4) Object.assign(mis, { q: null, sol: [], chk: false, ko: 0, buf: [], res: null }); // iPad o pedane spostati: si ricomincia
  } else {
    mis.next = now + (mis.ko < 10 ? MIS_EVERY : mis.ko < 14 ? 8000 : 30000); // pedane non in vista: prova sempre più di rado
    if (r) {
      mis.sol.push(r.q); if (mis.sol.length > 7) mis.sol.shift();
      const U = mis.sol.map(C), lim = MIS_AGREE * Math.max(mis.W, mis.H) / 1280, vicine = a => U.filter(b => Math.max(...a.map((v, i) => Math.abs(v - b[i]))) < lim).length;
      const v = U.map(vicine), top = Math.max(...v);
      if (top >= 3) { mis.q = mis.sol[v.lastIndexOf(top)]; mis.chk = false; mis.next = now + 5000; } // tre fotogrammi d'accordo: buona
    }
  }
  mis.out = mis.q && !mis.chk ? [NEAR, FAR].map(R => corners(mis.q, mis.W, mis.H, R)) : null;
  if (mis.q) misCalc();
  misChip();
}
function misCalc() { // mediana su tutti i fotogrammi raccolti; se ballano o sono fuori dai limiti non vale
  if (!mis.on || !mis.q || mis.chk) return;
  const m = mis.buf.map(l => mis.mod.measure(mis.q, mis.W, mis.H, l)).filter(x => x.on); if (m.length < MIS_N) return;
  const st = k => { const s = m.map(x => x[k]).sort((a, b) => a - b), at = p => s[Math.round(p * (s.length - 1))]; return [at(0.5), (at(0.75) - at(0.25)) / at(0.5)]; };
  const [T, dT] = st("tib"), [F, dF] = st("fem"), r1 = v => Math.round(v * 10) / 10;
  const ok = dT < MIS_IQR && dF < MIS_IQR && T > MIS_TIB[0] && T < MIS_TIB[1] && F / T > MIS_RAP[0] && F / T < MIS_RAP[1];
  const prima = !!mis.res; mis.res = ok ? { T: r1(T), F: r1(F) } : null;
  if (mis.res && (mis.now || (testOn && (tl?.state === "pos" || tl?.state === "esito")))) misApply(); // durante la serie e il salto si applica alla fine
  else if (prima !== !!mis.res) misChip();
}
function misApply() {
  const r = mis.res, id = mis.id; if (!r || !mis.on || id == null) return;
  const pr = loadProfiles()[id] || {}, k = r.T / (pr.tibiaCm || 40);
  mis.undo = { id, ts: Date.now(), k, prev: { tibiaCm: pr.tibiaCm ?? null, femoreCm: pr.femoreCm ?? null, vmax: pr.vmax ?? null } };
  setProf(id, { tibiaCm: r.T, femoreCm: r.F, mis: { src: "pedane", ts: new Date().toISOString() }, tibiaPending: true,
                vmax: pr.vmax == null ? null : Math.round(pr.vmax * k * 100) / 100 }); // anche il record passa alla scala nuova
  Object.assign(mis, { on: false, now: false, manca: false, show: performance.now() });
  misTibia(id); tibiaToMv(id, r.T);
  toast(`Tibia ${cm1(r.T)} e femore ${cm1(r.F)} cm, presi con le pedane`, { btn: "Annulla", on: misUndo, ms: 8000 });
  misChip(); setTimeout(misChip, 6100);
}
function misTibia(id) { // il valore nuovo arriva a pannello, preparazione del test e calcoli
  const v = (loadProfiles()[id] || {}).tibiaCm;
  if (athlete?.id === id) { tibiaCm = v || 40; tibiaIn.value = v || ""; if (v) localStorage.setItem(TIBIA_KEY, String(v)); renderAthlete(); }
  tsRender(); misUi();
}
function misEndSerie() { // fine serie: se la misura è pronta, le velocità appena fatte passano alla tibia vera e poi si salva
  misCalc(); if (!mis.res || !mis.on) return;
  const k = mis.res.T / tibiaCm, f = (v, d) => v == null ? v : Math.round(v * k * d) / d;
  repVels = repVels.map(v => f(v, 100)); repVmax = repVmax.map(v => f(v, 100)); repPows = repPows.map(v => f(v, 1));
  misApply();
}
function misUndo() { // Annulla: torna tutto com'era, anche le serie salvate nel frattempo con quella misura
  const u = mis.undo; if (!u) return; mis.undo = null;
  setProf(u.id, { ...u.prev, ...misMano(), tibiaPending: !!u.prev.tibiaCm });
  const all = loadSeries(), old = u.prev.tibiaCm || 40;
  all.forEach((s, i) => { if (s.athleteId === u.id && !s.sent && s.misura === "pedane" && Date.parse(s.ts) >= u.ts) all[i] = { ...scaleSerie(s, 1 / u.k), tibiaCm: old, misura: "mano" }; });
  saveAll(all); if (u.prev.tibiaCm) tibiaToMv(u.id, u.prev.tibiaCm);
  hideSummary(); misTibia(u.id); renderSeries(); misReset(); mis.show = 0;
}
function misChip() { // etichetta in alto sulla camera
  const el = $(testOn ? "tlPed" : "pedChip"), fresca = mis.show && performance.now() - mis.show < 6000;
  const [c, t] = mis.id == null ? ["", ""] : mis.res && (mis.on || fresca) ? ["ok", `Tibia ${cm1(mis.res.T)} · femore ${cm1(mis.res.F)}`]
    : mis.on && mis.out ? ["ok", mis.now || (testOn && !conAng(testCfg.tipo)) ? "Pedane viste, piega le ginocchia" : "Pedane viste"] : mis.manca ? ["wait", "Manca la tibia"] : ["", ""];
  el.className = "chip " + (t ? c : "hidden"); el.textContent = t;
}
function misDraw(v) { // contorno delle pedane: azzurro mentre misura, verde per un attimo quando ha finito
  if (!mis.out) return;
  const t = performance.now() - mis.show; if (!mis.on && (!mis.show || t > 2500)) return;
  const g = v.ctx, s = v.cam.width / mis.W; g.save(); g.lineJoin = "round"; g.lineWidth = 2; g.strokeStyle = mis.on ? C_SHANK : C_OK; g.globalAlpha = mis.on ? 0.85 : Math.min(1, (2500 - t) / 500);
  for (const c of mis.out) { if (!c) continue; g.beginPath(); for (let i = 0; i < 8; i += 2) { const p = v.px(c[i] * s, c[i + 1] * s); i ? g.lineTo(...p) : g.moveTo(...p); } g.closePath(); g.stroke(); }
  g.restore();
}
// Riga nelle Impostazioni: da dove vengono le misure dell'atleta + Misura / Rimisura
function misUi() {
  const pr = loadProfile();
  $("misTxt").textContent = athlete ? misDa(pr) : "Prima scegli l'atleta";
  $("misBtn").textContent = pr.mis?.src === "pedane" ? "Rimisura" : "Misura"; $("misBtn").disabled = !athlete;
}
$("misBtn").addEventListener("click", () => {
  setBox.classList.add("hidden"); if (!athlete) return;
  if (!camLive() || !landmarker) { toast("La camera non è ancora pronta"); return; }
  setProf(athlete.id, { mis: null }); renderAthlete(); misReset(); mis.now = true; misChip();
  toast("Atleta di lato sulle pedane: piega le ginocchia e resta giù un attimo", { ms: 6000 });
  const id = athlete.id; setTimeout(() => { if (mis.now && mis.id === id) toast(mis.out ? "Non riesco a misurare: ginocchia piegate, piedi sulle pedane" : "Pedane non riconosciute: devono vedersi intere", { ko: true, ms: 6000 }); }, 20000);
});

// ---------- Loop ----------
// Frame anomalo: femore o tibia (px) fuori ±15% dalla mediana recente.
// Dopo 10 scarti di fila la mediana si azzera (l'atleta si è spostato davvero).
function segOutlier(lm, [h, k, a]) {
  const W = canvas.width, Hh = canvas.height;
  const fem = Math.hypot((lm[h].x - lm[k].x) * W, (lm[h].y - lm[k].y) * Hh);
  const tib = Math.hypot((lm[k].x - lm[a].x) * W, (lm[k].y - lm[a].y) * Hh);
  if (segBuf.length >= 5) {
    const mf = median(segBuf.map(x => x[0])), mt = median(segBuf.map(x => x[1]));
    if (Math.abs(fem - mf) > SEG_TOL * mf || Math.abs(tib - mt) > SEG_TOL * mt) {
      if (++segBad < 10) return true;
      segBuf = [];
    }
  }
  segBad = 0;
  segBuf.push([fem, tib]);
  if (segBuf.length > SEG_N) segBuf.shift();
  return false;
}

let paused = false; // camera coperta (inizio, preparazione del test, Analisi, Prove): il modello non lavora
const covered = () => [modeScreen, testScreen, anaEl].some(el => !el.classList.contains("hidden"));
function processFrame(now, meta) {
  // Con requestVideoFrameCallback ogni chiamata è già un frame nuovo; senza, si confronta currentTime.
  // Su Safari mediaTime della camera può restare fermo: si usa solo se avanza, sennò currentTime o l'orologio.
  const isNew = meta ? true : video.currentTime !== lastVideoTime;
  if (video.readyState >= 2 && isNew) {
    lastVideoTime = video.currentTime;
    const mt = meta?.mediaTime, clk = performance.now() / 1000;
    const dMt = Number.isFinite(mt) && Number.isFinite(lastMT) ? mt - lastMT : NaN;
    frameT += dMt > 0 && dMt < 0.5 ? dMt : (lastClk ? Math.max(clk - lastClk, 1e-3) : 0);
    lastMT = mt; lastClk = clk;
    // Prove aperte o camera coperta: la camera in diretta si ferma PRIMA del modello (il modello segue un video alla volta)
    if (taOpen || tgOpen || (!testOn && covered())) { paused = true; schedule(); return; }
    if (paused) { paused = false; angleFilter.reset(); hipFilter.reset(); filterSide = null; segBuf = []; fpsCount = 0; fpsT0 = performance.now(); }
    if (!landmarker) { ctx.drawImage(video, 0, 0, canvas.width, canvas.height); schedule(); return; } // il modello sta ancora caricando: intanto si vede la camera
    const useRoi = roi.on && !testOn; // nel TEST niente area di analisi: frame intero
    taTs = Math.max(taTs + 1, performance.now()); // tempi sempre crescenti anche dopo l'analisi delle prove
    const res = landmarker.detectForVideo(useRoi ? roiInput() : video, taTs);
    if (testOn) { testFrame(res.landmarks?.[0] || null, frameT); schedule(); return; } // TEST: logica separata, l'allenamento non gira

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    camView.clear();
    if (useRoi) drawRoi();

    const lm = res.landmarks?.[0] && (useRoi ? roiRemap(res.landmarks[0]) : res.landmarks[0]);
    let shown = null; // angolo mostrato
    if (lm) {
      const s = pickSide(lm);
      const idx = s === "SX" ? LEFT : RIGHT;
      sideEl.textContent = s;
      if (setupT0) setupCollect(lm, s);
      if (s !== filterSide) segBuf = [];
      let raw = kneeAngle(lm, idx);
      const bad = raw != null && s === filterSide && segOutlier(lm, idx);
      if (raw != null && s !== filterSide) segOutlier(lm, idx);
      if (s !== filterSide || raw == null) { angleFilter.reset(); hipFilter.reset(); filterSide = s; }
      if (raw != null) camView.follow(lm[idx[2]].x); // la vista segue la caviglia: nello squat resta ferma
      misDraw(camView);
      if (bad) { // frame scartato: resta l'ultimo valore buono
        if (lastLeg) { drawLeg(...lastLeg); shown = lastLeg[3]; }
      } else {
        const t = frameT;
        const angle = raw == null ? null : angleFilter.filter(raw, t);
        const hipYn = raw == null ? null : hipFilter.filter(lm[idx[0]].y, t);
        if (angle != null) { lastLeg = [lm, idx, camFoot(lm, idx, s, t), angle]; drawLeg(...lastLeg); } else lastLeg = null; // non disegna se l'arto è poco visibile
        if (angle != null && (!active || angle > REARM_ANGLE)) pieGuarda(camPie, lm, s); // in serie solo quando è in piedi
        angEl.textContent = fmt(angle); shown = angle;
        checkThreshold(angle, lm, idx, hipYn);
        misFrame(lm, angle);
      }
    } else {
      if (setupT0) setupCollect(null);
      angleFilter.reset(); hipFilter.reset();
      angEl.textContent = "--"; misDraw(camView);
      if (useRoi) camView.follow(roi.x + roi.w / 2);
    }
    angEl.classList.toggle("hit", shown != null && shown <= threshold);
    if (!roiEditing) drawGauge(shown);

    fpsCount++;
    const now = performance.now();
    if (now - fpsT0 >= 1000) {
      fpsEl.textContent = `${Math.round(fpsCount * 1000 / (now - fpsT0))} fps`;
      fpsCount = 0; fpsT0 = now;
    }
  }
  schedule();
}

function schedule() {
  if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
    video.requestVideoFrameCallback(processFrame);
  } else {
    requestAnimationFrame(processFrame);
  }
}

// ---------- Schermo sempre acceso (Wake Lock) ----------
let wakeLock = null;
async function keepAwake() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (e) { console.warn("Wake Lock non disponibile", e); }
}
// iOS/Chrome rilasciano il lock quando l'app va in background: lo riprendo al ritorno
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !wakeLock && (video.srcObject || bg.on)) keepAwake();
});

// ---------- TEST · preparazione ----------
// Atleta del TEST separato da quello dell'allenamento (sceglierlo qui non chiude l'allenamento aperto).
// Tibia condivisa col profilo (e con MV come in allenamento); femore e arto trocantere-malleolo solo sull'iPad.
const TEST_ATH_KEY = "sat_test_athlete", TEST_CFG_KEY = "sat_test_cfg";
// Salti del TEST: ang = angolo di partenza predefinito (null = nessun controllo, si registra col pulsante); uno = salto su una gamba,
// quella verso l'iPad (testCfg.lato): per l'altra l'atleta si gira
const SALTI = {
  SJ120: { ang: 120 }, SJ90: { ang: 90 },
  CMJ: { ang: null, nome: "CMJ", lungo: "Countermovement jump" },
  CMJBL: { ang: null, nome: "CMJ braccia libere", breve: "CMJ braccia", lungo: "Countermovement jump · braccia libere" },
  CMJ1: { ang: null, nome: "CMJ una gamba", breve: "1 gamba", lungo: "Countermovement jump", uno: true },
  DJ: { ang: null, nome: "Drop jump", lungo: "Drop jump", box: 30 }, // box = altezza predefinita in cm
  DJ1: { ang: null, nome: "Drop jump una gamba", breve: "Drop 1 gamba", lungo: "Drop jump", uno: true, box: 15 },
  RJ: { ang: null, nome: "Rimbalzi 10/5", lungo: "Rimbalzi 10/5", rim: true, sec: 12 }, // sec = durata della registrazione
};
const conAng = tipo => !SALTI[tipo] || SALTI[tipo].ang != null; // SJ: partenza ad angolo controllato
const unaGamba = tipo => !!SALTI[tipo]?.uno, colBox = tipo => !!SALTI[tipo]?.box, aRimbalzi = tipo => !!SALTI[tipo]?.rim;
const conCon = tipo => colBox(tipo) || aRimbalzi(tipo); // salti con un contatto prima della spinta
const conMis = tipo => !unaGamba(tipo) && !colBox(tipo); // tibia e femore si misurano solo con i due piedi fermi sulle pedane
const boxDi = tipo => colBox(tipo) ? testCfg.box?.[tipo] ?? SALTI[tipo].box : null;
let testAthlete = null;
try { testAthlete = JSON.parse(localStorage.getItem(TEST_ATH_KEY)); } catch {}
let testCfg = { tipo: "SJ120", ang: 120, lato: null };
try { Object.assign(testCfg, JSON.parse(localStorage.getItem(TEST_CFG_KEY)) || {}); } catch {}
const tsTibia = $("tsTibia"), tsFem = $("tsFem"), tsArto = $("tsArto");
const artoDi = pr => pr.artoCm || (pr.tibiaCm && pr.femoreCm ? Math.round((pr.tibiaCm + pr.femoreCm) * 10) / 10 : null); // a mano, oppure tibia + femore
const tipoTxt = (tipo, ang) => conAng(tipo) ? `SJ ${ang}°` : SALTI[tipo].nome;
const tipoLungo = (tipo, ang, box) => conAng(tipo) ? `Squat jump · partenza ${ang}°` : SALTI[tipo].lungo + (box ? ` · box ${box} cm` : "");
const latoTxt = (tipo, lato) => `${unaGamba(tipo) ? "gamba" : "lato"} ${lato === "DX" ? (unaGamba(tipo) ? "destra" : "destro") : unaGamba(tipo) ? "sinistra" : "sinistro"}`;
const TS_POS = $("tsPos").textContent;
function tsSaveCfg() { localStorage.setItem(TEST_CFG_KEY, JSON.stringify(testCfg)); }
function tsRender() {
  const pr = testAthlete ? (loadProfiles()[testAthlete.id] || {}) : {}, auto = pr.mis?.src === "pedane";
  $("tsAthName").textContent = testAthlete ? `${testAthlete.cognome} ${testAthlete.nome || ""}`.trim() : "Scegli l'atleta";
  avatar($("tsAthImg"), $("tsAthIni"), testAthlete);
  $("tsMis").textContent = testAthlete ? `Misure ${misDa(pr)[0].toLowerCase()}${misDa(pr).slice(1)}`.replace("Misure si prendono", "Le misure si prendono") : "";
  for (const [el, v, a] of [[tsTibia, pr.tibiaCm, auto], [tsFem, pr.femoreCm, auto], [tsArto, pr.artoCm, false]]) {
    if (document.activeElement !== el) el.value = v || "";
    el.disabled = !testAthlete; el.closest("label").classList.toggle("auto", a && !!v);
  }
  tsArto.placeholder = artoDi(pr) ? cm1(artoDi(pr)) : "–"; fitIns();
  document.querySelectorAll("#tsTipo button").forEach(b => b.classList.toggle("on", b.dataset.v === testCfg.tipo));
  document.querySelectorAll("#tsLato button").forEach(b => b.classList.toggle("on", b.dataset.v === testCfg.lato));
  const cmj = !conAng(testCfg.tipo), uno = unaGamba(testCfg.tipo), box = boxDi(testCfg.tipo);
  $("tsAngBox").classList.toggle("hidden", cmj && !box); $("tsAngT").textContent = box ? "altezza del box" : "partenza del ginocchio";
  $("tsPosT").textContent = aRimbalzi(testCfg.tipo) ? "Esecuzione" : "Posizione";
  $("tsPos").textContent = box ? "Box subito dietro le pedane. iPad di lato, a circa 3 m: box, pedane e atleta tutti dentro l'inquadratura, anche in volo. Tempo di contatto e RSI si leggono dalle pedane." : aRimbalzi(testCfg.tipo) ? "Mani sui fianchi: un CMJ, poi 10 rimbalzi di fila, più alti possibile e col contatto più breve possibile. La registrazione dura 12 secondi. Tempo di contatto e RSI si leggono dalle pedane." : TS_POS;
  document.querySelectorAll("#tsLato button").forEach(b => { b.textContent = (b.dataset.v === "DX" ? "Destr" : "Sinistr") + (uno ? "a" : "o"); });
  $("tsLatoT").textContent = uno ? "Gamba che salta, verso l'iPad" : "Lato verso l'iPad";
  $("tsAng").textContent = box ? box + " cm" : testCfg.ang + "°";
  tsFig();
  $("tsGo").disabled = !(testAthlete && testCfg.lato); // la tibia non blocca più: si prende sulle pedane (o si scrive a mano)
  $("tsMsg").textContent = !testAthlete ? "Scegli l'atleta" : !testCfg.lato ? (uno ? "Scegli la gamba che salta" : "Scegli il lato verso l'iPad") : !pr.tibiaCm ? !conMis(testCfg.tipo) ? "Manca la tibia: scrivila, oppure fai prima un salto a due gambe sulle pedane" : "La tibia si misura da sola sulle pedane" : "";
}
function selectTestAthlete(g) {
  testAthlete = { id: g.id, cognome: g.cognome || g.nickname || "", nome: g.nome || "", foto: g.foto || "" };
  localStorage.setItem(TEST_ATH_KEY, JSON.stringify(testAthlete));
  athOverlay.classList.add("hidden");
  tsRender();
  tibiaFromMv(g.id).finally(tsRender);
}
$("tsAth").addEventListener("click", () => openMosaic("test"));
tsTibia.addEventListener("change", () => {
  const v = Number(tsTibia.value); if (!testAthlete) return;
  if (v >= 20 && v <= 70) { setProf(testAthlete.id, { tibiaCm: v, tibiaPending: true, ...misMano() }); tibiaToMv(testAthlete.id, v); misTibia(testAthlete.id); }
  else tsRender();
});
tsFem.addEventListener("change", () => {
  const v = Number(tsFem.value); if (!testAthlete) return;
  if (v >= 20 && v <= 70) setProf(testAthlete.id, { femoreCm: v, ...misMano() });
  tsRender(); renderAthlete();
});
tsArto.addEventListener("change", () => {
  const v = Number(tsArto.value); if (!testAthlete) return;
  if (!tsArto.value) setProf(testAthlete.id, { artoCm: null }); // vuoto = tibia + femore
  else if (v >= 50 && v <= 120) setProf(testAthlete.id, { artoCm: v });
  tsRender();
});
$("tsTipo").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  testCfg.tipo = b.dataset.v; if (conAng(testCfg.tipo)) testCfg.ang = SALTI[testCfg.tipo].ang;
  tsSaveCfg(); tsRender();
});
$("tsLato").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  testCfg.lato = b.dataset.v; tsSaveCfg(); tsRender();
});
for (const [id, d] of [["tsAngM", -5], ["tsAngP", 5]])
  $(id).addEventListener("click", () => {
    const t = testCfg.tipo; if (colBox(t)) testCfg.box = { ...testCfg.box, [t]: clamp(boxDi(t) + d, 15, 60) };
    else testCfg.ang = Math.max(60, Math.min(170, testCfg.ang + d));
    tsSaveCfg(); tsRender();
  });

// ---------- Figure (inizio e preparazione del test) ----------
// Al tratto: riserva della preparazione se il 3D non si carica
// Atleta di profilo costruito dall'angolo del ginocchio: caviglia, ginocchio, anca, spalla in cm (rivolto a destra, y in basso, 0 = suolo)
function posa(K) {
  const R = Math.PI / 180, f = 180 - K, a = f * 0.36 * R, b = f * 0.4 * R, S = 41, F = 41, T = 47;
  const an = [0, -8], kn = [an[0] + S * Math.sin(a), an[1] - S * Math.cos(a)];
  const d = Math.atan2(an[1] - kn[1], an[0] - kn[0]) + K * R, hip = [kn[0] + F * Math.cos(d), kn[1] + F * Math.sin(d)];
  const sh = [hip[0] + T * Math.sin(b), hip[1] - T * Math.cos(b)], hd = [sh[0] + 17 * Math.sin(b + 0.12), sh[1] - 17 * Math.cos(b + 0.12)];
  const toe = [an[0] + 17, an[1] + 6], he = [an[0] - 6, an[1] + 6], arm = [sh, [sh[0] - 19, sh[1] + 22], [hip[0] + 5, hip[1] - 7]]; // mani sui fianchi
  return { an, kn, hip, sh, hd, toe, he, arm };
}
const pt2 = a => a.map(v => v.toFixed(1)).join(" "), linea = (P, c, w) => `<path d="M${P.map(pt2).join("L")}" stroke="${c}" stroke-width="${w}"/>`;
function arcoGin(p, K, r, c, w) { // arco dell'angolo, sul lato interno del ginocchio
  const a1 = Math.atan2(p.an[1] - p.kn[1], p.an[0] - p.kn[0]), a2 = a1 + K * Math.PI / 180, at = a => [p.kn[0] + r * Math.cos(a), p.kn[1] + r * Math.sin(a)];
  return `<path d="M${pt2(p.kn)}L${pt2(at(a1))}A${r} ${r} 0 0 1 ${pt2(at(a2))}Z" fill="${c}" fill-opacity=".13" stroke="none"/><path d="M${pt2(at(a1))}A${r} ${r} 0 0 1 ${pt2(at(a2))}" stroke="${c}" stroke-width="${w}"/>`;
}
function atletaSvg(p, { corpo = "#fff", coscia = C_THIGH, tibia = C_SHANK, K = null, arco = C_KNEE, w = 2.8 } = {}) {
  const j = (q, c) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${w}" fill="#fff" stroke="${c}" stroke-width="${w * 0.42}"/>`;
  return `<g opacity=".55">${linea(p.arm, corpo, w * 0.7)}</g>` + linea([p.hip, p.sh], corpo, w) + `<circle cx="${p.hd[0].toFixed(1)}" cy="${p.hd[1].toFixed(1)}" r="8.4" stroke="${corpo}" stroke-width="${w * 0.8}"/>`
    + (K ? arcoGin(p, K, 19, arco, 1.6) : "") + linea([p.an, p.he, p.toe, p.an], corpo, w * 0.7) + linea([p.kn, p.an], tibia, w) + linea([p.hip, p.kn], coscia, w) + j(p.hip, coscia) + j(p.an, tibia) + j(p.kn, arco);
}
const svgBox = (x, y, w, h, s, al = "xMidYMid") => `<svg viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="${al} meet" fill="none" stroke-linecap="round" stroke-linejoin="round">${s}</svg>`;
const suolo = (x0, x1, c = "rgba(255,255,255,.22)") => `<path d="M${x0} 0H${x1}" stroke="${c}" stroke-width="1.4"/>`;
const pedane = (x, y = 0) => `<rect x="${x}" y="${y}" width="46" height="5.5" rx="2" fill="#2f323a" stroke="none"/><rect x="${x + 4}" y="${y}" width="38" height="2.4" rx="1.2" fill="#8a8e99" stroke="none"/>`;
function figTest(K, lato, box) { // preparazione: l'atleta sulle pedane all'angolo scelto (CMJ: in piedi, freccia giù e su)
  const p = posa(K ?? 172), fr = (x, y0, y1) => `<path d="M${x} ${y0}V${y1}M${x - 5} ${y1 + (y1 > y0 ? -6 : 6)}L${x} ${y1}L${x + 5} ${y1 + (y1 > y0 ? -6 : 6)}" stroke="${C_SHANK}" stroke-width="2"/>`;
  const s = suolo(-78, 92) + pedane(-18, -5.5) + `<g transform="translate(0 -5.5)">${atletaSvg(p, { K })}</g>` + (K ? "" : fr(52, -96, -62) + fr(66, -62, -96));
  if (box) { // drop jump: sul box, accanto alle pedane
    const h = box * 0.9, b = suolo(-78, 92) + `<rect x="-62" y="${-h}" width="50" height="${h}" rx="3" fill="#2f323a" stroke="rgba(255,255,255,.3)" stroke-width="1.6"/>` + pedane(12, -5.5)
      + `<g transform="translate(-36 ${-h})">${atletaSvg(posa(174), { w: 6 })}</g>` + `<path d="M2 ${-h - 22}Q30 ${-h - 26} 34 -18M27.5 -25L34 -18L40.5 -25" stroke="${C_SHANK}" stroke-width="2"/>`;
    const H = 187 + h * 0.9; return svgBox(-82 - h * 0.4, 12 - H, 178 + h * 0.8, H, lato === "SX" ? `<g transform="translate(14 0) scale(-1 1)">${b}</g>` : b);
  }
  return svgBox(-82, -175, 178, 187, lato === "SX" ? `<g transform="translate(14 0) scale(-1 1)">${s}</g>` : s);
}
// Omino 3D della preparazione (omino3d.js, lo stesso del report): fermo nella posizione di partenza del salto scelto, dal lato verso l'iPad.
// Se il 3D non si carica resta la figura al tratto.
const TS_POSE = { // gradi: tronco, gambe (coscia, ginocchio, punta), braccia [omero, gomito]; R = gamba verso l'iPad
  CMJ: { tr: 3 }, CMJBL: { tr: 3, br: [4, 14] }, CMJ1: { tr: 7, R: { cos: 8, gin: 166, pie: 0 }, L: { cos: 14, gin: 88, pie: 25 } },
  DJ: { tr: 3 }, DJ1: { tr: 7, R: { cos: 8, gin: 166, pie: 0 }, L: { cos: 14, gin: 88, pie: 25 } },
  RJ: { tr: 5, R: { cos: 11, gin: 158, pie: 24, polp: 1 } }, // avampiede a terra, tallone alto: polpaccio acceso
};
function tsPosa(tipo, K) {
  const f = 180 - K, D = { cos: 3, gin: 174, pie: 0, polp: 0 }; // SJ: stessa ripartizione tra caviglia, anca e tronco della figura al tratto
  const q = conAng(tipo) ? { tr: f * .4, R: { cos: f * .64, gin: K, pie: 0, polp: 0 } } : TS_POSE[tipo], R = q.R || D;
  return { tr: q.tr, R, L: q.L || R, su: 0, z: 0, br: q.br || null, rif: "R" };
}
function tsFig() {
  const box = $("tsFigBox"), t = testCfg.tipo, hb = boxDi(t), tratto = () => { box.innerHTML = figTest(conAng(t) ? testCfg.ang : null, testCfg.lato, hb); };
  if (testScreen.classList.contains("hidden")) return; // three.js si carica solo entrando nel Test
  if (ta3.err) return tratto();
  if (!ta3.om) { ta3Carica().then(tsFig); return; }
  const W = box.clientWidth, H = box.clientHeight, k = window.devicePixelRatio || 1; if (!W || !H) return;
  let c = box.querySelector("canvas"); if (!c) { box.innerHTML = "<canvas></canvas>"; c = box.firstChild; }
  const key = [t, testCfg.ang, testCfg.lato, hb, W, H, k].join(); if (c._key === key) return;
  const M = ta3.m, om = ta3.om, sx = testCfg.lato === "SX", o = tsPosa(t, testCfg.ang), p = sx ? { ...o, L: o.R, R: o.L, rif: "L" } : o; if (o.L === o.R) p.L = p.R;
  const h = hb ? hb / 100 : .055, q = M.ingombro(p), alto = Math.max(1.75, q.alto) + h, z0 = Math.min(q.z0, hb ? -.4 : -.3), z1 = Math.max(q.z1, hb ? .62 : .3);
  om.muscoli(ta3Mus(t), unaGamba(t) ? p.rif : ""); om.attrezzi(hb || 0); om.griglia.visible = om.luce.visible = true;
  const pw = Math.round(W * k), ph = Math.round(H * k), s = om.disegna(p, { y: alto / 2 - h, z: (z0 + z1) / 2, alto: alto + .24, largo: z1 - z0 + .5 }, { az: sx ? 1.15 : -1.15, el: .1 }, pw, ph);
  if (!s) return tratto();
  c.width = pw; c.height = ph; c._key = key; const g = c.getContext("2d"); g.drawImage(om.cv, 0, 0); g.setTransform(k, 0, 0, k, 0, 0); g.lineCap = g.lineJoin = "round";
  const P = a => { const v = om.punto(a); return [v[0] * W, v[1] * H]; }, XY = a => [a[0] * W, a[1] * H];
  const freccia = (...A) => { // linea curva per i punti della scena, con la punta in fondo
    const Q = A.map(P), n = Q.length, a = Math.atan2(Q[n - 1][1] - Q[n - 2][1], Q[n - 1][0] - Q[n - 2][0]), [x, y] = Q[n - 1], d = 9;
    g.strokeStyle = C_SHANK; g.lineWidth = 2.6; g.beginPath(); g.moveTo(...Q[0]); if (n === 3) g.quadraticCurveTo(...Q[1], x, y); else g.lineTo(x, y);
    g.moveTo(x - d * Math.cos(a - .65), y - d * Math.sin(a - .65)); g.lineTo(x, y); g.lineTo(x - d * Math.cos(a + .65), y - d * Math.sin(a + .65)); g.stroke();
  };
  if (conAng(t)) { // arco dell'angolo di partenza sul ginocchio
    const [G, A, C] = [s.gin, s.anca, s.cav].map(XY), a = Math.atan2(A[1] - G[1], A[0] - G[0]), b = Math.atan2(C[1] - G[1], C[0] - G[0]), r = Math.hypot(A[0] - G[0], A[1] - G[1]) * .42;
    let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    g.beginPath(); g.moveTo(...G); g.arc(...G, r, a, a + d, d < 0); g.closePath(); g.fillStyle = "rgba(255,214,10,.14)"; g.fill();
    g.beginPath(); g.arc(...G, r, a, a + d, d < 0); g.strokeStyle = C_KNEE; g.lineWidth = 2.6; g.stroke();
  } else if (hb) freccia([0, .32, .06], [0, .34, .34], [0, .16 - h, .36]);
  else if (aRimbalzi(t)) freccia([0, .55, .55], [0, .95, .55]);
  else { freccia([0, 1.05, .5], [0, .7, .5]); freccia([0, .7, .66], [0, 1.05, .66]); }
}
new ResizeObserver(() => tsFig()).observe($("tsFigBox")); // giro dell'iPad, entrata nel Test
function figHome() { // omino 3D già disegnato (home_img.js): la schermata iniziale non aspetta three.js
  const F = "rgba(255,255,255,.28)";
  for (const [id, f] of [["figSquat", "squat"], ["figJump", "salto"]]) $(id).innerHTML = `<img src="icons/omino-${f}.webp" alt="" draggable="false">`;
  const P = [[10, 22], [32, 36], [54, 47], [76, 64], [98, 76]];
  $("figAna").innerHTML = svgBox(0, 0, 112, 96, `<path d="M4 4V90H110" stroke="${F}" stroke-width="1"/><path d="M4 62H110" stroke="${F}" stroke-width="1" stroke-dasharray="1 4"/><path d="M8 18L104 82" stroke="${C_THIGH}" stroke-opacity=".2" stroke-width="5"/><path d="M8 18L104 82" stroke="${C_THIGH}" stroke-width="1.6"/>`
    + P.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="2.9" fill="${i > 2 ? "#ff4d57" : C_OK}" stroke="#191a1f" stroke-width="1.4"/>`).join(""), "xMaxYMid");
}
// ---------- TEST · angoli in diretta e controllo della partenza (SJ) ----------
// Lato fisso scelto nella preparazione. Angoli 2D in pixel, filtrati (One Euro) solo per la vista e il controllo.
// Ginocchio = anca-ginocchio-caviglia, Anca = spalla-anca-ginocchio (180 = estese),
// Caviglia = ginocchio-caviglia-punta del piede (angolo interno), Tronco = spalla-anca rispetto alla verticale (+ = in avanti).
let testOn = false, loopOn = false;
const TL_IDX = { SX: { sh: 11, hip: 23, kn: 25, an: 27, he: 29, toe: 31 }, DX: { sh: 12, hip: 24, kn: 26, an: 28, he: 30, toe: 32 } };
const TL_NOMI = { sh: "spalla", hip: "anca", kn: "ginocchio", an: "caviglia", toe: "piede" };
const TL_TOL = 5, TL_STILL = 2, TL_HOLD = 2, TL_CM = 3, TL_PUSH = 10, TL_WAIT = 5; // °, °, s, °, °, s
const tlCanvas = document.getElementById("tlCanvas"), tlCtx = tlCanvas.getContext("2d");
const tlView = new View($("testLive"), tlCanvas, $("tlOvl"));
const tlBox = document.getElementById("tlBox"), tlTxt = document.getElementById("tlTxt"), tlBig = document.getElementById("tlBig"), tlNew = document.getElementById("tlNew"), tlTipi = $("tlTipi");
const tlF = { k: new OneEuro(1.0, 0.02), h: new OneEuro(1.0, 0.02), a: new OneEuro(1.0, 0.02), t: new OneEuro(1.0, 0.02) };
const tlPie = new Piede(); // piede del lato ripreso
let tl = null; // stato della prova in corso
let tlFpsN = 0, tlFpsT0 = 0;

function tlReset() {
  tl = { state: "pos", salva: "", buf: [], tVai: 0, angVai: 0, minK: 0, push: false, tPush: 0, cm: 0, fr: [], rec: null, id: null };
  Object.values(tlF).forEach(f => f.reset());
  tlBig.classList.add("hidden"); tlNew.classList.add("hidden"); tlTipi.classList.add("hidden"); tlDel.classList.add("hidden");
  tlRec.classList.toggle("hidden", conAng(testCfg.tipo)); tlRec.disabled = false;
}

// ---------- TEST · registrazione e salvataggio sull'iPad (IndexedDB) ----------
// Ogni prova = video della camera + serie per frame (angoli grezzi, anca in px, visibilità) + esito.
// Si salva SEMPRE, anche NON VALIDA (scelta Marco): l'esito resta scritto nella prova.
const tlDel = document.getElementById("tlDel"), tlRec = document.getElementById("tlRec");
const TL_PRE = 1.0, TL_CMJ_REC = 5; // s di serie prima del VAI; durata registrazione CMJ
let tdbP = null;
function tdb() {
  if (!tdbP) tdbP = new Promise((ok, ko) => {
    const r = indexedDB.open("sat_test", 1);
    r.onupgradeneeded = () => { const st = r.result.createObjectStore("prove", { keyPath: "client_id" }); st.createIndex("atleta", "atleta_id"); };
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
  return tdbP;
}
async function tdbTx(mode, fn) {
  const db = await tdb();
  return new Promise((ok, ko) => { const tx = db.transaction("prove", mode); const res = fn(tx.objectStore("prove")); tx.oncomplete = () => ok(res?.result); tx.onerror = () => ko(tx.error); });
}
async function tlSavedUi() {
  if (!testAthlete) return;
  const all = await tdbTx("readonly", st => st.index("atleta").getAll(testAthlete.id)).catch(() => []);
  const oggi = (all || []).filter(p => new Date(p.ts).toDateString() === new Date().toDateString() && !p.scartata);
  $("tlSaved").textContent = oggi.length ? String(oggi.length) : "";
}
function tlMime() {
  for (const m of ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"]) if (window.MediaRecorder?.isTypeSupported?.(m)) return m;
  return "";
}
function tlRecStart() {
  if (!window.MediaRecorder || !video.srcObject) return;
  const mime = tlMime(), chunks = [];
  try {
    const r = new MediaRecorder(video.srcObject, mime ? { mimeType: mime } : undefined);
    r.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    tl.rec = { r, chunks, mime: r.mimeType || mime, clk0: performance.now(), t0: tl.fr.length ? tl.fr[tl.fr.length - 1][0] : 0 };
    r.start();
  } catch (e) { console.warn("Registrazione non disponibile", e); tl.rec = null; }
}
function tlRecStop() { // risolve col Blob del video (o null)
  const rec = tl.rec; if (!rec) return Promise.resolve(null);
  return new Promise(ok => { rec.r.onstop = () => ok(new Blob(rec.chunks, { type: rec.mime || "video/mp4" })); try { rec.r.stop(); } catch { ok(null); } });
}
async function tlSave(valida, motivo) {
  misCalc(); if (mis.id === testAthlete?.id) misApply(); // misura con le pedane arrivata durante la prova
  const cfg = { ...testCfg }, cur = tl, frames = cur.fr.slice(), pr = loadProfiles()[testAthlete?.id] || {};
  const blob = await tlRecStop();
  const prova = {
    client_id: newId(), ts: new Date().toISOString(), app_versione: BUILD,
    atleta_id: testAthlete?.id ?? null, atleta: testAthlete ? `${testAthlete.cognome} ${testAthlete.nome || ""}`.trim() : "",
    tipo: cfg.tipo, ang_obiettivo: conAng(cfg.tipo) ? cfg.ang : null, box_cm: boxDi(cfg.tipo), lato: cfg.lato, // cfg: il salto può cambiare mentre il video si chiude
    tibia_cm: pr.tibiaCm ?? null, femore_cm: pr.femoreCm ?? null, arto_cm: artoDi(pr), misura: pr.tibiaCm ? pr.mis?.src || "mano" : "nessuna",
    valida, motivo, ang_partenza: cur.angVai ? Math.round(cur.angVai * 10) / 10 : null,
    contromovimento_deg: cur.cm ? Math.round(cur.cm * 10) / 10 : 0, scartata: false,
    video_w: video.videoWidth, video_h: video.videoHeight, video_fps: video.srcObject?.getVideoTracks?.()[0]?.getSettings?.().frameRate || null,
    // colonne di frames: t (s, orologio dei frame), clk (ms, orologio iPad), ginocchio, anca, caviglia, tronco (° grezzi), anca_y (px), vis (min)
    frames_col: ["t", "clk", "ginocchio", "anca", "caviglia", "tronco", "anca_y_px", "vis"], frames,
    video_t0: cur.rec?.t0 ?? null, video_clk0: cur.rec?.clk0 ?? null, video_mime: blob?.type || null, video: blob,
  };
  try {
    await tdbTx("readwrite", st => st.put(prova));
    if (tl === cur) { cur.id = prova.client_id; tlDel.classList.remove("hidden"); }
    if (!blob) toast("Prova salvata senza video", { ko: true, ms: 5000 });
  } catch (e) { console.error(e); toast("Prova non salvata: memoria dell'iPad piena?", { ko: true, ms: 8000 }); }
  tlSavedUi();
}
tlDel.addEventListener("click", async () => {
  if (!tl?.id) return;
  const id = tl.id;
  await tdbTx("readwrite", st => { const g = st.get(id); g.onsuccess = () => { if (g.result) { g.result.scartata = true; st.put(g.result); } }; }); tgRighe.delete(id);
  tlDel.classList.add("hidden"); toast("Prova scartata"); tlSavedUi();
});
tlRec.addEventListener("click", () => { // CMJ: registra TL_CMJ_REC secondi
  if (tl.state !== "pos") return;
  tl.state = "cmj"; tl.tVai = null; tlRec.disabled = true; tlRecStart();
  tlBig.textContent = "VAI"; tlBig.className = "vai"; tlBeep();
});
function tlP(p) { return [p.x * tlCanvas.width, p.y * tlCanvas.height]; }
function tlOk(p) { return p && (p.visibility ?? 0) >= MIN_VIS && p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99; }
function tlAng3(a, b, c) { // angolo interno in b (gradi)
  const v1x = a[0] - b[0], v1y = a[1] - b[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  return n ? Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n))) * 180 / Math.PI : null;
}
function tlBeep() { // suona sempre (anche con i beep dell'allenamento spenti)
  if (!audioCtx) return;
  const t = audioCtx.currentTime, osc = audioCtx.createOscillator(), g = audioCtx.createGain();
  osc.type = "square"; osc.frequency.value = 1500;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  osc.connect(g).connect(audioCtx.destination); osc.start(t); osc.stop(t + 0.4);
}
function tlSet(cls, txt, K = null) { // messaggio in basso; K = angolo di adesso sulla barra dell'obiettivo (solo posizionamento SJ)
  const c = "tlBox " + cls; if (tlBox.className !== c) tlBox.className = c;
  if (tlTxt.textContent !== txt) tlTxt.textContent = txt;
  const sc = $("tlScale"); sc.classList.toggle("off", K == null); if (K == null) return;
  const at = v => clamp((v - testCfg.ang + 40) / 80, 0, 1) * 100; // ±40° attorno all'obiettivo: a sinistra più piegato, a destra più esteso
  $("tlMark").style.left = at(K) + "%"; $("tlZone").style.left = at(testCfg.ang - TL_TOL) + "%"; $("tlZone").style.width = at(testCfg.ang + TL_TOL) - at(testCfg.ang - TL_TOL) + "%";
}
function tlFmt(v) { return v == null ? "--" : `${Math.round(v)}°`; }
function tlEsito(ok, txt) {
  tl.state = "esito"; tlSave(ok, ok ? null : txt);
  tlBig.textContent = "Salvata"; tlBig.className = "ok sv"; // 53.4: niente più VALIDA / NON VALIDA (Marco), l'esito resta solo nei dati
  tlSet("green", `Salvata  ·  ${txt[0].toLowerCase()}${txt.slice(1)}`);
  tlFine();
}

// Catena spalla-anca-ginocchio-malleolo-punta con i colori C_* (dal vivo e nel report)
function drawChain(g, P, u, C = [C_FOOT, C_THIGH, C_SHANK, C_FOOT, C_KNEE]) { // C = tronco, coscia, tibia, piede, ginocchio
  g.save();
  C.slice(0, 4).forEach((c, i) => { if (P[i] && P[i + 1]) strokeLine(g, [P[i], P[i + 1]], c, (i === 1 || i === 2 ? 3.4 : 2.4) * u); });
  P.forEach((p, i) => { if (p) joint(g, p, (i === 2 ? 5.4 : 4.2) * u, [C[0], C[1], C[4], C[2], C[3]][i]); });
  g.restore();
}
function testFrame(lm, t) {
  if (tlCanvas.width !== video.videoWidth || tlCanvas.height !== video.videoHeight) { tlCanvas.width = video.videoWidth; tlCanvas.height = video.videoHeight; tlView.fit(); }
  tlCtx.drawImage(video, 0, 0, tlCanvas.width, tlCanvas.height);
  const I = TL_IDX[testCfg.lato || "SX"];
  const P = {}, ok = {};
  for (const k in I) { ok[k] = lm ? tlOk(lm[I[k]]) : false; if (lm) P[k] = tlP(lm[I[k]]); }
  if (tlPie.lato !== testCfg.lato) { tlPie.reset(); tlPie.lato = testCfg.lato; }
  if (ok.kn && ok.an) { // piede rigido: a terra la punta sta ferma, e non si perde se il modello non la vede
    const [he, toe] = tlPie.passo(P.kn, P.an, ok.he ? P.he : null, ok.toe ? P.toe : null, t);
    if (he) { P.he = he; ok.he = true; } if (toe) { P.toe = toe; ok.toe = true; }
    if (tl?.state === "pos") pieGuarda(tlPie, lm, testCfg.lato || "SX"); // mai durante la registrazione
  }
  let K = null, H = null, A = null, T = null;
  if (ok.hip && ok.kn && ok.an) K = tlAng3(P.hip, P.kn, P.an);
  if (ok.sh && ok.hip && ok.kn) H = tlAng3(P.sh, P.hip, P.kn);
  if (ok.kn && ok.an && ok.toe) A = tlAng3(P.kn, P.an, P.toe);
  if (ok.sh && ok.hip) {
    const fwd = ok.he && ok.toe ? Math.sign(P.toe[0] - P.he[0]) || 1 : 1; // verso dello sguardo dal piede
    T = Math.atan2((P.sh[0] - P.hip[0]) * fwd, P.hip[1] - P.sh[1]) * 180 / Math.PI;
  }
  if (tl && tl.state !== "esito") { // serie per frame (valori grezzi): prima del VAI tiene solo l'ultimo secondo
    const r1 = v => v == null ? null : Math.round(v * 10) / 10;
    const vis = lm ? Math.min(...["hip", "kn", "an"].map(k => lm[I[k]].visibility ?? 0)) : 0;
    tl.fr.push([Math.round(t * 1000) / 1000, Math.round(performance.now()), r1(K), r1(H), r1(A), r1(T), ok.hip ? r1(P.hip[1]) : null, Math.round(vis * 100) / 100]);
    if (tl.state === "pos") while (tl.fr.length && t - tl.fr[0][0] > TL_PRE) tl.fr.shift();
  }
  if (lm) misFrame(lm, K);
  K = K == null ? (tlF.k.reset(), null) : tlF.k.filter(K, t);
  H = H == null ? (tlF.h.reset(), null) : tlF.h.filter(H, t);
  A = A == null ? (tlF.a.reset(), null) : tlF.a.filter(A, t);
  T = T == null ? (tlF.t.reset(), null) : tlF.t.filter(T, t);
  document.getElementById("tlK").textContent = tlFmt(K);
  document.getElementById("tlH").textContent = tlFmt(H);
  document.getElementById("tlA").textContent = tlFmt(A);
  document.getElementById("tlT").textContent = tlFmt(T);

  // Scheletro del lato ripreso: spalla, anca, ginocchio, malleolo, punta
  tlView.clear(); misDraw(tlView);
  if (lm) {
    if (ok.an) tlView.follow(lm[I.an].x);
    drawChain(tlView.ctx, ["sh", "hip", "kn", "an", "toe"].map(k => ok[k] ? tlView.px(...P[k]) : null), tlView.u);
  }

  tlFpsN++;
  const now = performance.now();
  if (now - tlFpsT0 >= 1000) { document.getElementById("tlFps").textContent = `${Math.round(tlFpsN * 1000 / (now - tlFpsT0))} fps`; tlFpsN = 0; tlFpsT0 = now; }

  if (!conAng(testCfg.tipo)) {
    if (tl.state === "cmj") {
      if (tl.tVai == null) tl.tVai = t;
      const left = (SALTI[testCfg.tipo].sec || TL_CMJ_REC) - (t - tl.tVai);
      tlSet("green", `Registrazione… ${Math.max(0, left).toFixed(1).replace(".", ",")} s`);
      if (left <= 0) { tl.state = "esito"; tlSave(true, null); tlBig.textContent = "Salvata"; tlBig.className = "ok sv"; tlSet("green", `Salvata  ·  ${tipoTxt(testCfg.tipo)}`); tlFine(); }
    } else if (tl.state === "pos") tlSet("grey", lm ? colBox(testCfg.tipo) ? "Fermo sul box, tocca Registra" : aRimbalzi(testCfg.tipo) ? "Fermo sulle pedane, tocca Registra: 12 secondi" : "Quando è pronto, tocca Registra" : "Atleta non trovato");
    return;
  }
  const target = testCfg.ang;

  if (tl.state === "pos") {
    const miss = ["hip", "kn", "an"].filter(k => !ok[k]).map(k => TL_NOMI[k]);
    if (!lm || miss.length) { tl.buf = []; tlSet("red", lm ? `Non si vede: ${miss.join(", ")}` : "Atleta non trovato"); return; }
    if (Math.abs(K - target) > TL_TOL) { tl.buf = []; tlSet("red", K > target ? `Scendi di ${Math.round(K - target)}°` : `Sali di ${Math.round(target - K)}°`, K); return; }
    tl.buf.push([t, K]);
    while (tl.buf.length && t - tl.buf[0][0] > TL_HOLD) tl.buf.shift();
    let lo = Infinity, hi = -Infinity; for (const [, k] of tl.buf) { lo = Math.min(lo, k); hi = Math.max(hi, k); }
    if (hi - lo >= TL_STILL) { tl.buf = [[t, K]]; tlSet("red", "Fermo, si sta muovendo", K); return; }
    const held = t - tl.buf[0][0];
    if (held < TL_HOLD - 0.02) { tlSet("amber", `Fermo così… ${num(TL_HOLD - held, 1)} s`, K); return; }
    tl.state = "vai"; tl.tVai = t; tl.angVai = K; tl.minK = K;
    tlBig.textContent = "VAI"; tlBig.className = "vai"; tlBeep(); tlRecStart();
    tlSet("green", `Partenza a ${Math.round(K)}°`);
    return;
  }
  if (tl.state === "vai") {
    if (K == null) return; // ginocchio perso per un frame: si aspetta
    if (!tl.push) { // il contromovimento si segna ma la prova continua (si registra comunque)
      tl.minK = Math.min(tl.minK, K);
      if (tl.angVai - tl.minK > TL_CM) tl.cm = tl.angVai - tl.minK;
      if (K > tl.angVai + TL_PUSH) { tl.push = true; tl.tPush = t; return; }
      if (t - tl.tVai > TL_WAIT) return tlEsito(false, (tl.cm ? `Contromovimento di ${Math.round(tl.cm)}° · ` : "") + `Nessuna spinta entro ${TL_WAIT} s dal VAI`);
    } else if (t - tl.tPush > 2.5) {
      if (tl.cm) return tlEsito(false, `Contromovimento di ${Math.round(tl.cm)}° prima della spinta`);
      return tlEsito(true, `Partenza ${Math.round(tl.angVai)}°  ·  discesa max ${Math.max(0, Math.round(tl.angVai - tl.minK))}°`);
    }
  }
}

async function testLiveOpen() {
  const msg = $("tsMsg"), go = $("tsGo"), t = m => { msg.textContent = m; };
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); // sbloccato dal tocco (iOS)
  if (audioCtx.state !== "running") audioCtx.resume(); // anche "interrupted" (iPad bloccato, chiamata)
  lvStart(); // permesso sensori chiesto dentro il tocco (iOS)
  go.disabled = true;
  try { if (!camLive()) { t("Avvio la camera…"); await openCamera(); } }
  catch (e) { console.error(e); go.disabled = false; t(camErr(e)); return; }
  try { if (!landmarker) { t("Carico il modello…"); await loadModel(); } }
  catch (e) { console.error(e); go.disabled = false; t("Il modello non si è caricato: riprova"); return; }
  tsRender();
  $("tlAth").textContent = testAthlete ? testAthlete.cognome : "";
  tlTipoUi();
  $("testLive").classList.remove("hidden");
  tlReset(); tlFpsN = 0; tlFpsT0 = performance.now(); tlSavedUi();
  testOn = true; misReset(); tlView.fit();
}
$("tsGo").addEventListener("click", testLiveOpen);
tlNew.addEventListener("click", tlReset);
// A prova salvata: rifare lo stesso salto (Nuova prova) o passare a un altro senza uscire dalla camera
function tlFine() {
  const v = Object.keys(SALTI).flatMap(t => unaGamba(t) ? ["SX", "DX"].map(l => [t, l, `${SALTI[t].breve} ${l.toLowerCase()}`]) : [[t, "", SALTI[t].breve || tipoTxt(t, SALTI[t].ang)]]);
  tlTipi.innerHTML = v.map(([t, l, n]) => `<button data-v="${t}" data-l="${l}" class="${t === testCfg.tipo && (!l || l === testCfg.lato) ? "on" : ""}">${n}</button>`).join("");
  tlTipi.classList.remove("hidden"); tlNew.classList.remove("hidden"); tlRec.classList.add("hidden");
}
tlTipi.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b || tl?.state !== "esito") return;
  if (b.dataset.v !== testCfg.tipo) { testCfg.tipo = b.dataset.v; if (conAng(testCfg.tipo)) testCfg.ang = SALTI[testCfg.tipo].ang; }
  if (b.dataset.l) testCfg.lato = b.dataset.l;
  tsSaveCfg(); tsRender(); tlTipoUi(); tlReset(); misReset();
});
function tlTipoUi() { $("tlTipo").textContent = `${tipoTxt(testCfg.tipo, testCfg.ang)}${colBox(testCfg.tipo) ? ` · box ${boxDi(testCfg.tipo)} cm` : ""} · ${latoTxt(testCfg.tipo, testCfg.lato)}`; }
$("tlEnd").addEventListener("click", () => {
  if (tl?.rec && tl.state !== "esito") try { tl.rec.r.stop(); } catch {} // prova interrotta: niente salvataggio
  testOn = false; tl = null; misReset();
  $("testLive").classList.add("hidden"); tsRender();
  angleFilter.reset(); hipFilter.reset(); filterSide = null; // l'allenamento riparte pulito
});

// ---------- TEST · livella (sensori dell'iPad) ----------
// Gravità nelle coordinate dell'iPad: laterale = inclinazione nel piano dello schermo, avanti/indietro = uscita dal piano.
// Solo valori assoluti (il segno dei sensori cambia tra Safari e altri browser). Verde se entrambi ≤ 1°.
const LV_OK = 1, lvEl = document.getElementById("tlLevel");
let lvOn = false, lvG = null;
function lvStart() {
  if (lvOn) return;
  const go = () => { lvOn = true; window.addEventListener("devicemotion", lvMotion); }, no = () => lvEl.classList.add("hidden");
  if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
    DeviceMotionEvent.requestPermission().then(r => r === "granted" ? go() : no()).catch(no);
  } else if (typeof DeviceMotionEvent !== "undefined") go();
  else no();
}
function lvMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
  const g = [a.x, a.y, a.z];
  lvG = lvG ? lvG.map((v, i) => v + 0.15 * (g[i] - v)) : g; // filtro passa-basso
  if (!testOn) return;
  const [x, y, z] = lvG, n = Math.hypot(x, y, z); if (!n) return;
  const ang = (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180;
  const xs = x * Math.cos(ang) + y * Math.sin(ang), ys = -x * Math.sin(ang) + y * Math.cos(ang); // assi dello schermo
  const lat = Math.abs(Math.atan2(xs, Math.abs(ys)) * 180 / Math.PI);
  const avi = Math.abs(Math.asin(Math.max(-1, Math.min(1, z / n))) * 180 / Math.PI);
  const ok = lat <= LV_OK && avi <= LV_OK;
  lvEl.className = "chip " + (ok ? "ok" : "ko"); lvEl.textContent = ok ? "iPad dritto" : lat >= avi ? `iPad ruotato di ${num(lat, 1)}°` : `iPad inclinato di ${num(avi, 1)}°`;
}

// ---------- TEST · Prove: analisi dal video frame per frame, eventi, risultati ----------
// Il video salvato viene riletto fotogramma per fotogramma (seek) col modello: angoli grezzi, anca e piede in px.
// Eventi automatici (correggibili a mano): inizio movimento, stacco, atterraggio, fine ammortizzazione.
// Scala px→cm dalla tibia (mediana sui frame buoni). Curve pulite da taClean (grezzi in r.r). Altezza = g·volo²/8.
const TA_EV = [["ini", "Inizio"], ["stc", "Stacco"], ["att", "Atterraggio"], ["amm", "Fine ammort."]];
// Drop jump: contatto dal box, poi "ini" = punto più basso (da lì parte la spinta), stacco, atterraggio
const TA_EV_DJ = [["con", "Contatto"], ["ini", "Punto più basso"], ...TA_EV.slice(1)];
const evDi = tipo => conCon(tipo) ? TA_EV_DJ : TA_EV;
const taOv = document.getElementById("taOv"), taCanvas = document.getElementById("taCanvas"), taCtx = taCanvas.getContext("2d");
const taSlider = document.getElementById("taSlider");
let taOpen = false, taCur = null, taIdx = 0, taSel = "stc", taVid = null, taUrl = null, taTs = 0, taAth = null, taFg = false; // taAth = atleta delle prove aperte, taFg = analisi in corso nel report

function taSameDay(iso) { return new Date(iso).toDateString() === new Date().toDateString(); }
function taMed(a) { const b = a.filter(v => v != null).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; }
function taSeek(v, t) { // → tempo vero del frame mostrato (mediaTime), null se il browser non lo dice
  return new Promise(res => {
    let n = 0, mt = null, done = false; const has = "requestVideoFrameCallback" in v;
    const end = () => { if (!done) { done = true; res(mt); } }, ok = () => ++n === (has ? 2 : 1) && end();
    v.addEventListener("seeked", ok, { once: true });
    if (has) v.requestVideoFrameCallback((_, m) => { mt = m?.mediaTime ?? null; ok(); });
    v.currentTime = t;
    setTimeout(end, 1500);
  });
}
function taProg(f) {
  const busy = $("taBusy"); if (!busy.querySelector("i")) busy.innerHTML = '<span>Analisi del video</span><div class="taBar"><i></i></div>';
  busy.querySelector("i").style.width = `${Math.round(100 * f)}%`;
}
function taNuovoVideo() { const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.className = "taVid"; document.body.appendChild(v); return v; }
async function taApri(v, url) { // carica il file e aspetta che sia leggibile
  v.src = url;
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("video non leggibile")); });
  if (!Number.isFinite(v.duration)) { // webm di MediaRecorder: durata sconosciuta finché non si va in fondo
    await new Promise(r => { v.ondurationchange = () => Number.isFinite(v.duration) && r(); v.currentTime = 1e9; });
  }
}
async function taVideo(prova) {
  if (taUrl) URL.revokeObjectURL(taUrl);
  if (!taVid) { taVid = taNuovoVideo();
    taVid.addEventListener("ended", () => { taPlaying = false; taPlayUi(); }); }
  taUrl = URL.createObjectURL(prova.video); await taApri(taVid, taUrl);
  taCanvas.width = taVid.videoWidth; taCanvas.height = taVid.videoHeight;
}
// Punta del piede dall'immagine (piede.js). Durante l'analisi si tiene per ogni fotogramma un ritaglio grigio attorno al piede (il riquadro cresce e basta:
// il suolo resta dentro); alla fine piede.js segue la scarpa, ne ricostruisce la sagoma e punta, tallone e malleolo delle righe diventano quelli veri. Se non ci riesce restano quelli del modello.
const PIE_MEM = 60e6; // byte di ritagli per una prova: se ne servirebbero di più si rimpiccioliscono
function pieRitagli(C, O, W, H, n, tipo) { // C, O = punti del lato camera e dell'altro
  const fr = Array(n).fill(null), lm = Array(n).fill(null), tib = []; let k = 0, B = null, mem = 0;
  const prendi = (i, v, l) => {
    const q = piePunti(l, C, O, W, H); tib.push(pt2d(q.kn, q.an)); if (tib.length > 31) tib.shift();
    const S = taMed(tib); if (S < 0.03 * H || Math.abs(tib[tib.length - 1] - S) > 0.4 * S) return; // modello confuso in questo fotogramma
    if (!k) k = Math.min(1, 120 / S, Math.sqrt(PIE_MEM / (n * S * S * (colBox(tipo) ? 13 : aRimbalzi(tipo) ? 8 : 5)))); // quante tibie² occupa il riquadro: col box e coi rimbalzi ci si sposta di più
    const b = pieBox(q, S, W, H);
    B = B ? [Math.min(B[0], b[0]), Math.min(B[1], b[1]), Math.max(B[2], b[2]), Math.max(B[3], b[3])] : b;
    const x0 = Math.floor(B[0] * k), y0 = Math.floor(B[1] * k), w = Math.floor(B[2] * k) - x0, h = Math.floor(B[3] * k) - y0; if (w < 40 || h < 40 || (mem += w * h) > 2.5 * PIE_MEM) return;
    const d = pieFoto(v, x0, y0, w, h, k), g = new Uint8Array(w * h); for (let a = 0, o = 0; a < g.length; a++, o += 4) g[a] = (77 * d[o] + 150 * d[o + 1] + 29 * d[o + 2]) >> 8;
    fr[i] = { g, w, h, x0, y0 }; lm[i] = pieDentro(q, k);
  };
  return { fr, lm, prendi, fuori: p => pieFuori(p, k), lungo: v => Math.round(v / k * 10) / 10 };
}
function pieSegui(fr, lm) { // calcolo in un Worker, chiuso subito dopo per liberare la memoria (i ritagli passano senza copia); null = restano i punti del modello
  return new Promise(res => {
    let wk = null; const fine = r => { wk?.terminate(); res(r); }, ko = e => { console.warn("Punta del piede dall'immagine non disponibile", e.message); fine(null); };
    try { wk = new Worker(new URL(`./piede.js?v=${BUILD}`, import.meta.url).href, { type: "module" }); wk.onerror = ko; wk.onmessage = e => fine(e.data.r); wk.postMessage({ fr, lm }, fr.filter(Boolean).map(f => f.g.buffer)); } catch (e) { ko(e); }
  });
}
async function pieApplica(ana, rit) { // piede inseguito → righe: r.p[4], r.p[5] = tallone e punta, r.m = malleolo (px del video), r.g = altezza di [punta, tallone] a suolo fermo, r.q = posa della sagoma ana.sag
  const s = await pieSegui(rit.fr, rit.lm); if (!s) return;
  const g = s.sag; if (g) ana.sag = { P: g.P.map(([x, y, b]) => [rit.lungo(x), rit.lungo(y), Math.round(b * 100) / 100]), h: g.h.map(rit.lungo), dir: g.dir };
  ana.pie = s.dove; const r1 = v => Math.round(v * 10) / 10, r4 = v => Math.round(v * 1e4) / 1e4, ang = (u, v) => r1(Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180 / Math.PI);
  ana.rows.forEach((r, i) => {
    const t = s.pun[i], h = s.he[i], m = s.mal[i], z = s.pose[i], q = rit.lm[i]; if (!t || !r.p) return;
    r.p[4] = rit.fuori(h); r.p[5] = rit.fuori(t); r.m = rit.fuori(m); r.g = rit.fuori(s.su[i]); if (g) r.q = [...rit.fuori(z.slice(0, 2)), r4(z[2]), r4(z[3])];
    if (r.p[2] && r.p[3]) { const tib = [q.kn[0] - m[0], q.kn[1] - m[1]]; r.a = ang(tib, [t[0] - m[0], t[1] - m[1]]); r.af = ang(tib, [t[0] - h[0], t[1] - h[1]]); }
  });
}
const taTallone = r => r.g ? r.g[1] : r.p?.[4]?.[1] ?? null; // altezza del tallone in px, a suolo fermo se il piede è stato seguito
// v = elemento video, vivo() = false → si interrompe, prog(0-1) = avanzamento (di base: la prova aperta nel report)
async function taAnalyze(prova, { v = taVid, vivo = () => taOpen && taCur === prova, prog = taProg } = {}) {
  // Ogni riga = un frame vero del video (numero dal mediaTime): Safari a volte mostra un frame vecchio dopo il seek
  // (soprattutto in fondo al file) → si riprova in un altro punto dello stesso frame; se resta doppio il frame si salta (poi stimato).
  const fps = prova.video_fps > 0 ? prova.video_fps : 60, n = Math.max(1, Math.floor((v.duration - 0.02) * fps));
  const C = TL_IDX[prova.lato || "SX"], O = TL_IDX[prova.lato === "DX" ? "SX" : "DX"], J5 = ["hip", "kn", "an", "he", "toe"];
  const TA_W3 = [...J5.map(k => C[k]), ...J5.map(k => O[k])]; // anca, ginocchio, caviglia, tallone, punta: lato camera, poi l'altro
  const I = TL_IDX[prova.lato || "SX"], W = v.videoWidth, Hh = v.videoHeight, rows = Array.from({ length: n }, (_, i) => ({ t: Math.round((i + 0.5) / fps * 1000) / 1000 })), rit = pieRitagli(C, O, W, Hh, n, prova.tipo);
  const seen = new Set(); prog(0);
  let doppi = 0;
  for (let i = 0; i < n; i++) {
    if (!vivo()) throw new Error("annullata");
    let fi = null;
    for (const off of [0.5, 0.3, 0.7]) {
      const mt = await taSeek(v, (i + off) / fps);
      const k = mt == null ? i : Math.round(mt * fps);
      if (k >= 0 && k < n && !seen.has(k)) { fi = k; break; }
    }
    if (fi == null) { doppi++; continue; }
    seen.add(fi);
    if (!vivo()) throw new Error("annullata"); // ricontrollo dopo l'attesa: il modello segue un video alla volta
    taTs = Math.max(taTs + 1, performance.now());
    const res = landmarker.detectForVideo(v, taTs), lm = res.landmarks?.[0], wl = res.worldLandmarks?.[0];
    const row = rows[fi];
    if (wl) row.w = TA_W3.flatMap(j => [wl[j].x, wl[j].y, wl[j].z]); // punti 3D delle gambe (metri, origine tra le anche): lato camera poi l'altro
    if (lm) {
      rit.prendi(fi, v, lm);
      const P = {}, ok = {};
      for (const k in I) { const p = lm[I[k]]; ok[k] = (p.visibility ?? 0) >= MIN_VIS; P[k] = [p.x * W, p.y * Hh]; }
      const r1 = v => v == null ? null : Math.round(v * 10) / 10;
      row.k = r1(ok.hip && ok.kn && ok.an ? tlAng3(P.hip, P.kn, P.an) : null);
      row.h = r1(ok.sh && ok.hip && ok.kn ? tlAng3(P.sh, P.hip, P.kn) : null);
      // Il modello mette la caviglia 3-4 cm sopra il malleolo: qui la correzione media (0,08 tibie più giù e 0,03 più indietro). Dove il piede è seguito vale il malleolo della sagoma
      if (ok.kn && ok.an) { const d = ok.he && ok.toe && P.toe[0] < P.he[0] ? -1 : 1, x = P.an[0] - P.kn[0], y = P.an[1] - P.kn[1]; P.ma = [P.an[0] + 0.08 * x - d * 0.03 * y, P.an[1] + 0.08 * y + d * 0.03 * x]; row.m = P.ma.map(r1); }
      row.a = r1(ok.kn && ok.an && ok.toe ? tlAng3(P.kn, P.ma, P.toe) : null);
      // caviglia tibia-piede (53.0): angolo tra tibia (malleolo→ginocchio) e pianta del piede (tallone→punta); 90° = piede ad angolo retto
      if (ok.kn && ok.an && ok.he && ok.toe) { const u = [P.kn[0] - P.ma[0], P.kn[1] - P.ma[1]], v = [P.toe[0] - P.he[0], P.toe[1] - P.he[1]];
        row.af = r1(Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180 / Math.PI); }
      if (ok.sh && ok.hip) { const fwd = ok.he && ok.toe ? Math.sign(P.toe[0] - P.he[0]) || 1 : 1; row.tr = r1(Math.atan2((P.sh[0] - P.hip[0]) * fwd, P.hip[1] - P.sh[1]) * 180 / Math.PI); }
      row.hy = ok.hip ? r1(P.hip[1]) : null;
      if (prova.tipo === "CMJBL") { const b = [0, 2, 4].map(d => lm[I.sh + d]); if (b.every(p => (p.visibility ?? 0) >= MIN_VIS)) row.b = [1, 2].flatMap(j => [(b[j].x - b[j - 1].x) * W, (b[j].y - b[j - 1].y) * Hh]).map(r1); } // spalla → gomito, gomito → polso (px), per l'omino 3D
      row.p = Object.keys(I).map(k => ok[k] ? [Math.round(P[k][0]), Math.round(P[k][1])] : null); // spalla, anca, ginocchio, caviglia, tallone, punta
    }
    if (i % 5 === 0) prog(0.95 * i / n);
  }
  const ana = { fps, rows, doppi }; if (prova.tipo === "CMJBL") ana.br = 1;
  await pieApplica(ana, rit); if (!vivo()) throw new Error("annullata");
  taClean(ana, prova.tibia_cm);
  return ana;
}
const TA_V = 6; // versione dell'analisi: le prove analizzate con una versione diversa si rianalizzano
function taHampel(x, w, floor) { // valore lontano dalla mediana dei vicini (±w frame) → null
  const out = x.slice();
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) continue;
    const win = []; for (let j = Math.max(0, i - w); j <= Math.min(x.length - 1, i + w); j++) if (j !== i && x[j] != null) win.push(x[j]);
    if (win.length < 3) continue;
    const m = taMed(win), mad = taMed(win.map(v => Math.abs(v - m)));
    if (Math.abs(x[i] - m) > Math.max(3 * 1.4826 * mad, floor)) out[i] = null;
  }
  return out;
}
function taFill(x, maxGap) { // buchi fino a maxGap frame: interpolazione lineare
  const y = x.slice(), n = y.length; let i = 0;
  while (i < n) {
    if (y[i] != null) { i++; continue; }
    let j = i; while (j < n && y[j] == null) j++;
    if (i > 0 && j < n && j - i <= maxGap) for (let k = i; k < j; k++) y[k] = y[i - 1] + (y[j] - y[i - 1]) * (k - i + 1) / (j - i + 1);
    i = j;
  }
  return y;
}
function taSmooth(x) { return x.map((v, i) => v == null ? null : ((x[i - 1] ?? v) + 2 * v + (x[i + 1] ?? v)) / 4); } // lisciatura leggera 1-2-1
// Pulizia: 1) frame con tronco/coscia/tibia fuori ±20% dalla mediana di ±0,5 s = modello confuso → scartato tutto il frame;
// 2) Hampel ±3 frame su ogni curva; 3) buchi ≤0,4 s interpolati; 4) angoli e anca lisciati 1-2-1 (la punta no: serve agli eventi).
// I valori grezzi restano in r.r; r.x = 1 se il frame è stato scartato o stimato.
const TA_KEYS = ["k", "h", "a", "tr", "hy", "ty", "af"];
function taClean(ana, tibiaCm) {
  const R = ana.rows, n = R.length, fps = ana.fps, w = Math.round(0.5 * fps);
  const punta = r => r.g ? r.g[0] : ana.pie ? null : r.p?.[5]?.[1] ?? null; // piede seguito: altezza a suolo fermo
  for (const r of R) if (!r.r) r.r = TA_KEYS.map(k => k === "ty" ? punta(r) : (r[k] ?? null)); // grezzi (p: spalla, anca, ginocchio, caviglia, tallone, punta)
  const d = (p, a, b) => p && p[a] && p[b] ? Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]) : null;
  const L = [[0, 1], [1, 2], [2, 3]].map(([a, b]) => R.map(r => d(r.p, a, b))); // tronco, coscia, tibia in px
  const bad = R.map((r, i) => L.some(s => s[i] != null && (m => m && Math.abs(s[i] - m) > 0.2 * m)(taMed(s.slice(Math.max(0, i - w), i + w + 1)))));
  const shank = taMed(L[2].filter((v, i) => !bad[i]));
  const s = tibiaCm && shank ? tibiaCm / shank : null; ana.cmPx = s;
  const px = cm => s ? cm / s : cm * 3; // soglie in px
  const floor = { k: 3, h: 3, a: 3, tr: 3, hy: px(1), ty: px(1.5), af: 3 }, gap = Math.round(0.4 * fps);
  const out = {}, mod = bad.slice();
  TA_KEYS.forEach((k, c) => {
    const h = taHampel(R.map((r, i) => bad[i] && !(k === "ty" && r.g) ? null : r.r[c]), 3, floor[k]); // la punta seguita sull'immagine vale anche se il modello è confuso
    h.forEach((v, i) => { if (v == null && R[i].r[c] != null) mod[i] = true; });
    const x = taFill(h, gap);
    x.forEach((v, i) => { if (v != null && h[i] == null) mod[i] = true; });
    out[k] = k === "ty" ? x : taSmooth(x);
  });
  // punti 3D delle gambe: stessa pulizia su ognuna delle 30 coordinate (Hampel con soglia 2 cm, buchi, lisciatura)
  if (R.some(r => r.w)) {
    const W3 = Array.from({ length: 30 }, (_, c) => taSmooth(taFill(taHampel(R.map((r, i) => bad[i] || !r.w ? null : r.w[c]), 3, 0.02), gap)));
    R.forEach((r, i) => { const v = W3.map(x => x[i]); r.w = v.some(z => z == null) ? null : v.map(z => Math.round(z * 1000) / 1000); });
  }
  if (ana.br && R.some(r => r.b)) { // braccia: stessa pulizia, in px
    const B = [0, 1, 2, 3].map(c => taSmooth(taFill(taHampel(R.map((r, i) => bad[i] || !r.b ? null : r.b[c]), 3, px(3)), gap)));
    R.forEach((r, i) => { const v = B.map(x => x[i]); if (v.some(z => z == null)) delete r.b; else r.b = v.map(z => Math.round(z * 10) / 10); });
  }
  R.forEach((r, i) => {
    TA_KEYS.forEach(k => { const v = out[k][i]; r[k] = v == null ? null : Math.round(v * 10) / 10; });
    r.fy = r.ty; r.sh = L[2][i] == null ? null : Math.round(L[2][i] * 10) / 10;
    if (mod[i]) r.x = 1; else delete r.x;
  });
  ana.v = TA_V;
}
// Eventi sulla punta del piede (il tallone si alza prima dello stacco). Volo (54.10) = punta ≥6 cm sopra il suolo per ≥3 frame, nel tratto in cui
// l'anca arriva più in alto: non il più lungo, perché dopo l'atterraggio la punta può restare 6-12 cm più su per più tempo del volo.
// Piede seguito sull'immagine: dal frame con l'anca più alta si va nelle due direzioni fino a dove la punta, scesa di almeno metà, smette di scendere: nei 3 frame
// prima (stacco) non è più bassa di oltre 1 cm, nei 3 dopo (atterraggio) di oltre 2 cm. Il livello di partenza non conta: l'atleta può saltare o arrivare
// spostato, e nella spinta e all'arrivo la punta va sotto quel livello. Soglie scelte sul tempo di volo delle pedane VALD (28/12/2026, 47 salti).
// Punti del modello: stacco = punta >2,5 cm sul suolo di partenza, atterraggio = entro 2,5 cm dal suolo d'arrivo. Conferma: ginocchio ≥140° in tutti e due.
// Inizio (SJ) = da quando l'anca sale senza fermarsi fino allo stacco; CMJ = il ginocchio comincia a piegarsi (taInizio).
// Drop jump e rimbalzi, piede seguito sull'immagine: a terra la punta balla meno di 3 mm, quindi lo stacco è 1 cm sopra il livello tenuto nella spinta (j = primo frame oltre 2,5 cm)
function taStacco(ana, j) {
  const R = ana.rows, y = i => R[i]?.ty ?? null, g = ana.pie ? taMed([3, 4, 5, 6, 7, 8].map(k => y(j - k))) : null; if (g == null) return j;
  while (j > 0 && y(j - 1) != null && (g - y(j - 1)) * (ana.cmPx || 0.33) > 1) j--;
  return j;
}
// Inizio del CMJ: ultimo fotogramma col ginocchio ancora entro 3° dal livello in piedi. Si risale dal punto in cui è più piegato prima dello
// stacco finché non si distende più (0,15 s senza guadagnare 1,5°): l'assestamento dei primi fotogrammi e i dondolii in piedi non contano.
// Il ginocchio e non l'anca, che comincia a scendere circa 0,07 s dopo.
function taInizio(ana, stc) {
  if (stc == null) return null;
  const k = ana.rows.map(r => r.k), fps = ana.fps; let b = null; // b = ginocchio più piegato negli ultimi 0,8 s
  for (let j = Math.max(0, stc - Math.round(0.8 * fps)); j <= stc; j++) if (k[j] != null && (b == null || k[j] < k[b])) b = j;
  if (b == null) return null;
  let m = b, i = b; // m = in piedi, i = inizio
  for (let j = b; j >= 0 && m - j <= 0.15 * fps; j--) if (k[j] != null && k[j] - k[m] > 1.5) m = j;
  while (i > m && !(k[i] != null && k[m] - k[i] <= 3)) i--;
  return i;
}
function taEvents(ana, prova) {
  if (colBox(prova.tipo)) return taEventsDj(ana);
  const R = ana.rows, n = R.length, fps = ana.fps, s = ana.cmPx || 0.33, ev = { ini: null, stc: null, att: null, amm: null };
  const ty = R.map(r => r.ty), hy = R.map(r => r.hy), first = Math.round(0.5 * fps);
  const g0 = taMed(ty.slice(0, first)) ?? taMed(ty);
  const up = (i, g) => ty[i] == null || g == null ? null : (g - ty[i]) * s;
  let best = null, run = null; // tratto in aria con l'anca più alta
  for (let i = 0; i <= n; i++) {
    const v = i < n ? up(i, g0) : null;
    if (v != null && v >= 6) { if (!run) run = [i, i]; else run[1] = i; }
    else if (run) { if (run[1] - run[0] >= 2 && (!best || taAlto(R, run) < taAlto(R, best))) best = run; run = null; }
  }
  ana.warn = null;
  if (best) {
    let j = best[0], a = best[1];
    if (ana.pie) {
      let m = j; for (let i = j; i <= a; i++) if (ty[i] != null && hy[i] != null && (hy[m] == null || hy[i] < hy[m])) m = i; // anca più alta
      const giu = i => [ty[i], ty[i + 1], ty[i + 2]].reduce((g, v) => v == null ? g : Math.max(g ?? v, v), null); // punto più basso nei 3 frame da i
      const terra = (i, da, cm) => { const h = up(i, g0), g = giu(da); return h != null && g != null && h <= up(m, g0) / 2 && (g - ty[i]) * s <= cm; };
      j = a = m; while (j > 0 && !terra(j - 1, j - 4, 1)) j--;
      while (a < n && !terra(a, a + 1, 2)) a++;
    } else {
      while (j > 0 && (up(j - 1, g0) ?? 0) > 2.5) j--;
      let a0 = a; while (a0 < n && !(up(a0, g0) != null && up(a0, g0) <= 4)) a0++;
      const g1 = a0 < n ? taMed(ty.slice(a0, a0 + Math.round(0.3 * fps))) : g0;
      while (a < n && !(up(a, g1) != null && up(a, g1) <= 2.5)) a++;
    }
    if (j > 0 && a - j <= 0.9 * fps) { ev.stc = j; if (a < n) ev.att = a; } // oltre 0,9 s non è un volo
  }
  if (ev.stc != null) {
    const kOk = i => i == null || R[i].k == null || R[i].k >= 140;
    if (!kOk(ev.stc) || !kOk(ev.att)) ana.warn = "Stacco/atterraggio da controllare (ginocchio piegato)";
  } else ana.warn = "Volo non trovato: segna stacco e atterraggio a mano";
  if (!conAng(prova.tipo)) ev.ini = taInizio(ana, ev.stc);
  else if (ev.stc != null) { // SJ: risalendo dallo stacco finché l'anca sale ad almeno 0,25 cm per frame (15 cm/s)
    const vel = j => hy[j - 1] == null || hy[j + 1] == null ? null : (hy[j - 1] - hy[j + 1]) / 2 * s;
    let i0 = ev.stc; while (i0 > 1 && (vel(i0 - 1) ?? 0) > 0.25) i0--;
    ev.ini = i0;
  }
  if (ev.att != null) {
    let m = ev.att; const end = Math.min(n - 1, ev.att + Math.round(fps));
    for (let i = ev.att; i <= end; i++) if (hy[i] != null && (hy[m] == null || hy[i] > hy[m])) m = i;
    ev.amm = m;
  }
  return ev;
}
// Suolo in px quando all'inizio l'atleta è sul box: il livello più basso a cui il punto torna a fermarsi (mediana entro 4 cm dal 95° percentile)
function taSuolo(ana, y) {
  const v = y.filter(x => x != null).sort((a, b) => a - b); if (!v.length) return null;
  const top = v[Math.floor(0.95 * (v.length - 1))]; return taMed(v.filter(x => x >= top - 4 / (ana.cmPx || 0.33)));
}
// Eventi del drop jump. In aria = punta oltre 2,5 cm sulle pedane (sicuro se arriva a 6 cm): prima box e caduta, poi contatto breve, poi il salto.
// Tra le coppie "in aria, contatto ≤0,8 s, in aria 0,15-0,9 s" vale quella col salto più alto dell'anca.
function taAria(ana) {
  const R = ana.rows, n = R.length, s = ana.cmPx || 0.33, g0 = taSuolo(ana, R.map(r => r.ty)), up = i => R[i].ty == null || g0 == null ? null : (g0 - R[i].ty) * s;
  const air = []; // [primo, ultimo] frame oltre 2,5 cm con almeno 3 frame oltre 6
  for (let i = 0; i < n; i++) {
    if (!((up(i) ?? 0) > 2.5)) continue;
    let j = i, alti = 0; while (j < n && (up(j) == null || up(j) > 2.5)) { if (up(j) >= 6) alti++; j++; }
    if (alti >= 3) air.push([taStacco(ana, i), j - 1]); i = j;
  }
  return air;
}
const taAlto = (R, [a, b]) => { let m = null; for (let i = a; i <= b; i++) if (R[i].hy != null) m = m == null ? R[i].hy : Math.min(m, R[i].hy); return m ?? Infinity; }; // anca più alta nel tratto [a, b], in px: più piccolo = più alto
const taBasso = (R, a, b) => { let m = a; for (let i = a; i <= b; i++) if (R[i].hy != null && (R[m].hy == null || R[i].hy > R[m].hy)) m = i; return m; }; // anca più bassa tra a e b
const taDubbio = (R, ev) => [ev.stc, ev.att].some(i => R[i].k != null && R[i].k < 140) ? "Stacco/atterraggio da controllare (ginocchio piegato)" : null;
function taEventsDj(ana) {
  const R = ana.rows, n = R.length, fps = ana.fps, ev = { con: null, ini: null, stc: null, att: null, amm: null }, air = taAria(ana);
  let best = null;
  for (let q = 1; q < air.length; q++) {
    const [a, b] = air[q], gap = (a - air[q - 1][1] - 1) / fps, volo = (b - a + 1) / fps;
    if (b < n - 1 && gap > 0.05 && gap <= 0.8 && volo >= 0.15 && volo <= 0.9 && (!best || taAlto(R, air[q]) < taAlto(R, best.v))) best = { v: air[q], c: air[q - 1][1] + 1 };
  }
  ana.warn = null;
  if (!best) { ana.warn = "Contatto e salto non trovati: segna gli eventi a mano"; return ev; }
  ev.con = best.c; ev.stc = best.v[0]; ev.att = best.v[1] + 1;
  ev.ini = taBasso(R, ev.con, ev.stc); ev.amm = taBasso(R, ev.att, Math.min(n - 1, ev.att + Math.round(fps)));
  ana.warn = taDubbio(R, ev);
  return ev;
}
// Rimbalzi: la serie più lunga di voli separati da contatti ≤0,6 s. Il primo volo è il CMJ, ogni contatto seguente apre un rimbalzo.
// ana.rim = [{ev, auto}], ana.sel = rimbalzo mostrato (all'inizio il più alto); ana.ev è l'oggetto di quel rimbalzo, quindi le correzioni a mano restano lì.
function taRimbalzi(ana) {
  const R = ana.rows, n = R.length, fps = ana.fps, air = taAria(ana).filter(([a, b]) => a > 0 && b < n - 1 && (b - a + 1) / fps >= 0.15 && (b - a + 1) / fps <= 0.9);
  let best = [], run = [];
  for (const v of air) { const gap = run.length ? (v[0] - run[run.length - 1][1] - 1) / fps : 9; if (gap > 0.6) run = [v]; else run.push(v); if (run.length > best.length) best = run.slice(); }
  ana.rim = best.slice(1).map(([a, b], i) => {
    const con = best[i][1] + 1, att = b + 1, fine = i + 2 < best.length ? best[i + 2][0] - 1 : Math.min(n - 1, att + Math.round(fps));
    const ev = { con, ini: taBasso(R, con, a), stc: a, att, amm: taBasso(R, att, Math.max(att, fine)) };
    return { ev, auto: { ...ev } };
  });
  const h = ana.rim.map(r => r.ev.att - r.ev.stc);
  taRimSel(ana, h.length ? h.indexOf(Math.max(...h)) : null);
}
function taRimSel(ana, i) {
  const r = ana.rim[i]; ana.sel = r ? i : null;
  ana.ev = r ? r.ev : { con: null, ini: null, stc: null, att: null, amm: null }; ana.auto = r ? r.auto : { ...ana.ev };
  ana.warn = r ? taDubbio(ana.rows, r.ev) : "Rimbalzi non trovati: segna gli eventi a mano"; ana.res = taResults(ana);
}
function taResults(ana) {
  const R = ana.rows, e = ana.ev, t = i => i == null ? null : R[i].t;
  const volo = e.stc != null && e.att != null ? t(e.att) - t(e.stc) : null;
  let kMin = null;
  if (e.att != null && e.amm != null) for (let i = e.att; i <= e.amm; i++) if (R[i].k != null) kMin = kMin == null ? R[i].k : Math.min(kMin, R[i].k);
  return {
    volo_ms: volo == null ? null : Math.round(volo * 1000),
    altezza_cm: volo == null ? null : Math.round(G * volo * volo / 8 * 1000) / 10,
    spinta_ms: e.ini != null && e.stc != null ? Math.round((t(e.stc) - t(e.ini)) * 1000) : null,
    ammort_ms: e.att != null && e.amm != null ? Math.round((t(e.amm) - t(e.att)) * 1000) : null,
    ginocchio_min_amm: kMin,
  };
}
// Esito (53.2): lo decide l'analisi del video, non la camera dal vivo (il ginocchio dal vivo è rumoroso).
// Valida = volo trovato e (SJ) l'anca non scende di 1 cm o più nei 0,3 s prima della spinta. L'esito dal vivo resta in live_valida / live_motivo.
function taEsito(p) {
  const a = p.ana; if (!a?.ev) return;
  if (!("live_valida" in p)) { p.live_valida = p.valida; p.live_motivo = p.motivo ?? null; }
  let ok = true, mot = null;
  if (a.ev.stc == null || a.ev.att == null) { ok = false; mot = "Volo non trovato nel video"; }
  else if (conAng(p.tipo)) { const c = taCm(a); if (c && c.cm >= 1) { ok = false; mot = `Contromovimento: l'anca scende di ${String(c.cm).replace(".", ",")} cm prima della spinta`; } }
  p.valida = ok; p.motivo = mot;
}
// Regole che lavorano sulle curve (54.9: inizio del CMJ, contromovimento dell'SJ; 54.10: volo dei salti singoli). Le prove analizzate prima si correggono
// quando si leggono, senza rileggere il video. In una prova corretta a mano stacco e atterraggio restano quelli, così l'altezza già letta non cambia.
const TA_REGOLE = 2;
const taMano = a => !!a?.auto && Object.keys(a.auto).some(k => a.ev[k] !== a.auto[k]); // almeno un evento spostato a mano
function taIniCmj(p) {
  const a = p.ana; if (conAng(p.tipo) || conCon(p.tipo) || a.ev.ini !== a.auto?.ini) return;
  a.ev.ini = a.auto.ini = taInizio(a, a.ev.stc);
}
function taRegole(p) {
  const a = p?.ana; if (!a?.ev || !taFatta(p) || a.reg === TA_REGOLE) return p;
  if (taMano(a)) taIniCmj(p); else if (!conCon(p.tipo)) { a.ev = taEvents(a, p); a.auto = { ...a.ev }; }
  a.res = taResults(a); a.reg = TA_REGOLE; taEsito(p); return p;
}
async function taSaveAna(prova) {
  const ana = prova.ana; tgRighe.delete(prova.client_id);
  await tdbTx("readwrite", st => { const g = st.get(prova.client_id); g.onsuccess = () => { if (g.result) { Object.assign(g.result, { ana, tibia_cm: prova.tibia_cm ?? null, femore_cm: prova.femore_cm ?? null, valida: prova.valida, motivo: prova.motivo, live_valida: prova.live_valida, live_motivo: prova.live_motivo }); st.put(g.result); } }; });
}
const taMis = p => (p.tibia_cm ? `tibia ${cm1(p.tibia_cm)} cm` : "tibia non misurata") + (p.femore_cm ? ` · femore ${cm1(p.femore_cm)} cm` : p.arto_cm ? ` · arto ${cm1(p.arto_cm)} cm` : ""); // misure usate nella prova
function taHeadRender(prova) {
  const dt = new Date(prova.ts);
  document.getElementById("taHead").innerHTML = `<div class="who"><b>${esc(prova.atleta)}</b><span>${tipoLungo(prova.tipo, prova.ang_obiettivo, prova.box_cm)} · ${latoTxt(prova.tipo, prova.lato)}</span></div>` +
    `<div class="meta">${dt.toLocaleDateString("it-IT", { day: "2-digit", month: "long", year: "numeric" })} · ${dt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}<br>${taMis(prova)}</div>`;
}

// Giorno mostrato nell'elenco delle prove (53.1): oggi di base, menu con tutti i giorni dell'atleta che hanno prove
let taDay = new Date().toDateString(), taDays = [];
async function taList() {
  const all = taAth ? await tdbTx("readonly", st => st.index("atleta").getAll(taAth.id)).catch(() => []) : [];
  const cnt = {}; for (const p of all || []) { const d = new Date(p.ts).toDateString(); cnt[d] = (cnt[d] || 0) + 1; }
  taDays = Object.keys(cnt).sort((a, b) => new Date(b) - new Date(a)).map(d => [d, cnt[d]]);
  return (all || []).filter(p => new Date(p.ts).toDateString() === taDay).map(taRegole).sort((a, b) => a.ts < b.ts ? -1 : 1);
}
async function taRenderList(sel) {
  const list = await taList(), box = document.getElementById("taList");
  box.innerHTML = "";
  const oggi = new Date().toDateString(), days = taDays.some(([d]) => d === oggi) ? taDays : [[oggi, 0], ...taDays];
  const dsel = document.createElement("select"); dsel.className = "taDay";
  dsel.innerHTML = days.map(([d, n]) => `<option value="${d}"${d === taDay ? " selected" : ""}>${d === oggi ? "Oggi" : new Date(d).toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short", year: "2-digit" })} · ${n} ${n === 1 ? "prova" : "prove"}</option>`).join("");
  dsel.addEventListener("change", async () => { taDay = dsel.value; const l = await taRenderList(null); if (l.length) taLoad(l[l.length - 1].client_id); });
  box.appendChild(dsel);
  if (!list.length) { box.insertAdjacentHTML("beforeend", `<p class='taEmpty'>Nessuna prova ${taDay === oggi ? "oggi" : "in questo giorno"}</p>`); return list; }
  list.forEach((p, i) => {
    const b = document.createElement("button");
    const h = p.ana?.res?.altezza_cm, nr = p.ana?.rim?.length;
    b.className = "taItem" + (p.client_id === sel ? " on" : "") + (p.scartata ? " scart" : "");
    b.innerHTML = `<b>${i + 1}</b><span>${new Date(p.ts).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })} · ${tipoTxt(p.tipo, p.ang_obiettivo)}${unaGamba(p.tipo) ? " " + p.lato.toLowerCase() : ""}<small>${p.scartata ? "scartata" : ""}${nr ? (p.scartata ? " · " : "") + nr + " rimbalzi" : h != null ? (p.scartata ? " · " : "") + String(h).replace(".", ",") + " cm" : ""}</small></span>`;
    b.addEventListener("click", () => taLoad(p.client_id));
    box.appendChild(b);
  });
  return list;
}
function taTibia(prova) { // prova fatta prima di avere la tibia: si usa quella misurata dopo
  const pr = loadProfiles()[prova.atleta_id] || {}; if (prova.tibia_cm != null || !pr.tibiaCm) return;
  prova.tibia_cm = pr.tibiaCm; prova.femore_cm = pr.femoreCm ?? null;
  const sh = prova.ana?.rows && !prova.ana.cmPx ? taMed(prova.ana.rows.map(r => r.sh)) : null; if (sh) prova.ana.cmPx = pr.tibiaCm / sh;
}
const taFatta = p => !!p.ana?.rows && p.ana.v === TA_V && (p.tipo !== "CMJBL" || !!p.ana.br); // CMJ braccia libere analizzati prima della 54.12: mancano le braccia
async function taCalcola(prova, opt) { // analisi completa di una prova: curve, eventi, risultati, salvataggio
  const ana = await taAnalyze(prova, opt), old = prova.ana?.rows?.length === ana.rows.length ? prova.ana : null;
  // prova corretta a mano: dopo una rianalisi restano gli eventi di prima, così l'altezza già letta non cambia
  const tieni = (r, o) => { if (taMano(o)) { Object.assign(r.ev, o.ev); Object.assign(r.auto, o.auto); } };
  if (aRimbalzi(prova.tipo)) { taRimbalzi(ana); if (old?.rim?.length === ana.rim.length) ana.rim.forEach((r, i) => tieni(r, old.rim[i])); }
  else { ana.ev = taEvents(ana, prova); ana.auto = { ...ana.ev }; tieni(ana, old); }
  prova.ana = ana; taRegole(prova); await taSaveAna(prova);
}
async function taLoad(id) {
  taStop();
  const list = await taRenderList(id), prova = list.find(p => p.client_id === id);
  if (!prova) return;
  taCur = prova;
  $("taTitle").textContent = "Report salto"; $("taExp").disabled = $("taPdf").disabled = false;
  taTibia(prova);
  taHeadRender(prova);
  const busy = document.getElementById("taBusy");
  $("taRim").classList.add("hidden");
  for (const id of ["taRes", "taTabBox", "taEv", "taRimBox"]) { const el = document.getElementById(id); el.innerHTML = ""; el._h = null; }
  if (!prova.video) { busy.textContent = "Questa prova non ha il video"; busy.classList.remove("hidden"); return; }
  busy.textContent = "Apro il video…"; busy.classList.remove("hidden");
  try {
    await taVideo(prova);
    if (taCur !== prova) return; // intanto si è aperta un'altra prova
    if (!taFatta(prova)) { // prova mai analizzata o analizzata con la versione vecchia
      if (!landmarker) { busy.textContent = "Carico il modello…"; await loadModel(); }
      taFg = true; try { await taCalcola(prova); } finally { taFg = false; }
      taRenderList(id);
    }
    taHeadRender(prova);
  } catch (e) { if (taCur === prova) busy.textContent = `Errore: ${e.message || e}`; return; }
  if (taCur !== prova) return;
  busy.classList.add("hidden");
  taSlider.max = prova.ana.rows.length - 1;
  taSel = "stc";
  await taGo(prova.ana.ev.stc ?? 0);
}
// Sagoma del piede nel fotogramma: S.P = [x, y, quanto segue la piega delle dita] dal centro della scarpa, q = [x, y, rotazione, piega] (stessi conti di piede.js)
function taSagoma(S, q) {
  const c = Math.cos(q[2]), s = Math.sin(q[2]), [hx, hy] = S.h;
  return S.P.map(([x, y, b]) => { const g = -q[3] * b * S.dir, k = Math.cos(g), z = Math.sin(g), X = hx + k * (x - hx) - z * (y - hy), Y = hy + z * (x - hx) + k * (y - hy); return [q[0] + c * X - s * Y, q[1] + s * X + c * Y]; });
}
function taBarra() { // fasi del salto colorate sulla barra del tempo, centrate sul cursore di 24 px
  const n = Math.max(1, taCur.ana.rows.length - 1), x = i => `calc(12px + ${(i / n).toFixed(4)} * (100% - 24px))`, C = { Volo: "#e30613" };
  const s = taFasi(taCur.ana, taCur.tipo).map(([k, i, j]) => `linear-gradient(90deg, transparent ${x(i)}, ${C[k] || "rgba(255,255,255,.55)"} ${x(i)}, ${C[k] || "rgba(255,255,255,.55)"} calc(${x(j)} - 2px), transparent calc(${x(j)} - 2px))`).join(", ") || "none";
  if (taSlider._s !== s) { taSlider._s = s; taSlider.style.setProperty("--fasi", s); }
}
function taDraw() {
  const R = taCur.ana.rows[taIdx], S = taCur.ana.sag, u = taCanvas.height / 660;
  taCtx.drawImage(taVid, 0, 0, taCanvas.width, taCanvas.height);
  if (S && R?.q) strokeLine(taCtx, taSagoma(S, R.q), C_OK, 1.2 * u);
  if (R?.p) drawChain(taCtx, [R.p[0], R.p[1], R.p[2], R.m || R.p[3], R.p[5]], u, [C_FOOT, TA_SCURO.k, TA_SCURO.a, C_FOOT, TA_SCURO.k]); // piede = malleolo → punta (53.3), niente tallone
  const ev = evDi(taCur.tipo).find(([k]) => taCur.ana.ev[k] === taIdx);
  const f = v => v == null ? "--" : Math.round(v) + "°";
  const chip = (l, v, c = "") => `<span class="${c}"><small>${l}</small>${v}</span>`;
  document.getElementById("taTime").innerHTML = chip("frame", `${taIdx + 1} / ${taCur.ana.rows.length}`) + chip("tempo", R.t.toFixed(3).replace(".", ",") + " s") +
    chip("ginocchio", f(R.k), "k") + chip("caviglia", f(R.a), "a") + chip("anca", f(R.h), "h") + chip("tronco", f(R.tr), "t") + (ev ? chip("evento", ev[1], "ev") : "") + (R.x ? chip("punti", "stimati", "est") : "");
  taSlider.value = taIdx; taBarra();
  taRenderEv(); taGrafico(); ta3dDraw();
}
document.querySelector(".taSeg").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  for (const x of document.querySelectorAll(".taSeg button")) { x.classList.toggle("on", x === b); document.getElementById(x.dataset.c).classList.toggle("hidden", x !== b); }
  taGraf = b.dataset.c; $("taVals")._h = null; taGrafico();
});
const TA_Z = 1.2; // i grafici si disegnano ingranditi del 20%: testi leggibili con l'iPad sul supporto
const taCtx2 = c => { // canvas alla risoluzione dello schermo → [contesto, larghezza, altezza] in unità del disegno
  const k = (window.devicePixelRatio || 1) * TA_Z, W = c.clientWidth / TA_Z, H = c.clientHeight / TA_Z; if (!W || !H) return [];
  c.width = W * k; c.height = H * k; const g = c.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H); return [g, W, H];
};
const taAt = (c, e) => ((e.clientX - c.getBoundingClientRect().left) / TA_Z - c._geo.x0) / c._geo.pw; // tocco → posizione 0-1 sull'asse del tempo
// Omino 3D con i muscoli, frame per frame (54.12, omino3d.js): un corpo intero che prende dal video gli angoli di tronco, anca, ginocchio e caviglia del lato ripreso,
// l'altezza della punta e l'avanzamento. Con una sola camera di lato il resto NON è misurato: a due gambe l'altra gamba copia quella ripresa, a una gamba quella libera viene
// dai punti 3D del modello, le mani stanno sui fianchi (nel CMJ braccia libere il braccio ripreso muove tutti e due).
// Colori = muscoli del salto, più vivi quando il muscolo è accorciato dalla posizione; il polpaccio segue il lavoro del piede (ta3Polp). Non è un'attivazione misurata.
// Trascina = ruota; doppio tocco = torna alla vista iniziale.
const ta3 = { yaw: 0, pitch: 0.12, cv: null, mod: null, om: null, err: null, P: null };
const TA3_MUS = { DJ: { quad: 1, polp: 1, glut: .5 }, DJ1: { quad: 1, polp: 1, glut: .5 }, RJ: { polp: 1, quad: .5 } }, TA3_NOMI = { quad: "Quadricipiti", glut: "Glutei", fem: "Femorali", polp: "Polpacci" };
const ta3Mus = tipo => TA3_MUS[tipo] || { quad: 1, glut: 1, fem: .5, polp: .5 };
const ta3Nota = tipo => `Mosso dagli angoli del lato ripreso. ${unaGamba(tipo) ? "Gamba libera stimata" : "Altra gamba copiata"}, ${tipo === "CMJBL" ? "braccia dal lato ripreso" : "braccia non misurate"}. Colori = muscoli del salto, polpaccio acceso se il piede spinge o frena: non misurati.`;
function ta3Carica() { // three.js e omino si caricano solo quando si apre un report o la preparazione del test
  return ta3.mod ||= import(new URL(`./omino3d.js?v=${BUILD}`, import.meta.url).href).then(m => { ta3.om = new m.Omino(); ta3.m = m; ta3.err = null; }).catch(e => { ta3.mod = null; ta3.err = e; console.warn("omino 3D", e); });
}
// Polpaccio acceso quando il piede lavora a terra: tallone che si alza con l'avampiede in appoggio, caviglia che si apre (spinta) o che si chiude in fretta (arrivo).
// Spento a piede piatto e fermo e in volo. Si legge dal movimento del piede: non è un'attivazione misurata.
function ta3Polp(prova, pianta) { // pianta = gradi di punta in giù rispetto al piede piatto
  const a = prova.ana, R = a.rows, ss = (x, lo, hi) => { x = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return x * x * (3 - 2 * x); };
  const voli = (a.rim?.length ? a.rim.map(r => r.ev) : [a.ev]).filter(e => e?.stc != null && e.att != null), con = conCon(prova.tipo) ? (a.rim?.length ? a.rim[0].ev : a.ev)?.con ?? 0 : 0;
  const x = R.map((r, i) => {
    const p = R[i - 2], q = R[i + 2], v = p?.a != null && q?.a != null && q.t > p.t ? (q.a - p.a) / (q.t - p.t) : 0; // °/s, + = la caviglia si apre
    return Math.max(ss(pianta[i] ?? 0, 5, 22), ss(v, 80, 350), ss(-v, 100, 320));
  });
  return taSmooth(taSmooth(x)).map((v, i) => i < con || voli.some(e => i > e.stc + 1 && i < e.att) ? 0 : voli.some(e => i === e.stc + 1) ? v * .5 : v); // in volo spento
}
function ta3Pose(prova) { // una posa per ogni frame, calcolate una volta sola per prova
  const a = prova.ana, key = [a.cmPx, prova.tibia_cm, prova.femore_cm, prova.tipo].join();
  if (ta3.P?.a === a && ta3.P.key === key) return ta3.P;
  const R = a.rows, G = 180 / Math.PI, cm = a.cmPx || 0.3, uno = unaGamba(prova.tipo), dj = conCon(prova.tipo), M = ta3.m, first = R.slice(0, Math.round(0.5 * a.fps));
  const gT = dj ? taSuolo(a, R.map(r => r.ty)) : taMed(first.map(r => r.ty)), gH = dj ? taSuolo(a, R.map(taTallone)) : taMed(first.map(taTallone));
  const gamba = prova.tibia_cm ? prova.tibia_cm + (prova.femore_cm || prova.tibia_cm * M.GAMBA / 0.4107 - prova.tibia_cm) : 100 * M.GAMBA, f = M.GAMBA / gamba; // metri della figura per ogni cm dell'atleta
  const dir = (taMed(R.map(r => r.p?.[4] && r.p[5] ? r.p[5][0] - r.p[4][0] : null)) ?? 1) < 0 ? -1 : 1, rif = dir > 0 ? "R" : "L"; // guarda a destra nel video = si vede la sua gamba destra
  const ult = {}, val = (k, v, d) => v == null ? ult[k] ?? d : ult[k] = v, up = (g, y) => y == null || g == null ? null : (g - y) * cm; // dato mancante = resta l'ultimo
  const terra = up(gT, 0) == null ? [] : R.filter(r => up(gT, r.ty) < 1.5 && r.ty != null && taTallone(r) != null && up(gH, taTallone(r)) < 1.5);
  const cosc = r => r.h == null || r.tr == null ? null : 180 - r.h - r.tr, pianta = r => cosc(r) == null || r.k == null || r.a == null ? null : r.a - 90 - cosc(r) + 180 - r.k; // malleolo → punta sotto l'orizzontale
  const b0 = taMed(terra.map(pianta)) ?? M.PIEDE0, x0 = taMed(first.map(r => (r.p?.[5] || r.p?.[1])?.[0])) ?? 0, hy0 = taMed(first.map(r => r.hy));
  const pie = taSmooth(taHampel(R.map(pianta), 3, 6)); // un fotogramma sbagliato non fa scattare il piede
  const polp = ta3Polp(prova, pie.map(q => q == null ? null : q - b0));
  const O = R.map((r, i) => {
    const tr = val("tr", r.tr, 5), cos = val("cos", cosc(r), 0), gin = val("k", r.k, 175), tU = up(gT, r.ty), hU = up(gH, taTallone(r));
    const su = Math.max(0, val("su", tU ?? up(hy0, r.hy), 0)), q = pie[i], piatto = tU == null || hU == null || tU > 2.5 ? 1 : Math.max(0, Math.min(1, (hU - 0.8) / 1.7)); // tutto il piede a terra = pianta parallela al suolo
    const C = { cos, gin, pie: Math.max(-35, Math.min(75, val("pie", q == null ? null : (q - b0) * piatto, 0))) }; let L = C;
    if (uno) { // gamba libera: dai punti 3D del modello (anca, ginocchio, caviglia, tallone, punta)
      const w = r.w, d = (i, j) => [(w[3 * j] - w[3 * i]) * dir, w[3 * j + 1] - w[3 * i + 1]], av = v => Math.atan2(v[0], v[1]) * G;
      if (w) { const t = av(d(5, 6)), s = av(d(6, 7)), p = d(8, 9); ult.lib = { cos: t, gin: 180 - Math.max(0, Math.min(150, t - s)), pie: Math.max(-35, Math.min(75, Math.atan2(p[1], p[0]) * G)) }; }
      L = ult.lib || C;
    }
    C.polp = polp[i]; if (L !== C) L = { ...L, polp: 0 };
    let br = null;
    if (prova.tipo === "CMJBL") { if (r.b) { const g = v => ((v + 90) % 360 + 360) % 360 - 90, o = g(Math.atan2(r.b[0] * dir, r.b[1]) * G), e = g(Math.atan2(r.b[2] * dir, r.b[3]) * G); ult.br = [o, Math.max(-90, Math.min(145, ((e - o + 180) % 360 + 360) % 360 - 180))]; } br = ult.br || [5, 15]; }
    return { tr, L: rif === "L" ? C : L, R: rif === "R" ? C : L, su: su * f, z: (val("x", (r.p?.[5] || r.p?.[1])?.[0], x0) - x0) * dir * cm * f, br, rif };
  });
  let alto = 0, z0 = 9, z1 = -9; for (const o of O) { const q = M.ingombro(o); alto = Math.max(alto, q.alto); z0 = Math.min(z0, q.z0); z1 = Math.max(z1, q.z1); } // inquadratura fissa su tutto il salto
  return ta3.P = { a, key, O, gT, dir, rif: uno ? rif : "", ing: { y: (alto - .06) / 2, z: (z0 + z1) / 2, alto: alto + .22, largo: Math.max(.9, z1 - z0 + .2) } };
}
function ta3dDraw(out) { // out = {c, W, H, k}: disegna su un altro canvas (PDF) invece che nel riquadro
  const box = document.getElementById("ta3d"), a = taCur?.ana; if (!box || !a?.rows) return;
  if (!out && !ta3.cv) {
    box.innerHTML = '<canvas id="ta3dCv"></canvas>'; ta3.cv = box.firstChild;
    let drag = null;
    ta3.cv.addEventListener("pointerdown", e => { drag = [e.clientX, e.clientY, ta3.yaw, ta3.pitch]; ta3.cv.setPointerCapture(e.pointerId); });
    ta3.cv.addEventListener("pointermove", e => { if (!drag) return; ta3.yaw = drag[2] + (e.clientX - drag[0]) * 0.01; ta3.pitch = Math.max(-0.05, Math.min(1.3, drag[3] + (e.clientY - drag[1]) * 0.01)); if (!ta3.raf) ta3.raf = requestAnimationFrame(() => { ta3.raf = 0; ta3dDraw(); }); });
    ta3.cv.addEventListener("pointerup", () => drag = null); ta3.cv.addEventListener("pointercancel", () => drag = null);
    ta3.cv.addEventListener("dblclick", () => { ta3.yaw = 0; ta3.pitch = 0.12; ta3dDraw(); });
  }
  const c = out ? out.c : ta3.cv, dpr = out ? out.k : (window.devicePixelRatio || 1) * TA_Z, W = out ? out.W : box.clientWidth / TA_Z, H = out ? out.H : box.clientHeight / TA_Z;
  if (!W || !H) return;
  const pw = Math.round(W * dpr), ph = Math.round(H * dpr); if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const font = (px, w = 400) => g.font = `${w} ${px}px ${FONT}`, dice = s => { font(12); g.fillStyle = "#8b8d94"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, W / 2, H / 2); };
  if (!ta3.om) { dice(ta3.err ? "Omino 3D non disponibile" : "Carico l'omino 3D…"); if (!ta3.err && !out) ta3Carica().then(() => { if (taOpen && taCur?.ana) ta3dDraw(); }); return; }
  const P = ta3Pose(taCur), o = P.O[taIdx], mus = ta3Mus(taCur.tipo); if (!o) return;
  ta3.om.muscoli(mus, P.rif); ta3.om.attrezzi(null); ta3.om.griglia.visible = ta3.om.luce.visible = !out; // nel PDF solo la figura, sulla testata scura
  const q = ta3.om.disegna(o, P.ing, { az: -P.dir * 1.05 - ta3.yaw, el: ta3.pitch }, pw, ph); // di tre quarti, dal lato della camera
  if (!q) return dice("Omino 3D in pausa: riapri la prova");
  g.drawImage(ta3.om.cv, 0, 0, W, H);
  // pillole accanto alle articolazioni (nel PDF gli angoli sono già scritti sotto)
  const r = a.rows[taIdx], XY = p => [p[0] * W, p[1] * H], lx = P.dir > 0 ? 26 : -26, pill = (p, txt, col) => {
    font(11, 500); const tw = g.measureText(txt).width + 20, x = Math.max(6, Math.min(W - tw - 6, p[0] + lx - (lx < 0 ? tw : 0))), y = Math.max(6, Math.min(H - (out ? 24 : 46), p[1] - 9));
    g.fillStyle = "rgba(20,21,24,.85)"; g.beginPath(); g.roundRect(x, y, tw, 18, 9); g.fill();
    g.fillStyle = col; g.beginPath(); g.arc(x + 7, y + 9, 3, 0, 2 * Math.PI); g.fill();
    g.fillStyle = "#f2f2f7"; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(txt, x + 13, y + 9.5);
  };
  if (r.k != null && !out) pill(XY(q.gin), `gin ${Math.round(r.k)}°`, TA_SCURO.k);
  if (r.a != null && !out) pill(XY(q.cav), `cav ${Math.round(r.a)}°`, TA_SCURO.a);
  const su = r.ty != null && P.gT != null ? (P.gT - r.ty) * (a.cmPx || 0.3) : null;
  if (su != null && su >= 2.5) { const p = XY(q.punta); pill([p[0], p[1] + 20], `punta su ${Math.round(su)} cm`, "#f5f5f7"); }
  if (out) return;
  font(13, 500); g.fillStyle = "#f2f2f7"; g.textAlign = "left"; g.textBaseline = "top"; g.fillText("Omino 3D", 14, 12);
  font(11); let y = 34; for (const k in mus) { g.globalAlpha = k === "polp" ? .3 + .7 * o[o.rif].polp : 1; g.fillStyle = ta3.m.COL[k]; g.beginPath(); g.arc(18, y + 6, 3.5, 0, 2 * Math.PI); g.fill(); g.globalAlpha = 1; g.fillStyle = "#c9cad0"; g.fillText(TA3_NOMI[k], 28, y); y += 17; }
  font(10); g.fillStyle = "#8b8d94"; g.textBaseline = "bottom";
  g.fillText("Trascina per ruotare, due tocchi per tornare", 14, H - 10);
}
// Grafici del report (54.13): stessi disegni per la pagina (scuro) e per il PDF (chiaro). Colori = muscoli dell'omino: ginocchio arancio (quadricipiti), caviglia viola (polpacci), anca rosa (glutei).
// Ogni disegno riceve [contesto, larghezza, altezza, opzioni { a, tipo, idx = frame mostrato (null = nessun cursore), th = tema }] e restituisce la geometria per i tocchi.
const TA_SCURO = { k: "#ff8a3d", a: "#8f97ff", h: "#ff7ab8", ink: "#f5f5f7", mut: "#9a9eab", lin: "rgba(255,255,255,.07)", fascia: "rgba(255,255,255,.045)", bordo: "#14161b", rif: "rgba(255,255,255,.6)", ko: "#ff453a", alone: 1 };
const TA_CHIARO = { k: "#f0690f", a: "#5a62ee", h: "#e23f88", ink: "#0b0c0f", mut: "#6b7280", lin: "rgba(11,12,15,.08)", fascia: "rgba(11,12,15,.045)", bordo: "#ffffff", rif: "rgba(11,12,15,.5)", ko: "#d92d20", alone: 0 };
const taV = (v, d = 1) => v == null ? "--" : v.toFixed(d).replace(".", ",").replace("-", "−"), taGr = v => v == null ? "--" : `${Math.round(v)}°`;
const taFont = (g, px, w = 400) => { g.font = `${w} ${px}px ${FONT}`; };
function taFasi(a, tipo) { // [nome, da, a, ms]: con un contatto prima della spinta i ms sono solo quelli del volo (il contatto si legge dalle pedane)
  const e = a.ev, r = a.res || {}, dj = conCon(tipo);
  return [...(dj ? [["Appoggio", e.con, e.ini, null]] : []), ["Spinta", e.ini, e.stc, dj ? null : r.spinta_ms], ["Volo", e.stc, e.att, r.volo_ms], ["Ammort.", e.att, e.amm, dj ? null : r.ammort_ms]].filter(f => f[1] != null && f[2] > f[1]);
}
function taCurva(g, P) { // curva morbida per i punti
  g.moveTo(...P[0]); for (let k = 1; k < P.length - 1; k++) g.quadraticCurveTo(P[k][0], P[k][1], (P[k][0] + P[k + 1][0]) / 2, (P[k][1] + P[k + 1][1]) / 2);
  if (P.length > 1) g.lineTo(...P[P.length - 1]);
}
function taLuce(g, P, col, y0, y1, th, w = 4) { // curva spessa con la sfumatura sotto
  if (P.length < 2) return;
  const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, col + (th.alone ? "4d" : "33")); gr.addColorStop(1, col + "00");
  g.beginPath(); taCurva(g, P); g.lineTo(P[P.length - 1][0], y1); g.lineTo(P[0][0], y1); g.closePath(); g.fillStyle = gr; g.fill();
  g.lineCap = g.lineJoin = "round"; g.strokeStyle = col; g.lineWidth = w; if (th.alone) { g.shadowColor = col + "73"; g.shadowBlur = 10; }
  g.beginPath(); taCurva(g, P); g.stroke(); g.shadowBlur = 0;
}
function taPunto(g, x, y, col, th) { // punto con alone
  g.beginPath(); g.arc(x, y, 10, 0, 2 * Math.PI); g.fillStyle = col + "40"; g.fill();
  g.beginPath(); g.arc(x, y, 5, 0, 2 * Math.PI); g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = th.bordo; g.stroke();
}
function taEtich(g, t, x, y, col, th, x0, x1, px = 13) { // valore accanto al punto, sempre dentro il grafico
  taFont(g, px, 500); const w = g.measureText(t).width, X = Math.max(x0, Math.min(x1 - w, x));
  g.lineJoin = "round"; g.lineWidth = 4; g.strokeStyle = th.bordo; g.textAlign = "left"; g.textBaseline = "middle"; g.strokeText(t, X, y); g.fillStyle = col; g.fillText(t, X, y);
}
function taScala(g, x0, x1, Y, lo, hi, u, th) { // poche righe piene, numeri a sinistra
  const s = hi - lo, p = s > 100 ? 40 : s > 45 ? 20 : 10; taFont(g, 10.5); g.textAlign = "right"; g.textBaseline = "middle"; g.lineWidth = 1;
  for (let v = Math.ceil(lo / p) * p; v <= hi; v += p) { g.strokeStyle = th.lin; g.beginPath(); g.moveTo(x0, Y(v)); g.lineTo(x1, Y(v)); g.stroke(); g.fillStyle = th.mut; g.fillText(String(v).replace("-", "−") + u, x0 - 8, Y(v)); }
}
function taFasce(g, F, X, y0, y1, th) { // fasi del salto come fasce, nome e durata in alto
  for (const [n, i, j, ms] of F) {
    const x = X(i) + 1, w = X(j) - X(i) - 2, m = x + w / 2; if (w < 2) continue;
    g.fillStyle = th.fascia; g.beginPath(); g.roundRect(x, y0, w, y1 - y0, 8); g.fill();
    taFont(g, 10.5, 500); g.textAlign = "center"; g.textBaseline = "middle"; const ok = g.measureText(n).width <= w + 4;
    g.fillStyle = th.ink; g.fillText(ok ? n : n[0], m, y0 + 13); if (ms != null && ok) { taFont(g, 10.5); g.fillStyle = th.mut; g.fillText(`${ms} ms`, m, y0 + 28); }
  }
}
function taCursore(g, x, y0, y1, th) { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, th.rif); gr.addColorStop(1, "rgba(128,128,128,0)"); g.strokeStyle = gr; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
function taMinMax(R, w0, w1, K) { let lo = 1e9, hi = -1e9; for (let i = w0; i <= w1; i++) for (const k of K) { const v = R[i]?.[k]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } return hi < lo ? null : [Math.floor((lo - 6) / 10) * 10, Math.ceil((hi + 6) / 10) * 10]; }
const taTratto = (R, w0, w1, k, X, Y) => { const P = []; for (let i = w0; i <= w1; i++) if (R[i]?.[k] != null) P.push([X(i), Y(R[i][k])]); return P; };
// Angoli: ginocchio e caviglia attorno al salto, con le fasi; sotto, la prova intera in piccolo
function taDisAngoli(g, W, H, { a, tipo, idx, th }) {
  const R = a.rows, n = R.length, F = taFasi(a, tipo), f = s => Math.round(s * a.fps);
  const w0 = F.length ? Math.max(0, F[0][1] - f(0.35)) : 0, w1 = F.length ? Math.min(n - 1, F[F.length - 1][2] + f(0.4)) : n - 1;
  const mm = taMinMax(R, w0, w1, ["k", "a"]); if (!mm) return null;
  const mini = idx != null && F.length ? 34 : 0, L = 42, x1 = W - 12, T = 8, B = H - 22 - mini, [lo, hi] = mm, y0 = T + 42;
  const X = i => L + (x1 - L) * (i - w0) / Math.max(1, w1 - w0), Y = v => y0 + (B - y0) * (1 - (v - lo) / (hi - lo));
  taFasce(g, F, X, T, B, th); taScala(g, L, x1, Y, lo, hi, "°", th);
  for (const k of ["k", "a"]) taLuce(g, taTratto(R, w0, w1, k, X, Y), th[k], y0, B, th);
  if (idx != null && idx >= w0 && idx <= w1) {
    const x = X(idx), v = [["k", R[idx].k], ["a", R[idx].a]].filter(q => q[1] != null); taCursore(g, x, T, B, th);
    for (const [k, z] of v) { taPunto(g, x, Y(z), th[k], th); taEtich(g, taGr(z), x + 14 > x1 - 30 ? x - 44 : x + 14, Y(z) + (Y(z) < y0 + 14 ? 14 : -14), th[k], th, L, x1); }
  }
  taFont(g, 10.5); g.fillStyle = th.mut; g.textBaseline = "top"; g.textAlign = "left"; g.fillText(`${taV(R[w0].t, 2)} s`, L, B + 6); g.textAlign = "right"; g.fillText(`${taV(R[w1].t, 2)} s`, x1, B + 6);
  if (mini) { // prova intera: tocco = vai a quel punto
    const my = H - 26, mh = 22, mX = i => L + (x1 - L) * i / Math.max(1, n - 1), all = taMinMax(R, 0, n - 1, ["k"]) || [0, 1], mY = v => my + 3 + (mh - 6) * (1 - (v - all[0]) / (all[1] - all[0]));
    g.fillStyle = th.fascia; g.beginPath(); g.roundRect(L, my, x1 - L, mh, 7); g.fill();
    g.fillStyle = th.lin; g.beginPath(); g.roundRect(mX(w0), my, mX(w1) - mX(w0), mh, 7); g.fill();
    const P = taTratto(R, 0, n - 1, "k", mX, mY); if (P.length > 1) { g.strokeStyle = th.k; g.globalAlpha = .75; g.lineWidth = 1.6; g.beginPath(); taCurva(g, P); g.stroke(); g.globalAlpha = 1; }
    g.fillStyle = th.ink; g.beginPath(); g.roundRect(mX(idx) - 1.25, my - 2, 2.5, mh + 4, 1.25); g.fill();
    taFont(g, 9.5); g.textAlign = "right"; g.textBaseline = "middle"; g.fillStyle = th.mut; g.fillText("tutto", L - 7, my + mh / 2);
  }
  return { x0: L, pw: x1 - L, w0, w1, mini: mini ? H - 32 : null, n };
}
// Trocantere (anca): spostamento verticale nel tempo, 0 = posizione all'inizio della spinta, + = in alto. Tratteggi = rette di regressione della salita
// (inizio → punto più alto) e della discesa (punto più alto → atterraggio), in m/s; X rossa = contromovimento prima della spinta (se ≥1 cm).
function taHipWin(a) { // finestra stretta: inizio −0,1 s … atterraggio +0,15 s
  const R = a.rows, e = a.ev, n = R.length, f = s => Math.round(s * a.fps);
  const i0 = e.con ?? e.ini ?? (e.stc != null ? e.stc - f(0.3) : 0), i1 = e.att != null ? e.att + f(0.15) : (e.amm ?? n - 1);
  return [Math.max(0, i0 - f(0.1)), Math.min(n - 1, i1)];
}
function taCm(a) { // SJ, contromovimento (miotatico) nei 0,3 s prima dell'inizio: discesa massima dell'anca (cm, hy cresce verso il basso) e calo del ginocchio (°)
  const R = a.rows, i = a.ev.ini, s = a.cmPx; if ("con" in a.ev || i == null || !s || R[i].hy == null) return null;
  let cm = 0, deg = 0, at = i, kMax = null;
  for (let j = Math.max(0, i - Math.round(0.3 * a.fps)); j <= i; j++) {
    if (R[j].hy != null && (R[i].hy - R[j].hy) * s > cm) { cm = (R[i].hy - R[j].hy) * s; at = j; }
    if (R[j].k != null) { kMax = kMax == null ? R[j].k : Math.max(kMax, R[j].k); deg = Math.max(deg, kMax - R[j].k); }
  }
  return { cm: Math.round(cm * 10) / 10, deg: Math.round(deg * 10) / 10, at };
}
function taFit(pts) { // retta ai minimi quadrati: y = q + p·x
  if (pts.length < 2) return null;
  const k = pts.length, sx = pts.reduce((s, p) => s + p[0], 0), sy = pts.reduce((s, p) => s + p[1], 0);
  const sxx = pts.reduce((s, p) => s + p[0] * p[0], 0), sxy = pts.reduce((s, p) => s + p[0] * p[1], 0), den = k * sxx - sx * sx;
  if (!den) return null;
  const p = (k * sxy - sx * sy) / den; return { p, q: (sy - p * sx) / k };
}
function taAnca(a, tipo) { // curva, rette e valori del trocantere
  const R = a.rows, e = a.ev, s = a.cmPx, cmj = !conAng(tipo) && !conCon(tipo), cmv = cmj ? null : taCm(a);
  const ib = e.ini != null && e.stc != null ? taBasso(R, e.ini, e.stc) : e.ini ?? e.stc; // da qui l'anca sale (nel CMJ all'inizio si è ancora in piedi)
  let [w0, w1] = taHipWin(a); if (cmv && cmv.cm >= 1) w0 = Math.max(0, Math.min(w0, cmv.at - 3));
  const ref = e.ini != null ? R[e.ini].hy : e.stc != null ? R[e.stc].hy : null; if (!s || ref == null) return null;
  const d = i => R[i]?.hy == null ? null : (ref - R[i].hy) * s; // cm
  const pts = []; for (let i = w0; i <= w1; i++) { const v = d(i); if (v != null) pts.push([i, v]); }
  if (pts.length < 2) return null;
  let pk = pts[0]; for (const p of pts) if (p[1] > pk[1]) pk = p;
  const rette = [], vals = [];
  for (const [da, al, nome] of [[ib, pk[0], "Salita"], [pk[0], e.att, "Discesa"]]) {
    if (da == null || al == null || al - da < 2) continue;
    const f = taFit(pts.filter(([i]) => i >= da && i <= al)); if (!f) continue;
    rette.push({ da, al, ...f }); vals.push(["h", nome, taV(f.p * a.fps / 100, 2), "m/s", ""]);
  }
  vals.push(["h", "Picco", taV(pk[1]), "cm", "dalla posizione di inizio"]);
  if (cmj && e.ini != null) vals.push(["", "Contromovimento", taV(-d(ib) || 0), "cm", "discesa prima della spinta"]); // CMJ: profondità della discesa
  if (cmv) vals.push([cmv.cm >= 1 ? "ko" : "", "Contromovimento", taV(cmv.cm), "cm", "nei 0,3 s prima della spinta"]);
  return { w0, w1, d, pts, pk, rette, vals, x: cmv && cmv.cm >= 1 && cmv.at >= w0 ? cmv.at : null };
}
function taDisAnca(g, W, H, { a, tipo, idx, th }) {
  const q = taAnca(a, tipo); if (!q) { taFont(g, 13); g.fillStyle = th.mut; g.textAlign = "left"; g.textBaseline = "top"; g.fillText("Trocantere: servono inizio o stacco", 16, 16); return null; }
  const { w0, w1, d, pts } = q, e = a.ev, L = 42, T = 26, B = H - 24, pw = Math.min(W - L - 14, 380), x0 = L + Math.max(0, (W - L - 14 - pw) / 2), x1 = x0 + pw; // tempo compresso
  const ys = pts.map(p => p[1]), lo = Math.floor((Math.min(...ys) - 3) / 10) * 10, hi = Math.ceil((Math.max(...ys) + 5) / 10) * 10;
  const X = i => x0 + pw * (i - w0) / Math.max(1, w1 - w0), Y = v => T + (B - T) * (1 - (v - lo) / (hi - lo));
  if (e.stc != null && e.att != null) taFasce(g, [["Volo", e.stc, e.att, null]], X, 2, B, th);
  taScala(g, x0, x1, Y, lo, hi, "", th);
  taLuce(g, pts.map(([i, v]) => [X(i), Y(v)]), th.h, T, B, th);
  g.save(); g.beginPath(); g.rect(x0, T, pw, B - T); g.clip(); g.strokeStyle = th.rif; g.lineWidth = 1.8; g.lineCap = "round"; g.setLineDash([1, 6]);
  for (const r of q.rette) { const z = (r.al - r.da) * .1, i = r.da - z, j = r.al + z; g.beginPath(); g.moveTo(X(i), Y(r.q + r.p * i)); g.lineTo(X(j), Y(r.q + r.p * j)); g.stroke(); }
  g.restore(); g.setLineDash([]);
  if (q.x != null) { const x = X(q.x), y = Y(d(q.x)); g.strokeStyle = th.ko; g.lineWidth = 2.8; g.beginPath(); g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y + 5); g.moveTo(x + 5, y - 5); g.lineTo(x - 5, y + 5); g.stroke(); }
  if (idx != null && idx >= w0 && idx <= w1) { taCursore(g, X(idx), T, B, th); const v = d(idx); if (v != null) { taPunto(g, X(idx), Y(v), th.ink, th); } }
  for (const [k, l] of [["con", "Contatto"], ["stc", "Stacco"], ["att", "Atterraggio"]]) {
    const i = e[k], v = i == null ? null : d(i); if (v == null || i < w0 || i > w1) continue;
    taPunto(g, X(i), Y(v), th.h, th); taFont(g, 11, 500); const w = g.measureText(l).width; taEtich(g, l, k === "att" ? X(i) + 13 : X(i) - 13 - w, Y(v), th.ink, th, x0 - 34, W - 2, 11);
  }
  taFont(g, 10.5); g.fillStyle = th.mut; g.textBaseline = "top"; g.textAlign = "left"; g.fillText(`${taV(a.rows[w0].t, 2)} s`, x0, B + 7); g.textAlign = "right"; g.fillText(`${taV(a.rows[w1].t, 2)} s`, x1, B + 7);
  return { x0, pw, w0, w1 };
}
// Spinta (53.3, richiesta Marco: nessuna soglia, solo come si muovono): ginocchio e caviglia (tibia / malleolo-punta) dall'inizio allo stacco
function taSpinta(a) {
  const R = a.rows, e = a.ev, n = R.length; if (e.stc == null) return null;
  const i0 = e.ini ?? Math.max(0, e.stc - Math.round(0.5 * a.fps)), is = e.stc;
  let ik = null; for (let i = taBasso(R, i0, is); i <= is; i++) if (R[i]?.k != null && (ik == null || R[i].k > R[ik].k)) ik = i; // dal punto più basso: nel CMJ si parte col ginocchio già disteso
  const at = i => i == null ? null : R[i]?.a ?? null, kt = i => i == null ? null : R[i]?.k ?? null;
  const ap = at(i0) != null && at(is) != null ? at(is) - at(i0) : null, apk = at(i0) != null && at(ik) != null ? at(ik) - at(i0) : null;
  return { i0, ik, is, k0: kt(i0), a0: at(i0), kk: kt(ik), ak: at(ik), ks: kt(is), as: at(is), ap, apk, dms: ik == null ? null : Math.round((R[is].t - R[ik].t) * 1000),
    w0: Math.max(0, i0 - Math.round(0.15 * a.fps)), w1: Math.min(n - 1, is + Math.round(0.08 * a.fps)) };
}
function taSpintaVals(a) {
  const sp = taSpinta(a); if (!sp) return [];
  const sg = v => v == null ? "--" : (v >= 0 ? "+" : "−") + Math.abs(Math.round(v)) + "°", da = "con" in a.ev ? "punto basso" : "inizio";
  return [["a", "Caviglia", `${taGr(sp.a0)} → ${taGr(sp.as)}`, "", `${da} → stacco`], ["a", "Apertura caviglia", sg(sp.ap), "", `stacco − ${da}`],
    ["k", "Ginocchio max", taGr(sp.kk), "", sp.dms != null ? `${sp.dms} ms prima dello stacco` : ""], ["a", "Caviglia al ginocchio max", taGr(sp.ak), "", `${sg(sp.apk)} ${da === "inizio" ? "dall'inizio" : "dal punto basso"}`]];
}
function taDisSpinta(g, W, H, { a, tipo, idx, th }) {
  const sp = taSpinta(a), R = a.rows, mm = sp && taMinMax(R, sp.w0, sp.w1, ["k", "a"]);
  if (!mm) { taFont(g, 13); g.fillStyle = th.mut; g.textAlign = "left"; g.textBaseline = "top"; g.fillText("Spinta: serve lo stacco", 16, 16); return null; }
  const { w0, w1 } = sp, [lo, hi] = mm, L = 42, x1 = W - 14, T = 8, B = H - 28, y0 = T + 42;
  const X = i => L + (x1 - L) * (i - w0) / Math.max(1, w1 - w0), Y = v => y0 + (B - y0) * (1 - (v - lo) / (hi - lo));
  taFasce(g, [["Spinta", sp.i0, sp.is, conCon(tipo) ? null : a.res?.spinta_ms]], X, T, B, th); taScala(g, L, x1, Y, lo, hi, "°", th);
  for (const k of ["k", "a"]) taLuce(g, taTratto(R, w0, w1, k, X, Y), th[k], y0, B, th, 4.5);
  if (idx != null && idx >= w0 && idx <= w1) taCursore(g, X(idx), T, B, th);
  for (const k of ["k", "a"]) for (const i of new Set([sp.i0, sp.ik, sp.is])) {
    const v = i == null ? null : R[i]?.[k]; if (v == null) continue; taPunto(g, X(i), Y(v), th[k], th);
    if (i !== sp.ik || i === sp.is) taEtich(g, taGr(v), i === sp.i0 ? X(i) - 14 : X(i) - 46, Y(v) + (i === sp.i0 ? (k === "k" ? -18 : 18) : k === "k" ? -13 : -10), th[k], th, L, x1, 14);
  }
  const vic = sp.ik != null && Math.abs(X(sp.ik) - X(sp.is)) < 100; taFont(g, 10.5); g.fillStyle = th.mut; g.textBaseline = "top";
  for (const [i, l] of [[sp.i0, "con" in a.ev ? "Punto più basso" : "Inizio"], [vic ? null : sp.ik, "Ginocchio max"], [sp.is, vic ? "Stacco · ginocchio max" : "Stacco"]]) {
    if (i == null) continue; const w = g.measureText(l).width; g.textAlign = "left"; g.fillText(l, Math.max(L, Math.min(x1 - w, X(i) - w / 2)), B + 9);
  }
  return { x0: L, pw: x1 - L, w0, w1 };
}
const TA_GRAF = { taChart: [taDisAngoli, () => []], taPush: [taDisSpinta, taSpintaVals], taHip: [taDisAnca, a => taAnca(a, taCur.tipo)?.vals || []] };
let taGraf = "taChart"; // grafico mostrato
function taGrafico() { // disegna il grafico aperto e i suoi valori
  const a = taCur?.ana, c = $(taGraf), [dis, val] = TA_GRAF[taGraf]; if (!a) return;
  const [g, W, H] = taCtx2(c); if (!g) return;
  c._geo = dis(g, W, H, { a, tipo: taCur.tipo, idx: taIdx, th: TA_SCURO });
  const lg = taGraf === "taHip" ? '<span class="h">Spostamento dell\'anca (trocantere), cm</span>' : '<span class="k">Ginocchio</span><span class="a">Caviglia (tibia / malleolo-punta)</span>';
  if ($("taLeg")._h !== lg) $("taLeg").innerHTML = $("taLeg")._h = lg;
  const box = $("taVals"), V = val(a), h = V.map(([k, n, v, u, s]) => `<div style="--c:${TA_SCURO[k] || "#5b5f6b"}"><span>${n}</span><b>${v}${u ? `<small>${u}</small>` : ""}</b>${s ? `<em>${s}</em>` : ""}</div>`).join("");
  if (box._h !== h) { const vuoto = !box._h; box.innerHTML = h; box._h = h; box.classList.toggle("hidden", !h); if (vuoto !== !h) taGrafico(); } // la colonna dei valori cambia la larghezza del grafico
}
let taGiro = 0; addEventListener("resize", () => { cancelAnimationFrame(taGiro); taGiro = requestAnimationFrame(() => { if (taOpen && taCur?.ana?.rows && !taPlaying) { taGrafico(); ta3dDraw(); } }); }); // iPad girato
for (const id in TA_GRAF) $(id).addEventListener("click", e => { // tocco = vai a quel frame
  const a = taCur?.ana, c = $(id), G = c._geo; if (!a || !G) return;
  const f = taAt(c, e), q = Math.max(0, Math.min(1, f)); if (f < -.05 || f > 1.05) return;
  const tutto = G.mini != null && (e.clientY - c.getBoundingClientRect().top) / TA_Z > G.mini;
  taStop(); taGo(tutto ? Math.round(q * (G.n - 1)) : G.w0 + Math.round(q * (G.w1 - G.w0)));
});
async function taGo(i) {
  if (!taCur?.ana) return;
  const p = taCur; taIdx = Math.max(0, Math.min(p.ana.rows.length - 1, i));
  await taSeek(taVid, p.ana.rows[taIdx].t);
  if (taCur === p) taDraw(); // chiusa o cambiata mentre il video cercava il fotogramma: niente disegno
}
function taOnda(a) { // salita e discesa dell'anca, in filigrana sotto l'altezza
  const q = taAnca(a, taCur.tipo); if (!q) return "";
  const lo = Math.min(...q.pts.map(p => p[1])), hi = q.pk[1], P = q.pts.map(([i, v]) => `${(200 * (i - q.w0) / Math.max(1, q.w1 - q.w0)).toFixed(1)} ${(66 - 60 * (v - lo) / Math.max(1, hi - lo)).toFixed(1)}`).join("L");
  return `<svg class="onda" viewBox="0 0 200 70" preserveAspectRatio="none" aria-hidden="true"><path class="p" d="M0 70L${P}L200 70Z"/><path d="M${P}"/></svg>`;
}
function taRenderEv() {
  const a = taCur.ana, R = a.rows, box = document.getElementById("taEv");
  const EV = evDi(taCur.tipo); if (!EV.some(e => e[0] === taSel)) taSel = "stc";
  const evh = EV.map(([k, l]) => {
    const i = a.ev[k], man = a.auto && a.auto[k] !== i;
    return `<button data-k="${k}" class="${k === taSel ? "on" : ""}">${l}<small>${i == null ? "non trovato" : R[i].t.toFixed(3).replace(".", ",") + " s" + (man ? " · a mano" : "")}</small></button>`;
  }).join("") + `<button id="taMove" class="move">Sposta "${EV.find(e => e[0] === taSel)[1]}" qui</button>`;
  if (box._h !== evh) { box.innerHTML = evh; box._h = evh; }
  const r = a.res;
  const ang = (i, key) => i == null || R[i][key] == null ? "--" : Math.round(R[i][key]) + "°";
  const u = (v, unit) => v == null ? "--" : `${String(v).replace(".", ",")}<small>${unit}</small>`;
  const dj = conCon(taCur.tipo), F = taFasi(a, taCur.tipo).filter(f => f[3] != null), gm = r.ginocchio_min_amm;
  const anello = (v, l) => `<div class="anl"><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34"/>${v == null ? "" : `<circle class="v" cx="40" cy="40" r="34" pathLength="360" stroke-dasharray="${Math.round(v)} 360"/>`}</svg><b>${v == null ? "--" : Math.round(v) + "°"}</b><span>${l}</span></div>`; // arco = angolo vero su 360°
  const num = `<div class="alt"><span>Altezza dal tempo di volo</span><b>${u(r.altezza_cm, "cm")}</b>${taOnda(a)}</div>`;
  const fasi = F.length ? `<div class="fasi">${F.map(([n, , , ms]) => `<div class="${n === "Volo" ? "v" : ""}" style="flex-grow:${ms}"><i></i><b>${ms}<small>ms</small></b><span>${n}</span></div>`).join("")}</div>` : "";
  const html = (a.warn ? `<p class="taWarn">${a.warn}</p>` : "") + `<div class="taKpi${dj ? " dj" : ""}">${num}<div class="lato">${fasi}<div class="anelli">${dj ? anello(a.ev.con == null ? null : R[a.ev.con].k, "Ginocchio al contatto") + anello(a.ev.ini == null ? null : R[a.ev.ini].k, "Ginocchio più basso") : ""}${anello(gm, "Ginocchio min. in atterraggio")}</div></div></div>`;
  const tab = `<table class="taTab"><tr><th></th><th class="k">Ginocchio</th><th class="h">Anca</th><th class="a">Caviglia</th><th class="t">Tronco</th><th>Tempo</th></tr>` +
    EV.map(([k, l]) => `<tr class="${a.ev[k] === taIdx ? "on" : ""}"><td>${l}</td><td>${ang(a.ev[k], "k")}</td><td>${ang(a.ev[k], "h")}</td><td>${ang(a.ev[k], "a")}</td><td>${ang(a.ev[k], "tr")}</td><td>${a.ev[k] == null ? "--" : R[a.ev[k]].t.toFixed(3).replace(".", ",") + " s"}</td></tr>`).join("") + `</table>`;
  taRimUi(a);
  const rb = document.getElementById("taRes"), tb = document.getElementById("taTabBox");
  if (rb._h !== html) { rb.innerHTML = html; rb._h = html; } // niente ridisegno se non cambia (il play chiama ogni frame)
  if (tb._h !== tab) { tb.innerHTML = tab; tb._h = tab; }
}
// Rimbalzi 10/5: una riga per rimbalzo, tocco = tutto il report passa a quel rimbalzo
const RIM_COL = ["Rimbalzo", "Altezza", "Gin. al contatto", "Gin. più basso", "Apertura caviglia", "Inizio"];
function taRimRighe(a) {
  const R = a.rows, c = v => String(v).replace(".", ","), g = (i, k) => i == null || R[i][k] == null ? null : R[i][k], d = v => v == null ? "--" : `${Math.round(v)}°`;
  return a.rim.map(({ ev: e }, i) => {
    const h = taResults({ rows: R, ev: e }).altezza_cm, c0 = g(e.ini, "a"), c1 = g(e.stc, "a");
    return [String(i + 1), h == null ? "--" : `${c(h)} cm`, d(g(e.con, "k")), d(g(e.ini, "k")), c0 == null || c1 == null ? "--" : d(c1 - c0), e.con == null ? "--" : `${c(R[e.con].t.toFixed(2))} s`];
  });
}
function taRimUi(a) {
  const box = $("taRim"); box.classList.toggle("hidden", !a.rim?.length); if (!a.rim?.length) return;
  $("taRimT").textContent = `Rimbalzi · ${a.rim.length} trovati, il report mostra il ${a.sel + 1}`;
  const h = `<table class="taTab"><tr>${RIM_COL.map(x => `<th>${x}</th>`).join("")}</tr>${taRimRighe(a).map((r, i) => `<tr data-i="${i}" class="${i === a.sel ? "on" : ""}">${r.map(x => `<td>${x}</td>`).join("")}</tr>`).join("")}</table>`, el = $("taRimBox");
  if (el._h !== h) { el.innerHTML = h; el._h = h; }
}
$("taRimBox").addEventListener("click", async e => {
  const tr = e.target.closest("tr[data-i]"), p = taCur; if (!tr || !p?.ana?.rim) return;
  taStop(); taRimSel(p.ana, +tr.dataset.i); await taGo(p.ana.ev.stc ?? 0);
});
document.getElementById("taEv").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || !taCur?.ana) return;
  if (b.id === "taMove") {
    taCur.ana.ev[taSel] = taIdx; if (taSel === "stc") taIniCmj(taCur); taCur.ana.res = taResults(taCur.ana); taEsito(taCur); taHeadRender(taCur);
    await taSaveAna(taCur); taRenderEv(); taRenderList(taCur.client_id); return;
  }
  taSel = b.dataset.k; const i = taCur.ana.ev[taSel];
  if (i != null) await taGo(i); else taRenderEv();
});
// Play vero del video (1×, ½×, ¼×): il frame mostrato arriva dal video (mediaTime) e muove grafici, cursori e l'omino 3D.
let taPlaying = false, taRate = 1;
function taPlayUi() { const b = $("taPlay"); b.innerHTML = `<svg class="ic"><use href="#i-${taPlaying ? "pause" : "play"}"/></svg>`; b.setAttribute("aria-label", taPlaying ? "Pausa" : "Play"); }
function taStop(align) {
  if (!taPlaying) return;
  taPlaying = false; taVid?.pause(); taPlayUi();
  if (align && taCur?.ana) taGo(taIdx); // riallinea il frame mostrato con l'indice
}
async function taPlayStart() {
  const a = taCur?.ana; if (!a || !taVid) return;
  if (taIdx >= a.rows.length - 2) await taGo(0);
  taPlaying = true; taPlayUi();
  taVid.playbackRate = taRate;
  const n = a.rows.length, show = mt => { if (!taPlaying || taCur?.ana !== a) return false; taIdx = Math.max(0, Math.min(n - 1, Math.round(mt * a.fps - 0.5))); taDraw(); return true; };
  if ("requestVideoFrameCallback" in taVid) {
    const tick = (_, m) => { if (show(m.mediaTime) && !taVid.ended) taVid.requestVideoFrameCallback(tick); };
    taVid.requestVideoFrameCallback(tick);
  } else {
    const raf = () => { if (show(taVid.currentTime) && !taVid.ended) requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
  }
  try { await taVid.play(); } catch (e) { taPlaying = false; taPlayUi(); }
}
document.getElementById("taPrev").addEventListener("click", () => { taStop(); taGo(taIdx - 1); });
document.getElementById("taNext").addEventListener("click", () => { taStop(); taGo(taIdx + 1); });
taSlider.addEventListener("input", () => { taStop(); taGo(Number(taSlider.value)); });
document.getElementById("taPlay").addEventListener("click", () => taPlaying ? taStop(true) : taPlayStart());
document.querySelector(".taSpd").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  taRate = Number(b.dataset.r); if (taVid) taVid.playbackRate = taRate;
  document.querySelectorAll(".taSpd button").forEach(x => x.classList.toggle("on", x === b));
});
async function taOpenList() { // Prove: dalla camera del test o dalla preparazione (qui senza camera)
  if (tl?.state === "vai" || tl?.state === "cmj") return; // non durante una prova
  if (!testAthlete) { openMosaic("test"); return; }
  taAth = testAthlete; await taApriElenco();
}
async function taApriElenco(id = null, giorno = null) { // prove di taAth; id = prova da aprire
  taOpen = true; taCur = null; $("taExp").disabled = $("taPdf").disabled = true;
  for (const id of ["taHead", "taRes", "taTabBox", "taEv", "taTime"]) { $(id).innerHTML = ""; $(id)._h = null; }
  taCtx.clearRect(0, 0, taCanvas.width, taCanvas.height); taOv.classList.remove("hidden");
  taDay = giorno || new Date().toDateString();
  let list = await taRenderList(null);
  if (!list.length && taDays.length) { taDay = taDays[0][0]; list = await taRenderList(null); } // oggi niente: ultimo giorno con prove
  if (list.length) taLoad(id || list[list.length - 1].client_id);
  else { $("taTitle").textContent = `Prove di ${taAth.cognome}`; $("taBusy").textContent = "Nessuna prova salvata"; $("taBusy").classList.remove("hidden"); }
}
$("tlProve").addEventListener("click", taOpenList); $("tsProve").addEventListener("click", taOpenList);
// Esporta la prova aperta: video + CSV frame per frame + JSON completo (condivisione iOS → File / AirDrop / chat)
document.getElementById("taExp").addEventListener("click", async () => {
  const p = taCur; if (!p) return;
  const nome = `salto_${(p.atleta || "atleta").replace(/\W+/g, "_")}_${p.tipo}_${p.ts.slice(0, 19).replace(/[-:T]/g, "")}`;
  const files = [];
  if (p.video) files.push(new File([p.video], `${nome}.${/webm/.test(p.video.type) ? "webm" : "mp4"}`, { type: p.video.type || "video/mp4" }));
  if (p.ana?.rows) {
    const ev = {}; for (const [k, l] of evDi(p.tipo)) if (p.ana.ev[k] != null) ev[p.ana.ev[k]] = l;
    const q = v => v == null ? "" : String(v).replace(".", ",");
    const csv = ["frame;t_s;ginocchio;anca;caviglia;tronco;anca_y_px;punta_y_px;tibia_px;stimato;ginocchio_grezzo;anca_grezzo;caviglia_grezzo;tronco_grezzo;anca_y_grezzo;punta_y_grezzo;caviglia_piede_grezzo;caviglia_piede;evento",
      ...p.ana.rows.map((r, i) => [i, q(r.t), q(r.k), q(r.h), q(r.a), q(r.tr), q(r.hy), q(r.ty ?? r.fy), q(r.sh), r.x ? 1 : 0, ...[0, 1, 2, 3, 4, 5, 6].map(j => q(r.r?.[j])), q(r.af), ev[i] || ""].join(";"))].join("\n");
    files.push(new File(["\ufeff" + csv], `${nome}.csv`, { type: "text/csv" }));
  }
  const { video: _v, ...meta } = p;
  files.push(new File([JSON.stringify(meta)], `${nome}.json`, { type: "application/json" }));
  condividi(files, nome);
});
async function condividi(files, nome) { // condivisione iOS (File, AirDrop, chat), altrimenti download
  try {
    if (navigator.canShare?.({ files })) { await navigator.share({ files, title: nome }); return; }
  } catch (e) {
    if (e.name === "AbortError") return;
    if (e.name === "NotAllowedError") { toast("File pronto", { btn: "Condividi", on: () => condividi(files, nome), ms: 20000 }); return; } // preparazione lunga: iOS vuole un altro tocco
  }
  for (const f of files) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}
// ---------- PDF del report (A4, 2 pagine, disegnato su canvas e messo in un PDF scritto a mano: niente librerie, funziona offline) ----------
function pdfBuild(pages) { // pages: [{jpg: Uint8Array, w, h}] → Blob PDF (un'immagine JPEG a pagina intera A4)
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0; const put = x => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const PW = 595.28, PH = 841.89, n = pages.length, obj = (id, body) => { offs[id] = len; put(`${id} 0 obj\n`); body(); put("\nendobj\n"); };
  put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, () => put("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => put(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${3 + 3 * i} 0 R`).join(" ")}] >>`));
  pages.forEach((p, i) => {
    const pid = 3 + 3 * i, cid = pid + 1, iid = pid + 2, cs = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(pid, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
    obj(cid, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(iid, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>\nstream\n`); put(p.jpg); put("\nendstream"); });
  });
  const xref = len, tot = 3 + 3 * n;
  put(`xref\n0 ${tot}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join(""));
  put(`trailer\n<< /Size ${tot} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}
async function taPdf() {
  const p = taCur, a = p?.ana; if (!a?.res || !taVid) return;
  taStop(); await ta3Carica(); const keep = taIdx, R = a.rows, ev = a.ev, r = a.res;
  const PW = 1240, PH = 1754, M = 60;
  const page = () => { const c = document.createElement("canvas"); c.width = PW; c.height = PH; const g = c.getContext("2d"); g.fillStyle = "#0f1013"; g.fillRect(0, 0, PW, PH); return [c, g]; };
  const font = (g, px, w = 400) => g.font = `${w} ${px}px ${FONT}`;
  const txt = (g, s, x, y, px, col = "#f2f2f7", w = 400, al = "left") => { font(g, px, w); g.fillStyle = col; g.textAlign = al; g.textBaseline = "alphabetic"; g.fillText(s, x, y); };
  const dt = new Date(p.ts), tS = i => i == null ? "--" : R[i].t.toFixed(3).replace(".", ",") + " s", deg = (i, k) => i == null || R[i][k] == null ? "--" : Math.round(R[i][k]) + "°";
  const tipo = tipoLungo(p.tipo, p.ang_obiettivo, p.box_cm);
  // fotogrammi della sequenza: inizio, stacco, picco del volo, atterraggio, fine ammortizzazione
  const peak = ev.stc != null && ev.att != null ? Math.round((ev.stc + ev.att) / 2) : null;
  const dj = conCon(p.tipo), seq = dj ? [["Contatto", ev.con], ["Punto più basso", ev.ini], ["Stacco", ev.stc], ["Volo", peak], ["Atterraggio", ev.att]].filter(s => s[1] != null) : [["Inizio", ev.ini], ["Stacco", ev.stc], ["Volo", peak], ["Atterraggio", ev.att], ["Fine ammort.", ev.amm]].filter(s => s[1] != null);
  const shots = [], slotW = (PW - 2 * M - 4 * 16) / 5, vh = 340, OH = 340;
  for (const [l, i] of seq) {
    await taGo(i);
    const v = document.createElement("canvas"); v.width = taCanvas.width; v.height = taCanvas.height; v.getContext("2d").drawImage(taCanvas, 0, 0);
    const d3 = document.createElement("canvas"); ta3dDraw({ c: d3, W: slotW / 1.4, H: OH / 1.4, k: 2.8 }); // omino 3D disegnato apposta per lo spazio del PDF
    shots.push({ l, i, v, d3 });
  }
  // ritaglio uguale per tutti i fotogrammi: atleta (spalla→punta) di tutta la sequenza, con margine
  let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
  for (const s of shots) for (const q of R[s.i].p || []) if (q) { bx0 = Math.min(bx0, q[0]); bx1 = Math.max(bx1, q[0]); by0 = Math.min(by0, q[1]); by1 = Math.max(by1, q[1]); }
  const VW = taCanvas.width, VH = taCanvas.height;
  if (bx1 < bx0) { bx0 = 0; by0 = 0; bx1 = VW; by1 = VH; }
  const pad = (by1 - by0) * 0.25; bx0 -= pad; bx1 += pad; by0 -= pad * 1.2; by1 += pad * 0.6;
  const ar = slotW / vh; // stesso rapporto dello spazio
  let cw = bx1 - bx0, ch = by1 - by0; if (cw / ch > ar) ch = cw / ar; else cw = ch * ar;
  const ccx = (bx0 + bx1) / 2, ccy = (by0 + by1) / 2, cx = Math.max(0, Math.min(VW - cw, ccx - cw / 2)), cy = Math.max(0, Math.min(VH - ch, ccy - ch / 2));
  await taGo(keep);

  // ---- 54.13: testata scura con l'omino in sequenza, poi pagina bianca; grafici ridisegnati in chiaro alla risoluzione della stampa
  const INK = "#0b0c0f", MUT = "#6b7280", SUB = "#9ca3af", LINE = "#e5e7eb", SOFT = "#f5f6f8", RED = "#e30613", th = TA_CHIARO;
  const white = () => { const [c, g] = page(); g.fillStyle = "#fff"; g.fillRect(0, 0, PW, PH); return [c, g]; };
  const buio = (g, h) => { const k = g.createRadialGradient(PW * .5, h * .55, 40, PW * .5, h * .55, PW * .72); k.addColorStop(0, "#262a33"); k.addColorStop(1, "#0c0e12"); g.fillStyle = k; g.fillRect(0, 0, PW, h); };
  const foot = (g, n) => txt(g, `Squat Angle Trainer ${BUILD}  ·  generato il ${new Date().toLocaleString("it-IT")}  ·  documento interno`, M, PH - 40, 14, SUB) || txt(g, `${n} / ${a.rim?.length ? 3 : 2}`, PW - M, PH - 40, 14, SUB, 400, "right");
  const top = g => { buio(g, 104); txt(g, p.atleta || "Atleta", M, 64, 28, "#fff"); txt(g, `${tipo}  ·  ${dt.toLocaleDateString("it-IT", { day: "2-digit", month: "long", year: "numeric" })}`, PW - M, 62, 18, "#a9adb8", 400, "right"); };
  const softc = (g, x, y, w, h, r = 24) => { g.fillStyle = SOFT; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  const section = (g, title, sub, y) => { txt(g, title, M, y, 28, INK); if (sub) { font(g, 28); txt(g, sub, M + g.measureText(title).width + 16, y, 17, MUT); } };
  const dot = (g, x, y, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, 6, 0, 2 * Math.PI); g.fill(); };
  // pagina 1, testata: atleta, altezza, fasi, ginocchio, omino in sequenza
  const [c1, g1] = white(), HB = 836; buio(g1, HB);
  txt(g1, "AC Monza  ·  Performance", M, 62, 18, "#a9adb8"); txt(g1, `Report salto${a.rim?.length ? ` · rimbalzo ${a.sel + 1} di ${a.rim.length}` : ""}`, PW - M, 62, 18, "#a9adb8", 400, "right");
  txt(g1, p.atleta || "Atleta", M, 146, 60, "#fff");
  txt(g1, `${tipo}  ·  ${latoTxt(p.tipo, p.lato)}`, M, 186, 22, "#d5d8df");
  txt(g1, `${dt.toLocaleDateString("it-IT", { day: "2-digit", month: "long", year: "numeric" })}, ${dt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`, PW - M, 146, 20, "#a9adb8", 400, "right"); txt(g1, taMis(p).replace(" · ", "  ·  "), PW - M, 176, 20, "#a9adb8", 400, "right");
  { const v = r.altezza_cm == null ? "--" : String(r.altezza_cm).replace(".", ","); if (g1.letterSpacing !== undefined) g1.letterSpacing = "-8px"; txt(g1, v, M - 6, 404, 184, "#fff", 300); const vw = g1.measureText(v).width; if (g1.letterSpacing !== undefined) g1.letterSpacing = "0px"; txt(g1, "cm", M + vw + 12, 404, 44, "#a9adb8", 300); txt(g1, "Altezza dal tempo di volo", M, 246, 19, "#a9adb8"); }
  const gin = i => i == null ? null : R[i].k, F = taFasi(a, p.tipo).filter(f => f[3] != null), An = [...(dj ? [["Ginocchio", "al contatto", gin(ev.con)], ["Ginocchio", "più basso", gin(ev.ini)]] : []), ["Ginocchio min.", "in atterraggio", r.ginocchio_min_amm]];
  const aw = 138, ax = PW - M - An.length * aw, bx = 560, bwT = ax - bx - 40, tot = F.reduce((s, f) => s + f[3], 0); let fx = bx;
  for (const [n, , , ms] of F) { const w = Math.max(96, (bwT - 96 * F.length) * ms / tot + 96) - 8, v = n === "Volo";
    if (v) { const k = g1.createLinearGradient(fx, 0, fx + w, 0); k.addColorStop(0, RED); k.addColorStop(1, "#ff4d57"); g1.fillStyle = k; } else g1.fillStyle = "rgba(255,255,255,.28)";
    g1.beginPath(); g1.roundRect(fx, 276, w, 13, 6.5); g1.fill(); txt(g1, String(ms), fx, 344, 46, "#fff", 300); const vw = g1.measureText(String(ms)).width; txt(g1, "ms", fx + vw + 5, 344, 18, "#a9adb8"); txt(g1, n, fx, 374, 18, "#d5d8df"); fx += w + 8; }
  An.forEach(([l1, l2, v], j) => { const x = ax + aw * j + aw / 2 + 8, y = 312, q = -Math.PI / 2; g1.lineCap = "round"; g1.lineWidth = 9; g1.strokeStyle = "rgba(255,255,255,.1)"; g1.beginPath(); g1.arc(x, y, 50, 0, 2 * Math.PI); g1.stroke();
    if (v != null) { g1.strokeStyle = TA_SCURO.k; g1.beginPath(); g1.arc(x, y, 50, q, q + v * Math.PI / 180); g1.stroke(); } txt(g1, taGr(v), x + 3, y + 12, 34, "#fff", 300, "center"); txt(g1, l1, x, 394, 16, "#d5d8df", 400, "center"); txt(g1, l2, x, 414, 16, "#d5d8df", 400, "center"); });
  shots.forEach((s, j) => { const x = M + j * (slotW + 16); if (s.d3.width) g1.drawImage(s.d3, x, 440, slotW, OH); txt(g1, s.l, x + slotW / 2, 806, 20, "#fff", 400, "center"); });
  // sequenza video
  let y = HB + 28;
  if (a.warn) { g1.fillStyle = "#fff6e5"; g1.beginPath(); g1.roundRect(M, y, PW - 2 * M, 46, 16); g1.fill(); txt(g1, a.warn, M + 20, y + 30, 17, "#b45309", 500); y += 62; }
  shots.forEach((s, j) => {
    const x = M + j * (slotW + 16), yy = y + vh + 32;
    g1.save(); g1.beginPath(); g1.roundRect(x, y, slotW, vh, 20); g1.clip(); g1.fillStyle = "#000"; g1.fillRect(x, y, slotW, vh); g1.drawImage(s.v, cx, cy, cw, ch, x, y, slotW, vh); g1.restore();
    dot(g1, x + 8, yy - 6, th.k); txt(g1, deg(s.i, "k"), x + 20, yy, 20, INK); dot(g1, x + 82, yy - 6, th.a); txt(g1, deg(s.i, "a"), x + 94, yy, 20, INK); txt(g1, tS(s.i), x + slotW - 2, yy, 16, MUT, 400, "right");
  });
  y += vh + 104;
  // tabella
  section(g1, "Angoli agli eventi", "caviglia = tibia rispetto al segmento malleolo → punta", y); y += 20;
  const cols = [["Evento"], ["Ginocchio", th.k], ["Anca", th.h], ["Caviglia", th.a], ["Tronco", "#6b7280"], ["Tempo"]], cwT = (PW - 2 * M) / cols.length, rh = dj ? 44 : 52;
  cols.forEach(([h, col], j) => { const x = M + j * cwT + (j ? cwT - 10 : 0); txt(g1, h, x, y + 26, 16, MUT, 400, j ? "right" : "left"); if (col) dot(g1, x - g1.measureText(h).width - 14, y + 20, col); });
  evDi(p.tipo).forEach(([k, l], i) => {
    const yy = y + 44 + rh * i; g1.fillStyle = LINE; g1.fillRect(M, yy, PW - 2 * M, 1.5);
    [l, deg(ev[k], "k"), deg(ev[k], "h"), deg(ev[k], "a"), deg(ev[k], "tr"), tS(ev[k])].forEach((v, j) => txt(g1, v, M + j * cwT + (j ? cwT - 10 : 0), yy + rh / 2 + 9, j ? 24 : 19, j ? INK : MUT, 400, j ? "right" : "left"));
  }); foot(g1, 1);

  // pagina 2: grafici disegnati apposta, valori a destra
  const [c2, g2] = white(); top(g2); let y2 = 166; const CH = 326, VWd = 262, Z = 1.55;
  const chart = (dis, vals, title, leg) => {
    section(g2, title, null, y2); let lx = PW - M; for (const [col, l] of leg.slice().reverse()) { txt(g2, l, lx, y2 - 2, 16, MUT, 400, "right"); lx -= g2.measureText(l).width + 14; dot(g2, lx, y2 - 8, col); lx -= 26; }
    y2 += 20; softc(g2, M, y2, PW - 2 * M, CH); const w = PW - 2 * M - 32 - (vals.length ? VWd : 0);
    g2.save(); g2.translate(M + 14, y2 + 14); g2.scale(Z, Z); dis(g2, w / Z, (CH - 24) / Z, { a, tipo: p.tipo, idx: null, th: { ...th, bordo: SOFT } }); g2.restore();
    vals.forEach(([k, n, v, un, s], i) => { const x = PW - M - VWd + 14, h = (CH - 28) / vals.length, yy = y2 + 14 + h * i; if (i) { g2.fillStyle = LINE; g2.fillRect(x, yy, VWd - 36, 1.5); } const m = yy + h / 2;
      dot(g2, x + 6, m - 22, th[k] || SUB); txt(g2, n, x + 20, m - 17, 15, MUT); txt(g2, v, x, m + 13, 30, INK, 300); if (un) { const vw = g2.measureText(v).width; txt(g2, un, x + vw + 6, m + 13, 16, MUT); } if (s) txt(g2, s, x, m + 31, 13, MUT); });
    y2 += CH + 58;
  };
  const GC = [[th.k, "Ginocchio"], [th.a, "Caviglia (tibia / malleolo-punta)"]];
  chart(taDisAngoli, [], "Angoli", GC); chart(taDisSpinta, taSpintaVals(a), "Spinta", GC); chart(taDisAnca, taAnca(a, p.tipo)?.vals || [], "Anca", [[th.h, "Spostamento del trocantere, cm"]]);
  section(g2, "Metodo", null, y2); y2 += 36;
  const note = [
    ["Ripresa", `Video ${a.fps} fps dalla camera laterale dell'iPad, punti del corpo da MediaPipe Pose, lato ${p.lato === "DX" ? "destro" : "sinistro"}.`],
    ["Altezza", `g · tempo di volo² / 8. ${a.pie ? "Stacco (1 cm) e atterraggio (2,5 cm) sulla punta della scarpa, seguita nell'immagine." : "Stacco e atterraggio sulla punta del piede (soglia 2,5 cm sul suolo)."}`],
    ["Scala", `Centimetri dalla tibia dell'atleta${p.misura === "pedane" ? ", misurata con le pedane VALD" : ""}. Frame non affidabili scartati e stimati.`],
    dj ? ["Contatto", "Tempo di contatto e RSI non sono nel report: a 60 fps il video non basta, si leggono dalle pedane."] : ["Spinta", conAng(p.tipo) ? "Da quando l'anca inizia a salire allo stacco: non è il contraction time della pedana." : "Da quando il ginocchio inizia a piegarsi allo stacco. Il contraction time di riferimento resta quello della pedana."],
    ["Caviglia", "Angolo tra tibia e segmento malleolo → punta del piede; più grande = caviglia più aperta (estesa)."],
    ["Omino 3D", ta3Nota(p.tipo)],
  ];
  note.forEach(([h, s], k) => { const w = (PW - 2 * M - 64) / 3, x = M + (k % 3) * (w + 32), yy = y2 + Math.floor(k / 3) * 112;
    txt(g2, h, x, yy, 16, INK, 500); font(g2, 15); const words = s.split(" "); let line = "", ly = yy + 23; for (const wd of words) { if (g2.measureText(line + wd).width > w) { txt(g2, line.trim(), x, ly, 15, MUT); line = ""; ly += 20; } line += wd + " "; } txt(g2, line.trim(), x, ly, 15, MUT); });
  foot(g2, 2);

  const jpg = c => new Promise(ok => c.toBlob(b => b.arrayBuffer().then(x => ok({ jpg: new Uint8Array(x), w: c.width, h: c.height })), "image/jpeg", 0.9));
  const pag = [await jpg(c1), await jpg(c2)];
  if (a.rim?.length) { // rimbalzi: pagina 3 con tutta la serie
    const [c3, g3] = white(); top(g3); foot(g3, 3); section(g3, "Tutti i rimbalzi", "in rosso quello delle pagine 1 e 2", 166);
    const cw3 = (PW - 2 * M) / RIM_COL.length, cell = (v, j, yy, px, col) => txt(g3, v, M + j * cw3 + (j ? cw3 - 10 : 0), yy, px, col, 400, j ? "right" : "left");
    RIM_COL.forEach((h, j) => cell(h, j, 204, 16, MUT));
    taRimRighe(a).slice(0, 26).forEach((r, i) => { const yy = 218 + 54 * i; g3.fillStyle = LINE; g3.fillRect(M, yy, PW - 2 * M, 1.5); r.forEach((v, j) => cell(v, j, yy + 35, 19, i === a.sel ? RED : j ? INK : MUT)); });
    pag.push(await jpg(c3));
  }
  return pdfBuild(pag);
}
document.getElementById("taPdf").addEventListener("click", async e => {
  const b = e.currentTarget, p = taCur; if (!p?.ana?.res || b.disabled) return;
  b.disabled = true; b.textContent = "PDF…";
  try {
    const blob = await taPdf(); if (!blob) return;
    const nome = `report_salto_${(p.atleta || "atleta").replace(/\W+/g, "_")}_${p.tipo}_${p.ts.slice(0, 16).replace(/[-:T]/g, "")}.pdf`;
    const f = new File([blob], nome, { type: "application/pdf" });
    window._taLastPdf = f; // per le prove
    try { if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: nome }); return; } } catch (er) { if (er.name === "AbortError") return; }
    const l = document.createElement("a"); l.href = URL.createObjectURL(f); l.download = nome; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 5000);
  } catch (er) { console.error(er); toast("PDF non riuscito: " + (er.message || er), { ko: true, ms: 6000 }); }
  finally { b.disabled = false; b.textContent = "PDF"; }
});
document.getElementById("taClose").addEventListener("click", taChiudi);
function taChiudi() {
  taStop(); taOpen = false; taCur = null; taOv.classList.add("hidden");
  if (taVid) { taVid.removeAttribute("src"); taVid.load(); } if (taUrl) { URL.revokeObjectURL(taUrl); taUrl = null; }
  if (sqOpen) sqRender(); // aperta dalla pagina Squadra
  else if (tgOpen) tgRender(); // aperta dalla tabella della giornata: si torna lì
  else if (testOn) { tlReset(); tlSavedUi(); } // si riparte dalla posizione
}

// ---------- TEST · Giornata: "Analizza tutto" e tabella unica (54.6) ----------
// Coda delle prove del giorno, di tutti gli atleti. Lavora mentre si usano le altre schermate, con un video suo.
// Il modello è uno solo e segue un video alla volta: quando la camera sta misurando, o il report analizza la prova aperta,
// la coda aspetta e poi riprende da capo la prova interrotta. Le prove già analizzate si saltano.
let tgOpen = false, tgDay = new Date().toDateString();
const bg = { on: false, coda: [], tot: 0, fatte: 0, ko: 0, id: null, pct: 0, v: null };
const tgRighe = new Map(); // client_id → riga leggera (senza video né curve); si toglie quando la prova cambia
const tgKo = new Set();    // prove che non si sono potute analizzare
const bgLibero = () => bg.on && !document.hidden && !taFg && !!landmarker && !(camLive() && !taOpen && !tgOpen && (testOn || !covered()));
const attesa = ms => new Promise(r => setTimeout(r, ms));
const tgLeggi = id => tdbTx("readonly", st => st.get(id)).then(taRegole);

function tgRiga(p) {
  const a = taFatta(p) ? p.ana : null, R = a?.rows, e = a?.ev, r = { id: p.client_id, ts: p.ts, giorno: new Date(p.ts).toDateString(), atletaId: p.atleta_id, atleta: p.atleta, tipo: p.tipo, sq: p.scartata ? null : sqMisure(p), cmv: conAng(p.tipo) && (taCm(p.ana?.rows ? p.ana : { rows: [], ev: {} })?.cm ?? 0) >= 1, dubbio: !!p.ana?.warn, scartata: !!p.scartata, video: !!p.video, fatta: !!a,
    salto: tipoTxt(p.tipo, p.ang_obiettivo) + (p.box_cm ? ` · ${p.box_cm} cm` : "") + (unaGamba(p.tipo) ? ` ${p.lato.toLowerCase()}` : "") };
  if (!a) return r;
  let gin = null; // ginocchio più piegato prima dello stacco (dal contatto o dall'inizio)
  const da = e.con ?? e.ini; if (da != null && e.stc != null) for (let i = da; i <= e.stc; i++) if (R[i].k != null) gin = gin == null ? R[i].k : Math.min(gin, R[i].k);
  return Object.assign(r, { nota: a.rim?.length ? `rimbalzo ${a.sel + 1} di ${a.rim.length}` : "", h: a.res?.altezza_cm ?? null, volo: a.res?.volo_ms ?? null, gin, cav: taSpinta(a)?.ap ?? null, amm: a.res?.ginocchio_min_amm ?? null, dubbio: !!a.warn });
}
async function tgCarica() { // legge solo le prove nuove o cambiate, una alla volta (i video e le curve non restano in memoria)
  const ids = await tdbTx("readonly", st => st.getAllKeys());
  for (const id of ids) if (!tgRighe.has(id)) { const p = await tgLeggi(id); if (p) tgRighe.set(id, tgRiga(p)); }
  const vive = new Set(ids); for (const id of tgRighe.keys()) if (!vive.has(id)) tgRighe.delete(id);
  return [...tgRighe.values()].sort((a, b) => a.ts < b.ts ? -1 : 1);
}
const tgMancano = L => L.filter(r => r.giorno === tgDay && !r.scartata && r.video && !r.fatta);

async function tgStart() { // mette in coda le prove del giorno mostrato che non sono ancora analizzate
  const L = tgMancano(await tgCarica()).map(r => r.id).filter(id => !bg.coda.includes(id));
  L.forEach(id => tgKo.delete(id)); if (!L.length) return;
  bg.coda.push(...L); bg.tot += L.length;
  if (!bg.on) { bg.on = true; keepAwake(); bgLoop(); }
}
function tgStop() { Object.assign(bg, { on: false, coda: [], tot: 0, fatte: 0, ko: 0, id: null, pct: 0 }); tgStatoUi(); }
async function bgLoop() {
  if (bg.gira) return; bg.gira = true; // un solo giro alla volta, anche dopo Ferma e di nuovo Analizza
  try {
    if (!landmarker) try { await loadModel(); } catch (e) { console.error(e); tgStop(); toast("Il modello non si è caricato: riprova", { ko: true, ms: 6000 }); return; }
    while (bg.on && bg.coda.length) {
      if (!bgLibero()) { bg.id = null; tgStatoUi(); await attesa(400); continue; }
      const id = bg.coda[0]; let url = null, esito = "ok";
      try {
        const p = await tgLeggi(id);
        if (p && !p.scartata && p.video && !taFatta(p)) {
          bg.id = id; bg.pct = 0; tgStatoUi(); taTibia(p);
          bg.v ||= taNuovoVideo(); url = URL.createObjectURL(p.video); await taApri(bg.v, url);
          await taCalcola(p, { v: bg.v, vivo: bgLibero, prog: f => { bg.pct = f; tgStatoUi(); } });
        }
      } catch (e) {
        if (e.message === "annullata") esito = "rifai"; else { console.error(e); esito = "ko"; }
      } finally { if (url) { bg.v.removeAttribute("src"); bg.v.load(); URL.revokeObjectURL(url); } }
      if (esito === "rifai" || !bg.on) continue; // camera o report hanno preso il modello: la prova si rifà da capo
      bg.coda.shift(); if (esito === "ko") { bg.ko++; tgKo.add(id); } else bg.fatte++;
      if (tgOpen) await tgRender(); else if (taOpen && taCur) await taRenderList(taCur.client_id);
    }
  } finally { bg.gira = false; }
  if (!bg.on) return;
  const { fatte, ko } = bg; tgStop();
  toast(`${fatte} ${fatte === 1 ? "prova analizzata" : "prove analizzate"}${ko ? `, ${ko} non ${ko === 1 ? "riuscita" : "riuscite"}` : ""}`, tgOpen ? {} : { btn: "Apri", on: () => tgApri(false), ms: 8000 });
  if (tgOpen) tgRender(); if (sqOpen) sqRender();
}
function tgStatoUi() { // pulsanti "Analizza tutto" e barra della giornata
  const n = Math.min(bg.fatte + bg.ko + 1, bg.tot), t = bg.on ? `Analisi ${n} di ${bg.tot}` : "Analizza tutto";
  document.querySelectorAll("[data-tutto]").forEach(b => { if (b.textContent !== t) b.textContent = t; });
  const el = $("tgStato"); el.classList.toggle("hidden", !bg.on); if (!bg.on) return;
  el.querySelector("span").textContent = bg.id ? `Analisi della prova ${n} di ${bg.tot}. Puoi usare le altre schermate.` : `Prova ${n} di ${bg.tot}: in attesa, riparte da sola`;
  el.querySelector("i").style.width = `${Math.round(100 * (bg.fatte + bg.ko + (bg.id ? bg.pct : 0)) / bg.tot)}%`;
}
const TG_COL = ["Ora", "Salto", "Altezza", "Volo", "Gin. più basso", "Apertura caviglia", "Gin. atterraggio"];
async function tgRender() {
  const L = await tgCarica(), oggi = new Date().toDateString(), cnt = {}; for (const r of L) cnt[r.giorno] = (cnt[r.giorno] || 0) + 1;
  const giorni = [...new Set([oggi, ...Object.keys(cnt)])].sort((a, b) => new Date(b) - new Date(a)); if (!giorni.includes(tgDay)) tgDay = oggi;
  $("tgDay").innerHTML = giorni.map(d => `<option value="${d}"${d === tgDay ? " selected" : ""}>${d === oggi ? "Oggi" : new Date(d).toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short", year: "2-digit" })} · ${cnt[d] || 0} ${cnt[d] === 1 ? "prova" : "prove"}</option>`).join("");
  const D = L.filter(r => r.giorno === tgDay), m = tgMancano(L).length, go = $("tgGo");
  go.textContent = bg.on ? "Ferma" : m ? `Analizza tutto (${m})` : "Tutto analizzato"; go.disabled = !bg.on && !m; $("tgExp").disabled = !D.length;
  const c = (v, u) => v == null ? "--" : `${String(v).replace(".", ",")}${u}`, g = v => v == null ? "--" : `${Math.round(v)}°`;
  const riga = r => `<tr data-id="${esc(r.id)}" class="${r.scartata ? "scart" : ""}"><td>${new Date(r.ts).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}</td><td>${esc(r.salto)}${r.nota ? `<small> · ${r.nota}</small>` : ""}${r.dubbio ? "<small> · da controllare</small>" : ""}</td>` +
    (r.fatta ? [c(r.h, " cm"), c(r.volo, " ms"), g(r.gin), g(r.cav), g(r.amm)].map(x => `<td>${x}</td>`).join("") : `<td colspan="5">${r.scartata ? "scartata" : !r.video ? "senza video" : tgKo.has(r.id) ? "analisi non riuscita" : bg.coda.includes(r.id) ? "in coda" : "da analizzare"}</td>`) + `</tr>`;
  const atleti = new Map(); for (const r of D) { if (!atleti.has(r.atletaId)) atleti.set(r.atletaId, []); atleti.get(r.atletaId).push(r); }
  $("tgBox").innerHTML = [...atleti.values()].sort((a, b) => a[0].atleta.localeCompare(b[0].atleta, "it")).map(v => `<div class="taSec"><h3>${esc(v[0].atleta)}</h3><table class="taTab"><tr>${TG_COL.map(x => `<th>${x}</th>`).join("")}</tr>${v.map(riga).join("")}</table></div>`).join("") || `<p class="taEmpty">Nessuna prova in questo giorno</p>`;
  tgStatoUi();
}
async function tgApri(avvia) { // avvia = parte subito con le prove del giorno
  if (tl?.state === "vai" || tl?.state === "cmj") return; // non durante una prova
  if (!tgOpen) tgDay = taOpen ? taDay : new Date().toDateString();
  if (taOpen) taChiudi(); if (sqOpen) sqChiudi();
  tgOpen = true; $("tgOv").classList.remove("hidden");
  if (avvia && !bg.on) await tgStart();
  await tgRender();
}
document.querySelectorAll("[data-tutto]").forEach(b => b.addEventListener("click", () => tgApri(true)));
// Esporta giornata (54.7): un solo JSON con tutte le prove del giorno mostrato, senza video. Curve per colonne: { t: [...], k: [...] }
const TG_CURVE = ["t", ...TA_KEYS, "x"];
function tgProva(p) {
  const { video, frames, frames_col, ana, ...dati } = p; if (!ana?.rows) return { ...dati, analizzata: false }; // anche le analisi di una versione precedente: ana.v dice quale
  const { rows, sag, ...a } = ana, n = v => typeof v === "number" ? Math.round(v * 1000) / 1000 : v ?? null;
  return { ...dati, analizzata: true, ana: { ...a, spinta: taSpinta(ana) ?? null, curve: Object.fromEntries(TG_CURVE.map(c => [c, rows.map(r => n(r[c]))])) } };
}
$("tgExp").addEventListener("click", async () => {
  const b = $("tgExp"), giorno = tgDay; b.disabled = true;
  try {
    const ids = (await tgCarica()).filter(r => r.giorno === giorno).map(r => r.id), parti = [];
    for (const id of ids) { const p = await tgLeggi(id); if (p) parti.push((parti.length ? "," : "") + JSON.stringify(tgProva(p))); }
    const g = new Date(giorno), nome = `giornata_salti_${g.getFullYear()}-${String(g.getMonth() + 1).padStart(2, "0")}-${String(g.getDate()).padStart(2, "0")}`;
    const legenda = { t: "tempo s", k: "ginocchio °", h: "anca °", a: "caviglia °", tr: "tronco °", hy: "anca y px", ty: "punta y px", af: "caviglia-piede °", x: "1 = stimato", ev: "indici nelle curve", cmPx: "cm per px" };
    await condividi([new File([`{"app":"${BUILD}","giorno":"${nome.slice(-10)}","legenda":${JSON.stringify(legenda)},"prove":[`, ...parti, "]}"], `${nome}.json`, { type: "application/json" })], nome);
  } catch (e) { console.error(e); toast("Esportazione non riuscita: riprova", { ko: true }); }
  tgRender();
});
$("tgGo").addEventListener("click", async () => { if (bg.on) tgStop(); else await tgStart(); tgRender(); });
$("tgDay").addEventListener("change", e => { tgDay = e.target.value; tgRender(); });
$("tgClose").addEventListener("click", () => { tgOpen = false; $("tgOv").classList.add("hidden"); if (testOn) { tlReset(); tlSavedUi(); } });
$("tgBox").addEventListener("click", e => {
  const id = e.target.closest("tr[data-id]")?.dataset.id, r = id && tgRighe.get(id); if (!r) return;
  taAth = { id: r.atletaId, cognome: r.atleta }; taApriElenco(id, r.giorno);
});

// ---------- TEST · Squadra: ultima prova di ogni giocatore, tutti insieme (54.14) ----------
// Un salto alla volta, perché gli angoli di salti diversi non si confrontano. Per ogni giocatore: l'ultima prova analizzata e non scartata di quel salto.
let sqOpen = false, sqSalto = null, sqSel = null, sqD = null, sqFase = "basso"; // sqFase = gruppo di angoli mostrato sul telefono, dove la tabella intera non ci sta
const sqMed3 = x => x.map((_, i) => taMed(x.slice(Math.max(0, i - 1), i + 2))); // mediana di 3 frame
function sqMisure(p) { // misure di una prova; altezza, ginocchio, apertura della caviglia e atterraggio sono gli stessi numeri del report
  const a = p.ana, e = a?.ev; if (!a?.rows || a.v !== TA_V || a.reg !== TA_REGOLE || e.stc == null || e.att == null) return null;
  const R = a.rows, S = e.stc, A = e.att, fine = e.amm ?? Math.min(R.length - 1, A + Math.round(0.4 * a.fps)), da = e.con ?? e.ini ?? Math.max(0, S - Math.round(0.5 * a.fps));
  const cerca = (k, i0, i1, segno) => { let b = null; for (let i = Math.max(0, i0); i <= i1; i++) if (R[i][k] != null && (b == null || segno * R[i][k] > segno * R[b][k])) b = i; return b; };
  const posa = i => i == null ? null : { k: R[i].k, h: R[i].h, tr: R[i].tr, a: R[i].a }, K = cerca("k", da, S, -1), L = cerca("k", A, fine, -1), T = cerca("tr", A, fine, 1);
  const i0 = conAng(p.tipo) ? Math.max(0, da - Math.round(0.25 * a.fps)) : da, mk = sqMed3(R.map(r => r.k)), mh = sqMed3(R.map(r => r.h)); let Q = null, B = null; // Q = ginocchio più piegato, B = anca più bassa; nell'SJ si cerca anche nel quarto di secondo prima della spinta
  for (let i = i0; i <= S; i++) { if (mk[i] != null && (Q == null || mk[i] < mk[Q])) Q = i; if (R[i].hy != null && (B == null || R[i].hy > R[B].hy)) B = i; }
  const tt = Q == null || mh[Q] == null ? null : mk[Q] - mh[Q]; // tronco meno tibia, dalla verticale = ginocchio meno anca
  const pts = []; if (B != null && a.cmPx) for (let i = B; i <= S; i++) if (R[i].hy != null) pts.push([R[i].t, -R[i].hy * a.cmPx / 100]);
  return { basso: posa(K), stacco: posa(S), atterra: posa(L), h: a.res?.altezza_cm ?? null, vel: pts.length > 2 ? taFit(pts).p : null, gin: K == null ? null : R[K].k, tt, cav: taSpinta(a)?.ap ?? null,
    hS: R[S].h, trS: R[S].tr, kL: a.res?.ginocchio_min_amm ?? null, trL: T == null ? null : R[T].tr };
}
// te = errore di una singola prova [SJ, CMJ], dalle prove ripetute del 28/12/2026 (15 giocatori); null = nel CMJ non distingue i giocatori. giu / su = come si legge un valore lontano dal gruppo
const SQ_M = [
  { k: "h", n: "Altezza", u: "cm", d: 1, c: "v", te: [2.3, 2], giu: "Salta meno del gruppo", su: "Salta più del gruppo" },
  { k: "vel", n: "Velocità di spinta", u: "m/s", d: 2, c: "h", te: [0.15, 0.15], giu: "Spinta più lenta", su: "Spinta più veloce" },
  { k: "gin", n: "Ginocchio più piegato", u: "°", d: 0, c: "k", te: [4.4, 2.6], giu: "Scende di più", su: "Scende di meno" },
  { k: "tt", n: "Tronco oltre la tibia", u: "°", d: 0, c: "t", te: [4.4, null], giu: "Tronco più dritto in spinta", su: "Tronco più avanti in spinta" },
  { k: "cav", n: "Apertura caviglia", u: "°", d: 0, c: "a", te: [4, null], giu: "Caviglia che apre meno", su: "Caviglia che apre di più" },
  { k: "hS", n: "Anca allo stacco", u: "°", d: 0, c: "h", te: [3.2, 3], giu: "Anca meno estesa allo stacco", su: "Anca più estesa allo stacco" },
  { k: "trS", n: "Tronco allo stacco", u: "°", d: 0, c: "t", te: [3.3, 3.4], giu: "Tronco più dritto allo stacco", su: "Tronco più avanti allo stacco" },
  { k: "kL", n: "Ginocchio in atterraggio", u: "°", d: 0, c: "k", te: [9.5, 9.4], giu: "Atterra più basso", su: "Atterra col ginocchio più dritto" },
  { k: "trL", n: "Tronco in atterraggio", u: "°", d: 0, c: "t", te: [10.1, 13.4], giu: "Atterra col tronco più dritto", su: "Atterra col tronco più avanti" },
];
const SQ_COL = { v: "#ff4d57", k: TA_SCURO.k, h: TA_SCURO.h, a: TA_SCURO.a, t: "#d5d8e0" };
const sqV = (m, v) => v == null ? "--" : taV(v, m.d) + (m.u === "°" ? "°" : ` ${m.u}`);

async function sqDati() { // prove del salto scelto, mediana del gruppo e differenze oltre l'errore di misura
  const finti = new Set(loadExtra().map(g => g.id)); // atleti di prova: fuori dalla squadra
  let rosa = []; try { rosa = JSON.parse(localStorage.getItem(ROSTER_KEY)) || []; } catch {}
  const L = (await tgCarica()).filter(r => !r.scartata && !finti.has(r.atletaId)), salti = new Map(); // dalla prova più vecchia alla più nuova: resta l'ultima
  for (const r of L) { if (!salti.has(r.salto)) salti.set(r.salto, { tipo: r.tipo, G: new Map(), attesa: new Set() }); const s = salti.get(r.salto); if (r.sq) { s.G.set(r.atletaId, r); s.attesa.delete(r.atletaId); } else if (r.video && !r.fatta) s.attesa.add(r.atletaId); }
  const nomi = [...salti].sort((a, b) => b[1].G.size - a[1].G.size).map(([n]) => n); if (!salti.has(sqSalto)) sqSalto = nomi[0] ?? null;
  const s = salti.get(sqSalto); if (!s) return { nomi, R: [], M: [] };
  const R = [...s.G.values()].map(r => { const g = rosa.find(x => x.id === r.atletaId), cog = g?.cognome || r.atleta.split(" ").slice(0, -1).join(" ") || r.atleta; return { ...r, g: { cognome: cog, foto: g?.foto }, cog, nome: cog }; }).sort((a, b) => (b.sq.h ?? 0) - (a.sq.h ?? 0));
  for (const r of R) if (R.some(x => x !== r && x.cog === r.cog)) r.nome = `${r.cog} ${r.atleta.split(" ").pop()[0]}.`;
  const col = conAng(s.tipo) ? 0 : s.tipo === "CMJ" || s.tipo === "CMJBL" ? 1 : null, sani = R.filter(r => !r.dubbio); // le prove da controllare non entrano nella mediana
  const M = SQ_M.filter(m => m.te[col ?? 1] != null).map(m => { const v = sani.map(r => r.sq[m.k]).filter(x => x != null).sort((a, b) => a - b), n = v.length; return { ...m, med: n ? (v[(n - 1) >> 1] + v[n >> 1]) / 2 : null, lim: col != null && n >= 5 ? 1.96 * m.te[col] : null }; });
  for (const r of R) { r.fuori = {}; r.note = []; if (r.dubbio) continue;
    for (const m of M) { const v = r.sq[m.k]; if (v == null || m.lim == null || Math.abs(v - m.med) <= m.lim) continue; r.fuori[m.k] = v < m.med ? -1 : 1; r.note.push({ m, t: v < m.med ? m.giu : m.su, q: Math.abs(v - m.med) / m.lim }); }
    r.note.sort((a, b) => b.q - a.q); }
  const tutti = new Map(L.map(r => [r.atletaId, r])), manca = [...tutti].filter(([id]) => !s.G.has(id)).map(([id, r]) => rosa.find(x => x.id === id)?.cognome || r.atleta);
  return { nomi, R, M, manca, attesa: s.attesa.size, giorno: R.reduce((g, r) => r.ts > g ? r.ts : g, "") };
}
function sqFigura(sq) { // tre pose dagli angoli misurati: punto più basso, stacco, ginocchio più piegato in atterraggio
  const P = Math.PI / 180, W = 46, suolo = 88;
  const una = (q, n, su) => {
    if (!q || q.k == null || q.h == null || q.tr == null) return "";
    const tib = q.h + q.tr - q.k, cos = 180 - q.h - q.tr, v = (g, l) => [Math.sin(g * P) * l, -Math.cos(g * P) * l], piu = (a, b) => [a[0] + b[0], a[1] + b[1]]; // inclinazioni dalla verticale
    const cav = [0, 0], gin = piu(cav, v(tib, 23)), anca = piu(gin, v(-cos, 24)), spa = piu(anca, v(q.tr, 27)), testa = piu(spa, v(q.tr * .6, 9)), punta = piu(cav, v(su && q.a != null ? tib + q.a : 104, 11));
    const X = [cav, gin, anca, spa, testa, punta].map(z => z[0]), dx = W * (n + .5) - (Math.min(...X) + Math.max(...X)) / 2, dy = suolo - (su ? 8 : 0) - Math.max(cav[1], punta[1]), s = z => `${(z[0] + dx).toFixed(1)} ${(z[1] + dy).toFixed(1)}`, o = (z, c) => `<circle cx="${(z[0] + dx).toFixed(1)}" cy="${(z[1] + dy).toFixed(1)}" r="2.7" fill="${c}"/>`;
    return `<path d="M${s(punta)}L${s(cav)}L${s(gin)}L${s(anca)}L${s(spa)}"/><circle cx="${(testa[0] + dx).toFixed(1)}" cy="${(testa[1] + dy).toFixed(1)}" r="5"/>${o(gin, SQ_COL.k)}${o(anca, SQ_COL.h)}${o(cav, SQ_COL.a)}`;
  };
  return `<svg class="sqFig" viewBox="0 -16 ${W * 3} 108" aria-hidden="true"><path class="su" d="M4 ${suolo + 1.5}H${W * 3 - 4}"/>${una(sq.basso, 0)}${una(sq.stacco, 1, true)}${una(sq.atterra, 2)}</svg>`;
}
function sqStriscia(m, R, W) { // una misura, tutti i giocatori su una riga: fascia = mediana ± errore di misura
  const V = R.filter(r => r.sq[m.k] != null), H = 58, y = 31, bx = W < 560 ? 84 : 104; if (!V.length) return { svg: "", pt: [] };
  const v = V.map(r => r.sq[m.k]), lo = Math.min(...v), hi = Math.max(...v), X = x => hi === lo ? W / 2 : bx + (x - lo) / (hi - lo) * (W - 2 * bx), c = SQ_COL[m.c], pt = [], corsie = [0, -10, 10, -19, 19], ord = [...V].sort((a, b) => a.sq[m.k] - b.sq[m.k]);
  for (const r of ord) { const x = X(r.sq[m.k]), dy = corsie.find(d => !pt.some(p => Math.hypot(p.x - x, p.y - y - d) < 10.5)) ?? 0; pt.push({ id: r.atletaId, x, y: y + dy, r }); }
  const cl = x => Math.max(0, Math.min(W, x)), sel = pt.find(p => p.id === sqSel), e0 = pt[0], e1 = pt[pt.length - 1];
  let g = `<path class="as" d="M${bx - 12} ${y}H${W - bx + 12}"/>`;
  if (m.med != null) { if (m.lim != null) { const a = cl(X(m.med - m.lim)), b = cl(X(m.med + m.lim)); g += `<rect class="fa" x="${a}" y="5" width="${b - a}" height="${H - 12}" rx="10"/>`; } g += `<path class="me" d="M${X(m.med)} 5V${H - 7}"/>`; }
  const punto = (p, on) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y}" r="${on ? 8 : 5}" fill="${p.r.dubbio ? "#14161b" : on ? "#fff" : c}" stroke="${on ? "#fff" : p.r.dubbio ? c : "#14161b"}" stroke-width="1.5"${sel && !on ? ' opacity=".38"' : ""}/>`;
  g += pt.filter(p => p !== sel).map(p => punto(p)).join("") + (sel ? punto(sel, true) : "");
  const et = (p, a) => `<text class="${p === sel ? "on" : ""}" x="${p.x + (a === "end" ? -13 : 13)}" y="${p.y + 4}" text-anchor="${a}">${esc(p.r.nome)}</text>`; if (e0 !== e1) g += et(e0, "end") + et(e1, "start");
  return { svg: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${g}</svg>`, pt };
}
function sqMappa(R, mx, my, W, H, { nx, ny, rigaY }) { // due misure, un punto per giocatore, col nome accanto
  const V = R.filter(r => r.sq[mx.k] != null && r.sq[my.k] != null); if (!V.length) return { svg: "", pt: [] };
  const L = 44, B = 44, T = 14, D = 14, est = (k, extra = []) => { const v = V.map(r => r.sq[k]).concat(extra), a = Math.min(...v), b = Math.max(...v), m = Math.max(4, (b - a) * .12); return [a - m, b + m]; };
  const [x0, x1] = est(mx.k), [y0, y1] = est(my.k, rigaY ? [rigaY.v] : []), X = v => L + (v - x0) / (x1 - x0) * (W - L - D), Y = v => H - B - (v - y0) / (y1 - y0) * (H - B - T);
  const passi = (a, b, n) => { const p = [5, 10, 20, 50].find(q => (b - a) / q <= n) || 100, o = []; for (let v = Math.ceil(a / p) * p; v <= b; v += p) o.push(v); return o; };
  let g = passi(y0, y1, 5).map(v => `<path class="as" d="M${L} ${Y(v)}H${W - D}"/><text x="${L - 9}" y="${Y(v) + 4}" text-anchor="end">${v}${my.u === "°" ? "°" : ""}</text>`).join("") + passi(x0, x1, 6).map(v => `<text x="${X(v)}" y="${H - B + 20}" text-anchor="middle">${v}${mx.u === "°" ? "°" : ""}</text>`).join("");
  g += `<text class="ti" x="${(L + W - D) / 2}" y="${H - 4}" text-anchor="middle">${nx}</text><text class="ti" transform="translate(10 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${ny}</text>`;
  if (rigaY) g += `<path class="me" d="M${L} ${Y(rigaY.v)}H${W - D}"/><text x="${W - D - 4}" y="${Y(rigaY.v) + 16}" text-anchor="end">${rigaY.t}</text>`;
  else if (mx.med != null && my.med != null) g += `<path class="me" d="M${X(mx.med)} ${T}V${H - B}M${L} ${Y(my.med)}H${W - D}"/>`;
  const pt = V.map(r => ({ id: r.atletaId, x: X(r.sq[mx.k]), y: Y(r.sq[my.k]), r })), occ = pt.map(p => [p.x - 7, p.y - 7, p.x + 7, p.y + 7]), nomi = [];
  for (const p of [...pt].sort((a, b) => (b.id === sqSel) - (a.id === sqSel) || a.y - b.y)) { // nome dove non copre punti e altri nomi; se non c'è posto, si legge toccando il punto
    const w = p.r.nome.length * 7.4 + 2, posti = [[p.x + 10, p.y - 7], [p.x - 10 - w, p.y - 7], [p.x - w / 2, p.y - 24], [p.x - w / 2, p.y + 10], [p.x + 8, p.y - 19], [p.x - 8 - w, p.y - 19], [p.x + 8, p.y + 6], [p.x - 8 - w, p.y + 6]];
    const ok = posti.find(([x, y]) => x > L && x + w < W && y > 0 && y + 14 < H - B && !occ.some((o, i) => pt[i] !== p && x < o[2] && x + w > o[0] && y < o[3] && y + 14 > o[1])) || (p.id === sqSel ? posti[0] : null);
    if (ok) { occ.push([ok[0], ok[1], ok[0] + w, ok[1] + 14]); nomi.push(`<text class="no${p.id === sqSel ? " on" : ""}" x="${ok[0]}" y="${ok[1] + 11}">${esc(p.r.nome)}</text>`); }
  }
  const c = SQ_COL[my.c], cer = p => { const on = p.id === sqSel; return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${on ? 9 : 6}" fill="${p.r.dubbio ? "#14161b" : on ? "#fff" : c}" stroke="${on ? "#fff" : p.r.dubbio ? c : "#14161b"}" stroke-width="1.5"${sqSel != null && !on ? ' opacity=".45"' : ""}/>`; };
  return { svg: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${g}${pt.filter(p => p.id !== sqSel).map(cer).join("")}${pt.filter(p => p.id === sqSel).map(cer).join("")}${nomi.join("")}</svg>`, pt };
}
const SQ_TAB = [["Punto più basso", "basso"], ["Stacco", "stacco"], ["Atterraggio, più piegato", "atterra"]], SQ_ANG = [["k", "Gin."], ["h", "Anca"], ["a", "Cav."], ["tr", "Tronco"]];
function sqDisegna() { // ridisegna tutto con i dati già letti (anche quando si tocca un giocatore)
  const { nomi, R, M, manca, attesa, giorno } = sqD, box = $("sqBox"); if (!R.some(r => r.atletaId === sqSel)) sqSel = null;
  $("sqSalti").innerHTML = nomi.map(n => `<button data-s="${esc(n)}" class="${n === sqSalto ? "on" : ""}">${esc(n)}</button>`).join(""); $("sqSalti").classList.toggle("hidden", !nomi.length);
  if (!R.length) { box.innerHTML = `<p class="taEmpty">Nessuna prova analizzata: apri la Giornata e tocca "Analizza tutto"</p>`; $("sqBar").classList.add("hidden"); return; }
  const data = ts => new Date(ts).toLocaleDateString("it-IT", { day: "numeric", month: "short" }), g0 = data(giorno), dubbi = R.filter(r => r.dubbio), h = M.find(m => m.k === "h"), hs = R.map(r => r.sq.h).filter(x => x != null);
  const info = [`${R.length} ${R.length === 1 ? "giocatore" : "giocatori"}`, `ultima prova di ognuno, la più recente è del ${g0}`, `altezza mediana ${sqV(h, h.med)} (da ${taV(Math.min(...hs))} a ${taV(Math.max(...hs))})`];
  const righe = []; if (manca.length) righe.push(`Senza un ${esc(sqSalto)} misurato: ${manca.map(esc).join(", ")}.`); if (attesa) righe.push(`${attesa === 1 ? "1 giocatore ha una prova più recente" : `${attesa} giocatori hanno una prova più recente`} ancora da analizzare.`);
  const cmv = R.filter(r => r.cmv).length; if (cmv) righe.push(`L'anca scende di 1 cm o più prima della spinta in ${cmv} ${cmv === 1 ? "prova" : "prove"} su ${R.length}: altezza e punto di partenza ne risentono.`);
  if (dubbi.length) righe.push(`Da controllare nel video, fuori dalla mediana e dalle indicazioni: ${dubbi.map(r => esc(r.nome)).join(", ")}.`);
  const card = r => `<button class="sqCard${r.atletaId === sqSel ? " on" : ""}" data-id="${esc(r.atletaId)}"><span class="hd">${avaHtml(r.g)}<b>${esc(r.nome)}</b>${data(r.ts) !== g0 ? `<small>${data(r.ts)}</small>` : ""}</span><span class="al">${taV(r.sq.h)}<small>cm</small></span>${sqFigura(r.sq)}<span class="nt">${r.dubbio ? "Da controllare" : r.note.slice(0, 2).map(n => n.t).join("<br>") || (h.lim == null ? "" : "Nel gruppo")}</span></button>`;
  const ind = M.flatMap(m => [[m.giu, -1], [m.su, 1]].map(([t, s]) => ({ m, t, L: R.filter(r => r.fuori[m.k] === s) }))).filter(x => x.L.length);
  const cl = (q, f) => ` class="q-${q}${f ? " fu" : ""}"`, cella = (r, q, c) => { const v = r.sq[q]?.[c], m = { basso: { k: "gin" }, stacco: { h: "hS", tr: "trS" }, atterra: { k: "kL" } }[q][c], f = m && r.fuori[m]; return `<td${cl(q, f)}>${taGr(v)}${f ? `<i>${f < 0 ? "▼" : "▲"}</i>` : ""}</td>`; };
  const mediana = (q, c) => { const v = R.filter(r => !r.dubbio).map(r => r.sq[q]?.[c]).filter(x => x != null).sort((a, b) => a - b), n = v.length; return n ? (v[(n - 1) >> 1] + v[n >> 1]) / 2 : null; };
  const gin = M.find(m => m.k === "gin"), kL = M.find(m => m.k === "kL"), trL = M.find(m => m.k === "trL");
  box.innerHTML = `<div class="sqInfo"><p>${info.join(" · ")}</p>${righe.map(t => `<p class="t3">${t}</p>`).join("")}</div>
    <div class="sqGr">${R.map(card).join("")}</div>
    <p class="sqLeg">Figure disegnate dagli angoli misurati: punto più basso, stacco, atterraggio. <span style="--c:${SQ_COL.k}">Ginocchio</span><span style="--c:${SQ_COL.h}">Anca</span><span style="--c:${SQ_COL.a}">Caviglia</span></p>
    ${h.lim == null ? "" : `<div class="taSec"><h3>Indicazioni</h3><p class="sqSot">Chi si allontana dalla mediana del gruppo più dell'errore di misura. È una prova sola: prima di decidere, confermala con una seconda.</p><div class="sqInd">${ind.map(x => `<div style="--c:${SQ_COL[x.m.c]}"><span>${x.t}</span><p>${x.L.map(r => `<button data-id="${esc(r.atletaId)}" class="${r.atletaId === sqSel ? "on" : ""}">${esc(r.nome)} <small>${sqV(x.m, r.sq[x.m.k])}</small></button>`).join("")}</p></div>`).join("") || "<p>Nessuno fuori dal gruppo.</p>"}</div></div>`}
    <div class="taSec"><h3>Profilo</h3><p class="sqSot">Ogni punto è un giocatore: toccalo per seguirlo in tutta la pagina. Linea = mediana${h.lim == null ? "" : ", fascia = errore di misura"}${dubbi.length ? ", punto vuoto = da controllare" : ""}.</p><div id="sqPro">${M.map(m => `<div class="sqRiga" data-m="${m.k}"><span><b>${m.n}</b><small></small></span><div class="sqPl"></div></div>`).join("")}</div></div>
    <div class="sqDue"><div class="taSec"><h3>Quanto scende e quanto salta</h3><div class="sqMap" id="sqMapA"></div></div><div class="taSec"><h3>Come atterra</h3><div class="sqMap" id="sqMapB"></div></div></div>
    <div class="taSec"><h3>Angoli</h3>${h.lim == null ? "" : `<p class="sqSot">▲ ▼ = sopra o sotto la mediana più dell'errore di misura. Tocca una riga per scegliere il giocatore.</p>`}<div class="sqFasi">${[["Più basso", "basso"], ["Stacco", "stacco"], ["Atterraggio", "atterra"]].map(([n, q]) => `<button data-f="${q}">${n}</button>`).join("")}</div><div class="sqTab"><table class="taTab"><tr class="gr"><th></th><th></th>${SQ_TAB.map(([n]) => `<th colspan="4">${n}</th>`).join("")}</tr><tr><th></th><th>Altezza</th>${SQ_TAB.map(([, q]) => SQ_ANG.map(([, n]) => `<th${cl(q)}>${n}</th>`).join("")).join("")}</tr>
      ${R.map(r => `<tr data-id="${esc(r.atletaId)}" class="${r.atletaId === sqSel ? "on" : ""}"><td>${esc(r.nome)}</td><td${r.fuori.h ? ' class="fu"' : ""}>${taV(r.sq.h)}${r.fuori.h ? `<i>${r.fuori.h < 0 ? "▼" : "▲"}</i>` : ""}</td>${SQ_TAB.map(([, q]) => SQ_ANG.map(([c]) => cella(r, q, c)).join("")).join("")}</tr>`).join("")}
      <tr class="med"><td>Mediana</td><td>${taV(h.med)}</td>${SQ_TAB.map(([, q]) => SQ_ANG.map(([c]) => `<td${cl(q)}>${taGr(mediana(q, c))}</td>`).join("")).join("")}</tr></table></div></div>`;
  sqFaseUi(); const sel = R.find(r => r.atletaId === sqSel), metti = (el, d) => { el.innerHTML = d.svg; el._pt = d.pt; };
  for (const el of box.querySelectorAll(".sqRiga")) { const m = M.find(x => x.k === el.dataset.m); el.querySelector("small").textContent = sel ? `${sqV(m, sel.sq[m.k])} · mediana ${sqV(m, m.med)}` : `mediana ${sqV(m, m.med)}`; const pl = el.querySelector(".sqPl"); metti(pl, sqStriscia(m, R, pl.clientWidth)); }
  const A = $("sqMapA"), Bm = $("sqMapB");
  metti(A, sqMappa(R, gin, h, A.clientWidth, 340, { nx: "Ginocchio più piegato prima dello stacco", ny: "Altezza, cm" }));
  metti(Bm, sqMappa(R, kL, trL, Bm.clientWidth, 340, { nx: "Ginocchio più piegato in atterraggio", ny: "Tronco massimo in avanti", rigaY: { v: 30, t: "sotto 30°: tronco dritto" } }));
  $("sqBar").classList.toggle("hidden", !sel); if (sel) $("sqBar").querySelector("span").innerHTML = `<b>${esc(sel.nome)}</b><small>${esc(sqSalto)} · ${taV(sel.sq.h)} cm · ${data(sel.ts)}</small>`;
}
function sqFaseUi() { $("sqBox").dataset.fase = sqFase; $("sqBox").querySelectorAll(".sqFasi button").forEach(b => b.classList.toggle("on", b.dataset.f === sqFase)); }
async function sqRender() { sqD = await sqDati(); if (sqOpen) sqDisegna(); }
async function sqApri() {
  if (tl?.state === "vai" || tl?.state === "cmj") return; // non durante una prova
  sqOpen = true; sqSel = null; $("sqOv").classList.remove("hidden"); $("sqBox").scrollTop = 0; await sqRender();
}
function sqChiudi() { sqOpen = false; $("sqOv").classList.add("hidden"); if (tgOpen) tgRender(); }
function sqScegli(id) { sqSel = id === sqSel ? null : id; sqDisegna(); }
document.querySelectorAll("[data-squadra]").forEach(b => b.addEventListener("click", sqApri));
$("sqClose").addEventListener("click", sqChiudi);
$("sqSalti").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { sqSalto = b.dataset.s; $("sqBox").scrollTop = 0; sqRender(); } });
$("sqBox").addEventListener("click", e => {
  const f = e.target.closest(".sqFasi button")?.dataset.f; if (f) { sqFase = f; sqFaseUi(); return; }
  const pl = e.target.closest(".sqPl, .sqMap");
  if (pl?._pt) { const q = pl.getBoundingClientRect(), x = e.clientX - q.left, y = e.clientY - q.top; let b = null; for (const p of pl._pt) { const d = Math.hypot(p.x - x, p.y - y); if (d < 26 && (!b || d < b.d)) b = { d, id: p.id }; } if (b) sqScegli(b.id); return; }
  const id = e.target.closest("[data-id]")?.dataset.id; if (id != null) sqScegli(sqD.R.find(r => String(r.atletaId) === id)?.atletaId);
});
$("sqVai").addEventListener("click", () => { const r = sqD?.R.find(x => x.atletaId === sqSel); if (r) { taAth = { id: r.atletaId, cognome: r.atleta }; taApriElenco(r.id, r.giorno); } });
$("sqVia").addEventListener("click", () => sqScegli(sqSel));
let sqGiro = 0; addEventListener("resize", () => { cancelAnimationFrame(sqGiro); sqGiro = requestAnimationFrame(() => { if (sqOpen && sqD) sqDisegna(); }); });

// ---------- Avvio ----------
// La camera parte quando si entra in Allenamento o nel Test; il modello si carica subito in sottofondo.
let modelP = null, camP = null;
const loadModel = () => modelP ||= initModel().catch(e => { modelP = null; throw e; }); // se fallisce, il prossimo tentativo riparte da capo
const camLive = () => !!video.srcObject?.getVideoTracks?.().some(t => t.readyState === "live");
const camErr = e => ({ NotAllowedError: "Serve il permesso della camera: tocca Riprova e poi Consenti", NotFoundError: "Camera non trovata", NotReadableError: "La camera è occupata da un'altra app" }[e.name] || `Camera non disponibile (${e.message || e.name})`);
async function openCamera() {
  if (camLive()) return;
  camP ||= startCamera().finally(() => { camP = null; }); // un'apertura alla volta
  await camP; keepAwake();
  if (!loopOn) { loopOn = true; schedule(); }
}
async function startCam() {
  try { if (!camLive()) { camState("Avvio la camera…"); await openCamera(); } }
  catch (e) { console.error(e); camState(camErr(e), true); return; }
  try { if (!landmarker) { camState("Carico il modello…"); await loadModel(); } }
  catch (e) { console.error(e); camState("Il modello non si è caricato", true); return; }
  camState("");
}
retryBtn.addEventListener("click", startCam);
// Al ritorno dal background iPadOS può aver chiuso la camera: riparte da sola
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !video.srcObject) return;
  if (!camLive()) startCam(); else video.play().catch(() => {});
});

applyProfile(); // tibia, peso, soglia, recupero, velocità minima e carico dell'atleta aperto
renderAthlete(); tsRender(); figHome(); homeUi();
loadModel().catch(e => console.error(e)); // l'errore si vede entrando in Allenamento o nel Test, con Riprova
