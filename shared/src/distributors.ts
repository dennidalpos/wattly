/**
 * Elenco curato dei principali distributori italiani di energia elettrica e gas naturale.
 * Usato nel menu a tendina con possibilità di inserimento manuale («Altro»).
 */
export const LUCE_DISTRIBUTORS = [
  'e-distribuzione',
  'Areti',
  'Unareti',
  'Ireti',
  'Inrete Distribuzione Energia',
  'Megareti',
  'V-Reti',
  'AcegasApsAmga',
  'Edyna',
  'Set Distribuzione',
  'Deval',
  'ASM Terni',
  'LD Reti',
  'RetiPiù',
  'Azienda Energetica Municipale',
  'Seci Energia / Rete'
] as const;

export const GAS_DISTRIBUTORS = [
  'Italgas Reti',
  '2i Rete Gas',
  'Unareti',
  'Ireti',
  'Inrete Distribuzione Energia',
  'AcegasApsAmga',
  'Toscana Energia',
  'Centria',
  'Erogasmet',
  'RetiPiù',
  'Lereti',
  'AS Retigas',
  'Tea Sei',
  'Medea',
  'Edyna',
  'AP Reti Gas',
  'LD Reti',
  'Megareti',
  'V-Reti',
  'G6 Rete Gas'
] as const;

export const ALL_DISTRIBUTORS = [...new Set([...LUCE_DISTRIBUTORS, ...GAS_DISTRIBUTORS])].sort((a, b) => a.localeCompare(b, 'it'));

export function distributorsForCommodity(commodity?: string | null): readonly string[] {
  if (commodity === 'LUCE') return LUCE_DISTRIBUTORS;
  if (commodity === 'GAS') return GAS_DISTRIBUTORS;
  return ALL_DISTRIBUTORS;
}

export function isKnownDistributor(value: string | null | undefined, commodity?: string | null): boolean {
  if (!value?.trim()) return false;
  const needle = value.trim().toLowerCase();
  return distributorsForCommodity(commodity).some((d) => d.toLowerCase() === needle);
}

export { POD_DISTRIBUTOR_PREFIX, distributorFromPod } from './validators.js';
