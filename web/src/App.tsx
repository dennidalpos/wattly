import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, can } from './api/client';
import { createBrowserRouter, RouterProvider, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BookOpen, CalendarCheck2, ChevronDown, Euro, Handshake, LogOut, Menu, Search, Settings, Users, Wrench, X, ClipboardList } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PortalProvider, usePortal } from './context/PortalContext';
import { PreferencesProvider, saveLanguage, usePreferencesReady, usePreferencesSynced } from './context/PreferencesContext';
import { clearLook, useApplyUiPrefs, useClosedMenus, useUiPrefs, WIDTH_CLASS } from './lib/ui-prefs';
import { OrgLogo } from './components/OrgLogo';
import { LoginPage } from './pages/LoginPage';
import { TodayPage } from './pages/TodayPage';
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('./pages/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const ExpiriesPage = lazy(() => import('./pages/ExpiriesPage').then((m) => ({ default: m.ExpiriesPage })));
const CommissionAmountsPage = lazy(() => import('./pages/commissions/CommissionAmountsPage').then((m) => ({ default: m.CommissionAmountsPage })));
const PortalPlansPage = lazy(() => import('./pages/commissions/PortalPlansPage').then((m) => ({ default: m.PortalPlansPage })));
const MandatePlansPage = lazy(() => import('./pages/commissions/MandatePlansPage').then((m) => ({ default: m.MandatePlansPage })));
const FeasibilityPage = lazy(() => import('./pages/FeasibilityPage').then((m) => ({ default: m.FeasibilityPage })));
const PdfTemplatesPage = lazy(() => import('./pages/PdfTemplatesPage').then((m) => ({ default: m.PdfTemplatesPage })));
const TableImportPanel = lazy(() => import('./components/TableImportPanel').then((m) => ({ default: m.TableImportPanel })));
const ImportStatusPage = lazy(() => import('./pages/tools/ImportStatusPage').then((m) => ({ default: m.ImportStatusPage })));
const ExportPage = lazy(() => import('./pages/tools/ExportPage').then((m) => ({ default: m.ExportPage })));
const RolesPage = lazy(() => import('./pages/UsersAdminPage').then((m) => ({ default: m.RolesPage })));
const TransfersPage = lazy(() => import('./pages/settings/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const MandatesHub = lazy(() => import('./pages/mandates/MandatesHub').then((m) => ({ default: m.MandatesHub })));
const AgenciesPage = lazy(() => import('./pages/mandates/AgenciesPage').then((m) => ({ default: m.AgenciesPage })));
const PortalsPage = lazy(() => import('./pages/mandates/PortalsPage').then((m) => ({ default: m.PortalsPage })));
const MandatesPage = lazy(() => import('./pages/mandates/MandatesPage').then((m) => ({ default: m.MandatesPage })));
const AccessPage = lazy(() => import('./pages/mandates/AccessPage').then((m) => ({ default: m.AccessPage })));
const PortalContractsPage = lazy(() => import('./pages/PortalContractsPage').then((m) => ({ default: m.PortalContractsPage })));
const SuppliersRulesPage = lazy(() => import('./pages/SuppliersRulesPage').then((m) => ({ default: m.SuppliersRulesPage })));
const PdfUniversalPage = lazy(() => import('./pages/PdfUniversalPage').then((m) => ({ default: m.PdfUniversalPage })));
const PdaPage = lazy(() => import('./pages/PdaPage').then((m) => ({ default: m.PdaPage })));
const ModulisticaPage = lazy(() => import('./pages/ModulisticaPage').then((m) => ({ default: m.ModulisticaPage })));
const UsersAdminPage = lazy(() => import('./pages/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage })));
const NewClientFromDocPage = lazy(() => import('./pages/NewClientFromDocPage').then((m) => ({ default: m.NewClientFromDocPage })));
const OrgSettingsPage = lazy(() => import('./pages/settings/OrgSettingsPage').then((m) => ({ default: m.OrgSettingsPage })));
const RemindersPage = lazy(() => import('./pages/settings/RemindersPage').then((m) => ({ default: m.RemindersPage })));
const BackupSettingsPage = lazy(() => import('./pages/settings/BackupSettingsPage').then((m) => ({ default: m.BackupSettingsPage })));
const AuditLogPage = lazy(() => import('./pages/settings/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
const PreferencesPage = lazy(() => import('./pages/settings/PreferencesPage').then((m) => ({ default: m.PreferencesPage })));
const CreditsPage = lazy(() => import('./pages/settings/CreditsPage').then((m) => ({ default: m.CreditsPage })));
import { TabHub, type HubTab } from './components/TabHub';
import { ChangePasswordForm, ForcedPasswordChange } from './components/ChangePasswordForm';
import { PortalSyncButton } from './components/PortalSyncButton';
import { ConfirmProvider } from './components/ConfirmDialog';
import { LanguageSelect } from './components/LanguageSelect';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearch, useSearchShortcut, type PageLink } from './components/GlobalSearch';
import { MenuCount, MenuCountsProvider } from './context/MenuCounts';
import { Button, PageSkeleton, ToastProvider, UnsavedChangesProvider, useGuardedLink, cardClass } from './components/ui';
import { tr } from './i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };

/** Pagina iniziale scelta in Preferenze: si apre una volta per sessione del browser, entrando da "/". */
const START_DONE_KEY = 'wattly.startPageDone';

function Shell() {
  const { user, org, loading, logout, refresh } = useAuth();
  const location = useLocation();
  // Menu più alto dello schermo: la voce aperta resta in vista
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = menuRef.current?.querySelectorAll('[aria-current="page"]');
    active?.[active.length - 1]?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname, user?.id]);
  const [navOpen, setNavOpen] = useState(false);
  const guardLink = useGuardedLink();
  const menus = useClosedMenus();
  const [searchOpen, setSearchOpen] = useState(false);

  // Pagina di accesso (scura) e cambio password obbligatorio: aspetto di base, messo prima di disegnare la pagina
  const inside = Boolean(user && !user.mustChangePassword);
  const login = !loading && !user;
  useLayoutEffect(() => {
    if (loading || inside) return;
    clearLook(login);
    // Entrando il tema scuro si toglie: poi arriva quello scelto dall'utente
    return () => { if (login) document.documentElement.removeAttribute('data-theme'); };
  }, [loading, inside, login]);
  useSearchShortcut(() => { if (inside) { setNavOpen(false); setSearchOpen(true); } });
  useEffect(() => { if (!inside) setSearchOpen(false); }, [inside]);

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm">{tr('Avvio…')}</div>;
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <ForcedPasswordChange name={user.fullName} onDone={refresh} onLogout={logout} />;

  // Linguette delle sezioni: le stesse servono alle pagine e ai sottomenu della barra laterale
  const praticheTabs: HubTab[] = [
    { path: 'scadenze', label: tr('Scadenzario'), element: <ExpiriesPage /> },
    { path: 'contratti', label: tr('Contratti'), element: <ContractsPage /> },
    { path: 'portale', label: tr('Stato sul portale'), element: <PortalContractsPage /> },
    { path: 'riepilogo', label: tr('Riepilogo'), element: <DashboardPage /> }
  ];
  const provvigioniTabs: HubTab[] = [
    { path: 'importi', label: tr('Importi'), element: <CommissionAmountsPage /> },
    { path: 'portale', label: tr('Piani dal portale'), element: <PortalPlansPage /> },
    { path: 'mandati', label: tr('Piani dei mandati'), element: <MandatePlansPage /> }
  ];
  const offerteTabs: HubTab[] = [
    { path: 'modulistica', label: tr('CTE e modulistica'), element: <ModulisticaPage /> },
    { path: 'pda', label: tr('PDA mandanti'), element: <PdaPage /> },
    { path: 'modulo', label: tr('Scheda raccolta dati'), element: <PdfUniversalPage /> },
    { path: 'modelli', label: tr('Modelli PDF'), element: <PdfTemplatesPage />, hidden: !can(user, 'settings.manage') },
    { path: 'regole', label: tr('Regole mandanti'), element: <SuppliersRulesPage /> },
    { path: 'verifica', label: tr('Verifica fattibilità'), element: <FeasibilityPage /> }
  ];
  const mandatiTabs: HubTab[] = [
    { path: 'agenzie', label: tr('Agenzie'), element: <AgenciesPage /> },
    { path: 'portali', label: tr('Portali'), element: <PortalsPage />, hidden: !can(user, 'settings.manage') },
    { path: 'mandati', label: tr('Mandati'), element: <MandatesPage /> },
    { path: 'accessi', label: tr('I miei accessi'), element: <AccessPage /> }
  ];
  const strumentiTabs: HubTab[] = [
    { path: 'importa', label: tr('Importa clienti'), element: <TableImportPanel /> },
    { path: 'stati', label: tr('Stati da file'), element: <ImportStatusPage /> },
    { path: 'esporta', label: tr('Esporta'), element: <ExportPage /> }
  ];
  const impostazioniTabs: HubTab[] = [
    {
      path: 'account',
      label: tr('Il mio account'),
      element: (
        <div className={`${cardClass} p-5 max-w-md space-y-3`}>
          <div className="text-xs text-slate-600">{tr('Utente:')} <strong className="font-mono">{user.username}</strong> · {user.roleName || ROLE_LABEL[user.role]}</div>
          <ChangePasswordForm />
        </div>
      )
    },
    { path: 'preferenze', label: tr('Preferenze'), element: <PreferencesPage /> },
    { path: 'organizzazione', label: tr('Organizzazione'), element: <OrgSettingsPage />, hidden: !can(user, 'settings.manage') },
    { path: 'avvisi', label: tr('Avvisi email'), element: <RemindersPage />, hidden: !can(user, 'settings.manage') },
    { path: 'utenti', label: tr('Utenti'), element: <UsersAdminPage />, hidden: !can(user, 'users.manage') },
    { path: 'ruoli', label: tr('Ruoli e permessi'), element: <RolesPage />, hidden: !can(user, 'users.manage') },
    { path: 'trasferimenti', label: tr('Trasferimenti'), element: <TransfersPage />, hidden: !can(user, 'users.manage') },
    { path: 'copie', label: tr('Copie di sicurezza'), element: <BackupSettingsPage />, hidden: !can(user, 'backup.manage') },
    { path: 'registro', label: tr('Registro attività'), element: <AuditLogPage />, hidden: !can(user, 'audit.view') },
    { path: 'crediti', label: tr('Informazioni e crediti'), element: <CreditsPage /> }
  ];

  const roleName = user.roleName || ROLE_LABEL[user.role];
  const links: Array<{ to: string; label: string; icon: typeof Users; tabs?: HubTab[] }> = [
    { to: '/', label: tr('Oggi'), icon: CalendarCheck2 },
    { to: '/clienti', label: tr('Clienti'), icon: Users },
    { to: '/pratiche', label: tr('Pratiche'), icon: ClipboardList, tabs: praticheTabs },
    { to: '/provvigioni', label: tr('Provvigioni'), icon: Euro, tabs: provvigioniTabs },
    { to: '/offerte', label: tr('Offerte e moduli'), icon: BookOpen, tabs: offerteTabs },
    { to: '/mandati', label: tr('Mandati e portali'), icon: Handshake, tabs: mandatiTabs },
    { to: '/strumenti', label: tr('Strumenti'), icon: Wrench, tabs: strumentiTabs },
    { to: '/impostazioni', label: tr('Impostazioni'), icon: Settings, tabs: impostazioniTabs }
  ];

  const pages: PageLink[] = links.flatMap((l) => [
    { to: l.to, label: l.label },
    ...(l.tabs ?? []).filter((t) => !t.hidden && !t.offBar).map((t) => ({ to: `${l.to}/${t.path}`, label: t.label, section: l.label }))
  ]);

  return (
    <PortalProvider>
    <MenuCountsProvider>
      <UiPrefsEffects />
      {searchOpen && <GlobalSearch pages={pages} onClose={() => setSearchOpen(false)} />}
      <div className="min-h-screen flex bg-page">
        {navOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
        <aside className={`app-sidebar fixed inset-y-0 left-0 z-40 w-60 bg-white border-r border-line text-slate-700 flex flex-col transition-transform md:sticky md:top-0 md:h-screen md:shrink-0 md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="px-4 pt-4 pb-1 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <OrgLogo />
              <div className="min-w-0">
                <div className="font-semibold text-sm leading-tight text-slate-900 truncate">{org.orgName}</div>
                {org.orgSubtitle && <div className="text-xs text-muted mt-0.5 truncate">{org.orgSubtitle}</div>}
              </div>
            </div>
            <button onClick={() => setNavOpen(false)} className="md:hidden p-1 text-muted" aria-label={tr('Chiudi menu')}><X className="w-5 h-5" /></button>
          </div>

          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={() => { setNavOpen(false); setSearchOpen(true); }}
              aria-haspopup="dialog"
              aria-keyshortcuts="Control+K"
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-md border border-line bg-page text-xs text-muted hover:text-slate-900 hover:border-field transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="flex-1 text-left">{tr('Cerca')}</span>
              <kbd className="font-sans text-xs text-muted max-md:hidden" aria-hidden="true">Ctrl K</kbd>
            </button>
          </div>

          <nav ref={menuRef} className="flex-1 overflow-y-auto scroll-box p-3 space-y-0.5" aria-label={tr('Menu principale')}>
            {links.map((l) => {
              const Icon = l.icon;
              // Sottomenu: le linguette della sezione, una per riga (solo se sono più di una); ogni utente può chiuderli
              const subs = (l.tabs ?? []).filter((t) => !t.hidden && !t.offBar);
              const hasSubs = subs.length > 1;
              const open = hasSubs && !menus.isClosed(l.to);
              const subsId = `menu${l.to.replace('/', '-')}`;
              return (
                <div key={l.to}>
                  <div className="relative">
                    <NavLink
                      to={l.to}
                      end={l.to === '/'}
                      onClick={(e) => { setNavOpen(false); guardLink(e, l.to); }}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 pl-3 py-2 rounded-md text-sm transition-colors ${hasSubs ? 'pr-7' : 'pr-3'} ${isActive ? (open ? 'font-semibold text-slate-900' : 'bg-sky-100 font-semibold text-brand-strong') : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{l.label}</span>
                    </NavLink>
                    {hasSubs && (
                      <button
                        type="button"
                        onClick={() => menus.toggle(l.to)}
                        aria-expanded={open}
                        aria-controls={open ? subsId : undefined}
                        aria-label={tr('Sottovoci di {{v}}', { v: l.label })}
                        title={open ? tr('Chiudi le sottovoci') : tr('Mostra le sottovoci')}
                        className="absolute right-0 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-muted hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                      >
                        <ChevronDown className={`w-4 h-4 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {open && (
                    <ul id={subsId} className="mb-2 ml-5 pl-2 border-l border-line">
                      {subs.map((t) => {
                        const to = `${l.to}/${t.path}`;
                        return (
                          <li key={t.path}>
                            <NavLink
                              to={to}
                              onClick={(e) => { setNavOpen(false); guardLink(e, to); }}
                              className={({ isActive }) =>
                                `flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors ${isActive ? 'bg-sky-100 font-medium text-brand-strong' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`
                              }
                            >
                              <span>{t.label}</span>
                              <MenuCount to={to} />
                            </NavLink>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
          <div className="px-4 py-3 border-t border-line text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium text-slate-900 truncate">{user.fullName}</div>
                {roleName !== user.fullName && <div className="text-muted truncate">{roleName}</div>}
              </div>
              <Button variant="ghost" size="sm" onClick={logout} icon={<LogOut className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Esci')}</Button>
            </div>
            <LanguageSelect onPick={saveLanguage} className="text-muted" />
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <TopBar onMenu={() => setNavOpen(true)} onSearch={() => setSearchOpen(true)} />

          <MainArea>
            <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/" element={<TodayPage />} />
              <Route path="/clienti" element={<ClientsPage />} />
              <Route path="/clienti/nuovo-da-documento" element={<NewClientFromDocPage />} />
              <Route path="/clienti/:id/:tab?" element={<ClientRoute />} />

              {/* Indirizzi di prima della divisione delle pagine: segnalibri e link salvati continuano a funzionare */}
              <Route path="/impostazioni/mandati" element={<Navigate to="/mandati/mandati" replace />} />
              <Route path="/impostazioni/portale" element={<Navigate to="/mandati/accessi" replace />} />
              <Route path="/strumenti/import-export" element={<Navigate to="/strumenti/importa" replace />} />

              <Route path="/pratiche/*" element={<TabHub base="/pratiche" title={tr('Pratiche')} tabs={praticheTabs} />} />
              <Route path="/provvigioni/*" element={<TabHub base="/provvigioni" title={tr('Provvigioni')} tabs={provvigioniTabs} />} />
              <Route path="/offerte/*" element={<TabHub base="/offerte" title={tr('Offerte e moduli')} tabs={offerteTabs} />} />
              <Route path="/mandati/*" element={<MandatesHub title={tr('Mandati e portali')} tabs={mandatiTabs} />} />
              <Route path="/strumenti/*" element={<TabHub base="/strumenti" title={tr('Strumenti')} tabs={strumentiTabs} />} />
              <Route path="/impostazioni/*" element={<TabHub base="/impostazioni" title={tr('Impostazioni')} tabs={impostazioniTabs} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </ErrorBoundary>
          </MainArea>
        </div>
      </div>
    </MenuCountsProvider>
    </PortalProvider>
  );
}

/** Una scheda nuova per ogni cliente: passando dall'uno all'altro (ricerca) moduli e dati del primo non restano aperti. */
function ClientRoute() {
  const { id } = useParams();
  return <ClientDetailPage key={id} />;
}

/** Area del contenuto, larga quanto scelto in Preferenze. */
function MainArea({ children }: { children: React.ReactNode }) {
  const { width } = useUiPrefs();
  return <main className={`flex-1 p-4 md:p-6 w-full mx-auto ${WIDTH_CLASS[width]}`}>{children}</main>;
}

/** Applica tema e aspetto scelti in Preferenze e apre la pagina iniziale scelta, una volta per sessione. */
function UiPrefsEffects() {
  useApplyUiPrefs();
  const ready = usePreferencesReady();
  const synced = usePreferencesSynced();
  const { startPage } = useUiPrefs();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!ready || sessionStorage.getItem(START_DONE_KEY)) return;
    // Su un PC nuovo la scelta arriva dal server: "Oggi" non è ancora la risposta
    if (startPage === '/' && !synced) return;
    sessionStorage.setItem(START_DONE_KEY, '1');
    if (location.pathname === '/' && startPage !== '/') navigate(startPage, { replace: true });
  }, [ready, synced, startPage, location.pathname, navigate]);
  return null;
}

/** Barra in alto: menu e ricerca su telefono, portale. Senza portale, su schermi larghi sarebbe vuota e non compare. */
function TopBar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { primary } = usePortal();
  return (
    <header className={`bg-white border-b border-line px-4 py-2 flex items-center justify-between gap-3 ${primary ? '' : 'md:hidden'}`}>
      <button onClick={onMenu} className="md:hidden p-1.5 rounded border border-field" aria-label={tr('Apri menu')}><Menu className="w-5 h-5" /></button>
      <button onClick={onSearch} className="md:hidden p-1.5 rounded border border-field" aria-label={tr('Cerca')} aria-haspopup="dialog"><Search className="w-5 h-5" /></button>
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
