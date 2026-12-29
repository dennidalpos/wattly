import { tr } from '../../i18n';

/** Le parti del file di un modulo, con gli stessi nomi in «Esporta» e in «Importa». */
export type GroupId = 'regole' | 'documenti' | 'impostazioni' | 'pratiche' | 'accesso';
export const MODULE_GROUPS: Record<GroupId, string> = {
  regole: tr('Regole e fornitori'), documenti: tr('CTE e documenti'), impostazioni: tr('Impostazioni e piani'), pratiche: tr('Pratiche lette dal portale'), accesso: tr('Il mio accesso al portale')
};
export const MODULE_COUNTS: Record<string, string> = {
  suppliers: tr('Fornitori'), agencyRules: tr('Regole per agenzia'), zones: tr('Zone'), logos: tr('Loghi'), documents: tr('Documenti'), portals: tr('Portali'), plans: tr('Voci dei piani'), rows: tr('Righe'), accounts: tr('Accessi')
};
