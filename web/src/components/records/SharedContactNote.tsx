import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { tr } from '../../i18n';

export interface ContactWarning { field: string; clients: Array<{ id: number; name: string }>; others: boolean }

const SHOWN = 5;

/** Avviso sotto un recapito scritto anche su altre schede; delle schede altrui il server dice solo che esistono. */
export function SharedContactNote({ warnings, fields, values }: { warnings: ContactWarning[]; fields: string[]; values: Record<string, unknown> }) {
  return warnings.filter((w) => fields.includes(w.field)).map((w) => (
    <p key={w.field} role="status" className="mt-1 text-amber-800 break-words">
      {w.clients.length === 0
        ? tr('{{value}} è usato anche da altri clienti che non puoi vedere.', { value: String(values[w.field] ?? '') })
        : (
          <>
            {tr('{{value}} è usato anche da:', { value: String(values[w.field] ?? '') })}{' '}
            {w.clients.slice(0, SHOWN).map((c, i) => <Fragment key={c.id}>{i > 0 && ', '}<Link to={`/clienti/${c.id}`} className="underline font-medium">{c.name}</Link></Fragment>)}
            {w.clients.length > SHOWN && ` ${tr('e altri {{n}}', { n: w.clients.length - SHOWN })}`}
            {w.others && ` ${tr('e da altri clienti che non puoi vedere')}`}.
          </>
        )}
    </p>
  ));
}
