import React, { lazy, Suspense, useEffect, useState } from 'react';
import { api, can } from './api/client';
import { createBrowserRouter, RouterProvider, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { BookOpen, CalendarCheck2, Euro, LogOut, Menu, Settings, Users, Wrench, X, Zap, ClipboardList } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PortalProvider, usePortal } from './context/PortalContext';
import { PreferencesProvider, saveLanguage } from './context/PreferencesContext';
import { LoginPage } from './pages/LoginPage';
import { TodayPage } from './pages/TodayPage';
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('./pages/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const PortalContractsPage = lazy(() => import('./pages/PortalContractsPage').then((m) => ({ default: m.PortalContractsPage })));
const CommissionsPage = lazy(() => import('./pages/CommissionsPage').then((m) => ({ default: m.CommissionsPage })));
const SuppliersRulesPage = lazy(() => import('./pages/SuppliersRulesPage').then((m) => ({ default: m.SuppliersRulesPage })));
const PdfUniversalPage = lazy(() => import('./pages/PdfUniversalPage').then((m) => ({ default: m.PdfUniversalPage })));
const PdaPage = lazy(() => import('./pages/PdaPage').then((m) => ({ default: m.PdaPage })));
const ModulisticaPage = lazy(() => import('./pages/ModulisticaPage').then((m) => ({ default: m.ModulisticaPage })));
const ImportExportPage = lazy(() => import('./pages/ImportExportPage').then((m) => ({ default: m.ImportExportPage })));
const UsersAdminPage = lazy(() => import('./pages/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage })));
const NewClientFromDocPage = lazy(() => import('./pages/NewClientFromDocPage').then((m) => ({ default: m.NewClientFromDocPage })));
const PortalSettingsPage = lazy(() => import('./pages/settings/PortalSettingsPage').then((m) => ({ default: m.PortalSettingsPage })));
const MandatesPage = lazy(() => import('./pages/settings/MandatesPage').then((m) => ({ default: m.MandatesPage })));
const OrgSettingsPage = lazy(() => import('./pages/settings/OrgSettingsPage').then((m) => ({ default: m.OrgSettingsPage })));
const BackupSettingsPage = lazy(() => import('./pages/settings/BackupSettingsPage').then((m) => ({ default: m.BackupSettingsPage })));
const AuditLogPage = lazy(() => import('./pages/settings/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
import { TabHub } from './components/TabHub';
import { ChangePasswordForm, ForcedPasswordChange } from './components/ChangePasswordForm';
import { PortalSyncButton } from './components/PortalSyncButton';
import { ConfirmProvider } from './components/ConfirmDialog';
import { LanguageSelect } from './components/LanguageSelect';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageSkeleton, ToastProvider, UnsavedChangesProvider, useGuardedLink } from './components/ui';
import { tr } from './i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };

function Shell() {
  const { user, org, loading, logout, refresh } = useAuth();
  const location = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const guardLink = useGuardedLink();

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm">{tr('Avvio…')}</div>;
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <ForcedPasswordChange name={user.fullName} onDone={refresh} onLogout={logout} />;

  const links = [
    { to: '/', label: tr('Oggi'), icon: CalendarCheck2 },
    { to: '/clienti', label: tr('Clienti'), icon: Users },
    { to: '/pratiche', label: tr('Pratiche'), icon: ClipboardList },
    { to: '/provvigioni', label: tr('Provvigioni'), icon: Euro },
    { to: '/offerte', label: tr('Offerte e moduli'), icon: BookOpen },
    { to: '/strumenti', label: tr('Strumenti'), icon: Wrench },
    { to: '/impostazioni', label: tr('Impostazioni'), icon: Settings }
  ];

  return (
    <PortalProvider>
      <div className="min-h-screen flex bg-slate-50">
        {navOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
        <aside className={`fixed inset-y-0 left-0 z-40 w-56 bg-slate-900 text-slate-100 flex flex-col transition-transform md:sticky md:top-0 md:h-screen md:shrink-0 md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 rounded-lg bg-sky-700 shrink-0"><Zap className="w-5 h-5 text-amber-300" /></div>
              <div className="min-w-0">
                <div className="font-extrabold text-sm tracking-tight leading-tight truncate">{org.orgName}</div>
                {org.orgSubtitle && <div className="text-xs text-slate-400 mt-0.5 truncate">{org.orgSubtitle}</div>}
              </div>
            </div>
            <button onClick={() => setNavOpen(false)} className="md:hidden text-slate-400" aria-label={tr('Chiudi menu')}><X className="w-5 h-5" /></button>
          </div>

          <nav className="flex-1 p-3 space-y-1" aria-label={tr('Menu principale')}>
            {links.map((l) => {
              const Icon = l.icon;
              return (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.to === '/'}
                  onClick={(e) => { setNavOpen(false); guardLink(e, l.to); }}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-bold transition ${isActive ? 'bg-sky-800 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{l.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-800 text-xs space-y-2">
            <div className="px-2">
              <div className="font-bold text-white truncate">{user.fullName}</div>
              <div className="text-xs text-slate-400">{user.roleName || ROLE_LABEL[user.role]}</div>
            </div>
            <LanguageSelect onPick={saveLanguage} className="px-2 text-slate-300" />
            <button onClick={logout} className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer">
              <LogOut className="w-3.5 h-3.5" /> {tr('Esci')}
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <TopBar onMenu={() => setNavOpen(true)} />

          <main className="flex-1 p-4 md:p-6 max-w-[1440px] w-full mx-auto">
            <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/" element={<TodayPage />} />
              <Route path="/clienti" element={<ClientsPage />} />
              <Route path="/clienti/nuovo-da-documento" element={<NewClientFromDocPage />} />
              <Route path="/clienti/:id/:tab?" element={<ClientDetailPage />} />

              <Route
                path="/pratiche/*"
                element={
                  <TabHub
                    base="/pratiche"
                    title={tr('Pratiche')}
                    subtitle={tr('Stato aggiornato dal portale e scadenzario delle forniture')}
                    tabs={[
                      { path: 'portale', label: tr('Stato sul portale'), element: <PortalContractsPage /> },
                      { path: 'scadenze', label: tr('Scadenzario e contratti'), element: <ContractsPage /> },
                      { path: 'riepilogo', label: tr('Riepilogo'), element: <DashboardPage /> }
                    ]}
                  />
                }
              />
              <Route path="/provvigioni" element={<CommissionsPage />} />
              <Route
                path="/offerte/*"
                element={
                  <TabHub
                    base="/offerte"
                    title={tr('Offerte e moduli')}
                    subtitle={tr('CTE e modulistica dei mandanti, PDA precompilate e regole anti-KO')}
                    tabs={[
                      { path: 'modulistica', label: tr('CTE e modulistica'), element: <ModulisticaPage /> },
                      { path: 'pda', label: tr('PDA mandanti'), element: <PdaPage /> },
                      { path: 'modulo', label: tr('Scheda raccolta dati'), element: <PdfUniversalPage /> },
                      { path: 'regole', label: tr('Regole mandanti'), element: <SuppliersRulesPage /> }
                    ]}
                  />
                }
              />
              <Route
                path="/strumenti/*"
                element={<StrumentiHub />}
              />
              <Route
                path="/impostazioni/*"
                element={
                  <TabHub
                    base="/impostazioni"
                    title={tr('Impostazioni')}
                    tabs={[
                      { path: 'mandati', label: tr('Mandati e agenzie'), element: <MandatesPage /> },
                      { path: 'portale', label: tr('Portale agenzia'), element: <PortalSettingsPage /> },
                      {
                        path: 'account',
                        label: tr('Il mio account'),
                        element: (
                          <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-md space-y-3">
                            <div className="text-xs text-slate-600">{tr('Utente:')} <strong className="font-mono">{user.username}</strong> · {user.roleName || ROLE_LABEL[user.role]}</div>
                            <ChangePasswordForm />
                          </div>
                        )
                      },
                      { path: 'utenti', label: tr('Utenti'), element: <UsersAdminPage />, hidden: !can(user, 'users.manage') },
                      { path: 'organizzazione', label: tr('Organizzazione e portali'), element: <OrgSettingsPage />, hidden: !can(user, 'settings.manage') },
                      { path: 'copie', label: tr('Copie di sicurezza'), element: <BackupSettingsPage />, hidden: !can(user, 'backup.manage') },
                      { path: 'registro', label: tr('Registro attività'), element: <AuditLogPage />, hidden: !can(user, 'audit.view') }
                    ]}
                  />
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </ErrorBoundary>
          </main>
        </div>
      </div>
    </PortalProvider>
  );
}

/** Barra in alto: menu su telefono e portale. Senza portale, su schermi larghi sarebbe vuota e non compare. */
function TopBar({ onMenu }: { onMenu: () => void }) {
  const { primary } = usePortal();
  return (
    <header className={`bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 ${primary ? '' : 'md:hidden'}`}>
      <button onClick={onMenu} className="md:hidden p-1.5 rounded border border-slate-300" aria-label={tr('Apri menu')}><Menu className="w-5 h-5" /></button>
      <div className="flex-1" />
      <PortalSyncButton />
    </header>
  );
}

/**
 * Router "data" (createBrowserRouter) al posto di BrowserRouter (20/12/2026, 5O.2): serve a useBlocker, che chiede
 * conferma anche col tasto Indietro del browser quando ci sono modifiche non salvate. Le pagine restano definite
 * con <Routes> dentro Shell: qui c'è un'unica rotta che le contiene tutte.
 */
const router = createBrowserRouter([{ path: '*', element: <Root /> }]);

export function App() {
  return <RouterProvider router={router} />;
}

function Root() {
  return (
      <AuthProvider>
        <PreferencesProvider>
          <ConfirmProvider>
            <ToastProvider>
              <UnsavedChangesProvider>
                <ErrorBoundary>
                  <Shell />
                </ErrorBoundary>
              </UnsavedChangesProvider>
            </ToastProvider>
          </ConfirmProvider>
        </PreferencesProvider>
      </AuthProvider>
  );
}

/**
 * Strumenti: esportazioni, import da Excel/CSV e aggiornamento stati da un export del portale.
 * Fase 33: tolte le pagine per sistemare i dati importati (doppioni, dati letti dalle bollette), servite una tantum.
 */
function StrumentiHub() {
  return (
    <TabHub
      base="/strumenti"
      title={tr('Strumenti')}
      tabs={[{ path: 'import-export', label: tr('Import / Export'), element: <ImportExportPage /> }]}
    />
  );
}