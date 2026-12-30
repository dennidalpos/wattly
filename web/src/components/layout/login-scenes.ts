/**
 * Scene della pagina di accesso oltre alla rete elettrica (`PowerGrid`): disegnate qui, senza immagini. Ognuna prepara i suoi elementi per la
 * misura data e poi disegna un fotogramma; `LoginScene` tiene il tempo, il puntatore e i clic.
 */
export interface SceneSize { w: number; h: number; /** Colore principale scelto */ wire: string; /** Lo stesso, più chiaro */ halo: string }
export interface SceneMoment {
  /** Secondi dall'inizio e dal fotogramma prima */
  t: number; dt: number;
  /** Puntatore; `power` va da 0 (assente) a 1 */
  x: number; y: number; power: number;
  /** Clic recenti, con i secondi passati */
  taps: Array<{ x: number; y: number; age: number }>;
}
export type Scene = (size: SceneSize) => (ctx: CanvasRenderingContext2D, now: SceneMoment) => void;

const TAU = Math.PI * 2;
const WHITE = '#fafafa';
const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
/** Numeri a caso sempre uguali: ridimensionando la finestra la scena non cambia faccia. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number): void {
  const light = ctx.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  ctx.globalAlpha = alpha;
  ctx.fillStyle = light;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}
/** Onda che si allarga da un clic: quanto vale a questa distanza. */
const ripple = (taps: SceneMoment['taps'], x: number, y: number, speed: number, width: number): number =>
  taps.reduce((sum, p) => sum + Math.max(0, 1 - Math.abs(Math.hypot(x - p.x, y - p.y) - p.age * speed) / width) * Math.max(0, 1 - p.age / 2), 0);

/** Le tre fasi della corrente su uno schermo di oscilloscopio. */
const waves: Scene = ({ w, h, wire, halo }) => {
  const middle = h / 2, tall = Math.min(h * 0.24, 210), length = Math.max(420, w / 2.4);
  const step = 48;
  const at = (x: number, phase: number, now: SceneMoment) => {
    const near = Math.exp(-(((x - now.x) / 170) ** 2)) * now.power;
    const kick = ripple(now.taps, x, middle, 700, 160);
    const beat = 0.72 + 0.28 * Math.sin(now.t * 0.35 + x / w * 2);
    return middle + Math.sin((x / length) * TAU - now.t * 1.6 + phase) * tall * (beat + near * 0.35) + Math.sin(x / 13 + now.t * 26) * 26 * kick;
  };
  return (ctx, now) => {
    ctx.strokeStyle = wire;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.1;
    ctx.beginPath();
    for (let x = (w / 2) % step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = middle % step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.moveTo(0, middle); ctx.lineTo(w, middle); ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    for (let k = 0; k < 3; k++) {
      const phase = (k * TAU) / 3;
      const path = new Path2D();
      for (let x = -4; x <= w + 6; x += 6) path.lineTo(x, at(x, phase, now));
      ctx.strokeStyle = k === 1 ? halo : wire;
      for (const [size, alpha] of [[16, 0.05], [7, 0.12], [2, 0.75]]) { ctx.lineWidth = size; ctx.globalAlpha = alpha; ctx.stroke(path); }
      // Cariche che corrono sull'onda
      for (let i = 0; i < 5; i++) {
        const x = (((i / 5) * w + now.t * 150 + k * 90) % (w + 80)) - 40;
        const y = at(x, phase, now);
        glow(ctx, x, y, 20, halo, 0.55);
        ctx.fillStyle = WHITE; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, TAU); ctx.fill();
      }
    }
  };
};

/** Pale eoliche sulle colline di notte: il vento segue il puntatore e l'energia scende lungo il cavo. */
const wind: Scene = ({ w, h, wire, halo }) => {
  const rnd = seeded(77);
  const stars = Array.from({ length: Math.round((w * h) / 9000) }, () => ({ x: rnd() * w, y: rnd() * h * 0.62, r: 0.5 + rnd() * 1.1, beat: rnd() * TAU }));
  const ridge = (x: number, base: number, size: number, shift: number) => h * base - (Math.sin(x / 310 + shift) * 0.55 + Math.sin(x / 140 + shift * 2.3) * 0.25) * size;
  const count = clamp(Math.round(w / 190), 3, 11);
  const towers = Array.from({ length: count }, (_, i) => {
    const far = i % 2 === 0;
    const x = ((i + 0.5 + (rnd() - 0.5) * 0.4) / count) * w;
    return { x, far, y: ridge(x, far ? 0.74 : 0.87, far ? 46 : 58, far ? 0.6 : 2.1), tall: h * (far ? 0.24 : 0.4) * (0.85 + rnd() * 0.3), turn: rnd() * TAU, speed: 0.75 + rnd() * 0.5 };
  }).sort((a, b) => Number(b.far) - Number(a.far));
  const gusts = Array.from({ length: Math.round(clamp(w / 26, 18, 70)) }, () => ({ x: rnd() * w, y: h * (0.12 + rnd() * 0.68), long: 50 + rnd() * 130, speed: 90 + rnd() * 160, bend: rnd() * TAU }));
  return (ctx, now) => {
    ctx.fillStyle = WHITE;
    for (const s of stars) { ctx.globalAlpha = 0.22 + 0.2 * Math.sin(now.t * 1.3 + s.beat); ctx.fillRect(s.x, s.y, s.r, s.r); }
    glow(ctx, w * 0.5, h * 0.86, Math.max(w, h) * 0.55, wire, 0.22);
    ctx.lineCap = 'round';
    ctx.strokeStyle = halo;
    ctx.lineWidth = 1.2;
    for (const g of gusts) {
      const push = 1 + 1.6 * now.power * Math.exp(-Math.abs(g.y - now.y) / 130);
      g.x += g.speed * push * now.dt;
      if (g.x - g.long > w) { g.x = -10; }
      ctx.globalAlpha = 0.1 + 0.1 * push;
      ctx.beginPath();
      for (let k = 0; k <= 8; k++) { const x = g.x - (g.long * k) / 8; ctx.lineTo(x, g.y + Math.sin(x / 95 + g.bend) * 9); }
      ctx.stroke();
    }
    const hill = (base: number, size: number, shift: number, fill: string, edge: number) => {
      const shape = new Path2D();
      shape.moveTo(0, h);
      for (let x = 0; x <= w + 12; x += 12) shape.lineTo(x, ridge(x, base, size, shift));
      shape.lineTo(w + 12, h);
      shape.closePath();
      ctx.globalAlpha = 1; ctx.fillStyle = fill; ctx.fill(shape);
      ctx.globalAlpha = edge; ctx.strokeStyle = wire; ctx.lineWidth = 1.5; ctx.stroke(shape);
    };
    const mill = (m: (typeof towers)[number]) => {
      const near = now.power * Math.max(0, 1 - Math.hypot(m.x - now.x, m.y - m.tall - now.y) / 340) + ripple(now.taps, m.x, m.y - m.tall, 520, 180);
      m.turn += (m.speed + near * 5) * now.dt;
      const top = m.y - m.tall, blade = m.tall * 0.52, wide = m.far ? 2 : 3.6;
      ctx.globalAlpha = m.far ? 0.5 : 0.9;
      ctx.fillStyle = m.far ? '#64748b' : '#cbd5e1';
      ctx.beginPath(); ctx.moveTo(m.x - wide, m.y + 8); ctx.lineTo(m.x - wide * 0.4, top); ctx.lineTo(m.x + wide * 0.4, top); ctx.lineTo(m.x + wide, m.y + 8); ctx.fill();
      for (let k = 0; k < 3; k++) {
        const a = m.turn + (k * TAU) / 3, c = Math.cos(a), s = Math.sin(a);
        ctx.beginPath(); ctx.moveTo(m.x, top);
        ctx.lineTo(m.x + c * blade * 0.22 - s * wide * 1.3, top + s * blade * 0.22 + c * wide * 1.3);
        ctx.lineTo(m.x + c * blade, top + s * blade);
        ctx.fill();
      }
      glow(ctx, m.x, top, 12 + near * 26, halo, 0.5 + 0.4 * clamp(near));
      // Luce rossa di segnalazione e carica che scende al cavo
      if (Math.sin(now.t * 2.2 + m.speed * 9) > 0.55) glow(ctx, m.x, top - 3, 9, '#ef4444', 0.8);
      const down = (now.t * 0.45 * m.speed + m.speed) % 1;
      glow(ctx, m.x, top + (m.tall + 8) * down, 11, halo, 0.85);
    };
    hill(0.74, 46, 0.6, '#0b1424', 0.4);
    towers.filter((m) => m.far).forEach(mill);
    hill(0.87, 58, 2.1, '#070d19', 0.75);
    towers.filter((m) => !m.far).forEach(mill);
    for (let i = 0; i < 9; i++) { const x = ((i / 9) * w + now.t * 120) % w; glow(ctx, x, ridge(x, 0.87, 58, 2.1), 15, halo, 0.6); }
  };
};

/** Campo di pannelli fino all'orizzonte, con il sole che sorge: la luce corre sulle file. */
const solar: Scene = ({ w, h, wire, halo }) => {
  const horizon = h * 0.52, rows = 15, half = 13;
  const rnd = seeded(41);
  const shade = Array.from({ length: rows * half * 2 }, () => rnd());
  const reach = Math.min(w, h) * 0.24;
  /** Punto del campo: `u` di lato, `z` da 0 (orizzonte) a 1 (davanti). */
  const spot = (u: number, z: number): [number, number] => { const k = z * z; return [w / 2 + u * (0.02 + k) * w * 0.17, horizon + k * (h - horizon) * 1.12]; };
  return (ctx, now) => {
    const rise = Math.sin(now.t * 0.18) * 0.06;
    const sunY = horizon - reach * (0.42 + rise);
    glow(ctx, w / 2, sunY, reach * 3.4, wire, 0.42);
    glow(ctx, w / 2, sunY, reach * 1.6, '#f59e0b', 0.34);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, horizon); ctx.clip();
    const disc = ctx.createLinearGradient(0, sunY - reach, 0, sunY + reach);
    disc.addColorStop(0, '#fcd34d'); disc.addColorStop(1, '#ea580c');
    ctx.globalAlpha = 0.6; ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(w / 2, sunY, reach, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 1;
    for (let i = 0; i < 7; i++) { const y = sunY + reach * (0.02 + i * 0.14) + ((now.t * 5) % (reach * 0.14)); ctx.fillRect(w / 2 - reach, y, reach * 2, 1.5 + i * 1.1); }
    ctx.restore();
    // Raggi
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 26; i++) {
      const a = Math.PI + (i / 25) * Math.PI + Math.sin(now.t * 0.1) * 0.04, from = reach * 1.18, long = reach * (0.18 + 0.16 * Math.sin(now.t * 1.4 + i * 1.7));
      ctx.globalAlpha = 0.28;
      ctx.beginPath(); ctx.moveTo(w / 2 + Math.cos(a) * from, sunY + Math.sin(a) * from); ctx.lineTo(w / 2 + Math.cos(a) * (from + long), sunY + Math.sin(a) * (from + long)); ctx.stroke();
    }
    ctx.lineWidth = 1;
    const move = (now.t * 0.22) % 1, first = Math.floor(now.t * 0.22);
    for (let r = 0; r < rows; r++) {
      const z1 = (r + move) / rows, z2 = (r + 0.82 + move) / rows;
      for (let c = -half; c < half; c++) {
        const [ax, ay] = spot(c + 0.06, z1), [bx] = spot(c + 0.94, z1), [dx, dy] = spot(c + 0.94, z2), [ex] = spot(c + 0.06, z2);
        if (dx < 0 && bx < 0 || ex > w && ax > w) continue;
        const cx = (ax + dx) / 2, cy = (ay + dy) / 2;
        const id = (((r - first) % rows + rows) % rows) * half * 2 + c + half;
        const sweep = Math.max(0, 1 - Math.abs(((now.t * 0.28 + 0.2) % 1.6) - z1 - Math.abs(c) * 0.012) * 7);
        const touch = now.power * Math.max(0, 1 - Math.hypot(cx - now.x, cy - now.y) / 170);
        const light = clamp(0.08 + shade[id] * 0.12 + sweep * 0.5 + touch * 0.6 + ripple(now.taps, cx, cy, 560, 90) * 0.7);
        const fade = clamp(z1 * 5);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, ay); ctx.lineTo(dx, dy); ctx.lineTo(ex, dy); ctx.closePath();
        ctx.fillStyle = wire; ctx.globalAlpha = light * fade; ctx.fill();
        ctx.strokeStyle = halo; ctx.globalAlpha = (0.2 + light * 0.6) * fade; ctx.stroke();
      }
    }
    ctx.globalAlpha = 0.8; ctx.strokeStyle = halo; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, horizon); ctx.lineTo(w, horizon); ctx.stroke();
  };
};

/** Plasma in un anello magnetico, come in un reattore a fusione. */
const plasma: Scene = ({ w, h, wire, halo }) => {
  const rnd = seeded(93);
  const big = Math.max(Math.min(w, h) * 0.43, 200), small = big * 0.3;
  const bits = Array.from({ length: w < 600 ? 900 : 2000 }, () => ({ a: rnd() * TAU, b: rnd() * TAU, r: 0.35 + rnd() * 0.75, speed: 0.22 + rnd() * 0.5, hot: rnd() < 0.12 }));
  return (ctx, now) => {
    const lean = 1.05 + Math.sin(now.t * 0.21) * 0.14 + (now.power * (now.y - h / 2)) / h * 0.5, spin = (now.power * (now.x - w / 2)) / w * 0.6;
    const cl = Math.cos(lean), sl = Math.sin(lean), cs = Math.cos(spin), ss = Math.sin(spin);
    const show = (a: number, b: number, r: number): [number, number, number] => {
      const ring = big + Math.cos(b) * small * r;
      const x = Math.cos(a) * ring, y = Math.sin(a) * ring, z = Math.sin(b) * small * r;
      const y2 = y * cl - z * sl, z2 = y * sl + z * cl, x3 = x * cs + z2 * ss, z3 = -x * ss + z2 * cs;
      const k = 900 / (900 + z3);
      return [w / 2 + x3 * k, h / 2 + y2 * k, z3 / (big + small)];
    };
    const kick = now.taps.reduce((s, p) => s + Math.max(0, 1 - p.age / 1.4), 0);
    glow(ctx, w / 2, h / 2, big * 1.7, wire, 0.24 + 0.05 * Math.sin(now.t * 1.7));
    ctx.globalCompositeOperation = 'lighter';
    // Bobine
    ctx.strokeStyle = wire;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU + now.t * 0.05;
      const depth = show(a, 0, 1)[2];
      ctx.globalAlpha = 0.16 + 0.2 * clamp(0.5 - depth * 0.5); ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 22; k++) { const [x, y] = show(a, (k / 22) * TAU, 1.35); ctx.lineTo(x, y); }
      ctx.stroke();
    }
    for (const p of bits) {
      p.a += p.speed * (1 + kick * 3) * now.dt;
      p.b += p.speed * 2.6 * now.dt;
      const [x, y, depth] = show(p.a, p.b, p.r * (1 + kick * 0.35));
      const front = clamp(0.55 - depth * 0.45, 0.12);
      ctx.fillStyle = p.hot ? WHITE : p.r > 0.8 ? wire : halo;
      ctx.globalAlpha = front * (p.hot ? 0.9 : 0.75);
      const size = 1.3 + front * 2.1;
      ctx.fillRect(x, y, size, size);
    }
    // Filamenti che seguono il campo
    ctx.strokeStyle = halo;
    for (let f = 0; f < 4; f++) {
      ctx.beginPath();
      for (let k = 0; k <= 90; k++) { const a = (k / 90) * 2.4 + now.t * (0.5 + f * 0.13) + f * 1.6; const [x, y] = show(a, a * 3 + f * 1.5, 0.75 + 0.12 * Math.sin(k / 5 + now.t * 6)); ctx.lineTo(x, y); }
      for (const [size, alpha] of [[7, 0.08], [1.6, 0.55]]) { ctx.lineWidth = size; ctx.globalAlpha = alpha; ctx.stroke(); }
    }
  };
};

/** Città vista dall'alto: ogni palazzo è una colonna di consumi che sale e scende. */
const city: Scene = ({ w, h, wire, halo }) => {
  const rnd = seeded(58);
  const tile = Math.max(26, Math.min(46, Math.sqrt(w * h) / 24));
  const n = Math.ceil((w / tile + (2 * h) / tile) / 2) + 3;
  const blocks: Array<{ sx: number; sy: number; i: number; j: number; tall: number; beat: number; road: boolean; lit: number }> = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const sx = w / 2 + (i - j) * tile, sy = h / 2 + (i + j - n) * tile * 0.5 + tile;
      const block = { sx, sy, i, j, tall: 0.25 + rnd() * rnd() * 1.5, beat: rnd() * TAU, road: i % 5 === 2 || j % 5 === 2, lit: rnd() };
      if (sx > -tile * 2 && sx < w + tile * 2 && sy > -tile * 2 && sy < h + tile * 5) blocks.push(block);
    }
  }
  blocks.sort((a, b) => a.i + a.j - (b.i + b.j));
  const s = tile * 0.84;
  return (ctx, now) => {
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    for (const b of blocks) {
      if (b.road) {
        // Le strade sono i cavi: l'energia passa a impulsi
        const along = b.i % 5 === 2 ? b.j : b.i, across = b.i % 5 === 2 ? b.i : b.j;
        const run = (((along - now.t * 5 + across * 3.7) % 13) + 13) % 13;
        const pulse = Math.max(0, 1 - run / 3.2);
        ctx.fillStyle = halo; ctx.globalAlpha = 0.05 + pulse * 0.6;
        ctx.beginPath(); ctx.moveTo(b.sx, b.sy - s * 0.16); ctx.lineTo(b.sx + s * 0.32, b.sy); ctx.lineTo(b.sx, b.sy + s * 0.16); ctx.lineTo(b.sx - s * 0.32, b.sy); ctx.fill();
        continue;
      }
      const near = now.power * Math.max(0, 1 - Math.hypot(b.sx - now.x, b.sy - now.y) / 200) + ripple(now.taps, b.sx, b.sy, 520, 90);
      const load = 0.55 + 0.45 * Math.sin(now.t * 0.7 + b.beat + (b.i + b.j) * 0.22);
      const up = tile * (0.2 + b.tall * load + near * 1.1), y = b.sy - up;
      const left = b.sx - s, right = b.sx + s, k = s * 0.5;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#081020';
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(b.sx, y - k); ctx.lineTo(right, y); ctx.lineTo(right, b.sy); ctx.lineTo(b.sx, b.sy + k); ctx.lineTo(left, b.sy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = wire;
      ctx.globalAlpha = 0.1 + near * 0.12;
      ctx.beginPath(); ctx.moveTo(b.sx, y + k); ctx.lineTo(right, y); ctx.lineTo(right, b.sy); ctx.lineTo(b.sx, b.sy + k); ctx.fill();
      ctx.globalAlpha = clamp(0.12 + load * b.tall * 0.24 + near * 0.35, 0, 0.75);
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(b.sx, y - k); ctx.lineTo(right, y); ctx.lineTo(b.sx, y + k); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = halo; ctx.globalAlpha = clamp(0.24 + load * 0.18 + near * 0.5); ctx.stroke();
      if (up > tile * 0.7) {
        ctx.fillStyle = b.lit > 0.8 ? '#fcd34d' : halo;
        for (let q = 0; q < Math.floor(up / 9); q++) {
          if ((q * 7 + b.i * 3 + b.j * 5) % 3) continue;
          ctx.globalAlpha = 0.6;
          ctx.fillRect(b.sx - s * 0.55, y + k * 0.7 + q * 9, 3, 3.5);
        }
      }
    }
  };
};

export const SCENES = { waves, wind, solar, plasma, city } as const;
