import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REEL, reel } from './reel';

beforeEach(() => {
  sessionStorage.clear();
  reel.reload();
});
afterEach(() => vi.restoreAllMocks());

describe('reel store', () => {
  it('adds in order, ignores duplicates and removes', () => {
    expect(reel.add('a')).toBe('added');
    expect(reel.add('b')).toBe('added');
    expect(reel.add('a')).toBe('exists');
    expect(reel.get()).toEqual(['a', 'b']);
    reel.remove('a');
    expect(reel.get()).toEqual(['b']);
    reel.clear();
    expect(reel.get()).toEqual([]);
  });

  it('holds at most 20 videos', () => {
    for (let i = 0; i < MAX_REEL; i++) expect(reel.add(`v${i}`)).toBe('added');
    expect(reel.add('one-more')).toBe('full');
    expect(reel.get()).toHaveLength(MAX_REEL);
  });

  it('survives a reload of the page through sessionStorage', () => {
    reel.add('a');
    reel.add('b');
    reel.reload();
    expect(reel.get()).toEqual(['a', 'b']);
    expect(JSON.parse(sessionStorage.getItem('vision.reel') ?? '[]')).toEqual(['a', 'b']);
  });

  it('ignores damaged storage', () => {
    sessionStorage.setItem('vision.reel', '{"nope":1}');
    reel.reload();
    expect(reel.get()).toEqual([]);
    sessionStorage.setItem('vision.reel', JSON.stringify(['a', 'a', 3, '', 'b']));
    reel.reload();
    expect(reel.get()).toEqual(['a', 'b']);
  });

  it('keeps working in memory when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    reel.reload();
    expect(reel.get()).toEqual([]);
    expect(reel.add('a')).toBe('added');
    expect(reel.has('a')).toBe(true);
  });
});

describe('reel reorder', () => {
  it('applies the new order, keeps unlisted ids at the end and ignores strangers and repeats', () => {
    reel.add('a');
    reel.add('b');
    reel.add('c');
    reel.reorder(['c', 'a', 'a', 'zzz']);
    expect(reel.get()).toEqual(['c', 'a', 'b']);
    expect(JSON.parse(sessionStorage.getItem('vision.reel') ?? '[]')).toEqual(['c', 'a', 'b']);
  });

  it('does not notify when nothing changes', () => {
    reel.add('a');
    reel.add('b');
    const listener = vi.fn();
    const unsubscribe = reel.subscribe(listener);
    const before = reel.get();
    reel.reorder(['a', 'b']);
    expect(reel.get()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    reel.reorder(['b', 'a']);
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
