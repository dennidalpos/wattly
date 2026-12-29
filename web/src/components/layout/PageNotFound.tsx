import { Link } from 'react-router-dom';
import { buttonClass, cardClass, EmptyState, PageHeader } from '../ui';
import { tr } from '../../i18n';

/** Indirizzo che non c'è o, con `hidden`, che questo utente non può aprire: lo si dice, invece di portarlo altrove senza spiegare. */
export function PageNotFound({ hidden = false }: { hidden?: boolean }) {
  return (
    <div className="space-y-4">
      <PageHeader title={hidden ? tr('Pagina non disponibile') : tr('Pagina non trovata')} />
      <div className={cardClass}>
        <EmptyState
          title={hidden ? tr('Non puoi aprire questa pagina') : tr('Questo indirizzo non esiste')}
          description={hidden ? tr('Il tuo ruolo non la comprende, oppure la funzione è spenta. Se ti serve, chiedi a un amministratore.') : tr('Forse la pagina ha cambiato posto: cercala nel menu o con la ricerca in alto.')}
          action={<Link to="/" className={buttonClass('primary')}>{tr('Vai a Oggi')}</Link>}
        />
      </div>
    </div>
  );
}
