import { tr } from '../i18n';

export const LOGO_TYPES = 'image/png,image/jpeg,image/webp,image/svg+xml';
const LOGO_MAX_BYTES = 512 * 1024;

/** Legge il file scelto per un logo come data URL; errore già tradotto se formato o peso non vanno bene. */
export function readLogoFile(file: File): Promise<string> {
  if (!LOGO_TYPES.split(',').includes(file.type) || file.size > LOGO_MAX_BYTES) {
    return Promise.reject(new Error(tr('Logo: immagine PNG, JPEG, WebP o SVG fino a 512 KB')));
  }
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
