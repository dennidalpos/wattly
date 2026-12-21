import { plugin } from '../plugins/index.js';
import type { PdaTemplate } from './pda-types.js';
/*
 * Chiavi disponibili in PdaData (costruite dal server a partire da cliente, utenze, contratto e agente):
 *
 *  Generali   : oggi, oggiOra, agenteNome, agenteCodice, agenzia, isBusiness, isCondominio, vulnerabile
 *  Persona    : nome, cognome, nomeCognome, cognomeNome, cf, sesso, nascitaData, nascitaComune, nascitaProv,
 *               docTipo, docNumero, docEmessoDa, docRilascio, docScadenza
 *  Contatti   : email, cellulare, telefono, pec
 *  Azienda    : ragioneSociale, intestatario, piva, cfAzienda, formaGiuridica, sdi, ateco, telAziendale,
 *               rappNomeCognome, rappNome, rappCognome, rappCf, rappCellulare, rappResIndirizzo, rappResCap, rappResComune, rappResProv
 *  Residenza/sede: resVia, resCivico, resCap, resComune, resProv, resIndirizzo, resIndirizzoCompleto
 *  Recapito fatture: fattVia, fattCivico, fattCap, fattComune, fattProv, fattIndirizzoCompleto, fattDiversa
 *  Pagamento  : pagamentoSdd, pagamentoBollettino, pagamentoLabel, iban, ibanPaese, ibanCheck, ibanCin, ibanAbi, ibanCab, ibanConto,
 *               sepaNome, sepaCf, sepaCointNome, sepaCointCf, bollettaWeb
 *  Luce       : haLuce, pod, luceVia, luceCivico, luceIndirizzo, luceCap, luceComune, luceProv, luceIndirizzoCompleto,
 *               luceConsumo, lucePotenza, lucePotDisp, luceTensioneV, luceFornitore, luceDistributore,
 *               luceMercatoLibero, luceMercatoTutela, luceResidente, luceUso (RESIDENTE, NON_RESIDENTE, ALTRI, CONDOMINIO), luceSpesa, luceTitolo, offertaLuce, cteLuce
 *  Gas        : haGas, pdr, gasVia, gasCivico, gasIndirizzo, gasCap, gasComune, gasProv, gasIndirizzoCompleto,
 *               gasConsumo, gasFornitore, gasRemi, gasMatricola, gasResidente, gasUso (come luceUso), gasMercatoLibero, gasMercatoTutela, gasSpesa, gasTitolo,
 *               gasUsoRisc, gasUsoCottura, gasUsoAcqua, gasUsoCottAcqua (cottura e/o acqua calda), gasUsoTec, offertaGas, cteGas
 *  Fornitura  : fornVia, fornCivico, fornCap, fornComune, fornProv, fornIndirizzoCompleto (moduli con un solo indirizzo, da segnare
 *               con singleSupplyAddress: luce o, se manca, gas; fornDa = 'gas' se in revisione si sceglie il gas)
 *  Consensi   : consMarketing, consProfilazione, consTerzi, rinunciaRipensamento
 *  Lotto v6   : settoreMerceologico, fasciaContatto, fasciaMattina/Centrale/Pomeriggio, tipoAbitazione,
 *               abitazioneCondominio, abitazioneIndipendente, luceOpzione, luceMonoraria, luceBioraria,
 *               luceCodiceUso, gasClasseContatore, gasCodiceUso
 */

/** Elenco dei modelli: uno per PDF di proposta, forniti dai moduli privati dell'installazione (vuoto senza moduli). */
export const PDA_TEMPLATES: PdaTemplate[] = [...(plugin.pdaTemplates || [])];
