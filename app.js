// SQUAT ANGLE TRAINER — Step 1: camera, scheletro, angolo ginocchio live
import { FilesetResolver, PoseLandmarker, DrawingUtils }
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
const draw   = new DrawingUtils(ctx);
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

// ---------- Disegno ----------
function drawLeg(lm, idx, color) {
  const pts = idx.map(i => lm[i]);
  if (Math.min(...pts.map(p => p.visibility ?? 0)) < MIN_VIS) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = p.x * canvas.width, y = p.y * canvas.height;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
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
      draw.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: "rgba(255,255,255,0.6)", lineWidth: 3 });
      draw.drawLandmarks(lm, { color: "#fff", radius: 3 });
      const s = pickSide(lm);
      const idx = s === "SX" ? LEFT : RIGHT;
      drawLeg(lm, idx, "#ffcc00");
      sideEl.textContent = s;
      const angle = kneeAngle(lm, idx);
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
