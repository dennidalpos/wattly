import type { PdaData } from '../pda-types.js';

/* Condizioni e valori usati dai modelli di più fornitori. */

export const not = (k: string) => (d: PdaData) => !d[k];
export const titolo = (prefix: 'luce' | 'gas', val: string) => (d: PdaData) => d[`${prefix}Titolo`] === val;
export const offertaUnica = (d: PdaData) => [d.offertaLuce, d.offertaGas].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' + ');

export const usoGas = (d: PdaData): 'C1' | 'C2' | 'C3' | undefined => {
  const risc = Boolean(d.gasUsoRisc);
  const cott = Boolean(d.gasUsoCottura || d.gasUsoAcqua);
  if (risc && cott) return 'C3';
  if (risc) return 'C1';
  if (cott) return 'C2';
  return undefined;
};

export const usoGasLabel = (d: PdaData): string => {
  const parts: string[] = [];
  if (d.gasUsoRisc) parts.push('RISCALDAMENTO');
  if (d.gasUsoCottura) parts.push('COTTURA');
  if (d.gasUsoAcqua) parts.push('ACQUA CALDA');
  if (d.gasUsoTec) parts.push('TECNOLOGICO');
  return parts.join(' + ');
};
