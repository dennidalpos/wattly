import React, { createContext, useContext } from 'react';
import { Mail, MessageCircle, Phone, Send } from 'lucide-react';
import { isPhone, mailAddress, mobileNumber, phoneNumbers, telHref, type Channel } from '@shared/contact';
import { useToast } from './ui';
import { tr } from '../i18n';

const LINK = 'inline-block max-md:py-1 text-brand hover:underline';

export function PhoneLinks({ value }: { value?: string | null }) {
  return (
    <>
      {phoneNumbers(value).map((p, i) => (
        <React.Fragment key={`${i}-${p}`}>
          {i > 0 && ' / '}
          {isPhone(p) ? <a href={telHref(p)} title={tr('Chiama {{phone}}', { phone: p })} className={`${LINK} whitespace-nowrap`}>{p}</a> : p}
        </React.Fragment>
      ))}
    </>
  );
}

export function EmailLink({ value }: { value?: string | null }) {
  if (!value) return null;
  return value.includes('@') ? <a href={`mailto:${value}`} title={value} className={`${LINK} max-w-full truncate align-bottom`}>{value}</a> : <>{value}</>;
}

export interface ContactTarget { clientId: number; name: string; phone?: string | null; email?: string | null; onLogged?: () => void }

export const CHANNEL_NAME: Record<Channel | 'call', string> = { call: tr('Chiama'), whatsapp: 'WhatsApp', telegram: 'Telegram', mail: tr('Mail') };
export const channelMissing = (channel: Channel | 'call', { phone, email }: { phone?: string | null; email?: string | null }): string | null =>
  channel === 'mail' ? (mailAddress(email) ? null : tr('Manca un\'email valida nella scheda del cliente.'))
    : channel === 'call' ? (phoneNumbers(phone).some(isPhone) ? null : tr('Manca il telefono nella scheda del cliente.'))
      : mobileNumber(phone) ? null : tr('Serve un numero di cellulare nella scheda del cliente.');

/** Apre la finestra comune (`ContactDialogProvider`): scrivere al cliente, o annotare la telefonata. */
export const ContactContext = createContext<(target: ContactTarget, channel: Channel | 'call') => void>(() => undefined);

const ICONS = { call: Phone, whatsapp: MessageCircle, telegram: Send, mail: Mail };

/** Chiama, WhatsApp, Telegram, Mail. Il tasto senza recapito resta spento e dice perché. `compact`: solo icone, per elenchi. */
export function ContactBar({ compact = false, ...target }: ContactTarget & { compact?: boolean }) {
  const open = useContext(ContactContext);
  const toast = useToast();
  const box = compact ? 'p-1.5 max-md:p-2 rounded-md' : 'px-2.5 py-1.5 rounded-md border border-field bg-white text-xs font-medium';
  return (
    <span role="group" aria-label={tr('Contatta {{name}}', { name: target.name })} className={`inline-flex flex-wrap items-center ${compact ? '' : 'gap-1.5'}`}>
      {(['call', 'whatsapp', 'telegram', 'mail'] as const).map((channel) => {
        const Icon = ICONS[channel];
        const missing = channelMissing(channel, target);
        const props = {
          'aria-label': `${CHANNEL_NAME[channel]}: ${target.name}`,
          title: missing || (compact ? CHANNEL_NAME[channel] : undefined),
          className: `${box} inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-sky-600 ${missing ? `cursor-not-allowed text-muted ${compact ? 'opacity-50' : 'border-dashed'}` : 'cursor-pointer text-brand hover:bg-sky-100'}`
        };
        const body = <><Icon className="w-4 h-4" aria-hidden="true" />{!compact && CHANNEL_NAME[channel]}</>;
        if (missing) return <button key={channel} type="button" aria-disabled="true" onClick={() => toast.info(missing)} {...props}>{body}</button>;
        return channel === 'call'
          ? <a key={channel} href={telHref(phoneNumbers(target.phone).find(isPhone)!)} onClick={() => open(target, 'call')} {...props}>{body}</a>
          : <button key={channel} type="button" onClick={() => open(target, channel)} {...props}>{body}</button>;
      })}
    </span>
  );
}
