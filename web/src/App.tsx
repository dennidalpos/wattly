import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { can } from './api/client';
import { createBrowserRouter, RouterProvider, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BookOpen, CalendarCheck2, ChevronDown, Euro, Handshake, PanelLeftClose, ListChecks, MapPinned, PanelLeftOpen, Settings, Users, Wrench, X, ClipboardList } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PortalProvider } from './context/PortalContext';
import { PreferencesProvider, usePreferencesReady, usePreferencesSynced } from './context/PreferencesContext';
import { clearLook, useApplyUiPrefs, useOpenMenus, useUiPrefs, WIDTH_CLASS } from './lib/ui-prefs';
import { OrgLogo } from './components/OrgLogo';
import { LoginPage } from './pages/LoginPage';
import { TodayPage } from './pages/TodayPage';
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('./pages/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const IssuesPage = lazy(() => import('./pages/IssuesPage').then((m) => ({ default: m.IssuesPage })));
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));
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
const AccountPage = lazy(() => import('./pages/settings/AccountPage').then((m) => ({ default: m.AccountPage })));
const FirstStepsPage = lazy(() => import('./pages/FirstStepsPage').then((m) => ({ default: m.FirstStepsPage })));
const PreferencesPage = lazy(() => import('./pages/settings/PreferencesPage').then((m) => ({ default: m.PreferencesPage })));
const CreditsPage = lazy(() => import('./pages/settings/CreditsPage').then((m) => ({ default: m.CreditsPage })));
import { TabHub, type HubTab } from './components/TabHub';
import { ForcedPasswordChange } from './components/ChangePasswordForm';
import { TopBar } from './components/TopBar';
import { ContactDialogProvider } from './components/ContactDialog';
import { AddressMapProvider } from './components/AddressMap';
import { ConfirmProvider } from './components/ConfirmDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearch, useSearchShortcut, type PageLink } from './components/GlobalSearch';
import { ScopeNotice, ScopeProvider, useScope } from './context/ScopeContext';
import { MenuCount, MenuCountsProvider } from './context/MenuCounts';
import { Menu, menuItemClass, PageSkeleton, ToastProvider, UnsavedChangesProvider, useGuardedLink } from './components/ui';
import { useIsNarrow } from './components/ui/DataTable';
import { tr } from './i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };

/** Pagina iniziale scelta in Preferenze: si apre una volta per sessione del browser, entrando da "/". */
const START_DONE_KEY = 'wattly.startPageDone';

/** Riga di primo livello del menu laterale; con le sottovoci aperte il fondo colorato va alla sottovoce. */
const rowClass = (active: boolean, open: boolean) =>
  `flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${active ? (open ? 'font-semibold text-slate-900 hover:bg-slate-100' : 'bg-sky-100 font-semibold text-brand-strong') : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`;

function Shell() {
  const { user, org, loading, logout, refresh } = useAuth();
  const location = useLocation();
  // Menu più alto dello schermo: la voce aperta resta in vista
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = menuRef.current?.querySelectorAll('[aria-current]');
    active?.[active.length - 1]?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname, user?.id]);
  const [navOpen, setNavOpen] = useState(false);
  const guardLink = useGuardedLink();
  const menus = useOpenMenus();
  const { navMini, setNavMini } = useUiPrefs();
  // Solo icone: su telefono il menu si apre sopra la pagina e resta intero
  const mini = !useIsNarrow() && navMini;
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
      element: <AccountPage role={user.roleName || ROLE_LABEL[user.role]} />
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
    { to: '/da-sanare', label: tr('Da sanare'), icon: ListChecks },
    ...(org.mapsEnabled ? [{ to: '/mappa', label: tr('Mappa'), icon: MapPinned }] : []),
    { to: '/pratiche', label: tr('Pratiche'), icon: ClipboardList, tabs: praticheTabs },
    { to: '/provvigioni', label: tr('Provvigioni'), icon: Euro, tabs: provvigioniTabs },
    { to: '/offerte', label: tr('Offerte e moduli'), icon: BookOpen, tabs: offerteTabs },
    { to: '/mandati', label: tr('Mandati e portali'), icon: Handshake, tabs: mandatiTabs },
    { to: '/strumenti', label: tr('Strumenti'), icon: Wrench, tabs: strumentiTabs },
    { to: '/impostazioni', label: tr('Impostazioni'), icon: Settings, tabs: impostazioniTabs }
  ];

  const pages: PageLink[] = [{ to: '/primi-passi', label: tr('Primi passi') }, ...links.flatMap((l) => [
    { to: l.to, label: l.label },
    ...(l.tabs ?? []).filter((t) => !t.hidden && !t.offBar).map((t) => ({ to: `${l.to}/${t.path}`, label: t.label, section: l.label }))
  ])];

  return (
    <PortalProvider>
    <ScopeProvider>
    <MenuCountsProvider>
      <UiPrefsEffects />
      {searchOpen && <GlobalSearch pages={pages} onClose={() => setSearchOpen(false)} />}
      <div className="min-h-screen flex bg-page">
        {navOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
        <aside className={`app-sidebar fixed inset-y-0 left-0 z-40 ${mini ? 'w-16' : 'w-60'} bg-white border-r border-line text-slate-700 flex flex-col transition-transform md:sticky md:top-0 md:h-screen md:shrink-0 md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="px-4 pt-4 pb-1 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <OrgLogo />
              <div className={mini ? 'sr-only' : 'min-w-0'}>
                <div className="font-semibold text-sm leading-tight text-slate-900 truncate">{org.orgName}</div>
                {org.orgSubtitle && <div className="text-xs text-muted mt-0.5 truncate">{org.orgSubtitle}</div>}
              </div>
            </div>
            <button onClick={() => setNavOpen(false)} className="md:hidden p-1 text-muted" aria-label={tr('Chiudi menu')}><X className="w-5 h-5" /></button>
          </div>

          <nav ref={menuRef} className="flex-1 overflow-y-auto scroll-box p-3 space-y-0.5" aria-label={tr('Menu principale')}>
            {links.map((l) => {
              const Icon = l.icon;
              // Sottomenu: le linguette della sezione, una per riga (solo se sono più di una). Il nome della sezione le apre e le chiude
              const subs = (l.tabs ?? []).filter((t) => !t.hidden && !t.offBar);
              const hasSubs = subs.length > 1;
              const open = hasSubs && menus.isOpen(l.to);
              const here = location.pathname === l.to || location.pathname.startsWith(`${l.to}/`);
              const subsId = `menu${l.to.replace('/', '-')}`;
              if (mini && hasSubs) return (
                <Menu key={l.to} label={l.label} side="right" current={here} className={`${rowClass(here, false)} w-full cursor-pointer`} trigger={<Icon className="w-4 h-4 shrink-0" aria-hidden="true" />}>
                  <div className="px-3 py-1.5 text-xs font-semibold text-slate-900">{l.label}</div>
                  {subs.map((t) => {
                    const to = `${l.to}/${t.path}`;
                    return (
                      <NavLink key={t.path} to={to} onClick={(e) => guardLink(e, to)} className={({ isActive }) => `${menuItemClass} justify-between ${isActive ? 'bg-sky-100 font-medium text-brand-strong' : ''}`}>
                        <span>{t.label}</span>
                        <MenuCount to={to} />
                      </NavLink>
                    );
                  })}
                </Menu>
              );
              return (
                <div key={l.to}>
                  {hasSubs ? (
                    <button
                      type="button"
                      onClick={() => menus.toggle(l.to)}
                      aria-expanded={open}
                      aria-controls={open ? subsId : undefined}
                      aria-current={here && !open ? 'true' : undefined}
                      className={`${rowClass(here, open)} w-full text-left cursor-pointer`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="flex-1">{l.label}</span>
                      <ChevronDown className={`w-4 h-4 shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
                    </button>
                  ) : (
                    <NavLink
                      to={l.to}
                      end={l.to === '/'}
                      title={mini ? l.label : undefined}
                      onClick={(e) => { setNavOpen(false); guardLink(e, l.to); }}
                      className={({ isActive }) => rowClass(isActive, false)}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className={mini ? 'sr-only' : 'flex-1'}>{l.label}</span>
                      {!mini && <MenuCount to={l.to} />}
                    </NavLink>
                  )}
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
          <div className="max-md:hidden border-t border-line p-3">
            <button type="button" onClick={() => setNavMini(!mini)} aria-label={mini ? tr('Allarga il menu') : tr('Riduci il menu a icone')} title={mini ? tr('Allarga il menu') : undefined} className={`${rowClass(false, false)} w-full cursor-pointer`}>
              {mini ? <PanelLeftOpen className="w-4 h-4 shrink-0" aria-hidden="true" /> : <><PanelLeftClose className="w-4 h-4 shrink-0" aria-hidden="true" /> {tr('Riduci il menu')}</>}
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <TopBar user={{ name: user.fullName, role: roleName }} onMenu={() => setNavOpen(true)} onSearch={() => setSearchOpen(true)} onLogout={logout} />

          <MainArea>
            <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
            <ScopedPages>
            <Routes>
              <Route path="/" element={<TodayPage />} />
              <Route path="/clienti" element={<ClientsPage />} />
              <Route path="/da-sanare" element={<IssuesPage />} />
              <Route path="/primi-passi" element={<FirstStepsPage />} />
              <Route path="/mappa" element={<MapPage />} />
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
            </ScopedPages>
            </Suspense>
            </ErrorBoundary>
          </MainArea>
        </div>
      </div>
    </MenuCountsProvider>
    </ScopeProvider>
    </PortalProvider>
  );
}

/** Cambiando portale o mandato la pagina riparte, così tutti i suoi dati seguono la scelta. */
function ScopedPages({ children }: { children: React.ReactNode }) {
  const { scope } = useScope();
  const { pathname } = useLocation();
  return <><ScopeNotice pathname={pathname} /><React.Fragment key={scope}>{children}</React.Fragment></>;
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
    if (location.pathname === '/' && startPage !== '/') void navigate(startPage, { replace: true });
  }, [ready, synced, startPage, location.pathname, navigate]);
  return null;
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
                  <ContactDialogProvider>
                    <AddressMapProvider>
                      <Shell />
                    </AddressMapProvider>
                  </ContactDialogProvider>
                </ErrorBoundary>
              </UnsavedChangesProvider>
            </ToastProvider>
          </ConfirmProvider>
        </PreferencesProvider>
      </AuthProvider>
  );
}
