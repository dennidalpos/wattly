import { sqlite } from '../db/connection.js';
import { getSettings } from '../services/system/settings.js';
import { supplyAddressParts } from '../services/clients/address.js';
import { affiliationCode, agencyNameFor, agentAffiliations, mandateAffiliation, type AgentAffiliation } from '../services/suppliers/affiliations.js';
import { agentCodeFor, getMandate } from '../services/suppliers/mandates.js';
import { hasCompanyForm } from '../../../shared/src/validators.js';
import { CLIENT_TO_COMPLETE } from '../../../shared/src/missing-data.js';
import { assertContractOfClient, can, HttpError, type AuthUser } from '../middleware/auth.js';
import type { PdaData, PdaTemplate } from './pda-types.js';

/** Affiliations of the client's agent for a supplier, for whoever may read them: the agent and those who manage mandates or suppliers. */
export function pdaAffiliations(agentId: number, supplierSlug: string, user: AuthUser): AgentAffiliation[] {
  return agentId === user.id || can(user, 'mandates.manage') || can(user, 'suppliers.manage') ? agentAffiliations(agentId, supplierSlug) : [];
}

/** Affiliation of the mandate a contract was made with, also if ended; null when the mandate is not of the client's agent or not for that supplier. */
export function contractAffiliation(contract: Row, agentId: number): AgentAffiliation | null {
  const mandate = contract.mandate_id ? getMandate(Number(contract.mandate_id)) : null;
  return mandate?.userId === agentId ? mandateAffiliation(mandate, Number(contract.supplier_id)) : null;
}

/**
 * Agency name and agent code on the PDAs, from one affiliation: the one chosen, the one of the contract the PDA is made from,
 * or the only one through which the agent sells the supplier. When none is certain the name stays empty (written in the review).
 * The name in Settings → Company is used only when there is no agency.
 */
function pdaSeller(agentId: number, opts: PdaContextOptions, contract: Row | undefined, user: AuthUser): { agency: string; code: string } {
  const slug = opts.template?.supplierSlug;
  const organization = () => process.env.PDA_AGENCY_NAME || getSettings().agencyName || '';
  if (slug) {
    const ofContract = contract ? contractAffiliation(contract, agentId) : null;
    const own = agentAffiliations(agentId, slug);
    const asked = opts.affiliation && opts.affiliation !== ofContract?.key ? pdaAffiliations(agentId, slug, user).find((a) => a.key === opts.affiliation) : null;
    if (asked === undefined) throw new HttpError(403, 'Agenzia o mandato diretto non disponibile per questo fornitore', { field: 'affiliation' });
    const used = asked || ofContract || (own.length === 1 ? own[0] : null);
    if (used) {
      const supplier = sqlite.prepare('SELECT id FROM suppliers WHERE slug = ?').get(slug) as { id: number } | undefined;
      return { agency: (used.agencyId !== null && used.name) || organization(), code: affiliationCode(agentId, used.agencyId, supplier?.id ?? 0, used === ofContract ? Number(contract!.mandate_id) : 0) };
    }
  }
  return { agency: agencyNameFor(agentId, slug) ?? organization(), code: agentCodeFor(agentId, slug) };
}

type Row = Record<string, any>;

/** Contract the PDA is made from, only when it is of the template's supplier. */
function sourceContract(opts: PdaContextOptions, contracts: Row[]): Row | undefined {
  const slug = opts.template?.supplierSlug;
  if (!slug) return undefined;
  const id = assertContractOfClient(opts.contractId, opts.clientId);
  return contracts.find((c) => c.id === id && c.supplier_slug === slug);
}

const up = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim().toUpperCase());
const raw = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
/** Nome in elenco; quello provvisorio di una scheda da completare non va stampato. */
const clientName = (c: Row): string => (c.display_name === CLIENT_TO_COMPLETE ? '' : up(c.display_name));

/** "2026-12-18" / "18/12/2026" → "18/12/2026". */
export function fmtDate(v: unknown): string {
  const s = raw(v);
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const it = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (it) return `${it[1].padStart(2, '0')}/${it[2].padStart(2, '0')}/${it[3]}`;
  return s;
}

function fmtNum(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return raw(v);
  return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
}

const joinAddr = (via: string, civ: string) => [via, civ].filter(Boolean).join(' ');
const fullAddr = (via: string, civ: string, cap: string, comune: string, prov: string) => {
  const first = joinAddr(via, civ);
  const second = [cap, comune].filter(Boolean).join(' ') + (prov ? ` (${prov})` : '');
  return [first, second.trim()].filter(Boolean).join(' - ');
};

const DOC_LABELS: Record<string, string> = { CI: "CARTA D'IDENTITÀ", PATENTE: 'PATENTE', PASSAPORTO: 'PASSAPORTO' };
/** Codice del tipo di documento da un testo scritto a mano ("Carta d'identità", "patente"…); '' se non riconosciuto. */
function docCode(v: unknown): string {
  const s = up(v);
  if (/^C\.?\s*I\.?$|IDENTIT/.test(s)) return 'CI';
  if (s.startsWith('PATENTE')) return 'PATENTE';
  if (s.startsWith('PASSAPORTO')) return 'PASSAPORTO';
  return '';
}

/** Forma giuridica stampabile: i codici doppi della scheda (SRL/SPA, SNC/SAS) si sciolgono con la ragione sociale. */
export function legalForm(code: unknown, companyName: unknown): string {
  const c = up(code);
  const name = ` ${up(companyName).replace(/\./g, '').replace(/[^A-Z0-9]+/g, ' ')} `;
  if (c === 'SRL_SPA') return name.includes(' SRLS ') ? 'SRLS' : name.includes(' SRL ') ? 'SRL' : name.includes(' SPA ') ? 'SPA' : 'SRL / SPA';
  if (c === 'SNC_SAS') return name.includes(' SNC ') ? 'SNC' : name.includes(' SAS ') ? 'SAS' : 'SNC / SAS';
  if (c === 'DITTA_IND') return 'DITTA INDIVIDUALE';
  if (c === 'ASS_ENTE') return 'ASSOCIAZIONE / ENTE';
  return c;
}

/** Business tax code: the one on the card; for a sole trader the owner's (saved with the card); otherwise the VAT number. */
function companyTaxCode(c: Row): string {
  const own = up(c.codice_fiscale);
  const soleTrader = c.client_type === 'BUSINESS' && /^[A-Z0-9]{16}$/.test(own)
    && (c.forma_giuridica ? up(c.forma_giuridica) === 'DITTA_IND' : !hasCompanyForm(c.ragione_sociale || c.display_name));
  return up(c.cf_azienda) || (soleTrader ? own : '') || up(c.partita_iva);
}

const TENSION: Record<string, string> = { BT_230: '230', BT_400: '400', MT: 'MT' };

/**
 * Fascia di contatto telefonico: valori scelti nella scheda (MATTINA = fino alle 12, CENTRALE = 12-16,
 * POMERIGGIO = dopo le 16) oppure testo libero delle versioni precedenti (es. "14:00 - 18:00"):
 * il testo libero non viene interpretato (potrebbe coprire due fasce) e le caselle restano da spuntare a mano.
 */
function fasciaKey(v: unknown): 'MATTINA' | 'CENTRALE' | 'POMERIGGIO' | '' {
  const s = String(v || '').trim().toUpperCase();
  return s === 'MATTINA' || s === 'CENTRALE' || s === 'POMERIGGIO' ? s : '';
}

function parseUsi(json: unknown): { risc: boolean; cottura: boolean; acqua: boolean; tec: boolean } {
  try {
    const o = JSON.parse(String(json || '{}')) as Record<string, unknown>;
    return { risc: Boolean(o.risc), cottura: Boolean(o.cottura), acqua: Boolean(o.acqua), tec: Boolean(o.tec || o.proc) };
  } catch {
    return { risc: false, cottura: false, acqua: false, tec: false };
  }
}

function splitIban(iban: string) {
  const s = iban.replace(/\s+/g, '').toUpperCase();
  return {
    iban: s,
    ibanPaese: s.slice(0, 2),
    ibanCheck: s.slice(2, 4),
    ibanCin: s.slice(4, 5),
    ibanAbi: s.slice(5, 10),
    ibanCab: s.slice(10, 15),
    ibanConto: s.slice(15)
  };
}

export interface PdaContextOptions {
  clientId: number;
  luceSpId?: number | null;
  gasSpId?: number | null;
  template?: PdaTemplate;
  /** Pratica da cui nasce la PDA: l'offerta è la sua, nome dell'agenzia e codice agente quelli del suo mandato */
  contractId?: unknown;
  /** Affiliazione scelta nella pagina, prima di quella della pratica */
  affiliation?: string;
}

interface PdaContext {
  client: Row;
  supplyPoints: Row[];
  contracts: Row[];
}

export function loadPdaContext(clientId: number): PdaContext {
  const client = sqlite.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) as Row;
  const supplyPoints = sqlite
    .prepare('SELECT * FROM supply_points WHERE client_id = ? ORDER BY commodity, id')
    .all(clientId) as Row[];
  const contracts = sqlite
    .prepare(
      `SELECT c.*, s.slug AS supplier_slug,
         EXISTS (SELECT 1 FROM portal_contracts p WHERE p.contract_id = c.id AND LOWER(TRIM(p.offerta)) = LOWER(TRIM(c.offer_name))
           AND INSTR(LOWER(p.offerta), LOWER(p.gestore || ' ' || p.profilo || ' ' || p.tipologia)) = 1) AS offer_is_category
       FROM contracts c
       LEFT JOIN suppliers s ON s.id = c.supplier_id
       WHERE c.client_id = ? ORDER BY COALESCE(c.sign_date, c.created_at) DESC, c.id DESC`
    )
    .all(clientId) as Row[];
  return { client, supplyPoints, contracts };
}

const offerOf = (c?: Row) => ({ offer: c?.offer_is_category ? '' : up(c?.offer_name), cte: up(c?.cte_code) });

/**
 * Offerta proposta: quella della pratica da cui nasce la PDA (`source`), se è di questa fornitura; altrimenti il contratto più recente
 * con lo stesso fornitore sull'utenza, poi qualunque contratto del fornitore; i KO per ultimi.
 * La voce del portale (gestore, profilo, tipologia) è una categoria di provvigione, non un'offerta: non si stampa.
 */
function pickOffer({ contracts, supplyPoints }: PdaContext, spId: number | undefined, commodity: 'LUCE' | 'GAS', supplierSlug?: string, source?: Row): { offer: string; cte: string } {
  const sameCommodity = (c: Row) => c.commodity === commodity || c.commodity === 'DUAL';
  // Una pratica dual può indicare solo l'altra fornitura: l'offerta vale per tutte e due
  const sourceSp = source && supplyPoints.find((s) => s.id === source.supply_point_id && s.commodity === commodity);
  if (source && sameCommodity(source) && (!sourceSp || sourceSp.id === spId)) return offerOf(source);
  const bySupplier = supplierSlug ? contracts.filter((c) => c.supplier_slug === supplierSlug && sameCommodity(c)) : [];
  const best = (list: Row[]) => list.find((c) => spId && c.supply_point_id === spId) || list[0];
  return offerOf(best(bySupplier.filter((c) => c.status !== 'KO')) || best(bySupplier));
}

function agentOf(c: Row, user: AuthUser): { id: number; fullName: string } {
  const id = Number(c.assigned_agent_id) || user.id;
  if (id === user.id) return { id, fullName: user.fullName };
  const r = sqlite.prepare('SELECT full_name FROM users WHERE id = ?').get(id) as { full_name: string } | undefined;
  return { id, fullName: r?.full_name || user.fullName };
}

export function buildPdaData(ctx: PdaContext, opts: PdaContextOptions, user: AuthUser): PdaData {
  const c = ctx.client;
  const isBusiness = c.client_type !== 'PRIVATE';
  // Scelta automatica: utenza con codice POD/PDR valorizzato, poi la prima disponibile
  const autoSp = (commodity: 'LUCE' | 'GAS') =>
    ctx.supplyPoints.find((s) => s.commodity === commodity && String(s.code || '').trim()) ||
    ctx.supplyPoints.find((s) => s.commodity === commodity);
  const luce = ctx.supplyPoints.find((s) => s.id === opts.luceSpId) || (opts.luceSpId === undefined ? autoSp('LUCE') : undefined);
  const gas = ctx.supplyPoints.find((s) => s.id === opts.gasSpId) || (opts.gasSpId === undefined ? autoSp('GAS') : undefined);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const oggi = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;

  const source = sourceContract(opts, ctx.contracts);
  const seller = pdaSeller(agentOf(c, user).id, opts, source, user);
  const nome = up(c.nome);
  const cognome = up(c.cognome);
  const rappNome = [up(c.rapp_nome), up(c.rapp_cognome)].filter(Boolean).join(' ');

  const resVia = up(c.residenza_via);
  const resCivico = up(c.residenza_civ);
  const resCap = raw(c.residenza_cap);
  const resComune = up(c.residenza_comune);
  const resProv = up(c.residenza_prov);

  const fattDiversa = Boolean(c.fatturazione_diversa) && Boolean(c.fatturazione_via || c.fatturazione_comune);
  const fattVia = fattDiversa ? up(c.fatturazione_via) : resVia;
  const fattCivico = fattDiversa ? up(c.fatturazione_civ) : resCivico;
  const fattCap = fattDiversa ? raw(c.fatturazione_cap) : resCap;
  const fattComune = fattDiversa ? up(c.fatturazione_comune) : resComune;
  const fattProv = fattDiversa ? up(c.fatturazione_prov) : resProv;

  const intestatario = isBusiness ? up(c.ragione_sociale) || clientName(c) : [nome, cognome].filter(Boolean).join(' ') || clientName(c);
  // Intestatario del conto: chi è scritto nella scheda. Se manca: il cliente (stesso intestatario o cointestato),
  // la persona del titolare (ditta con conto personale); per un intestatario diverso resta da completare
  const ccTipo = String(c.cc_intestatario_tipo || 'STESSO');
  const holderIsClient = ccTipo === 'STESSO' || ccTipo === 'COINTESTATO';
  const holderIsOwner = ccTipo === 'DITTA_PF';
  const holderCf = up(isBusiness ? c.partita_iva || c.cf_azienda : c.codice_fiscale);
  const sepaNome = (ccTipo === 'STESSO' ? '' : up(c.cc_intestatario_nome)) || (holderIsClient ? intestatario : holderIsOwner ? rappNome || [nome, cognome].filter(Boolean).join(' ') : '');
  const sepaCf = (ccTipo === 'STESSO' ? '' : up(c.cc_intestatario_cf)) || (holderIsClient ? holderCf : holderIsOwner ? up(c.rapp_cf || c.codice_fiscale) : '');
  const sepaVia = ccTipo === 'DIVERSO' ? up(c.cc_intestatario_via) : '';
  const sepaCivico = ccTipo === 'DIVERSO' ? up(c.cc_intestatario_civico) : '';
  const sepaCap = ccTipo === 'DIVERSO' ? raw(c.cc_intestatario_cap) : '';
  const sepaComune = ccTipo === 'DIVERSO' ? up(c.cc_intestatario_comune) : '';
  const sepaProv = ccTipo === 'DIVERSO' ? up(c.cc_intestatario_prov) : '';
  const bollettino = c.modalita_pagamento === 'BOLLETTINO';
  // I contatti di un'azienda si aggiornano in Anagrafica come email amministrativa e cellulare del referente
  const cellulare = raw(isBusiness ? c.rapp_cellulare || c.cellulare : c.cellulare || c.rapp_cellulare).replace(/\s+/g, '');

  const spAddr = (sp: Row | undefined) => {
    if (!sp) return { via: '', civ: '', cap: '', comune: '', prov: '' };
    const a = supplyAddressParts(
      { sameAsMain: Number(sp.indirizzo_uguale_principale), via: sp.via, civico: sp.civico, cap: sp.cap, comune: sp.comune, provincia: sp.provincia },
      { via: c.residenza_via, civico: c.residenza_civ, cap: c.residenza_cap, comune: c.residenza_comune, provincia: c.residenza_prov }
    );
    return { via: up(a.via), civ: up(a.civico), cap: raw(a.cap), comune: up(a.comune), prov: up(a.provincia) };
  };
  const la = spAddr(luce);
  const ga = spAddr(gas);
  const usi = parseUsi(gas?.gas_usi_json);
  const luceOffer = pickOffer(ctx, luce?.id, 'LUCE', opts.template?.supplierSlug, source);
  const gasOffer = pickOffer(ctx, gas?.id, 'GAS', opts.template?.supplierSlug, source);
  const mercato = (sp: Row | undefined) => String(sp?.mercato_attuale || '');
  const residente = (sp: Row | undefined): boolean | undefined =>
    !sp || !sp.tipologia_cliente ? undefined : sp.tipologia_cliente === 'dom_res';

  // Uso della fornitura: per un cliente privato vale solo la tipologia scritta nell'utenza
  const isCondominio = c.client_type === 'CONDOMINIUM';
  const uso = (sp: Row | undefined): string => {
    if (!sp) return '';
    if (isCondominio) return 'CONDOMINIO';
    if (isBusiness) return 'ALTRI';
    const t = String(sp.tipologia_cliente || '');
    return t === 'dom_res' ? 'RESIDENTE' : t === 'non_res' ? 'NON_RESIDENTE' : t === 'condominio' ? 'CONDOMINIO' : t ? 'ALTRI' : '';
  };

  const fascia = fasciaKey(c.fascia_oraria_qc);
  return withSupplyAddress({
    // Generali
    oggi,
    oggiOra: `${oggi} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    // Agente del cliente (non chi stampa): nome e codice del suo mandato per il fornitore del modulo, se ne ha uno
    agenteNome: up(agentOf(c, user).fullName),
    agenteCodice: up(seller.code),
    agenzia: up(seller.agency),
    isBusiness,
    isCondominio,
    vulnerabile: !isBusiness && Boolean(c.vulnerabile_flag),
    // Persona
    nome,
    cognome,
    nomeCognome: [nome, cognome].filter(Boolean).join(' ') || intestatario,
    cognomeNome: [cognome, nome].filter(Boolean).join(' ') || intestatario,
    intestatario,
    cf: up(c.codice_fiscale),
    sesso: up(c.sesso),
    nascitaData: fmtDate(c.birth_date),
    nascitaComune: up(c.birth_place),
    nascitaProv: up(c.birth_prov),
    docTipo: DOC_LABELS[String(c.doc_tipo || '')] || up(c.doc_tipo),
    docTipoCodice: up(c.doc_tipo),
    docNumero: up(c.doc_numero),
    docEmessoDa: up(c.doc_emesso_da),
    docRilascio: fmtDate(c.doc_rilascio),
    docScadenza: fmtDate(c.doc_scadenza),
    // Contatti
    email: up(isBusiness ? c.email_amm || c.email : c.email || c.email_amm),
    cellulare,
    telefono: raw(c.telefono_fisso).replace(/\s+/g, ''),
    // Fascia di contatto telefonico (quality call): valore libero o MATTINA / CENTRALE / POMERIGGIO
    fasciaContatto: raw(c.fascia_oraria_qc),
    fasciaMattina: fascia === 'MATTINA',
    fasciaCentrale: fascia === 'CENTRALE',
    fasciaPomeriggio: fascia === 'POMERIGGIO',
    tipoAbitazione: up(c.tipo_abitazione),
    abitazioneCondominio: c.tipo_abitazione === 'CONDOMINIO',
    abitazioneIndipendente: c.tipo_abitazione === 'CASA_INDIPENDENTE',
    pec: up(c.pec),
    // Azienda
    ragioneSociale: isBusiness ? up(c.ragione_sociale) || clientName(c) : '',
    piva: up(c.partita_iva),
    cfAzienda: companyTaxCode(c),
    formaGiuridica: legalForm(c.forma_giuridica, c.ragione_sociale || c.display_name),
    sdi: up(c.sdi),
    ateco: raw(c.ateco),
    settoreMerceologico: up(c.settore_merceologico),
    rea: up(c.rea_number),
    telAziendale: raw(c.tel_aziendale).replace(/\s+/g, ''),
    condominioConAmm: Boolean(c.condominio_con_amm),
    studioAmmNome: up(c.studio_amm_nome),
    studioAmmPiva: up(c.studio_amm_piva),
    studioAmmContatti: raw(c.studio_amm_contatti),
    numUnitaImmobiliari: fmtNum(c.num_unita_immobiliari),
    rappNomeCognome: rappNome,
    rappNome: up(c.rapp_nome),
    rappCognome: up(c.rapp_cognome),
    rappCf: up(c.rapp_cf),
    rappResIndirizzo: joinAddr(up(c.rapp_res_via), up(c.rapp_res_civ)),
    rappResCap: raw(c.rapp_res_cap),
    rappResComune: up(c.rapp_res_comune),
    rappResProv: up(c.rapp_res_prov),
    rappCellulare: raw(c.rapp_cellulare).replace(/\s+/g, ''),
    rappNascitaComune: [up(c.rapp_birth_place), c.rapp_birth_prov ? `(${up(c.rapp_birth_prov)})` : ''].filter(Boolean).join(' '),
    rappNascitaData: fmtDate(c.rapp_birth_date),
    rappDocTipo: DOC_LABELS[String(c.rapp_doc_tipo || '')] || up(c.rapp_doc_tipo),
    rappDocTipoCodice: up(c.rapp_doc_tipo),
    rappDocNumero: up(c.rapp_doc_numero),
    rappDocEmessoDa: up(c.rapp_doc_emesso_da),
    rappDocRilascio: fmtDate(c.rapp_doc_rilascio),
    rappDocScadenza: fmtDate(c.rapp_doc_scadenza),
    // Residenza / sede legale
    resVia,
    resCivico,
    resCap,
    resComune,
    resProv,
    resIndirizzo: joinAddr(resVia, resCivico),
    resIndirizzoCompleto: fullAddr(resVia, resCivico, resCap, resComune, resProv),
    // Recapito fatture
    fattDiversa,
    fattVia,
    fattCivico,
    fattCap,
    fattComune,
    fattProv,
    fattIndirizzo: joinAddr(fattVia, fattCivico),
    fattIndirizzoCompleto: fullAddr(fattVia, fattCivico, fattCap, fattComune, fattProv),
    // Pagamento
    // Con l'addebito scelto ma senza IBAN non si segna né l'uno né l'altro: il dato manca, non è un bollettino
    pagamentoSdd: !bollettino && Boolean(raw(c.iban)),
    pagamentoBollettino: bollettino,
    pagamentoLabel: bollettino ? 'BOLLETTINO' : 'SDD',
    ...splitIban(raw(c.iban)),
    sepaNome,
    sepaCf,
    sepaRelazione: ccTipo === 'DIVERSO' ? up(c.cc_intestatario_relazione) : '',
    sepaVia,
    sepaCivico,
    sepaIndirizzo: joinAddr(sepaVia, sepaCivico),
    sepaCap,
    sepaComune,
    sepaProv,
    sepaDocTipo: ccTipo === 'DIVERSO' ? up(c.cc_intestatario_doc_tipo) : '',
    sepaDocNum: ccTipo === 'DIVERSO' ? up(c.cc_intestatario_doc_num) : '',
    sepaDocEmessoDa: ccTipo === 'DIVERSO' ? up(c.cc_intestatario_doc_emesso_da) : '',
    sepaDocScadenza: ccTipo === 'DIVERSO' ? fmtDate(c.cc_intestatario_doc_scadenza) : '',
    sepaCointNome: c.cc_intestatario_tipo === 'COINTESTATO' ? up(c.cc_secondo_intestatario_nome) : '',
    sepaCointCf: c.cc_intestatario_tipo === 'COINTESTATO' ? up(c.cc_secondo_intestatario_cf) : '',
    bollettaWeb: (c.bolletta_modalita || 'WEB') === 'WEB',
    // Luce
    haLuce: Boolean(luce),
    pod: up(luce?.code).replace(/\s+/g, ''),
    luceVia: la.via,
    luceCivico: la.civ,
    luceIndirizzo: joinAddr(la.via, la.civ),
    luceCap: la.cap,
    luceComune: la.comune,
    luceProv: la.prov,
    luceIndirizzoCompleto: luce ? fullAddr(la.via, la.civ, la.cap, la.comune, la.prov) : '',
    luceConsumo: fmtNum(luce?.consumo_annuo),
    lucePotenza: fmtNum(luce?.potenza_impegnata_kw),
    lucePotDisp: fmtNum(luce?.potenza_disponibile_kw),
    luceTensioneV: TENSION[String(luce?.tensione || '')] || '',
    luceOpzione: up(luce?.opzione_tariffaria),
    luceMonoraria: luce?.opzione_tariffaria === 'MONORARIA',
    luceBioraria: luce?.opzione_tariffaria === 'BIORARIA',
    luceCodiceUso: up(luce?.codice_uso),
    luceFornitore: up(luce?.fornitore_attuale),
    luceDistributore: up(luce?.distributore),
    luceMercatoLibero: Boolean(luce) && mercato(luce) === 'LIBERO',
    luceMercatoTutela: Boolean(luce) && ['TUTELA', 'STG', 'VULNERABILE'].includes(mercato(luce)),
    luceResidente: residente(luce),
    luceUso: uso(luce),
    luceSpesa: fmtNum(luce?.spesa_annua),
    luceTitolo: up(luce?.titolo_immobile),
    offertaLuce: luce ? luceOffer.offer : '',
    cteLuce: luce ? luceOffer.cte : '',
    // Gas
    haGas: Boolean(gas),
    pdr: up(gas?.code).replace(/\s+/g, ''),
    gasVia: ga.via,
    gasCivico: ga.civ,
    gasIndirizzo: joinAddr(ga.via, ga.civ),
    gasCap: ga.cap,
    gasComune: ga.comune,
    gasProv: ga.prov,
    gasIndirizzoCompleto: gas ? fullAddr(ga.via, ga.civ, ga.cap, ga.comune, ga.prov) : '',
    gasConsumo: fmtNum(gas?.consumo_annuo),
    gasFornitore: up(gas?.fornitore_attuale),
    gasDistributore: up(gas?.distributore),
    gasRemi: up(gas?.gas_remi),
    gasMatricola: up(gas?.gas_matricola),
    gasClasseContatore: up(gas?.gas_classe_calibro),
    gasCodiceUso: up(gas?.codice_uso),
    gasResidente: residente(gas),
    gasUso: uso(gas),
    gasMercatoLibero: Boolean(gas) && mercato(gas) === 'LIBERO',
    gasMercatoTutela: Boolean(gas) && ['TUTELA', 'STG', 'VULNERABILE'].includes(mercato(gas)),
    gasSpesa: fmtNum(gas?.spesa_annua),
    gasTitolo: up(gas?.titolo_immobile),
    gasUsoCottura: usi.cottura,
    gasUsoAcqua: usi.acqua,
    ...gasUses(usi, up(gas?.codice_uso)),
    offertaGas: gas ? gasOffer.offer : '',
    cteGas: gas ? gasOffer.cte : '',
    // Utenza dell'indirizzo nei moduli che ne hanno uno solo: vuoto = automatica, 'gas' = scelta in revisione
    fornDa: '',
    // Consensi
    consMarketing: Boolean(c.consenso_marketing),
    consProfilazione: Boolean(c.consenso_profilazione),
    consTerzi: Boolean(c.consenso_terzi),
    // Richiesta di esecuzione anticipata: della pratica che si stampa o, se lì non è indicata, del cliente
    rinunciaRipensamento: Boolean(source?.early_execution ?? c.rinuncia_ripensamento),
    // Presa visione e accettazione onere di recesso anticipato (default non spuntata, attivabile in revisione PDA)
    onereRecesso: false,
    // Tipo operazione della pratica di origine (SWITCH, VOLTURA, SUBENTRO, PRIMA_ATTIVAZIONE, RINNOVO)
    operazione: up(source?.operation_type || 'SWITCH')
  });
}

/** Indirizzo dei moduli con un solo indirizzo di fornitura, tutto dalla stessa utenza: la luce o, se manca o se è scelto in revisione, il gas. */
function withSupplyAddress(d: PdaData): PdaData {
  const has = (s: string) => Boolean(d[`${s}Via`] || d[`${s}Comune`]);
  const from = has('luce') && !(d.fornDa === 'gas' && has('gas')) ? 'luce' : 'gas';
  return { ...d, fornIndirizzoCompleto: d[`${from}IndirizzoCompleto`], fornVia: d[`${from}Via`], fornCivico: d[`${from}Civico`], fornCap: d[`${from}Cap`], fornComune: d[`${from}Comune`], fornProv: d[`${from}Prov`] };
}

/** Etichette e gruppi dei dati mostrati nella revisione prima della compilazione. */
export const PDA_FIELD_LABELS: Array<{ key: string; label: string; group: string; kind?: 'bool' }> = [
  { key: 'cognome', label: 'Cognome', group: 'Intestatario' },
  { key: 'nome', label: 'Nome', group: 'Intestatario' },
  { key: 'cf', label: 'Codice fiscale', group: 'Intestatario' },
  { key: 'sesso', label: 'Sesso (M/F)', group: 'Intestatario' },
  { key: 'nascitaData', label: 'Data di nascita', group: 'Intestatario' },
  { key: 'nascitaComune', label: 'Comune di nascita', group: 'Intestatario' },
  { key: 'nascitaProv', label: 'Provincia di nascita', group: 'Intestatario' },
  { key: 'docTipo', label: 'Tipo documento', group: 'Intestatario' },
  { key: 'docNumero', label: 'Numero documento', group: 'Intestatario' },
  { key: 'docEmessoDa', label: 'Documento emesso da', group: 'Intestatario' },
  { key: 'docRilascio', label: 'Data rilascio documento', group: 'Intestatario' },
  { key: 'docScadenza', label: 'Data scadenza documento', group: 'Intestatario' },
  { key: 'ragioneSociale', label: 'Ragione sociale', group: 'Azienda' },
  { key: 'formaGiuridica', label: 'Forma giuridica', group: 'Azienda' },
  { key: 'piva', label: 'Partita IVA', group: 'Azienda' },
  { key: 'cfAzienda', label: 'Codice fiscale azienda', group: 'Azienda' },
  { key: 'sdi', label: 'Codice destinatario SDI', group: 'Azienda' },
  { key: 'ateco', label: 'Codice ATECO', group: 'Azienda' },
  { key: 'settoreMerceologico', label: 'Settore / attività merceologica', group: 'Azienda' },
  { key: 'rea', label: 'Numero REA', group: 'Azienda' },
  { key: 'studioAmmNome', label: 'Studio di amministrazione', group: 'Condominio' },
  { key: 'studioAmmPiva', label: 'P.IVA / CF studio amministratore', group: 'Condominio' },
  { key: 'studioAmmContatti', label: 'Contatti studio amministratore', group: 'Condominio' },
  { key: 'numUnitaImmobiliari', label: 'N. unità immobiliari', group: 'Condominio' },
  { key: 'rappNomeCognome', label: 'Legale rappresentante', group: 'Azienda' },
  { key: 'rappCf', label: 'CF legale rappresentante', group: 'Azienda' },
  { key: 'rappResIndirizzo', label: 'Residenza del rappresentante: via e civico', group: 'Azienda' },
  { key: 'rappResCap', label: 'Residenza del rappresentante: CAP', group: 'Azienda' },
  { key: 'rappResComune', label: 'Residenza del rappresentante: comune', group: 'Azienda' },
  { key: 'rappResProv', label: 'Residenza del rappresentante: provincia', group: 'Azienda' },
  { key: 'rappDocTipo', label: 'Documento del rappresentante: tipo', group: 'Azienda' },
  { key: 'rappDocNumero', label: 'Documento del rappresentante: numero', group: 'Azienda' },
  { key: 'rappDocEmessoDa', label: 'Documento del rappresentante: emesso da', group: 'Azienda' },
  { key: 'rappDocRilascio', label: 'Documento del rappresentante: data rilascio', group: 'Azienda' },
  { key: 'rappDocScadenza', label: 'Documento del rappresentante: scadenza', group: 'Azienda' },
  { key: 'email', label: 'Email', group: 'Contatti' },
  { key: 'pec', label: 'PEC', group: 'Contatti' },
  { key: 'cellulare', label: 'Cellulare', group: 'Contatti' },
  { key: 'telefono', label: 'Telefono fisso', group: 'Contatti' },
  { key: 'telAziendale', label: 'Telefono aziendale', group: 'Contatti' },
  { key: 'fasciaMattina', label: 'Contatto telefonico: fino alle 12', group: 'Contatti', kind: 'bool' },
  { key: 'fasciaCentrale', label: 'Contatto telefonico: 12-16', group: 'Contatti', kind: 'bool' },
  { key: 'fasciaPomeriggio', label: 'Contatto telefonico: dopo le 16', group: 'Contatti', kind: 'bool' },
  { key: 'resVia', label: 'Via residenza / sede', group: 'Indirizzo' },
  { key: 'resCivico', label: 'Civico', group: 'Indirizzo' },
  { key: 'resCap', label: 'CAP', group: 'Indirizzo' },
  { key: 'resComune', label: 'Comune', group: 'Indirizzo' },
  { key: 'resProv', label: 'Provincia', group: 'Indirizzo' },
  { key: 'iban', label: 'IBAN', group: 'Pagamento' },
  { key: 'sepaNome', label: 'Intestatario conto', group: 'Pagamento' },
  { key: 'sepaCf', label: 'CF / P.IVA intestatario conto', group: 'Pagamento' },
  { key: 'sepaRelazione', label: 'Relazione intestatario conto', group: 'Pagamento' },
  { key: 'sepaIndirizzo', label: 'Indirizzo intestatario conto', group: 'Pagamento' },
  { key: 'sepaCap', label: 'CAP intestatario conto', group: 'Pagamento' },
  { key: 'sepaComune', label: 'Comune intestatario conto', group: 'Pagamento' },
  { key: 'sepaProv', label: 'Provincia intestatario conto', group: 'Pagamento' },
  { key: 'sepaDocNum', label: 'Documento intestatario conto', group: 'Pagamento' },
  { key: 'sepaDocScadenza', label: 'Scadenza documento intestatario conto', group: 'Pagamento' },
  { key: 'sepaCointNome', label: 'Secondo intestatario conto', group: 'Pagamento' },
  { key: 'sepaCointCf', label: 'CF secondo intestatario conto', group: 'Pagamento' },
  { key: 'pagamentoSdd', label: 'Addebito diretto SDD', group: 'Pagamento', kind: 'bool' },
  { key: 'pagamentoBollettino', label: 'Bollettino postale', group: 'Pagamento', kind: 'bool' },
  { key: 'bollettaWeb', label: 'Bolletta digitale', group: 'Pagamento', kind: 'bool' },
  { key: 'pod', label: 'POD', group: 'Luce' },
  { key: 'offertaLuce', label: 'Offerta luce', group: 'Luce' },
  { key: 'luceVia', label: 'Via fornitura luce', group: 'Luce' },
  { key: 'luceCivico', label: 'Civico fornitura luce', group: 'Luce' },
  { key: 'luceCap', label: 'CAP fornitura luce', group: 'Luce' },
  { key: 'luceComune', label: 'Comune fornitura luce', group: 'Luce' },
  { key: 'luceProv', label: 'Provincia fornitura luce', group: 'Luce' },
  { key: 'luceConsumo', label: 'Consumo annuo (kWh)', group: 'Luce' },
  { key: 'lucePotenza', label: 'Potenza impegnata (kW)', group: 'Luce' },
  { key: 'luceFornitore', label: 'Fornitore attuale luce', group: 'Luce' },
  { key: 'luceDistributore', label: 'Distributore', group: 'Luce' },
  { key: 'luceCodiceUso', label: "Codice d'uso luce", group: 'Luce' },
  { key: 'luceMonoraria', label: 'Opzione monoraria', group: 'Luce', kind: 'bool' },
  { key: 'luceBioraria', label: 'Opzione bioraria', group: 'Luce', kind: 'bool' },
  { key: 'pdr', label: 'PDR', group: 'Gas' },
  { key: 'offertaGas', label: 'Offerta gas', group: 'Gas' },
  { key: 'gasVia', label: 'Via fornitura gas', group: 'Gas' },
  { key: 'gasCivico', label: 'Civico fornitura gas', group: 'Gas' },
  { key: 'gasCap', label: 'CAP fornitura gas', group: 'Gas' },
  { key: 'gasComune', label: 'Comune fornitura gas', group: 'Gas' },
  { key: 'gasProv', label: 'Provincia fornitura gas', group: 'Gas' },
  { key: 'gasConsumo', label: 'Consumo annuo (Smc)', group: 'Gas' },
  { key: 'gasFornitore', label: 'Fornitore attuale gas', group: 'Gas' },
  { key: 'gasDistributore', label: 'Distributore gas', group: 'Gas' },
  { key: 'gasRemi', label: 'REMI', group: 'Gas' },
  { key: 'gasMatricola', label: 'Matricola contatore', group: 'Gas' },
  { key: 'gasClasseContatore', label: 'Classe contatore (es. G4)', group: 'Gas' },
  { key: 'gasCodiceUso', label: "Codice / categoria d'uso gas", group: 'Gas' },
  { key: 'consMarketing', label: 'Consenso marketing', group: 'Consensi', kind: 'bool' },
  { key: 'consProfilazione', label: 'Consenso profilazione', group: 'Consensi', kind: 'bool' },
  { key: 'consTerzi', label: 'Consenso comunicazione a terzi', group: 'Consensi', kind: 'bool' },
  { key: 'rinunciaRipensamento', label: 'Richiesta di esecuzione anticipata', group: 'Consensi', kind: 'bool' },
  { key: 'onereRecesso', label: 'Presa visione e accettazione onere di recesso anticipato (24 mesi)', group: 'Consensi', kind: 'bool' },
  { key: 'agenteNome', label: 'Agente / venditore', group: 'Agente' },
  { key: 'agenteCodice', label: 'Codice venditore', group: 'Agente' },
  { key: 'agenzia', label: 'Agenzia', group: 'Agente' }
];

/**
 * Usi del gas per i moduli: quelli spuntati nell'utenza oppure, se non ce ne sono, la categoria letta in bolletta.
 * C2 e C3 dicono "cottura e/o acqua calda" senza distinguere: vale solo per i moduli con la casella unica (gasUsoCottAcqua).
 */
function gasUses(u: { risc: boolean; cottura: boolean; acqua: boolean; tec: boolean }, code: string): Pick<PdaData, string> {
  const ticked = u.risc || u.cottura || u.acqua || u.tec;
  const cat = ticked ? '' : code.match(/^(C[123]|T1)(?!\d)/)?.[1] || '';
  return { gasUsoRisc: u.risc || cat === 'C1' || cat === 'C3', gasUsoTec: u.tec || cat === 'T1', gasUsoCottAcqua: u.cottura || u.acqua || cat === 'C2' || cat === 'C3' };
}

/** Ricalcola i campi derivati dopo le modifiche manuali dell'agente. */
export function applyOverrides(base: PdaData, overrides: Record<string, unknown> | undefined): PdaData {
  const d: PdaData = { ...base };
  if (!overrides) return d;
  for (const [k, v] of Object.entries(overrides)) {
    if (!(k in base)) continue;
    if (typeof base[k] === 'boolean' || typeof v === 'boolean') d[k] = Boolean(v);
    else d[k] = v === null || v === undefined ? '' : String(v);
  }
  if ('iban' in overrides) Object.assign(d, splitIban(String(d.iban || '')));
  const t = (k: string) => String(d[k] || '').trim();
  const changed = (...keys: string[]) => keys.some((k) => k in overrides);
  if (changed('nome', 'cognome')) {
    d.nomeCognome = [t('nome'), t('cognome')].filter(Boolean).join(' ');
    d.cognomeNome = [t('cognome'), t('nome')].filter(Boolean).join(' ');
  }
  else if (changed('nomeCognome')) d.cognomeNome = d.nomeCognome;
  if (changed('nome', 'cognome', 'nomeCognome') && !d.isBusiness) d.intestatario = d.nomeCognome;
  // Nome e cognome corretti insieme in revisione: non si indovina dove dividerli, vanno interi nel primo dei due campi
  if (changed('rappNomeCognome') && d.rappNomeCognome !== base.rappNomeCognome) Object.assign(d, { rappCognome: d.rappNomeCognome, rappNome: '' });
  if (changed('ragioneSociale') && d.isBusiness) d.intestatario = d.ragioneSociale;
  // Il conto intestato al cliente segue le correzioni dell'intestatario
  if (!changed('sepaNome') && base.sepaNome === base.intestatario) d.sepaNome = d.intestatario;
  const holderCf = (x: PdaData) => (x.isBusiness ? x.piva || x.cfAzienda : x.cf);
  if (!changed('sepaCf') && base.sepaCf === holderCf(base)) d.sepaCf = holderCf(d);
  // Addebito: vale la spunta dell'agente, altrimenti la scelta della scheda con l'IBAN (anche scritto adesso)
  if (changed('pagamentoSdd') && d.pagamentoSdd) d.pagamentoBollettino = false;
  else if (changed('pagamentoBollettino') && d.pagamentoBollettino) d.pagamentoSdd = false;
  else if (!changed('pagamentoSdd')) d.pagamentoSdd = !d.pagamentoBollettino && Boolean(t('iban'));
  d.pagamentoLabel = d.pagamentoBollettino ? 'BOLLETTINO' : 'SDD';
  if (changed('docTipo')) d.docTipoCodice = docCode(d.docTipo);
  if (changed('rappDocTipo')) d.rappDocTipoCodice = docCode(d.rappDocTipo);
  if (changed('cellulare') && d.isBusiness) d.rappCellulare = d.cellulare;
  d.resIndirizzo = joinAddr(String(d.resVia || ''), String(d.resCivico || ''));
  d.resIndirizzoCompleto = fullAddr(String(d.resVia || ''), String(d.resCivico || ''), String(d.resCap || ''), String(d.resComune || ''), String(d.resProv || ''));
  if (!d.fattDiversa) {
    Object.assign(d, {
      fattVia: d.resVia, fattCivico: d.resCivico, fattCap: d.resCap, fattComune: d.resComune, fattProv: d.resProv,
      fattIndirizzo: d.resIndirizzo, fattIndirizzoCompleto: d.resIndirizzoCompleto
    });
  }
  for (const s of ['luce', 'gas']) {
    if (changed(`${s}Indirizzo`)) {
      d[`${s}Via`] = d[`${s}Indirizzo`];
      d[`${s}Civico`] = '';
    }
    if (['Indirizzo', 'Via', 'Civico', 'Cap', 'Comune', 'Prov'].some((k) => changed(`${s}${k}`))) {
      d[`${s}Indirizzo`] = joinAddr(t(`${s}Via`), t(`${s}Civico`));
      d[`${s}IndirizzoCompleto`] = fullAddr(t(`${s}Via`), t(`${s}Civico`), t(`${s}Cap`), t(`${s}Comune`), t(`${s}Prov`));
    }
  }
  if (changed('gasCodiceUso') && !base.gasUsoCottura && !base.gasUsoAcqua) Object.assign(d, gasUses({ risc: false, cottura: false, acqua: false, tec: false }, up(d.gasCodiceUso)));
  if ('pod' in overrides) d.haLuce = Boolean(d.pod) || Boolean(base.haLuce);
  if ('pdr' in overrides) d.haGas = Boolean(d.pdr) || Boolean(base.haGas);
  return withSupplyAddress(d);
}
