import { tr } from '../i18n';

/**
 * Esempi mostrati nei campi vuoti (`placeholder`): dati inventati, uguali in tutti i moduli. Non sostituiscono
 * l'etichetta e non vengono mai salvati. Le chiavi sono i nomi dei campi della scheda cliente.
 */
const CF = tr('Es. RSSMRA80A01F205X');
const CAP = tr('Es. 37121');
const VIA = tr('Es. VIA ROMA');
const CIVICO = tr('Es. 12/A');
const PROV = tr('Es. VR');
const COMUNE = tr('Es. VERONA');
const PHONE = tr('Es. 333 1234567');
const LANDLINE = tr('Es. 045 1234567');
const MAIL = tr('Es. nome@example.com');
const COGNOME = tr('Es. ROSSI');
const NOME = tr('Es. MARIO');
const PIVA = tr('Es. 12345678903');
const DOC = tr('Es. CA12345AB');

export const EXAMPLE = {
  cognome: COGNOME, nome: NOME, rappCognome: COGNOME, rappNome: NOME, ragioneSociale: tr('Es. BAR CENTRALE SRL'),
  codiceFiscale: CF, rappCf: CF, cfAzienda: PIVA, partitaIva: PIVA, sesso: tr('Es. M'),
  cellulare: PHONE, telefono: LANDLINE, email: MAIL, pec: tr('Es. azienda@example.com'),
  via: VIA, civico: CIVICO, scalaInterno: tr('Es. Scala B, int. 4'), cap: CAP, comune: COMUNE, provincia: PROV,
  documento: DOC, emessoDa: tr('Es. COMUNE DI VERONA'), iban: tr('Es. IT60X0542811101000000123456'),
  cittadinanza: tr('Es. ITALIANA'), permesso: tr('Es. I12345678'), ateco: tr('Es. 56.10.11'), sdi: tr('Es. ABC1234'), rea: tr('Es. VR-123456'),
  settore: tr('Es. Ristorazione'), studio: tr('Es. STUDIO BIANCHI'),
  pod: tr('Es. IT001E12345678'), pdr: tr('Es. 01234567890123'), fornitore: tr('Es. Alfa Energia'), distributore: tr('Es. Rete Prova Spa'),
  consumoLuce: tr('Es. 2700'), consumoGas: tr('Es. 1400'), spesa: tr('Es. 850'), potenza: tr('Es. 3'), potenzaDisponibile: tr('Es. 3,3'),
  remi: tr('Es. 34567800'), matricola: tr('Es. 12345678'), lettura: tr('Es. 1250'), classe: tr('Es. G4'), profilo: tr('Es. C3E1'), codiceUso: tr('Es. C1'),
  foglio: tr('Es. 12'), particella: tr('Es. 345'), subalterno: tr('Es. 6'),
  offerta: tr('Es. Casa Sicura 24'), durata: tr('Es. 12'), importo: tr('Es. 50,00'), agente: tr('Es. AG001'),
  fascia: tr('Es. 14-16'), luogoData: tr('Es. Verona, 10/01/2027'), note: tr('Es. Richiamare dopo le 18')
} as const;
