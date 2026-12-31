import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { choiceClass, PageSkeleton, useGuardedLink } from '../../components/ui';
import { tr } from '../../i18n';
import { PdaPage } from './PdaPage';
import { PdfUniversalPage } from './PdfUniversalPage';

const FORMS = [
  { value: 'pda', label: tr('PDA precompilate'), text: tr('Il contratto originale del fornitore, riempito con i dati del cliente.') },
  { value: 'scheda', label: tr('Scheda raccolta dati'), text: tr('Un modulo uguale per tutti i fornitori: si compila qui o si legge da un PDF già compilato.') }
];

/** Pratiche → Moduli da compilare: quale modulo dice l'indirizzo (`modulo=scheda`, altrimenti la PDA), con il cliente e la pratica già scelti. Senza PDA installate c'è solo la scheda. */
export function FormsPage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const guardLink = useGuardedLink();
  const [withPda, setWithPda] = useState<boolean | null>(null);
  useEffect(() => {
    // Se l'elenco non arriva la pagina delle PDA dice da sola che cosa non va
    api<{ templates: unknown[] }>('/api/pda/templates').then((r) => setWithPda(r.templates.length > 0)).catch(() => setWithPda(true));
  }, []);
  const asked = searchParams.get('modulo') === 'scheda';
  const sheet = asked || withPda === false;
  const linkTo = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'scheda') next.set('modulo', value); else next.delete('modulo');
    const query = next.toString();
    return `/pratiche/moduli${query ? `?${query}` : ''}`;
  };
  return (
    <div className="space-y-5">
      {withPda && <nav aria-label={tr('Quale modulo compilare')} className="grid gap-2 sm:grid-cols-2">
        {FORMS.map((f) => {
          const active = sheet === (f.value === 'scheda');
          const to = linkTo(f.value);
          return (
            <Link key={f.value} to={to} state={location.state} onClick={(e) => { if (!active) guardLink(e, to); }} aria-current={active ? 'true' : undefined} className={choiceClass(active, undefined, 'px-4 py-2.5')}>
              <span className="block text-sm font-semibold">{f.label}</span>
              <span className="block font-normal text-slate-700">{f.text}</span>
            </Link>
          );
        })}
      </nav>}
      {sheet ? <PdfUniversalPage /> : withPda === null ? <PageSkeleton label={tr('Caricamento…')} /> : <PdaPage />}
    </div>
  );
}
