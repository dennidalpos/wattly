import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rotatePointPct, unrotatePointPct, unrotateShiftPct } from '../../web/src/lib/pdf-rotation.js';

test('annotazione trascinata su una pagina ruotata: segue il puntatore', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  for (const rotation of [0, 90, 180, 270, -90, 450]) {
    const start = { xPct: 0.3, yPct: 0.4 };
    const back = unrotatePointPct(rotatePointPct(0.3, 0.4, rotation).xPct, rotatePointPct(0.3, 0.4, rotation).yPct, rotation);
    near(back.xPct, 0.3); near(back.yPct, 0.4);
    const shift = unrotateShiftPct(0.1, 0.05, rotation);
    const [before, after] = [rotatePointPct(start.xPct, start.yPct, rotation), rotatePointPct(start.xPct + shift.xPct, start.yPct + shift.yPct, rotation)];
    near(after.xPct - before.xPct, 0.1); near(after.yPct - before.yPct, 0.05);
  }
});
