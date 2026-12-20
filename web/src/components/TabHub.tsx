import React from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useGuardedLink } from './ui/UnsavedChanges';

export interface HubTab {
  path: string; // segmento relativo, es. "scadenze"
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
  /** Raggiungibile dal suo indirizzo ma senza linguetta (es. pagine che servono solo in certi momenti) */
  offBar?: boolean;
}

/** Sezione con schede: ogni scheda ha il proprio indirizzo (/sezione/scheda). */
export function TabHub({ base, title, subtitle, tabs, actions }: { base: string; title: string; subtitle?: string; tabs: HubTab[]; actions?: React.ReactNode }) {
  const routable = tabs.filter((t) => !t.hidden);
  const visible = routable.filter((t) => !t.offBar);
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">{title}</h1>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {visible.length > 1 && (
        <div className="flex gap-1 border-b border-slate-200 overflow-x-auto overflow-y-hidden scrollbar-none lg:flex-wrap lg:overflow-visible" aria-label={title}>
          {visible.map((t) => (
            <Link
              key={t.path}
              to={`${base}/${t.path}`}
              onClick={(e) => guardLink(e, `${base}/${t.path}`)}
              aria-current={pathname === `${base}/${t.path}` || pathname.startsWith(`${base}/${t.path}/`) ? 'page' : undefined}
              className={`px-3.5 py-2 text-xs font-bold whitespace-nowrap border-b-2 -mb-px transition ${
                pathname === `${base}/${t.path}` || pathname.startsWith(`${base}/${t.path}/`)
                  ? 'border-sky-700 text-sky-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </Link>
          ))}
        </div>
      )}
      <Routes>
        {routable.map((t) => (
          <Route key={t.path} path={`${t.path}/*`} element={<div className="hub-tab">{t.element}</div>} />
        ))}
        <Route path="*" element={<Navigate to={visible[0] ? `${base}/${visible[0].path}` : '/'} replace />} />
      </Routes>
    </div>
  );
}
