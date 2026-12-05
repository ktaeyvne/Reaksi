import { GestureTracker, REACTIONS } from './gestures.js';
import { EffectsEngine } from './effects.js';
import { initGlass } from './glass.js';

/* MediaPipe versi lawas (paket npm @mediapipe/hands) membawa file model di dalam paketnya,
   jadi cukup satu CDN. Versi dikunci agar perilakunya tidak berubah diam-diam. */
const MP_HANDS = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240';
const MP_FACE = 'https://cdn.jsdelivr.net/npm/@mediapipe/face_detection@0.4.1646425229';
const TRACKER_LOAD_TIMEOUT_MS = 25000;
const LONG_PRESS_MS = 350;
const MAX_DPR = 2;

const $ = (sel) => document.querySelector(sel);
const canvas = $('#stage');
const ctx = canvas.getContext('2d', { alpha: false });
const video = $('#cam');

const params = new URLSearchParams(location.search);
const engine = new EffectsEngine();
const tracker = new GestureTracker();
const glass = initGlass();

const state = {
  mode: 'intro',        // intro | camera | demo
  facing: 'user',
  stream: null,
  trackersReady: false,
  hands: null,
  face: null,
  busy: false,
  frame: 0,
  failures: 0,
  handCount: 0,
  noFaceFrames: 0,
  // geometri cover-fit video di layar, diisi tiap frame
  view: { dw: 0, dh: 0, ox: 0, oy: 0 },
  luma: 0.35,
  lastLumaAt: 0,
};

/* ---------- ukuran canvas ---------- */
let W = 0, H = 0, dpr = 1;
function resize() {
  W = innerWidth;
  H = innerHeight;
  dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  engine.resize(W, H);
}
addEventListener('resize', resize);
resize();

/* ---------- UI kecil ---------- */
let toastTimer = 0;
function toast(message, ms = 2800) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function setStatus(text, emoji = '') {
  $('#status-text').textContent = text;
  $('#status-emoji').textContent = emoji;
}

const byId = Object.fromEntries(REACTIONS.map((r) => [r.id, r]));

/* dock reaksi manual (juga berguna bila deteksi tangan tidak tersedia) */
function buildDock() {
  const box = $('#dock-scroll');
  box.replaceChildren(...REACTIONS.map((r) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'react';
    b.dataset.reaction = r.id;
    b.setAttribute('aria-label', `${r.label}. ${r.hint}`);
    b.innerHTML = '<span class="emo" aria-hidden="true"></span><span class="lbl"></span>';
    b.querySelector('.emo').textContent = r.emoji;
    b.querySelector('.lbl').textContent = r.label;
    return b;
  }));
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.react');
    if (!btn) return;
    const id = btn.dataset.reaction;
    const lowAnchor = id === 'thumbsUp' || id === 'thumbsDown' ? { x: W / 2, y: H * 0.56 } : null;
    engine.trigger(id, lowAnchor || { x: W / 2, y: H * 0.5 });
    flashDockButton(id);
  });
}

function flashDockButton(id) {
  const btn = document.querySelector(`.react[data-reaction="${id}"]`);
  if (!btn) return;
  btn.classList.add('lit');
  setTimeout(() => btn.classList.remove('lit'), 1200);
}

function buildHelp() {
  $('#help-list').replaceChildren(...REACTIONS.map((r) => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="emo" aria-hidden="true"></div><div><b></b><span></span></div>';
    li.querySelector('.emo').textContent = r.emoji;
    li.querySelector('b').textContent = r.label;
    li.querySelector('span').textContent = r.hint;
    return li;
  }));
}

/* ---------- kamera ---------- */
const cameraErrors = {
  NotAllowedError: 'Izin kamera ditolak. Buka pengaturan situs di browser dan izinkan kamera, lalu coba lagi.',
  PermissionDeniedError: 'Izin kamera ditolak. Buka pengaturan situs di browser dan izinkan kamera, lalu coba lagi.',
  NotFoundError: 'Tidak ada kamera yang ditemukan di perangkat ini.',
  NotReadableError: 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.',
  OverconstrainedError: 'Kamera yang diminta tidak tersedia di perangkat ini.',
};

async function openCamera(facing) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    const err = new Error('insecure');
    err.name = 'InsecureContext';
    throw err;
  }
  state.stream?.getTracks().forEach((t) => t.stop());
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  state.stream = stream;
  state.facing = facing;
  video.srcObject = stream;
  await video.play();
}

const mirrored = () => state.facing === 'user';

function showIntroError(message) {
  const el = $('#intro-error');
  el.textContent = message;
  el.hidden = false;
}

async function enterApp(mode) {
  state.mode = mode;
  $('#intro').hidden = true;
  $('#app').hidden = false;
  glass.refresh();
}

async function startCamera() {
  $('#intro-error').hidden = true;
  glass.enableMotion(); // iOS meminta izin gyroscope dari tap ini
  try {
    await openCamera(state.facing);
  } catch (err) {
    if (err.name === 'InsecureContext') {
      showIntroError('Kamera hanya bisa dipakai lewat HTTPS atau localhost. Buka halaman ini dari alamat https://.');
    } else {
      showIntroError(cameraErrors[err.name] || `Kamera gagal dibuka (${err.name || 'error'}).`);
    }
    return;
  }
  await enterApp('camera');
  setStatus('Memuat pelacak tangan…');
  requestWakeLock();
  loadTrackers();
}

function startDemo() {
  glass.enableMotion();
  enterApp('demo');
  setStatus('Mode demo', '✨');
  toast('Tanpa kamera. Ketuk reaksi di bawah untuk mencoba efeknya.');
}

async function flipCamera() {
  if (state.mode !== 'camera') return;
  const next = state.facing === 'user' ? 'environment' : 'user';
  try {
    await openCamera(next);
    tracker.reset();
    engine.setHead(null);
    engine.setHeld(null);
  } catch (err) {
    toast(cameraErrors[err.name] || 'Tidak bisa berganti kamera.');
    try { await openCamera(state.facing); } catch { /* biarkan */ }
  }
}

async function requestWakeLock() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* opsional */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.mode === 'camera') requestWakeLock();
});

/* ---------- pelacakan (MediaPipe) ---------- */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Gagal memuat ${src}`));
    document.head.appendChild(s);
  });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Waktu habis memuat pelacak')), ms)),
  ]);
}

async function loadTrackers() {
  try {
    await withTimeout((async () => {
      await Promise.all([loadScript(`${MP_HANDS}/hands.js`), loadScript(`${MP_FACE}/face_detection.js`)]);

      const hands = new window.Hands({ locateFile: (f) => `${MP_HANDS}/${f}` });
      hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
      hands.onResults(onHands);

      const face = new window.FaceDetection({ locateFile: (f) => `${MP_FACE}/${f}` });
      face.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
      face.onResults(onFace);

      await Promise.all([hands.initialize(), face.initialize()]);
      state.hands = hands;
      state.face = face;
    })(), TRACKER_LOAD_TIMEOUT_MS);

    state.trackersReady = true;
    setStatus('Tunjukkan tanganmu');
    trackLoop();
  } catch (err) {
    console.warn(err);
    state.trackersReady = false;
    setStatus('Pelacakan mati', '⚠️');
    toast('Pelacak tangan gagal dimuat. Periksa koneksi internet. Tombol reaksi manual tetap berfungsi.', 5000);
  }
}

const nextFrame = (cb) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(cb) : requestAnimationFrame(cb));

async function trackLoop() {
  if (!state.trackersReady || state.mode !== 'camera') return;
  if (!state.busy && video.readyState >= 2 && video.videoWidth > 0) {
    state.busy = true;
    try {
      await state.hands.send({ image: video });
      if ((state.frame++ & 1) === 0) await state.face.send({ image: video });
      state.failures = 0;
    } catch (err) {
      console.warn(err);
      if (++state.failures > 15) {
        state.trackersReady = false;
        setStatus('Pelacakan mati', '⚠️');
        toast('Pelacakan berhenti karena error berulang. Muat ulang halaman untuk mencoba lagi.', 5000);
      }
    }
    state.busy = false;
  }
  nextFrame(trackLoop);
}

/** Koordinat ternormalisasi video -> piksel layar (memperhitungkan cover-fit dan cermin). */
function toScreen(nx, ny) {
  const { dw, dh, ox, oy } = state.view;
  const x = nx * dw + ox;
  return { x: mirrored() ? W - x : x, y: ny * dh + oy };
}

function onHands(results) {
  const hands = results.multiHandLandmarks || [];
  state.handCount = hands.length;
  const aspect = video.videoWidth / (video.videoHeight || 1);
  const g = tracker.update(hands, aspect);

  if (g.rising && g.anchor) {
    engine.trigger(g.name, toScreen(g.anchor.x, g.anchor.y));
    flashDockButton(g.name);
  }
  engine.setHeld(g.name);

  if (g.name) setStatus(byId[g.name].label, byId[g.name].emoji);
  else if (hands.length) setStatus('Tangan terdeteksi', '✋');
  else setStatus('Tunjukkan tanganmu');
}

function onFace(results) {
  const d = results.detections?.[0];
  const bb = d?.boundingBox || d?.locationData?.relativeBoundingBox;
  if (!bb) {
    // wajah hilang beberapa kali berturut-turut: pakai posisi bawaan
    if (++state.noFaceFrames > 12) engine.setHead(null);
    return;
  }
  state.noFaceFrames = 0;
  const cx = bb.xCenter ?? bb.xmin + bb.width / 2;
  const cy = bb.yCenter ?? bb.ymin + bb.height / 2;
  const c = toScreen(cx, cy);
  engine.setHead({ x: c.x, y: c.y, w: bb.width * state.view.dw, h: bb.height * state.view.dh });
}

/* ---------- render ---------- */
let lastT = performance.now();

function drawVideo() {
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(W / vw, H / vh);
  const dw = vw * s, dh = vh * s;
  const ox = (W - dw) / 2, oy = (H - dh) / 2;
  state.view = { dw, dh, ox, oy };
  ctx.save();
  if (mirrored()) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  ctx.drawImage(video, ox, oy, dw, dh);
  ctx.restore();
}

function drawDemoBackground(t) {
  ctx.fillStyle = '#0b0a14';
  ctx.fillRect(0, 0, W, H);
  const blobs = [
    ['255,45,85', 0.0, 0.3], ['94,92,230', 2.1, 0.5], ['255,176,32', 4.0, 0.7], ['48,209,88', 5.6, 0.4],
  ];
  for (const [rgb, ph, base] of blobs) {
    const x = W * (0.5 + 0.38 * Math.sin(t * 0.25 + ph));
    const y = H * (base + 0.14 * Math.cos(t * 0.31 + ph));
    const r = Math.max(W, H) * 0.5;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},0.55)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  state.view = { dw: W, dh: H, ox: 0, oy: 0 };
}

const lumaCanvas = document.createElement('canvas');
lumaCanvas.width = lumaCanvas.height = 16;
const lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true });

function sampleLuma(now) {
  if (now - state.lastLumaAt < 300) return;
  state.lastLumaAt = now;
  try {
    lumaCtx.drawImage(canvas, 0, 0, 16, 16);
    const px = lumaCtx.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    const target = sum / (px.length / 4) / 255;
    state.luma += (target - state.luma) * 0.35;
    glass.setAmbient(state.luma);
  } catch { /* canvas tidak terbaca: biarkan tint bawaan */ }
}

function frame(now) {
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;

  if (state.mode !== 'intro') {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.mode === 'camera' && video.readyState >= 2 && video.videoWidth) drawVideo();
    else drawDemoBackground(now / 1000);
    engine.update(dt);
    engine.draw(ctx);
    sampleLuma(now);
  }
  requestAnimationFrame(frame);
}

/* ---------- foto dan video ---------- */
async function saveBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Reaksi' });
      return 'dibagikan';
    }
  } catch (err) {
    if (err.name === 'AbortError') return 'dibatalkan';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'tersimpan';
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

function takePhoto() {
  const f = $('#flash');
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
  canvas.toBlob(async (blob) => {
    if (!blob) { toast('Foto gagal dibuat.'); return; }
    const result = await saveBlob(blob, `reaksi-${stamp()}.jpg`);
    if (result !== 'dibatalkan') toast(result === 'dibagikan' ? 'Foto dibagikan' : 'Foto tersimpan');
  }, 'image/jpeg', 0.92);
}

let recorder = null;
let recChunks = [];
let recTimer = 0;
let recStart = 0;

function pickMime() {
  const options = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return options.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

function startRecording() {
  if (!window.MediaRecorder || !canvas.captureStream) {
    toast('Browser ini belum mendukung rekam video. Foto tetap bisa diambil.');
    return false;
  }
  const mime = pickMime();
  try {
    recorder = new MediaRecorder(canvas.captureStream(30), mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : undefined);
  } catch (err) {
    console.warn(err);
    toast('Rekam video gagal dimulai.');
    return false;
  }
  recChunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  recorder.onstop = async () => {
    const type = recorder.mimeType || mime || 'video/webm';
    const blob = new Blob(recChunks, { type });
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const result = await saveBlob(blob, `reaksi-${stamp()}.${ext}`);
    if (result !== 'dibatalkan') toast(result === 'dibagikan' ? 'Video dibagikan' : 'Video tersimpan');
  };
  recorder.start(250);

  recStart = performance.now();
  $('#rec').hidden = false;
  $('#shutter').classList.add('recording');
  recTimer = setInterval(() => {
    const s = Math.floor((performance.now() - recStart) / 1000);
    $('#rec-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
  return true;
}

function stopRecording() {
  if (!recorder) return;
  clearInterval(recTimer);
  if (recorder.state !== 'inactive') recorder.stop();
  recorder = null;
  $('#rec').hidden = true;
  $('#rec-time').textContent = '0:00';
  $('#shutter').classList.remove('recording');
}

function bindShutter() {
  const btn = $('#shutter');
  let pressTimer = 0;
  let longPress = false;

  btn.addEventListener('pointerdown', (e) => {
    btn.setPointerCapture?.(e.pointerId);
    longPress = false;
    pressTimer = setTimeout(() => { longPress = startRecording(); }, LONG_PRESS_MS);
  });
  const end = () => {
    clearTimeout(pressTimer);
    if (recorder) stopRecording();
    else if (!longPress && pressTimer) takePhoto();
    pressTimer = 0;
  };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', () => { clearTimeout(pressTimer); pressTimer = 0; stopRecording(); });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); takePhoto(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopRecording(); });
}

/* ---------- pasang semua ---------- */
buildDock();
buildHelp();
bindShutter();

$('#start').addEventListener('click', startCamera);
$('#demo').addEventListener('click', startDemo);
$('#flip').addEventListener('click', flipCamera);

const help = $('#help');
$('#help-open').addEventListener('click', () => help.showModal());
$('#help-close').addEventListener('click', () => help.close());
help.addEventListener('click', (e) => { if (e.target === help) help.close(); });

if (params.has('demo')) startDemo();

// Hook uji, hanya aktif dengan ?debug: memicu efek tanpa kamera.
if (params.has('debug')) window.__reaksi = { engine, state };

requestAnimationFrame(frame);
