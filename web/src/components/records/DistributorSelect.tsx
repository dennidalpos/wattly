import { useEffect, useState } from 'react';
import { distributorsForCommodity, isKnownDistributor } from '@shared/distributors';
import { Input, Select } from '../ui';
import { tr } from '../../i18n';

const MANUAL_OPTION = '__MANUAL__';

/** Menu a tendina dei principali distributori italiani (luce o gas) con opzione manuale «Altro». */
export function DistributorSelect({
  commodity,
  value,
  onChange,
  id,
  placeholder,
  className = ''
}: {
  commodity?: string | null;
  value: string;
  onChange: (next: string) => void;
  id?: string;
  placeholder?: string;
  className?: string;
}) {
  const options = distributorsForCommodity(commodity);
  const matched = options.find((d) => d.toLowerCase() === (value || '').trim().toLowerCase());
  const [manualMode, setManualMode] = useState(() => Boolean(value?.trim()) && !isKnownDistributor(value, commodity));

  useEffect(() => {
    if (value?.trim() && !isKnownDistributor(value, commodity)) setManualMode(true);
    else if (!value?.trim()) return;
    else setManualMode(false);
  }, [value, commodity]);

  const selectValue = manualMode ? MANUAL_OPTION : matched ?? '';

  return (
    <div className={`space-y-1.5 ${className}`}>
      <Select
        id={id}
        value={selectValue}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === MANUAL_OPTION) {
            setManualMode(true);
            if (matched) onChange('');
          } else {
            setManualMode(false);
            onChange(picked);
          }
        }}
      >
        <option value="">{tr('Scegli il distributore…')}</option>
        {options.map((d) => (
          <option key={d} value={d}>{d}</option>
        ))}
        <option value={MANUAL_OPTION}>{tr('Altro (inserisci manualmente)')}</option>
      </Select>
      {manualMode && (
        <Input
          aria-label={tr('Nome distributore manuale')}
          placeholder={placeholder || tr('Scrivi il nome del distributore…')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
