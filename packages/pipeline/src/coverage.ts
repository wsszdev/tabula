/**
 * Measures what the panels actually show: for sample years, how many mapped territories
 * have each kind of information. Runs the same panel code as the site.
 *
 *   tsx packages/pipeline/src/coverage.ts [--states] [--missing <year>]
 */
import { yearToT } from '@tabula/shared';
import { panelFromBundle } from '@tabula/shared';
import { entityBundle } from '../../server/src/panel.ts';
import { openDb } from './db.ts';

const YEARS = [-1000, -200, 100, 800, 1200, 1453, 1600, 1789, 1850, 1900, 1945, 2000];
const db = openDb();
const statesOnly = process.argv.includes('--states');
const missingAt = process.argv.includes('--missing') ? Number(process.argv[process.argv.indexOf('--missing') + 1]) : null;

const bundles = new Map<string, ReturnType<typeof entityBundle>>();
const bundle = (id: string) => (bundles.has(id) ? bundles.get(id)! : bundles.set(id, entityBundle(db, id)).get(id)!);

const COLS = ['linked', 'summary', 'ruler', 'flag', 'capital', 'language', 'religion', 'government'] as const;
console.log(['year', 'on map', ...COLS].join('\t'));
for (const year of missingAt != null ? [missingAt] : YEARS) {
  const t = yearToT(year);
  // Which tile set is shown that year: CShapes from 1886, otherwise the snapshot in force.
  const rows = db.prepare(`SELECT t.id, t.entity_id, t.class, t.name, t.area_km2 FROM territory t WHERE t.valid_from <= ? AND t.valid_to > ? AND (t.set_id = 'cs') = (? >= 1886) ORDER BY t.area_km2 DESC`).all(t, t, year) as any[];
  const n: Record<string, number> = Object.fromEntries(COLS.map((c) => [c, 0]));
  let total = 0;
  for (const r of rows) {
    if (statesOnly && r.class === 'culture') continue;
    const p = panelFromBundle(bundle(r.entity_id)!, r.id, year);
    if (!p) continue;
    total++;
    const has = {
      linked: !!p.identity, summary: !!p.identity?.summary, ruler: p.rulers.length > 0, flag: p.flags.length > 0, capital: !!p.capital,
      language: p.languages.official.length + p.languages.spoken.length > 0, religion: p.religions.official.length + p.religions.major.length > 0,
      government: p.government.length > 0,
    };
    for (const c of COLS) if (has[c]) n[c]!++;
    if (missingAt != null) console.log([r.name, r.class, Math.round(r.area_km2), ...COLS.filter((c) => !has[c])].join('\t'));
  }
  if (missingAt == null) console.log([year, total, ...COLS.map((c) => `${n[c]} (${Math.round((100 * n[c]!) / Math.max(total, 1))}%)`)].join('\t'));
}
