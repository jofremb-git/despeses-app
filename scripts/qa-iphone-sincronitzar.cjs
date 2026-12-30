// QA del botó de sincronitzar d'Inici (des. 2026): mida, alineació i separació amb la roda, gir mentre
// sincronitza, avís en acabar i que Ajustos també el vegi en curs. L'API del banc es simula.
// Ús: npm run dev amb dades de scripts/demo-seed.mjs; node scripts/qa-iphone-sincronitzar.cjs (DARK=1, W=440 H=956). Captures a /tmp/qa/.
const { chromium, devices } = require('playwright');
const B = process.env.BASE || 'http://127.0.0.1:8787';
(async () => {
  const browser = await chromium.launch();
  const dark = process.env.DARK === '1', H = Number(process.env.H || 852), W = Number(process.env.W || 393);
  const P = `sync-${dark ? 'd' : 'l'}${W}-`;
  const ctx = await browser.newContext({ locale: 'ca-ES', ...devices['iPhone 15 Pro'], viewport: { width: W, height: H }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
  let calls = 0;
  await page.route('**/api/banc/sincronitzar', async (rt) => { calls++; await new Promise(r => setTimeout(r, 2500)); rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ account: 'BBVA', nous: 3, status: 'ok' }, { account: 'Sabadell', nous: 0, status: 'ok' }]) }); });
  const shot = (n) => page.screenshot({ path: `/tmp/qa/${P}${n}.png` });
  await page.goto(B + '/'); await page.waitForTimeout(1500); await shot('01-inici');
  const geo = await page.evaluate(() => {
    const q = (s) => document.querySelector(s).getBoundingClientRect();
    const s = q('.hsync'), g = q('a.gear'), m = q('.hmonth .mcap > button');
    return { sync: [s.x, s.y, s.width, s.height], gear: [g.x, g.y, g.width, g.height], gap: g.x - s.right, dretaRoda: innerWidth - g.right, centreY: [s.y + s.height / 2, g.y + g.height / 2, m.y + m.height / 2], mesFins: m.right, bg: [getComputedStyle(document.querySelector('.hsync')).backdropFilter, getComputedStyle(document.querySelector('a.gear')).backdropFilter] };
  });
  await page.locator('.hsync').click(); await page.waitForTimeout(400); await shot('02-girant');
  const spinning = await page.evaluate(() => getComputedStyle(document.querySelector('.hsync svg')).animationName);
  await page.locator('.hsync').click({ force: true }); // un segon toc no ha de fer res
  await page.waitForTimeout(3000); await shot('03-fet');
  const toast = await page.locator('.toast').allInnerTexts();
  // Ajustos veu la sincronització començada des d'Inici
  await page.locator('.hsync').click(); await page.waitForTimeout(300);
  await page.locator('a.gear').click(); await page.waitForTimeout(700); await shot('04-ajustos-en-curs');
  const ajBtn = await page.locator('.ajsync').innerText();
  await page.waitForTimeout(3000);
  console.log(JSON.stringify({ geo, spinning, calls, toast, ajBtn, errs }, null, 1));
  await browser.close();
})();
