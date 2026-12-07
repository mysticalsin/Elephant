/**
 * Corporate email filter & domain extractor for OTP-gated Proof Lead Magnets (#4).
 */

import { companyNameFromDomain } from './abm.js';

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.fr',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'yandex.com',
  'zoho.com',
  'fastmail.com',
]);

export interface ParsedLeadEmail {
  email: string;
  domain: string;
  company: string;
  isCorporate: boolean;
}

export function parseLeadEmail(raw: string): ParsedLeadEmail | null {
  const email = raw.trim().toLowerCase();
  const at = email.indexOf('@');
  if (at <= 0 || at !== email.lastIndexOf('@')) return null;
  const domain = email.slice(at + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return null;

  const isCorporate = !FREE_EMAIL_DOMAINS.has(domain);
  return {
    email,
    domain,
    company: isCorporate ? companyNameFromDomain(domain) : '',
    isCorporate,
  };
}
