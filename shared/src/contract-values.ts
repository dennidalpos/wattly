/** Valori ammessi per una pratica: gli stessi per il server che controlla e per gli elenchi dell'interfaccia. */
export const CONTRACT_STATUS_CODES = ['BOZZA', 'FIRMATO', 'IN_LAVORAZIONE', 'QUALITY_CALL_OTP', 'ATTIVO', 'DA_FATTURARE', 'PAGATO', 'KO', 'SCADUTO', 'SUPERATO', 'CHIUSO'] as const;
export const OPERATION_CODES = ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO', 'STORICO_BOLLETTA'] as const;
export const COMMODITY_CODES = ['LUCE', 'GAS', 'DUAL'] as const;
