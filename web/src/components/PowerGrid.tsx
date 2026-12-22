import { useEffect, useRef } from 'react';

/** Nodo della rete: posizione di riposo, spostamento verso il puntatore, luce residua, linee che partono da qui. */
interface Node { x: number; y: number; dx: number; dy: number; glow: number; lines: number[] }
/** Impulso di corrente che percorre una linea da un nodo all'altro. */
interface Pulse { from: number; to: number; t: number; speed: number; hops: number; out: boolean }

const REACH = 240; // raggio, in pixel, entro cui il puntatore accende la rete
const PULL = 16; // spostamento massimo dei nodi verso il puntatore
const MAX_PULSES = 70;
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** Griglia irregolare di nodi, collegati ai vicini come una rete di distribuzione. */
function buildGrid(w: number, h: number): Node[] {
  const step = Math.max(84, Math.sqrt((w * h) / 260));
  const cols = Math.ceil(w / step) + 2;
  const rows = Math.ceil(h / step) + 2;
  const nodes: Node[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const jitter = () => (Math.random() - 0.5) * step * 0.6;
      nodes.push({ x: (c - 0.5) * step + jitter(), y: (r - 0.5) * step + jitter(), dx: 0, dy: 0, glow: 0, lines: [] });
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

/**
 * Sfondo della pagina di accesso: una rete elettrica che segue il puntatore. Gli impulsi corrono verso il nodo più vicino,
 * un clic o un tocco li manda in fuori. Con «riduci movimento» nel sistema la rete resta disegnata e ferma.
 */
export function PowerGrid() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const wire = css.getPropertyValue('--color-sky-500'); // segue il colore principale scelto
    const spark = css.getPropertyValue('--wl-amber-300'); // il giallo del fulmine
    const still = matchMedia('(prefers-reduced-motion: reduce)');

    let w = 0;
    let h = 0;
    let gridHeight = 0;
    let nodes: Node[] = [];
    let hops: number[] = []; // distanza di ogni nodo da `target`, in linee
    let target = -1;
    let pulses: Pulse[] = [];
    let waves: Array<{ x: number; y: number; r: number }> = [];
    const mouse = { x: 0, y: 0, toX: 0, toY: 0, on: false, power: 0 };
    let nextPulse = 0;
    let last = 0;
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
    const launch = (from: number, out: boolean) => {
      const to = nextNode(from, -1, out);
      if (to >= 0 && pulses.length < MAX_PULSES) pulses.push({ from, to, t: 0, speed: out ? 5 : 2.6 + Math.random() * 1.6, hops: out ? 5 : 14, out });
    };
    /** Prossimo nodo: verso il puntatore, in fuori dopo un clic, a caso quando il puntatore non c'è. */
    const nextNode = (at: number, before: number, out: boolean) => {
      const ways = nodes[at].lines.filter((n) => n !== before);
      if (!out && !mouse.on) return ways.length ? pick(ways) : -1;
      const good = ways.filter((n) => (out ? hops[n] > hops[at] : hops[n] < hops[at]));
      return good.length ? pick(good) : -1;
    };

    const update = (dt: number) => {
      const ease = 1 - Math.exp(-dt * 9);
      mouse.x += (mouse.toX - mouse.x) * ease;
      mouse.y += (mouse.toY - mouse.y) * ease;
      mouse.power += ((mouse.on ? 1 : 0) - mouse.power) * (1 - Math.exp(-dt * 4));
      for (const wave of waves) wave.r += dt * 620;
      waves = waves.filter((wave) => wave.r < 700);
      for (const n of nodes) {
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
      nextPulse -= dt;
      if (nextPulse <= 0) {
        nextPulse = mouse.on ? 0.07 : 0.3;
        // Verso il puntatore partono da qualche linea di distanza, così si vedono arrivare
        const start = Math.floor(Math.random() * nodes.length);
        if (!mouse.on || (hops[start] > 2 && hops[start] < 9)) launch(start, false);
      }
      pulses = pulses.filter((p) => {
        p.t += dt * p.speed;
        if (p.t < 1) return true;
        nodes[p.to].glow = Math.min(1, nodes[p.to].glow + 0.45);
        const next = --p.hops > 0 ? nextNode(p.to, p.from, p.out) : -1;
        if (next < 0) return false;
        p.from = p.to;
        p.to = next;
        p.t -= 1;
        return true;
      });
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

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      ctx.strokeStyle = wire;
      ctx.fillStyle = wire;
      nodes.forEach((n, i) => {
        const x = n.x + n.dx;
        const y = n.y + n.dy;
        for (const j of n.lines) {
          if (j < i) continue;
          const m = nodes[j];
          const light = Math.min(1, lit((x + m.x) / 2, (y + m.y) / 2) + (n.glow + m.glow) * 0.3);
          line(x, y, m.x + m.dx, m.y + m.dy, 0.2 + light * 0.7, 1 + light * 0.8);
        }
        const light = Math.min(1, lit(x, y) + n.glow);
        dot(x, y, 1.8 + light * 2.2, 0.4 + light * 0.6);
      });
      ctx.strokeStyle = spark;
      ctx.fillStyle = spark;
      // Il puntatore è un nodo della rete: si collega ai tre più vicini
      if (mouse.power > 0.02 && target >= 0) {
        for (const i of [target, ...nodes[target].lines].slice(0, 3)) {
          const n = nodes[i];
          line(mouse.x, mouse.y, n.x + n.dx, n.y + n.dy, 0.55 * mouse.power, 1.2);
        }
        dot(mouse.x, mouse.y, 12, 0.14 * mouse.power);
        dot(mouse.x, mouse.y, 3.5, mouse.power);
      }
      for (const p of pulses) {
        const a = nodes[p.from];
        const b = nodes[p.to];
        const at = (t: number): [number, number] => [a.x + a.dx + (b.x + b.dx - a.x - a.dx) * t, a.y + a.dy + (b.y + b.dy - a.y - a.dy) * t];
        const [x, y] = at(p.t);
        const [tx, ty] = at(Math.max(0, p.t - 0.4));
        line(tx, ty, x, y, 0.22, 6);
        line(tx, ty, x, y, 0.9, 1.8);
        dot(x, y, 2.4, 1);
      }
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
      if (still.matches) { pulses = []; waves = []; mouse.on = false; mouse.power = 0; draw(); return; }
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
        pulses = [];
        target = -1;
      }
      run();
    };

    const move = (e: PointerEvent) => {
      if (still.matches) return;
      mouse.toX = e.clientX;
      mouse.toY = e.clientY;
      // Appena entra parte da dove si trova, non dall'ultimo punto lasciato
      if (!mouse.on && mouse.power < 0.05) { mouse.x = e.clientX; mouse.y = e.clientY; }
      mouse.on = true;
    };
    const leave = () => { mouse.on = false; };
    const press = (e: PointerEvent) => {
      if (still.matches) return;
      move(e);
      aim(nearest(e.clientX, e.clientY));
      waves.push({ x: e.clientX, y: e.clientY, r: 0 });
      for (let i = 0; i < 12; i++) launch(target, true);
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
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="fixed inset-0 w-full h-full pointer-events-none" />;
}
