// QA d'Inici (ritme amb 3 línies, arrossegar) i del full del + (des. 2026), en un iPhone emulat amb tocs reals (CDP).
// Ús: npm run dev amb dades de scripts/demo-seed.mjs; després node scripts/qa-iphone-inici-afegir.cjs (DARK=1 per al fosc). Captures a /tmp/qa/.
const { chromium, devices } = require('playwright');
const B = process.env.BASE || 'http://127.0.0.1:8787';
(async () => {
  const browser = await chromium.launch();
  const dark = process.env.DARK === '1', P = dark ? 'd-' : 'l-';
  const ctx = await browser.newContext({ locale: 'ca-ES', ...devices['iPhone 15 Pro'], viewport: { width: 393, height: 852 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e))); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await page.waitForTimeout(40); await touch('touchEnd'); await page.waitForTimeout(350); };
  const tapEl = async (loc) => { const b = await loc.boundingBox(); await tap(b.x + b.width / 2, b.y + b.height / 2); };
  const shot = (n) => page.screenshot({ path: `/tmp/qa/${P}${n}.png` });
  const r = {};
  await page.goto(B + '/'); await page.waitForTimeout(1500); await shot('01-inici');
  r.oldToggle = await page.locator('.seg2').count();
  r.title = await page.locator('.pacehead2').innerText();
  // arrossegar pel ritme
  const w = await page.locator('.pacecard .pacewrap').boundingBox();
  await touch('touchStart', w.x + w.width * 0.35, w.y + w.height / 2);
  for (let i = 0; i <= 6; i++) { await touch('touchMove', w.x + w.width * (0.35 - i * 0.03), w.y + w.height / 2 + i); await page.waitForTimeout(16); }
  r.scrubTitle = await page.locator('.pacehead2').innerText();
  r.pathDuringScrub = await page.evaluate(() => location.pathname);
  await shot('02-arrossegant');
  await touch('touchEnd'); await page.waitForTimeout(300);
  r.afterScrub = await page.locator('.pacehead2').innerText();
  r.pathAfterScrub = await page.evaluate(() => location.pathname);
  // full del +
  await tapEl(page.locator('.tabadd')); await page.waitForTimeout(500); await shot('03-full');
  for (const k of ['1', '2', ',', '4', '0']) await tapEl(page.locator('.afkeys button', { hasText: k }).first());
  r.amount = await page.locator('.afamount').innerText();
  await tapEl(page.locator('.afkeys button[aria-label=Esborrar]'));
  r.amountAfterDel = await page.locator('.afamount').innerText();
  await tapEl(page.locator('.afkeys button', { hasText: '0' }).first());
  await tapEl(page.locator('.aftypes button', { hasText: 'Ingrés' })); await shot('04-ingres');
  r.amountColorIngres = await page.locator('.afamount').evaluate(e => getComputedStyle(e).color);
  await tapEl(page.locator('.aftypes button', { hasText: 'Deute' })); await shot('05-deute');
  await tapEl(page.locator('.aftypes button', { hasText: 'Despesa' }));
  // categoria
  await tapEl(page.locator('.afcards > button').nth(0)); await page.waitForTimeout(450); await shot('06-categoria');
  r.sheets = await page.locator('.sheet').count();
  await tapEl(page.locator('.sheet').last().locator('.pick', { hasText: 'Àpats fora' }).first()); await page.waitForTimeout(500);
  r.catCard = await page.locator('.afcards > button').nth(0).innerText();
  r.sheetsAfterPick = await page.locator('.sheet').count();
  // compte
  await tapEl(page.locator('.afcards > button').nth(1)); await page.waitForTimeout(450); await shot('07-compte');
  await tapEl(page.locator('.afacc button').nth(1)); await page.waitForTimeout(500);
  r.accCard = await page.locator('.afcards > button').nth(1).innerText();
  // data
  await tapEl(page.locator('.afcards > button').nth(2)); await page.waitForTimeout(450);
  await tapEl(page.locator('.afnav[aria-label="Mes següent"]')); await page.waitForTimeout(200); await shot('08-data');
  await tapEl(page.locator('.afdays button', { hasText: /^5$/ })); await page.waitForTimeout(500);
  r.dateCard = await page.locator('.afcards > button').nth(2).innerText();
  await shot('09-ple');
  // afegir
  await tapEl(page.locator('.afadd')); await page.waitForTimeout(900);
  r.sheetsAfterAdd = await page.locator('.sheet').count();
  r.toast = await page.locator('.toast').allInnerTexts();
  // tancar lliscant
  await tapEl(page.locator('.tabadd')); await page.waitForTimeout(500);
  const h = await page.locator('.sheet header').boundingBox();
  await touch('touchStart', 196, h.y + 10);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', 196, h.y + 10 + i * 40); await page.waitForTimeout(16); }
  await touch('touchEnd'); await page.waitForTimeout(600);
  r.closedBySwipe = (await page.locator('.sheet').count()) === 0;
  r.bodyPos = await page.evaluate(() => document.body.style.position);
  await shot('10-tancat');
  r.errs = errs;
  console.log(JSON.stringify(r, null, 1));
  await browser.close();
})();
