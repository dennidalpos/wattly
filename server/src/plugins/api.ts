/**
 * What a module can take from the running program: in a module, `import { sqlite, validateCF } from 'wattly'`. `loader.ts` makes that name
 * lead here, to the same database connection and the same functions, from the sources and from the compiled program.
 * Modules live outside this repository: a name may be added here, never removed or changed in what it does. A module that needs a new one
 * says which Wattly version it requires.
 */
import { portalGroup as groupOf, type PortalGroup } from '../../../shared/src/portal-rows.js';
export { default as ExcelJS } from 'exceljs';

// Database and data folders
export { DATA_DIR, inTransaction, MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } from '../db/connection.js';

// PDA templates: conditions and values used by several suppliers
export * from '../pda/templates/common.js';

// Checks and formats shared with the pages
export {
  cleanCompanyName, hasCompanyForm, normIt, ownerFromBusinessName, validateCF, validateIBAN, validatePDR, validatePIVA, validatePOD
} from '../../../shared/src/validators.js';
export { findComuneByName, getComuniList } from '../../../shared/src/comuni-belfiore.js';
export { localDay, localDayOf } from '../../../shared/src/local-day.js';
export { isPayRow } from '../../../shared/src/portal-rows.js';
/** Ai moduli lo storno arriva come KO: è lo stato che danno alla pratica, e il database segna da sé la provvigione stornata. */
export const portalGroup = (state: string | null | undefined): Exclude<PortalGroup, 'storno'> | null => {
  const group = groupOf(state);
  return group === 'storno' ? 'ko' : group;
};

// Clients, documents, suppliers and their affiliations
export { sameAddress } from '../services/clients/address.js';
export { computeOfferStatus } from '../services/documents/offer-status.js';
export { zoneCondition } from '../services/suppliers/affiliations.js';
export { ensurePortalMandate } from '../services/suppliers/mandates.js';
export { portalLogoIsOld, saveSupplierLogo, wantsPortalLogo } from '../services/suppliers/supplier-logos.js';

// Portals: accounts, passwords, permissions of the user
export { getAccount, getPortal, lastRun, listPortals, loginSite } from '../services/portals/portal-accounts.js';
export { decryptSecret } from '../services/system/secrets.js';
export { permissionsOfRole } from '../services/system/permissions.js';
export { LOGO_DATA_URL_RE, LOGO_MAX_BYTES } from '../services/system/settings.js';
/** Error whose text reaches the user: first the status, then the text. */
export { HttpError } from '../middleware/auth.js';

// Types only
export type * from './types.js';
export type { PdaData, PdaFieldSpec, PdaSource, PdaTemplate } from '../pda/pda-types.js';
export type { PortalAccountRow, PortalRow } from '../services/portals/portal-accounts.js';
export type { RuleIssue } from '../../../shared/src/supplier-rules-engine.js';
