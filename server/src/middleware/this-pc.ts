/**
 * Riconosce chi usa Wattly dallo stesso PC dove è in funzione: solo lui può scegliere la prima password dell'amministratore.
 * Conta l'indirizzo vero della connessione, mai quello dichiarato nelle intestazioni (`req.ip` può seguirle, con TRUST_PROXY).
 * L'indirizzo da solo non basta: la richiesta può partire da un sito aperto nel browser di questo PC, o arrivare da un proxy
 * che gira qui. Per questo si guardano anche il nome chiesto, il sito di partenza e le tracce lasciate dai proxy.
 */
import type { IncomingMessage } from 'node:http';
import net from 'node:net';
import os from 'node:os';

/** Intestazioni aggiunte da proxy e tunnel: chi c'è dietro non si può sapere. */
const PROXY_HEADER = /^(via|forwarded|.*-forwarded(-.*)?|x-original-.*|x-arr-.*|cf-.*|(.*-)?(client|real)-ip)$/;
const LINK_LOCAL = /^fe[89ab]/i;

export const ownAddresses = (): string[] => Object.values(os.networkInterfaces()).flatMap((list) => list ?? []).map((a) => a.address);

/** Indirizzo di questo PC: quello interno (anche scritto da IPv4 a IPv6) o quello di una sua scheda di rete. */
export function isOwnAddress(address: string | undefined, own: string[]): boolean {
  if (!address || address.includes('%') || !net.isIP(address)) return false;
  const list = new net.BlockList();
  list.addSubnet('127.0.0.0', 8);
  list.addAddress('::1', 'ipv6');
  // Un indirizzo fe80 è unico solo sul suo cavo: su un'altra scheda può averlo un altro PC
  for (const a of own) if (net.isIP(a) && !LINK_LOCAL.test(a)) list.addAddress(a, net.isIPv6(a) ? 'ipv6' : 'ipv4');
  return list.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** La connessione parte da questo PC. Un indirizzo fe80 vale solo se è lo stesso ai due capi, scheda compresa. */
export function isOwnConnection(remote: string | undefined, local: string | undefined, own: string[]): boolean {
  if (remote && LINK_LOCAL.test(remote)) return remote.includes('%') && remote === local;
  return isOwnAddress(remote, own);
}

/** Nome chiesto dal browser: localhost, il nome del PC o un suo indirizzo. Un sito che punta qui (DNS rebinding) porta il proprio. */
export function isOwnHost(host: string | undefined, own: string[], name = os.hostname()): boolean {
  const m = /^(?:\[([0-9a-f:.]+)\]|([^:[\]]+))(?::\d{1,5})?$/i.exec(host ?? '');
  const asked = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  return asked !== '' && (asked === 'localhost' || asked === name.toLowerCase() || isOwnAddress(asked, own));
}

type Received = Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string; localAddress?: string; encrypted?: boolean } };

export function isThisPc(req: Received, own = ownAddresses(), name = os.hostname()): boolean {
  const { host, origin, 'sec-fetch-site': site } = req.headers;
  return isOwnConnection(req.socket.remoteAddress, req.socket.localAddress, own)
    && !Object.keys(req.headers).some((h) => PROXY_HEADER.test(h))
    && isOwnHost(host, own, name)
    // Il browser li scrive da sé e una pagina non li può cambiare; un programma non li manda
    && (origin === undefined || origin.toLowerCase() === `${req.socket.encrypted ? 'https' : 'http'}://${host}`.toLowerCase())
    && (site === undefined || site === 'same-origin');
}
