import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Bell, CalendarClock, Camera, CircleUserRound, CircleX, ClipboardPlus, FileUp, Hourglass, ListChecks, LogOut, Menu as MenuIcon, Palette, Plus, RotateCcw, Search, SlidersHorizontal, UserPlus, UserRound } from 'lucide-react';
import { koLink, useMenuCounts } from '../../context/MenuCounts';
import { usePortal } from '../../context/PortalContext';
import { AgentViewMenu } from '../../context/AgentViewContext';
import { ScopeMenu } from '../../context/ScopeContext';
import { saveLanguage, usePreferenceKeys } from '../../context/PreferencesContext';
import { useSlotHasContent, useTopBar } from '../../context/TopBarContext';
import { useSupportCapture } from '../support/SupportCaptureContext';
import { LOOK_KEYS } from '../../lib/ui-prefs';
import { tr } from '../../i18n';
import { LanguageSelect } from './LanguageSelect';
import { JobsMenu } from './JobsMenu';
import { LookControls } from './LookControls';
import { Menu, menuItemClass, useGuardedLink } from '../ui';

/** Link di un menu: con modifiche non salvate chiede conferma, come il menu laterale. */
function Item({ to, icon: Icon, tone = 'text-muted', children }: { to: string; icon: typeof Bell; tone?: string; children: React.ReactNode }) {
  const guardLink = useGuardedLink();
  return (
    <Link to={to} onClick={(e) => guardLink(e, to)} className={menuItemClass}>
      <Icon className={`w-4 h-4 shrink-0 ${tone}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 flex items-center justify-between gap-2">{children}</span>
    </Link>
  );
}

/** Cose che chiedono attenzione da qualsiasi pagina: gli stessi numeri di Oggi e i portali con l'ultimo aggiornamento non riuscito. */
function AlertsMenu() {
  const counts = useMenuCounts();
  const { portals } = usePortal();
  const failed = portals.filter((p) => p.account && ['error', 'partial'].includes(p.account.lastSyncStatus || ''));
  const n = (counts?.expiring ? 1 : 0) + (counts?.ko ? 1 : 0) + (counts?.waiting ? 1 : 0) + failed.length;
  return (
    <Menu
      label={n ? tr('Avvisi: {{n}}', { n }) : tr('Avvisi')}
      trigger={<>
        <Bell className="w-4 h-4" aria-hidden="true" />
        {n > 0 && <span aria-hidden="true" className="rounded px-1.5 bg-amber-100 text-amber-900 tabular-nums">{n}</span>}
      </>}
    >
      {n === 0 && <p className="px-3 py-2 text-xs text-muted">{tr('Nessun avviso.')}</p>}
      {!!counts?.expiring && <Item to="/pratiche/scadenze?filter=contact" icon={CalendarClock} tone="text-amber-700">{tr('Forniture da ricontattare')} <strong className="tabular-nums">{counts.expiring}</strong></Item>}
      {!!counts?.ko && <Item to={koLink(counts.koOnPortal)} icon={CircleX} tone="text-rose-700">{tr('Pratiche KO')} <strong className="tabular-nums">{counts.ko}</strong></Item>}
      {!!counts?.waiting && <Item to="/" icon={Hourglass} tone="text-amber-700">{tr('Pratiche ferme')} <strong className="tabular-nums">{counts.waiting}</strong></Item>}
      {failed.map((p) => (
        <Item key={p.id} to="/portali/accessi" icon={AlertTriangle} tone="text-amber-700">
          <span className="min-w-0">
            <span className="block font-medium truncate">{p.name}</span>
            <span className="block text-muted">{p.account?.lastSyncStatus === 'error' ? tr('Ultimo aggiornamento non riuscito') : tr('Ultimo aggiornamento con avvisi')}</span>
          </span>
        </Item>
      ))}
    </Menu>
  );
}

/** Colori e disposizione da qualsiasi pagina: gli stessi comandi di Preferenze, si vedono e si salvano subito. */
function LookMenu() {
  const { keys, removeWhere } = usePreferenceKeys();
  const isLook = (k: string) => LOOK_KEYS.includes(k);
  const changed = keys.some(isLook);
  return (
    <Menu label={tr('Aspetto')} wide trigger={<Palette className="w-4 h-4" aria-hidden="true" />}>
      <div className="px-2 pt-1.5 pb-2.5 space-y-2.5"><LookControls compact /></div>
      <div className="border-t border-line pt-1">
        <button type="button" onClick={() => removeWhere(isLook)} disabled={!changed} className={`${menuItemClass} disabled:cursor-not-allowed disabled:opacity-60`}>
          <RotateCcw className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" /> {tr('Ripristina aspetto')}
        </button>
        <Item to="/impostazioni/profilo#preferenze" icon={SlidersHorizontal}>{tr('Tutte le preferenze')}</Item>
      </div>
    </Menu>
  );
}

/**
 * Barra condivisa fissa in cima con altezza costante su tutte le pagine (adattata alla vista più congestionata, in `rem`):
 * - Riga 1 (`h-[3.5rem]`): menu mobile, breadcrumb compatti + titolo pagina (`<h1>` + ⓘ), ricerca e comandi globali.
 * - Riga 2 (`h-[2.75rem]`): sempre presente (nessun salto verticale tra pagine), scorrevole in orizzontale se serve, mai a capo.
 */
export function TopBar({ user, onMenu, onSearch, onLogout }: { user: { name: string; role: string }; onMenu: () => void; onSearch: () => void; onLogout: () => void }) {
  const slots = useTopBar();
  const support = useSupportCapture();
  const hasTabs = useSlotHasContent(slots?.tabs ?? null);
  const hasActions = useSlotHasContent(slots?.actions ?? null);
  const hasSubtitle = useSlotHasContent(slots?.subtitle ?? null);
  const hasCrumb = useSlotHasContent(slots?.breadcrumb ?? null);

  const square = 'md:hidden p-1.5 rounded border border-field cursor-pointer shrink-0';
  return (
    <header ref={slots?.setHeaderEl} className="app-topbar sticky top-0 z-30 bg-white border-b border-line shadow-[0_1px_0_0_var(--color-line)]">
      {/* Riga 1: altezza fissa per evitare salti con o senza breadcrumb */}
      <div className="px-2 md:px-4 h-[3.5rem] flex items-center gap-1 md:gap-2 min-w-0">
        <button type="button" onClick={onMenu} className={square} aria-label={tr('Apri menu')}><MenuIcon className="w-4 h-4" aria-hidden="true" /></button>

        <div className="flex-1 min-w-0 flex flex-col justify-center">
          <div ref={slots?.setBreadcrumb} className={hasCrumb ? 'min-w-0 flex items-center leading-none' : 'hidden'} />
          <div ref={slots?.setTitle} className="min-w-0 flex items-center gap-1.5" />
        </div>

        <button
          type="button"
          onClick={onSearch}
          aria-label={tr('Cerca')}
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K"
          className="max-md:hidden w-32 lg:w-36 xl:w-44 2xl:w-56 shrink-0 flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-line bg-page text-xs text-muted hover:text-slate-900 hover:border-field transition-colors cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-0 text-left truncate">{tr('Cerca…')}</span>
          <kbd className="shrink-0 whitespace-nowrap font-sans text-[11px] opacity-80 max-2xl:hidden" aria-hidden="true">Ctrl K</kbd>
        </button>

        <div className="flex items-center gap-1.5 max-md:gap-0.5 shrink-0 max-md:[&_[popovertarget]]:px-1.5">
          <button type="button" onClick={onSearch} className={square} aria-label={tr('Cerca')} aria-haspopup="dialog"><Search className="w-4 h-4" aria-hidden="true" /></button>
          <AgentViewMenu />
          <ScopeMenu />
          <Menu label={tr('Nuovo')} variant="secondary" trigger={<><Plus className="w-4 h-4" aria-hidden="true" /> <span className="max-xl:hidden">{tr('Nuovo')}</span></>}>
            <Item to="/clienti?nuovo=1" icon={UserPlus}>{tr('Cliente')}</Item>
            <Item to="/clienti/nuovo-da-documento" icon={FileUp}>{tr('Cliente da bolletta')}</Item>
            <Item to="/pratiche?nuova=1" icon={ClipboardPlus}>{tr('Pratica')}</Item>
          </Menu>
          <JobsMenu />
          <button
            type="button"
            onClick={support.openDraft}
            title={tr('Segnala problema / Screenshot')}
            aria-label={support.shotCount ? tr('Segnala problema ({{n}} screenshot in bozza)', { n: support.shotCount }) : tr('Segnala problema / Screenshot')}
            className="max-md:hidden inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-field bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer focus-ring"
          >
            <Camera className="w-4 h-4" aria-hidden="true" />
            {support.shotCount > 0 && <span aria-hidden="true" className="rounded px-1 bg-sky-100 text-brand-strong tabular-nums font-semibold">{support.shotCount}</span>}
          </button>
          <LookMenu />
          <AlertsMenu />
          <Menu label={tr('Utente: {{name}}', { name: user.name })} trigger={<><CircleUserRound className="w-4 h-4 shrink-0" aria-hidden="true" /> <span className="max-2xl:hidden max-w-36 truncate">{user.name}</span></>}>
            <div className="px-3 py-2 mb-1 border-b border-line text-xs">
              <div className="font-medium text-slate-900 truncate">{user.name}</div>
              {user.role !== user.name && <div className="text-muted truncate">{user.role}</div>}
            </div>
            <Item to="/primi-passi" icon={ListChecks}>{tr('Primi passi')}</Item>
            <Item to="/impostazioni/profilo#account" icon={UserRound}>{tr('Il mio account')}</Item>
            <Item to="/impostazioni/profilo#preferenze" icon={SlidersHorizontal}>{tr('Preferenze')}</Item>
            <div className="md:hidden">
              <button
                type="button"
                onClick={(e) => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); support.openDraft(); }}
                className={menuItemClass}
              >
                <Camera className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1 flex items-center justify-between gap-2">
                  {tr('Segnala problema / Screenshot')}
                  {support.shotCount > 0 && <strong className="tabular-nums">{support.shotCount}</strong>}
                </span>
              </button>
            </div>
            <LanguageSelect onPick={saveLanguage} className="px-3 py-1.5 text-slate-700" />
            <button type="button" onClick={onLogout} className={`${menuItemClass} mt-1`}><LogOut className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" /> {tr('Esci')}</button>
          </Menu>
        </div>
      </div>

      {/* Riga 2: sempre presente ad altezza fissa per azzerare il salto tra pagine con e senza schede/azioni */}
      <div className="px-2 md:px-4 h-[2.75rem] border-t border-line flex flex-nowrap items-center justify-between gap-2 overflow-x-auto scrollbar-none bg-white">
        <div className={`flex flex-nowrap items-center gap-2.5 min-w-0 ${hasTabs ? 'shrink-0' : 'flex-1'}`}>
          <div ref={slots?.setTabs} className={hasTabs ? 'min-w-0 flex items-center shrink-0' : 'hidden'} />
          <div ref={slots?.setSubtitle} className={hasSubtitle ? 'min-w-0 text-xs text-muted whitespace-nowrap truncate' : 'hidden'} />
        </div>
        <div ref={slots?.setActions} className={hasActions ? 'flex flex-nowrap items-center gap-1.5 shrink-0' : 'hidden'} />
      </div>
    </header>
  );
}
