/**
 * Copia un testo negli appunti. `navigator.clipboard` esiste solo su HTTPS o localhost: dagli altri PC della rete
 * Wattly si apre di solito in http://, quindi serve anche il metodo classico con un'area di testo nascosta.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* non disponibile o negato: si prova il metodo classico */ }
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  // Con una finestra aperta il resto della pagina è fermo: fuori da lei non si seleziona e non si copia nulla
  ([...document.querySelectorAll('dialog[open]')].pop() ?? document.body).appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* resta false */ }
  area.remove();
  previous?.focus();
  return ok;
}
