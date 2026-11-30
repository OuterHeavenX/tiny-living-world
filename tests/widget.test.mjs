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
