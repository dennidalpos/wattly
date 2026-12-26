/**
 * Cellulare, fisso ed email da usare per contattare il cliente (tabella `t`): i suoi, altrimenti quelli del rappresentante o dell'amministrazione.
 * Il fisso è a parte: serve solo per chiamare, quando il cellulare manca.
 */
export const contactColumns = (t = 'cl') => `COALESCE(NULLIF(TRIM(${t}.cellulare), ''), ${t}.rapp_cellulare) as contactPhone,
  CASE WHEN ${t}.client_type = 'PRIVATE' THEN COALESCE(NULLIF(TRIM(${t}.telefono_fisso), ''), NULLIF(TRIM(${t}.tel_aziendale), ''))
    ELSE COALESCE(NULLIF(TRIM(${t}.tel_aziendale), ''), NULLIF(TRIM(${t}.telefono_fisso), '')) END as contactLandline,
  COALESCE(NULLIF(TRIM(${t}.email), ''), ${t}.email_amm) as contactEmail`;
export const CONTACT_COLUMNS = contactColumns();
