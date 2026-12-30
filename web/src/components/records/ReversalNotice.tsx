import { Link } from 'react-router-dom';
import { useMenuCounts } from '../../context/MenuCounts';
import { usePortal } from '../../context/PortalContext';
import { Button, Notice } from '../ui';
import { tr } from '../../i18n';

/**
 * Gli storni solo sul portale contano tra le pratiche KO, ma né Pratiche → Elenco né il gruppo KO del portale li mostrano:
 * da qui si raggiungono. In Pratiche dal portale si passa al filtro senza cambiare pagina (`onOpen`).
 */
export function ReversalNotice({ onOpen }: { onOpen?: () => void }) {
  const n = useMenuCounts()?.koReversals;
  const { hasPortals } = usePortal();
  // Senza il portale la loro pagina non c'è
  if (!n || !hasPortals) return null;
  return (
    <Notice tone="warning">
      {n === 1 ? tr('Tra le pratiche KO c\'è 1 storno solo sul portale.') : tr('Tra le pratiche KO ci sono {{n}} storni solo sul portale.', { n })}{' '}
      {onOpen
        ? <Button variant="link" onClick={onOpen}>{tr('Vedi gli storni')}</Button>
        : <Link to="/portali/pratiche?gruppo=storno" className="font-semibold underline">{tr('Vedi gli storni')}</Link>}
    </Notice>
  );
}
