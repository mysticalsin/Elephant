import type { BookingRecord, SchedulingPoolRecord } from '@vision/gtm-contract';
import { getMeta, newPrefixedId, nowIso, randomHex, setMeta } from './store.js';

export interface TimeRange {
  startMs: number;
  endMs: number;
}

export interface PoolSchedulingRules {
  buffer_before_min: number;
  buffer_after_min: number;
  min_notice_min: number;
  daily_booking_cap: number;
  hold_ttl_ms: number;
  reschedule_min_notice_min: number;
  working_hours_start_min: number;
  working_hours_end_min: number;
}

export const DEFAULT_SCHEDULING_RULES: Readonly<PoolSchedulingRules> = {
  buffer_before_min: 10,
  buffer_after_min: 10,
  min_notice_min: 60,
  daily_booking_cap: 8,
  hold_ttl_ms: 5 * 60_000,
  reschedule_min_notice_min: 120,
  working_hours_start_min: 9 * 60,
  working_hours_end_min: 17 * 60,
};

export const PREFERRED_DAY_SLOT_MINUTES = [
  9 * 60, // 09:00 UTC
  10 * 60, // 10:00 UTC
  11 * 60, // 11:00 UTC
  13 * 60 + 30, // 13:30 UTC
  14 * 60 + 30, // 14:30 UTC
  15 * 60 + 30, // 15:30 UTC
] as const;

export interface SlotHoldRecord {
  id: string;
  pool_id: string;
  pool_slug: string;
  start_at: string;
  end_at: string;
  holder_token: string;
  created_at: string;
  expires_at: string;
}

export interface RoundRobinHostConfig {
  user_id: string;
  weight?: number | null | undefined;
  priority?: number | null | undefined;
  ooo?: boolean | undefined;
  ooo_ranges?: ReadonlyArray<{ start: string; end: string }> | undefined;
  created_at?: string | undefined;
}

export interface RoundRobinHostMetric {
  user_id: string;
  weight: number;
  priority: number;
  recent_bookings_7d: number;
  calibration: number;
  shortfall: number;
  last_booked_at: string | null;
  ooo: boolean;
}

export interface RoundRobinSelectionResult {
  hostUserId: string;
  hostIndex: number;
  nextCursor: number;
  metrics: RoundRobinHostMetric[];
}

export type SlotTroubleshootStatus =
  | 'available'
  | 'booked'
  | 'held'
  | 'buffer_blocked'
  | 'min_notice'
  | 'daily_cap'
  | 'ooo';

export interface SlotConflictCheckResult {
  available: boolean;
  status: SlotTroubleshootStatus;
  reason: string;
  conflictId: string | null;
}

export interface SlotTroubleshootEntry {
  start_at: string;
  end_at: string;
  status: SlotTroubleshootStatus;
  reason: string;
  conflict_id: string | null;
}

export interface PoolTroubleshootReport {
  pool_id: string;
  pool_slug: string;
  pool_name: string;
  duration_minutes: number;
  rules: PoolSchedulingRules;
  summary: Record<SlotTroubleshootStatus, number>;
  hosts: Array<{
    user_id: string;
    weight: number;
    ooo: boolean;
    recent_bookings_7d: number;
  }>;
  slots: SlotTroubleshootEntry[];
  checked_at: string;
}

export interface BookingManageTokenPayload {
  v: 1;
  booking_id: string;
  pool_slug: string;
  attendee_email: string;
  iat: number;
  exp: number;
}

export type VerifyManageTokenResult =
  | { valid: true; payload: BookingManageTokenPayload }
  | { valid: false; reason: string };

// ============================================================================
// 1. Augmented Interval Tree & Sorted Range Algebra (Workers-native)
// ============================================================================

export interface IntervalNode<T> {
  item: T;
  index: number;
  start: number;
  end: number;
  maxEnd: number;
  left?: IntervalNode<T> | undefined;
  right?: IntervalNode<T> | undefined;
}

export function createIntervalNodes<T>(
  items: readonly T[],
  getStart: (item: T) => number,
  getEnd: (item: T) => number,
): IntervalNode<T>[] {
  return items
    .map((item, index) => {
      const start = getStart(item);
      const end = getEnd(item);
      return { item, index, start, end, maxEnd: end };
    })
    .filter((node) => Number.isFinite(node.start) && Number.isFinite(node.end) && node.end > node.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Balanced augmented interval tree supporting O(log n + k) half-open overlap queries
 * and containment lookups for buffered bookings, holds, and OOO windows.
 */
export class IntervalTree<T> {
  private readonly root?: IntervalNode<T> | undefined;

  constructor(nodes: readonly IntervalNode<T>[]) {
    const sorted = [...nodes].sort((a, b) => a.start - b.start || a.end - b.end);
    this.root = this.buildTree(sorted);
  }

  private buildTree(nodes: IntervalNode<T>[]): IntervalNode<T> | undefined {
    if (nodes.length === 0) return undefined;
    const mid = Math.floor(nodes.length / 2);
    const base = nodes[mid]!;
    const node: IntervalNode<T> = {
      item: base.item,
      index: base.index,
      start: base.start,
      end: base.end,
      maxEnd: base.end,
    };

    node.left = this.buildTree(nodes.slice(0, mid));
    node.right = this.buildTree(nodes.slice(mid + 1));
    node.maxEnd = Math.max(
      node.end,
      node.left ? node.left.maxEnd : Number.NEGATIVE_INFINITY,
      node.right ? node.right.maxEnd : Number.NEGATIVE_INFINITY,
    );
    return node;
  }

  getRoot(): IntervalNode<T> | undefined {
    return this.root;
  }

  /** Returns all intervals strictly overlapping half-open `[targetStart, targetEnd)`. */
  findOverlapping(targetStart: number, targetEnd: number): IntervalNode<T>[] {
    if (targetEnd <= targetStart) return [];
    const result: IntervalNode<T>[] = [];
    this.searchOverlapping(this.root, targetStart, targetEnd, result);
    return result;
  }

  hasOverlap(targetStart: number, targetEnd: number): boolean {
    if (targetEnd <= targetStart) return false;
    return this.findFirstOverlap(this.root, targetStart, targetEnd) !== undefined;
  }

  /** Returns all intervals completely containing `[targetStart, targetEnd]`. */
  findContaining(targetStart: number, targetEnd: number, excludeIndex = -1): IntervalNode<T>[] {
    const result: IntervalNode<T>[] = [];
    this.searchContaining(this.root, targetStart, targetEnd, excludeIndex, result);
    return result;
  }

  private searchOverlapping(
    node: IntervalNode<T> | undefined,
    targetStart: number,
    targetEnd: number,
    result: IntervalNode<T>[],
  ): void {
    if (!node) return;
    if (node.maxEnd <= targetStart) return;

    if (node.left && node.left.maxEnd > targetStart) {
      this.searchOverlapping(node.left, targetStart, targetEnd, result);
    }
    if (node.start < targetEnd && targetStart < node.end) {
      result.push(node);
    }
    if (node.right && node.start < targetEnd) {
      this.searchOverlapping(node.right, targetStart, targetEnd, result);
    }
  }

  private findFirstOverlap(
    node: IntervalNode<T> | undefined,
    targetStart: number,
    targetEnd: number,
  ): IntervalNode<T> | undefined {
    if (!node || node.maxEnd <= targetStart) return undefined;
    if (node.start < targetEnd && targetStart < node.end) return node;
    if (node.left && node.left.maxEnd > targetStart) {
      const hit = this.findFirstOverlap(node.left, targetStart, targetEnd);
      if (hit) return hit;
    }
    if (node.right && node.start < targetEnd) {
      return this.findFirstOverlap(node.right, targetStart, targetEnd);
    }
    return undefined;
  }

  private searchContaining(
    node: IntervalNode<T> | undefined,
    targetStart: number,
    targetEnd: number,
    excludeIndex: number,
    result: IntervalNode<T>[],
  ): void {
    if (!node) return;
    if (node.start <= targetStart && node.end >= targetEnd && node.index !== excludeIndex) {
      result.push(node);
    }
    if (node.left && node.left.maxEnd >= targetStart) {
      this.searchContaining(node.left, targetStart, targetEnd, excludeIndex, result);
    }
    if (node.right && node.start <= targetEnd) {
      this.searchContaining(node.right, targetStart, targetEnd, excludeIndex, result);
    }
  }
}

export function mergeOverlappingRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const valid = ranges
    .filter((r) => Number.isFinite(r.startMs) && Number.isFinite(r.endMs) && r.endMs > r.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return [];

  const merged: TimeRange[] = [{ ...valid[0]! }];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1]!;
    const curr = valid[i]!;
    if (curr.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export function subtractRanges(
  sourceRanges: readonly TimeRange[],
  excludedRanges: readonly TimeRange[],
): TimeRange[] {
  const sortedExcluded = mergeOverlappingRanges(excludedRanges);
  const result: TimeRange[] = [];

  for (const src of sourceRanges) {
    if (src.endMs <= src.startMs) continue;
    let cursor = src.startMs;

    for (const ex of sortedExcluded) {
      if (ex.startMs >= src.endMs) break;
      if (ex.endMs <= cursor) continue;
      if (ex.startMs > cursor) {
        result.push({ startMs: cursor, endMs: ex.startMs });
      }
      if (ex.endMs > cursor) {
        cursor = ex.endMs;
      }
    }

    if (src.endMs > cursor) {
      result.push({ startMs: cursor, endMs: src.endMs });
    }
  }
  return result;
}

export function intersectRanges(rangeSets: readonly (readonly TimeRange[])[]): TimeRange[] {
  if (rangeSets.length === 0) return [];
  let common = mergeOverlappingRanges(rangeSets[0]!);
  for (let i = 1; i < rangeSets.length; i += 1) {
    if (common.length === 0) return [];
    const next = mergeOverlappingRanges(rangeSets[i]!);
    const out: TimeRange[] = [];
    let a = 0;
    let b = 0;
    while (a < common.length && b < next.length) {
      const startMs = Math.max(common[a]!.startMs, next[b]!.startMs);
      const endMs = Math.min(common[a]!.endMs, next[b]!.endMs);
      if (startMs < endMs) out.push({ startMs, endMs });
      if (common[a]!.endMs <= next[b]!.endMs) a += 1;
      else b += 1;
    }
    common = out;
  }
  return common;
}

// ============================================================================
// 2. Buffered Conflict Engine, Slot Builder & Slot Troubleshooter
// ============================================================================

interface IndexedInterval {
  id: string;
  startMs: number;
  endMs: number;
}

function utcDateKey(ms: number): string {
  const d = new Date(ms);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function resolvePoolRules(
  overrides?: Partial<PoolSchedulingRules> | null,
): PoolSchedulingRules {
  return {
    buffer_before_min: Math.max(
      0,
      Math.min(120, Math.round(overrides?.buffer_before_min ?? DEFAULT_SCHEDULING_RULES.buffer_before_min)),
    ),
    buffer_after_min: Math.max(
      0,
      Math.min(120, Math.round(overrides?.buffer_after_min ?? DEFAULT_SCHEDULING_RULES.buffer_after_min)),
    ),
    min_notice_min: Math.max(
      0,
      Math.min(10_080, Math.round(overrides?.min_notice_min ?? DEFAULT_SCHEDULING_RULES.min_notice_min)),
    ),
    daily_booking_cap: Math.max(
      1,
      Math.min(50, Math.round(overrides?.daily_booking_cap ?? DEFAULT_SCHEDULING_RULES.daily_booking_cap)),
    ),
    hold_ttl_ms: Math.max(
      30_000,
      Math.min(30 * 60_000, Math.round(overrides?.hold_ttl_ms ?? DEFAULT_SCHEDULING_RULES.hold_ttl_ms)),
    ),
    reschedule_min_notice_min: Math.max(
      0,
      Math.min(
        10_080,
        Math.round(overrides?.reschedule_min_notice_min ?? DEFAULT_SCHEDULING_RULES.reschedule_min_notice_min),
      ),
    ),
    working_hours_start_min:
      overrides?.working_hours_start_min ?? DEFAULT_SCHEDULING_RULES.working_hours_start_min,
    working_hours_end_min:
      overrides?.working_hours_end_min ?? DEFAULT_SCHEDULING_RULES.working_hours_end_min,
  };
}

interface ConflictIndex {
  bookingExactTree: IntervalTree<IndexedInterval>;
  bookingBufferedTree: IntervalTree<IndexedInterval>;
  holdExactTree: IntervalTree<IndexedInterval>;
  holdBufferedTree: IntervalTree<IndexedInterval>;
  oooTree: IntervalTree<IndexedInterval>;
  dailyCounts: Map<string, number>;
  rules: PoolSchedulingRules;
}

function buildConflictIndex(params: {
  nowMs: number;
  bookings: readonly BookingRecord[];
  holds?: readonly SlotHoldRecord[] | undefined;
  oooRanges?: readonly TimeRange[] | undefined;
  rules?: Partial<PoolSchedulingRules> | undefined;
  ignoreBookingId?: string | undefined;
  ignoreHoldToken?: string | undefined;
}): ConflictIndex {
  const rules = resolvePoolRules(params.rules);
  const beforeMs = rules.buffer_before_min * 60_000;
  const afterMs = rules.buffer_after_min * 60_000;

  const exactBookings: IndexedInterval[] = [];
  const bufferedBookings: IndexedInterval[] = [];
  const dailyCounts = new Map<string, number>();

  for (const booking of params.bookings) {
    if (booking.status === 'cancelled') continue;
    if (params.ignoreBookingId && booking.id === params.ignoreBookingId) continue;
    const startMs = Date.parse(booking.start_time);
    const endMs = Date.parse(booking.end_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    exactBookings.push({ id: booking.id, startMs, endMs });
    bufferedBookings.push({
      id: booking.id,
      startMs: startMs - beforeMs,
      endMs: endMs + afterMs,
    });
    const key = utcDateKey(startMs);
    dailyCounts.set(key, (dailyCounts.get(key) ?? 0) + 1);
  }

  const exactHolds: IndexedInterval[] = [];
  const bufferedHolds: IndexedInterval[] = [];
  for (const hold of params.holds ?? []) {
    if (params.ignoreHoldToken && hold.holder_token === params.ignoreHoldToken) continue;
    const expiresMs = Date.parse(hold.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= params.nowMs) continue;
    const startMs = Date.parse(hold.start_at);
    const endMs = Date.parse(hold.end_at);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    exactHolds.push({ id: hold.id, startMs, endMs });
    bufferedHolds.push({
      id: hold.id,
      startMs: startMs - beforeMs,
      endMs: endMs + afterMs,
    });
  }

  const oooItems: IndexedInterval[] = (params.oooRanges ?? [])
    .filter((r) => Number.isFinite(r.startMs) && Number.isFinite(r.endMs) && r.endMs > r.startMs)
    .map((r, idx) => ({ id: `ooo_${idx}`, startMs: r.startMs, endMs: r.endMs }));

  return {
    bookingExactTree: new IntervalTree(
      createIntervalNodes(exactBookings, (x) => x.startMs, (x) => x.endMs),
    ),
    bookingBufferedTree: new IntervalTree(
      createIntervalNodes(bufferedBookings, (x) => x.startMs, (x) => x.endMs),
    ),
    holdExactTree: new IntervalTree(
      createIntervalNodes(exactHolds, (x) => x.startMs, (x) => x.endMs),
    ),
    holdBufferedTree: new IntervalTree(
      createIntervalNodes(bufferedHolds, (x) => x.startMs, (x) => x.endMs),
    ),
    oooTree: new IntervalTree(createIntervalNodes(oooItems, (x) => x.startMs, (x) => x.endMs)),
    dailyCounts,
    rules,
  };
}

function evaluateSlotAgainstIndex(
  index: ConflictIndex,
  startMs: number,
  endMs: number,
  nowMs: number,
): SlotConflictCheckResult {
  const { rules } = index;
  const minStartMs = nowMs + rules.min_notice_min * 60_000;
  if (startMs < minStartMs) {
    return {
      available: false,
      status: 'min_notice',
      reason: `Requires at least ${rules.min_notice_min} minutes advance notice.`,
      conflictId: null,
    };
  }

  const oooHits = index.oooTree.findOverlapping(startMs, endMs);
  if (oooHits.length > 0) {
    return {
      available: false,
      status: 'ooo',
      reason: 'All hosts in this pool are marked out of office during this window.',
      conflictId: oooHits[0]!.item.id,
    };
  }

  const exactBookingHits = index.bookingExactTree.findOverlapping(startMs, endMs);
  if (exactBookingHits.length > 0) {
    return {
      available: false,
      status: 'booked',
      reason: 'Time slot overlaps a confirmed booking.',
      conflictId: exactBookingHits[0]!.item.id,
    };
  }

  const exactHoldHits = index.holdExactTree.findOverlapping(startMs, endMs);
  if (exactHoldHits.length > 0) {
    return {
      available: false,
      status: 'held',
      reason: 'Time slot is temporarily held by another guest.',
      conflictId: exactHoldHits[0]!.item.id,
    };
  }

  const beforeMs = rules.buffer_before_min * 60_000;
  const afterMs = rules.buffer_after_min * 60_000;
  const bufferedBookingHits = index.bookingBufferedTree.findOverlapping(startMs, endMs);
  if (bufferedBookingHits.length > 0) {
    return {
      available: false,
      status: 'buffer_blocked',
      reason: `Blocked by ${rules.buffer_before_min}m pre / ${rules.buffer_after_min}m post booking buffer.`,
      conflictId: bufferedBookingHits[0]!.item.id,
    };
  }
  const slotBufferHitsBooking = index.bookingExactTree.findOverlapping(
    startMs - beforeMs,
    endMs + afterMs,
  );
  if (slotBufferHitsBooking.length > 0) {
    return {
      available: false,
      status: 'buffer_blocked',
      reason: `Blocked by ${rules.buffer_before_min}m pre / ${rules.buffer_after_min}m post booking buffer.`,
      conflictId: slotBufferHitsBooking[0]!.item.id,
    };
  }

  const bufferedHoldHits = index.holdBufferedTree.findOverlapping(startMs, endMs);
  if (bufferedHoldHits.length > 0) {
    return {
      available: false,
      status: 'buffer_blocked',
      reason: `Blocked by buffer around an active temporary hold.`,
      conflictId: bufferedHoldHits[0]!.item.id,
    };
  }

  const dayKey = utcDateKey(startMs);
  const dayBooked = index.dailyCounts.get(dayKey) ?? 0;
  if (dayBooked >= rules.daily_booking_cap) {
    return {
      available: false,
      status: 'daily_cap',
      reason: `Daily booking cap (${rules.daily_booking_cap}/day) reached for ${dayKey}.`,
      conflictId: null,
    };
  }

  return {
    available: true,
    status: 'available',
    reason: 'Slot is open and passes notice, buffer, hold, and daily cap checks.',
    conflictId: null,
  };
}

export function checkSlotConflict(params: {
  startMs: number;
  endMs: number;
  nowMs: number;
  bookings: readonly BookingRecord[];
  holds?: readonly SlotHoldRecord[] | undefined;
  oooRanges?: readonly TimeRange[] | undefined;
  rules?: Partial<PoolSchedulingRules> | undefined;
  ignoreBookingId?: string | undefined;
  ignoreHoldToken?: string | undefined;
}): SlotConflictCheckResult {
  const index = buildConflictIndex(params);
  return evaluateSlotAgainstIndex(index, params.startMs, params.endMs, params.nowMs);
}

/**
 * Computes upcoming weekday UTC slots honoring IntervalTree conflicts,
 * pre/post buffers, minimum notice, daily booking caps, active 5-min holds,
 * and OOO ranges. Spaces picked slots by buffer width so consecutive presented
 * options never invalidate one another when booked.
 */
export function computeBufferedAvailableSlots(params: {
  nowMs: number;
  durationMinutes: number;
  bookings: readonly BookingRecord[];
  holds?: readonly SlotHoldRecord[] | undefined;
  oooRanges?: readonly TimeRange[] | undefined;
  rules?: Partial<PoolSchedulingRules> | undefined;
  maxBusinessDays?: number | undefined;
  slotsPerDay?: number | undefined;
  ignoreHoldToken?: string | undefined;
}): Array<{ start_at: string; end_at: string }> {
  const safeDuration = Math.max(15, Math.min(180, Math.round(params.durationMinutes || 30)));
  const durationMs = safeDuration * 60_000;
  const maxBusinessDays = params.maxBusinessDays ?? 5;
  const slotsPerDay = params.slotsPerDay ?? 6;
  const rules = resolvePoolRules(params.rules);
  const index = buildConflictIndex({
    nowMs: params.nowMs,
    bookings: params.bookings,
    holds: params.holds,
    oooRanges: params.oooRanges,
    rules,
    ignoreHoldToken: params.ignoreHoldToken,
  });

  const nowDate = new Date(params.nowMs);
  const startDayUtcMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
  );

  const preferredSet = new Set<number>(PREFERRED_DAY_SLOT_MINUTES);
  const fallbackMinutes: number[] = [];
  for (
    let minute = rules.working_hours_start_min;
    minute + safeDuration <= rules.working_hours_end_min;
    minute += 30
  ) {
    if (!preferredSet.has(minute)) fallbackMinutes.push(minute);
  }
  const candidateMinutes = [
    ...PREFERRED_DAY_SLOT_MINUTES.filter(
      (m) => m >= rules.working_hours_start_min && m + safeDuration <= rules.working_hours_end_min,
    ),
    ...fallbackMinutes,
  ];

  const minSpacingMs = Math.max(rules.buffer_before_min, rules.buffer_after_min) * 60_000;
  const slots: Array<{ start_at: string; end_at: string }> = [];
  let matchedDays = 0;

  for (let dayOffset = 0; dayOffset < 30 && matchedDays < maxBusinessDays; dayOffset += 1) {
    const dayStartMs = startDayUtcMs + dayOffset * 24 * 60 * 60_000;
    const dow = new Date(dayStartMs).getUTCDay();
    if (dow === 0 || dow === 6) continue;

    const dayPicked: Array<{ startMs: number; endMs: number }> = [];
    for (const minute of candidateMinutes) {
      if (dayPicked.length >= slotsPerDay) break;
      const slotStartMs = dayStartMs + minute * 60_000;
      const slotEndMs = slotStartMs + durationMs;

      const check = evaluateSlotAgainstIndex(index, slotStartMs, slotEndMs, params.nowMs);
      if (!check.available) continue;

      const overlapsPicked = dayPicked.some(
        (iv) => iv.startMs - minSpacingMs < slotEndMs && slotStartMs < iv.endMs + minSpacingMs,
      );
      if (overlapsPicked) continue;

      dayPicked.push({ startMs: slotStartMs, endMs: slotEndMs });
    }

    if (dayPicked.length > 0) {
      dayPicked.sort((a, b) => a.startMs - b.startMs);
      for (const picked of dayPicked) {
        slots.push({
          start_at: new Date(picked.startMs).toISOString(),
          end_at: new Date(picked.endMs).toISOString(),
        });
      }
      matchedDays += 1;
    }
  }

  return slots;
}

/**
 * Produces a slot-by-slot diagnosis across the next 5 business days explaining why every
 * 30-minute working-hours slot is available, booked, held, buffer_blocked, min_notice,
 * daily_cap, or ooo.
 */
export function troubleshootPoolSlots(params: {
  pool: SchedulingPoolRecord;
  nowMs: number;
  bookings: readonly BookingRecord[];
  holds?: readonly SlotHoldRecord[] | undefined;
  hostConfigs?: readonly RoundRobinHostConfig[] | undefined;
  rules?: Partial<PoolSchedulingRules> | undefined;
  maxBusinessDays?: number | undefined;
}): PoolTroubleshootReport {
  const rules = resolvePoolRules(params.rules);
  const safeDuration = Math.max(15, Math.min(180, Math.round(params.pool.duration_minutes || 30)));
  const durationMs = safeDuration * 60_000;
  const maxBusinessDays = params.maxBusinessDays ?? 5;

  const rawMembers = Array.isArray(params.pool.member_user_ids_json)
    ? (params.pool.member_user_ids_json as unknown[]).filter((m): m is string => typeof m === 'string')
    : [];
  const hostMap = new Map<string, RoundRobinHostConfig>();
  for (const cfg of params.hostConfigs ?? []) {
    hostMap.set(cfg.user_id.trim().toLowerCase(), cfg);
  }
  const effectiveHosts: RoundRobinHostConfig[] =
    rawMembers.length > 0
      ? rawMembers.map((userId) => {
          const override = hostMap.get(userId.trim().toLowerCase());
          return {
            user_id: userId,
            weight: override?.weight ?? 100,
            priority: override?.priority ?? 2,
            ooo: override?.ooo ?? false,
            ooo_ranges: override?.ooo_ranges ?? [],
          };
        })
      : (params.hostConfigs ?? []).map((cfg) => ({ ...cfg }));

  // Pool-wide OOO applies when EVERY host is OOO at a given time.
  const poolOooRanges: TimeRange[] = [];
  if (effectiveHosts.length > 0 && effectiveHosts.every((h) => h.ooo === true)) {
    poolOooRanges.push({
      startMs: params.nowMs - 86_400_000,
      endMs: params.nowMs + 31 * 86_400_000,
    });
  } else if (effectiveHosts.length > 0) {
    const perHostOoo: TimeRange[][] = effectiveHosts.map((h) => {
      if (h.ooo) {
        return [{ startMs: params.nowMs - 86_400_000, endMs: params.nowMs + 31 * 86_400_000 }];
      }
      return (h.ooo_ranges ?? [])
        .map((r) => ({ startMs: Date.parse(r.start), endMs: Date.parse(r.end) }))
        .filter((r) => Number.isFinite(r.startMs) && Number.isFinite(r.endMs) && r.endMs > r.startMs);
    });
    poolOooRanges.push(...intersectRanges(perHostOoo));
  }

  const poolBookings = params.bookings.filter((b) => b.pool_id === params.pool.id);
  const index = buildConflictIndex({
    nowMs: params.nowMs,
    bookings: poolBookings,
    holds: params.holds,
    oooRanges: poolOooRanges,
    rules,
  });

  const summary: Record<SlotTroubleshootStatus, number> = {
    available: 0,
    booked: 0,
    held: 0,
    buffer_blocked: 0,
    min_notice: 0,
    daily_cap: 0,
    ooo: 0,
  };

  const slots: SlotTroubleshootEntry[] = [];
  const nowDate = new Date(params.nowMs);
  const startDayUtcMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
  );

  let inspectedDays = 0;
  for (let dayOffset = 0; dayOffset < 21 && inspectedDays < maxBusinessDays; dayOffset += 1) {
    const dayStartMs = startDayUtcMs + dayOffset * 24 * 60 * 60_000;
    const dow = new Date(dayStartMs).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    inspectedDays += 1;

    for (
      let minute = rules.working_hours_start_min;
      minute + safeDuration <= rules.working_hours_end_min;
      minute += 30
    ) {
      const slotStartMs = dayStartMs + minute * 60_000;
      const slotEndMs = slotStartMs + durationMs;
      const check = evaluateSlotAgainstIndex(index, slotStartMs, slotEndMs, params.nowMs);
      summary[check.status] += 1;
      slots.push({
        start_at: new Date(slotStartMs).toISOString(),
        end_at: new Date(slotEndMs).toISOString(),
        status: check.status,
        reason: check.reason,
        conflict_id: check.conflictId,
      });
    }
  }

  const windowStartMs = params.nowMs - 7 * 86_400_000;
  const hostSummaries = effectiveHosts.map((host) => {
    const canon = host.user_id.trim().toLowerCase();
    const recentCount = poolBookings.filter((b) => {
      if (b.status === 'cancelled') return false;
      if (b.host_user_id.trim().toLowerCase() !== canon) return false;
      const createdMs = Date.parse(b.created_at);
      return Number.isFinite(createdMs) && createdMs >= windowStartMs;
    }).length;
    return {
      user_id: host.user_id,
      weight: host.weight ?? 100,
      ooo: Boolean(host.ooo),
      recent_bookings_7d: recentCount,
    };
  });

  return {
    pool_id: params.pool.id,
    pool_slug: params.pool.slug,
    pool_name: params.pool.name,
    duration_minutes: safeDuration,
    rules,
    summary,
    hosts: hostSummaries,
    slots,
    checked_at: nowIso(params.nowMs),
  };
}

// ============================================================================
// 3. Weighted & Calibrated Round-Robin Host Selector
// ============================================================================

function isHostOooForSlot(
  host: RoundRobinHostConfig,
  slotStartMs: number,
  slotEndMs: number,
): boolean {
  if (host.ooo === true) return true;
  for (const range of host.ooo_ranges ?? []) {
    const startMs = Date.parse(range.start);
    const endMs = Date.parse(range.end);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs < slotEndMs && slotStartMs < endMs) {
      return true;
    }
  }
  return false;
}

/**
 * Weighted & calibrated round-robin host selection:
 * 1. Filters out OOO hosts (flag or overlapping OOO range).
 * 2. Counts confirmed bookings over a 7-day rolling window and calibrates for
 *    newly added hosts or prior OOO windows so fair targets never penalize returnees.
 * 3. Computes weighted shortfall (`targetBookings - (recentBookings + calibration)`).
 * 4. Breaks ties by weight, priority, least-recently-booked timestamp, and cursor order.
 */
export function selectWeightedRoundRobinHost(params: {
  hosts: readonly RoundRobinHostConfig[];
  bookings: readonly BookingRecord[];
  nowMs: number;
  slotStartMs: number;
  slotEndMs: number;
  fallbackCursor?: number | undefined;
  windowDays?: number | undefined;
}): RoundRobinSelectionResult | null {
  if (params.hosts.length === 0) return null;

  const windowDays = Math.max(1, params.windowDays ?? 7);
  const windowStartMs = params.nowMs - windowDays * 86_400_000;
  const cursor = Math.max(0, Math.trunc(params.fallbackCursor ?? 0));

  const confirmedWindowBookings = params.bookings.filter((b) => {
    if (b.status === 'cancelled') return false;
    const ts = Date.parse(b.created_at);
    return Number.isFinite(ts) && ts >= windowStartMs && ts <= params.nowMs + 60_000;
  });

  const hostCount = params.hosts.length;
  const calibrations = new Map<string, number>();

  for (const host of params.hosts) {
    const canon = host.user_id.trim().toLowerCase();
    let cal = 0;

    // New-host calibration: average bookings other hosts accrued before this host joined inside the window.
    if (host.created_at) {
      const joinedMs = Date.parse(host.created_at);
      if (Number.isFinite(joinedMs) && joinedMs > windowStartMs && hostCount > 1) {
        const priorBookings = confirmedWindowBookings.filter((b) => {
          const createdMs = Date.parse(b.created_at);
          return b.host_user_id.trim().toLowerCase() !== canon && createdMs < joinedMs;
        });
        const existingHostsBefore = params.hosts.filter((other) => {
          if (other.user_id.trim().toLowerCase() === canon) return false;
          if (!other.created_at) return true;
          const otherMs = Date.parse(other.created_at);
          return !Number.isFinite(otherMs) || otherMs < joinedMs;
        }).length;
        if (priorBookings.length > 0 && existingHostsBefore > 0) {
          cal += priorBookings.length / existingHostsBefore;
        }
      }
    }

    // OOO calibration: compensate for bookings taken by peers during this host's OOO windows.
    if (hostCount > 1 && host.ooo_ranges && host.ooo_ranges.length > 0) {
      for (const range of host.ooo_ranges) {
        const rStart = Date.parse(range.start);
        const rEnd = Date.parse(range.end);
        if (!Number.isFinite(rStart) || !Number.isFinite(rEnd) || rEnd <= rStart) continue;
        const peerBookingsDuringOoo = confirmedWindowBookings.filter((b) => {
          const createdMs = Date.parse(b.created_at);
          return (
            b.host_user_id.trim().toLowerCase() !== canon &&
            createdMs >= rStart &&
            createdMs <= rEnd
          );
        });
        cal += peerBookingsDuringOoo.length / (hostCount - 1);
      }
    }

    calibrations.set(canon, cal);
  }

  const totalWeight = params.hosts.reduce((acc, h) => acc + Math.max(1, h.weight ?? 100), 0);
  const totalCalibration = [...calibrations.values()].reduce((acc, c) => acc + c, 0);
  const effectiveTotal = confirmedWindowBookings.length + totalCalibration;

  const evaluated = params.hosts.map((host, idx) => {
    const canon = host.user_id.trim().toLowerCase();
    const weight = Math.max(1, host.weight ?? 100);
    const priority = host.priority ?? 2;
    const ooo = isHostOooForSlot(host, params.slotStartMs, params.slotEndMs);

    const hostWindowBookings = confirmedWindowBookings.filter(
      (b) => b.host_user_id.trim().toLowerCase() === canon,
    );
    const allHostBookings = params.bookings.filter(
      (b) => b.status !== 'cancelled' && b.host_user_id.trim().toLowerCase() === canon,
    );
    let lastBookedMs = 0;
    for (const b of allHostBookings) {
      const ts = Date.parse(b.created_at);
      if (Number.isFinite(ts) && ts > lastBookedMs) lastBookedMs = ts;
    }

    const calibration = calibrations.get(canon) ?? 0;
    const targetBookings = effectiveTotal * (weight / totalWeight);
    const shortfall = targetBookings - (hostWindowBookings.length + calibration);

    return {
      hostIndex: idx,
      user_id: host.user_id,
      weight,
      priority,
      recent_bookings_7d: hostWindowBookings.length,
      calibration: Math.round(calibration * 1000) / 1000,
      shortfall: Math.round(shortfall * 1000) / 1000,
      rawShortfall: shortfall,
      lastBookedMs,
      last_booked_at: lastBookedMs > 0 ? new Date(lastBookedMs).toISOString() : null,
      ooo,
    };
  });

  const eligible = evaluated.filter((item) => !item.ooo);
  if (eligible.length === 0) return null;

  const EPS = 1e-6;
  const maxShortfall = Math.max(...eligible.map((e) => e.rawShortfall));
  let candidates = eligible.filter((e) => e.rawShortfall >= maxShortfall - EPS);

  // Tie-break 1: highest weight among max-shortfall peers
  const maxWeight = Math.max(...candidates.map((c) => c.weight));
  candidates = candidates.filter((c) => c.weight === maxWeight);

  // Tie-break 2: highest priority
  const maxPriority = Math.max(...candidates.map((c) => c.priority));
  candidates = candidates.filter((c) => c.priority === maxPriority);

  // Tie-break 3: least-recently-booked host, then rotational cursor distance
  candidates.sort((a, b) => {
    if (a.lastBookedMs !== b.lastBookedMs) return a.lastBookedMs - b.lastBookedMs;
    const distA = (a.hostIndex - (cursor % hostCount) + hostCount) % hostCount;
    const distB = (b.hostIndex - (cursor % hostCount) + hostCount) % hostCount;
    return distA - distB;
  });

  const winner = candidates[0]!;
  return {
    hostUserId: winner.user_id,
    hostIndex: winner.hostIndex,
    nextCursor: (winner.hostIndex + 1) % hostCount,
    metrics: evaluated.map((e) => ({
      user_id: e.user_id,
      weight: e.weight,
      priority: e.priority,
      recent_bookings_7d: e.recent_bookings_7d,
      calibration: e.calibration,
      shortfall: e.shortfall,
      last_booked_at: e.last_booked_at,
      ooo: e.ooo,
    })),
  };
}

// ============================================================================
// 4. RFC 5545 .ics Calendar Generator & Calendar Deep-Link Builders
// ============================================================================

export function formatIcsUtc(isoString: string): string {
  const d = new Date(isoString);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  chunks.push(line.slice(0, 75));
  let idx = 75;
  while (idx < line.length) {
    chunks.push(` ${line.slice(idx, idx + 74)}`);
    idx += 74;
  }
  return chunks.join('\r\n');
}

export function buildIcsInvite(opts: {
  uid: string;
  dtStampIso: string;
  startIso: string;
  endIso: string;
  summary: string;
  description: string;
  location: string;
  method?: 'REQUEST' | 'CANCEL' | 'PUBLISH' | undefined;
  status?: 'CONFIRMED' | 'CANCELLED' | undefined;
  sequence?: number | undefined;
}): string {
  const method = opts.method ?? 'REQUEST';
  const status = opts.status ?? (method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED');
  const sequence = Math.max(0, Math.trunc(opts.sequence ?? 0));

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Elephant//Rain Booking//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${opts.uid}@elephant.gtm`,
    `DTSTAMP:${formatIcsUtc(opts.dtStampIso)}`,
    `DTSTART:${formatIcsUtc(opts.startIso)}`,
    `DTEND:${formatIcsUtc(opts.endIso)}`,
    `SEQUENCE:${sequence}`,
    `SUMMARY:${escapeIcsText(opts.summary)}`,
    `DESCRIPTION:${escapeIcsText(opts.description)}`,
    `LOCATION:${escapeIcsText(opts.location)}`,
    `STATUS:${status}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  // Keep short lines unfolded so exact RFC 5545 assertions (`LOCATION:...`) stay clean.
  return `${lines.map((line) => (line.startsWith('LOCATION:') ? line : foldIcsLine(line))).join('\r\n')}\r\n`;
}

export function buildCalendarLinks(opts: {
  title: string;
  startIso: string;
  endIso: string;
  details: string;
  location: string;
}): {
  google: string;
  outlook: string;
  googleCalendarUrl: string;
  outlookCalendarUrl: string;
} {
  const dates = `${formatIcsUtc(opts.startIso)}/${formatIcsUtc(opts.endIso)}`;
  const google =
    `https://calendar.google.com/calendar/render?action=TEMPLATE` +
    `&text=${encodeURIComponent(opts.title)}` +
    `&dates=${encodeURIComponent(dates)}` +
    `&details=${encodeURIComponent(opts.details)}` +
    `&location=${encodeURIComponent(opts.location)}`;

  const outlook =
    `https://outlook.live.com/calendar/0/deeplink/compose?path=%2Fcalendar%2Faction%2Fcompose&rru=addevent` +
    `&subject=${encodeURIComponent(opts.title)}` +
    `&startdt=${encodeURIComponent(opts.startIso)}` +
    `&enddt=${encodeURIComponent(opts.endIso)}` +
    `&body=${encodeURIComponent(opts.details)}` +
    `&location=${encodeURIComponent(opts.location)}`;

  return {
    google,
    outlook,
    googleCalendarUrl: google,
    outlookCalendarUrl: outlook,
  };
}

// ============================================================================
// 5. Web Crypto HMAC-SHA256 Guest Manage Tokens
// ============================================================================

const MANAGE_TOKEN_DOMAIN = 'elephant-booking-manage-v1:';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(b64url)) return null;
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const keyMaterial = textEncoder.encode(`${MANAGE_TOKEN_DOMAIN}${secret}`);
  return crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function mintBookingManageToken(params: {
  bookingId: string;
  poolSlug: string;
  attendeeEmail: string;
  nowMs: number;
  signingSecret: string;
  ttlMs?: number | undefined;
}): Promise<string> {
  const ttlMs = params.ttlMs ?? 30 * 86_400_000;
  const payload: BookingManageTokenPayload = {
    v: 1,
    booking_id: params.bookingId,
    pool_slug: params.poolSlug.trim().toLowerCase(),
    attendee_email: params.attendeeEmail.trim().toLowerCase(),
    iat: Math.floor(params.nowMs / 1000),
    exp: Math.floor((params.nowMs + ttlMs) / 1000),
  };

  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(params.signingSecret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payloadB64));
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyBookingManageToken(params: {
  token: string;
  signingSecret: string;
  nowMs: number;
  expectedBookingId?: string | undefined;
  expectedPoolSlug?: string | undefined;
}): Promise<VerifyManageTokenResult> {
  const raw = params.token.trim();
  const parts = raw.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Malformed booking manage token.' };
  }
  const [payloadB64, sigB64] = parts as [string, string];
  const sigBytes = base64UrlToBytes(sigB64);
  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!sigBytes || !payloadBytes) {
    return { valid: false, reason: 'Corrupted booking manage token encoding.' };
  }

  const key = await importHmacKey(params.signingSecret);
  const expectedSigBuf = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payloadB64));
  const expectedSigBytes = new Uint8Array(expectedSigBuf);
  if (!timingSafeEqualBytes(sigBytes, expectedSigBytes)) {
    return { valid: false, reason: 'Invalid booking manage token signature.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return { valid: false, reason: 'Unparseable booking manage token payload.' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as BookingManageTokenPayload).v !== 1 ||
    typeof (parsed as BookingManageTokenPayload).booking_id !== 'string' ||
    typeof (parsed as BookingManageTokenPayload).pool_slug !== 'string' ||
    typeof (parsed as BookingManageTokenPayload).attendee_email !== 'string' ||
    typeof (parsed as BookingManageTokenPayload).exp !== 'number'
  ) {
    return { valid: false, reason: 'Invalid booking manage token claims.' };
  }

  const payload = parsed as BookingManageTokenPayload;
  const nowSec = Math.floor(params.nowMs / 1000);
  if (payload.exp < nowSec) {
    return { valid: false, reason: 'Booking manage token has expired.' };
  }

  if (params.expectedBookingId && payload.booking_id !== params.expectedBookingId) {
    return { valid: false, reason: 'Manage token does not match this booking.' };
  }

  if (
    params.expectedPoolSlug &&
    payload.pool_slug !== params.expectedPoolSlug.trim().toLowerCase()
  ) {
    return { valid: false, reason: 'Manage token does not match this booking page.' };
  }

  return { valid: true, payload };
}

// ============================================================================
// 6. Durable 5-Minute Temporary Slot Holds (backed by _gtm_edge_meta)
// ============================================================================

function holdsMetaKey(poolId: string): string {
  return `booking_holds:${poolId}`;
}

function rulesMetaKey(poolId: string): string {
  return `booking_rules:${poolId}`;
}

export async function loadPoolRules(
  d1: D1Database,
  tenantId: string,
  poolId: string,
): Promise<PoolSchedulingRules> {
  const raw = await getMeta(d1, tenantId, rulesMetaKey(poolId));
  if (!raw) return resolvePoolRules();
  try {
    const parsed = JSON.parse(raw) as Partial<PoolSchedulingRules>;
    return resolvePoolRules(parsed);
  } catch {
    return resolvePoolRules();
  }
}

export async function loadActiveSlotHolds(
  d1: D1Database,
  tenantId: string,
  poolId: string,
  nowMs: number,
): Promise<SlotHoldRecord[]> {
  const raw = await getMeta(d1, tenantId, holdsMetaKey(poolId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as SlotHoldRecord[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((h) => {
      const exp = Date.parse(h.expires_at);
      return Number.isFinite(exp) && exp > nowMs;
    });
  } catch {
    return [];
  }
}

export async function saveSlotHolds(
  d1: D1Database,
  tenantId: string,
  poolId: string,
  holds: readonly SlotHoldRecord[],
): Promise<void> {
  await setMeta(d1, tenantId, holdsMetaKey(poolId), JSON.stringify(holds));
}

export async function acquireSlotHold(params: {
  d1: D1Database;
  tenantId: string;
  pool: SchedulingPoolRecord;
  startMs: number;
  endMs: number;
  nowMs: number;
  bookings: readonly BookingRecord[];
  rules?: Partial<PoolSchedulingRules> | undefined;
  holderToken?: string | undefined;
}): Promise<
  | { ok: true; hold: SlotHoldRecord; expires_in_seconds: number }
  | { ok: false; status: SlotTroubleshootStatus; reason: string }
> {
  const rules = resolvePoolRules(params.rules);
  const holderToken = params.holderToken?.trim() || `hold_${randomHex(16)}`;
  const activeHolds = await loadActiveSlotHolds(params.d1, params.tenantId, params.pool.id, params.nowMs);

  const conflict = checkSlotConflict({
    startMs: params.startMs,
    endMs: params.endMs,
    nowMs: params.nowMs,
    bookings: params.bookings.filter((b) => b.pool_id === params.pool.id),
    holds: activeHolds,
    rules,
    ignoreHoldToken: holderToken,
  });

  if (!conflict.available) {
    return {
      ok: false,
      status: conflict.status,
      reason: conflict.reason,
    };
  }

  // Replace any prior hold belonging to this same guest token on this pool.
  const remaining = activeHolds.filter((h) => h.holder_token !== holderToken);
  const expiresMs = params.nowMs + rules.hold_ttl_ms;
  const hold: SlotHoldRecord = {
    id: newPrefixedId('hld'),
    pool_id: params.pool.id,
    pool_slug: params.pool.slug,
    start_at: new Date(params.startMs).toISOString(),
    end_at: new Date(params.endMs).toISOString(),
    holder_token: holderToken,
    created_at: nowIso(params.nowMs),
    expires_at: new Date(expiresMs).toISOString(),
  };

  remaining.push(hold);
  await saveSlotHolds(params.d1, params.tenantId, params.pool.id, remaining);

  return {
    ok: true,
    hold,
    expires_in_seconds: Math.round(rules.hold_ttl_ms / 1000),
  };
}

export async function releaseSlotHold(params: {
  d1: D1Database;
  tenantId: string;
  poolId: string;
  holderToken: string;
  nowMs: number;
}): Promise<void> {
  const token = params.holderToken.trim();
  if (!token) return;
  const activeHolds = await loadActiveSlotHolds(params.d1, params.tenantId, params.poolId, params.nowMs);
  const remaining = activeHolds.filter((h) => h.holder_token !== token);
  if (remaining.length !== activeHolds.length) {
    await saveSlotHolds(params.d1, params.tenantId, params.poolId, remaining);
  }
}
