import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { MandatePlansSection, type ManualPlansData } from '../../components/suppliers/MandatePlansSection';
import { LoadError, PageSkeleton } from '../../components/ui';

/** Provvigioni → Piani → Piani dei mandati: importi scritti a mano per i mandati senza dati dal portale. */
export function MandatePlansPage() {
  const [data, setData] = useState<ManualPlansData | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      setData(await api<ManualPlansData>('/api/commission-plans'));
      setError('');
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);
  if (error) return <LoadError message={error} onRetry={() => void load()} />;
  return data ? <MandatePlansSection data={data} onChanged={load} /> : <PageSkeleton />;
}
