/**
 * Testo dell'avvio con un indirizzo che si può aprire. `0.0.0.0` e `::` vogliono dire "tutte le schede di rete":
 * su Windows il browser non li apre, quindi si mostra `localhost`.
 */
export function listenMessage(host: string, port: number, useHttps: boolean): string {
  const everywhere = host === '0.0.0.0' || host === '::';
  const name = everywhere ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  const url = `${useHttps ? 'https' : 'http'}://${name}:${port}`;
  return `[Wattly] In ascolto su ${url}${everywhere ? " (dagli altri PC della rete: l'indirizzo IP di questo PC al posto di localhost)" : ''}`;
}
