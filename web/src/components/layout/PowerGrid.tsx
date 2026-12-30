import { useEffect, useRef } from 'react';

/** Oscillazione lenta di un nodo lungo un asse: velocità in radianti al secondo e punto di partenza. */
interface Sway { speed: number; start: number }
/** Nodo della rete: posizione di riposo, spostamento verso il puntatore, oscillazione propria (`sx`, `sy`), luce residua, linee che partono da qui. */
interface Node { x: number; y: number; dx: number; dy: number; sway: [Sway, Sway]; sx: number; sy: number; glow: number; lines: number[] }
/** Scarica che salta da un nodo all'altro lungo la rete. */
interface Spark { at: number; before: number; hops: number; wait: number }
type Point = [number, number];
/** Un tratto di fulmine: punti con la partenza in 0,0 e l'arrivo in 1,0; `from` dice quando nasce, per i rami. */
interface Trace { points: Point[]; width: number; from: number }
/** Fulmine fra due punti che possono muoversi: cresce in `grow` secondi, poi si spegne; `again` è il secondo lampo. */
interface Bolt { a: () => Point; b: () => Point; traces: Trace[]; age: number; grow: number; fade: number; again: number }

const REACH = 240; // raggio, in pixel, entro cui il puntatore accende la rete
const PULL = 16; // spostamento massimo dei nodi verso il puntatore
const SWAY = 9; // oscillazione massima dei nodi, in pixel per asse
const CLICK_BOLTS = 2; // fulmini lanciati da un clic
const DARK = 0.02; // sotto questa luce una linea o un punto è spento
const MAX_BOLTS = 48;
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** Griglia irregolare di nodi, collegati ai vicini come una rete di distribuzione. */
function buildGrid(w: number, h: number): Node[] {
  const step = Math.max(84, Math.sqrt((w * h) / 260));
  const cols = Math.ceil(w / step) + 2;
  const rows = Math.ceil(h / step) + 2;
  const nodes: Node[] = [];
  // Un'oscillazione completa dura fra 6 e 14 secondi, diversa per ogni nodo: la rete non si muove mai tutta insieme
  const sway = (): Sway => ({ speed: (Math.PI * 2) / (6 + Math.random() * 8), start: Math.random() * Math.PI * 2 });
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const jitter = () => (Math.random() - 0.5) * step * 0.6;
      nodes.push({ x: (c - 0.5) * step + jitter(), y: (r - 0.5) * step + jitter(), dx: 0, dy: 0, sway: [sway(), sway()], sx: 0, sy: 0, glow: 0, lines: [] });
    }
  }
  const link = (a: number, b: number) => { nodes[a].lines.push(b); nodes[b].lines.push(a); };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c + 1 < cols && Math.random() < 0.82) link(i, i + 1);
      if (r + 1 < rows && Math.random() < 0.82) link(i, i + cols);
      if (c + 1 < cols && r + 1 < rows && Math.random() < 0.25) link(i, i + cols + 1);
    }
  }
  return nodes;
}

/** Linea spezzata: ogni metà si sposta di lato in proporzione alla sua lunghezza, come il canale di un fulmine vero. */
function jagged(a: Point, b: Point, rough: number, levels: number): Point[] {
  let points = [a, b];
  for (let k = 0; k < levels; k++) {
    points = points.flatMap((p, i): Point[] => {
      if (!i) return [p];
      const q = points[i - 1];
      const side = (Math.random() - 0.5) * rough;
      const half = 0.5 + (Math.random() - 0.5) * 0.3;
      return [[q[0] + (p[0] - q[0]) * half - (p[1] - q[1]) * side, q[1] + (p[1] - q[1]) * half + (p[0] - q[0]) * side], p];
    });
  }
  return points;
}

/** Canale principale e rami, che partono in avanti, sono più sottili e finiscono nel vuoto. */
function buildTraces(length: number, width: number, rough: number, branches: number): Trace[] {
  const levels = (part: number) => Math.max(1, Math.min(7, Math.round(Math.log2((length * part) / 7))));
  const main: Trace = { points: jagged([0, 0], [1, 0], rough, levels(1)), width, from: 0 };
  const traces = [main];
  const fork = (parent: Trace, reach: number, depth: number) => {
    const at = 0.1 + Math.random() * 0.65;
    const [x, y] = parent.points[Math.floor(at * parent.points.length)];
    const [ex, ey] = parent.points[parent.points.length - 1];
    const angle = Math.atan2(ey - y, ex - x) + (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.55);
    const long = reach * (0.2 + Math.random() * 0.35);
    const branch: Trace = {
      points: jagged([x, y], [x + Math.cos(angle) * long, y + Math.sin(angle) * long], rough * 1.2, levels(long)),
      width: parent.width * 0.5, from: parent.from + (1 - parent.from) * at,
    };
    traces.push(branch);
    if (depth && Math.random() < 0.6) fork(branch, long, depth - 1);
  };
  for (let i = 0; i < branches; i++) fork(main, 1, 1);
  return traces;
}

/**
 * Sfondo della pagina di accesso: una rete elettrica con i nodi che oscillano piano e seguono il puntatore. Le scariche saltano di nodo in nodo
 * verso il puntatore, che lancia archi sui nodi vicini; un clic o un tocco fa partire un paio di fulmini ramificati. Con «riduci movimento» nel sistema la rete resta disegnata e ferma.
 */
export function PowerGrid({ still: frozen = false, box = false }: { /** Un disegno solo, fermo */ still?: boolean; /** Dentro il suo contenitore, senza seguire il puntatore */ box?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const wire = css.getPropertyValue('--color-sky-500'); // segue il colore principale scelto
    const halo = css.getPropertyValue('--color-brand'); // l'aria attorno al fulmine: lo stesso colore, più chiaro
    const core = '#fafafa'; // il canale, quasi bianco
    const still = matchMedia('(prefers-reduced-motion: reduce)');

    let w = 0;
    let h = 0;
    let gridHeight = 0;
    let nodes: Node[] = [];
    let hops: number[] = []; // distanza di ogni nodo da `target`, in linee
    let target = -1;
    let sparks: Spark[] = [];
    let bolts: Bolt[] = [];
    let waves: Array<{ x: number; y: number; r: number }> = [];
    const mouse = { x: 0, y: 0, toX: 0, toY: 0, on: false, power: 0 };
    let nextSpark = 0;
    let nextArc = 0;
    let last = 0;
    let clock = 0; // secondi di animazione, per l'oscillazione
    let frame = 0;

    const aim = (i: number) => {
      if (i === target) return;
      target = i;
      hops = nodes.map(() => Infinity);
      hops[i] = 0;
      for (let queue = [i]; queue.length;) {
        const next: number[] = [];
        for (const a of queue) for (const b of nodes[a].lines) if (hops[b] === Infinity) { hops[b] = hops[a] + 1; next.push(b); }
        queue = next;
      }
    };
    const nearest = (x: number, y: number) => {
      let best = 0;
      let min = Infinity;
      nodes.forEach((n, i) => { const d = Math.hypot(n.x - x, n.y - y); if (d < min && n.lines.length) { min = d; best = i; } });
      return best;
    };
    const place = (i: number) => (): Point => [nodes[i].x + nodes[i].dx + nodes[i].sx, nodes[i].y + nodes[i].dy + nodes[i].sy];
    const pointer = (): Point => [mouse.x, mouse.y];
    const strike = (a: () => Point, b: () => Point, look: { width: number; rough: number; branches: number; grow: number; fade: number; again?: number }) => {
      if (bolts.length >= MAX_BOLTS) return;
      const [x, y] = a();
      const [ex, ey] = b();
      bolts.push({ a, b, traces: buildTraces(Math.hypot(ex - x, ey - y), look.width, look.rough, look.branches), age: 0, grow: look.grow, fade: look.fade, again: look.again ?? 0 });
    };
    /** Prossimo nodo: verso il puntatore, a caso quando il puntatore non c'è. */
    const nextNode = (at: number, before: number) => {
      const ways = nodes[at].lines.filter((n) => n !== before && (!mouse.on || hops[n] < hops[at]));
      return ways.length ? pick(ways) : -1;
    };

    const update = (dt: number) => {
      const ease = 1 - Math.exp(-dt * 9);
      mouse.x += (mouse.toX - mouse.x) * ease;
      mouse.y += (mouse.toY - mouse.y) * ease;
      mouse.power += ((mouse.on ? 1 : 0) - mouse.power) * (1 - Math.exp(-dt * 4));
      for (const wave of waves) wave.r += dt * 620;
      waves = waves.filter((wave) => wave.r < 700);
      clock += dt;
      for (const n of nodes) {
        n.sx = Math.sin(clock * n.sway[0].speed + n.sway[0].start) * SWAY;
        n.sy = Math.sin(clock * n.sway[1].speed + n.sway[1].start) * SWAY;
        const vx = mouse.x - n.x;
        const vy = mouse.y - n.y;
        const d = Math.hypot(vx, vy) || 1;
        const pull = Math.max(0, 1 - d / REACH) * mouse.power * Math.min(PULL, d);
        n.dx += ((vx / d) * pull - n.dx) * ease;
        n.dy += ((vy / d) * pull - n.dy) * ease;
        n.glow *= Math.exp(-dt * 2.8);
        for (const wave of waves) if (Math.abs(Math.hypot(n.x - wave.x, n.y - wave.y) - wave.r) < 26) n.glow = Math.max(n.glow, 1 - wave.r / 700);
      }
      if (mouse.on) aim(nearest(mouse.x, mouse.y));
      nextSpark -= dt;
      if (nextSpark <= 0) {
        nextSpark = mouse.on ? 0.16 : 0.5;
        // Verso il puntatore partono da qualche linea di distanza, così si vedono arrivare
        const start = Math.floor(Math.random() * nodes.length);
        if (!mouse.on || (hops[start] > 2 && hops[start] < 9)) sparks.push({ at: start, before: -1, hops: mouse.on ? 9 : 5, wait: 0 });
      }
      sparks = sparks.filter((s) => {
        s.wait -= dt;
        if (s.wait > 0) return true;
        if (s.before >= 0) nodes[s.at].glow = Math.min(1, nodes[s.at].glow + 0.45);
        const next = s.hops-- > 0 ? nextNode(s.at, s.before) : -1;
        if (next < 0) return false;
        s.wait = 0.07 + Math.random() * 0.06;
        strike(place(s.at), place(next), { width: 1.3, rough: 0.4, branches: Math.random() < 0.4 ? 1 : 0, grow: s.wait, fade: 0.16 });
        s.before = s.at;
        s.at = next;
        return true;
      });
      // Archi fra il puntatore e i nodi vicini: ognuno dura poco e il successivo prende un'altra strada
      nextArc -= dt;
      if (mouse.on && nextArc <= 0) {
        nextArc = 0.05 + Math.random() * 0.09;
        const to = pick([target, target, ...nodes[target].lines]);
        strike(pointer, place(to), { width: 1.4, rough: 0.6, branches: Math.random() < 0.6 ? 1 : 0, grow: 0.03, fade: 0.13 });
        nodes[to].glow = Math.max(nodes[to].glow, 0.6);
      }
      for (const bolt of bolts) bolt.age += dt;
      bolts = bolts.filter((bolt) => bolt.age < bolt.grow + bolt.again + bolt.fade * 4);
    };

    const lit = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x - mouse.x, y - mouse.y) / REACH) * mouse.power;
    const line = (x1: number, y1: number, x2: number, y2: number, alpha: number, width: number) => {
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    const dot = (x: number, y: number, r: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };

    /** Alone di luce attorno a un punto. */
    const shine = (x: number, y: number, r: number, alpha: number) => {
      const light = ctx.createRadialGradient(x, y, 0, x, y, r);
      light.addColorStop(0, halo);
      light.addColorStop(1, 'transparent');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = light;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    };
    const drawBolt = (bolt: Bolt) => {
      const [ax, ay] = bolt.a();
      const [bx, by] = bolt.b();
      const vx = bx - ax;
      const vy = by - ay;
      const front = Math.min(1, bolt.age / bolt.grow);
      const since = bolt.age - bolt.grow;
      const first = since < 0 ? 0.65 : Math.exp(-since / bolt.fade);
      // Il secondo lampo ripercorre solo il canale principale, i rami restano spenti
      const second = bolt.again && since > bolt.again ? 0.8 * Math.exp(-(since - bolt.again) / bolt.fade) : 0;
      ctx.lineJoin = 'round';
      bolt.traces.forEach((trace, i) => {
        const shown = i ? Math.min(1, (front - trace.from) / (1 - trace.from)) : front;
        const power = i ? first * 0.75 : Math.max(first, second);
        const count = Math.ceil(shown * (trace.points.length - 1));
        if (count < 1 || power < 0.02) return;
        ctx.beginPath();
        for (let k = 0; k <= count; k++) {
          const [u, v] = trace.points[k];
          ctx.lineTo(ax + vx * u - vy * v, ay + vy * u + vx * v);
        }
        ctx.strokeStyle = halo;
        for (const [size, alpha] of [[14, 0.06], [7, 0.13], [3, 0.4]]) {
          ctx.lineWidth = trace.width * size;
          ctx.globalAlpha = alpha * power;
          ctx.stroke();
        }
        ctx.strokeStyle = core;
        ctx.lineWidth = trace.width * (0.6 + power * 0.4);
        ctx.globalAlpha = Math.min(1, power * 1.3);
        ctx.stroke();
      });
      const size = bolt.traces[0].width * 16;
      if (since >= 0) shine(bx, by, size, 0.6 * Math.max(first, second));
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      ctx.strokeStyle = wire;
      ctx.fillStyle = wire;
      // Quasi tutta la rete è spenta: linee e punti spenti si disegnano in un colpo solo, che pesa molto meno sul processore
      const wires = new Path2D();
      const spots = new Path2D();
      nodes.forEach((n, i) => {
        const x = n.x + n.dx + n.sx;
        const y = n.y + n.dy + n.sy;
        for (const j of n.lines) {
          if (j < i) continue;
          const m = nodes[j];
          const light = Math.min(1, lit((x + m.x) / 2, (y + m.y) / 2) + (n.glow + m.glow) * 0.3);
          const mx = m.x + m.dx + m.sx;
          const my = m.y + m.dy + m.sy;
          if (light < DARK) { wires.moveTo(x, y); wires.lineTo(mx, my); } else line(x, y, mx, my, 0.2 + light * 0.7, 1 + light * 0.8);
        }
        const light = Math.min(1, lit(x, y) + n.glow);
        if (light < DARK) { spots.moveTo(x + 1.8, y); spots.arc(x, y, 1.8, 0, Math.PI * 2); } else dot(x, y, 1.8 + light * 2.2, 0.4 + light * 0.6);
      });
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1;
      ctx.stroke(wires);
      ctx.globalAlpha = 0.4;
      ctx.fill(spots);
      ctx.globalCompositeOperation = 'lighter'; // la luce si somma dove i fulmini si incrociano
      for (const bolt of bolts) drawBolt(bolt);
      if (mouse.power > 0.02) {
        shine(mouse.x, mouse.y, 46, 0.5 * mouse.power);
        ctx.fillStyle = core;
        dot(mouse.x, mouse.y, 2.6, mouse.power);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      update(Math.min(0.05, (now - last) / 1000));
      last = now;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (still.matches || frozen) { sparks = []; bolts = []; waves = []; mouse.on = false; mouse.power = 0; draw(); return; }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const resize = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      const sameGrid = canvas.clientWidth === w && canvas.clientHeight <= gridHeight;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * scale;
      canvas.height = h * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      // Sul telefono la tastiera accorcia la pagina: la rete resta la stessa
      if (!sameGrid) {
        nodes = buildGrid(w, h);
        gridHeight = h;
        sparks = [];
        bolts = [];
        target = -1;
      }
      run();
    };

    const move = (e: PointerEvent) => {
      if (still.matches || frozen || box) return;
      mouse.toX = e.clientX;
      mouse.toY = e.clientY;
      // Appena entra parte da dove si trova, non dall'ultimo punto lasciato
      if (!mouse.on && mouse.power < 0.05) { mouse.x = e.clientX; mouse.y = e.clientY; }
      mouse.on = true;
    };
    const leave = () => { mouse.on = false; };
    const press = (e: PointerEvent) => {
      if (still.matches || frozen || box) return;
      move(e);
      aim(nearest(e.clientX, e.clientY));
      waves.push({ x: e.clientX, y: e.clientY, r: 0 });
      // Fulmini in direzioni diverse, verso nodi abbastanza lontani da far vedere i rami
      const from: Point = [e.clientX, e.clientY];
      const turn = Math.random() * Math.PI * 2;
      for (let i = 0; i < CLICK_BOLTS; i++) {
        const angle = turn + ((i + Math.random() * 0.6) / CLICK_BOLTS) * Math.PI * 2;
        const far = 220 + Math.random() * 240;
        const to = nearest(from[0] + Math.cos(angle) * far, from[1] + Math.sin(angle) * far);
        if (to === target) continue;
        strike(() => from, place(to), { width: 2.2, rough: 0.5, branches: 3, grow: 0.06 + Math.random() * 0.05, fade: 0.17, again: 0.12 + Math.random() * 0.12 });
        nodes[to].glow = 1;
      }
    };
    const release = (e: PointerEvent) => { if (e.pointerType !== 'mouse') leave(); };

    const watcher = new ResizeObserver(resize);
    watcher.observe(canvas);
    still.addEventListener('change', run);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', press, { passive: true });
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', leave);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      still.removeEventListener('change', run);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', leave);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, [frozen, box]);

  return <canvas ref={ref} aria-hidden="true" data-scene="grid" className={`${box ? 'absolute' : 'fixed'} inset-0 w-full h-full pointer-events-none`} />;
}
