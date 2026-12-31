import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Moon } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { lockSession, onOtherWindows, tellOtherWindows } from '../../lib/session-lock';
import { LOCK_EVENT, sessionLocked } from '../../api/client';
import { useUiPrefs } from '../../lib/ui-prefs';
import { locale, tr } from '../../i18n';
import { useTopDialog } from '../ui/Dialog';

/** Mandato dalla finestra di Windows (`desktop/finestra.mjs`) finché si usa il PC, anche in altri programmi. */
const PC_ACTIVITY_EVENT = 'wattly:pc-activity';
/** Gesti della persona. Non `scroll`: scorre da sola anche la pagina, per esempio la console di un portale che si aggiorna. */
const GESTURES = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'click', 'auxclick', 'contextmenu', 'keydown', 'wheel'] as const;

/**
 * Oscura la vista dopo i minuti senza attività scelti in Preferenze. È solo un velo: niente uscita, niente password, e ciò che si stava
 * scrivendo resta dov'è. Con «Chiedi la password allo sblocco» invece blocca la sessione (`useIdleLock`). Il gesto che riaccende non arriva alla pagina: premerebbe un pulsante o chiuderebbe una finestra che non si vede.
 */
export function IdleDimmer() {
  const { idleDimMinutes, idleLock } = useUiPrefs();
  useIdleLock(idleLock ? idleDimMinutes : 0);
  const [dimmed, setDimmed] = useState(false);

  useEffect(() => {
    if (!idleDimMinutes || idleLock) return;
    let last = Date.now();
    let dark = false;
    let pressed = false;
    let soon = 0;
    const show = (value: boolean) => { dark = value; setDimmed(value); };
    /** Un PDF aperto si tiene i gesti: a metà del tempo il suo riquadro li lascia passare, e il primo dice che si sta ancora leggendo. */
    const listenOverFrames = (on: boolean) => { document.documentElement.toggleAttribute('data-idle-listening', on); };
    const active = () => { last = Date.now(); listenOverFrames(false); };
    /** Con il pulsante premuto il velo aspetta il clic, che altrimenti finirebbe su ciò che sta sotto. */
    const awake = () => {
      if (pressed) return;
      clearTimeout(soon);
      active();
      if (dark) show(false);
    };
    const awakeSoon = () => { clearTimeout(soon); soon = window.setTimeout(awake, 300); };

    const onGesture = (e: Event) => {
      active();
      if (!dark) return;
      if (e.type === 'pointermove' && (e as PointerEvent).buttons) return;
      if (e.type !== 'wheel') e.preventDefault();
      e.stopImmediatePropagation();
      pressed = e.type === 'pointerdown';
      // Dopo il rilascio di solito arriva il clic; dopo uno scorrimento con il dito no
      if (e.type === 'pointerup' || e.type === 'pointercancel') awakeSoon();
      else awake();
    };
    const onVisible = () => { if (!document.hidden) awake(); };

    for (const type of GESTURES) window.addEventListener(type, onGesture, { capture: true, passive: type === 'wheel' });
    window.addEventListener(PC_ACTIVITY_EVENT, awake);
    // Il clic che porta in primo piano la finestra arriva subito dopo
    window.addEventListener('focus', awakeSoon);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => {
      if (dark) return;
      const idle = Date.now() - last;
      if (idle >= idleDimMinutes * 60_000) show(true);
      else if (idle >= idleDimMinutes * 30_000) listenOverFrames(true);
    }, 1000);
    return () => {
      clearInterval(timer);
      listenOverFrames(false);
      clearTimeout(soon);
      for (const type of GESTURES) window.removeEventListener(type, onGesture, { capture: true });
      window.removeEventListener(PC_ACTIVITY_EVENT, awake);
      window.removeEventListener('focus', awakeSoon);
      document.removeEventListener('visibilitychange', onVisible);
      setDimmed(false);
    };
  }, [idleDimMinutes, idleLock]);

  return dimmed ? <DimmedView /> : null;
}

/** Ogni quanto una finestra dice alle altre che la si sta usando. */
const TELL_MS = 5000;
/**
 * Blocco dopo i minuti scelti. Le finestre dello stesso accesso si bloccano insieme, quindi conta l'uso di tutte. Il primo gesto dopo il tempo
 * scaduto (il PC si è appena risvegliato) blocca, non riaccende.
 */
function useIdleLock(minutes: number): void {
  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000;
    let last = Date.now();
    let told = 0;
    const over = () => Date.now() - last >= limit;
    const listenOverFrames = (on: boolean) => { document.documentElement.toggleAttribute('data-idle-listening', on); };
    /** Falso se la vista è, o si è appena, bloccata. */
    const active = (): boolean => {
      if (sessionLocked()) return false;
      if (over()) { lockSession(); return false; }
      last = Date.now();
      listenOverFrames(false);
      if (last - told > TELL_MS) { told = last; tellOtherWindows('active'); }
      return true;
    };
    const onGesture = (e: Event) => {
      const before = sessionLocked();
      if (active() || before) return;
      if (e.type !== 'wheel') e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onUse = () => { active(); };
    const onVisible = () => { if (!document.hidden) active(); };
    const onLockChange = () => { if (!sessionLocked()) { last = Date.now(); listenOverFrames(false); } };
    for (const type of GESTURES) window.addEventListener(type, onGesture, { capture: true, passive: type === 'wheel' });
    window.addEventListener(PC_ACTIVITY_EVENT, onUse);
    window.addEventListener('focus', onUse);
    window.addEventListener(LOCK_EVENT, onLockChange);
    document.addEventListener('visibilitychange', onVisible);
    const off = onOtherWindows((what) => { if (what === 'active' && !over()) last = Date.now(); });
    const timer = window.setInterval(() => {
      // Dopo lo sblocco il tempo riparte da capo
      if (sessionLocked()) { last = Date.now(); return; }
      if (over()) lockSession();
      else if (Date.now() - last >= limit / 2) listenOverFrames(true);
    }, 1000);
    return () => {
      clearInterval(timer);
      off();
      listenOverFrames(false);
      for (const type of GESTURES) window.removeEventListener(type, onGesture, { capture: true });
      window.removeEventListener(PC_ACTIVITY_EVENT, onUse);
      window.removeEventListener('focus', onUse);
      window.removeEventListener(LOCK_EVENT, onLockChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [minutes]);
}

/** Il velo: un popover, che sta sopra anche alle finestre aperte, dentro quella in primo piano perché il resto della pagina è fermo. */
function DimmedView() {
  const { org } = useAuth();
  const dialog = useTopDialog();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(timer);
  }, []);
  const open = useCallback((el: HTMLDivElement | null) => { el?.showPopover?.(); }, []);

  return createPortal(
    <div
      ref={open}
      popover="manual"
      role="status"
      data-idle-dimmer
      className="fixed inset-0 z-[9999] m-0 w-full h-full max-w-none max-h-none border-0 p-4 flex flex-col items-center justify-center gap-3 bg-black/85 text-white text-center select-none touch-none cursor-default"
    >
      <Moon className="w-8 h-8 text-white/70" aria-hidden="true" />
      <div className="text-4xl font-light tabular-nums tracking-tight text-white/90" aria-hidden="true">
        {now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
      </div>
      <div className="text-sm font-medium text-white/80">{org.orgName}</div>
      <div className="text-xs text-white/70">{tr('Vista oscurata per inattività · Muovi il mouse o premi un tasto')}</div>
    </div>,
    dialog ?? document.body
  );
}
