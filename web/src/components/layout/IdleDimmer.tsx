import { useEffect, useRef, useState } from 'react';
import { Moon } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUiPrefs } from '../../lib/ui-prefs';
import { locale, tr } from '../../i18n';

/** Evento inviato dalla finestra Electron quando rileva attività su tutto il PC (`powerMonitor.getSystemIdleTime()`). */
export const PC_ACTIVITY_EVENT = 'wattly:pc-activity';

const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'focus'] as const;

/**
 * Oscuramento visivo dopo inattività configurabile in Preferenze (`ui.idleDimMinutes`):
 * nessun logout e nessuna richiesta password; torna luminosa appena si usa la pagina o (in Electron) il PC.
 */
export function IdleDimmer() {
  const { idleDimMinutes } = useUiPrefs();
  const { org } = useAuth();
  const [dimmed, setDimmed] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const lastActivityRef = useRef(Date.now());
  const lastThrottleRef = useRef(0);
  const dimmedRef = useRef(false);
  dimmedRef.current = dimmed;

  useEffect(() => {
    if (idleDimMinutes <= 0) { setDimmed(false); return; }
    lastActivityRef.current = Date.now();
    const limitMs = idleDimMinutes * 60_000;

    const markActive = () => {
      const now = Date.now();
      if (dimmedRef.current) {
        lastActivityRef.current = now;
        lastThrottleRef.current = now;
        setDimmed(false);
        return;
      }
      if (now - lastThrottleRef.current < 400) return;
      lastThrottleRef.current = now;
      lastActivityRef.current = now;
    };

    const onVisibility = () => {
      if (!document.hidden) markActive();
    };

    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, markActive, { passive: true, capture: true });
    window.addEventListener(PC_ACTIVITY_EVENT, markActive);
    document.addEventListener('visibilitychange', onVisibility);

    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastActivityRef.current >= limitMs) {
        setClock(new Date(now));
        if (!dimmedRef.current) setDimmed(true);
      }
    }, 1000);

    return () => {
      window.clearInterval(timer);
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, markActive, { capture: true });
      window.removeEventListener(PC_ACTIVITY_EVENT, markActive);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [idleDimMinutes]);

  if (!dimmed || idleDimMinutes <= 0) return null;

  const wake = (e: React.PointerEvent | React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    lastActivityRef.current = Date.now();
    setDimmed(false);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      onPointerDown={wake}
      onClick={wake}
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-3 bg-black/82 backdrop-blur-[2px] text-white select-none transition-opacity duration-500"
    >
      <Moon className="w-8 h-8 text-white/70" aria-hidden="true" />
      <div className="text-4xl font-light tabular-nums tracking-tight text-white/90">
        {clock.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
      </div>
      <div className="text-sm font-medium text-white/75">{org.orgName}</div>
      <div className="text-xs text-white/55">{tr('Vista oscurata per inattività · Muovi il mouse o premi un tasto')}</div>
    </div>
  );
}
