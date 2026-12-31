import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export interface TopBarSlots {
  breadcrumb: HTMLElement | null;
  title: HTMLElement | null;
  subtitle: HTMLElement | null;
  tabs: HTMLElement | null;
  actions: HTMLElement | null;
  setBreadcrumb: (el: HTMLElement | null) => void;
  setTitle: (el: HTMLElement | null) => void;
  setSubtitle: (el: HTMLElement | null) => void;
  setTabs: (el: HTMLElement | null) => void;
  setActions: (el: HTMLElement | null) => void;
  headerEl: HTMLElement | null;
  setHeaderEl: (el: HTMLElement | null) => void;
  /** Altezza misurata della topbar in px, riflessa anche in `--topbar-h` su `<html>`. */
  height: number;
}

const TopBarCtx = createContext<TopBarSlots | null>(null);

export function useTopBar(): TopBarSlots | null {
  return useContext(TopBarCtx);
}

/** Rileva se uno slot DOM gestito tramite createPortal contiene effettivamente nodi visibili. */
export function useSlotHasContent(el: HTMLElement | null): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!el) { setHas(false); return; }
    const check = () => {
      let found = false;
      for (const child of el.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const elem = child as HTMLElement;
          if (!elem.hidden && (elem.childNodes.length > 0 || elem.textContent?.trim())) {
            found = true;
            break;
          }
        } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
          found = true;
          break;
        }
      }
      setHas(found);
    };
    check();
    const obs = new MutationObserver(check);
    obs.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    return () => obs.disconnect();
  }, [el]);
  return has;
}

export function TopBarProvider({ children }: { children: React.ReactNode }) {
  const [breadcrumb, setBreadcrumbState] = useState<HTMLElement | null>(null);
  const [title, setTitleState] = useState<HTMLElement | null>(null);
  const [subtitle, setSubtitleState] = useState<HTMLElement | null>(null);
  const [tabs, setTabsState] = useState<HTMLElement | null>(null);
  const [actions, setActionsState] = useState<HTMLElement | null>(null);
  const [headerEl, setHeaderElState] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(102);

  const setBreadcrumb = useCallback((el: HTMLElement | null) => setBreadcrumbState(el), []);
  const setTitle = useCallback((el: HTMLElement | null) => setTitleState(el), []);
  const setSubtitle = useCallback((el: HTMLElement | null) => setSubtitleState(el), []);
  const setTabs = useCallback((el: HTMLElement | null) => setTabsState(el), []);
  const setActions = useCallback((el: HTMLElement | null) => setActionsState(el), []);
  const setHeaderEl = useCallback((el: HTMLElement | null) => setHeaderElState(el), []);

  useEffect(() => {
    if (!headerEl) return;
    const apply = (h: number) => {
      const rounded = Math.max(40, Math.ceil(h));
      setHeight(rounded);
      document.documentElement.style.setProperty('--topbar-h', `${rounded}px`);
    };
    apply(headerEl.getBoundingClientRect().height);
    const ro = new ResizeObserver(([entry]) => {
      if (entry) apply(entry.borderBoxSize?.[0]?.blockSize ?? headerEl.getBoundingClientRect().height);
    });
    ro.observe(headerEl);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--topbar-h');
    };
  }, [headerEl]);

  const value = useMemo<TopBarSlots>(() => ({
    breadcrumb, title, subtitle, tabs, actions,
    setBreadcrumb, setTitle, setSubtitle, setTabs, setActions,
    headerEl, setHeaderEl, height
  }), [breadcrumb, title, subtitle, tabs, actions, setBreadcrumb, setTitle, setSubtitle, setTabs, setActions, headerEl, setHeaderEl, height]);

  return <TopBarCtx value={value}>{children}</TopBarCtx>;
}
