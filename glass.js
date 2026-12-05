// "Dynamic glass": kaca yang bereaksi pada sentuhan, kemiringan HP, dan isi kamera.
//
//  1. Kilau (specular) dan cahaya tepi mengikuti jari / gyroscope, lalu melayang pelan saat diam.
//  2. Tekan = kaca membal seperti cairan (lihat style.css, .is-pressed).
//  3. Refraksi tepi lewat filter SVG pada backdrop-filter. Hanya Chromium yang mendukung,
//     di browser lain kaca tetap tampil sebagai blur + saturasi.
//  4. Tint kaca disesuaikan dengan kecerahan gambar kamera (setAmbient).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const ua = navigator.userAgent;
const CAN_REFRACT = /Chrome\//.test(ua) && !/CriOS|FxiOS|Firefox/.test(ua);

/** Peta displacement: nol di tengah, mendorong sampel ke dalam di dekat tepi membulat. */
function refractionMap(w, h, radius, bezel) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const d = img.data;
  const hx = w / 2, hy = h / 2;
  const r = Math.min(radius, hx, hy);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx, py = y + 0.5 - hy;
      const qx = Math.abs(px) - (hx - r), qy = Math.abs(py) - (hy - r);
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
      const outside = Math.hypot(ox, oy);
      const sdf = outside + Math.min(Math.max(qx, qy), 0) - r;
      const depth = -sdf;

      let dx = 0, dy = 0;
      if (depth > 0 && depth < bezel) {
        const s = Math.pow(1 - depth / bezel, 2.2);
        let nx, ny;
        if (ox > 0 || oy > 0) {
          nx = Math.sign(px) * ox / (outside || 1);
          ny = Math.sign(py) * oy / (outside || 1);
        } else if (qx > qy) { nx = Math.sign(px); ny = 0; }
        else { nx = 0; ny = Math.sign(py); }
        dx = -nx * s;
        dy = -ny * s;
      }
      const i = (y * w + x) * 4;
      d[i] = 128 + dx * 127;
      d[i + 1] = 128 + dy * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export function initGlass() {
  const root = document.documentElement;
  const els = [...document.querySelectorAll('.glass')];
  const defs = document.getElementById('glass-defs');

  /* ---- sumber cahaya: jari > gyroscope > melayang ---- */
  let pointer = null;
  let lastPointerAt = -Infinity;
  let tiltX = 0, tiltY = 0;
  let dirty = true;

  addEventListener('pointermove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    lastPointerAt = performance.now();
    dirty = true;
  }, { passive: true });
  addEventListener('pointerdown', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    lastPointerAt = performance.now();
    dirty = true;
  }, { passive: true });

  const onTilt = (e) => {
    if (e.gamma == null) return;
    tiltX = clamp(e.gamma / 30, -1, 1);
    tiltY = clamp(((e.beta ?? 45) - 45) / 30, -1, 1);
    dirty = true;
  };

  async function enableMotion() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' &&
          typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission(); // iOS: harus dari tap
        if (res !== 'granted') return;
      }
      addEventListener('deviceorientation', onTilt, { passive: true });
    } catch { /* tanpa gyroscope kilau tetap bergerak lewat jari dan drift */ }
  }

  /* ---- tekan = membal ---- */
  const release = () => document.querySelectorAll('.is-pressed').forEach((n) => n.classList.remove('is-pressed'));
  addEventListener('pointerdown', (e) => e.target.closest?.('[data-press]')?.classList.add('is-pressed'));
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  addEventListener('blur', release);

  /* ---- loop pencahayaan ---- */
  function light(now) {
    const t = now / 1000;
    const usingPointer = pointer && now - lastPointerAt < 2500;
    if (usingPointer || !reducedMotion || dirty) {
      const vw = innerWidth, vh = innerHeight;
      const L = usingPointer
        ? pointer
        : {
            x: vw * (0.5 + (reducedMotion ? 0 : 0.38 * Math.sin(t * 0.35)) + tiltX * 0.35),
            y: vh * (0.12 + (reducedMotion ? 0 : 0.06 * Math.cos(t * 0.5)) + tiltY * 0.1),
          };
      for (const el of els) {
        if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        const lx = clamp(((L.x - r.left) / r.width) * 100, -30, 130);
        const ly = clamp(((L.y - r.top) / r.height) * 100, -60, 160);
        const angle = Math.atan2(L.y - (r.top + r.height / 2), L.x - (r.left + r.width / 2)) * 180 / Math.PI + 90;
        el.style.setProperty('--lx', `${lx.toFixed(1)}%`);
        el.style.setProperty('--ly', `${ly.toFixed(1)}%`);
        el.style.setProperty('--la', `${angle.toFixed(0)}deg`);
      }
      dirty = false;
    }
    requestAnimationFrame(light);
  }
  requestAnimationFrame(light);

  /* ---- refraksi tepi (Chromium) ---- */
  let filterSeq = 0;
  function applyRefraction(el) {
    if (!CAN_REFRACT || !defs) return;
    const r = el.getBoundingClientRect();
    const w = Math.round(r.width), h = Math.round(r.height);
    if (w < 8 || h < 8) return;
    const cs = getComputedStyle(el);
    const radius = parseFloat(cs.borderTopLeftRadius) || 20;
    const bezel = Math.min(radius * 0.85, 16);

    if (!el.dataset.lensId) el.dataset.lensId = `lens-${++filterSeq}`;
    const id = el.dataset.lensId;
    const href = refractionMap(w, h, radius, bezel);
    const markup =
      `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
      `<feImage href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="map" scale="26" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter>`;
    defs.querySelector(`#${id}`)?.remove();
    defs.insertAdjacentHTML('beforeend', markup);
    el.style.backdropFilter = `url(#${id}) blur(var(--g-blur)) saturate(1.9) brightness(1.06)`;
  }

  const sized = new WeakMap();
  const ro = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const key = `${Math.round(contentRect.width)}x${Math.round(contentRect.height)}`;
      if (sized.get(target) === key) continue;
      sized.set(target, key);
      applyRefraction(target);
    }
  });
  if (CAN_REFRACT) els.forEach((el) => ro.observe(el));

  /* ---- tint mengikuti kecerahan gambar kamera ---- */
  function setAmbient(luma) {
    // luma 0..1. Latar terang butuh kaca lebih gelap agar teks tetap terbaca.
    const a1 = 0.26 - luma * 0.12;
    const a2 = 0.08 - luma * 0.03;
    const dark = clamp((luma - 0.4) * 0.45, 0, 0.26);
    root.style.setProperty('--g-a1', a1.toFixed(3));
    root.style.setProperty('--g-a2', a2.toFixed(3));
    root.style.setProperty('--g-dark', dark.toFixed(3));
  }

  return { enableMotion, setAmbient, refresh: () => els.forEach(applyRefraction) };
}
