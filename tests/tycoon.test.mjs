// Tycoon mode: you move in with savings, buy land, build, rent out, run a business and sell.
// The rest of the town must keep working exactly as before, and every dollar must be accounted for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Society, DAY, TYCOON } from '../src/sim/society.js';

const run = (S, days) => { for (let d = 0; d < days; d++) { S.advance(DAY); const bad = S.checkInvariants(); assert.deepEqual(bad, [], `day ${S.day}: ${bad.join('; ')}`); } return S; };
const fresh = (seed = 777) => { const S = Society.create(seed, { abs: 480 }); S.setMode('tycoon'); return S; };

test('tycoon: nothing works until you switch modes and move in', () => {
  const S = Society.create(777, { abs: 480 });
  assert.equal(S.tycoon('buy', { plot: 'P011' }).ok, false);
  S.setMode('tycoon');
  assert.match(S.tycoon('buy', { plot: 'P011' }).message, /Move to Willowbrook/);
  assert.equal(S.playerStart('Jimmy').ok, true);
  assert.equal(S.cash('player'), TYCOON.startCash);
  assert.equal(S.playerStart('Again').ok, false, 'you only arrive once');
  assert.equal(S.nameOf('player'), 'Jimmy');
  assert.deepEqual(S.checkInvariants(), []);
});

test('tycoon: a town where nobody plays runs exactly as before', () => {
  const A = Society.create(31), B = Society.create(31); B.setMode('tycoon'); B.setMode('observer');
  for (let d = 0; d < 25; d++) { A.advance(DAY); B.advance(DAY); }
  assert.equal(JSON.stringify(A.s.people), JSON.stringify(B.s.people));
  assert.equal(JSON.stringify(A.s.businesses), JSON.stringify(B.s.businesses));
});

test('tycoon: buy land, build a house, find tenants and collect rent', () => {
  const S = fresh(); S.playerStart('Jimmy');
  const buy = S.tycoon('buy', { plot: 'P011' }); assert.ok(buy.ok, buy.message);
  assert.equal(S.s.plots.P011.owner, 'player'); assert.equal(S.cash('player'), TYCOON.startCash - 6200);
  assert.equal(S.tycoon('build-house', { plot: 'P005' }).ok, false, 'can’t build on land you don’t own');
  const build = S.tycoon('build-house', { plot: 'P011' }); assert.ok(build.ok, build.message);
  run(S, 20);
  assert.ok(S.isHouse(S.s.plots.P011), 'the house was finished');
  const h = S.s.player.homes.P011; assert.ok(h && h.tenant, 'a family moved in');
  assert.ok(S.s.player.stats.rent > 0, 'rent was paid');
  assert.ok(S.townsfolk() > 90, 'the tenants shop in town');
  assert.ok(S.valueOf(S.s.plots.P011) > 6200 + 5000, 'a rented house is worth more than the land');
  const goals = S.s.player.goals.map(g => g.key);
  for (const k of ['first-plot', 'first-build', 'first-tenant']) assert.ok(goals.includes(k), k);
});

test('tycoon: rents that are far too high drive tenants away', () => {
  const S = fresh(); S.playerStart(); S.tycoon('buy', { plot: 'P011' }); S.tycoon('build-house', { plot: 'P011' });
  run(S, 20); assert.ok(S.s.player.homes.P011.tenant);
  const fair = S.fairRent(S.s.plots.P011); assert.ok(S.tycoon('set-rent', { plot: 'P011', rent: fair * 2 }).ok);
  run(S, 25);
  assert.ok(S.s.events.some(e => e.type === 'tycoon.moveout' && /too high/.test(e.text)), 'tenants left over the rent');
});

test('tycoon: offers — homes refuse, low offers get a counter, good offers buy the plot', () => {
  const S = fresh(); S.playerStart();
  assert.match(S.tycoon('offer', { plot: 'P008', amount: 50000 }).message, /lives here/);
  assert.match(S.tycoon('offer', { plot: 'P006', amount: 50000 }).message, /Public land/);
  const low = S.tycoon('offer', { plot: 'P010', amount: 3000 }); assert.equal(low.ok, false); assert.match(low.message, /closer to \$/);
  assert.match(S.tycoon('offer', { plot: 'P010', amount: 9000 }).message, /still thinking/, 'owners need a few days between offers');
  run(S, TYCOON.offerCooldown);
  const ok = S.tycoon('offer', { plot: 'P010', amount: 8000 }); assert.ok(ok.ok, ok.message);
  assert.equal(S.s.plots.P010.owner, 'player');
});

test('tycoon: open a business — a manager runs it, profits and lease rent come back to you', () => {
  const S = fresh(); S.playerStart(); S.tycoon('buy', { plot: 'P011' });
  const r = S.tycoon('build-business', { plot: 'P011', category: 'restaurant' }); assert.ok(r.ok, r.message);
  assert.ok(S.debtOf('player') === 0, 'stages are paid as they start, not all at once');
  run(S, 40);
  const b = Object.values(S.s.businesses).find(x => x.owner === 'player'); assert.ok(b && S.isOperating(b), 'the restaurant opened');
  assert.ok(S.s.player.stats.profits > 0, 'owner draws reached you');
  const before = S.cash('player'), c = S.tycoon('collect', { plot: 'P011' });
  if (c.ok) assert.ok(S.cash('player') > before);
  assert.ok(S.tycoon('set-price', { plot: 'P011', mult: 1.1 }).ok); assert.equal(b.priceMul, 1.1);
  assert.ok(S.tycoon('close', { plot: 'P011' }).ok); assert.equal(b.status, 'closed');
  assert.deepEqual(S.checkInvariants(), []);
});

test('tycoon: buying a plot with a shop on it makes you the shop’s landlord', () => {
  const S = fresh(); S.playerStart(); S.tycoon('borrow', { amount: 8000 });
  const r = S.tycoon('offer', { plot: 'P005', amount: 17000 }); assert.ok(r.ok, r.message);
  run(S, 5);
  assert.ok(S.s.player.stats.lease > 0, 'the bakery pays you rent');
});

test('tycoon: the bank lends up to your limit, loans are repaid, and you can sell', () => {
  const S = fresh(); S.playerStart();
  const credit = S.playerCredit(); assert.equal(S.tycoon('borrow', { amount: credit + 1000 }).ok, false);
  assert.ok(S.tycoon('borrow', { amount: 2000 }).ok); assert.equal(S.debtOf('player'), 2000);
  assert.ok(S.tycoon('repay', {}).ok); assert.equal(S.debtOf('player'), 0);
  S.tycoon('buy', { plot: 'P011' }); S.tycoon('build-house', { plot: 'P011' }); run(S, 20);
  const v = S.valueOf(S.s.plots.P011); assert.ok(S.tycoon('sell', { plot: 'P011', price: v }).ok);
  run(S, 20);
  assert.notEqual(S.s.plots.P011.owner, 'player', 'a buyer came for the house');
  assert.ok(S.s.player.stats.sales >= v * .9);
  assert.deepEqual(S.checkInvariants(), []);
});

test('tycoon: saves round-trip, and older saves without a player still load', () => {
  const S = fresh(); S.playerStart('Jimmy'); S.tycoon('buy', { plot: 'P011' }); S.tycoon('build-house', { plot: 'P011' }); run(S, 15);
  const R = Society.fromJSON(JSON.parse(JSON.stringify(S.toJSON())));
  run(R, 5); run(S, 5);
  assert.equal(JSON.stringify(R.s), JSON.stringify(S.s), 'a loaded town continues exactly like the original');
  const old = JSON.parse(JSON.stringify(Society.create(5).toJSON())); delete old.player; delete old.accounts.player;
  const O = Society.fromJSON(old); assert.equal(O.s.player.active, false); run(O, 3);
});

test('tycoon: 20 towns of random play keep every invariant', () => {
  const acts = ['buy', 'offer', 'build-house', 'build-business', 'demolish', 'close', 'sell', 'unlist', 'set-rent', 'repair', 'collect', 'set-price', 'repay', 'borrow'];
  const cats = ['bakery', 'cafe', 'florist', 'repair', 'bookstore', 'general', 'restaurant', 'gallery'], plots = ['P005', 'P007', 'P008', 'P010', 'P011', 'P001', 'P009'];
  for (let seed = 1; seed <= 20; seed++) {
    const S = fresh(seed * 53); S.playerStart('Fuzz');
    let r = seed; const rnd = n => { r = (r + 0x6D2B79F5) | 0; let t = Math.imul(r ^ r >>> 15, 1 | r); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return Math.floor(((t ^ t >>> 14) >>> 0) / 4294967296 * n); };
    for (let d = 0; d < 60; d++) {
      for (let k = 0; k < 3; k++) {
        const own = S.playerPlots().map(p => p.id), plot = own.length && rnd(3) ? own[rnd(own.length)] : plots[rnd(plots.length)];
        S.tycoon(acts[rnd(acts.length)], { plot, amount: [2000, 9000, 16000][rnd(3)], category: cats[rnd(cats.length)], rent: 30 + rnd(120), mult: [.8, 1, 1.2][rnd(3)], price: 5000 + rnd(15000) });
      }
      S.advance(DAY);
      const bad = S.checkInvariants(); assert.deepEqual(bad, [], `seed ${seed} day ${S.day}: ${bad.join('; ')}`);
    }
  }
});

test('tycoon: the portfolio still shows while a rental house is being demolished', () => {
  for (const how of ['tycoon', 'sandbox']) {
    const S = fresh(); S.playerStart(); S.tycoon('buy', { plot: 'P011' }); S.tycoon('build-house', { plot: 'P011' });
    run(S, 20); assert.ok(S.s.player.homes.P011, 'the house is rented out');
    if (how === 'tycoon') assert.ok(S.tycoon('demolish', { plot: 'P011' }).ok);
    else { S.setMode('sandbox'); S.sandbox('demolish', { plot: 'P011' }); S.setMode('tycoon'); }
    const p = S.playerSummary().props.find(x => x.id === 'P011'); // used to throw before the next daily update
    assert.equal(p.kind, 'demolition', how); assert.equal(p.house, null, how);
    run(S, 1); assert.equal(S.s.player.homes.P011, undefined, `${how}: the old home entry is cleared`);
  }
});
