import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, KeyRound, Pencil, Plus, RefreshCw, Search, Shield, Trash2, UserPlus } from 'lucide-react';
import { api, ApiError, type Permission } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { fmtDateTime } from '../context/PortalContext';
import { ColumnPicker } from '../components/ColumnPicker';
import { Button, DataTable, Field, Input, Select, SidePanel, Textarea, useDataTable, useFormSnapshot, useToast, type DataColumn } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
import { tr } from '../i18n';
import { channelLabel } from '../components/StatusBadge';

/**
 * Utenti, ruoli e permessi (Fase 32).
 * - Ogni dato identificativo dell'utente ha il suo campo; il nome mostrato si calcola da nome e cognome.
 * - I codici agente non stanno sulla scheda utente: dipendono dai mandati (nessuno, uno o più) e si gestiscono
 *   in Impostazioni → Mandati e agenzie.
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
interface RoleRow { id: number; slug: string; name: string; description: string | null; isSystem: boolean; permissions: Permission[]; users: number }

type UserCol = 'user' | 'role' | 'codes' | 'portfolio' | 'portal' | 'status' | 'actions';

const PROFILE_KEYS = [
  'nome', 'cognome', 'ragioneSociale', 'codiceFiscale', 'vatNumber', 'email', 'pec', 'phone', 'cellulare',
  'birthDate', 'birthPlace', 'birthProv', 'indirizzoVia', 'indirizzoCiv', 'indirizzoCap', 'indirizzoComune', 'indirizzoProv',
  'iban', 'enasarco', 'notes'
] as const;
type ProfileKey = (typeof PROFILE_KEYS)[number];
type UserForm = Record<ProfileKey, string> & { username: string; roleId: string; password: string };

function tempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => chars[n % chars.length]).join('');
}

function formOf(u: UserRow | null, defaultRoleId: string): UserForm {
  const f = { username: u?.username || '', roleId: u?.roleId ? String(u.roleId) : defaultRoleId, password: u ? '' : tempPassword() } as UserForm;
  for (const k of PROFILE_KEYS) f[k] = (u?.[k] as string | null) || '';
  return f;
}

/** Pannello di creazione/modifica di un utente. */
function UserPanel({ user, roles, onClose, onSaved }: { user: UserRow | null; roles: RoleRow[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const confirm = useConfirm();
  const agentRoleId = String(roles.find((r) => r.slug === 'agent')?.id || roles[0]?.id || '');
  const [f, setF] = useState<UserForm>(() => formOf(user, agentRoleId));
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
    const body: Record<string, unknown> = { username: f.username, roleId: Number(f.roleId) };
    for (const k of PROFILE_KEYS) body[k] = f[k];
    if (!user) body.password = f.password;
    try {
      await api(user ? `/api/users/${user.id}` : '/api/users', { method: user ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      snap.markSaved();
      onSaved(user ? tr('Scheda utente salvata.') : tr('Utente "{{username}}" creato. Password provvisoria: {{password}} (da cambiare al primo accesso).', { username: f.username, password: f.password }));
    } catch (e2) {
      const field = e2 instanceof ApiError ? (e2.data.field as string | undefined) : undefined;
      setErr({ field, text: (e2 as Error).message });
    } finally { setBusy(false); }
  };

  const txt = (k: ProfileKey, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, className = '') => (
    <Field label={label} error={errOf(k)} className={className}><Input value={f[k]} onChange={set(k)} {...extra} /></Field>
  );

  return (
    <SidePanel
      open
      width="max-w-2xl"
      title={user ? tr('Scheda di {{fullName}}', { fullName: user.fullName }) : tr('Nuovo utente')}
      subtitle={user ? tr('{{roleName}} · {{clients}} clienti · {{mandates}} mandati', { roleName: user.roleName || '', clients: user.clients, mandates: user.mandates }) : tr('Accesso al gestionale e dati anagrafici')}
      onClose={close}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={close}>{tr('Annulla')}</Button>
          <Button type="submit" form="user-form" variant="primary" loading={busy} disabled={user ? !snap.dirty : false}>{user ? tr('Salva') : tr('Crea utente')}</Button>
        </div>
      }
    >
      <form id="user-form" onSubmit={save} className="space-y-5 text-xs">
        {err && !err.field && <div role="alert" className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold">{err.text}</div>}
        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <legend className="font-bold text-sm text-slate-800 mb-2">{tr('Accesso')}</legend>
          <Field label={tr('Username (per l\'accesso) *')} error={errOf('username')}>
            <Input required pattern="[a-zA-Z0-9._\-]{3,40}" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} className="font-mono" />
          </Field>
          <Field label={tr('Ruolo *')} error={errOf('roleId')} hint={roles.find((r) => String(r.id) === f.roleId)?.description || undefined}>
            <Select value={f.roleId} onChange={set('roleId')}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.isSystem ? tr(r.name) : r.name}</option>)}
            </Select>
          </Field>
          {!user && (
            <Field label={tr('Password provvisoria *')} error={errOf('password')} hint={tr('Da cambiare al primo accesso')}>
              <Input required minLength={8} value={f.password} onChange={set('password')} className="font-mono" />
            </Field>
          )}
          {txt('email', tr('Email (facoltativa, vale anche per l\'accesso)'), { type: 'email' })}
        </fieldset>

        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <legend className="font-bold text-sm text-slate-800 mb-2">{tr('Anagrafica')}</legend>
          {txt('nome', tr('Nome'))}
          {txt('cognome', tr('Cognome'))}
          {txt('ragioneSociale', tr('Ragione sociale (se lavora come ditta o società)'), {}, 'sm:col-span-2')}
          {txt('codiceFiscale', tr('Codice fiscale'), { className: 'font-mono uppercase', maxLength: 16 })}
          {txt('vatNumber', tr('Partita IVA'), { className: 'font-mono', maxLength: 13 })}
          {txt('birthDate', tr('Data di nascita'), { type: 'date' })}
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            {txt('birthPlace', tr('Luogo di nascita'))}
            {txt('birthProv', tr('Prov.'), { maxLength: 2, className: 'uppercase' })}
          </div>
        </fieldset>

        <fieldset className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <legend className="font-bold text-sm text-slate-800 mb-2">{tr('Contatti')}</legend>
          {txt('cellulare', tr('Cellulare'), { type: 'tel' })}
          {txt('phone', tr('Telefono'), { type: 'tel' })}
          {txt('pec', 'PEC', { type: 'email' })}
        </fieldset>

        <fieldset className="grid grid-cols-2 sm:grid-cols-6 gap-3">
          <legend className="font-bold text-sm text-slate-800 mb-2">{tr('Indirizzo')}</legend>
          {txt('indirizzoVia', tr('Via / piazza'), {}, 'col-span-2 sm:col-span-4')}
          {txt('indirizzoCiv', tr('Civico'), {}, 'sm:col-span-2')}
          {txt('indirizzoCap', 'CAP', { inputMode: 'numeric', maxLength: 5 }, 'sm:col-span-1')}
          {txt('indirizzoComune', tr('Comune'), {}, 'sm:col-span-4')}
          {txt('indirizzoProv', tr('Prov.'), { maxLength: 2, className: 'uppercase' }, 'sm:col-span-1')}
        </fieldset>

        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <legend className="font-bold text-sm text-slate-800 mb-2">{tr('Altri dati')}</legend>
          {txt('iban', tr('IBAN (per le provvigioni)'), { className: 'font-mono uppercase' })}
          {txt('enasarco', tr('Posizione Enasarco'))}
          <Field label={tr('Note')} className="sm:col-span-2" error={errOf('notes')}><Textarea rows={2} value={f.notes} onChange={set('notes')} /></Field>
        </fieldset>

        {user && (
          <div className="space-y-1.5">
            <div className="font-bold text-sm text-slate-800">{tr('Codici agente')}</div>
            <p className="text-slate-500">{tr('Dipendono dai mandati: un agente può non averne, o averne uno per ogni mandato o fornitore.')}</p>
            {user.agentCodes.length ? (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {user.agentCodes.map((c, i) => (
                  <li key={i} className="px-2.5 py-1.5 flex justify-between gap-2">
                    <span><span className="font-mono font-bold">{c.code}</span>{c.supplierName ? ` · ${c.supplierName}` : ''}</span>
                    <span className="text-slate-500">{channelLabel(c.mandate)}{c.status !== 'ATTIVO' ? ` (${tr(c.status).toLowerCase()})` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-slate-500 italic">{tr('Nessun codice agente{{v}}.', { v: user.mandates ? tr(' nei suoi mandati') : tr(' (nessun mandato)') })}</div>
            )}
            <Link to="/impostazioni/mandati" className="inline-block font-semibold text-sky-800 hover:underline">{tr('Gestisci mandati e codici →')}</Link>
          </div>
        )}
      </form>
    </SidePanel>
  );
}

/** Ruoli e permessi: ogni ruolo è una scheda con i permessi da spuntare. */
function RolesSection({ roles, permissions, myRoleId, onChanged }: { roles: RoleRow[]; permissions: PermissionDef[]; myRoleId: number | null; onChanged: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [drafts, setDrafts] = useState<Record<number, Set<Permission>>>({});
  const [newRole, setNewRole] = useState({ name: '', description: '' });
  const groups = useMemo(() => [...new Set(permissions.map((p) => p.group))], [permissions]);
  const draftOf = (r: RoleRow) => drafts[r.id] || new Set(r.permissions);
  const changed = (r: RoleRow) => {
    const d = drafts[r.id];
    return Boolean(d) && (d.size !== r.permissions.length || r.permissions.some((p) => !d.has(p)));
  };
  useFormSnapshot('roles', Object.fromEntries(Object.entries(drafts).map(([k, v]) => [k, [...v].sort()])), { enabled: Object.keys(drafts).length > 0 });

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
      onChanged();
    } catch (e) { toast.error((e as Error).message); }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/roles', { method: 'POST', body: JSON.stringify({ ...newRole, permissions: [] }) });
      setNewRole({ name: '', description: '' });
      toast.success(tr('Ruolo creato: scegli i suoi permessi.'));
      onChanged();
    } catch (e2) { toast.error((e2 as Error).message); }
  };
  const remove = async (r: RoleRow) => {
    if (!(await confirm({ title: tr('Eliminare il ruolo?'), message: tr('Il ruolo "{{name}}" verrà eliminato.', { name: r.name }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/roles/${r.id}`, { method: 'DELETE' });
      toast.success(tr('Ruolo eliminato.'));
      onChanged();
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500 max-w-3xl">{tr('Ogni utente ha un ruolo. Senza permessi un ruolo vede e gestisce solo i propri clienti, mandati e collegamenti al portale. L\'Amministratore ha sempre tutti i permessi; gli altri ruoli si possono modificare e se ne possono creare di nuovi.')}</p>
      <div className="grid xl:grid-cols-3 lg:grid-cols-2 gap-4">
        {roles.map((r) => {
          const locked = r.slug === 'admin' && r.isSystem;
          const d = draftOf(r);
          return (
            <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5"><Shield className="w-4 h-4 text-sky-700" /> {r.isSystem ? tr(r.name) : r.name}</div>
                  <div className="text-slate-500">{r.description || (r.isSystem ? tr('Ruolo di sistema') : tr('Ruolo personalizzato'))} · {r.users} {r.users === 1 ? tr('utente') : tr('utenti')}</div>
                </div>
                {!r.isSystem && (
                  <button type="button" onClick={() => remove(r)} aria-label={tr('Elimina il ruolo {{name}}', { name: r.name })} className="p-1.5 rounded border border-slate-300 hover:bg-rose-50 cursor-pointer"><Trash2 className="w-3.5 h-3.5 text-rose-700" /></button>
                )}
              </div>
              {groups.map((g) => (
                <fieldset key={g} className="space-y-1">
                  <legend className="font-bold text-slate-600">{tr(g)}</legend>
                  {permissions.filter((p) => p.group === g).map((p) => {
                    const selfLock = !locked && r.id === myRoleId && p.key === 'users.manage';
                    return (
                      <label key={p.key} className={`flex items-start gap-2 ${locked || selfLock ? 'text-slate-500' : 'cursor-pointer'}`}>
                        <input type="checkbox" className="mt-0.5" checked={locked || d.has(p.key)} disabled={locked || selfLock} onChange={() => toggle(r, p.key)} />
                        <span>{p.label}{selfLock ? tr(' (non puoi toglierlo al tuo ruolo)') : ''}</span>
                      </label>
                    );
                  })}
                </fieldset>
              ))}
              {!locked && (
                <div className="flex justify-end">
                  <Button size="sm" variant="primary" disabled={!changed(r)} onClick={() => save(r)}>{tr('Salva permessi')}</Button>
                </div>
              )}
            </div>
          );
        })}
        <form onSubmit={create} className="bg-white rounded-xl border border-dashed border-slate-300 p-4 space-y-3 text-xs">
          <div className="font-bold text-sm text-slate-800 flex items-center gap-1.5"><Plus className="w-4 h-4 text-sky-700" /> {tr('Nuovo ruolo')}</div>
          <Field label={tr('Nome *')}><Input required minLength={2} maxLength={60} value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} placeholder={tr('Es. Capo area')} /></Field>
          <Field label={tr('Descrizione')}><Input value={newRole.description} onChange={(e) => setNewRole({ ...newRole, description: e.target.value })} /></Field>
          <Button type="submit" variant="primary" size="sm">{tr('Crea ruolo')}</Button>
        </form>
      </div>
    </div>
  );
}

export function UsersAdminPage() {
  const confirm = useConfirm();
  const { user: me } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [permissions, setPermissions] = useState<PermissionDef[]>([]);
  const [clients, setClients] = useState<Array<{ id: number; displayName: string; agentName: string | null }>>([]);
  const [view, setView] = useState<'users' | 'roles'>('users');
  const [panel, setPanel] = useState<{ user: UserRow | null } | null>(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [transfer, setTransfer] = useState({ from: '', to: '', includeMandates: false });
  const [assign, setAssign] = useState({ filter: '', clientId: '', agentId: '' });

  const load = async () => {
    const [u, c, r] = await Promise.all([
      api<{ users: UserRow[] }>('/api/users'),
      api<{ clients: Array<{ id: number; displayName: string; agentName: string | null }> }>('/api/clients'),
      api<{ roles: RoleRow[]; permissions: PermissionDef[] }>('/api/roles')
    ]);
    setUsers(u.users);
    setClients(c.clients);
    setRoles(r.roles);
    setPermissions(r.permissions);
  };
  useEffect(() => { load(); }, []);

  const flash = (m: string, isErr = false) => { setMsg(isErr ? '' : m); setErr(isErr ? m : ''); };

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
        ? tr('{{okMsg}} Attenzione: ha ancora {{orphanClients}} clienti assegnati, visibili solo a chi vede tutti i clienti. Trasferiscili con "Trasferisci tutto il portafoglio".', { okMsg, orphanClients: r.orphanClients })
        : okMsg);
      if (r.orphanClients) setTransfer({ from: String(u.id), to: '', includeMandates: false });
      await load();
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const resetPassword = async (u: UserRow) => {
    const pwd = tempPassword();
    if (!(await confirm(tr('Generare una nuova password provvisoria per {{fullName}}? Le sue sessioni aperte verranno chiuse.', { fullName: u.fullName })))) return;
    patch(u, { newPassword: pwd }, tr('Nuova password provvisoria per {{username}}: {{pwd}} (da cambiare al primo accesso).', { username: u.username, pwd }));
  };

  const doTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transfer.from || !transfer.to) return;
    const from = users.find((u) => u.id === Number(transfer.from));
    const to = users.find((u) => u.id === Number(transfer.to));
    const what = transfer.includeMandates ? tr('tutti i clienti, le pratiche, i mandati e i collegamenti al portale') : tr('tutti i clienti e le pratiche');
    if (!(await confirm(tr('Spostare {{what}} di {{fullName}} a {{fullName2}}?', { what, fullName: from?.fullName, fullName2: to?.fullName })))) return;
    try {
      const r = await api<{ clients: number; contracts: number; mandates: number; portalAccounts: number }>(`/api/users/${transfer.to}/transfer-portfolio`, {
        method: 'POST', body: JSON.stringify({ fromUserId: Number(transfer.from), includeMandates: transfer.includeMandates })
      });
      flash(tr('Trasferiti {{clients}} clienti e {{contracts}} pratiche{{v}}.', { clients: r.clients, contracts: r.contracts, v: transfer.includeMandates ? tr(', {{mandates}} mandati e {{portalAccounts}} collegamenti al portale', { mandates: r.mandates, portalAccounts: r.portalAccounts }) : '' }));
      await load();
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const doAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assign.clientId || !assign.agentId) return;
    try {
      const r = await api<{ contracts: number }>(`/api/clients/${assign.clientId}/assign`, { method: 'PATCH', body: JSON.stringify({ assignedAgentId: Number(assign.agentId) }) });
      flash(tr('Cliente riassegnato insieme a {{contracts}} pratiche.', { contracts: r.contracts }));
      setAssign({ ...assign, clientId: '' });
      await load();
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const assignable = clients.filter((c) => !assign.filter.trim() || `${c.displayName} ${c.agentName || ''}`.toLowerCase().includes(assign.filter.toLowerCase()));
  const inp = 'w-full border border-slate-300 rounded-lg px-2.5 py-2';

  // Tabella unica (lotto v13): chiave 'users' mantenuta per colonne e ordinamento salvati
  const columns: DataColumn<UserRow, UserCol>[] = [
    {
      key: 'user', label: tr('Utente'), required: true, primary: true, sortValue: (u) => u.fullName,
      render: (u) => (
        <>
          <button type="button" onClick={() => setPanel({ user: u })} className="font-bold text-slate-900 hover:text-sky-800 hover:underline cursor-pointer text-left">{u.fullName}</button>
          <div className="text-xs text-slate-500 font-mono">{u.username}{u.codiceFiscale ? ` · ${u.codiceFiscale}` : ''}</div>
          {u.email && <div className="text-xs text-slate-500">{u.email}</div>}
        </>
      )
    },
    {
      key: 'role', label: tr('Ruolo'), sortValue: (u) => u.roleName || '',
      render: (u) => (
        <div className="inline-flex items-center gap-1">
          <Shield className="w-3.5 h-3.5 text-sky-700" />
          <select value={u.roleId ?? ''} disabled={u.id === me?.id} aria-label={tr('Ruolo di {{fullName}}', { fullName: u.fullName })} onChange={(e) => patch(u, { roleId: Number(e.target.value) }, tr('Ruolo di {{fullName}} aggiornato.', { fullName: u.fullName }))} className="border border-slate-200 rounded px-1.5 py-0.5 text-xs bg-white">
            {roles.map((r) => <option key={r.id} value={r.id}>{r.isSystem ? tr(r.name) : r.name}</option>)}
          </select>
        </div>
      )
    },
    {
      key: 'codes', label: tr('Codici agente'), className: 'text-slate-600', sortValue: (u) => u.agentCodes.map((c) => c.code).join(' '),
      render: (u) => (u.agentCodes.length
        ? <span className="font-mono">{u.agentCodes.map((c) => (c.supplierName ? `${c.code} (${c.supplierName})` : c.code)).join(', ')}</span>
        : <span className="text-slate-500">{u.mandates ? tr('nessuno') : tr('nessun mandato')}</span>)
    },
    { key: 'portfolio', label: tr('Portafoglio'), className: 'text-slate-600', sortValue: (u) => u.clients ?? 0, render: (u) => tr('{{clients}} clienti · {{contracts}} pratiche · {{mandates}} mandati', { clients: u.clients ?? 0, contracts: u.contracts ?? 0, mandates: u.mandates }) },
    { key: 'portal', label: tr('Portale'), className: 'text-slate-600', sortValue: (u) => u.lastPortalSync || '', render: (u) => (u.portalAccounts ? tr('collegato · {{lastPortalSync}}', { lastPortalSync: fmtDateTime(u.lastPortalSync) }) : '—') },
    {
      key: 'status', label: tr('Stato'), sortValue: (u) => (u.active ? 0 : 1),
      render: (u) => (
        <>
          <span className={`px-2 py-0.5 rounded-full font-bold ${u.active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{u.active ? tr('Attivo') : tr('Disattivato')}</span>
          {u.mustChangePassword && <div className="text-xs text-amber-700 mt-0.5">{tr('password provvisoria')}</div>}
        </>
      )
    },
    {
      key: 'actions', label: tr('Azioni'), required: true, align: 'right', className: 'whitespace-nowrap space-x-1',
      render: (u) => (
        <>
          <button type="button" onClick={() => setPanel({ user: u })} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer"><Pencil className="w-3 h-3" /> {tr('Scheda')}</button>
          <button type="button" onClick={() => resetPassword(u)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer"><KeyRound className="w-3 h-3" /> {tr('Reset password')}</button>
          {u.id !== me?.id && (
            <button type="button" onClick={() => patch(u, { active: !u.active }, u.active ? tr('Utente disattivato.') : tr('Utente riattivato.'))} className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer">
              {u.active ? tr('Disattiva') : tr('Riattiva')}
            </button>
          )}
        </>
      )
    }
  ];
  const table = useDataTable({ rows: filtered, columns, rowKey: (u) => u.id, persistKey: 'users', defaultSort: { key: 'status' } });
  const tabCls = (v: string) => `px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${view === v ? 'bg-sky-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="tablist" aria-label={tr('Utenti e ruoli')}>
          <button type="button" role="tab" aria-selected={view === 'users'} onClick={() => setView('users')} className={tabCls('users')}>{tr('Utenti ({{n}})', { n: users.length })}</button>
          <button type="button" role="tab" aria-selected={view === 'roles'} onClick={() => setView('roles')} className={tabCls('roles')}>{tr('Ruoli e permessi ({{n}})', { n: roles.length })}</button>
        </div>
        {view === 'users' && (
          <button onClick={() => setPanel({ user: null })} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer"><UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo utente')}</button>
        )}
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold select-all">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">{err}</div>}

      {view === 'roles' ? (
        <RolesSection roles={roles} permissions={permissions} myRoleId={me?.roleId ?? null} onChanged={load} />
      ) : (
        <>
          <p className="text-xs text-slate-500 max-w-3xl">{tr('Ogni agente accede con il proprio utente. Cosa vede e cosa può fare dipende dal ruolo (linguetta')} <em>{tr('Ruoli e permessi')}</em>{tr('). I codici agente dipendono dai mandati: si inseriscono in Impostazioni → Mandati e agenzie. Il collegamento al portale lo fa ciascun agente da Impostazioni → Portale.')}</p>
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-3 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center justify-between gap-2">
                <div className="relative max-w-sm flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Cerca per nome, username, C.F., codice…')} className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs" />
                </div>
                <ColumnPicker cols={table.cols} />
              </div>
            </div>
            <DataTable table={table} uppercaseHeaders={false} caption={tr('Utenti')} rowClassName={(u) => (u.active ? '' : 'opacity-60')} />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <form onSubmit={doTransfer} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
              <div className="font-bold text-sm text-slate-800 flex items-center gap-1.5"><ArrowRightLeft className="w-4 h-4 text-sky-700" /> {tr('Trasferisci tutto il portafoglio')}</div>
              <p className="text-slate-500">{tr('Utile per assegnare a un agente i clienti caricati da un altro utente, o quando un agente lascia il team.')}</p>
              <div className="grid grid-cols-2 gap-2">
                <select required value={transfer.from} onChange={(e) => setTransfer({ ...transfer, from: e.target.value })} className={inp} aria-label={tr('Da')}>
                  <option value="">{tr('Da…')}</option>
                  {users.filter((u) => u.clients > 0 || u.mandates > 0 || u.portalAccounts > 0).map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.clients})</option>)}
                </select>
                <select required value={transfer.to} onChange={(e) => setTransfer({ ...transfer, to: e.target.value })} className={inp} aria-label="A">
                  <option value="">A…</option>
                  {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                </select>
              </div>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={transfer.includeMandates} onChange={(e) => setTransfer({ ...transfer, includeMandates: e.target.checked })} />
                <span>{tr('Anche mandati (con codici e piani provvigionali), collegamenti al portale e dati scaricati dal portale.')} <span className="text-slate-500">{tr('Da usare quando lo stesso lavoro cambia intestatario; non quando un agente lascia il team.')}</span></span>
              </label>
              <button className="px-3 py-2 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">{tr('Trasferisci')}</button>
            </form>

            <form onSubmit={doAssign} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
              <div className="font-bold text-sm text-slate-800 flex items-center gap-1.5"><RefreshCw className="w-4 h-4 text-sky-700" /> {tr('Riassegna un singolo cliente')}</div>
              <input value={assign.filter} onChange={(e) => setAssign({ ...assign, filter: e.target.value })} placeholder={tr('Cerca cliente…')} className={inp} />
              <div className="grid grid-cols-2 gap-2">
                <select required value={assign.clientId} onChange={(e) => setAssign({ ...assign, clientId: e.target.value })} className={inp} aria-label={tr('Cliente')}>
                  <option value="">{tr('Cliente…')}</option>
                  {assignable.slice(0, 300).map((c) => <option key={c.id} value={c.id}>{c.displayName} ({c.agentName || 'n/d'})</option>)}
                </select>
                <select required value={assign.agentId} onChange={(e) => setAssign({ ...assign, agentId: e.target.value })} className={inp} aria-label={tr('Agente')}>
                  <option value="">{tr('Agente…')}</option>
                  {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                </select>
              </div>
              <button className="px-3 py-2 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">{tr('Riassegna cliente e pratiche')}</button>
            </form>
          </div>
        </>
      )}

      {panel && roles.length > 0 && (
        <UserPanel
          key={panel.user?.id ?? 'new'}
          user={panel.user}
          roles={roles}
          onClose={() => setPanel(null)}
          onSaved={async (m) => { setPanel(null); flash(m); await load(); }}
        />
      )}
    </div>
  );
}
