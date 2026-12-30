import React from 'react';
import { Link } from 'react-router-dom';
import { PlugZap } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { EmptyState } from '../ui';
import { tr } from '../../i18n';

/**
 * Stato vuoto delle pagine che si riempiono dal portale dell'agenzia: ci sono solo con un portale in funzione.
 * Dice cosa manca davvero: l'account non collegato, oppure solo l'aggiornamento.
 * `what` descrive i dati della pagina ("le pratiche", "i piani provvigionali"); `manual` l'alternativa senza portale.
 */
export function PortalEmptyHint({ what, manual }: { what: string; manual?: React.ReactNode }) {
  const { portals } = usePortal();
  const linked = portals.filter((p) => p.account?.username);
  const linkCls = 'inline-flex items-center gap-1 px-3 py-2 rounded-md bg-brand hover:bg-brand-strong text-white text-xs font-semibold';

  if (!linked.length) {
    return (
      <EmptyState
        icon={<PlugZap className="w-8 h-8" />}
        title={tr('Collega il tuo account {{name}}', { name: portals.map((p) => p.name).join(' · ') })}
        description={<>{tr('Dopo il collegamento {{what}} arrivano da soli, insieme allo stato delle pratiche e alla modulistica.', { what })} {manual}</>}
        action={<Link to="/portali/accessi" className={linkCls}>{tr('Collega il portale')}</Link>}
      />
    );
  }
  return (
    <EmptyState
      title={tr('Ancora nulla da {{name}}', { name: linked.map((p) => p.name).join(' · ') })}
      description={<>{tr('In «Accessi ai portali» premi «Aggiorna ora» per scaricare {{what}}.', { what })} {manual}</>}
      action={<Link to="/portali/accessi" className={linkCls}>{tr('Vai agli accessi ai portali')}</Link>}
    />
  );
}
