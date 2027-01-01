import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { UserInfo } from './api/client';
import { createBrowserRouter, Link, Navigate, RouterProvider, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { AuthProvider, roleLabel, START_DONE_KEY, useAuth } from './context/AuthContext';
import { PortalProvider } from './context/PortalContext';
import { JobsProvider } from './context/JobsContext';
import { PreferencesProvider, usePreferencesReady, usePreferencesSynced } from './context/PreferencesContext';
import { clearLook, useApplyUiPrefs, useUiPrefs, WIDTH_CLASS } from './lib/ui-prefs';
import { sideMenu, toggleSection } from './lib/side-menu';
import { MOVED, movedTo, SINGLE_PAGES, useSiteMap, type SiteSection } from './lib/site-map';
import { OrgLogo } from './components/layout/OrgLogo';
import { FirstSetupPage } from './pages/FirstSetupPage';
import { LoginPage } from './pages/LoginPage';
import { TabHub } from './components/layout/TabHub';
import { PageNotFound } from './components/layout/PageNotFound';
import { ForcedPasswordChange } from './components/layout/ChangePasswordForm';
import { TopBar } from './components/layout/TopBar';
import { RestoreOutcomeNotice } from './components/layout/RestoreOutcomeNotice';
import { ServerNotice } from './components/layout/ServerNotice';
import { LockPage, LockView } from './components/layout/LockView';
import { useSessionLocked } from './lib/session-lock';
import { IdleDimmer } from './components/layout/IdleDimmer';
import { ContactDialogProvider } from './components/records/ContactDialog';
import { AddressMapProvider } from './components/address/AddressMap';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { GlobalSearch, useSearchShortcut, type PageLink } from './components/layout/GlobalSearch';
import { AgentViewNotice, AgentViewProvider, useAgentView } from './context/AgentViewContext';
import { ScopeNotice, ScopeProvider, useScope } from './context/ScopeContext';
import { NavigationTrailProvider } from './context/NavigationTrailContext';
import { MenuCount, MenuCountsProvider, SectionCount } from './context/MenuCounts';
import { TopBarProvider } from './context/TopBarContext';
import { SupportCaptureProvider } from './components/support/SupportCaptureContext';
import { PageSkeleton, ToastProvider, UnsavedChangesProvider, useGuardedLink } from './components/ui';
import { useIsNarrow } from './components/ui/DataTable';
import { tr } from './i18n';

/** Colori di una voce del menu laterale: la pagina aperta ha il fondo, la sezione che la contiene (`true`) solo il testo. */
const stateClass = (current?: 'page' | 'true') => `rounded-md text-sm transition-colors ${current === 'page' ? 'bg-sky-100 font-semibold text-brand-strong'
  : current ? 'font-semibold text-brand-strong hover:bg-slate-100' : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`;
/** Riga del menu laterale. */
const rowClass = (current?: 'page' | 'true') => `flex shrink-0 items-center gap-2.5 px-3 py-2 ${stateClass(current)}`;

/** Accesso, primo avvio e cambio della password; dentro, il programma. */
function Shell() {
  const { user, lockedName, org, loading, logout, refresh } = useAuth();
  const locked = useSessionLocked();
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
  if (!user && lockedName) return <LockPage name={lockedName} />;
  if (!user) return org.setup ? <FirstSetupPage allowed={org.setup.allowed} /> : <LoginPage />;
  if (user.mustChangePassword) return <ForcedPasswordChange name={user.fullName} onDone={refresh} onLogout={logout} />;
  return <PortalProvider><JobsProvider><Frame user={user} />{locked && <LockView name={user.fullName} />}</JobsProvider></PortalProvider>;
}

/** Menu, barra in alto e pagine. */
function Frame({ user }: { user: UserInfo }) {
  const { org, logout } = useAuth();
  const sections = useSiteMap();
  const location = useLocation();
  // Menu più alto dello schermo: la voce aperta resta in vista
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    menuRef.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname, user.id]);
  const [navOpen, setNavOpen] = useState(false);
  const guardLink = useGuardedLink();
  const { navMini, setNavMini, navExpanded, navChanged, setNavChanged } = useUiPrefs();
  // Solo icone: su telefono il menu si apre sopra la pagina e resta intero
  const mini = !useIsNarrow() && navMini;
  const [searchOpen, setSearchOpen] = useState(false);
  useSearchShortcut(() => { setNavOpen(false); setSearchOpen(true); });

  // Collassate: la sezione in cui ci si trova si apre da sola; chiusa a mano, resta chiusa finché non se ne apre un'altra
  const [folded, setFolded] = useState('');
  const menu = sideMenu(sections, location.pathname, { expanded: navExpanded, changed: navChanged, folded, mini });
  const inside = menu.find((s) => s.inside)?.base ?? '';
  if (folded && folded !== inside) setFolded('');
  const toggle = (base: string) => {
    if (navExpanded || base !== inside) setNavChanged(toggleSection(navChanged, base));
    else setFolded(folded ? '' : base);
  };
  const firstSteps = { to: '/primi-passi', label: tr('Primi passi') };
  const pages: PageLink[] = [
    ...sections.flatMap((s) => s.pages.filter((t) => !t.hidden).flatMap((t) => [
      { to: t.to, label: t.label, section: s.label === t.label ? '' : s.label },
      ...(t.contains ?? []).map((c) => ({ to: c.link, label: c.label, section: `${s.label} → ${t.label}` }))
    ])),
    firstSteps
  ];

  return (
    <AgentViewProvider key={user.id} user={user}>
    <AgentScope>
    <MenuCountsProvider>
      <UiPrefsEffects sections={sections} />
      <IdleDimmer />
      {searchOpen && <GlobalSearch menu={[...menu, firstSteps]} pages={pages} onClose={() => setSearchOpen(false)} />}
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

          <nav ref={menuRef} className="flex-1 overflow-y-auto scroll-box p-3 flex flex-col gap-0.5" aria-label={tr('Menu principale')}>
            {menu.map((s) => {
              const Icon = s.icon;
              const list = `menu-${s.base.slice(1)}`;
              return (
                <div key={s.base} className={`shrink-0 ${s.base === '/impostazioni' ? 'mt-auto' : ''}`}>
                  <div className="relative">
                    <Link
                      to={s.to}
                      title={mini ? s.label : undefined}
                      aria-current={s.current}
                      onClick={(e) => { setNavOpen(false); guardLink(e, s.to); }}
                      className={`${rowClass(s.current)} ${s.entries.length ? 'pr-10' : ''}`}
                    >
                      {mini ? <span className="relative shrink-0"><Icon className="w-4 h-4" aria-hidden="true" /><SectionCount pages={s.pages} /></span> : <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />}
                      <span className={mini ? 'sr-only' : 'flex-1'}>{s.label}</span>
                      {!mini && s.pages.map((t) => <MenuCount key={t.to} to={t.to} />)}
                    </Link>
                    {s.entries.length > 0 && (
                      <button type="button" aria-expanded={s.open} aria-controls={list} aria-label={tr('Pagine di {{name}}', { name: s.label })} onClick={() => toggle(s.base)}
                        className="absolute inset-y-0 right-0.5 my-auto h-8 w-8 flex items-center justify-center rounded-md text-muted hover:text-slate-900 cursor-pointer">
                        <ChevronDown className={`w-4 h-4 transition-transform ${s.open ? '' : '-rotate-90'}`} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {s.entries.length > 0 && (
                    <ul id={list} hidden={!s.open} className="mt-0.5 mb-1 ml-5 pl-2 border-l border-line space-y-0.5">
                      {s.entries.map((t) => (
                        <li key={t.to}>
                          <Link to={t.to} aria-current={t.current ? 'page' : undefined} onClick={(e) => { setNavOpen(false); guardLink(e, t.to); }}
                            className={`flex items-center gap-2 px-2.5 py-1 max-md:py-2 ${stateClass(t.current ? 'page' : undefined)}`}>
                            <span className="flex-1">{t.label}</span><MenuCount to={t.to} />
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
            <button type="button" onClick={() => setNavMini(!mini)} aria-label={mini ? tr('Allarga il menu') : tr('Riduci il menu a icone')} title={mini ? tr('Allarga il menu') : undefined} className={`${rowClass()} w-full cursor-pointer`}>
              {mini ? <PanelLeftOpen className="w-4 h-4 shrink-0" aria-hidden="true" /> : <><PanelLeftClose className="w-4 h-4 shrink-0" aria-hidden="true" /> {tr('Riduci il menu')}</>}
            </button>
          </div>
        </aside>

        <TopBarProvider>
        <SupportCaptureProvider>
        <div className="flex-1 flex flex-col min-w-0">
          <TopBar user={{ name: user.fullName, role: roleLabel(user) }} onMenu={() => setNavOpen(true)} onSearch={() => setSearchOpen(true)} onLogout={logout} />

          <MainArea>
            <RestoreOutcomeNotice />
            <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
            <ScopedPages>
            <Routes>
              {sections.map((s) => {
                const Hub = s.Hub ?? TabHub;
                const hub = <Hub base={s.base} title={s.label} tabs={s.pages} />;
                return [...new Set([s.base, ...s.pages.map((t) => t.to)])].map((to) => <Route key={to} path={to} element={hub} />);
              })}
              {SINGLE_PAGES.map((p) => <Route key={p.to} path={p.to} element={p.element} />)}
              {MOVED.map((m) => <Route key={m.from} path={m.from} element={<Moved to={m.into} />} />)}
              <Route path="*" element={<PageNotFound />} />
            </Routes>
            </ScopedPages>
            </Suspense>
            </ErrorBoundary>
          </MainArea>
        </div>
        </SupportCaptureProvider>
        </TopBarProvider>
      </div>
    </MenuCountsProvider>
    </AgentScope>
    </AgentViewProvider>
  );
}

/** Cambiando agente riparte tutto: mandati tra cui scegliere, contatori del menu e pagina. */
function AgentScope({ children }: { children: React.ReactNode }) {
  const { view } = useAgentView();
  return <ScopeProvider key={view}>{children}</ScopeProvider>;
}

/** Cambiando portale o mandato la pagina riparte, così tutti i suoi dati seguono la scelta. */
function ScopedPages({ children }: { children: React.ReactNode }) {
  const { scope } = useScope();
  const { pathname } = useLocation();
  return <><AgentViewNotice pathname={pathname} /><ScopeNotice pathname={pathname} /><React.Fragment key={scope}>{children}</React.Fragment></>;
}

/** Un indirizzo di prima (preferiti, email, versioni precedenti): stessi filtri, pagina di adesso. */
function Moved({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}

/** Area del contenuto, larga quanto scelto in Preferenze. */
function MainArea({ children }: { children: React.ReactNode }) {
  const { width } = useUiPrefs();
  return (
    <div className="flex-1 flex flex-col dock-room">
      <main className={`flex-1 p-4 md:px-6 md:py-5 w-full mx-auto ${WIDTH_CLASS[width]}`}>{children}</main>
    </div>
  );
}

/** Applica tema e aspetto scelti in Preferenze e apre la pagina iniziale scelta, una volta per sessione. Se non c'è più, o non è per questo utente, resta Oggi. */
function UiPrefsEffects({ sections }: { sections: SiteSection[] }) {
  useApplyUiPrefs();
  const ready = usePreferencesReady();
  const synced = usePreferencesSynced();
  const { startPage } = useUiPrefs();
  const start = sections.flatMap((s) => s.pages).find((t) => t.to === movedTo(startPage));
  const startPending = Boolean(start?.pending);
  const startTo = start && !start.hidden ? start.to : '/';
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!ready || sessionStorage.getItem(START_DONE_KEY)) return;
    // Su un PC nuovo la scelta arriva dal server: "Oggi" non è ancora la risposta
    if (startPage === '/' && !synced) return;
    // Una pagina del portale: non si sa ancora se c'è
    if (startPending) return;
    sessionStorage.setItem(START_DONE_KEY, '1');
    if (location.pathname === '/' && startTo !== '/') void navigate(startTo, { replace: true });
  }, [ready, synced, startPage, startPending, startTo, location.pathname, navigate]);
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
                      <NavigationTrailProvider>
                        <Shell />
                      </NavigationTrailProvider>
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
