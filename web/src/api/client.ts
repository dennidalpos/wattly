import { lang, tr } from '../i18n';
export interface UserInfo {
  id: number;
  email: string | null;
  username: string | null;
  mustChangePassword: boolean;
  fullName: string;
  /** Profilo base allineato al ruolo: per decidere cosa mostrare usare `can(user, permesso)` */
  role: 'admin' | 'backoffice' | 'agent';
  roleId: number | null;
  roleName: string | null;
  permissions: Permission[];
  vatNumber: string | null;
  phone: string | null;
}

/** Permessi dei ruoli (stesso elenco del server, services/system/permissions.ts) */
export type Permission =
  | 'clients.all' | 'clients.assign' | 'mandates.manage' | 'modulistica.manage'
  | 'suppliers.manage' | 'settings.manage' | 'users.manage' | 'backup.manage' | 'audit.view';

/** Vero se il ruolo dell'utente concede il permesso. */
export function can(user: Pick<UserInfo, 'permissions'> | null | undefined, permission: Permission): boolean {
  return Boolean(user?.permissions?.includes(permission));
}

export class ApiError extends Error {
  status: number;
  /** Altri campi della risposta d'errore (es. duplicateClientId, code) */
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Evento della finestra dopo ogni salvataggio riuscito di clienti, utenze o pratiche (contatori del menu). */
export const DATA_CHANGED_EVENT = 'wattly:data-changed';
const CHANGES_DATA = /^\/api\/(clients|contracts|supply-points|io|settings|issues|map\/position)\b/;

/** Evento della finestra quando il server chiede prima il cambio password (es. pagina già aperta durante l'aggiornamento). */
export const PASSWORD_CHANGE_EVENT = 'wattly:password-change';

/** Evento della finestra quando una richiesta non arriva al server: spento, in riavvio o senza rete (vedi ServerNotice). */
export const SERVER_LOST_EVENT = 'wattly:server-lost';
/** Evento della finestra quando il server ha accettato di riavviarsi; `detail` è l'`instance` di quello che si chiude. */
export const RESTARTING_EVENT = 'wattly:restarting';

/** Identità del server che risponde adesso: cambia a ogni avvio. Null se non risponde. */
export async function serverInstance(): Promise<string | null> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return r.ok ? ((await r.json()) as { instance: string }).instance : null;
  } catch { return null; }
}

/** `fetch` che, se il server non risponde, lo dice con parole comprensibili invece di «Failed to fetch». */
export async function request(url: string, options: RequestInit): Promise<Response> {
  try { return await fetch(url, options); } catch (e) {
    if (!(e instanceof TypeError)) throw e; // richiesta annullata dalla pagina
    window.dispatchEvent(new Event(SERVER_LOST_EVENT));
    throw new Error(tr('Wattly non risponde: forse si sta riavviando. Riprova tra qualche secondo.'), { cause: e });
  }
}

/** Errore della risposta con il messaggio del server, se c'è. */
async function errorOf(res: Response, fallback: string): Promise<ApiError> {
  let msg = fallback;
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) || {};
    if (data?.error) msg = String(data.error);
  } catch { /* ignore */ }
  if (data.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event(PASSWORD_CHANGE_EVENT));
  return new ApiError(res.status, msg, data);
}

/** Portale o mandato scelto nella barra in alto, inviato con ogni richiesta: lo usa solo chi mostra pratiche, provvigioni e moduli. */
let dataScope = '';
export function setDataScope(scope: string): void { dataScope = scope; }
const baseHeaders = (isFormData: boolean): Record<string, string> => ({
  'X-Wattly-Lang': lang,
  ...(dataScope ? { 'X-Wattly-Scope': dataScope } : {}),
  ...(isFormData ? {} : { 'Content-Type': 'application/json' })
});

export async function api<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const headers = baseHeaders(isFormData);
  const res = await request(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...headers,
      ...(options.headers as Record<string, string> | undefined)
    }
  });
  if (!res.ok) throw await errorOf(res, tr('Errore {{status}}', { status: res.status }));
  if ((options.method || 'GET') !== 'GET' && CHANGES_DATA.test(url)) window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json() as Promise<T>;
  return res as unknown as T;
}

export async function apiDownloadBlob(url: string, options: RequestInit = {}, defaultFilename = 'download.bin'): Promise<void> {
  const isFormData = options.body instanceof FormData;
  const headers = baseHeaders(isFormData);
  const res = await request(url, {
    credentials: 'include',
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string> | undefined) }
  });
  if (!res.ok) throw await errorOf(res, tr('Errore download ({{status}})', { status: res.status }));
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  // `filename*` porta il nome completo di accenti; `filename` può avere "?" al loro posto
  const m = disp.match(/filename\*=UTF-8''([^;]+)/i) || disp.match(/filename="?([^";]+)"?/i);
  const filename = m ? decodeURIComponent(m[1]) : defaultFilename;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Errore da mostrare in un modulo: `field` è il campo indicato dal server, vuoto se riguarda tutto il modulo. */
export interface FieldError { field: string; text: string }
export function fieldErrorOf(ex: unknown): FieldError {
  const field = ex instanceof ApiError && typeof ex.data.field === 'string' ? ex.data.field : '';
  return { field, text: (ex as Error).message };
}
