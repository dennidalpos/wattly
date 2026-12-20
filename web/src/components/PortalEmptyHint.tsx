import { can } from '../api/client';
import React from 'react';
import { Link } from 'react-router-dom';
import { PlugZap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';
import { EmptyState } from './ui';
import { tr } from '../i18n';

/**
 * Stato vuoto delle pagine che si riempiono dal portale dell'agenzia (Fase 22, gestionale vuoto).
 * Dice cosa manca davvero: nessun portale configurato, account non collegato, oppure solo l'aggiornamento.
 * `what` descrive i dati della pagina ("le pratiche", "i piani provvigionali"); `manual` l'alternativa senza portale.
 */
export function PortalEmptyHint({ what, manual }: { what: string; manual?: React.ReactNode }) {
  const { user } = useAuth();
  const { primary } = usePortal();
  const isAdmin = can(user, 'settings.manage');
  const linkCls = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-bold';

  if (!primary) {
    return (
      <EmptyState
        icon={<PlugZap className="w-8 h-8" />}
        title={tr('Nessun portale d\'agenzia configurato')}
        description={<>{tr('Qui compaiono {{what}} scaricati dal portale dell\'agenzia o del mandante, se ne ha uno. {{v}}', { what, v: isAdmin ? tr('Puoi configurarlo in Impostazioni → Organizzazione e portali.') : tr('Chiedi all\'amministratore se ce n\'è uno da configurare.') })} {manual}</>}
        action={isAdmin ? <Link to="/impostazioni/organizzazione" className={linkCls}>{tr('Configura un portale')}</Link> : undefined}
      />
    );
  }
  if (!primary.account) {
    return (
      <EmptyState
        icon={<PlugZap className="w-8 h-8" />}
        title={tr('Collega il tuo account {{name}}', { name: primary.name })}
        description={<>{tr('Dopo il collegamento {{what}} arrivano da soli, insieme allo stato delle pratiche e alla modulistica.', { what })} {manual}</>}
        action={<Link to="/impostazioni/portale" className={linkCls}>{tr('Collega il portale')}</Link>}
      />
    );
  }
  return (
    <EmptyState
      title={tr('Ancora nulla da {{name}}', { name: primary.name })}
      description={<>{tr('Usa "Aggiorna dal portale" in alto per scaricare {{what}}.', { what })} {manual}</>}
    />
  );
}
