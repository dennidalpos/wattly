import React from 'react';
import { Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

/** Logo dell'organizzazione (Preferenze → Logo) o, senza logo, il fulmine di Wattly. */
export function OrgLogo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const { org } = useAuth();
  const box = size === 'lg' ? 'w-11 h-11' : 'w-8 h-8';
  if (org.logoUrl) {
    return <img src={org.logoUrl} alt="" className={`${box} shrink-0 rounded-md bg-white object-contain p-0.5 keep-colors`} />;
  }
  return (
    <div className={`${box} shrink-0 rounded-md bg-sky-700 flex items-center justify-center`} aria-hidden="true">
      <Zap className={size === 'lg' ? 'w-6 h-6 text-(--wl-amber-300)' : 'w-5 h-5 text-(--wl-amber-300)'} />
    </div>
  );
}
