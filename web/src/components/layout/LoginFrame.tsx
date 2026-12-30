import type React from 'react';
import { useAuth } from '../../context/AuthContext';
import { OrgLogo } from './OrgLogo';
import { LoginScene } from './LoginScene';

/** Riquadro scuro con logo e nome dell'organizzazione: accesso e prima password. */
export function LoginFrame({ children }: { children: React.ReactNode }) {
  const { org } = useAuth();
  return (
    <div className="min-h-screen bg-(--wl-slate-950) flex items-center justify-center p-4">
      <LoginScene />
      {/* Vetro scuro: i testi secondari sono più chiari del solito, restano leggibili anche con una luce forte dietro */}
      <div className="relative w-full max-w-sm rounded-lg border border-brand/40 bg-(--wl-slate-950)/65 backdrop-blur-sm contrast-more:bg-(--wl-slate-950) [--color-muted:var(--wl-slate-300)]">
        <div className="px-6 pt-6 flex items-center gap-3">
          <OrgLogo size="lg" />
          <div>
            <h1 className="text-lg font-semibold leading-tight text-(--wl-slate-50)">{org.orgName}</h1>
            {org.orgSubtitle && <p className="text-xs text-muted">{org.orgSubtitle}</p>}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
