import { describe, expect, it } from 'vitest';
import { detectCustomers } from './detect.js';
import type { Detection } from './detect.js';
import { normalizeOrg } from './normalize.js';
import { jaroWinkler } from './match.js';

type Input = Parameters<typeof detectCustomers>[0];

function run(partial: Partial<Input>): Detection[] {
  return detectCustomers({
    transcript: [],
    screen: [],
    llmOrgs: [],
    customers: [],
    ignored: [],
    ...partial,
  });
}

const socgen = { id: 'c-sg', name: 'Société Générale', aliases: ['SocGen'] };

describe('normalizeOrg', () => {
  it('strips accents, case and punctuation', () => {
    expect(normalizeOrg("L'Oréal")).toBe('l oreal');
    expect(normalizeOrg('  Société--Générale!! ')).toBe('societe generale');
  });
  it('drops trailing legal suffixes repeatedly but never the only token', () => {
    expect(normalizeOrg('Société Générale SA')).toBe('societe generale');
    expect(normalizeOrg('Acme Group Ltd.')).toBe('acme');
    expect(normalizeOrg('Groupe SA')).toBe('groupe');
    expect(normalizeOrg('Inc')).toBe('inc');
    expect(normalizeOrg('')).toBe('');
  });
});

describe('jaroWinkler', () => {
  it('matches the reference values', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.9611, 3);
    expect(jaroWinkler('dixon', 'dicksonx')).toBeCloseTo(0.8133, 3);
    expect(jaroWinkler('crate', 'trace')).toBeCloseTo(0.7333, 3);
    // Five shared leading characters: the prefix bonus is capped at four.
    expect(jaroWinkler('bbecezbbx', 'bbececbbb')).toBeCloseTo(0.9111, 3);
    expect(jaroWinkler('dwayne', 'duane')).toBeCloseTo(0.84, 2);
    expect(jaroWinkler('abc', 'abc')).toBe(1);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
    expect(jaroWinkler('', 'a')).toBe(0);
  });
});

describe('detectCustomers', () => {
  it('returns [] for empty inputs', () => {
    expect(run({})).toEqual([]);
  });

  it('matches an alias in the transcript and the name on screen', () => {
    const out = run({
      customers: [socgen],
      transcript: [{ startMs: 5000, text: 'we worked with socgen last year' }],
      screen: [{ ms: 9000, text: 'SOCIÉTÉ GÉNÉRALE SA', frameKey: 'f/9' }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      matchedCustomerId: 'c-sg',
      source: 'speech',
      ms: 5000,
      frameKey: 'f/9',
      confidence: 1,
    });
  });

  it('matches accents, case and punctuation', () => {
    const out = run({
      customers: [{ id: 'lo', name: "L'Oréal", aliases: [] }],
      transcript: [{ startMs: 0, text: 'the loreal account' }],
    });
    expect(out.map((d) => d.matchedCustomerId)).toEqual(['lo']);
    const out2 = run({
      customers: [{ id: 'lo', name: 'loreal', aliases: [] }],
      screen: [{ ms: 1, text: "L'Oréal Paris", frameKey: 'k' }],
    });
    expect(out2.map((d) => d.matchedCustomerId)).toEqual(['lo']);
  });

  it('fuzzy matches multi-token names', () => {
    const out = run({
      customers: [{ id: 'sg', name: 'Société Générale SA', aliases: [] }],
      transcript: [{ startMs: 100, text: 'Societe Generale is a bank' }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.matchedCustomerId).toBe('sg');
    const typo = run({
      customers: [{ id: 'sg', name: 'Societe Generale', aliases: [] }],
      transcript: [{ startMs: 100, text: 'Societe Generalle is a bank' }],
    });
    expect(typo).toHaveLength(1);
    expect(typo[0]?.confidence).toBeGreaterThanOrEqual(0.92);
    expect(typo[0]?.confidence).toBeLessThan(1);
  });

  it('requires exact token equality for short names and aliases', () => {
    const c = [{ id: 'bnp', name: 'BNP Paribas', aliases: ['BNP'] }];
    expect(run({ customers: c, transcript: [{ startMs: 0, text: 'bnpx rocks' }] })).toEqual([]);
    expect(
      run({ customers: c, transcript: [{ startMs: 0, text: 'we met BNP today' }] }),
    ).toHaveLength(1);
    expect(run({ customers: c, transcript: [{ startMs: 0, text: 'bn p' }] })).toEqual([]);
  });

  it('ignores unrelated text', () => {
    expect(
      run({ customers: [socgen], transcript: [{ startMs: 0, text: 'nothing to see here' }] }),
    ).toEqual([]);
  });

  it('keeps a lowercase common word at low confidence but still reports it (fail closed)', () => {
    const c = [{ id: 'tot', name: 'Total', aliases: [] }];
    const cost = run({ customers: c, screen: [{ ms: 1, text: 'total cost', frameKey: 'f' }] });
    expect(cost).toHaveLength(1);
    expect(cost[0]?.matchedCustomerId).toBe('tot');
    expect(cost[0]?.confidence).toBeLessThan(0.6);
    const upper = run({ customers: c, screen: [{ ms: 1, text: 'TOTAL', frameKey: 'f' }] });
    expect(upper[0]?.confidence).toBe(1);
    const cap = run({ customers: c, transcript: [{ startMs: 1, text: 'Total were there' }] });
    expect(cap[0]?.confidence).toBe(1);
  });

  it('turns likely-customer LLM orgs into unmatched detections', () => {
    const out = run({
      llmOrgs: [{ name: 'ACME Logistics', source: 'speech', ms: 4000, isLikelyCustomer: true }],
    });
    expect(out).toEqual([
      {
        text: 'ACME Logistics',
        normalized: 'acme logistics',
        matchedCustomerId: null,
        source: 'llm',
        ms: 4000,
        frameKey: null,
        confidence: 0.7,
      },
    ]);
  });

  it('ignores non-customer LLM orgs', () => {
    expect(
      run({ llmOrgs: [{ name: 'Mozilla', source: 'screen', ms: 1, isLikelyCustomer: false }] }),
    ).toEqual([]);
  });

  it('lets the ignored list win over the LLM', () => {
    const out = run({
      llmOrgs: [{ name: 'Microsoft Azure', source: 'screen', ms: 1, isLikelyCustomer: true }],
      ignored: ['microsoft azure'],
    });
    expect(out).toEqual([]);
    const out2 = run({
      llmOrgs: [{ name: 'Microsoft Azure Inc.', source: 'screen', ms: 1, isLikelyCustomer: true }],
      ignored: ['Microsoft Azure'],
    });
    expect(out2).toEqual([]);
  });

  it('flags a known customer even when the LLM says it is not a customer', () => {
    const out = run({
      customers: [{ id: 'c1', name: 'Globex', aliases: [] }],
      llmOrgs: [{ name: 'Globex Corporation', source: 'speech', ms: 700, isLikelyCustomer: false }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ matchedCustomerId: 'c1', source: 'llm', ms: 700 });
  });

  it('matches LLM likely-customer orgs to a known customer', () => {
    const out = run({
      customers: [socgen],
      llmOrgs: [{ name: 'Societe Generale', source: 'speech', ms: 10, isLikelyCustomer: true }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.matchedCustomerId).toBe('c-sg');
  });

  it('dedupes by customer keeping earliest ms, max confidence and a frameKey', () => {
    const out = run({
      customers: [socgen],
      transcript: [
        { startMs: 3000, text: 'socgen again' },
        { startMs: 1000, text: 'the socgen team' },
      ],
      screen: [{ ms: 2000, text: 'Societe Generale', frameKey: 'f/2' }],
      llmOrgs: [{ name: 'Societe Generale', source: 'speech', ms: 500, isLikelyCustomer: true }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ms: 500, source: 'llm', confidence: 1, frameKey: 'f/2' });
  });

  it('dedupes unmatched LLM orgs by normalized text', () => {
    const out = run({
      llmOrgs: [
        { name: 'Acme Ltd', source: 'screen', ms: 90, isLikelyCustomer: true },
        { name: 'ACME', source: 'speech', ms: 30, isLikelyCustomer: true },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.ms).toBe(30);
  });

  it('keeps different customers separate and sorts by ms', () => {
    const out = run({
      customers: [socgen, { id: 'g', name: 'Globex', aliases: [] }],
      transcript: [
        { startMs: 9000, text: 'socgen' },
        { startMs: 100, text: 'Globex' },
      ],
    });
    expect(out.map((d) => d.matchedCustomerId)).toEqual(['g', 'c-sg']);
  });

  it('handles 10k words against 200 customers quickly', () => {
    const vocab = Array.from({ length: 3000 }, (_, i) => `w${(i * 7919).toString(36)}x${i}`);
    const words: string[] = [];
    for (let i = 0; i < 10_000; i++) words.push(vocab[(i * 31 + (i % 7)) % vocab.length] ?? 'a');
    const customers = Array.from({ length: 200 }, (_, i) => ({
      id: `c${i}`,
      name: `Customer${i.toString(36)} Holdings Partners`,
      aliases: [`Cust${i.toString(36)}`],
    }));
    words[5000] = 'customer7 holdings partners';
    const start = Date.now();
    const out = run({ customers, transcript: [{ startMs: 0, text: words.join(' ') }] });
    const elapsed = Date.now() - start;
    expect(out.map((d) => d.matchedCustomerId)).toContain('c7');
    expect(elapsed).toBeLessThan(1000);
  });

  it('pre-filters never drop a pair that plain Jaro-Winkler >= 0.92 would match', () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed % n;
    };
    const word = () => Array.from({ length: 4 + rnd(6) }, () => 'abcde'[rnd(5)]).join('');
    const mutate = (w: string) => {
      const chars = w.split('');
      for (let i = rnd(3); i > 0; i--) chars[rnd(chars.length)] = 'abcdexyz'[rnd(8)] ?? 'a';
      return chars.join('');
    };
    for (let i = 0; i < 1200; i++) {
      const name = i % 4 < 2 ? word() : `${word()} ${word()}`;
      const text = i % 2 === 0 ? mutate(name) : i % 4 === 1 ? word() : `${word()} ${word()}`;
      const expected = name === text || jaroWinkler(text, name) >= 0.92;
      const got = run({
        customers: [{ id: 'x', name, aliases: [] }],
        transcript: [{ startMs: 0, text }],
      }).length;
      if (expected) expect(got, `${name} / ${text}`).toBeGreaterThan(0);
    }
  });
});
