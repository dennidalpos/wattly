import React, { createContext, useContext } from 'react';
import { Mail, MessageCircle, Phone, Send } from 'lucide-react';
import { callNumber, isPhone, mailAddress, mobileNumber, phoneNumbers, telHref, type Channel } from '@shared/contact';
import { useToast } from '../ui';
import { tr } from '../../i18n';

const LINK = 'inline-block max-md:py-1 text-brand hover:underline';

/** `area`: dove cresce l'area da cliccare, se sopra o sotto ci sono altri collegamenti. */
export function PhoneLinks({ value, area = 'md:tap-link' }: { value?: string | null; area?: string }) {
  return (
    <>
      {phoneNumbers(value).map((p, i) => (
        <React.Fragment key={`${i}-${p}`}>
          {i > 0 && ' / '}
          {isPhone(p) ? <a href={telHref(p)} title={tr('Chiama {{phone}}', { phone: p })} className={`${LINK} ${area} whitespace-nowrap`}>{p}</a> : p}
        </React.Fragment>
      ))}
    </>
  );
}

export function EmailLink({ value, area = 'md:tap-link' }: { value?: string | null; area?: string }) {
  if (!value) return null;
  return value.includes('@') ? <a href={`mailto:${value}`} title={value} className={`${LINK} ${area} max-w-full truncate align-bottom`}>{value}</a> : <>{value}</>;
}

export interface ContactTarget { clientId: number; name: string; phone?: string | null; landline?: string | null; email?: string | null; onLogged?: () => void }

export const CHANNEL_NAME: Record<Channel | 'call', string> = { call: tr('Chiama'), whatsapp: 'WhatsApp', telegram: 'Telegram', mail: tr('Mail') };
export const channelMissing = (channel: Channel | 'call', { phone, landline, email }: { phone?: string | null; landline?: string | null; email?: string | null }): string | null =>
  channel === 'mail' ? (mailAddress(email) ? null : tr('Manca un\'email valida nella scheda del cliente.'))
    : channel === 'call' ? (callNumber(phone, landline) ? null : tr('Manca il telefono nella scheda del cliente.'))
      : mobileNumber(phone) ? null : tr('Serve un numero di cellulare nella scheda del cliente.');

/** Apre la finestra comune (`ContactDialogProvider`): scrivere al cliente, o annotare la telefonata. */
export const ContactContext = createContext<(target: ContactTarget, channel: Channel | 'call') => void>(() => undefined);

const ICONS = { call: Phone, whatsapp: MessageCircle, telegram: Send, mail: Mail };

/** Chiama, WhatsApp, Telegram, Mail, a icone. Il tasto senza recapito resta spento e dice perché. */
export function ContactBar(target: ContactTarget) {
  const open = useContext(ContactContext);
  const toast = useToast();
  return (
    <span role="group" aria-label={tr('Contatta {{name}}', { name: target.name })} className="inline-flex min-w-14 max-xl:flex-wrap xl:shrink-0 items-center">
      {(['call', 'whatsapp', 'telegram', 'mail'] as const).map((channel) => {
        const Icon = ICONS[channel];
        const missing = channelMissing(channel, target);
        const props = {
          'aria-label': `${CHANNEL_NAME[channel]}: ${target.name}`,
          title: missing || CHANNEL_NAME[channel],
          className: `inline-flex items-center justify-center p-1.5 max-md:size-9 rounded-md focus-ring ${missing ? 'cursor-not-allowed text-muted opacity-50' : 'cursor-pointer text-brand hover:bg-sky-100'}`
        };
        const body = <Icon className="w-4 h-4" aria-hidden="true" />;
        if (missing) return <button key={channel} type="button" aria-disabled="true" onClick={() => toast.info(missing)} {...props}>{body}</button>;
        return channel === 'call'
          ? <a key={channel} href={telHref(phoneNumbers(callNumber(target.phone, target.landline)).find(isPhone)!)} onClick={() => open(target, 'call')} {...props}>{body}</a>
          : <button key={channel} type="button" onClick={() => open(target, channel)} {...props}>{body}</button>;
      })}
    </span>
  );
}
