/** Posizioni su una pagina in frazioni (0..1), tra come si vede ruotata in senso orario e com'è nel file. */
export const quarter = (rotation: number) => ((rotation % 360) + 360) % 360;

export function unrotatePointPct(xPct: number, yPct: number, rotation: number) {
  const rot = quarter(rotation);
  if (rot === 90) return { xPct: yPct, yPct: 1 - xPct };
  if (rot === 180) return { xPct: 1 - xPct, yPct: 1 - yPct };
  if (rot === 270) return { xPct: 1 - yPct, yPct: xPct };
  return { xPct, yPct };
}

export function rotatePointPct(xPct: number, yPct: number, rotation: number) {
  const rot = quarter(rotation);
  if (rot === 90) return { xPct: 1 - yPct, yPct: xPct };
  if (rot === 180) return { xPct: 1 - xPct, yPct: 1 - yPct };
  if (rot === 270) return { xPct: yPct, yPct: 1 - xPct };
  return { xPct, yPct };
}

/** Uno spostamento, non un punto: gira anche lui, ma non parte da un angolo della pagina. */
export function unrotateShiftPct(dx: number, dy: number, rotation: number) {
  const from = unrotatePointPct(0, 0, rotation);
  const to = unrotatePointPct(dx, dy, rotation);
  return { xPct: to.xPct - from.xPct, yPct: to.yPct - from.yPct };
}
