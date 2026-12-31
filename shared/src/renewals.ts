/**
 * Forniture già rinnovate: la pratica vecchia, ancora ATTIVO o SCADUTO, non va più ricontattata.
 * Si nasconde e basta: stato e provvigioni restano. Nel dubbio resta visibile.
 */
import { cmp, signed } from './client-journey.js';

type Row = Record<string, any>;

const live = (c: Row) => c.status === 'ATTIVO' || c.status === 'SCADUTO';
const typesOf = (commodity: string) => (commodity === 'DUAL' ? ['LUCE', 'GAS'] : [commodity]);
const covers = (commodity: string, type: string) => commodity === type || commodity === 'DUAL';

/** Pratiche e utenze di UN cliente → id delle pratiche sostituite da una più recente sulla stessa fornitura. */
export function renewedContracts(contracts: Row[], supplyPoints: Row[]): number[] {
  const replaces = (next: Row, old: Row) => {
    const types = typesOf(old.commodity);
    // Di una DUAL rinnovata a metà l'altra metà va ancora ricontattata
    if (!types.every((t) => covers(next.commodity, t))) return false;
    if (old.supplyPointId && next.supplyPointId) return old.supplyPointId === next.supplyPointId;
    // Senza POD/PDR due pratiche firmate insieme sono due forniture, non un rinnovo
    if (signed(next) === signed(old)) return false;
    // Senza POD/PDR si va per luce o gas, solo se la fornitura di quel tipo non può che essere una
    return types.every((t) => {
      const points = supplyPoints.filter((p) => covers(p.commodity, t)).length;
      if (points) return points === 1;
      return contracts.filter((c) => c !== next && live(c) && covers(c.commodity, t)).length === 1;
    });
  };
  // Vale dalla firma: una bozza o un KO non rinnovano niente
  const renewals = contracts.filter((c) => c.status !== 'BOZZA' && c.status !== 'KO' && signed(c));
  return contracts.filter((old) => live(old) && renewals.some((next) => cmp(next, old) > 0 && replaces(next, old))).map((c) => c.id);
}
