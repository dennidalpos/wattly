import { Link } from 'react-router-dom';
import { useMenuCounts } from '../../context/MenuCounts';
import { Button, Notice } from '../ui';
import { tr } from '../../i18n';

/**
 * Gli storni solo sul portale contano tra le pratiche KO, ma né Contratti né il filtro KO del portale li mostrano:
 * da qui si raggiungono. In Stato sul portale si passa al filtro senza cambiare pagina (`onOpen`).
 */
export function ReversalNotice({ onOpen }: { onOpen?: () => void }) {
  const n = useMenuCounts()?.koReversals;
  if (!n) return null;
  return (
    <Notice tone="warning">
      {n === 1 ? tr('Tra le pratiche KO c\'è 1 storno solo sul portale.') : tr('Tra le pratiche KO ci sono {{n}} storni solo sul portale.', { n })}{' '}
      {onOpen
        ? <Button variant="link" onClick={onOpen}>{tr('Vedi gli storni')}</Button>
        : <Link to="/pratiche/portale?gruppo=storno" className="font-semibold underline">{tr('Vedi gli storni')}</Link>}
    </Notice>
  );
}
