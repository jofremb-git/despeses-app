// QA dels reemborsaments (des. 2026) en un iPhone emulat amb tocs reals (CDP): Revisar (proposta automàtica,
// triar a mà de quina despesa o només la categoria i el mes), la fitxa de la despesa i el full del +.
// Ús: npm run dev amb dades de scripts/demo-seed.mjs i, a més, dos Bizums rebuts (un de l'import exacte de Zara):
//   npx wrangler d1 execute DB --local --command "INSERT INTO transactions (id,account_id,ext_id,date,amount,merchant,merchant_key,description,status,reviewed,confidence) VALUES (201,10,'demo-r1','2026-12-28',8800,'Bizum: Nora Exemple','bizum nora exemple','Bizum de NORA EXEMPLE','BOOK',0,0),(202,10,'demo-r2','2026-12-28',3000,'Bizum: Bruna Exemple','bizum bruna exemple','Bizum de BRUNA EXEMPLE','BOOK',0,0); INSERT INTO allocations (tx_id,type,category_id,amount,month) VALUES (201,'ingres',NULL,8800,'2026-12'),(202,'ingres',NULL,3000,'2026-12');"
//   curl -s -X POST http://127.0.0.1:8787/api/reprocessar
// Després node scripts/qa-iphone-reemborsaments.cjs (DARK=1 per al fosc, W=375 per a l'amplada). Captures a /tmp/qa/.
// Només es pot passar un cop (confirma els Bizums): per repetir-lo, torna a començar la base local.
const { chromium, devices } = require('playwright');
const B = process.env.BASE || 'http://127.0.0.1:8787';
(async () => {
  const browser = await chromium.launch();
  const dark = process.env.DARK === '1', W = Number(process.env.W || 430), P = `${dark ? 'd' : 'l'}${W}-`;
  const ctx = await browser.newContext({ locale: 'ca-ES', ...devices['iPhone 15 Pro'], viewport: { width: W, height: W > 400 ? 932 : 812 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e))); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await page.waitForTimeout(40); await touch('touchEnd'); await page.waitForTimeout(350); };
  const tapEl = async (loc) => { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); await tap(b.x + b.width / 2, b.y + b.height / 2); };
  const shot = (n) => page.screenshot({ path: `/tmp/qa/${P}${n}.png` });
  const api = (p) => page.evaluate((p) => fetch('/api' + p).then(r => r.json()), p);
  const r = {};
  await page.goto(B + '/revisar'); await page.waitForTimeout(1500); await shot('01-revisar');
  const marta = page.locator('.rcard', { hasText: 'Nora Exemple' });
  const laura = page.locator('.rcard', { hasText: 'Bruna Exemple' });
  r.martaCard = (await marta.innerText()).replace(/\n+/g, ' | ');
  // Laura: Reemborsament → full
  await tapEl(laura.locator('.rseg button', { hasText: 'Reemborsament' }));
  r.lauraEmpty = await laura.locator('.rprop').innerText();
  await tapEl(laura.locator('.rprop')); await page.waitForTimeout(500); await shot('02-full');
  const sheet = page.locator('.sheet').last();
  r.rows = await sheet.locator('.rfrow').allInnerTexts();
  // cercar
  await tapEl(sheet.locator('.rfsearch')); await page.keyboard.type('glovo'); await page.waitForTimeout(700); await shot('03-cerca');
  r.search = await sheet.locator('.rfrow').allInnerTexts();
  await sheet.locator('.rfsearch').fill(''); await page.waitForTimeout(500);
  // només categoria + mes de novembre
  await tapEl(sheet.locator('.mpick-btn')); await page.waitForTimeout(250);
  await tapEl(sheet.locator('.mpick-grid button', { hasText: /^nov/i })); await page.waitForTimeout(250);
  await shot('04-mes');
  await tapEl(sheet.locator('.pick', { hasText: 'Regals' }).first()); await page.waitForTimeout(900);
  r.sheetsAfter = await page.locator('.sheet').count();
  const t202 = await api('/moviments/202');
  r.laura = t202.allocations.map(a => `${a.type} ${a.amount} cat${a.category_id} ${a.month} ref${a.ref_tx_id}`).join(', ') + ` rev${t202.reviewed}`;
  await shot('05-plegat');
  // Marta: confirmar lliscant cap a la dreta
  const b = await marta.boundingBox();
  await touch('touchStart', b.x + 40, b.y + b.height / 2);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', b.x + 40 + i * 25, b.y + b.height / 2); await page.waitForTimeout(16); }
  await touch('touchEnd'); await page.waitForTimeout(900);
  const t201 = await api('/moviments/201');
  r.marta = t201.allocations.map(a => `${a.type} ${a.amount} cat${a.category_id} ${a.month} ref${a.ref_tx_id}`).join(', ') + ` rev${t201.reviewed}`;
  // la despesa original (Zara) diu quant te n'han tornat
  const zara = await api('/moviments/114');
  r.zaraRetornat = zara.retornat;
  const res = await api('/resum?mes=2026-12');
  r.roba = (res.byCategory.find(c => c.category_id === 11) || {}).amount ?? 0;
  r.despesa = res.totals.despesa;
  await page.goto(B + '/analitzar'); await page.waitForTimeout(1200);
  await tapEl(page.locator('.seg button, button', { hasText: 'Moviments' }).first()); await page.waitForTimeout(800);
  const zr = page.locator('li.tx', { hasText: 'Zara' }).first();
  r.zaraRow = (await zr.innerText()).replace(/\n+/g, ' | ');
  await zr.scrollIntoViewIfNeeded(); await shot('06-moviments');
  await tapEl(zr.locator('.txmain')); await page.waitForTimeout(600); await shot('07-fitxa-zara');
  r.fitxaZara = await page.locator('.sheet .txhead').innerText();
  await page.goto(B + '/analitzar'); await page.waitForTimeout(1000);
  await tapEl(page.locator('button', { hasText: 'Moviments' }).first()); await page.waitForTimeout(800);
  const mr = page.locator('li.tx', { hasText: 'Nora Exemple' }).first();
  r.martaRow = (await mr.innerText()).replace(/\n+/g, ' | ');
  await tapEl(mr.locator('.txmain')); await page.waitForTimeout(600); await shot('08-fitxa-marta');
  r.fitxaMartaOn = await page.locator('.sheet .seg button.on').first().innerText();
  r.fitxaMartaRef = await page.locator('.sheet .rfrow.on').allInnerTexts();
  // full del +: reemborsament en efectiu
  await page.goto(B + '/'); await page.waitForTimeout(1200);
  await tapEl(page.locator('.tabadd')); await page.waitForTimeout(600); await shot('09-mes');
  await tapEl(page.locator('.aftypes button', { hasText: 'Reemborsament' }));
  for (const k of ['6', '0']) await tapEl(page.locator('.afkeys button', { hasText: k }).first());
  await shot('10-mes-reemb');
  await tapEl(page.locator('.afcards > button').nth(0)); await page.waitForTimeout(600); await shot('11-mes-full');
  r.plusRows = await page.locator('.sheet').last().locator('.rfrow').allInnerTexts();
  await tapEl(page.locator('.sheet').last().locator('.rfrow', { hasText: 'regal rita' }).first()); await page.waitForTimeout(700);
  r.plusCard = (await page.locator('.afcards > button').nth(0).innerText()).replace(/\n+/g, ' | ');
  await shot('12-mes-ple');
  await tapEl(page.locator('.afadd')); await page.waitForTimeout(1000);
  const efectiu = await api('/moviments?compte=1&limit=1');
  r.plus = efectiu.map(t => `${t.merchant} ${t.amount} ` + t.allocations.map(a => `${a.type} cat${a.category_id} ${a.month} ref${a.ref_tx_id}`).join(','));
  r.errs = errs;
  console.log(JSON.stringify(r, null, 1));
  await browser.close();
})();
