import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { can, type UserInfo } from './api/client';
import { createBrowserRouter, Link, RouterProvider, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BookOpen, CalendarCheck2, ChevronDown, Euro, Handshake, PanelLeftClose, ListChecks, MapPinned, PanelLeftOpen, Settings, Users, X, ClipboardList } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PortalProvider, usePortal } from './context/PortalContext';
import { PreferencesProvider, usePreferencesReady, usePreferencesSynced } from './context/PreferencesContext';
import { clearLook, useApplyUiPrefs, useOpenMenus, useUiPrefs, WIDTH_CLASS } from './lib/ui-prefs';
import { OrgLogo } from './components/layout/OrgLogo';
import { FirstSetupPage } from './pages/FirstSetupPage';
import { LoginPage } from './pages/LoginPage';
import { TodayPage } from './pages/TodayPage';
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('./pages/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const AffiliationsPage = lazy(() => import('./pages/affiliations/AffiliationsPage').then((m) => ({ default: m.AffiliationsPage })));
const AffiliationPage = lazy(() => import('./pages/affiliations/AffiliationPage').then((m) => ({ default: m.AffiliationPage })));
const IssuesPage = lazy(() => import('./pages/IssuesPage').then((m) => ({ default: m.IssuesPage })));
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));
const ExpiriesPage = lazy(() => import('./pages/ExpiriesPage').then((m) => ({ default: m.ExpiriesPage })));
const CommissionAmountsPage = lazy(() => import('./pages/commissions/CommissionAmountsPage').then((m) => ({ default: m.CommissionAmountsPage })));
const PortalPlansPage = lazy(() => import('./pages/commissions/PortalPlansPage').then((m) => ({ default: m.PortalPlansPage })));
const MandatePlansPage = lazy(() => import('./pages/commissions/MandatePlansPage').then((m) => ({ default: m.MandatePlansPage })));
const FeasibilityPage = lazy(() => import('./pages/FeasibilityPage').then((m) => ({ default: m.FeasibilityPage })));
const PdfTemplatesPage = lazy(() => import('./pages/PdfTemplatesPage').then((m) => ({ default: m.PdfTemplatesPage })));
const TableImportPanel = lazy(() => import('./components/records/TableImportPanel').then((m) => ({ default: m.TableImportPanel })));
const ImportStatusPage = lazy(() => import('./pages/tools/ImportStatusPage').then((m) => ({ default: m.ImportStatusPage })));
const ExportPage = lazy(() => import('./pages/tools/ExportPage').then((m) => ({ default: m.ExportPage })));
const RolesPage = lazy(() => import('./pages/UsersAdminPage').then((m) => ({ default: m.RolesPage })));
const TransfersPage = lazy(() => import('./pages/settings/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const MandatesHub = lazy(() => import('./pages/mandates/MandatesHub').then((m) => ({ default: m.MandatesHub })));
const SuppliersPage = lazy(() => import('./pages/mandates/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const AgenciesPage = lazy(() => import('./pages/mandates/AgenciesPage').then((m) => ({ default: m.AgenciesPage })));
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
const ModulesPage = lazy(() => import('./pages/settings/ModulesPage').then((m) => ({ default: m.ModulesPage })));
const BackupSettingsPage = lazy(() => import('./pages/settings/BackupSettingsPage').then((m) => ({ default: m.BackupSettingsPage })));
const AuditLogPage = lazy(() => import('./pages/settings/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
const AccountPage = lazy(() => import('./pages/settings/AccountPage').then((m) => ({ default: m.AccountPage })));
const FirstStepsPage = lazy(() => import('./pages/FirstStepsPage').then((m) => ({ default: m.FirstStepsPage })));
const PreferencesPage = lazy(() => import('./pages/settings/PreferencesPage').then((m) => ({ default: m.PreferencesPage })));
const CreditsPage = lazy(() => import('./pages/settings/CreditsPage').then((m) => ({ default: m.CreditsPage })));
const SourcesPage = lazy(() => import('./pages/settings/SourcesPage').then((m) => ({ default: m.SourcesPage })));
import { TabHub, tabTo, type HubTab } from './components/layout/TabHub';
import { ForcedPasswordChange } from './components/layout/ChangePasswordForm';
import { TopBar } from './components/layout/TopBar';
import { RestoreOutcomeNotice } from './components/layout/RestoreOutcomeNotice';
import { ServerNotice } from './components/layout/ServerNotice';
import { ContactDialogProvider } from './components/records/ContactDialog';
import { AddressMapProvider } from './components/address/AddressMap';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { GlobalSearch, useSearchShortcut, type PageLink } from './components/layout/GlobalSearch';
import { ScopeNotice, ScopeProvider, useScope } from './context/ScopeContext';
import { MenuCount, MenuCountsProvider } from './context/MenuCounts';
import { Menu, menuItemClass, PageSkeleton, ToastProvider, UnsavedChangesProvider, useGuardedLink } from './components/ui';
import { useIsNarrow } from './components/ui/DataTable';
import { tr } from './i18n';

const ROLE_LABEL: Record<string, string> = { agent: tr('Agente'), backoffice: tr('Backoffice'), admin: tr('Amministratore') };

/** Voce del menu; `pages` sono le pagine che si scelgono dalle linguette, per la ricerca e per segnare la voce aperta. */
interface MenuItem { to: string; label: string; icon?: typeof Users; pages?: MenuItem[] }
interface MenuGroup { key: string; label: string; icon: typeof Users; items: MenuItem[] }

/** Pagina iniziale scelta in Preferenze: si apre una volta per sessione del browser, entrando da "/". */
const START_DONE_KEY = 'wattly.startPageDone';

/** Riga di primo livello del menu laterale; con le sottovoci aperte il fondo colorato va alla sottovoce. */
const rowClass = (active: boolean, open: boolean) =>
  `flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${active ? (open ? 'font-semibold text-slate-900 hover:bg-slate-100' : 'bg-sky-100 font-semibold text-brand-strong') : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`;

/** Accesso, primo avvio e cambio della password; dentro, il programma. */
function Shell() {
  const { user, org, loading, logout, refresh } = useAuth();
  // Pagina di accesso (scura) e cambio password obbligatorio: aspetto di base, messo prima di disegnare la pagina
  const inside = Boolean(user && !user.mustChangePassword);
  const login = !loading && !user;
  useLayoutEffect(() => {
    if (loading || inside) return;
    clearLook(login);
    // Entrando il tema scuro si toglie: poi arriva quello scelto dall'utente
    return () => { if (login) document.documentElement.removeAttribute('data-theme'); };
  }, [loading, inside, login]);

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm">{tr('Avvio…')}</div>;
  if (!user) return org.setup ? <FirstSetupPage allowed={org.setup.allowed} /> : <LoginPage />;
  if (user.mustChangePassword) return <ForcedPasswordChange name={user.fullName} onDone={refresh} onLogout={logout} />;
  return <PortalProvider><Frame user={user} /></PortalProvider>;
}

/** Menu, barra in alto e pagine. */
function Frame({ user }: { user: UserInfo }) {
  const { org, logout } = useAuth();
  const { hasPortals, loaded } = usePortal();
  // Senza un portale in funzione le sue pagine non ci sono: né nel menu, né nella ricerca, né dal loro indirizzo
  const portalPage = { hidden: !hasPortals, pending: !loaded };
  const location = useLocation();
  // Menu più alto dello schermo: la voce aperta resta in vista
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = menuRef.current?.querySelectorAll('[aria-current]');
    active?.[active.length - 1]?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname, user.id]);
  const [navOpen, setNavOpen] = useState(false);
  const guardLink = useGuardedLink();
  const menus = useOpenMenus();
  const { navMini, setNavMini } = useUiPrefs();
  // Solo icone: su telefono il menu si apre sopra la pagina e resta intero
  const mini = !useIsNarrow() && navMini;
  const [searchOpen, setSearchOpen] = useState(false);
  useSearchShortcut(() => { setNavOpen(false); setSearchOpen(true); });

  // Linguette delle sezioni: le stesse servono alle pagine e ai sottomenu della barra laterale
  const praticheTabs: HubTab[] = [
    { path: 'scadenze', label: tr('Scadenzario'), element: <ExpiriesPage />, linkFilters: true },
    { path: 'contratti', label: tr('Contratti'), element: <ContractsPage />, linkFilters: true },
    { path: 'portale', label: tr('Stato sul portale'), element: <PortalContractsPage />, linkFilters: true, ...portalPage },
    { path: 'riepilogo', label: tr('Riepilogo'), element: <DashboardPage /> }
  ];
  const provvigioniTabs: HubTab[] = [
    { path: 'importi', label: tr('Provvigioni'), element: <CommissionAmountsPage /> },
    { path: 'portale', label: tr('Piani dal portale'), element: <PortalPlansPage />, ...portalPage },
    { path: 'mandati', label: tr('Piani dei mandati'), element: <MandatePlansPage /> }
  ];
  const offerteTabs: HubTab[] = [
    { path: 'modulistica', label: tr('Offerte e CTE'), element: <ModulisticaPage /> },
    { path: 'verifica', label: tr('Verifica prima della firma'), element: <FeasibilityPage /> },
    { path: 'pda', label: tr('PDA precompilate'), element: <PdaPage /> },
    { path: 'modulo', label: tr('Scheda raccolta dati'), element: <PdfUniversalPage /> },
    { path: 'regole', label: tr('Fornitori e regole'), element: <SuppliersRulesPage /> }
  ];
  const mandatiTabs: HubTab[] = [
    { path: 'fornitori', label: tr('Fornitori'), element: <SuppliersPage /> },
    { path: 'agenzie', label: tr('Agenzie'), element: <AgenciesPage /> },
    { path: 'mandati', label: tr('Mandati'), element: <MandatesPage /> },
    { path: 'accessi', label: tr('I miei accessi'), element: <AccessPage />, ...portalPage }
  ];
  const mandatiTitle = hasPortals ? tr('Mandati e portali') : tr('Mandati');
  const strumentiTabs: HubTab[] = [
    { path: 'importa', label: tr('Importa clienti'), element: <TableImportPanel /> },
    { path: 'stati', label: tr('Aggiorna stati da file'), element: <ImportStatusPage /> },
    { path: 'esporta', label: tr('Esporta'), element: <ExportPage /> }
  ];
  const io = tr('Personali');
  const agenzia = tr('Agenzia');
  const persone = tr('Persone');
  const sistema = tr('Sistema');
  const impostazioniTabs: HubTab[] = [
    { path: 'account', group: io, label: tr('Il mio account'), element: <AccountPage role={user.roleName || ROLE_LABEL[user.role]} /> },
    { path: 'preferenze', group: io, label: tr('Preferenze'), element: <PreferencesPage /> },
    { path: 'organizzazione', group: agenzia, label: tr('Organizzazione'), element: <OrgSettingsPage />, hidden: !can(user, 'settings.manage') },
    { path: 'avvisi', group: agenzia, label: tr('Avvisi email'), element: <RemindersPage />, hidden: !can(user, 'settings.manage') },
    // Sta tra le impostazioni, con l'indirizzo di sempre
    { path: 'modelli', group: agenzia, to: '/offerte/modelli', label: tr('Modelli PDF'), element: <PdfTemplatesPage />, hidden: !can(user, 'settings.manage') },
    { path: 'utenti', group: persone, label: tr('Utenti'), element: <UsersAdminPage />, hidden: !can(user, 'users.manage') },
    { path: 'ruoli', group: persone, label: tr('Ruoli e permessi'), element: <RolesPage />, hidden: !can(user, 'users.manage') },
    { path: 'trasferimenti', group: persone, label: tr('Passaggio clienti'), element: <TransfersPage />, hidden: !can(user, 'clients.assign') },
    { path: 'moduli', group: sistema, label: tr('Moduli'), element: <ModulesPage />, hidden: !can(user, 'settings.manage') },
    { path: 'copie', group: sistema, label: tr('Copie di sicurezza'), element: <BackupSettingsPage />, hidden: !can(user, 'backup.manage') },
    { path: 'registro', group: sistema, label: tr('Registro attività'), element: <AuditLogPage />, hidden: !can(user, 'audit.view') },
    { path: 'riferimenti', group: sistema, label: tr('Riferimenti'), element: <SourcesPage /> },
    { path: 'crediti', group: sistema, label: tr('Informazioni e crediti'), element: <CreditsPage /> }
  ];

  const roleName = user.roleName || ROLE_LABEL[user.role];
  // Voci sempre visibili: il lavoro di ogni giorno
  const daily: MenuItem[] = [
    { to: '/', label: tr('Oggi'), icon: CalendarCheck2 },
    { to: '/clienti', label: tr('Clienti'), icon: Users },
    { to: '/affiliazioni', label: tr('Affiliazioni'), icon: Handshake },
    ...(org.mapsEnabled ? [{ to: '/mappa', label: tr('Mappa forniture'), icon: MapPinned }] : []),
    { to: '/da-sanare', label: tr('Da sanare'), icon: ListChecks }
  ];
  const itemsOf = (base: string, tabs: HubTab[]): MenuItem[] => tabs.filter((t) => !t.hidden).map((t) => ({ to: tabTo(base, t), label: t.label }));
  // `key` è la sezione ricordata tra quelle aperte
  const groups: MenuGroup[] = [
    { key: '/offerte', label: tr('Vendita'), icon: BookOpen, items: itemsOf('/offerte', offerteTabs) },
    { key: '/pratiche', label: tr('Pratiche'), icon: ClipboardList, items: itemsOf('/pratiche', praticheTabs) },
    { key: '/provvigioni', label: tr('Guadagni'), icon: Euro, items: itemsOf('/provvigioni', provvigioniTabs) },
    {
      key: '/configurazione', label: tr('Configurazione'), icon: Settings,
      items: [
        { to: '/mandati', label: mandatiTitle, pages: itemsOf('/mandati', mandatiTabs) },
        { to: '/strumenti', label: tr('Importa ed esporta'), pages: itemsOf('/strumenti', strumentiTabs) },
        { to: '/impostazioni', label: tr('Impostazioni'), pages: itemsOf('/impostazioni', impostazioniTabs) }
      ]
    }
  ];
  /** Vero se la pagina aperta è della voce, anche quando ha un indirizzo di un'altra sezione (Modelli PDF). */
  const isHere = (item: MenuItem): boolean => {
    const own = (to: string) => location.pathname === to || (to !== '/' && location.pathname.startsWith(`${to}/`));
    return own(item.to) || (item.pages ?? []).some((x) => own(x.to));
  };

  const pages: PageLink[] = [
    ...daily, { to: '/primi-passi', label: tr('Primi passi') },
    ...groups.flatMap((g) => g.items.flatMap((x) => [{ to: x.to, label: x.label, section: g.label }, ...(x.pages ?? []).map((y) => ({ to: y.to, label: y.label, section: x.label }))]))
  ].map(({ to, label, ...rest }) => ({ to, label, ...('section' in rest ? { section: rest.section as string } : {}) }));

  return (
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
            {daily.map((l) => {
              const Icon = l.icon!;
              return (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.to === '/'}
                  title={mini ? l.label : undefined}
                  onClick={(e) => { setNavOpen(false); guardLink(e, l.to); }}
                  className={({ isActive }) => rowClass(isActive, false)}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className={mini ? 'sr-only' : 'flex-1'}>{l.label}</span>
                  {!mini && <MenuCount to={l.to} />}
                </NavLink>
              );
            })}
            <div className="!my-2 border-t border-line" />
            {groups.map((g) => {
              const Icon = g.icon;
              const open = menus.isOpen(g.key);
              const here = g.items.some(isHere);
              const subsId = `menu${g.key.replace('/', '-')}`;
              if (mini) return (
                <Menu key={g.key} label={g.label} side="right" current={here} className={`${rowClass(here, false)} w-full cursor-pointer`} trigger={<Icon className="w-4 h-4 shrink-0" aria-hidden="true" />}>
                  <div className="px-3 py-1.5 text-xs font-semibold text-slate-900">{g.label}</div>
                  {g.items.map((x) => (
                    <Link key={x.to} to={x.to} onClick={(e) => guardLink(e, x.to)} aria-current={isHere(x) ? 'page' : undefined} className={`${menuItemClass} justify-between ${isHere(x) ? 'bg-sky-100 font-medium text-brand-strong' : ''}`}>
                      <span>{x.label}</span>
                      <MenuCount to={x.to} />
                    </Link>
                  ))}
                </Menu>
              );
              return (
                <div key={g.key}>
                  <button
                    type="button"
                    onClick={() => menus.toggle(g.key)}
                    aria-expanded={open}
                    aria-controls={open ? subsId : undefined}
                    aria-current={here && !open ? 'true' : undefined}
                    className={`${rowClass(here, open)} w-full text-left cursor-pointer`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="flex-1">{g.label}</span>
                    <ChevronDown className={`w-4 h-4 shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
                  </button>
                  {open && (
                    <ul id={subsId} className="mb-2 ml-5 pl-2 border-l border-line">
                      {g.items.map((x) => (
                        <li key={x.to}>
                          <Link
                            to={x.to}
                            onClick={(e) => { setNavOpen(false); guardLink(e, x.to); }}
                            aria-current={isHere(x) ? 'page' : undefined}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors ${isHere(x) ? 'bg-sky-100 font-medium text-brand-strong' : 'text-slate-700 hover:bg-slate-100'}`}
                          >
                            <span>{x.label}</span>
                            <MenuCount to={x.to} />
                          </Link>
                        </li>
                      ))}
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
            <RestoreOutcomeNotice />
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

              <Route path="/affiliazioni" element={<AffiliationsPage />} />
              <Route path="/affiliazioni/:key/*" element={<AffiliationRoute />} />

              <Route path="/pratiche/*" element={<TabHub base="/pratiche" title={tr('Pratiche')} tabs={praticheTabs} />} />
              <Route path="/provvigioni/*" element={<TabHub base="/provvigioni" title={tr('Guadagni')} tabs={provvigioniTabs} />} />
              <Route path="/offerte/modelli" element={<TabHub base="/impostazioni" title={tr('Impostazioni')} tabs={impostazioniTabs} wide />} />
              <Route path="/offerte/*" element={<TabHub base="/offerte" title={tr('Vendita')} tabs={offerteTabs} />} />
              {/* Pagina dei portali fino alla 1.5: ora sono nelle schede dei moduli */}
              <Route path="/mandati/portali" element={<Navigate to="/impostazioni/moduli" replace />} />
              <Route path="/mandati/*" element={<MandatesHub title={mandatiTitle} tabs={mandatiTabs} />} />
              <Route path="/strumenti/*" element={<TabHub base="/strumenti" title={tr('Importa ed esporta')} tabs={strumentiTabs} wide />} />
              <Route path="/impostazioni/*" element={<TabHub base="/impostazioni" title={tr('Impostazioni')} tabs={impostazioniTabs} wide />} />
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

/** Come per i clienti: passando da un'affiliazione all'altra non restano in vista i dati della prima. */
function AffiliationRoute() {
  const { key = '' } = useParams();
  return <AffiliationPage key={key} origin={key} />;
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
              <ServerNotice />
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
