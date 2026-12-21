import type { PdaData } from '../pda-types.js';

/* Condizioni e valori usati dai modelli di più fornitori. */

export const not = (k: string) => (d: PdaData) => !d[k];
export const titolo = (prefix: 'luce' | 'gas', val: string) => (d: PdaData) => d[`${prefix}Titolo`] === val;
export const offertaUnica = (d: PdaData) => [d.offertaLuce, d.offertaGas].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' + ');

export const usoGas = (d: PdaData): 'C1' | 'C2' | 'C3' | undefined => {
  const risc = Boolean(d.gasUsoRisc);
  const cott = Boolean(d.gasUsoCottAcqua);
  if (risc && cott) return 'C3';
  if (risc) return 'C1';
  if (cott) return 'C2';
  return undefined;
};

/** Uso della fornitura (luceUso / gasUso) fra quelli indicati. */
export const uso = (prefix: 'luce' | 'gas', ...vals: string[]) => (d: PdaData) => vals.includes(String(d[`${prefix}Uso`] || ''));

/** Titolo sull'immobile per i moduli che ne chiedono uno solo: vuoto se manca su una delle forniture o se non coincide. */
export const titoloUnico = (d: PdaData): string => {
  const v = [...(d.haLuce ? [d.luceTitolo] : []), ...(d.haGas ? [d.gasTitolo] : [])];
  return v.length && v.every((x) => x === v[0]) ? String(v[0] || '') : '';
};

/** "COMUNE (PR)" dell'indirizzo indicato: res, luce, gas, forn. */
export const comuneProv = (prefix: string) => (d: PdaData) => [d[`${prefix}Comune`], d[`${prefix}Prov`] ? `(${d[`${prefix}Prov`]})` : ''].filter(Boolean).join(' ');

/** Codice della fornitura a cui si riferisce l'indirizzo unico del modulo: entrambi se luce e gas sono allo stesso indirizzo. */
export const fornCodici = (d: PdaData) => (['luce', 'gas'] as const)
  .filter((k) => d.fornIndirizzoCompleto && d[`${k}IndirizzoCompleto`] === d.fornIndirizzoCompleto)
  .map((k) => (k === 'luce' ? d.pod : d.pdr)).filter(Boolean).join(' - ');

/** Il codice fiscale dice se la persona è nata all'estero (codice del comune con la Z): altrimenti è nata in Italia. */
export const natoInItalia = (cf: unknown): boolean => /^[A-Z]{6}.{5}[A-Y].{3}[A-Z]$/.test(String(cf || '').toUpperCase());

export const usoGasLabel = (d: PdaData): string => {
  const parts: string[] = [];
  if (d.gasUsoRisc) parts.push('RISCALDAMENTO');
  if (d.gasUsoCottura) parts.push('COTTURA');
  if (d.gasUsoAcqua) parts.push('ACQUA CALDA');
  if (d.gasUsoCottAcqua && !d.gasUsoCottura && !d.gasUsoAcqua) parts.push('COTTURA E/O ACQUA CALDA');
  if (d.gasUsoTec) parts.push('TECNOLOGICO');
  return parts.join(' + ');
};
