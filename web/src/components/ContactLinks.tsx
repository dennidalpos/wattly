import React from 'react';
import { tr } from '../i18n';

/** Uno o più numeri scritti nello stesso campo ("333 1234567 / 02 1234567"): ognuno si può chiamare. */
export const phoneNumbers = (value?: string | null): string[] => (value || '').split(/[/;,]/).map((s) => s.trim()).filter(Boolean);
const digits = (phone: string): string => phone.replace(/[^\d+]/g, '');
export const isPhone = (phone: string): boolean => digits(phone).length >= 6;
export const telHref = (phone: string): string => `tel:${digits(phone)}`;

const LINK = 'inline-block max-md:py-1 text-sky-800 hover:underline';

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
