import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { KeyRound, MoreHorizontal, Pencil, Plus, Power, Shield, Trash2, UserPlus, X } from 'lucide-react';
import { api, ApiError, can, type Permission, fieldErrorOf } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { fmtDateTime } from '../../context/PortalContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { Menu, MenuItem, Notice, Checkbox, Button, DataTable, Field, IconButton, Input, SearchInput, Select, SidePanel, Textarea, useDataTable, useFormSnapshot, useToast, useUnsavedChanges, type DataColumn, CardHeader, cardClass, LoadError, PageSkeleton } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { countClients, countContracts, countMandates } from '../../lib/format';
import { useFreshData } from '../../lib/useFreshData';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { channelLabel } from '../../components/records/StatusBadge';
import { AgentProfileFields, profileApiToForm, profileFormToApi, type AgentProfileFormValue } from '../../components/records/AgentProfileFields';

/**
 * Utenti, ruoli e permessi (Fase 32).
 * - Ogni dato identificativo dell'utente ha il suo campo; il nome mostrato si calcola da nome e cognome.
 * - I codici agente non stanno sulla scheda utente: dipendono dai mandati (nessuno, uno o più) e si gestiscono
 *   in Fornitori e agenzie → Mandati.
 * - Ogni utente ha un ruolo; i permessi dei ruoli si scelgono qui sotto (l'Amministratore li ha sempre tutti).
 */

interface AgentCode { mandateId: number; mandate: string; status: string; code: string; supplierName: string | null }
interface UserRow {
  id: number;
  email: string | null;
  username: string | null;
  fullName: string;
  role: string;
  roleId: number | null;
  roleName: string | null;
  nome: string | null; cognome: string | null; ragioneSociale: string | null; codiceFiscale: string | null; vatNumber: string | null;
  pec: string | null; phone: string | null; cellulare: string | null;
  birthDate: string | null; birthPlace: string | null; birthProv: string | null;
  indirizzoVia: string | null; indirizzoCiv: string | null; indirizzoCap: string | null; indirizzoComune: string | null; indirizzoProv: string | null;
  iban: string | null; enasarco: string | null; notes: string | null;
  agentFigure?: string | null; subjectType?: string | null; hasVat?: boolean | null; taxRegime?: string | null;
  sdi?: string | null; ateco?: string | null; mandateScope?: string | null; reaNumber?: string | null;
  reaProv?: string | null; sciaDate?: string | null; hasCollaborators?: boolean | null; legalForm?: string | null;
  legalRep?: string | null; companyKind?: string | null; incaricoDate?: string | null; badgeNumber?: string | null;
  badgeExpiry?: string | null; incaricatoMode?: string | null; workMethods?: string[];
  missingFields?: string[];
  profileGraceUntil?: string | null;
  profileUnlocked?: boolean;
  ownClients: boolean;
  active: boolean;
  mustChangePassword: boolean;
  clients: number;
  contracts: number;
  mandates: number;
  lastPortalSync?: string | null;
  portalAccounts: number;
  agentCodes: AgentCode[];
}
interface PermissionDef { key: Permission; group: string; label: string }
/** `assignable`: chi guarda può dare questo ruolo e gestire chi ce l'ha (lo decide il server) */
interface RoleRow { id: number; slug: string; name: string; description: string | null; isSystem: boolean; permissions: Permission[]; users: number; assignable: boolean }

type UserCol = 'user' | 'role' | 'codes' | 'portfolio' | 'portal' | 'status' | 'actions';

type UserForm = AgentProfileFormValue & { notes: string; username: string; roleId: string; password: string; ownClients: boolean; profileUnlocked: boolean };

function tempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => chars[n % chars.length]).join('');
}

function formOf(u: UserRow | null, defaultRoleId: string): UserForm {
  return {
    ...profileApiToForm((u ?? {}) as unknown as Record<string, unknown>),
    notes: u?.notes || '',
    username: u?.username || '',
    roleId: u?.roleId ? String(u.roleId) : defaultRoleId,
    password: u ? '' : tempPassword(),
    ownClients: u ? u.ownClients : defaultRoleId !== '',
    profileUnlocked: Boolean(u?.profileUnlocked)
  };
}

/** Pannello di creazione/modifica di un utente. */
function UserPanel({ user, roles, isAdmin, onClose, onSaved }: { user: UserRow | null; roles: RoleRow[]; isAdmin: boolean; onClose: () => void; onSaved: (msg: string, created?: { username: string; password: string; agent: boolean }) => void }) {
  const confirm = useConfirm();
  /** Vuoto se chi crea non può dare il ruolo Agente: per un utente nuovo il ruolo va allora scelto a mano */
  const agentRoleId = String(roles.find((r) => r.slug === 'agent')?.id || '');
  const [f, setF] = useState<UserForm>(() => formOf(user, agentRoleId || (user ? String(roles[0]?.id || '') : '')));
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const snap = useFormSnapshot(`user-${user?.id ?? 'new'}`, user ? f : { ...f, password: '' });
  const set = (k: keyof UserForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const errOf = (k: string) => (err?.field === k ? err.text : undefined);

  const close = async () => {
    if (snap.dirty && !(await confirm({ title: tr('Modifiche non salvate'), message: tr('Chiudendo il pannello i dati scritti vanno persi.'), confirmLabel: tr('Chiudi senza salvare'), danger: true }))) return;
    snap.markSaved();
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const body: Record<string, unknown> = {
      ...profileFormToApi(f),
      notes: f.notes,
      username: f.username,
      roleId: Number(f.roleId),
      ownClients: f.ownClients,
      ...(isAdmin ? { profileUnlocked: f.profileUnlocked } : {})
    };
    if (!user) body.password = f.password;
    try {
      await api(user ? `/api/users/${user.id}` : '/api/users', { method: user ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      snap.markSaved();
      onSaved(user ? tr('Scheda utente salvata.') : '', user ? undefined : { username: f.username, password: f.password, agent: f.roleId === agentRoleId });
    } catch (e2) {
      const field = e2 instanceof ApiError ? (e2.data.field as string | undefined) : undefined;
      setErr({ field, text: (e2 as Error).message });
    } finally { setBusy(false); }
  };

  return (
    <SidePanel
      open
      width="max-w-2xl"
      title={user ? tr('Scheda di {{fullName}}', { fullName: user.fullName }) : tr('Nuovo utente')}
      subtitle={user ? [user.roleName, countClients(user.clients ?? 0), countMandates(user.mandates ?? 0)].filter(Boolean).join(' · ') : undefined}
      onClose={close}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={close}>{tr('Annulla')}</Button>
          <Button type="submit" form="user-form" variant="primary" loading={busy} disabled={user ? !snap.dirty : false}>{user ? tr('Salva') : tr('Crea utente')}</Button>
        </div>
      }
    >
      <form id="user-form" onSubmit={save} className="space-y-5 text-xs">
        {err && !err.field && <Notice tone="error">{err.text}</Notice>}
        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Accesso')}</legend>
          <Field label={tr('Nome utente (per l\'accesso) *')} error={errOf('username')}>
            <Input required pattern="[a-zA-Z0-9._\-]{3,40}" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} className="font-mono" />
          </Field>
          <Field label={tr('Ruolo *')} error={errOf('roleId')} hint={roles.find((r) => String(r.id) === f.roleId)?.description || undefined}>
            <Select required value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value, ownClients: user ? f.ownClients || e.target.value === agentRoleId : e.target.value === agentRoleId })}>
              {!user && !agentRoleId && <option value="">{tr('— scegli —')}</option>}
              {roles.map((r) => <option key={r.id} value={r.id}>{r.isSystem ? tr(r.name) : r.name}</option>)}
            </Select>
          </Field>
          {!user && (
            <>
              <Field label={tr('Nome')} error={errOf('nome')}><Input value={f.nome} onChange={set('nome')} /></Field>
              <Field label={tr('Cognome')} error={errOf('cognome')}><Input value={f.cognome} onChange={set('cognome')} /></Field>
            </>
          )}
          {!user && (
            <Field label={tr('Password provvisoria *')} error={errOf('password')} hint={tr('Da cambiare al primo accesso')}>
              <Input required minLength={8} value={f.password} onChange={set('password')} className="font-mono" />
            </Field>
          )}
          <Field label={tr('Email (facoltativa, vale anche per l\'accesso)')} error={errOf('email')}>
            <Input type="email" value={f.email} onChange={set('email')} />
          </Field>
          <Checkbox checked={f.ownClients} onChange={(e) => setF({ ...f, ownClients: e.target.checked })} className="items-start sm:col-span-2">
            <span>{tr('Segue clienti propri')}<span className="block text-muted">{tr('Vale con qualsiasi ruolo: anche un Amministratore può essere un agente.')}</span></span>
          </Checkbox>
          {isAdmin && (
            <Checkbox checked={f.profileUnlocked} onChange={(e) => setF({ ...f, profileUnlocked: e.target.checked })} className="items-start sm:col-span-2">
              <span>{tr('Può creare pratiche anche con profilo incompleto')}<span className="block text-muted">{tr('Permette all\'utente di creare pratiche e PDA anche se il profilo fiscale non è ancora completo.')}</span></span>
            </Checkbox>
          )}
        </fieldset>

        {/* Un utente nuovo ha solo l'accesso: il profilo fiscale lo completa lui, o si scrive poi nella sua scheda */}
        {!user && <p className="text-muted">{tr('Il profilo fiscale si completa dopo: lo fa l\'utente dal suo Profilo, oppure tu dalla sua scheda.')}</p>}
        {user && <AgentProfileFields
          value={f}
          onChange={(next) => setF({ ...f, ...next })}
          errOf={errOf}
          hideEmail
          idPrefix={`user-${user.id}`}
        />}

        <Field label={tr('Note')} error={errOf('notes')}><Textarea rows={2} value={f.notes} onChange={set('notes')} /></Field>

        {user && (
          <div className="space-y-1.5">
            <div className="font-semibold text-sm text-slate-800">{tr('Codici agente')}</div>
            {user.agentCodes.length ? (
              <ul className="divide-y divide-line border border-line rounded-md">
                {user.agentCodes.map((c, i) => (
                  <li key={i} className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span><span className="font-mono font-semibold">{c.code}</span>{c.supplierName ? ` · ${c.supplierName}` : ''}</span>
                    <span className="text-muted">{channelLabel(c.mandate)}{c.status !== 'ATTIVO' ? ` (${tr(c.status).toLowerCase()})` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-muted italic">{tr('Nessun codice agente{{v}}.', { v: user.mandates ? tr(' nei suoi mandati') : tr(' (nessun mandato)') })}</div>
            )}
            <Link to="/fornitori/mandati" className="inline-block font-medium text-brand tap-link hover:underline">{tr('Gestisci mandati e codici →')}</Link>
          </div>
        )}
      </form>
    </SidePanel>
  );
}

/** Ruoli e permessi: ogni ruolo è una scheda con i permessi da spuntare; chi non è Amministratore li consulta soltanto. */
function RolesSection({ roles, permissions, canEdit }: RolesData) {
  const toast = useToast();
  const confirm = useConfirm();
  const [drafts, setDrafts] = useState<Record<number, Set<Permission>>>({});
  const [newRole, setNewRole] = useState({ name: '', description: '' });
  const [roleErr, setRoleErr] = useState('');
  const groups = useMemo(() => [...new Set(permissions.map((p) => p.group))], [permissions]);
  const draftOf = (r: RoleRow) => drafts[r.id] || new Set(r.permissions);
  const changed = (r: RoleRow) => {
    const d = drafts[r.id];
    return Boolean(d) && (d.size !== r.permissions.length || r.permissions.some((p) => !d.has(p)));
  };
  useUnsavedChanges('roles', roles.some(changed) || newRole.name !== '' || newRole.description !== '');

  const toggle = (r: RoleRow, p: Permission) => {
    const next = new Set(draftOf(r));
    if (next.has(p)) next.delete(p); else next.add(p);
    setDrafts({ ...drafts, [r.id]: next });
  };
  const save = async (r: RoleRow) => {
    try {
      await api(`/api/roles/${r.id}`, { method: 'PUT', body: JSON.stringify({ permissions: [...draftOf(r)] }) });
      const { [r.id]: _done, ...rest } = drafts;
      setDrafts(rest);
      toast.success(tr('Permessi del ruolo "{{name}}" salvati. Gli utenti con questo ruolo li hanno dal prossimo caricamento della pagina.', { name: r.name }));
    } catch (e) { toast.error((e as Error).message); }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setRoleErr('');
    try {
      await api('/api/roles', { method: 'POST', body: JSON.stringify({ ...newRole, permissions: [] }) });
      setNewRole({ name: '', description: '' });
      toast.success(tr('Ruolo creato: scegli i suoi permessi.'));
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      if (fe.field === 'name') setRoleErr(fe.text); else toast.error(fe.text);
    }
  };
  const remove = async (r: RoleRow) => {
    if (!(await confirm({ title: tr('Eliminare il ruolo?'), message: tr('Il ruolo "{{name}}" verrà eliminato.', { name: r.name }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/roles/${r.id}`, { method: 'DELETE' });
      toast.success(tr('Ruolo eliminato.'));
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="space-y-4">
      <div className="grid xl:grid-cols-3 lg:grid-cols-2 gap-4">
        {roles.map((r) => {
          const isAdmin = r.slug === 'admin' && r.isSystem;
          const locked = isAdmin || !canEdit;
          const d = draftOf(r);
          return (
            <div key={r.id} className={cardClass}>
              <CardHeader level={3}
                title={r.isSystem ? tr(r.name) : r.name}
                count={`${r.users} ${r.users === 1 ? tr('utente') : tr('utenti')}`}
                info={r.description}
                actions={canEdit && !r.isSystem && <IconButton onClick={() => remove(r)} label={tr('Elimina il ruolo {{name}}', { name: r.name })} outlined danger><Trash2 className="w-3.5 h-3.5 text-rose-700" /></IconButton>}
              />
              <div className="p-4 space-y-3 text-xs">
                {groups.map((g) => (
                  <fieldset key={g} className="space-y-1">
                    <legend className="font-semibold text-slate-600">{tr(g)}</legend>
                    {permissions.filter((p) => p.group === g).map((p) => (
                      <Checkbox key={p.key} checked={isAdmin || d.has(p.key)} disabled={locked} onChange={() => toggle(r, p.key)} className={`items-start ${locked ? 'text-muted' : ''}`}>
                        <span>{p.label}</span>
                      </Checkbox>
                    ))}
                  </fieldset>
                ))}
                {!locked && (
                  <div className="flex justify-end">
                    <Button size="sm" variant="primary" disabled={!changed(r)} onClick={() => save(r)}>{tr('Salva permessi')}</Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {canEdit && (
          <form onSubmit={create} className="bg-white rounded-lg border border-dashed border-field p-4 space-y-3 text-xs">
            <div className="font-semibold text-sm text-slate-800 flex items-center gap-1.5"><Plus className="w-4 h-4 text-sky-700" /> {tr('Nuovo ruolo')}</div>
            <Field label={tr('Nome *')} error={roleErr}><Input required minLength={2} maxLength={60} value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} placeholder={tr('Es. Capo area')} /></Field>
            <Field label={tr('Descrizione')}><Input value={newRole.description} onChange={(e) => setNewRole({ ...newRole, description: e.target.value })} /></Field>
            <Button type="submit" variant="primary" size="sm">{tr('Crea ruolo')}</Button>
          </form>
        )}
      </div>
    </div>
  );
}

interface RolesData { roles: RoleRow[]; permissions: PermissionDef[]; canEdit: boolean }

/** Impostazioni → Utenti → Ruoli e permessi. */
export function RolesPage() {
  const { hasPortals } = usePortal();
  const [data, setData] = useState<RolesData | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    api<RolesData>('/api/roles').then((r) => { setData(r); setError(''); }).catch((e) => setError((e as Error).message));
  };
  useFreshData(load);
  const failed = error && <LoadError message={error} onRetry={load} />;
  if (!data) return failed || <PageSkeleton />;
  return (
    <div className="space-y-3">
      {failed}
      <p className="text-xs text-muted">{hasPortals ? tr('Senza permessi un ruolo vede e gestisce solo i propri clienti, mandati e collegamenti al portale. L\'Amministratore li ha sempre tutti.') : tr('Senza permessi un ruolo vede e gestisce solo i propri clienti e mandati. L\'Amministratore li ha sempre tutti.')}</p>
      {!data.canEdit && <Notice>{tr('Puoi consultare i ruoli ma non cambiarli: solo un Amministratore li crea, li modifica e li elimina.')}</Notice>}
      <RolesSection roles={data.roles} permissions={data.permissions} canEdit={data.canEdit} />
    </div>
  );
}

/** Impostazioni → Utenti → Elenco degli utenti. */
export function UsersAdminPage() {
  const { hasPortals } = usePortal();
  const confirm = useConfirm();
  const { user: me } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [panel, setPanel] = useState<{ user: UserRow | null } | null>(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');
  /** Utente disattivato con clienti ancora assegnati: l'avviso porta a Passaggio clienti */
  const [orphanOf, setOrphanOf] = useState<number | null>(null);
  const [err, setErr] = useState('');
  /** A parte dagli esiti: non deve togliere la password provvisoria, che si vede una volta sola */
  const [loadError, setLoadError] = useState('');

  const load = async () => {
    try {
      const [u, r] = await Promise.all([api<{ users: UserRow[] }>('/api/users'), api<{ roles: RoleRow[] }>('/api/roles')]);
      setUsers(u.users);
      setRoles(r.roles);
      setLoadError('');
    } catch (e) { setLoadError((e as Error).message); }
  };
  useFreshData(() => void load());

  // Da «Crea l'agente» dei primi passi: il pannello si apre quando ci sono i ruoli, da cui prende quello proposto
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('nuovo') !== '1' || !roles.length) return;
    setPanel({ user: null });
    setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('nuovo'); return next; }, { replace: true });
  }, [searchParams, setSearchParams, roles]);

  /** Utente appena creato: cosa consegnargli */
  const [handover, setHandover] = useState<{ username: string; password: string; agent: boolean } | null>(null);
  const flash = (m: string, isErr = false) => { setHandover(null); setMsg(isErr ? '' : m); setErr(isErr ? m : ''); setOrphanOf(null); };

  const filtered = useMemo(() => {
    const n = search.trim().toLowerCase();
    return users.filter((u) =>
      !n || `${u.fullName} ${u.username || ''} ${u.email || ''} ${u.codiceFiscale || ''} ${u.vatNumber || ''} ${u.agentCodes.map((c) => c.code).join(' ')}`.toLowerCase().includes(n)
    );
  }, [users, search]);

  const patch = async (u: UserRow, body: Record<string, unknown>, okMsg: string) => {
    try {
      const r = await api<{ orphanClients?: number }>(`/api/users/${u.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      flash(r.orphanClients
        ? tr('{{okMsg}} Attenzione: ha ancora {{orphanClients}} clienti assegnati, visibili solo a chi vede tutti i clienti.', { okMsg, orphanClients: r.orphanClients })
        : okMsg);
      if (r.orphanClients) setOrphanOf(u.id);
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const resetPassword = async (u: UserRow) => {
    const pwd = tempPassword();
    if (!(await confirm(tr('Generare una nuova password provvisoria per {{fullName}}? Le sue sessioni aperte verranno chiuse.', { fullName: u.fullName })))) return;
    await patch(u, { newPassword: pwd }, tr('Nuova password provvisoria per {{username}}: {{pwd}} (da cambiare al primo accesso).', { username: u.username, pwd }));
  };


  const removeUser = async (u: UserRow) => {
    if (!(await confirm({ title: tr('Eliminare l\'utente {{fullName}}?', { fullName: u.fullName }), message: hasPortals ? tr('Vengono eliminati anche i suoi mandati, i loro documenti e il collegamento al portale. Con clienti o pratiche ancora suoi non si elimina: prima passali a un altro utente.') : tr('Vengono eliminati anche i suoi mandati, i loro documenti e i suoi accessi salvati. Con clienti o pratiche ancora suoi non si elimina: prima passali a un altro utente.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/users/${u.id}`, { method: 'DELETE' });
      flash(tr('Utente eliminato.'));
    } catch (e2) {
      flash((e2 as Error).message, true);
      if (u.clients) setOrphanOf(u.id);
    }
  };

  /** Come sul server: un utente senza ruolo non ha permessi, quindi lo gestisce chiunque gestisca gli utenti */
  const manageable = (u: UserRow) => !u.roleId || Boolean(roles.find((r) => r.id === u.roleId)?.assignable);
  /** Ruoli da proporre: quelli che si possono dare, più quello attuale */
  const rolesFor = (u: UserRow | null) => roles.filter((r) => r.assignable || r.id === u?.roleId);
  const roleName = (u: UserRow) => { const r = roles.find((x) => x.id === u.roleId); return r && (r.isSystem ? tr(r.name) : r.name); };

  // Tabella unica (lotto v13): chiave 'users' mantenuta per colonne e ordinamento salvati
  const columns: DataColumn<UserRow, UserCol>[] = [
    {
      key: 'user', label: tr('Utente'), required: true, primary: true, sortValue: (u) => u.fullName,
      render: (u) => (
        // Nomi, utenze ed email lunghi vanno a capo anche dentro la parola: la tabella non deve allargarsi
        <div className="min-w-24 xl:min-w-32 [overflow-wrap:anywhere]">
          {manageable(u)
            ? <Button variant="link" onClick={() => setPanel({ user: u })} className="text-slate-900 hover:text-brand text-left">{u.fullName}</Button>
            : <span className="font-medium text-slate-900">{u.fullName}</span>}
          <div className="text-xs text-muted font-mono">{u.username}{u.codiceFiscale ? ` · ${u.codiceFiscale}` : ''}</div>
          {u.email && <div className="text-xs text-muted">{u.email}</div>}
        </div>
      )
    },
    {
      key: 'role', label: tr('Ruolo'), sortValue: (u) => u.roleName || '',
      render: (u) => (
        <div className="inline-flex items-center gap-1 max-w-full">
          <Shield className="hidden 2xl:block w-3.5 h-3.5 shrink-0 text-sky-700" />
          {/* Larghezza fissa: un ruolo dal nome lungo non allarga la tabella, per intero è nel suggerimento */}
          <Select value={u.roleId ?? ''} title={roleName(u)} disabled={u.id === me?.id || !manageable(u)} aria-label={tr('Ruolo di {{fullName}}', { fullName: u.fullName })} onChange={(e) => patch(u, { roleId: Number(e.target.value) }, tr('Ruolo di {{fullName}} aggiornato.', { fullName: u.fullName }))} className="w-32 max-md:w-52 xl:w-36 2xl:w-52 max-w-full py-1 text-ellipsis">
            {rolesFor(u).map((r) => <option key={r.id} value={r.id}>{r.isSystem ? tr(r.name) : r.name}</option>)}
          </Select>
        </div>
      )
    },
    {
      key: 'codes', label: tr('Codici agente'), className: 'text-slate-600', sortValue: (u) => u.agentCodes.map((c) => c.code).join(' '),
      render: (u) => (u.agentCodes.length
        ? <span className="inline-block min-w-20 font-mono [overflow-wrap:anywhere]">{u.agentCodes.map((c) => (c.supplierName ? `${c.code} (${c.supplierName})` : c.code)).join(', ')}</span>
        : <span className="text-muted">{u.mandates ? tr('nessuno') : tr('nessun mandato')}</span>)
    },
    { key: 'portfolio', label: tr('Portafoglio'), className: 'text-slate-600', sortValue: (u) => u.clients ?? 0, render: (u) => [countClients(u.clients ?? 0), countContracts(u.contracts ?? 0), countMandates(u.mandates ?? 0)].join(', ') },
    // Nascosta all'inizio: con i pulsanti della riga la tabella sta nello schermo senza scorrere di lato
    ...(hasPortals ? [{ key: 'portal' as const, label: tr('Portale'), defaultVisible: false, className: 'text-slate-600', sortValue: (u: UserRow) => u.lastPortalSync || '', render: (u: UserRow) => (u.portalAccounts ? tr('collegato · {{lastPortalSync}}', { lastPortalSync: fmtDateTime(u.lastPortalSync) }) : '—') }] : []),
    {
      key: 'status', label: tr('Stato'), sortValue: (u) => (u.active ? 0 : 1),
      render: (u) => (
        <div className="space-y-0.5">
          <span className={`px-2 py-0.5 rounded font-semibold ${u.active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{u.active ? tr('Attivo') : tr('Disattivato')}</span>
          {u.mustChangePassword && <div className="text-xs text-amber-700">{tr('password provvisoria')}</div>}
          {u.profileUnlocked ? (
            <div><span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-sky-100 text-sky-800">{tr('Deroga attiva')}</span></div>
          ) : u.missingFields && u.missingFields.length > 0 && (u.ownClients || u.role === 'agent') ? (
            <div><span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-800">{tr('Profilo incompleto')}</span></div>
          ) : u.agentFigure ? (
            <div><span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-700">{tr('Profilo completo')}</span></div>
          ) : null}
        </div>
      )
    }
  ];
  // A parte dalle colonne: se la tabella è più larga del riquadro (colonna Portale accesa) i comandi restano fissi a destra
  const actions = (u: UserRow) => !manageable(u) ? <span className="text-muted whitespace-normal">{tr('Non gestibile con il tuo ruolo')}</span> : (
    <div className="flex flex-wrap xl:flex-nowrap justify-end gap-1">
      <Button onClick={() => setPanel({ user: u })} size="xs"><Pencil className="w-3 h-3" /> {tr('Scheda')}</Button>
      <Menu label={tr('Altre azioni per {{label}}', { label: u.fullName })} size="xs" trigger={<MoreHorizontal className="w-4 h-4" aria-hidden="true" />}>
        {(u.id === me?.id || can(me, 'clients.all')) && <MenuItem onClick={() => void resetPassword(u)} icon={<KeyRound className="w-4 h-4" aria-hidden="true" />}>{tr('Reset password')}</MenuItem>}
        {u.id !== me?.id && (
          <MenuItem onClick={() => void patch(u, { active: !u.active }, u.active ? tr('Utente disattivato.') : tr('Utente riattivato.'))} icon={<Power className="w-4 h-4" aria-hidden="true" />}>
            {u.active ? tr('Disattiva') : tr('Riattiva')}
          </MenuItem>
        )}
        {u.id !== me?.id && <MenuItem danger onClick={() => void removeUser(u)} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina')}</MenuItem>}
      </Menu>
    </div>
  );
  const table = useDataTable({ rows: filtered, columns, rowKey: (u) => u.id, persistKey: 'users', defaultSort: { key: 'status' } });

  return (
    <div className="space-y-5">
      {/* Resta in vista scorrendo: contiene la password provvisoria da comunicare */}
      {(msg || err) && (
        <Notice role="status" tone={err ? 'error' : 'success'} className="sticky z-20 shadow-sm flex items-start gap-3" style={{ top: 'calc(var(--topbar-h, 102px) + 0.5rem)' }}>
          <span className="flex-1 select-all">{err || msg}</span>
          {orphanOf != null && can(me, 'clients.assign') && can(me, 'clients.all') && <Link to={`/impostazioni/utenti?da=${orphanOf}#passaggio`} className="tap-link underline">{tr('Trasferisci i clienti')}</Link>}
          <IconButton label={tr('Chiudi')} onClick={() => flash('')}><X className="w-4 h-4" /></IconButton>
        </Notice>
      )}

      {handover && (
        <section role="status" className={`${cardClass} overflow-hidden border-emerald-300`}>
          <CardHeader level={3} title={tr('Utente creato: cosa consegnargli')} actions={<IconButton label={tr('Chiudi')} onClick={() => setHandover(null)}><X className="w-4 h-4" /></IconButton>} />
          <div className="p-4 space-y-3 text-xs">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 select-text">
              <dt className="text-muted">{tr('Indirizzo')}</dt><dd className="font-mono">{location.origin}{['localhost', '127.0.0.1'].includes(location.hostname) && <span className="font-sans text-muted"> · {tr('da un altro PC metti l\'indirizzo IP di questo al posto di localhost')}</span>}</dd>
              <dt className="text-muted">{tr('Nome utente')}</dt><dd className="font-mono font-semibold">{handover.username}</dd>
              <dt className="text-muted">{tr('Password provvisoria')}</dt><dd className="font-mono font-semibold">{handover.password}</dd>
            </dl>
            <p>{handover.agent
              ? tr('Al primo accesso sceglierà la sua password. Poi troverà i Primi passi: i suoi dati, il mandato, il primo cliente, la prima fornitura e la prima pratica.')
              : tr('Al primo accesso sceglierà la sua password.')} {tr('La password non si potrà più rivedere: al bisogno se ne genera un\'altra.')}</p>
            <Link to="/primi-passi" className="font-medium text-brand tap-link hover:underline">{tr('Segui a che punto è in Primi passi')}</Link>
          </div>
        </section>
      )}

      {loadError && <LoadError message={loadError} onRetry={() => void load()} />}

          <div className={`${cardClass} overflow-hidden`}>
            <CardHeader level={3}
              title={tr('Utenti del gestionale')}
              info={hasPortals ? tr('Cosa vede e può fare un utente dipende dal ruolo. I codici agente si inseriscono in Fornitori e agenzie → Mandati; il portale lo collega ciascun agente.') : tr('Cosa vede e può fare un utente dipende dal ruolo. I codici agente si inseriscono in Fornitori e agenzie → Mandati.')}
              actions={
                <>
                  <SearchInput label={tr('Cerca per nome, nome utente, C.F., codice…')} className="w-72 max-w-full" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Cerca per nome, nome utente, C.F., codice…')} />
                  <ColumnPicker cols={table.cols} />
                  <Button onClick={() => setPanel({ user: null })} variant="primary"><UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo utente')}</Button>
                </>
              }
            />
            <DataTable table={table} rowActions={actions} caption={tr('Utenti')} rowClassName={(u) => (u.active ? '' : 'opacity-60')} />
          </div>


      {panel && roles.length > 0 && (
        <UserPanel
          key={panel.user?.id ?? 'new'}
          user={panel.user}
          roles={rolesFor(panel.user)}
          isAdmin={me?.role === 'admin'}
          onClose={() => setPanel(null)}
          onSaved={(m, created) => { setPanel(null); flash(created ? '' : m); setHandover(created ?? null); }}
        />
      )}
    </div>
  );
}
