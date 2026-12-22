// Opens HEIC photos, for the OCR (ocr-worker.mjs) and for the preview of the attachments (heic-preview.mjs).
// Slow and memory hungry: never call it from the main thread of the server.
import decode from 'heic-decode';

/** The photo has more pixels than allowed: found before decoding it. */
export class ImageTooLarge extends Error {}

/** First image of the file as RGBA pixels, already turned as the photo says. */
export async function decodeHeic(buffer, maxPixels) {
  const images = await decode.all({ buffer });
  try {
    const { width, height } = images[0];
    if (!(width > 0 && height > 0) || width * height > maxPixels) throw new ImageTooLarge('Immagine troppo grande o non valida');
    return await images[0].decode();
  } finally {
    images.dispose();
  }
}
