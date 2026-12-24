import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../api/client';

export interface SupplierLogoInfo { slug: string; version: string; origin: 'PORTALE' | 'SITO' | 'MANUALE'; source: string | null; hasOwn: boolean; names: string[] }
export interface OtherSupplier { slug: string; name: string }

// Un solo elenco per tutta l'app: le righe di una tabella non chiedono ognuna la propria
let logos: SupplierLogoInfo[] | null = null;
let others: OtherSupplier[] = [];
let loading = false;
const listeners = new Set<() => void>();
const norm = (s: string) => s.trim().toLowerCase();

export async function reloadSupplierLogos(): Promise<void> {
  loading = true;
  try {
    const r = await api<{ logos: SupplierLogoInfo[]; others: OtherSupplier[] }>('/api/suppliers/logos');
    others = r.others;
    logos = r.logos;
    listeners.forEach((l) => l());
  } catch { /* senza elenco restano le iniziali: si riprova alla prossima pagina */ } finally {
    loading = false;
  }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Fornitori scritti solo in pratiche o documenti, senza scheda in Fornitori e regole. */
export function useOtherSuppliers(): OtherSupplier[] {
  return useSyncExternalStore(subscribe, () => others);
}

export function useSupplierLogo({ slug, name }: { slug?: string | null; name?: string | null }): SupplierLogoInfo | undefined {
  const list = useSyncExternalStore(subscribe, () => logos);
  useEffect(() => { if (!logos && !loading) void reloadSupplierLogos(); }, []);
  return list?.find((l) => (slug ? l.slug === norm(slug) : Boolean(name) && l.names.some((n) => norm(n) === norm(name!))));
}

const initials = (name: string) => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2)).toUpperCase();
};

/** Logo del fornitore o, se manca, le sue iniziali. Decorativo: il nome è sempre scritto accanto. */
export function SupplierLogo({ slug, name, size = 'sm' }: { slug?: string | null; name: string; size?: 'sm' | 'lg' }) {
  const logo = useSupplierLogo({ slug, name });
  const box = size === 'lg' ? 'w-16 h-11 text-sm' : 'w-9 h-7 text-xs';
  return (
    <span aria-hidden="true" className={`${box} shrink-0 inline-flex items-center justify-center overflow-hidden rounded border border-line bg-head font-semibold text-muted`}>
      {logo
        ? <img src={`/api/suppliers/logo/${encodeURIComponent(logo.slug)}?v=${logo.version}`} alt="" loading="lazy" className="w-full h-full object-contain p-0.5 bg-(--logo-paper) keep-colors" />
        : initials(name)}
    </span>
  );
}
