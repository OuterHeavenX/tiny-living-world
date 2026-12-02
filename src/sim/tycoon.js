// Tiny Living World — Tycoon mode (v0.7). You move to Willowbrook with your own savings and play the
// property game: buy land, build houses to rent out and businesses to run, collect rent and profits,
// borrow from the bank and sell when the price is right. It runs inside the same simulation as everyone
// else: every dollar still moves between two accounts, Town Hall still votes on permits, residents
// still bid against you, and your tenants become customers for the town's shops.
import { CATEGORIES, HOUSE, TOWN, TOWNSFOLK } from './defs.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = v => Math.round(v * 100) / 100;
const fmt = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US');

export const TYCOON = {
  startCash: 10000,      // your savings when you arrive
  credit: 12000,         // the bank lends this much, plus 40% of the property you own
  loanRate: .0005,       // per day on the balance
  loanTerm: 240,         // days to pay a loan back
  houseUpkeep: 4,        // per rented-out house per day
  houseRepair: 600,
  managerShare: .45,     // a part-time manager costs this share of a full wage when no resident works there
  offerCooldown: 3,      // days before the same owner will hear another offer
  perFamily: 3,          // each tenant family adds this many shoppers to the town
};
const FAMILIES = ['the Alvarez family', 'the Nakamuras', 'the Okafors', 'the Lindqvists', 'the Brennans', 'the Patels', 'the Moreaus', 'the Kowalskis', 'the Haddads', 'the Whitfields', 'the Castellanos', 'the O’Neills'];
const HOUSE_NAMES = ['Orchard Cottage', 'Willow View', 'Maple House', 'Sunny Gables', 'Brookside House', 'Lantern House', 'Honeysuckle Cottage', 'Fox Hollow'];
export const TYCOON_GOALS = [
  { key: 'first-plot', label: 'Buy your first property' },
  { key: 'first-build', label: 'Finish your first building' },
  { key: 'first-tenant', label: 'Welcome your first tenants' },
  { key: 'first-business', label: 'Open a business of your own' },
  { key: 'worth-20k', label: 'Reach a net worth of $20,000' },
  { key: 'three-props', label: 'Own three properties' },
  { key: 'income-150', label: 'Earn $150 in a single day' },
  { key: 'worth-40k', label: 'Reach a net worth of $40,000' },
  { key: 'tycoon', label: 'Own every property that can be built on' },
];
const blankDay = () => ({ rent: 0, lease: 0, profits: 0, sales: 0, costs: 0 });

export function ensureTycoon(st) {
  st.player ||= { active: false, name: 'You', since: null, homes: {}, offers: {}, goals: [], hist: [], today: blankDay(), yesterday: null, stats: { rent: 0, lease: 0, profits: 0, sales: 0, built: 0 }, seq: 0 };
  if (!('player' in st.accounts)) st.accounts.player = 0;
  return st;
}

export const TycoonMixin = {
  /* ---------- who you are ---------- */
  playerName() { return this.s.player?.name || 'You'; },
  playerStart(name) {
    const s = this.s, P = s.player;
    if (P.active) return { ok: false, message: 'You already live in Willowbrook.' };
    P.active = true; P.since = this.day; P.name = cleanName(name);
    this.transfer('outside', 'player', TYCOON.startCash, 'savings');
    this.record('tycoon.arrived', { text: `${P.name === 'You' ? 'You' : P.name} arrived in Willowbrook with ${fmt(TYCOON.startCash)} to invest.`, imp: 3, source: 'player' });
    return { ok: true, message: `Welcome to Willowbrook! You have ${fmt(TYCOON.startCash)} to invest.` };
  },

  /* ---------- what you own ---------- */
  playerPlots() { return Object.values(this.s.plots).filter(p => p.owner === 'player'); },
  playerBusinesses() { return Object.values(this.s.businesses).filter(b => b.owner === 'player' && this.isOperating(b)); },
  playerDebt() { return this.debtOf('player') + this.playerBusinesses().reduce((a, b) => a + this.debtOf(b.id), 0); },
  playerWorth() {
    const plots = this.playerPlots().reduce((a, p) => a + this.valueOf(p), 0);
    const biz = this.playerBusinesses().reduce((a, b) => a + this.cash(b.id), 0);
    const building = this.playerPlots().reduce((a, p) => { const pr = p.project && this.s.projects[p.project]; return a + (pr && pr.type !== 'demolition' ? pr.spent * .9 : 0); }, 0); // work in progress
    return Math.round(this.cash('player') + plots + biz + building - this.playerDebt());
  },
  playerCredit() { return Math.max(0, Math.round(TYCOON.credit + this.playerPlots().reduce((a, p) => a + this.valueOf(p), 0) * .4 - this.debtOf('player'))); },
  // plots with a building site on the map that a newcomer could ever own
  buildablePlots() { return Object.values(this.s.plots).filter(p => !p.zoning.includes('park') && !p.zoning.includes('civic') && p.zoning.includes('commercial')); },
  isHomeOf(plot) { return Object.values(this.s.people).find(q => q.home === plot.id) || null; },
  townsfolk() { const P = this.s.player; if (!P?.active) return TOWNSFOLK; return TOWNSFOLK + Object.values(P.homes).filter(h => h.tenant).length * TYCOON.perFamily; },
  standing(plot) { const b = plot.building && this.s.buildings[plot.building]; return b && b.status === 'standing' ? b : null; },
  isHouse(plot) { const b = this.standing(plot); return !!(b && b.kind === 'house' && !b.land); },
  fairRent(plot) {
    const b = this.standing(plot), s = this.s; if (!b) return 0;
    return Math.round((46 + 26 * b.condition) * (.8 + s.town.reputation * .3 + (s.town.approval - 50) / 250));
  },
  // a quick forecast for a business you might open here (after paying a part-time manager)
  playerForecast(cat, plotId) { const c = CATEGORIES[cat]; return Math.round(this.expectedProfit(cat, plotId) - c.wage * TYCOON.managerShare); },
  houseName() { const used = new Set(Object.values(this.s.buildings).filter(b => b.status !== 'demolished').map(b => b.name)); return HOUSE_NAMES.find(n => !used.has(n)) || 'New house ' + (++this.s.player.seq); },
  earn(kind, amount) { const P = this.s.player; if (P?.active && amount > 0) { P.today[kind] = r2((P.today[kind] || 0) + amount); if (kind in P.stats) P.stats[kind] = r2(P.stats[kind] + amount); } },

  // Raise money for a purchase: your cash first, then a bank loan up to your credit limit.
  fund(amount, why) {
    const need = Math.max(0, amount - this.cash('player'));
    if (need <= 0) return { ok: true, loan: 0 };
    if (need > this.playerCredit()) return { ok: false, message: `You need ${fmt(need)} more, and the bank will only lend you ${fmt(this.playerCredit())}.` };
    this.lend('bank', 'player', Math.ceil(need), why, TYCOON.loanRate, TYCOON.loanTerm);
    return { ok: true, loan: Math.ceil(need) };
  },

  /* ---------- actions ---------- */
  tycoon(action, a = {}) {
    const s = this.s, P = s.player;
    if (s.town.mode !== 'tycoon') return { ok: false, message: 'Switch to Tycoon mode first.' };
    if (!P.active) return { ok: false, message: 'Move to Willowbrook first.' };
    const plot = a.plot && s.plots[a.plot], mine = plot && plot.owner === 'player';
    const res = this.tycoonAction(action, a, plot, mine);
    if (res.ok) { this.record('tycoon.' + action, { plot: plot?.id || null, text: `Tycoon: ${res.message}`, imp: 1, source: 'player', quiet: true }); s.visualVer++; this.checkPlayerGoals(); }
    return res;
  },
  tycoonAction(action, a, plot, mine) {
    const s = this.s, P = s.player, day = this.day;
    const need = msg => ({ ok: false, message: msg });
    const biz = plot && plot.business && s.businesses[plot.business];
    switch (action) {
      case 'rename': P.name = cleanName(a.name); return { ok: true, message: `You’ll be known as ${P.name}.` };
      case 'buy': {
        if (!plot || !plot.forSale) return need('That property isn’t for sale.');
        if (mine) return need('You already own it.');
        const price = plot.forSale.price, f = this.fund(price, 'mortgage'); if (!f.ok) return f;
        if (!this.completeSale(plot, 'player', price)) return need('The sale fell through.');
        return { ok: true, message: `You bought ${plot.address} for ${fmt(price)}${f.loan ? ` (${fmt(f.loan)} mortgage)` : ''}.` };
      }
      case 'offer': {
        const amount = Math.round(Number(a.amount) || 0);
        if (!plot) return need('Pick a property.');
        if (mine) return need('You already own it.');
        if (plot.zoning.includes('park') || plot.zoning.includes('civic')) return need('Public land isn’t for sale.');
        if (plot.forSale) return need(`It’s already for sale at ${fmt(plot.forSale.price)} — just buy it.`);
        const home = this.isHomeOf(plot); if (home) return need(`${home.name} lives here and won’t sell their home.`);
        if (plot.project) return need('There’s construction under way. Try again when it’s finished.');
        if ((P.offers[plot.id] || 0) > day) return need(`${cap(this.nameOf(plot.owner))} is still thinking about your last offer. Try again in a day or two.`);
        if (amount < 500) return need('Offer at least $500.');
        P.offers[plot.id] = day + TYCOON.offerCooldown;
        const v = this.valueOf(plot), owner = plot.owner, person = s.people[owner];
        let mult = 1.1, why = '';
        if (owner === 'town') { mult = this.standing(plot)?.land ? 1.15 : 1.05; why = 'Town Hall'; }
        else if (s.investors[owner]) mult = 1.15;
        else if (biz && biz.owner === owner && this.isOperating(biz)) mult = { struggling: 1.0, 'in-debt': .95, growing: 1.7 }[biz.status] ?? 1.45;
        else if (plot.intent || plot.planNext) mult = 1.4; // they bought it with plans
        if (person) mult += (person.traits.frugality - .5) * .15 - (this.cash(owner) < 300 ? .1 : 0);
        const want = v * mult * (.97 + this.rng() * .06);
        if (amount < want) return need(`${cap(this.nameOf(owner))} turned down ${fmt(amount)}. ${why || 'They'} would want something closer to ${fmt(Math.ceil(want / 250) * 250)}.`);
        const f = this.fund(amount, 'mortgage'); if (!f.ok) return f;
        plot.forSale = { price: amount, since: day, seller: owner, reason: 'Accepted an offer' };
        if (!this.completeSale(plot, 'player', amount)) { plot.forSale = null; return need('The sale fell through.'); }
        if (owner === 'town' && this.standing(plot)?.land) s.town.approval = clamp(s.town.approval - 2, 15, 95);
        return { ok: true, message: `${cap(this.nameOf(owner))} accepted! ${plot.address} is yours for ${fmt(amount)}${f.loan ? ` (${fmt(f.loan)} mortgage)` : ''}.` };
      }
      case 'build-house': case 'build-business': {
        if (!mine) return need('You can only build on land you own.');
        if (plot.project) return need('There’s already a project on this plot.');
        if (biz && this.isOperating(biz)) return need(`Close ${biz.name} first.`);
        if (P.homes[plot.id]?.tenant) return need('Your tenants live here.');
        const b = this.standing(plot), hasBuilding = b && !b.land;
        let type, target, budget;
        if (action === 'build-house') {
          if (!plot.zoning.includes('residential')) return need('This plot is zoned for shops only — houses aren’t allowed.');
          if (b && b.kind === 'house' && !b.land) return need('There’s already a house here.');
          type = hasBuilding ? 'renovation' : 'construction'; target = { kind: 'house', name: this.houseName() };
          budget = hasBuilding ? 2600 : HOUSE.buildCost;
        } else {
          const C = CATEGORIES[a.category]; if (!C) return need('Pick a kind of business.');
          type = hasBuilding ? 'renovation' : 'construction'; target = { kind: C.building, category: a.category };
          budget = hasBuilding ? C.renoCost : C.buildCost;
        }
        const first = Math.round(budget * .04); if (this.cash('player') + this.playerCredit() < first) return need('You can’t afford to start this project.');
        const pr = this.startProject(plot, type, target, { budget, source: 'player' }); if (!pr) return need('That project can’t start right now.');
        return { ok: true, message: `${type === 'renovation' ? 'Renovation' : 'Construction'} of ${pr.target.name} has begun (budget ${fmt(budget)}, paid as each stage starts). Town Hall will vote on the permit.` };
      }
      case 'demolish': {
        if (!mine) return need('You can only knock down your own buildings.');
        const b = this.standing(plot); if (!b || b.land || plot.project) return need('There’s nothing to demolish here right now.');
        if (biz && this.isOperating(biz)) this.closeBusiness(biz, 'its owner is redeveloping the property');
        this.tenantsLeave(plot, 'the house is being demolished');
        const pr = this.startProject(plot, 'demolition', { name: b.name }, { source: 'player' });
        return pr ? { ok: true, message: `Demolition of ${b.name} has started.` } : need('Demolition can’t start right now.');
      }
      case 'close': {
        if (!biz || biz.owner !== 'player' || !this.isOperating(biz)) return need('You don’t run a business here.');
        this.closeBusiness(biz, 'its owner decided to close it');
        return { ok: true, message: `${biz.name} is closed. Its remaining cash came back to you.` };
      }
      case 'sell': {
        if (!mine) return need('You don’t own it.');
        if (plot.forSale) return need('It’s already on the market.');
        const price = Math.round((Number(a.price) || this.valueOf(plot) * 1.05) / 50) * 50;
        if (price < 500) return need('Ask for at least $500.');
        this.listForSale(plot, 'Listed by its owner'); plot.forSale.price = price;
        return { ok: true, message: `${plot.address} is on the market for ${fmt(price)}.` };
      }
      case 'unlist': {
        if (!mine || !plot.forSale) return need('It isn’t on the market.');
        plot.forSale = null; return { ok: true, message: `${plot.address} is off the market.` };
      }
      case 'set-rent': {
        const h = mine && P.homes[plot.id]; if (!h) return need('That isn’t one of your rental houses.');
        h.rent = clamp(Math.round(Number(a.rent) || h.rent), 10, 250);
        return { ok: true, message: `Rent at ${this.plotName(plot.id)} is now ${fmt(h.rent)} a day (fair rent is about ${fmt(this.fairRent(plot))}).` };
      }
      case 'repair': {
        const b = mine && this.standing(plot); if (!b || b.land) return need('There’s nothing to repair here.');
        if (b.condition > .9) return need('It’s already in good shape.');
        const cost = biz ? Math.round(CATEGORIES[biz.category].renoCost * .5) : TYCOON.houseRepair, f = this.fund(cost, 'repair loan'); if (!f.ok) return f;
        this.transfer('player', 'outside', cost, 'repairs'); P.today.costs = r2(P.today.costs + cost);
        b.condition = .96; b.repaired = true; if (biz) biz.costMul = r2(Math.max(1, 1 + (1 - b.condition) * .35 - (biz.cutCosts || 0)));
        return { ok: true, message: `${b.name} is repaired (${fmt(cost)}).` };
      }
      case 'collect': {
        const b = biz && biz.owner === 'player' && this.isOperating(biz) ? biz : null; if (!b) return need('You don’t run a business here.');
        const keep = CATEGORIES[b.category].fixed * 8, amt = Math.floor(this.cash(b.id) - keep);
        if (amt < 20) return need(`${b.name} needs its cash to keep running (it keeps ${fmt(keep)} in reserve).`);
        this.transfer(b.id, 'player', amt, 'owner draw'); this.earn('profits', amt);
        return { ok: true, message: `You took ${fmt(amt)} from ${b.name}.` };
      }
      case 'set-price': {
        const b = biz && biz.owner === 'player' && this.isOperating(biz) ? biz : null; if (!b) return need('You don’t run a business here.');
        b.priceMul = clamp(r2(Number(a.mult) || 1), .8, 1.25);
        return { ok: true, message: `${b.name}’s prices are now ${Math.round(b.priceMul * 100)}% of normal.` };
      }
      case 'borrow': {
        const amt = Math.round(Number(a.amount) || 0); if (amt < 100) return need('Pick an amount.');
        if (amt > this.playerCredit()) return need(`The bank will lend you up to ${fmt(this.playerCredit())}.`);
        this.lend('bank', 'player', amt, 'bank loan', TYCOON.loanRate, TYCOON.loanTerm);
        return { ok: true, message: `The bank lent you ${fmt(amt)} (about ${fmt(amt / TYCOON.loanTerm + amt * TYCOON.loanRate)} a day to repay).` };
      }
      case 'repay': {
        let left = Math.min(Number(a.amount) || Infinity, this.cash('player')), paid = 0;
        for (const l of Object.values(s.loans).filter(l => l.borrower === 'player').sort((x, y) => y.rate - x.rate)) { const pay = r2(Math.min(l.balance, left)); if (pay <= 0) break; this.transfer('player', l.lender, pay, 'loan repayment'); l.balance = r2(l.balance - pay); left -= pay; paid += pay; if (l.balance <= .5) delete s.loans[l.id]; }
        return paid > 0 ? { ok: true, message: `You paid back ${fmt(paid)}. ${this.debtOf('player') > 0 ? `${fmt(this.debtOf('player'))} still owed.` : 'You’re debt-free!'}` } : need(this.debtOf('player') > 0 ? 'You don’t have any cash to pay with.' : 'You don’t owe anything.');
      }
    }
    return need('That isn’t possible here.');
  },

  tenantsLeave(plot, why) {
    const h = this.s.player.homes[plot.id]; if (!h?.tenant) return;
    this.record('tycoon.moveout', { plot: plot.id, text: `${cap(h.tenant.name)} moved out of ${this.plotName(plot.id)} (${why}).`, imp: 2, source: 'player', property: true });
    h.tenant = null;
  },

  /* ---------- every day ---------- */
  playerDaily(day) {
    const s = this.s, P = s.player; if (!P?.active) return;
    const mine = this.playerPlots();
    for (const pl of mine) { const tax = this.transfer('player', 'treasury', Math.min(this.valueOf(pl) * TOWN.propertyTaxRate, Math.max(0, this.cash('player'))), 'property tax'); P.today.costs = r2(P.today.costs + tax); }
    for (const id of Object.keys(P.homes)) if (s.plots[id].owner !== 'player' || !this.isHouse(s.plots[id])) delete P.homes[id];
    for (const pl of mine) {
      if (!this.isHouse(pl) || pl.project) continue;
      const b = this.standing(pl), fair = this.fairRent(pl);
      const h = P.homes[pl.id] ||= { rent: fair, tenant: null, since: day };
      b.condition = clamp(b.condition - .0015, .05, 1);
      const upkeep = this.transfer('player', 'outside', Math.min(TYCOON.houseUpkeep, Math.max(0, this.cash('player'))), 'house upkeep'); P.today.costs = r2(P.today.costs + upkeep);
      if (!h.tenant) {
        const chance = clamp(.4 * Math.pow(fair / Math.max(1, h.rent), 3) * (s.town.approval / 62), .02, .9);
        if (this.rng() < chance) {
          h.tenant = { name: FAMILIES[P.seq++ % FAMILIES.length], since: day };
          this.record('tycoon.tenant', { plot: pl.id, text: `${cap(h.tenant.name)} moved into ${b.name} on ${pl.address}, renting it for ${fmt(h.rent)} a day.`, imp: 3, source: 'player', property: true });
          s.town.approval = clamp(s.town.approval + .5, 15, 95);
        }
      } else {
        const rent = this.transfer('outside', 'player', h.rent, 'rent'); this.earn('rent', rent);
        const leave = .004 + Math.max(0, h.rent / Math.max(1, fair) - 1.15) * .25 + (b.condition < .45 ? .04 : 0);
        if (this.rng() < leave) this.tenantsLeave(pl, h.rent > fair * 1.15 ? 'the rent was too high' : b.condition < .45 ? 'the house needs repairs' : 'they found somewhere else');
      }
    }
    const t = P.today, income = r2(t.rent + t.lease + t.profits); // sales are one-offs, not income
    P.yesterday = { ...t, income, day };
    P.hist.push({ day, cash: Math.round(this.cash('player')), worth: this.playerWorth(), income: Math.round(income) }); if (P.hist.length > 120) P.hist.shift();
    P.bestDay = Math.max(P.bestDay || 0, income);
    P.today = blankDay();
    this.checkPlayerGoals();
  },
  checkPlayerGoals() {
    const s = this.s, P = s.player; if (!P?.active) return;
    const done = new Set(P.goals.map(g => g.key)), mine = this.playerPlots(), worth = this.playerWorth();
    const test = {
      'first-plot': () => mine.length >= 1,
      'first-build': () => P.stats.built >= 1,
      'first-tenant': () => Object.values(P.homes).some(h => h.tenant),
      'first-business': () => this.playerBusinesses().length >= 1,
      'worth-20k': () => worth >= 20000,
      'three-props': () => mine.length >= 3,
      'income-150': () => (P.bestDay || 0) >= 150,
      'worth-40k': () => worth >= 40000,
      'tycoon': () => this.buildablePlots().every(p => p.owner === 'player'),
    };
    for (const g of TYCOON_GOALS) if (!done.has(g.key) && test[g.key]()) {
      P.goals.push({ key: g.key, day: this.day });
      this.record('tycoon.goal', { text: `Goal reached: ${g.label}.`, imp: g.key === 'tycoon' || g.key === 'worth-40k' ? 4 : 2, source: 'player', quiet: g.key !== 'tycoon' });
    }
  },

  /* ---------- a view for the UI ---------- */
  playerSummary() {
    const s = this.s, P = s.player;
    const props = this.playerPlots().map(pl => {
      const b = this.standing(pl), biz = pl.business && s.businesses[pl.business], pr = pl.project && s.projects[pl.project], h = P.homes[pl.id];
      return { id: pl.id, name: this.plotName(pl.id), address: pl.address, value: Math.round(this.valueOf(pl)), paid: Math.round(pl.purchasePrice), forSale: pl.forSale?.price || null,
        kind: pr ? pr.type : biz && this.isOperating(biz) ? 'business' : this.isHouse(pl) ? 'house' : b && !b.land ? 'building' : 'land',
        house: h && b ? { rent: h.rent, fair: this.fairRent(pl), tenant: h.tenant?.name || null, condition: Math.round(b.condition * 100) } : null,
        business: biz && this.isOperating(biz) ? { id: biz.id, name: biz.name, mine: biz.owner === 'player', status: biz.status, profit7: Math.round(biz.hist.slice(-7).reduce((a, d) => a + d.profit, 0)), cash: Math.round(this.cash(biz.id)) } : null,
        project: pr ? { title: pr.title, status: pr.status, blocker: pr.blocker } : null,
        residential: pl.zoning.includes('residential') };
    });
    return { active: P.active, name: P.name, since: P.since, cash: Math.round(this.cash('player')), worth: this.playerWorth(), debt: Math.round(this.playerDebt()), credit: this.playerCredit(),
      yesterday: P.yesterday, stats: { ...P.stats }, hist: P.hist.slice(-30), props, tenants: Object.values(P.homes).filter(h => h.tenant).length,
      goals: TYCOON_GOALS.map(g => ({ ...g, done: P.goals.find(x => x.key === g.key)?.day ?? null })),
      market: Object.values(s.plots).filter(p => p.forSale && p.owner !== 'player').map(p => ({ id: p.id, name: this.plotName(p.id), address: p.address, price: p.forSale.price, value: Math.round(this.valueOf(p)), seller: this.nameOf(p.owner), residential: p.zoning.includes('residential') })),
      offerable: this.buildablePlots().filter(p => p.owner !== 'player' && !p.forSale && !this.isHomeOf(p)).map(p => ({ id: p.id, name: this.plotName(p.id), owner: this.nameOf(p.owner), value: Math.round(this.valueOf(p)) })) };
  },
};

function cleanName(n) { const t = String(n ?? '').replace(/[^\p{L}\p{N} .'’-]/gu, '').trim().slice(0, 24); return t || 'You'; }
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
