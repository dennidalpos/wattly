/**
 * Immagini che possono essere il logo di un fornitore, lette dalla pagina iniziale del suo sito ufficiale.
 * L'indirizzo lo scrive l'utente e la scelta è sua. Solo HTTPS verso indirizzi pubblici (mai la rete dell'ufficio),
 * con limiti di peso e di tempo; il tipo si ricava dal contenuto.
 */
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { HttpError } from '../../middleware/auth.js';
import { LOGO_MAX_BYTES } from '../system/settings.js';
import { logoType } from './supplier-logos.js';

const PAGE_MAX = 4 * 1024 * 1024;
const MAX_CHOICES = 8;

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(ip, bits, 'ipv4');

/** Solo indirizzi pubblici; in IPv6 soltanto quelli globali (2000::/3), esclusi i passaggi verso IPv4. */
export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  return net.isIPv6(ip) && /^[23][0-9a-f]{3}:/i.test(ip) && !/^(?:2002|2001:0{0,4}):/i.test(ip);
}

/** Il controllo sta nella risoluzione usata davvero dalla connessione: un nome che cambia indirizzo non lo aggira. */
const publicLookup: net.LookupFunction = (host, options, cb) => {
  dns.lookup(host, { ...options, all: true }, (err, list) => {
    if (err) return cb(err, '', 4);
    const found = list.filter((a) => isPublicAddress(a.address));
    if (!found.length || found.length !== list.length) return cb(Object.assign(new Error('indirizzo non pubblico'), { code: 'EPRIVATE' }), '', 4);
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, l: dns.LookupAddress[]) => void)(null, found);
    cb(null, found[0].address, found[0].family);
  });
};

export function siteUrl(value: string, base?: string): URL | null {
  let url: URL;
  try { url = new URL(value, base); } catch { return null; }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password || net.isIP(host) || !host.includes('.')) return null;
  return url;
}

function get(url: URL, max: number, hops = 4): Promise<{ body: Buffer; url: URL }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup: publicLookup, signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Wattly)', 'Accept-Language': 'it', 'Accept-Encoding': 'gzip, br', Accept: '*/*' } }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        const next = siteUrl(res.headers.location, url.href);
        if (!next || hops === 0) return reject(new Error('reindirizzamento non ammesso'));
        return resolve(get(next, max, hops - 1));
      }
      if (status !== 200) { res.destroy(); return reject(new Error(`HTTP ${status}`)); }
      const enc = res.headers['content-encoding'];
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const parts: Buffer[] = [];
      let size = 0;
      res.on('error', reject);
      stream.on('error', reject);
      stream.on('data', (d: Buffer) => {
        size += d.length;
        if (size > max) { req.destroy(); reject(new Error('file troppo grande')); return; }
        parts.push(d);
      });
      stream.on('end', () => resolve({ body: Buffer.concat(parts), url }));
    });
    req.on('error', reject);
  });
}

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
};

/** Indirizzi delle immagini che sembrano un logo, dalla più probabile. */
export function logoCandidates(html: string, base: string): string[] {
  const found = new Map<string, number>();
  const put = (src: string, score: number) => {
    const url = src && !src.startsWith('data:') ? siteUrl(src, base)?.href : undefined;
    if (url && score > (found.get(url) ?? -1)) found.set(url, score);
  };
  const site = new URL(base).hostname.split('.').slice(-2)[0];
  for (const m of html.matchAll(/"logo"\s*:\s*(?:\{[^{}]*?"(?:url|contentUrl)"\s*:\s*)?"([^"]+)"/g)) put(m[1].replace(/\\\//g, '/'), 90);
  let n = 0;
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    n++;
    const src = attr(m[0], 'data-src') || attr(m[0], 'src');
    const words = `${src.replace(/^(?:https?:)?\/\/[^/]+/i, '')} ${attr(m[0], 'class')} ${attr(m[0], 'id')} ${attr(m[0], 'alt')} ${attr(m[0], 'title')}`.toLowerCase();
    if (!words.includes('logo') && !attr(m[0], 'alt').toLowerCase().includes(site)) continue;
    put(src, 60 + (words.includes(site) ? 20 : 0) - Math.min(n, 25));
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attr(m[0], 'rel').toLowerCase();
    if (rel.includes('icon') && !rel.includes('mask')) put(attr(m[0], 'href'), rel.includes('apple') ? 30 : /\.svg/i.test(attr(m[0], 'href')) ? 28 : 15);
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([u]) => u);
}

export interface SiteLogos { site: string; choices: Array<{ url: string; image: string }> }

export async function findSiteLogos(value: string): Promise<SiteLogos> {
  const raw = value.trim();
  const url = siteUrl(/^[a-z]+:\/\//i.test(raw) ? raw.replace(/^http:/i, 'https:') : `https://${raw}`);
  if (!url) throw new HttpError(400, 'Scrivi l\'indirizzo del sito del fornitore, per esempio www.esempio.it');
  let page: { body: Buffer; url: URL };
  try {
    page = await get(url, PAGE_MAX);
  } catch (e) {
    console.error(`[Loghi] ${url.hostname}: ${(e as Error).message}`);
    throw new HttpError(502, 'Il sito non risponde o non permette la lettura: scarica tu il logo e caricalo a mano');
  }
  const urls = logoCandidates(page.body.toString('utf8'), page.url.href).slice(0, MAX_CHOICES * 2);
  const images = await Promise.all(urls.map(async (u) => {
    try {
      const { body } = await get(new URL(u), LOGO_MAX_BYTES);
      const type = logoType(body);
      return type ? { url: u, image: `data:${type};base64,${body.toString('base64')}` } : null;
    } catch { return null; }
  }));
  const seen = new Set<string>();
  const choices = images.filter((i): i is { url: string; image: string } => i !== null && !seen.has(i.image) && Boolean(seen.add(i.image))).slice(0, MAX_CHOICES);
  return { site: page.url.origin, choices };
}
