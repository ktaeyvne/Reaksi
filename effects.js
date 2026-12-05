// Mesin efek reaksi ala FaceTime. Semua koordinat dalam piksel CSS layar.
// Tiap efek: begin() saat gestur terdeteksi, tick() tiap frame, draw() ke canvas 2D.

const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

const MAX_HOLD_SECONDS = 9; // efek yang "ditahan" tidak berjalan selamanya
const SUSTAIN_SECONDS = 0.7;

const IOS_COLORS = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ff375f'];

/* ---------- sprite hati (dibuat sekali) ---------- */
let heartSprite = null;
function getHeartSprite() {
  if (heartSprite) return heartSprite;
  const size = 160;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const s = size * 0.62;
  g.translate(size / 2, size / 2 + 4);

  const path = () => {
    g.beginPath();
    g.moveTo(0, 0.3 * s);
    g.bezierCurveTo(-0.55 * s, -0.05 * s, -0.5 * s, -0.55 * s, 0, -0.25 * s);
    g.bezierCurveTo(0.5 * s, -0.55 * s, 0.55 * s, -0.05 * s, 0, 0.3 * s);
    g.closePath();
  };
  g.shadowColor = 'rgba(255, 40, 80, 0.85)';
  g.shadowBlur = 22;
  path();
  const fill = g.createRadialGradient(-0.18 * s, -0.22 * s, s * 0.05, 0, 0, s * 0.62);
  fill.addColorStop(0, '#ff8aa0');
  fill.addColorStop(0.45, '#ff3b5c');
  fill.addColorStop(1, '#d1103a');
  g.fillStyle = fill;
  g.fill();
  g.shadowBlur = 0;

  g.save();
  path();
  g.clip();
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.beginPath();
  g.ellipse(-0.2 * s, -0.22 * s, 0.14 * s, 0.07 * s, -0.7, 0, TAU);
  g.fill();
  g.restore();

  heartSprite = c;
  return c;
}

/* ---------- kelas dasar ---------- */
class Effect {
  constructor() {
    this.life = 0;      // sisa detik efek dianggap "hidup"
    this.k = 0;         // intensitas halus 0..1
    this.heldTime = 0;
  }
  busy() { return false; }
  get active() { return this.life > 0 || this.k > 0.01 || this.busy(); }

  begin(env, anchor, duration) {
    this.life = duration;
    this.heldTime = 0;
    this.onStart(env, anchor);
  }

  tick(dt, env, name) {
    if (env.held === name) {
      if (this.heldTime < MAX_HOLD_SECONDS) {
        this.heldTime += dt;
        this.life = Math.max(this.life, SUSTAIN_SECONDS);
      }
    } else {
      this.heldTime = 0;
    }
    this.life = Math.max(0, this.life - dt);
    const target = this.life > 0 ? 1 : 0;
    this.k += (target - this.k) * Math.min(1, dt * (target ? 6 : 3.2));
    this.update(dt, env);
  }

  onStart() {}
  update() {}
  draw() {}
}

/* ---------- Hati ---------- */
class Hearts extends Effect {
  constructor() { super(); this.items = []; this.acc = 0; }
  busy() { return this.items.length > 0; }

  spawn(x, y, burst) {
    this.items.push({
      x, y,
      vx: rand(-60, 60) * (burst ? 1.6 : 1),
      vy: rand(-190, -80) * (burst ? 1.3 : 1),
      size: rand(30, 74),
      rot: rand(-0.4, 0.4),
      spin: rand(-0.6, 0.6),
      age: 0,
      max: rand(2.2, 3.4),
      phase: rand(0, TAU),
    });
  }

  onStart(env, anchor) {
    for (let i = 0; i < 14; i++) this.spawn(anchor.x + rand(-40, 40), anchor.y + rand(-30, 30), true);
  }

  update(dt, env) {
    if (this.life > 0) {
      this.acc += 7 * dt;
      while (this.acc >= 1) {
        this.acc -= 1;
        const a = rand(0, TAU), r = env.head.w * rand(0.7, 1.4);
        this.spawn(env.head.x + Math.cos(a) * r, env.head.y + Math.sin(a) * r * 0.9, false);
      }
    }
    for (const p of this.items) {
      p.age += dt;
      p.x += (p.vx + Math.sin(p.age * 3 + p.phase) * 38) * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
    }
    this.items = this.items.filter((p) => p.age < p.max);
  }

  draw(ctx) {
    const sprite = getHeartSprite();
    for (const p of this.items) {
      const pop = easeOutBack(clamp(p.age / 0.35, 0, 1));
      const fade = clamp((p.max - p.age) / 0.7, 0, 1);
      const s = p.size * pop * (160 / 100);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.drawImage(sprite, -s / 2, -s / 2, s, s);
      ctx.restore();
    }
  }
}

/* ---------- Jempol (gelembung kaca + emoji) ---------- */
class Bubbles extends Effect {
  constructor(emoji) { super(); this.emoji = emoji; this.items = []; }
  busy() { return this.items.length > 0; }

  onStart(env, anchor) {
    this.items = [{ x: anchor.x, y: anchor.y, r: 62, age: 0, max: 2.4, main: true, vx: 0 }];
    for (let i = 0; i < 7; i++) {
      this.items.push({
        x: anchor.x + rand(-70, 70), y: anchor.y + rand(-10, 40),
        r: rand(16, 30), age: -rand(0.05, 0.5), max: rand(1.8, 2.6), main: false, vx: rand(-20, 20),
      });
    }
  }

  update(dt) {
    for (const b of this.items) {
      b.age += dt;
      if (b.age > 0) {
        b.y -= (b.main ? 60 : rand(70, 110)) * dt;
        b.x += b.vx * dt;
      }
    }
    this.items = this.items.filter((b) => b.age < b.max);
  }

  draw(ctx) {
    for (const b of this.items) {
      if (b.age < 0) continue;
      const pop = easeOutBack(clamp(b.age / 0.4, 0, 1));
      const fade = clamp((b.max - b.age) / 0.6, 0, 1);
      const r = b.r * pop;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(b.x, b.y);

      const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
      body.addColorStop(0, 'rgba(255,255,255,0.55)');
      body.addColorStop(0.6, 'rgba(255,255,255,0.16)');
      body.addColorStop(1, 'rgba(255,255,255,0.28)');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, r * 0.03);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.stroke();

      ctx.font = `${Math.round(r * 1.1)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.emoji, 0, r * 0.06);
      ctx.restore();
    }
  }
}

/* ---------- Balon ---------- */
class Balloons extends Effect {
  constructor() { super(); this.items = []; this.queue = 0; this.timer = 0; }
  busy() { return this.items.length > 0 || this.queue > 0; }
  onStart() { this.queue = 14; this.timer = 0; }

  update(dt, env) {
    this.timer -= dt;
    if (this.queue > 0 && this.timer <= 0) {
      this.queue -= 1;
      this.timer = rand(0.06, 0.14);
      const r = rand(34, 52);
      this.items.push({
        x: rand(env.w * 0.06, env.w * 0.94), y: env.h + r * 1.6,
        r, vy: rand(150, 240), color: pick(IOS_COLORS), phase: rand(0, TAU), age: 0,
      });
    }
    for (const b of this.items) {
      b.age += dt;
      b.y -= b.vy * dt;
      b.x += Math.sin(b.age * 1.6 + b.phase) * 22 * dt;
    }
    this.items = this.items.filter((b) => b.y > -b.r * 4);
  }

  draw(ctx) {
    for (const b of this.items) {
      const sway = Math.sin(b.age * 1.6 + b.phase);
      const rx = b.r, ry = b.r * 1.22;
      ctx.save();
      ctx.translate(b.x, b.y);

      // tali
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, ry + 6);
      ctx.quadraticCurveTo(sway * 16, ry + 50, -sway * 8, ry + 96);
      ctx.stroke();

      // badan
      ctx.rotate(sway * 0.06);
      const g = ctx.createRadialGradient(-rx * 0.35, -ry * 0.4, rx * 0.1, 0, 0, ry * 1.05);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.18, b.color);
      g.addColorStop(1, shade(b.color, 0.55));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
      ctx.fill();

      // simpul
      ctx.fillStyle = shade(b.color, 0.7);
      ctx.beginPath();
      ctx.moveTo(0, ry - 1);
      ctx.lineTo(-6, ry + 9);
      ctx.lineTo(6, ry + 9);
      ctx.closePath();
      ctx.fill();

      // kilau
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.ellipse(-rx * 0.42, -ry * 0.48, rx * 0.14, ry * 0.22, -0.5, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f);
  const g = Math.round(((n >> 8) & 255) * f);
  const b = Math.round((n & 255) * f);
  return `rgb(${r},${g},${b})`;
}

/* ---------- Konfeti ---------- */
class Confetti extends Effect {
  constructor() { super(); this.items = []; this.queue = 0; }
  busy() { return this.items.length > 0 || this.queue > 0; }
  onStart() { this.queue = 220; }

  update(dt, env) {
    const n = Math.min(this.queue, Math.ceil(dt * 200));
    for (let i = 0; i < n; i++) {
      this.queue -= 1;
      this.items.push({
        x: rand(0, env.w), y: rand(-40, -4),
        vx: rand(-40, 40), vy: rand(160, 340),
        w: rand(8, 14), h: rand(5, 9),
        rot: rand(0, TAU), spin: rand(-6, 6),
        flip: rand(0, TAU), flipSpeed: rand(4, 9),
        color: pick(IOS_COLORS), phase: rand(0, TAU), age: 0,
      });
    }
    for (const c of this.items) {
      c.age += dt;
      c.x += (c.vx + Math.sin(c.age * 2.4 + c.phase) * 55) * dt;
      c.y += c.vy * dt;
      c.rot += c.spin * dt;
      c.flip += c.flipSpeed * dt;
    }
    this.items = this.items.filter((c) => c.y < env.h + 30);
  }

  draw(ctx) {
    for (const c of this.items) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, Math.cos(c.flip));
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
  }
}

/* ---------- Kembang api ---------- */
class Fireworks extends Effect {
  constructor() { super(); this.rockets = []; this.sparks = []; this.timer = 0; }
  busy() { return this.rockets.length > 0 || this.sparks.length > 0; }
  onStart() { this.timer = 0; }

  launch(env) {
    const x0 = rand(env.w * 0.2, env.w * 0.8);
    this.rockets.push({
      x0, y0: env.h + 10,
      x1: x0 + rand(-60, 60), y1: rand(env.h * 0.16, env.h * 0.42),
      p: 0, dur: rand(0.65, 0.9), px: x0, py: env.h + 10,
      hue: rand(0, 360),
    });
  }

  explode(r) {
    const count = Math.round(rand(70, 110));
    const hue2 = (r.hue + rand(30, 90)) % 360;
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU);
      const sp = rand(80, 330) * (Math.random() < 0.25 ? 0.45 : 1);
      this.sparks.push({
        x: r.px, y: r.py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        age: 0, max: rand(1.0, 1.8), hue: Math.random() < 0.7 ? r.hue : hue2,
      });
    }
  }

  update(dt, env) {
    if (this.life > 0) {
      this.timer -= dt;
      if (this.timer <= 0) { this.launch(env); this.timer = rand(0.3, 0.6); }
    }
    for (const r of this.rockets) {
      r.p += dt / r.dur;
      r.prevX = r.px; r.prevY = r.py;
      const t = easeOutCubic(Math.min(r.p, 1));
      r.px = lerp(r.x0, r.x1, t);
      r.py = lerp(r.y0, r.y1, t);
      if (r.p >= 1) { this.explode(r); r.done = true; }
    }
    this.rockets = this.rockets.filter((r) => !r.done);

    const drag = Math.pow(0.22, dt);
    for (const s of this.sparks) {
      s.age += dt;
      s.vx *= drag; s.vy = s.vy * drag + 230 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
    }
    this.sparks = this.sparks.filter((s) => s.age < s.max);
  }

  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const r of this.rockets) {
      ctx.strokeStyle = 'rgba(255,230,180,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(r.prevX ?? r.px, (r.prevY ?? r.py) + 18);
      ctx.lineTo(r.px, r.py);
      ctx.stroke();
    }
    for (const s of this.sparks) {
      const a = clamp(1 - s.age / s.max, 0, 1);
      ctx.strokeStyle = `hsla(${s.hue}, 100%, ${60 + a * 20}%, ${a})`;
      ctx.lineWidth = 1.2 + a * 2.2;
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * 0.045, s.y - s.vy * 0.045);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ---------- Hujan (awan di atas kepala) ---------- */
const PUFFS = [
  [-0.34, 0.05, 0.16], [-0.2, -0.06, 0.2], [0, -0.1, 0.24], [0.2, -0.05, 0.2],
  [0.34, 0.06, 0.16], [-0.1, 0.08, 0.18], [0.12, 0.09, 0.18], [0, 0.03, 0.2],
];

class Rain extends Effect {
  constructor() { super(); this.drops = []; this.t = 0; this.acc = 0; }
  busy() { return this.drops.length > 0; }
  onStart() { this.t = 0; }

  cloud(env) {
    const w = clamp(env.head.w * 2.8, env.w * 0.55, env.w * 1.05);
    const h = w * 0.42;
    const slide = -(1 - easeOutCubic(this.k)) * 140;
    return {
      x: env.head.x + Math.sin(this.t * 0.8) * 14,
      y: Math.max(env.head.y - env.head.h * 1.1, h * 0.45) + slide,
      w, h,
    };
  }

  update(dt, env) {
    this.t += dt;
    const c = this.cloud(env);
    this.acc += 260 * this.k * dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      this.drops.push({
        x: c.x + rand(-c.w * 0.45, c.w * 0.45), y: c.y + c.h * 0.35 + rand(0, 20),
        vy: rand(900, 1400), len: rand(18, 42), a: rand(0.35, 0.8),
      });
    }
    for (const d of this.drops) { d.y += d.vy * dt; d.x += 34 * dt; }
    this.drops = this.drops.filter((d) => d.y < env.h + 60);
  }

  draw(ctx, env) {
    if (this.k > 0.01) {
      ctx.fillStyle = `rgba(28, 42, 68, ${0.24 * this.k})`;
      ctx.fillRect(0, 0, env.w, env.h);
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 2;
    for (const d of this.drops) {
      ctx.strokeStyle = `rgba(225, 238, 255, ${d.a})`;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.len * 0.04, d.y - d.len);
      ctx.stroke();
    }
    ctx.restore();

    if (this.k > 0.01) this.drawCloud(ctx, this.cloud(env));
  }

  drawCloud(ctx, c) {
    ctx.save();
    ctx.globalAlpha = clamp(this.k * 1.4, 0, 1);
    const puff = (dx, dy, r, i, shadow) => {
      const bob = Math.sin(this.t * 1.1 + i) * 0.012;
      const x = c.x + dx * c.w;
      const y = c.y + (dy + bob + (shadow ? 0.05 : 0)) * c.w;
      const rad = r * c.w * 1.3;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      if (shadow) {
        g.addColorStop(0, 'rgba(120,128,146,0.55)');
        g.addColorStop(1, 'rgba(120,128,146,0)');
      } else {
        g.addColorStop(0, 'rgba(255,255,255,0.96)');
        g.addColorStop(0.55, 'rgba(240,243,250,0.85)');
        g.addColorStop(1, 'rgba(225,230,240,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, TAU);
      ctx.fill();
    };
    PUFFS.forEach(([dx, dy, r], i) => puff(dx, dy, r, i, true));
    PUFFS.forEach(([dx, dy, r], i) => puff(dx, dy, r, i, false));
    ctx.restore();
  }
}

/* ---------- Laser ---------- */
const LASER_PALETTE = [[255, 45, 85], [255, 176, 20], [191, 90, 242], [10, 132, 255]];

class Lasers extends Effect {
  constructor() {
    super();
    this.t = 0;
    this.beams = [
      { sx: 0.0, sy: 0.62, base: -0.5, amp: 0.28, speed: 0.9, phase: 0 },
      { sx: 0.0, sy: 0.62, base: -0.05, amp: 0.22, speed: 1.2, phase: 1.5 },
      { sx: 1.0, sy: 0.62, base: Math.PI + 0.5, amp: 0.28, speed: 0.95, phase: 0.8 },
      { sx: 1.0, sy: 0.62, base: Math.PI + 0.05, amp: 0.22, speed: 1.15, phase: 2.3 },
      { sx: 0.5, sy: 1.08, base: -Math.PI / 2 - 0.6, amp: 0.3, speed: 1.0, phase: 0.4 },
      { sx: 0.5, sy: 1.08, base: -Math.PI / 2, amp: 0.2, speed: 1.3, phase: 2.0 },
      { sx: 0.5, sy: 1.08, base: -Math.PI / 2 + 0.6, amp: 0.3, speed: 0.85, phase: 3.1 },
    ];
  }

  onStart() { this.t = 0; }

  update(dt) { this.t += dt; }

  color(offset) {
    const f = (this.t / 2.2 + offset) % LASER_PALETTE.length;
    const i = Math.floor(f), j = (i + 1) % LASER_PALETTE.length, m = f - i;
    return LASER_PALETTE[i].map((v, n) => Math.round(lerp(v, LASER_PALETTE[j][n], m)));
  }

  draw(ctx, env) {
    const k = this.k;
    if (k < 0.01) return;
    ctx.save();
    ctx.fillStyle = `rgba(10, 5, 24, ${0.55 * k})`;
    ctx.fillRect(0, 0, env.w, env.h);

    const len = Math.hypot(env.w, env.h) * 1.3;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    this.beams.forEach((b, idx) => {
      const [r, g, bl] = this.color(idx * 0.12);
      const sx = b.sx * env.w, sy = b.sy * env.h;
      const a = b.base + Math.sin(this.t * b.speed + b.phase) * b.amp;
      const ex = sx + Math.cos(a) * len, ey = sy + Math.sin(a) * len;

      // pendar di sumber
      const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, env.w * 0.5);
      halo.addColorStop(0, `rgba(${r},${g},${bl},${0.22 * k})`);
      halo.addColorStop(1, `rgba(${r},${g},${bl},0)`);
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, env.w, env.h);

      const layers = [[30, 0.06], [16, 0.12], [7, 0.3], [2.6, 0.95]];
      layers.forEach(([w, al], n) => {
        ctx.lineWidth = w;
        ctx.strokeStyle = n === 3
          ? `rgba(255,${Math.min(255, g + 90)},${Math.min(255, bl + 90)},${al * k})`
          : `rgba(${r},${g},${bl},${al * k})`;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      });
    });
    ctx.restore();
  }
}

/* ---------- Mesin ---------- */
const DURATION = {
  heart: 3.0, thumbsUp: 0.1, thumbsDown: 0.1, balloons: 0.1,
  rain: 4.2, confetti: 0.1, fireworks: 3.4, lasers: 4.2,
};
const DRAW_ORDER = ['lasers', 'rain', 'fireworks', 'heart', 'confetti', 'balloons', 'thumbsUp', 'thumbsDown'];

export class EffectsEngine {
  constructor() {
    this.w = 0;
    this.h = 0;
    this.held = null;
    this.hasFace = false;
    this.target = { x: 0, y: 0, w: 0, h: 0 };
    this.head = { x: 0, y: 0, w: 0, h: 0 };
    this.fx = {
      heart: new Hearts(),
      thumbsUp: new Bubbles('👍'),
      thumbsDown: new Bubbles('👎'),
      balloons: new Balloons(),
      rain: new Rain(),
      confetti: new Confetti(),
      fireworks: new Fireworks(),
      lasers: new Lasers(),
    };
  }

  defaultHead() {
    return { x: this.w / 2, y: this.h * 0.38, w: this.w * 0.34, h: this.w * 0.42 };
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    if (!this.hasFace) {
      this.target = this.defaultHead();
      this.head = { ...this.target };
    }
  }

  /** Kotak wajah dalam piksel layar, atau null bila wajah hilang. */
  setHead(box) {
    this.hasFace = !!box;
    this.target = box || this.defaultHead();
  }

  setHeld(name) { this.held = name; }

  env(extra = {}) {
    return { w: this.w, h: this.h, head: this.head, held: this.held, ...extra };
  }

  trigger(name, anchor) {
    const fx = this.fx[name];
    if (!fx) return;
    const a = anchor || { x: this.w / 2, y: this.h * 0.58 };
    fx.begin(this.env(), a, DURATION[name]);
  }

  update(dt) {
    const s = Math.min(1, dt * 10);
    for (const key of ['x', 'y', 'w', 'h']) this.head[key] = lerp(this.head[key], this.target[key], s);
    const env = this.env();
    for (const [name, fx] of Object.entries(this.fx)) fx.tick(dt, env, name);
  }

  draw(ctx) {
    const env = this.env();
    for (const name of DRAW_ORDER) {
      const fx = this.fx[name];
      if (fx.active) fx.draw(ctx, env);
    }
  }
}
