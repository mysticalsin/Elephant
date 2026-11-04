import { describe, expect, it } from 'vitest';
import { activeFilterCount, readFilters, withFilter, withoutFilters } from './filters';

describe('library filters in the URL', () => {
  it('reads the six filters and ignores everything else', () => {
    const params = new URLSearchParams(
      'language=fr&serviceLine=01A&q=invoice&offer=&owner=%20&customer=01C&useCase=01U&other=1',
    );
    expect(readFilters(params)).toEqual({
      language: 'fr',
      serviceLine: '01A',
      customer: '01C',
      useCase: '01U',
    });
  });

  it('sets and removes one filter without touching the rest', () => {
    const params = new URLSearchParams('q=invoice&language=fr');
    expect(withFilter(params, 'offer', '01O').toString()).toBe('q=invoice&language=fr&offer=01O');
    expect(withFilter(params, 'language', null).toString()).toBe('q=invoice');
    expect(params.toString()).toBe('q=invoice&language=fr');
  });

  it('clears every filter but keeps other parameters', () => {
    const params = new URLSearchParams('q=x&language=fr&offer=1');
    expect(withoutFilters(params).toString()).toBe('q=x');
  });

  it('counts the active ones', () => {
    expect(activeFilterCount({})).toBe(0);
    expect(activeFilterCount({ language: 'fr', owner: '1' })).toBe(2);
  });
});
