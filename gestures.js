// Klasifikasi gestur dari 21 landmark tangan MediaPipe.
// Murni logika (tanpa DOM) supaya bisa dites di Node.
//
// Indeks landmark: 0 pergelangan; jempol 1-4; telunjuk 5-8; tengah 9-12; manis 13-16; kelingking 17-20.

export const REACTIONS = [
  { id: 'heart',      label: 'Hati',        emoji: '❤️', hint: 'Bentuk hati dengan dua tangan' },
  { id: 'thumbsUp',   label: 'Suka',        emoji: '👍', hint: 'Satu jempol ke atas' },
  { id: 'thumbsDown', label: 'Tidak suka',  emoji: '👎', hint: 'Satu jempol ke bawah' },
  { id: 'balloons',   label: 'Balon',       emoji: '🎈', hint: 'Satu tangan tanda peace' },
  { id: 'rain',       label: 'Hujan',       emoji: '🌧️', hint: 'Dua jempol ke bawah' },
  { id: 'confetti',   label: 'Konfeti',     emoji: '🎉', hint: 'Dua tangan tanda peace' },
  { id: 'fireworks',  label: 'Kembang api', emoji: '🎆', hint: 'Dua jempol ke atas' },
  { id: 'lasers',     label: 'Laser',       emoji: '🤟', hint: 'Dua tangan rock atau I love you' },
];

const EXTENDED_RATIO = 1.1;   // ujung jari lebih jauh dari sendi PIP (dihitung dari pergelangan)
const THUMB_REACH = 1.0;      // ujung jempol ke pangkal kelingking, relatif ukuran telapak
const THUMB_LENGTH = 0.5;     // panjang pangkal ke ujung jempol; jempol terselip lebih pendek
const THUMB_VERTICAL = 0.65;  // seberapa tegak jempol agar dianggap atas/bawah

/** Jarak dua landmark; x dikali aspect agar koordinat ternormalisasi tidak gepeng. */
function dist(a, b, aspect) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

/** Ciri satu tangan: label gestur, ukuran telapak, dan jari mana yang terbuka. */
export function describeHand(lm, aspect = 1) {
  const d = (i, j) => dist(lm[i], lm[j], aspect);
  const size = d(0, 9) || 1e-6;
  const extended = (tip, pip) => d(tip, 0) > d(pip, 0) * EXTENDED_RATIO;

  const fingers = {
    index: extended(8, 6),
    middle: extended(12, 10),
    ring: extended(16, 14),
    pinky: extended(20, 18),
  };
  const fourCurled = !fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky;

  // Jempol "keluar" bila ujungnya jauh dari telapak (bukan terselip di bawah jari).
  const thumbOut = d(4, 17) / size > THUMB_REACH && d(4, 2) / size > THUMB_LENGTH;
  const vx = (lm[4].x - lm[2].x) * aspect;
  const vy = lm[4].y - lm[2].y;
  const thumbDir = vy / (Math.hypot(vx, vy) || 1e-6); // -1 = ke atas layar, +1 = ke bawah

  let label = 'none';
  if (thumbOut && fourCurled) {
    if (thumbDir < -THUMB_VERTICAL) label = 'thumbsUp';
    else if (thumbDir > THUMB_VERTICAL) label = 'thumbsDown';
  } else if (fingers.index && fingers.middle && !fingers.ring && !fingers.pinky) {
    label = 'peace';
  } else if (fingers.index && fingers.pinky && !fingers.middle && !fingers.ring) {
    label = 'rock'; // jempol bebas, jadi tanda I love you juga terhitung
  }
  return { label, size, fingers, thumbOut };
}

/** Dua tangan membentuk hati: ujung jempol bertemu di bawah, ujung telunjuk bertemu di atas. */
export function isHeart(a, b, aspect = 1) {
  const size = (a.size + b.size) / 2;
  const d = (p, q) => dist(p, q, aspect);
  const thumbsTouch = d(a.lm[4], b.lm[4]) < size * 0.6;
  const indexTouch = d(a.lm[8], b.lm[8]) < size * 0.6;
  const indexAbove = (a.lm[8].y + b.lm[8].y) / 2 < (a.lm[4].y + b.lm[4].y) / 2 - size * 0.25;
  const wristsApart = d(a.lm[0], b.lm[0]) > size * 1.3; // beda dengan tangan berdoa
  return thumbsTouch && indexTouch && indexAbove && wristsApart;
}

const PAIR = { rock: 'lasers', thumbsUp: 'fireworks', thumbsDown: 'rain', peace: 'confetti' };
const SINGLE = { thumbsUp: 'thumbsUp', thumbsDown: 'thumbsDown', peace: 'balloons' };

const center = (lm) => ({ x: lm[9].x, y: lm[9].y });
const midpoint = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

/** Dari daftar tangan di satu frame, tentukan reaksi (atau null). Koordinat anchor ternormalisasi. */
export function classify(hands, aspect = 1) {
  const info = hands.map((lm) => ({ lm, ...describeHand(lm, aspect) }));

  if (info.length >= 2) {
    const [a, b] = info;
    if (isHeart(a, b, aspect)) {
      return { name: 'heart', anchor: midpoint(midpoint(a.lm[4], b.lm[4]), midpoint(a.lm[8], b.lm[8])) };
    }
    if (a.label === b.label && PAIR[a.label]) {
      return { name: PAIR[a.label], anchor: midpoint(center(a.lm), center(b.lm)) };
    }
    // Satu tangan jelas, satunya tidak dikenali: anggap gestur tunggal.
    const known = info.filter((h) => SINGLE[h.label]);
    const unknown = info.filter((h) => h.label === 'none');
    if (known.length === 1 && unknown.length === 1) {
      return { name: SINGLE[known[0].label], anchor: center(known[0].lm) };
    }
    return null;
  }

  if (info.length === 1 && SINGLE[info[0].label]) {
    return { name: SINGLE[info[0].label], anchor: center(info[0].lm) };
  }
  return null;
}

/**
 * Penstabil antar-frame: gestur harus bertahan beberapa frame sebelum aktif
 * dan diberi jeda sebelum dianggap lepas, supaya efek tidak berkedip.
 */
export class GestureTracker {
  constructor({ startFrames = 3, releaseFrames = 6 } = {}) {
    this.startFrames = startFrames;
    this.releaseFrames = releaseFrames;
    this.reset();
  }

  reset() {
    this.candidate = null;
    this.count = 0;
    this.misses = 0;
    this.active = null;
    this.anchor = null;
  }

  /** @returns {{name: string|null, anchor: {x:number,y:number}|null, rising: boolean}} */
  update(hands, aspect = 1) {
    const found = classify(hands, aspect);
    let rising = false;

    if (found) {
      if (found.name === this.candidate) this.count += 1;
      else { this.candidate = found.name; this.count = 1; }

      if (this.count >= this.startFrames) {
        rising = this.active !== found.name;
        this.active = found.name;
        this.anchor = found.anchor;
        this.misses = 0;
      }
    } else {
      this.candidate = null;
      this.count = 0;
      if (this.active && ++this.misses > this.releaseFrames) {
        this.active = null;
        this.anchor = null;
      }
    }
    return { name: this.active, anchor: this.anchor, rising };
  }
}
