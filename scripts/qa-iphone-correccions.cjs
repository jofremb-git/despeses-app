// QA de les correccions (des. 2026): Inici omple la pantalla, selector de mes amb imports, icones de bancs,
// Ajustos simètric i taula de l'any amb la fila dels mesos fixa. Audita també l'alineació d'icones a totes les pantalles.
// Ús: npm run dev amb dades de scripts/demo-seed.mjs; node scripts/qa-iphone-correccions.cjs (DARK=1, H=874…). Captures a /tmp/qa/.
const { chromium, devices } = require('playwright');
const B = process.env.BASE || 'http://127.0.0.1:8787';
(async () => {
  const browser = await chromium.launch();
  const dark = process.env.DARK === '1', H = Number(process.env.H || 852), W = Number(process.env.W || 393);
  const P = `${dark ? 'd' : 'l'}${H}-`;
  const ctx = await browser.newContext({ locale: 'ca-ES', ...devices['iPhone 15 Pro'], viewport: { width: W, height: H }, colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  // Aquí no s'arriba a l'App Store: amb MOCKICON=1 es fa servir una icona de prova per veure la forma i la mida.
  if (process.env.MOCKICON === '1') {
    const png = require('fs').readFileSync(process.env.MOCKICON_PNG || '/tmp/qa/mockicon.png');
    await page.route('**/api/icona/*', (rt) => rt.fulfill({ status: 200, contentType: 'image/png', body: png }));
  }
  const errs = []; page.on('pageerror', e => errs.push(String(e))); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: Number(process.env.TOP || 59), bottom: 34, left: 0, right: 0 } });
  const shot = (n) => page.screenshot({ path: `/tmp/qa/${P}${n}.png` });
  // Icones dins de files: el centre vertical de la icona ha de coincidir amb el de la fila (±1 px).
  const audit = (where) => page.evaluate((where) => {
    const out = [];
    const rows = document.querySelectorAll('.ajrow, .ajacc-main, .ajacc, .pick, .afacc button, .afcards > button, .txmain, li, .agroup-h, .ajgrp-h, .ajcat-h, tr');
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (!r.height || r.bottom < 0 || r.top > innerHeight) continue;
      for (const ic of row.querySelectorAll(':scope > .ajtile, :scope > .bankicon, :scope > .gicon, :scope > span > .gicon, :scope > .ajacc-main > .bankicon')) {
        const b = ic.getBoundingClientRect();
        if (!b.height) continue;
        const own = ic.parentElement === row ? r : ic.parentElement.getBoundingClientRect();
        const d = (b.top + b.height / 2) - (own.top + own.height / 2);
        if (Math.abs(d) > 1.2) out.push(`${where}: ${row.className || row.tagName} «${row.innerText.split('\n')[0].slice(0, 30)}» icona desplaçada ${d.toFixed(1)} px`);
      }
    }
    return out;
  }, where);
  const r = { audit: [] };
  await page.goto(B + '/'); await page.waitForTimeout(1500); await shot('01-inici');
  r.inici = await page.evaluate(() => {
    const card = document.querySelector('.chartcard').getBoundingClientRect();
    const pil = document.querySelector('.pillars3').getBoundingClientRect();
    const bar = document.querySelector('.tabbar').getBoundingClientRect();
    return { buitSotaXifres: Math.round(card.bottom - pil.bottom), espaiFinsBarra: Math.round(bar.top - card.bottom), pct: [...document.querySelectorAll('.pillars3 b')].map(b => b.innerText) };
  });
  await page.locator('.hmonth .mcap > button').click(); await page.waitForTimeout(400); await shot('02-mesos');
  r.mesos = await page.locator('.mcap-pop button').evaluateAll(bs => bs.map(b => b.innerText.replace(/\n/g, ' ')));
  await page.locator('.mcap-shield').click(); await page.waitForTimeout(300);
  await page.goto(B + '/ajustos'); await page.waitForTimeout(1200); await shot('03-ajustos');
  r.audit.push(...await audit('ajustos'));
  await page.goto(B + '/ajustos/bancs'); await page.waitForTimeout(1500); await shot('04-bancs');
  r.audit.push(...await audit('bancs'));
  r.icones = await page.locator('.bankicon').evaluateAll(xs => xs.map(x => x.className + (x.querySelector('img') ? ' img:' + x.querySelector('img').getAttribute('src') : ' «' + x.innerText + '»')));
  await page.goto(B + '/ajustos/categories'); await page.waitForTimeout(1200); await shot('05-categories');
  r.audit.push(...await audit('categories'));
  for (const s of ['noms', 'persones', 'regles', 'registre', 'dispositius']) { await page.goto(B + '/ajustos/' + s); await page.waitForTimeout(900); r.audit.push(...await audit(s)); await shot('06-' + s); }
  await page.goto(B + '/revisar'); await page.waitForTimeout(1200); await shot('07-revisar'); r.audit.push(...await audit('revisar'));
  await page.goto(B + '/deutes'); await page.waitForTimeout(1200); await shot('08-deutes'); r.audit.push(...await audit('deutes'));
  await page.evaluate(() => localStorage.setItem('analitzar_vista', '"mes"'));
  await page.goto(B + '/analitzar'); await page.waitForTimeout(1200); await shot('09-analitzar'); r.audit.push(...await audit('analitzar'));
  await page.evaluate(() => localStorage.setItem('analitzar_vista', '"taula"'));
  await page.goto(B + '/analitzar'); await page.waitForTimeout(1500); await shot('10-taula');
  r.audit.push(...await audit('taula'));
  const t = page.locator('.ytable');
  r.taulaMesos = await t.locator('thead th').evaluateAll(xs => xs.map(x => x.innerText));
  await t.evaluate(e => { e.scrollTop = 400; e.scrollLeft = 200; }); await page.waitForTimeout(300); await shot('11-taula-avall');
  r.capcaleraVisible = await page.evaluate(() => {
    const t = document.querySelector('.ytable'), th = t.querySelector('thead th:nth-child(3)');
    return Math.round(th.getBoundingClientRect().top - t.getBoundingClientRect().top);
  });
  r.taulaScroll = await t.evaluate(e => ({ top: e.scrollTop, h: e.clientHeight, sh: e.scrollHeight }));
  r.errs = errs.filter(e => !/ERR_TUNNEL|icona/.test(e));
  console.log(JSON.stringify(r, null, 1));
  await browser.close();
})();
