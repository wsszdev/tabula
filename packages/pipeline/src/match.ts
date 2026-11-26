import { normalizeName } from './geo.ts';

export interface Candidate {
  qid: string;
  label: string;
  aliases: string[];
  inception: number | null;
  dissolved: number | null;
  sitelinks: number;
}
export interface Assignment { qid: string; from: number; to: number; method: string; confidence: number }

const TEMPLATES = [
  (n: string) => `kingdom of ${n}`, (n: string) => `${n} empire`, (n: string) => `empire of ${n}`, (n: string) => `republic of ${n}`,
  (n: string) => `sultanate of ${n}`, (n: string) => `${n} sultanate`, (n: string) => `duchy of ${n}`, (n: string) => `grand duchy of ${n}`,
  (n: string) => `principality of ${n}`, (n: string) => `${n} kingdom`, (n: string) => `${n} khanate`, (n: string) => `khanate of ${n}`,
  (n: string) => `${n} caliphate`, (n: string) => `${n} dynasty`, (n: string) => `county of ${n}`, (n: string) => `${n} culture`, (n: string) => `${n} civilization`,
  (n: string) => `colony of ${n}`, (n: string) => `${n} colony`, (n: string) => `crown colony of ${n}`, (n: string) => `${n} protectorate`,
  (n: string) => `territory of ${n}`, (n: string) => `${n} territory`, (n: string) => `emirate of ${n}`, (n: string) => `${n} emirate`,
  (n: string) => `state of ${n}`, (n: string) => `${n} state`, (n: string) => `${n} confederacy`, (n: string) => `${n} confederation`,
  (n: string) => `imamate of ${n}`, (n: string) => `${n} imamate`, (n: string) => `tsardom of ${n}`, (n: string) => `${n} principality`,
];

/** Strips annotations map makers add, so "Madagascar (France)" looks up "Madagascar". */
export function baseName(name: string): string {
  return normalizeName(name.replace(/\(.*?\)/g, ' '));
}

/** Colonial powers as map annotations name them, and the adjective Wikidata labels use. */
const POWER_ADJECTIVE: [RegExp, string][] = [
  [/^(france|french)$/, 'french'], [/^(uk|united kingdom|britain|great britain|british|england|english)$/, 'british'],
  [/^(spain|spanish)$/, 'spanish'], [/^(portugal|portuguese)$/, 'portuguese'], [/^(netherlands|dutch|holland)$/, 'dutch'],
  [/^(belgium|belgian)$/, 'belgian'], [/^(germany|german)$/, 'german'], [/^(italy|italian)$/, 'italian'], [/^(denmark|danish)$/, 'danish'],
  [/^(japan|japanese)$/, 'japanese'], [/^(russia|russian)$/, 'russian'], [/^(usa|united states|us|american)$/, 'american'],
  [/^(ottoman empire|ottoman|turkey)$/, 'ottoman'], [/^(sweden|swedish)$/, 'swedish'], [/^(norway|norwegian)$/, 'norwegian'],
  [/^(china|chinese|qing)$/, 'chinese'], [/^(egypt|egyptian)$/, 'egyptian'],
];

/**
 * Other spellings a map name can have on Wikidata: "Korea, Republic of" is "Republic of Korea",
 * "Algeria (France)" is "French Algeria", "The Gambia" is "Gambia".
 */
export function nameVariants(name: string): string[] {
  const out = new Set<string>();
  const base = baseName(name);
  if (base) out.add(base);
  const raw = name.replace(/\(.*?\)/g, ' ').trim();
  const comma = /^(.+?),\s*(.+)$/.exec(raw);
  if (comma) out.add(normalizeName(`${comma[2]} ${comma[1]}`));
  for (const v of [...out]) if (v.startsWith('the ')) out.add(v.slice(4));
  const paren = /\(([^)]+)\)/.exec(name)?.[1];
  if (paren && base) {
    const p = normalizeName(paren);
    const adj = POWER_ADJECTIVE.find(([re]) => re.test(p))?.[1];
    if (adj) out.add(`${adj} ${base}`);
  }
  return [...out];
}

export class CandidateIndex {
  private byName = new Map<string, { c: Candidate; how: 'label' | 'alias' }[]>();
  constructor(cands: Candidate[]) {
    for (const c of cands) {
      this.add(c.label, c, 'label');
      for (const a of c.aliases) this.add(a, c, 'alias');
    }
  }
  private add(name: string, c: Candidate, how: 'label' | 'alias') {
    const k = normalizeName(name);
    if (!k) return;
    const list = this.byName.get(k) ?? [];
    if (!list.some((x) => x.c.qid === c.qid && x.how === how)) list.push({ c, how });
    this.byName.set(k, list);
  }
  lookup(name: string) {
    const out: { c: Candidate; how: string; tier: 'label' | 'alias' | 'template' }[] = [];
    const seen = new Set<string>();
    const add = (x: { c: Candidate; how: string }, tier: 'label' | 'alias' | 'template') => {
      const k = `${x.c.qid}|${tier}`;
      if (!seen.has(k)) { seen.add(k); out.push({ ...x, tier }); }
    };
    const variants = nameVariants(name);
    for (const n of variants) for (const x of this.byName.get(n) ?? []) add(x, x.how as 'label' | 'alias');
    for (const n of variants) for (const t of TEMPLATES) for (const x of this.byName.get(t(n)) ?? []) add(x, 'template');
    return out;
  }
}

const TIER_BASE = { label: 0.85, template: 0.75, alias: 0.68 } as const;

/** Scores a candidate for one instant: specific, well-documented polities beat long-lived catch-alls. */
export function scoreAt(c: Candidate, tier: 'label' | 'alias' | 'template', t: number): number | null {
  const dated = c.inception != null || c.dissolved != null;
  if (c.inception != null && t < c.inception - 1) return null;
  if (c.dissolved != null && t >= c.dissolved + 1) return null;
  if (!dated) return null;
  let span = (c.dissolved ?? 2030) - (c.inception ?? c.dissolved! - 1000);
  span = Math.max(span, 1);
  const specificity = 0.1 * (1 - Math.min(Math.log10(span) / 4, 1));
  const fame = 0.1 * Math.min(Math.log10(c.sitelinks + 1) / 2, 1);
  // An item with no end date usually describes the present-day state; in the past it is a weak fallback.
  const presentDayPenalty = c.dissolved == null && t < 1945 ? 0.25 : 0;
  return TIER_BASE[tier] + specificity + fame - presentDayPenalty;
}

/**
 * Assigns time-bounded Wikidata identities to a map entity over [from, to).
 * The range is sampled at every candidate boundary; each resulting span takes the
 * best candidate alive during it. Undated candidates are accepted only as a low-confidence
 * fallback for an exact label, so a date mismatch can never be hidden by them.
 */
export function assignIdentities(name: string, from: number, to: number, index: CandidateIndex): Assignment[] {
  const hits = index.lookup(name).filter((h) => h.c.sitelinks >= (h.tier === 'label' ? 1 : 3));
  if (!hits.length) return [];
  const cuts = new Set([from, to]);
  for (const { c } of hits) {
    for (const v of [c.inception, c.dissolved]) if (v != null && v > from && v < to) cuts.add(v);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const spans: Assignment[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i]!, b = sorted[i + 1]!;
    const mid = (a + b) / 2;
    let best: { qid: string; tier: string; score: number } | null = null;
    for (const h of hits) {
      const s = scoreAt(h.c, h.tier, mid);
      if (s != null && (!best || s > best.score)) best = { qid: h.c.qid, tier: h.tier, score: s };
    }
    if (!best) continue;
    const last = spans.at(-1);
    if (last && last.qid === best.qid && last.to === a) last.to = b;
    else spans.push({ qid: best.qid, from: a, to: b, method: `name-${best.tier}+date`, confidence: Math.min(best.score, 0.95) });
  }
  if (!spans.length) {
    const undated = hits.filter((h) => h.tier === 'label' && h.c.inception == null && h.c.dissolved == null).sort((x, y) => y.c.sitelinks - x.c.sitelinks)[0];
    if (undated) spans.push({ qid: undated.c.qid, from, to, method: 'name-label, undated', confidence: 0.5 });
  }
  return spans;
}

const CLASS_ORDER: [RegExp, string][] = [
  [/colon|protectorate|dependen|mandate|viceroyalty|occupied|overseas/i, 'dependency'],
  [/empire|caliphate/i, 'empire'],
  [/archaeological|ethnic|culture|civili[sz]ation|people|tribe/i, 'culture'],
  [/kingdom|monarchy|duchy|principality|sultanate|khanate|emirate|realm|dynasty/i, 'kingdom'],
  [/republic|federation|confedera|sovereign state/i, 'republic'],
];

export function classFromInstances(labels: string[]): string | null {
  for (const [re, k] of CLASS_ORDER) if (labels.some((l) => re.test(l))) return k;
  return null;
}

export interface Span { qid: string; from: number; to: number; method: string; confidence: number }

/** The parts of [from, to) no span covers. */
export function gapsOf(spans: { from: number; to: number }[], from: number, to: number, minLen = 0.01): [number, number][] {
  const gaps: [number, number][] = [];
  let cur = from;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    if (s.from > cur + minLen) gaps.push([cur, Math.min(s.from, to)]);
    cur = Math.max(cur, s.to);
  }
  if (cur < to - minLen) gaps.push([cur, to]);
  return gaps.filter(([a, b]) => b - a > minLen);
}

export interface Dated { inception: number | null; dissolved: number | null }

/** The part of [a, b) an item existed in, with the year of slack snapshots and coded dates need. */
export function aliveWithin(d: Dated, a: number, b: number): [number, number] | null {
  if (d.inception == null && d.dissolved == null) return null;
  const from = Math.max(a, d.inception != null ? d.inception - 1 : a);
  const to = Math.min(b, d.dissolved != null ? d.dissolved + 1 : b);
  return to - from > 0.01 ? [from, to] : null;
}

/**
 * Fills a gap next to a known identity by walking Wikidata's documented "replaces" or
 * "replaced by" links: Mali before 1960 is what Mali replaced, French Sudan. Only items
 * with stated dates that overlap the gap are used, so the walk cannot invent a period.
 */
export function chainFill(
  gap: [number, number], neighbour: string, direction: 'back' | 'forward',
  links: (qid: string) => string[], dates: (qid: string) => Dated | null, maxDepth = 5, near: (qid: string) => boolean = () => true,
  named: (qid: string) => boolean = () => false, inside: (qid: string) => boolean = () => false,
): Span[] {
  const out: Span[] = [];
  let [a, b] = gap;
  let from = neighbour;
  const seen = new Set([neighbour]);
  for (let depth = 0; depth < maxDepth && b - a > 0.01; depth++) {
    const found: { qid: string; span: [number, number] }[] = [];
    for (const q of links(from)) {
      if (seen.has(q) || found.some((f) => f.qid === q)) continue;
      const d = dates(q);
      const alive = d && aliveWithin(d, a, b);
      if (!alive || !near(q)) continue;
      // Going back, the predecessor must reach the edge of the known identity; going forward, start from it.
      const edge = direction === 'back' ? alive[1] >= b - 1.5 : alive[0] <= a + 1.5;
      if (!edge) continue;
      found.push({ qid: q, span: alive });
    }
    // A state that split (Venice in 1797: Austria, the Cisalpine Republic, the Ionian Islands) has several successors.
    // Only the one the map names, or failing that the only one placed inside the territory, is taken (French Sudan,
    // not Senegal, for Mali). Otherwise the gap stays open.
    const one = (xs: typeof found) => (xs.length === 1 ? xs[0] : null);
    const best = one(found) ?? one(found.filter((f) => named(f.qid))) ?? one(found.filter((f) => inside(f.qid)));
    if (process.env.TABULA_CHAIN_DEBUG && found.length > 1) console.error('ambiguous', from, found.map((f) => f.qid).join(','), '->', best?.qid ?? '-');
    if (!best) break;
    seen.add(best.qid);
    const span: [number, number] = direction === 'back' ? [best.span[0], b] : [a, best.span[1]];
    out.push({ qid: best.qid, from: span[0], to: span[1], method: `chain-${direction === 'back' ? 'replaces' : 'replaced-by'}+date`, confidence: 0.8 - 0.03 * depth });
    if (direction === 'back') b = span[0]; else a = span[1];
    from = best.qid;
  }
  return out;
}

const GENERIC = new Set(['of', 'the', 'and', 'kingdom', 'empire', 'khanate', 'khaganate', 'sultanate', 'emirate', 'confederation', 'confederacy', 'state', 'states', 'people', 'peoples',
  'tribe', 'tribes', 'culture', 'cultures', 'hunter', 'hunters', 'gatherer', 'gatherers', 'farmers', 'pastoralists', 'nomads', 'nomadic', 'dynasty', 'republic', 'principality', 'duchy', 'realm', 'nation', 'land', 'lands', 'colony', 'territory', 'de', 'la', 'du', 'des', 'el', 'al']);
const sig = (s: string) => new Set(normalizeName(s.replace(/\(.*?\)/g, ' ')).split(' ').filter((w) => w && !GENERIC.has(w)).map((w) => (w.length > 4 ? w.replace(/(ies)$/, 'y').replace(/s$/, '') : w)));

/** A search result names the map entity when its distinctive words cover the map name's, or the reverse. */
export function namesAgree(mapName: string, itemNames: string[]): boolean {
  const n = sig(mapName);
  if (!n.size) return false;
  return itemNames.some((x) => {
    const s = sig(x);
    if (!s.size) return false;
    // The item may name less than the map ("Aboriginal Australians" for "Australian aboriginal hunter-gatherers"),
    // but not much less: "Eastern Hunter-Gatherer" does not name "Eastern North American hunter-gatherers".
    return ([...n].every((w) => s.has(w)) && s.size <= n.size + 2) || ([...s].every((w) => n.has(w)) && s.size >= n.size - 1 && s.size >= Math.min(2, n.size));
  });
}

/** An item's coordinates, when stated, must fall near where the map draws the territory. */
export function nearBox(coord: [number, number] | null, box: [number, number, number, number], marginDeg = 12): boolean {
  if (!coord) return true;
  const [lon, lat] = coord;
  return lon >= box[0] - marginDeg && lon <= box[2] + marginDeg && lat >= box[1] - marginDeg && lat <= box[3] + marginDeg;
}
