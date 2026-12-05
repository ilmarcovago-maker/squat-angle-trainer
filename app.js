// SQUAT ANGLE TRAINER — Step 1: camera, scheletro, angolo ginocchio live
import { FilesetResolver, PoseLandmarker }
  from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";

const WASM_URL  = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";
const MIN_VIS = 0.5; // sotto questa visibilità l'angolo non viene mostrato
const SIDE_HYST = 0.1;
const REARM_ANGLE = 150; // sopra questo angolo: ripetizione contata + beep riarmato
const THR_STEP = 5, THR_MIN = 30, THR_MAX = 170; // margine di visibilità per cambiare lato (evita sfarfallio)

// Indici BlazePose: anca, ginocchio, caviglia
const LEFT  = [23, 25, 27];
const RIGHT = [24, 26, 28];

const video  = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx    = canvas.getContext("2d");
const angEl  = document.getElementById("ang");
const sideEl = document.getElementById("side");
const fpsEl  = document.getElementById("fps");
const btn    = document.getElementById("startBtn");
const overlay = document.getElementById("overlay");
const statusEl = document.getElementById("status");

let landmarker = null;
let threshold = 90;   // soglia beep (°)
let active = false;   // sessione Start/Stop
let armed = true;     // true = può suonare alla prossima discesa
let reps = 0;
let audioCtx = null;
let side = null; // "SX" | "DX": lato più vicino alla camera
let lastVideoTime = -1;
let fpsCount = 0, fpsT0 = performance.now();

function setStatus(msg) { statusEl.textContent = msg; }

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
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width:  { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
    },
  });
  video.srcObject = stream;
  await video.play();
  // Il canvas lavora alla risoluzione nativa del video: niente distorsione d'aspetto
  canvas.width  = video.videoWidth;
  canvas.height = video.videoHeight;
}

// Se l'iPad ruota, la risoluzione del video cambia
video.addEventListener("resize", () => {
  if (video.videoWidth && video.videoHeight) {
    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;
  }
});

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

function fmt(a) { return a == null ? "--" : `${Math.round(a)}°`; }

// ---------- Disegno (solo arto inferiore lato camera) ----------
const FOOT = { SX: [29, 31], DX: [30, 32] }; // tallone, punta
const COL = "#ffcc00";

function px(p) { return [p.x * canvas.width, p.y * canvas.height]; }

function drawLeg(lm, idx, s, angle) {
  const [H, K, A] = idx.map(i => px(lm[i]));
  const u = canvas.height / 120; // spessori proporzionali alla risoluzione
  const chain = [H, K, A];
  const footOk = FOOT[s].every(i => (lm[i].visibility ?? 0) >= MIN_VIS);
  const [He, Ft] = FOOT[s].map(i => px(lm[i]));

  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";

  // Arco dell'angolo al ginocchio (lato interno)
  if (angle != null) {
    const a1 = Math.atan2(H[1] - K[1], H[0] - K[0]);
    const a2 = Math.atan2(A[1] - K[1], A[0] - K[0]);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const r = 6 * u;
    ctx.beginPath();
    ctx.moveTo(K[0], K[1]);
    ctx.arc(K[0], K[1], r, a1, a1 + d, d < 0);
    ctx.closePath();
    ctx.fillStyle = "rgba(255,204,0,0.35)";
    ctx.fill();
  }

  // Segmenti: contorno scuro + linea colorata
  const path = () => {
    ctx.beginPath();
    chain.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    if (footOk) { ctx.moveTo(A[0], A[1]); ctx.lineTo(He[0], He[1]); ctx.lineTo(Ft[0], Ft[1]); ctx.lineTo(A[0], A[1]); }
  };
  path(); ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.lineWidth = 2.2 * u; ctx.stroke();
  path(); ctx.strokeStyle = COL; ctx.lineWidth = 1.3 * u; ctx.stroke();

  // Articolazioni
  for (const [x, y] of chain) {
    ctx.beginPath(); ctx.arc(x, y, 1.6 * u, 0, 2 * Math.PI);
    ctx.fillStyle = "#fff"; ctx.fill();
    ctx.lineWidth = 0.6 * u; ctx.strokeStyle = COL; ctx.stroke();
  }
  ctx.restore();
}

// ---------- Sessione: soglia + beep ----------
const thrValEl = document.getElementById("thrVal");
const sessBtn  = document.getElementById("sessBtn");
const repsEl   = document.getElementById("reps");

function setThreshold(v) {
  threshold = Math.max(THR_MIN, Math.min(THR_MAX, v));
  thrValEl.textContent = `${threshold}°`;
}
document.getElementById("thrMinus").addEventListener("click", () => setThreshold(threshold - THR_STEP));
document.getElementById("thrPlus").addEventListener("click",  () => setThreshold(threshold + THR_STEP));

sessBtn.addEventListener("click", () => {
  // AudioContext creato/sbloccato dentro un gesto utente (obbligatorio su iOS)
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();
  active = !active;
  armed = true;
  if (active) { reps = 0; repsEl.textContent = "0"; }
  sessBtn.textContent = active ? "Stop" : "Start";
  sessBtn.classList.toggle("on", active);
});

function beep() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = "square";
  osc.frequency.value = 1000;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + 0.22);
}

function checkThreshold(angle) {
  if (!active || angle == null) return;
  if (armed && angle <= threshold) { beep(); armed = false; }
  else if (!armed && angle >= REARM_ANGLE) {
    armed = true;
    reps++;
    repsEl.textContent = String(reps);
  }
}

// ---------- Loop ----------
function processFrame() {
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const res = landmarker.detectForVideo(video, performance.now());

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const lm = res.landmarks?.[0];
    if (lm) {
      const s = pickSide(lm);
      const idx = s === "SX" ? LEFT : RIGHT;
      sideEl.textContent = s;
      const angle = kneeAngle(lm, idx);
      if (angle != null) drawLeg(lm, idx, s, angle); // non disegna se l'arto è poco visibile
      angEl.textContent = fmt(angle);
      checkThreshold(angle);
    } else {
      angEl.textContent = "--";
    }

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

// ---------- Avvio ----------
btn.addEventListener("click", async () => {
  btn.disabled = true;
  setStatus("Avvio camera…");
  try {
    await startCamera();
    overlay.classList.add("hidden");
    schedule();
  } catch (e) {
    console.error(e);
    btn.disabled = false;
    setStatus(`Errore camera: ${e.message || e.name}`);
  }
});

(async () => {
  try {
    const delegate = await initModel();
    btn.textContent = "Avvia camera";
    btn.disabled = false;
    setStatus(`Modello pronto (${delegate}). Ripresa laterale, camera all'altezza del ginocchio.`);
  } catch (e) {
    console.error(e);
    btn.textContent = "Errore";
    setStatus(`Errore caricamento modello: ${e.message || e}`);
  }
})();
