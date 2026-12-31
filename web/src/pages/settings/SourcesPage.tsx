import { useLocation } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { SOURCES, SOURCES_CHECKED_ON, SOURCE_SUBJECTS, textStatus, type SourceText } from '@shared/sources';
import { localDay } from '@shared/local-day';
import { CardHeader, cardClass } from '../../components/ui';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { fmtDate } from '../../lib/format';
import { useKeepInView } from '../../lib/useKeepInView';
import { tr } from '../../i18n';

const STATUS = { 'in vigore': tr('in vigore oggi'), 'non ancora in vigore': tr('non ancora in vigore'), 'non più in vigore': tr('non più in vigore') };

function validity(text: SourceText, today: string): string {
  const status = textStatus(text, today);
  if (!status) return '';
  return [text.from && tr('dal {{date}}', { date: fmtDate(text.from) }), text.to && tr('fino al {{date}}', { date: fmtDate(text.to) }), STATUS[status]].filter(Boolean).join(' · ');
}

/** Impostazioni → Informazioni → Riferimenti: le norme usate dal gestionale, per argomento. L'indirizzo con `#riferimenti/chiave` porta alla voce. */
export function SourcesPage() {
  const { hash, key: visit } = useLocation();
  const open = hash.split('/')[1];
  const today = localDay();
  const date = fmtDate(SOURCES_CHECKED_ON);
  useKeepInView(open && `fonte-${open}`, visit, 'center');

  return (
    <div className="space-y-4 max-w-3xl page-measure">
      <Breadcrumbs onlyExplicit currentLabel={tr('Fonti normative')} />
      <p className="text-xs text-muted">{tr('Questi riferimenti aiutano a controllare il gestionale: non sono una consulenza legale o fiscale. Ultimo controllo: {{date}}.', { date })}</p>
      {Object.entries(SOURCE_SUBJECTS).map(([subject, title]) => (
        <section key={subject} className={cardClass}>
          <CardHeader level={3} title={tr(title)} />
          <ul className="divide-y divide-line">
            {Object.entries(SOURCES).filter(([, s]) => s.subject === subject).map(([key, s]) => (
              <li key={key} id={`fonte-${key}`} aria-current={open === key ? 'true' : undefined} className={`p-4 text-xs space-y-1.5 ${open === key ? 'bg-sky-100' : ''}`}>
                <p className="text-sm text-slate-900">{tr(s.rule)}</p>
                <ul className="space-y-1">
                  {s.links.map((l) => (
                    <li key={l.act}>
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand tap-link hover:underline">{l.act} <ExternalLink className="inline w-3 h-3" aria-hidden="true" /></a>
                      {textStatus(l, today) && <span className="text-slate-600"> · {validity(l, today)}</span>}
                    </li>
                  ))}
                </ul>
                <p className={s.state === 'letto' ? 'text-muted' : 'text-amber-800'}>{s.state === 'letto' ? tr('Testo letto il {{date}}', { date }) : tr('Da confermare, controllato il {{date}}', { date })}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
