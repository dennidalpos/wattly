import { useEffect, useRef, useState } from 'react';
import { rememberedScene, type SceneName } from '../../lib/login-scene';
import { PowerGrid } from './PowerGrid';
import { SCENES, type SceneMoment } from './login-scenes';

/** Istante mostrato da una scena ferma: all'inizio certe parti non sono ancora entrate. */
const STILL_AT = 7;

/** `still` = un fotogramma solo; `box` = dentro il suo contenitore invece che su tutto lo schermo, senza seguire il puntatore. */
function SceneCanvas({ name, still, box }: { name: Exclude<SceneName, 'grid'>; still: boolean; box: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const colors = { wire: css.getPropertyValue('--color-sky-500').trim(), halo: css.getPropertyValue('--color-brand').trim() };
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const now: SceneMoment = { t: STILL_AT, dt: 0, x: 0, y: 0, power: 0, taps: [] };
    const to = { x: 0, y: 0, on: false };
    let w = 0, h = 0, last = 0, frame = 0;
    let draw: ReturnType<(typeof SCENES)[typeof name]> | null = null;

    const paint = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      draw?.(ctx, now);
      ctx.restore();
    };
    const tick = (time: number) => {
      const dt = Math.min(0.05, (time - last) / 1000);
      last = time;
      const ease = 1 - Math.exp(-dt * 8);
      now.dt = dt; now.t += dt;
      now.x += (to.x - now.x) * ease; now.y += (to.y - now.y) * ease;
      now.power += ((to.on ? 1 : 0) - now.power) * (1 - Math.exp(-dt * 4));
      for (const p of now.taps) p.age += dt;
      now.taps = now.taps.filter((p) => p.age < 2);
      paint();
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (still || calm.matches) { now.dt = 0; now.power = 0; now.taps = []; paint(); return; }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const resize = () => {
      const scale = box ? 1 : Math.min(1.5, window.devicePixelRatio || 1);
      // Sul telefono la tastiera accorcia la pagina: la scena resta la stessa
      const same = draw && canvas.clientWidth === w && canvas.clientHeight <= h;
      if (!same) {
        w = canvas.clientWidth; h = canvas.clientHeight;
        if (!w || !h) return;
        draw = SCENES[name]({ w, h, ...colors });
      }
      canvas.width = w * scale; canvas.height = canvas.clientHeight * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      run();
    };
    const move = (e: PointerEvent) => {
      to.x = e.clientX; to.y = e.clientY;
      if (!to.on && now.power < 0.05) { now.x = to.x; now.y = to.y; }
      to.on = true;
    };
    const leave = () => { to.on = false; };
    const press = (e: PointerEvent) => { move(e); now.taps = [...now.taps.slice(-3), { x: e.clientX, y: e.clientY, age: 0 }]; };
    const release = (e: PointerEvent) => { if (e.pointerType !== 'mouse') leave(); };

    const watcher = new ResizeObserver(resize);
    watcher.observe(canvas);
    calm.addEventListener('change', run);
    const follow = !box && !still;
    if (follow) {
      window.addEventListener('pointermove', move, { passive: true });
      window.addEventListener('pointerdown', press, { passive: true });
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', leave);
      document.documentElement.addEventListener('pointerleave', leave);
    }
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      calm.removeEventListener('change', run);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', leave);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, [name, still, box]);
  return <canvas ref={ref} aria-hidden="true" data-scene={name} className={`${box ? 'absolute' : 'fixed'} inset-0 w-full h-full pointer-events-none`} />;
}

export function SceneView({ name, still = false, box = false }: { name: SceneName; still?: boolean; box?: boolean }) {
  return name === 'grid' ? <PowerGrid still={still} box={box} /> : <SceneCanvas name={name} still={still} box={box} />;
}

/** Sfondo dell'accesso, della prima password e del blocco: la scena scelta dall'ultimo utente di questo PC. */
export function LoginScene() {
  const [{ name, still }] = useState(rememberedScene);
  return <SceneView name={name} still={still} />;
}
