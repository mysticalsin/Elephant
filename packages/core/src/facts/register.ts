/**
 * Company facts. The value has to occur in the source. A later draft may use a fact
 * only when someone has verified it and the review date has not passed.
 */

import { AppError } from '../errors.js';
import { hasSection, SECTIONS, type Section } from '../access/roles.js';

export const FACT_COMPANIES = ['mantu', 'amaris'] as const;
export type FactCompany = (typeof FACT_COMPANIES)[number];

export const FACT_COMPANY_LABEL: Record<FactCompany, string> = {
  mantu: 'Mantu',
  amaris: 'Amaris',
};

export const FACT_KINDS = ['fact', 'rate_card', 'skill'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export const FACT_KIND_LABEL: Record<FactKind, string> = {
  fact: 'Fact',
  rate_card: 'Rate card',
  skill: 'Skill',
};

export const FACT_SUBJECT_MAX = 200;
/** Short enough to sit inside a 500-character citation window. */
export const FACT_VALUE_MAX = 500;
export const FACT_SOURCE_MAX = 8000;

export interface FactDraft {
  company: FactCompany;
  kind: FactKind;
  subject: string;
  value: string;
  source: string;
  ownerSection: Section;
  reviewDueAt: number;
}

export interface FactPatch {
  value?: string;
  source?: string;
  reviewDueAt?: number;
}

export type RegisterFillBlock = 'missing' | 'unverified' | 'overdue';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimmed(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max) return null;
  return text;
}

function reviewDue(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

export function assertValueInSource(value: string, source: string): void {
  if (!source.includes(value)) throw new AppError('validation', 'The value is not in the source');
}

export function parseFactDraft(input: unknown): FactDraft {
  if (!isRecord(input)) throw new AppError('validation', 'Request body must be valid JSON');
  if (input.company !== 'mantu' && input.company !== 'amaris') {
    throw new AppError('validation', 'That company is not available');
  }
  if (input.kind !== 'fact' && input.kind !== 'rate_card' && input.kind !== 'skill') {
    throw new AppError('validation', 'That kind is not available');
  }
  const subject = trimmed(input.subject, FACT_SUBJECT_MAX);
  const value = trimmed(input.value, FACT_VALUE_MAX);
  const source = trimmed(input.source, FACT_SOURCE_MAX);
  if (subject === null) throw new AppError('validation', 'A subject is required');
  if (value === null) throw new AppError('validation', 'A value is required');
  if (source === null) throw new AppError('validation', 'A source is required');
  assertValueInSource(value, source);
  if (typeof input.ownerSection !== 'string' || !hasSection(SECTIONS, input.ownerSection)) {
    throw new AppError('validation', 'That section is not available');
  }
  const ownerSection = input.ownerSection as Section;
  const reviewDueAt = reviewDue(input.reviewDueAt);
  if (reviewDueAt === null) throw new AppError('validation', 'A review date is required');
  return {
    company: input.company,
    kind: input.kind,
    subject,
    value,
    source,
    ownerSection,
    reviewDueAt,
  };
}

export function parseFactPatch(input: unknown): FactPatch {
  if (!isRecord(input)) throw new AppError('validation', 'Request body must be valid JSON');
  const patch: FactPatch = {};
  if ('value' in input) {
    const value = trimmed(input.value, FACT_VALUE_MAX);
    if (value === null) throw new AppError('validation', 'A value is required');
    patch.value = value;
  }
  if ('source' in input) {
    const source = trimmed(input.source, FACT_SOURCE_MAX);
    if (source === null) throw new AppError('validation', 'A source is required');
    patch.source = source;
  }
  if ('reviewDueAt' in input) {
    const reviewDueAt = reviewDue(input.reviewDueAt);
    if (reviewDueAt === null) throw new AppError('validation', 'A review date is required');
    patch.reviewDueAt = reviewDueAt;
  }
  if (patch.value === undefined && patch.source === undefined && patch.reviewDueAt === undefined) {
    throw new AppError('validation', 'Nothing to change');
  }
  return patch;
}

/** True when the review instant is strictly before now. The same instant is not overdue. */
export function isOverdue(reviewDueAt: number, now: number): boolean {
  return reviewDueAt < now;
}

/**
 * Why a company fact cannot fill a draft. Null means it can.
 * A missing fact, a fact nobody has verified, and a fact whose review date has passed all refuse.
 */
export function registerFillBlock(
  fact: { verifiedAt: number | null; reviewDueAt: number } | null,
  now: number,
): RegisterFillBlock | null {
  if (!fact) return 'missing';
  if (fact.verifiedAt === null) return 'unverified';
  if (isOverdue(fact.reviewDueAt, now)) return 'overdue';
  return null;
}
