// Run after npm run build:offline. Exercises the actual file a player opens.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.TLW_BROWSER,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: {width:1100, height:800}, offline:true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(new URL('../dist/Willowbrook.html', import.meta.url).href);
  await page.waitForFunction(() => window.__tlw);
  await page.click('#btnNew');
  await page.click('#pause');
  await page.click('#liveBtn');
  const tap = name => page.locator('#livePanel').getByRole('button', {name, exact:true}).click();
  // Make the initial friendship independent of the randomized town.
  await page.evaluate(() => {
    const s = __tlw.debug.society();
    for (const [a,b] of [['R1','R2'],['R2','R1']]) Object.assign(s.rel(a,b), {f:.5, af:.2});
  });
  for (const action of ['Flirt','Flirt','Date','Propose']) {
    await tap('Social');
    await tap('Emma');
    await tap(action);
    await page.evaluate(() => __tlw.debug.run(230));
  }
  assert.equal(await page.evaluate(() => __tlw.debug.society().s.life.profiles.R1.spouse), 'R2');
  await tap('Life');
  await tap('Family');
  page.once('dialog', d => d.accept('Indigo'));
  await tap('Adopt Teen');
  await tap('Save $50 for Indigo');
  page.once('dialog', d => d.accept('Peach'));
  await tap('Adopt Cat');
  await tap('Family time');
  await page.evaluate(() => { __tlw.debug.run(230); __tlw.debug.advanceDays(56); });
  await tap('Life');
  await tap('Family');
  await page.getByText('Move in Indigo', {exact:false}).click();
  await page.click('#save');
  await page.reload();
  await page.waitForFunction(() => window.__tlw);
  await page.click('#btnContinue');
  const result = await page.evaluate(() => {
    const s = __tlw.debug.society();
    return [s.s.life.actor, s.person('R9').parents, s.cash('family:Indigo'), s.checkInvariants()];
  });
  assert.deepEqual(result, ['R9',['R1','R2'],0,[]]);
  assert.deepEqual(errors, []);
  console.log('Offline family, inheritance, aging and save restoration passed.');
} finally {
  await browser.close();
}
