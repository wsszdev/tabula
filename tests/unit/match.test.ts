import { describe, expect, it } from 'vitest';
import { CandidateIndex, assignIdentities, baseName, chainFill, classFromInstances, gapsOf, nameVariants, namesAgree, nearBox } from '../../packages/pipeline/src/match.ts';

const C = (qid: string, label: string, inception: number | null, dissolved: number | null, sitelinks = 50, aliases: string[] = []) => ({ qid, label, aliases, inception, dissolved, sitelinks });
const idx = new CandidateIndex([
  C('Q142', 'France', 843, null, 300),
  C('Q70972', 'Kingdom of France', 987, 1792.7, 80, ['France']),
  C('Q58296', 'French First Republic', 1792.7, 1804.4, 60, ['France']),
  C('Q2277', 'Roman Empire', -26, 395, 200),
  C('Q17167', 'Roman Republic', -508, -26, 150),
  C('Q1', 'Atlantis', null, null, 90),
]);

describe('temporal entity matching', () => {
  it('splits one map name across the states it was', () => {
    const s = assignIdentities('France', 1700, 1800, idx);
    expect(s.map((x) => x.qid)).toEqual(['Q70972', 'Q58296']);
    expect(s[0]!.to).toBeCloseTo(1792.7);
    expect(s[1]!.to).toBe(1800);
  });
  it('picks the specific state over the long-lived catch-all', () => {
    expect(assignIdentities('France', 1500, 1510, idx)[0]!.qid).toBe('Q70972');
  });
  it('never links a state outside its documented existence', () => {
    expect(assignIdentities('Roman Empire', 1000, 1100, idx)).toEqual([]);
    expect(assignIdentities('Kingdom of France', 1900, 1950, idx)).toEqual([]);
  });
  it('finds templated names', () => {
    const i = new CandidateIndex([C('Q9', 'Empire of Japan', 1868, 1947, 80)]);
    expect(assignIdentities('Japan', 1900, 1910, i)[0]!.qid).toBe('Q9');
  });
  it('accepts undated items only with low confidence', () => {
    const s = assignIdentities('Atlantis', 1000, 1100, idx);
    expect(s[0]!.confidence).toBeLessThanOrEqual(0.5);
    expect(s[0]!.method).toContain('undated');
  });
  it('ignores map annotations', () => {
    expect(baseName('Madagascar (France)')).toBe('madagascar');
    expect(baseName('Đại Việt')).toBe('dai viet');
  });
  it('classifies by what Wikidata calls it, dependency first', () => {
    expect(classFromInstances(['colony', 'kingdom'])).toBe('dependency');
    expect(classFromInstances(['historical country', 'empire'])).toBe('empire');
    expect(classFromInstances(['archaeological culture'])).toBe('culture');
    expect(classFromInstances(['thing'])).toBeNull();
  });
});

describe('name variants', () => {
  it('reorders CShapes "X, Y of" names', () => {
    expect(nameVariants('Korea, Republic of')).toContain('republic of korea');
    expect(nameVariants("Vietnam, Democratic Republic of")).toContain('democratic republic of vietnam');
  });
  it('turns a colonial annotation into the adjective form', () => {
    expect(nameVariants('Algeria (France)')).toContain('french algeria');
    expect(nameVariants('Gold Coast (UK)')).toContain('british gold coast');
    expect(nameVariants('Algeria (France)')).toContain('algeria');
  });
  it('finds a colony through its annotated name', () => {
    const i = new CandidateIndex([C('Q1', 'French Algeria', 1830, 1962.5, 60)]);
    expect(assignIdentities('Algeria (France)', 1900, 1945, i)[0]!.qid).toBe('Q1');
  });
});

describe('gap filling', () => {
  it('lists uncovered parts', () => {
    expect(gapsOf([{ from: 1960, to: 2020 }], 1886, 2020)).toEqual([[1886, 1960]]);
    expect(gapsOf([{ from: 1886, to: 1900 }, { from: 1950, to: 2020 }], 1886, 2020)).toEqual([[1900, 1950]]);
    expect(gapsOf([{ from: 1886, to: 2020 }], 1886, 2020)).toEqual([]);
  });
  const dates: Record<string, { inception: number | null; dissolved: number | null }> = {
    mali: { inception: 1960.7, dissolved: null }, fed: { inception: 1959.3, dissolved: 1960.7 }, sudan: { inception: 1880, dissolved: 1959.3 },
    person: { inception: null, dissolved: null }, late: { inception: 1990, dissolved: 2000 },
  };
  const links: Record<string, string[]> = { mali: ['person', 'late', 'fed'], fed: ['sudan'], sudan: [] };
  it('walks documented predecessors back through the gap', () => {
    const s = chainFill([1886, 1960.7], 'mali', 'back', (q) => links[q] ?? [], (q) => dates[q] ?? null);
    expect(s.map((x) => x.qid)).toEqual(['fed', 'sudan']);
    expect(s[1]!.from).toBe(1886);
    expect(s[0]!.to).toBe(1960.7);
  });
  it('never uses an item without dates or outside the gap', () => {
    expect(chainFill([1886, 1960.7], 'mali', 'back', () => ['person', 'late'], (q) => dates[q] ?? null)).toEqual([]);
  });
  it('stops when a state split into several dated successors', () => {
    const d: Record<string, { inception: number | null; dissolved: number | null }> = {
      venice: { inception: 697, dissolved: 1797.4 }, ionian: { inception: 1797.4, dissolved: 1800 }, cisalpine: { inception: 1797.5, dissolved: 1802 },
    };
    expect(chainFill([1797.4, 1814], 'venice', 'forward', () => ['ionian', 'cisalpine'], (q) => d[q] ?? null)).toEqual([]);
    expect(chainFill([1797.4, 1814], 'venice', 'forward', () => ['ionian'], (q) => d[q] ?? null).map((x) => x.qid)).toEqual(['ionian']);
    // The same successor stated twice (P1366 and P156) is not a split; the successor the map names settles a split.
    expect(chainFill([1797.4, 1814], 'venice', 'forward', () => ['ionian', 'ionian'], (q) => d[q] ?? null).map((x) => x.qid)).toEqual(['ionian']);
    expect(chainFill([1797.4, 1814], 'venice', 'forward', () => ['ionian', 'cisalpine'], (q) => d[q] ?? null, 5, () => true, (q) => q === 'cisalpine').map((x) => x.qid)).toEqual(['cisalpine']);
    expect(chainFill([1797.4, 1814], 'venice', 'forward', (q) => (q === 'venice' ? ['ionian', 'cisalpine'] : []), (q) => d[q] ?? null, 5, () => true, () => false, (q) => q === 'ionian').map((x) => x.qid)).toEqual(['ionian']);
  });
});

describe('search result checks', () => {
  it('accepts the same distinctive words, ignoring generic ones and plurals', () => {
    expect(namesAgree('Tupis', ['Tupi people'])).toBe(true);
    expect(namesAgree('Kimek-Kipchak khaganate', ['Kimek–Kipchak confederation'])).toBe(true);
    expect(namesAgree('Scythians', ['Scythians'])).toBe(true);
    expect(namesAgree('Dorset', ['Dorset culture'])).toBe(true);
  });
  it('rejects unrelated titles', () => {
    expect(namesAgree('Thule', ['Qaanaaq'])).toBe(false);
    expect(namesAgree('Bedouins', ['Arab tribes'])).toBe(false);
    expect(namesAgree('Eastern North American hunter-gatherers', ['Eastern Hunter-Gatherer'])).toBe(false);
    expect(namesAgree('Australian aboriginal hunter-gatherers', ['Aboriginal Australians'])).toBe(true);
    expect(namesAgree('Kingdom', ['Kingdom of France'])).toBe(false);
  });
  it('rejects items placed far from the territory', () => {
    expect(nearBox([-2.3, 50.8], [-95, 55, -60, 80])).toBe(false);
    expect(nearBox([-80, 64], [-95, 55, -60, 80])).toBe(true);
    expect(nearBox(null, [-95, 55, -60, 80])).toBe(true);
  });
});
