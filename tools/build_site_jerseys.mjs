// Builds site/assets/jerseys-data.js: every franchise's real home jersey by season, and the jersey shapes and era designs,
// from the game's own tables (src/common/nflJerseys.ts and src/ui/components/jerseyDesigns.ts in the game repo), so
// the site draws the same jerseys as the game's jersey cards. Fonts: copied to site/assets/fonts/jersey.
// Usage (Node 23.6+, which runs .ts files): node tools/build_site_jerseys.mjs <game repo folder>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const game = process.argv[2];
if (!game) { console.error('Usage: node tools/build_site_jerseys.mjs <game repo folder>'); process.exit(1); }
const imp = f => import(pathToFileURL(path.join(game, f)).href);
const { getNflJersey } = await imp('src/common/nflJerseys.ts');
const { outline, sleeveDesign, sideDesign, sleeveSpot } = await imp('src/ui/components/jerseyDesigns.ts');

const FIRST = 1966, LAST = new Date().getFullYear();
const teams = {};
const used = new Set();
for (let tid = 0; tid < 32; tid++) {
  const eras = [];
  let prev = '';
  for (let s = FIRST; s <= LAST; s++) {
    const j = getNflJersey(tid, s);
    if (!j) continue;
    const key = JSON.stringify(j);
    if (key !== prev) { eras.push([s, j]); prev = key; }
    used.add(`sleeve|${j.sleeve}|${j.cut}`).add(`sides|${j.sides}|${j.cut}`);
  }
  teams[tid] = eras;
}
// the plain fallback (no real jersey): today's cut with plain sleeve stripes
used.add('sleeve|stripes|modern').add('sides|none|modern');

const designs = {};
for (const k of used) {
  const [what, kind, cut] = k.split('|');
  designs[`${what}|${kind}|${cut}`] = (what === 'sleeve' ? sleeveDesign : sideDesign)(kind, cut).map(p => [p.role, p.d]);
}
const cuts = {};
for (const cut of ['classic', 'nineties', 'modern']) {
  cuts[cut] = { back: outline(cut, false), front: outline(cut, true), spot50: sleeveSpot(cut, 0.5), spot75: sleeveSpot(cut, 0.75) };
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
// A script, not JSON, so pages can draw jerseys right away (and from disk, where fetch is blocked)
fs.writeFileSync(path.join(root, 'site/assets/jerseys-data.js'), '// Built by tools/build_site_jerseys.mjs from the game\'s jersey tables. Seasons are real NFL seasons.\nwindow.NFL_JERSEYS = ' + JSON.stringify({ cuts, designs, teams }) + ';\n');
const fontDir = path.join(root, 'site/assets/fonts/jersey');
fs.mkdirSync(fontDir, { recursive: true });
for (const f of fs.readdirSync(path.join(game, 'public/fonts/jersey'))) fs.copyFileSync(path.join(game, 'public/fonts/jersey', f), path.join(fontDir, f));
console.log(`jerseys-data.js: ${Object.values(teams).reduce((n, e) => n + e.length, 0)} jersey eras, ${Object.keys(designs).length} designs; fonts copied`);
