import React, { useEffect, useRef } from 'react';
import {
  AGENT_FIGURE_LABELS,
  AGENT_FIGURES,
  missingProfileFields,
  needsVatForProfile,
  profileCfMismatches,
  profileFieldLabel,
  showsCompanyFields,
  WORK_METHOD_CODES,
  WORK_METHOD_LABELS,
  type AgentProfileData,
  type WorkMethod
} from '@shared/agent-profile';
import { AddressSearch } from '../address/AddressSearch';
import { SourceLink } from './SourceLink';
import { Checkbox, Field, Input, Notice, Select } from '../ui';
import { tr } from '../../i18n';

export type AgentProfileFormValue = {
  nome: string;
  cognome: string;
  ragioneSociale: string;
  codiceFiscale: string;
  vatNumber: string;
  email: string;
  pec: string;
  phone: string;
  cellulare: string;
  birthDate: string;
  birthPlace: string;
  birthProv: string;
  indirizzoVia: string;
  indirizzoCiv: string;
  indirizzoCap: string;
  indirizzoComune: string;
  indirizzoProv: string;
  iban: string;
  enasarco: string;
  agentFigure: string;
  subjectType: string;
  hasVat: '' | 'true' | 'false';
  taxRegime: string;
  sdi: string;
  ateco: string;
  mandateScope: string;
  reaNumber: string;
  reaProv: string;
  sciaDate: string;
  hasCollaborators: '' | 'true' | 'false';
  legalForm: string;
  legalRep: string;
  companyKind: string;
  incaricoDate: string;
  badgeNumber: string;
  badgeExpiry: string;
  incaricatoMode: string;
  workMethods: WorkMethod[];
};

const TRI_TO_FORM = (v: unknown): '' | 'true' | 'false' => (v === true || v === 1 || v === 'true' ? 'true' : v === false || v === 0 || v === 'false' ? 'false' : '');

export function profileApiToForm(p: Record<string, unknown>): AgentProfileFormValue {
  const s = (k: string) => (p[k] == null ? '' : String(p[k]));
  return {
    nome: s('nome'),
    cognome: s('cognome'),
    ragioneSociale: s('ragioneSociale'),
    codiceFiscale: s('codiceFiscale'),
    vatNumber: s('vatNumber'),
    email: s('email'),
    pec: s('pec'),
    phone: s('phone'),
    cellulare: s('cellulare'),
    birthDate: s('birthDate'),
    birthPlace: s('birthPlace'),
    birthProv: s('birthProv'),
    indirizzoVia: s('indirizzoVia'),
    indirizzoCiv: s('indirizzoCiv'),
    indirizzoCap: s('indirizzoCap'),
    indirizzoComune: s('indirizzoComune'),
    indirizzoProv: s('indirizzoProv'),
    iban: s('iban'),
    enasarco: s('enasarco'),
    agentFigure: s('agentFigure'),
    subjectType: s('subjectType'),
    hasVat: TRI_TO_FORM(p.hasVat),
    taxRegime: s('taxRegime'),
    sdi: s('sdi'),
    ateco: s('ateco'),
    mandateScope: s('mandateScope'),
    reaNumber: s('reaNumber'),
    reaProv: s('reaProv'),
    sciaDate: s('sciaDate'),
    hasCollaborators: TRI_TO_FORM(p.hasCollaborators),
    legalForm: s('legalForm'),
    legalRep: s('legalRep'),
    companyKind: s('companyKind'),
    incaricoDate: s('incaricoDate'),
    badgeNumber: s('badgeNumber'),
    badgeExpiry: s('badgeExpiry'),
    incaricatoMode: s('incaricatoMode'),
    workMethods: Array.isArray(p.workMethods) ? (p.workMethods as WorkMethod[]) : []
  };
}

export function profileFormToApi(f: AgentProfileFormValue): Record<string, unknown> {
  return {
    ...f,
    hasVat: f.hasVat === '' ? null : f.hasVat === 'true',
    hasCollaborators: f.hasCollaborators === '' ? null : f.hasCollaborators === 'true',
    workMethods: f.workMethods
  };
}

function formAsData(f: AgentProfileFormValue): AgentProfileData {
  return {
    ...f,
    hasVat: f.hasVat === '' ? null : f.hasVat === 'true',
    hasCollaborators: f.hasCollaborators === '' ? null : f.hasCollaborators === 'true'
  };
}

const CF_MISMATCH_LABELS: Record<string, string> = {
  cognome: 'cognome',
  nome: 'nome',
  sesso: 'sesso',
  nascita: 'data di nascita'
};

/** Campi anagrafici, inquadramento fiscale e metodo di lavoro condivisi tra Account e Scheda utente (#228). */
export function AgentProfileFields({
  value,
  onChange,
  errOf,
  focusField,
  useAddressSearch = false,
  hideEmail = false,
  hideMissingNotice = false,
  idPrefix = 'ap'
}: {
  value: AgentProfileFormValue;
  onChange: (next: AgentProfileFormValue) => void;
  errOf: (field: string) => string | undefined;
  focusField?: string | null;
  useAddressSearch?: boolean;
  hideEmail?: boolean;
  hideMissingNotice?: boolean;
  idPrefix?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const data = formAsData(value);
  const figure = value.agentFigure;
  const needsVat = needsVatForProfile(data);
  const isCompany = showsCompanyFields(data);
  const missing = figure ? missingProfileFields(data) : [];
  const cfIssues = profileCfMismatches(data);
  const req = (flag: boolean) => (flag ? ' *' : '');

  useEffect(() => {
    if (!focusField || !rootRef.current) return;
    const el = rootRef.current.querySelector<HTMLElement>(`[data-field="${focusField}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  }, [focusField]);

  const set = (k: keyof AgentProfileFormValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    onChange({ ...value, [k]: e.target.value });
  };

  const toggleMethod = (m: WorkMethod) => {
    const next = value.workMethods.includes(m)
      ? value.workMethods.filter((x) => x !== m)
      : [...value.workMethods, m];
    onChange({ ...value, workMethods: next });
  };

  const txt = (
    k: keyof AgentProfileFormValue,
    label: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
    className = ''
  ) => (
    <Field label={label} error={errOf(k)} className={className}>
      <Input id={`${idPrefix}-${k}`} data-field={k} value={value[k] as string} onChange={set(k)} {...extra} />
    </Field>
  );

  const sourcesForFigure: ReadonlyArray<'ritenuta-provvigioni' | 'forfettario' | 'vendita-domicilio' | 'contributi-occasionali' | 'procacciatore-enasarco'> =
    figure === 'DIPENDENTE' ? []
    : figure === 'AGENTE' ? (value.taxRegime === 'FORFETTARIO' || !value.taxRegime ? ['ritenuta-provvigioni', 'forfettario', 'procacciatore-enasarco'] : ['ritenuta-provvigioni', 'procacciatore-enasarco'])
    : figure === 'PROCACCIATORE' ? ['ritenuta-provvigioni', 'contributi-occasionali', 'procacciatore-enasarco']
    : figure === 'INCARICATO' ? ['vendita-domicilio', 'contributi-occasionali']
    : [];

  return (
    <div ref={rootRef} className="campi-scritti space-y-4 text-xs">
      {sourcesForFigure.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-muted">
          <span className="font-medium text-slate-700 mr-1">{tr('Riferimenti:')}</span>
          {sourcesForFigure.map((entry) => (
            <SourceLink
              key={entry}
              entry={entry}
              className="rounded-full border border-line bg-head px-2.5 py-0.5 text-xs font-medium hover:bg-sky-50 hover:no-underline"
            />
          ))}
        </div>
      )}

      {cfIssues.length > 0 && (
        <Notice tone="warning">
          {tr('Il codice fiscale non sembra coerente con: {{fields}}. Controlla i dati sul documento.', {
            fields: cfIssues.map((c) => tr(CF_MISMATCH_LABELS[c] ?? c)).join(', ')
          })}
        </Notice>
      )}

      {!hideMissingNotice && figure && missing.length > 0 && (
        <Notice tone="info">
          {tr('Campi da completare per questa figura ({{n}}): {{list}}.', {
            n: missing.length,
            list: missing.map((f) => tr(profileFieldLabel(f))).join(', ')
          })}
        </Notice>
      )}

      <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
        <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Inquadramento fiscale')}</legend>
        <Field label={tr('Figura')} error={errOf('agentFigure')} className="sm:col-span-3">
          <Select id={`${idPrefix}-agentFigure`} data-field="agentFigure" value={value.agentFigure} onChange={set('agentFigure')}>
            <option value="">{tr('Non impostato')}</option>
            {AGENT_FIGURES.map((f) => (
              <option key={f} value={f}>{tr(AGENT_FIGURE_LABELS[f])}</option>
            ))}
          </Select>
        </Field>

        {(figure === 'AGENTE' || (figure === 'PROCACCIATORE' && value.hasVat === 'true')) && (
          <Field label={tr('Forma del soggetto')} error={errOf('subjectType')} className="sm:col-span-3">
            <Select id={`${idPrefix}-subjectType`} data-field="subjectType" value={value.subjectType} onChange={set('subjectType')}>
              <option value="">{tr('Persona fisica / ditta individuale')}</option>
              <option value="PERSONA_FISICA">{tr('Persona fisica')}</option>
              <option value="SOCIETA">{tr('Società')}</option>
            </Select>
          </Field>
        )}

        {figure === 'PROCACCIATORE' && (
          <Field label={tr('Lavora con partita IVA? *')} error={errOf('hasVat')} className="sm:col-span-3">
            <Select id={`${idPrefix}-hasVat`} data-field="hasVat" value={value.hasVat} onChange={set('hasVat')}>
              <option value="">{tr('— scegli —')}</option>
              <option value="false">{tr('No (occasionale)')}</option>
              <option value="true">{tr('Sì (con partita IVA)')}</option>
            </Select>
          </Field>
        )}

        {figure === 'INCARICATO' && (
          <>
            <Field label={tr('Modalità incaricato *')} error={errOf('incaricatoMode')} className="sm:col-span-3">
              <Select id={`${idPrefix}-incaricatoMode`} data-field="incaricatoMode" value={value.incaricatoMode} onChange={set('incaricatoMode')}>
                <option value="">{tr('— scegli —')}</option>
                <option value="OCCASIONALE">{tr('Occasionale (fino a 5.000 €/anno)')}</option>
                <option value="ABITUALE">{tr('Abituale (con partita IVA)')}</option>
              </Select>
            </Field>
            {txt('incaricoDate', tr('Data dell\'incarico *'), { type: 'date' }, 'sm:col-span-2')}
            {txt('badgeNumber', tr('Numero tesserino *'), { maxLength: 40 }, 'sm:col-span-2')}
            {txt('badgeExpiry', tr('Scadenza tesserino *'), { type: 'date' }, 'sm:col-span-2')}
          </>
        )}

        {figure === 'AGENTE' && (
          <>
            <Field label={tr('Mandato *')} error={errOf('mandateScope')} className="sm:col-span-2">
              <Select id={`${idPrefix}-mandateScope`} data-field="mandateScope" value={value.mandateScope} onChange={set('mandateScope')}>
                <option value="">{tr('— scegli —')}</option>
                <option value="MONOMANDATARIO">{tr('Monomandatario')}</option>
                <option value="PLURIMANDATARIO">{tr('Plurimandatario')}</option>
              </Select>
            </Field>
            <Field label={tr('Collaboratori *')} error={errOf('hasCollaborators')} className="sm:col-span-2">
              <Select id={`${idPrefix}-hasCollaborators`} data-field="hasCollaborators" value={value.hasCollaborators} onChange={set('hasCollaborators')}>
                <option value="">{tr('— scegli —')}</option>
                <option value="false">{tr('No')}</option>
                <option value="true">{tr('Sì')}</option>
              </Select>
            </Field>
            {txt('sciaDate', tr('Data SCIA *'), { type: 'date' }, 'sm:col-span-2')}
            {txt('reaNumber', tr('Numero REA *'), { maxLength: 30 }, 'sm:col-span-2')}
            {txt('reaProv', tr('Provincia REA *'), { maxLength: 2, className: 'uppercase' }, 'sm:col-span-1')}
            {txt('enasarco', tr('Posizione Enasarco *'), { maxLength: 40 }, 'sm:col-span-3')}
          </>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-semibold text-sm text-slate-800">{tr('Metodo di lavoro')}{req(Boolean(figure))}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" data-field="workMethods" tabIndex={-1}>
          {WORK_METHOD_CODES.map((code) => (
            <Checkbox key={code} checked={value.workMethods.includes(code)} onChange={() => toggleMethod(code)}>
              {tr(WORK_METHOD_LABELS[code])}
            </Checkbox>
          ))}
        </div>
        {errOf('workMethods') && <p className="text-xs text-rose-700">{errOf('workMethods')}</p>}
      </fieldset>

      <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
        <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Anagrafica')}</legend>
        {txt('nome', tr('Nome') + req(Boolean(figure)), {}, 'sm:col-span-3')}
        {txt('cognome', tr('Cognome') + req(Boolean(figure)), {}, 'sm:col-span-3')}
        {txt('codiceFiscale', tr('Codice fiscale') + req(Boolean(figure)), { className: 'font-mono uppercase', maxLength: 16 }, 'sm:col-span-3')}
        {txt('birthDate', tr('Data di nascita') + req(Boolean(figure)), { type: 'date' }, 'sm:col-span-3')}
        {txt('birthPlace', tr('Luogo di nascita') + req(Boolean(figure)), {}, 'sm:col-span-4')}
        {txt('birthProv', tr('Prov. nascita') + req(Boolean(figure)), { maxLength: 2, className: 'uppercase' }, 'sm:col-span-2')}
      </fieldset>

      <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
        <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Contatti')}</legend>
        {txt('cellulare', tr('Cellulare') + req(Boolean(figure)), { type: 'tel' }, 'sm:col-span-3')}
        {!hideEmail && txt('email', tr('Email (vale anche per l\'accesso)') + req(Boolean(figure)), { type: 'email' }, 'sm:col-span-3')}
        {txt('phone', tr('Telefono'), { type: 'tel' }, 'sm:col-span-3')}
      </fieldset>

      <fieldset className="grid grid-cols-2 sm:grid-cols-6 gap-3">
        <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Residenza')}</legend>
        {useAddressSearch ? (
          <Field label={tr('Via / piazza') + req(Boolean(figure))} error={errOf('indirizzoVia')} className="col-span-2 sm:col-span-4">
            <AddressSearch
              value={{ via: value.indirizzoVia, civico: value.indirizzoCiv, cap: value.indirizzoCap, comune: value.indirizzoComune, provincia: value.indirizzoProv }}
              onVia={(v) => onChange({ ...value, indirizzoVia: v })}
              onPick={(a) => onChange({ ...value, indirizzoVia: a.via, indirizzoCiv: a.civico, indirizzoCap: a.cap, indirizzoComune: a.comune, indirizzoProv: a.provincia })}
            />
          </Field>
        ) : (
          txt('indirizzoVia', tr('Via / piazza') + req(Boolean(figure)), {}, 'col-span-2 sm:col-span-4')
        )}
        {txt('indirizzoCiv', tr('Civico') + req(Boolean(figure)), {}, 'sm:col-span-2')}
        {txt('indirizzoCap', 'CAP' + req(Boolean(figure)), { inputMode: 'numeric', maxLength: 5 }, 'sm:col-span-1')}
        {txt('indirizzoComune', tr('Comune') + req(Boolean(figure)), {}, 'sm:col-span-4')}
        {txt('indirizzoProv', tr('Prov.') + req(Boolean(figure)), { maxLength: 2, className: 'uppercase' }, 'sm:col-span-1')}
      </fieldset>

      {isCompany && (
        <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Dati società')}</legend>
          {txt('ragioneSociale', tr('Ragione sociale *'), {}, 'sm:col-span-6')}
          {txt('legalForm', tr('Forma giuridica *'), { placeholder: 'S.r.l., S.n.c., S.a.s.…' }, 'sm:col-span-2')}
          {txt('legalRep', tr('Legale rappresentante *'), {}, 'sm:col-span-2')}
          <Field label={tr('Tipo di società *')} error={errOf('companyKind')} className="sm:col-span-2">
            <Select id={`${idPrefix}-companyKind`} data-field="companyKind" value={value.companyKind} onChange={set('companyKind')}>
              <option value="">{tr('— scegli —')}</option>
              <option value="PERSONE">{tr('Società di persone')}</option>
              <option value="CAPITALI">{tr('Società di capitali')}</option>
            </Select>
          </Field>
        </fieldset>
      )}

      {needsVat && (
        <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Dati fiscali (partita IVA)')}</legend>
          {txt('vatNumber', tr('Partita IVA *'), { className: 'font-mono', maxLength: 13 }, 'sm:col-span-3')}
          {txt('pec', 'PEC *', { type: 'email' }, 'sm:col-span-3')}
          {txt('sdi', tr('Codice destinatario SDI *'), { className: 'font-mono uppercase', maxLength: 7 }, 'sm:col-span-2')}
          {txt('ateco', tr('Codice ATECO *'), { className: 'font-mono', placeholder: '46.18.96' }, 'sm:col-span-2')}
          <Field label={tr('Regime fiscale *')} error={errOf('taxRegime')} className="sm:col-span-2">
            <Select id={`${idPrefix}-taxRegime`} data-field="taxRegime" value={value.taxRegime} onChange={set('taxRegime')}>
              <option value="">{tr('— scegli —')}</option>
              <option value="ORDINARIO">{tr('Ordinario')}</option>
              <option value="FORFETTARIO">{tr('Forfettario')}</option>
            </Select>
          </Field>
          {txt('iban', tr('IBAN (per le provvigioni) *'), { className: 'font-mono uppercase' }, 'sm:col-span-6')}
        </fieldset>
      )}

      {!figure && (
        <fieldset className="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <legend className="font-semibold text-sm text-slate-800 mb-2">{tr('Altri dati')}</legend>
          {txt('ragioneSociale', tr('Ragione sociale (se lavori come ditta o società)'), {}, 'sm:col-span-6')}
          {txt('vatNumber', tr('Partita IVA'), { className: 'font-mono', maxLength: 13 }, 'sm:col-span-3')}
          {txt('pec', 'PEC', { type: 'email' }, 'sm:col-span-3')}
          {txt('iban', tr('IBAN (per le provvigioni)'), { className: 'font-mono uppercase' }, 'sm:col-span-3')}
          {txt('enasarco', tr('Posizione Enasarco'), { maxLength: 40 }, 'sm:col-span-3')}
        </fieldset>
      )}

      {figure === 'DIPENDENTE' && (
        <p className="text-xs text-muted">{tr('Dipendente o interno: nessun dato fiscale da lavoratore autonomo richiesto.')}</p>
      )}
    </div>
  );
}
