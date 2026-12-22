// Turns a HEIC photo into a JPEG for the screen. Run by heic-preview.ts in a process of its own:
//   node heic-preview.mjs [file]      without a file the photo comes from the standard input; JPEG on the standard output; exit code 2 = too large, 3 = damaged or not HEIC
// Plain JavaScript (.mjs), so it works the same from the sources and from the compiled version.
import fs from 'node:fs';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { decodeHeic, ImageTooLarge } from './heic.mjs';

/** Above the 48 megapixels of the phones; decoded, it takes a few hundred MB. */
const MAX_PIXELS = 64_000_000;
const LONG_SIDE = 2000;

const buffer = process.argv[2] ? fs.readFileSync(process.argv[2]) : Buffer.concat(await process.stdin.toArray());
let photo = null;
try {
  photo = await decodeHeic(buffer, MAX_PIXELS);
} catch (e) {
  process.exitCode = e instanceof ImageTooLarge ? 2 : 3;
}
if (photo) {
  const { width, height, data } = photo;
  const full = createCanvas(width, height);
  full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const k = Math.min(1, LONG_SIDE / Math.max(width, height));
  const out = createCanvas(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
  const g = out.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, out.width, out.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, out.width, out.height);
  process.stdout.write(out.toBuffer('image/jpeg', 85));
}
