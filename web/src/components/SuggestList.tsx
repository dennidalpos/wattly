import type React from 'react';
import type { useSuggestList } from './useSuggestList';

/** Riquadro dei suggerimenti: sta subito dopo il campo, in un contenitore `relative`. */
export function SuggestList<T>({ list, label, itemKey, render }: { list: ReturnType<typeof useSuggestList<T>>; label: string; itemKey: (item: T) => string; render: (item: T) => React.ReactNode }) {
  if (!list.expanded) return null;
  return (
    <div id={list.listId} role="listbox" aria-label={label} className="absolute z-40 left-0 right-0 mt-1 bg-white border border-field rounded-md shadow-lg max-h-52 overflow-y-auto">
      {list.items.map((item, i) => (
        <div
          key={itemKey(item)}
          id={`${list.listId}-${i}`}
          role="option"
          aria-selected={i === list.active}
          // mousedown: il campo non perde il focus prima della scelta
          onMouseDown={(e) => { e.preventDefault(); list.pick(item); }}
          onMouseEnter={() => list.setActive(i)}
          className={`px-3 py-1.5 max-md:py-2.5 text-xs flex items-center justify-between gap-2 cursor-pointer border-b border-line last:border-0 ${i === list.active ? 'bg-sky-100' : ''}`}
        >
          {render(item)}
        </div>
      ))}
    </div>
  );
}
