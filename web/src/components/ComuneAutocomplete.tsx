import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { tr } from '../i18n';

export interface ComuneHit {
  belf: string;
  prov: string;
  nome: string;
}

export function ComuneAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder = tr('Digita comune...'),
  className = ''
}: {
  value: string;
  onChange: (val: string) => void;
  onSelect: (comune: ComuneHit) => void;
  placeholder?: string;
  className?: string;
}) {
  const [results, setResults] = useState<ComuneHit[]>([]);
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const triggerSearch = (q: string) => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    timerRef.current = window.setTimeout(async () => {
      try {
        const res = await api<{ comuni: ComuneHit[] }>(`/api/utils/comuni?q=${encodeURIComponent(trimmed)}&limit=12`);
        setResults(res.comuni || []);
        setOpen((res.comuni || []).length > 0);
      } catch {
        setResults([]);
      }
    }, 180);
  };

  return (
    <div ref={wrapRef} className="relative">
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          const up = e.target.value.toUpperCase();
          onChange(up);
          triggerSearch(up);
        }}
        onFocus={() => {
          if (results.length > 0) setOpen(true);
        }}
        className={`w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs ${className}`}
      />
      {open && results.length > 0 && (
        <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-300 rounded-lg shadow-lg max-h-52 overflow-y-auto">
          {results.map((c) => (
            <button
              key={`${c.belf}-${c.nome}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(c);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-1.5 text-xs hover:bg-sky-50 flex items-center justify-between gap-2 cursor-pointer border-b border-slate-100 last:border-0"
            >
              <span className="font-semibold text-slate-900 truncate">{c.nome} ({c.prov})</span>
              <span className="font-mono text-xs text-slate-500 shrink-0">{c.belf}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
