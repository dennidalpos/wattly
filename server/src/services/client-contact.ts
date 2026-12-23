/** Telefono ed email da usare per contattare il cliente (tabella `cl`): i suoi, altrimenti quelli del rappresentante o dell'amministrazione. */
export const CONTACT_COLUMNS = `COALESCE(NULLIF(TRIM(cl.cellulare), ''), cl.rapp_cellulare) as contactPhone, COALESCE(NULLIF(TRIM(cl.email), ''), cl.email_amm) as contactEmail`;
