// The Scriptable widget: it must be up to date with src/sim, the packed simulation must behave
// exactly like the real one, and every widget size and app action must run without errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Society } from '../src/sim/society.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = () => readFileSync(join(root, 'widget/Willowbrook.js'), 'utf8');

test('widget/Willowbrook.js is rebuilt from the current sources', () => {
  const before = built();
  execFileSync(process.execPath, [join(root, 'tools/build-widget.mjs')]);
  assert.equal(built(), before, 'run `npm run build:widget` and commit widget/Willowbrook.js');
});

test('the packed simulation matches src/sim exactly', () => {
  const sim = new Function(built().split('// ===== Widget')[0] + '; return __sim;')();
  const A = sim.society.Society.create(777, { abs: 0 }), B = Society.create(777, { abs: 0 });
  for (let d = 0; d < 30; d++) { A.advance(1440); B.advance(1440); }
  assert.equal(JSON.stringify(A.s), JSON.stringify(B.s));
  assert.deepEqual(A.checkInvariants(), []);
});

test('every widget size and app action runs', () => {
  const out = mkdtempSync(join(tmpdir(), 'tlw-widget-'));
  try {
    const log = execFileSync(process.execPath, [join(root, 'tools/preview-widget.mjs'), out], { encoding: 'utf8' });
    assert.match(log, /\(9 widgets\)/);
    assert.match(log, /Town imported ✓/);
    assert.match(log, /export loads in the game format: true/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

// Pulls one top-level function out of widget/app.js so it can run here without Scriptable.
const appSrc = () => readFileSync(join(root, 'widget/app.js'), 'utf8');
function appFunction(name) {
  const m = appSrc().match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'));
  assert.ok(m, `widget/app.js has function ${name}`);
  return m[0];
}

test('widget catch-up keeps fractional minutes, so the town clock never drifts', () => {
  const PACES = { real: { perMin: 1 }, relaxed: { perMin: 4 }, game: { perMin: 60 } };
  for (const pace of Object.keys(PACES)) {
    let clock = 1_700_000_000_000;
    const fakeDate = { now: () => clock };
    const make = new Function('Date', 'PACES', 'MAX_CATCHUP', 'DAY',
      `${appFunction('advanceTown')}\n${appFunction('catchUp')}\nreturn catchUp;`);
    const catchUp = make(fakeDate, PACES, 14 * 1440, 1440);
    const S = Society.create(4242, { abs: 0 }), start = S.s.abs;
    const town = { S, meta: { pace, lastReal: clock } };
    // 96 refreshes 15.5 real minutes apart (Codex's example): 1,488 real minutes in all.
    for (let i = 0; i < 96; i++) { clock += 15.5 * 60000; catchUp(town); }
    const want = Math.floor(1488 * PACES[pace].perMin);
    assert.ok(Math.abs((S.s.abs - start) - want) <= 1, `${pace}: town advanced ${S.s.abs - start} min, expected ~${want}`);
  }
});

test('widget "Support the proposal at Town Hall" really records support', () => {
  const call = appSrc().match(/influence\(town, 'support-proposal', (\{[^}]*\})\)/);
  assert.ok(call, 'widget calls support-proposal');
  const args = new Function(`return ${call[1]};`)();
  assert.ok(args.plot, 'support-proposal is given a plot');
  const S = Society.create(99, { abs: 0 });
  S.s.town.proposals.push({ id: 'QT', key: 'trees', title: 'Plant new trees', cost: 700, rep: .04, status: 'pending', day: S.day, votes: {} });
  S.setMode('influence');
  const r = S.influence('support-proposal', args);
  assert.equal(r.ok, true, r.message);
  assert.equal(S.s.town.playerSupport.QT, true);
});
