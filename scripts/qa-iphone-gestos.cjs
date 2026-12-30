// QA dels gestos (Liquid Glass, des. 2026) en un iPhone emulat amb tocs reals (CDP). Ús: npm run dev amb dades de scripts/demo-seed.mjs; després node scripts/qa-iphone-gestos.cjs (DARK=1 per al mode fosc). Captures a /tmp/qa-gestos/.
const { chromium, devices } = require('playwright');
const B = process.env.BASE || 'http://127.0.0.1:8787'; require('fs').mkdirSync('/tmp/qa-gestos', { recursive: true });
(async () => {
  const browser = await chromium.launch();
  const dark = process.env.DARK === '1';
  const ctx = await browser.newContext({ locale: 'ca-ES', ...devices['iPhone 15 Pro'], viewport: { width: 393, height: 852 }, colorScheme: dark ? 'dark' : 'light' });
  await ctx.grantPermissions(['clipboard-read','clipboard-write'], { origin: B });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(String(e))); page.on('console', m => m.type()==='error' && errs.push(m.text()));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
  const W = 393;
  const swipe = async (x0, y0, x1, y1, steps = 12, ms = 16) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
    for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / steps, y: y0 + (y1 - y0) * i / steps }] }); await page.waitForTimeout(ms); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(550);
  };
  const tap = async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await page.waitForTimeout(40); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(450); };
  const path = () => page.evaluate(() => location.pathname);
  const r = {}; const shot = async (n) => page.screenshot({ path: `/tmp/qa-gestos/${dark?'d-':''}${n}.png` });
  await page.goto(B + '/'); await page.waitForTimeout(1500); await shot('01-inici');
  // 1 swipe left from middle of Inici -> Revisar
  await swipe(300, 400, 60, 410); r.swipeToRevisar = await path(); await shot('02-revisar');
  // 2 swipe on a card middle to right -> confirm (card flies)
  const nCards0 = await page.locator('.pane:nth-child(2) .rswipe').count();
  const card = await page.locator('.pane:nth-child(2) .rswipe').first().boundingBox();
  r.cardsBefore = nCards0; r.card = card && [card.x, card.y, card.width, card.height].map(Math.round);
  // mid-swipe screenshot
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: card.y + 30 }] });
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 120 + i * 20, y: card.y + 31 }] }); await page.waitForTimeout(16); }
  await shot('03-card-mid'); r.pathMidCard = await path();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(700);
  r.afterCardConfirm = await path(); r.sheetAfterRight = await page.locator('.sheet h2').allInnerTexts(); await shot('04-card-after');
  await page.goto(B + '/revisar'); await page.waitForTimeout(1200);
  r.doneRows = await page.locator('.pane:nth-child(2) .rdone, .pane:nth-child(2) [class*=done]').count();
  { const a = await page.locator('.pane:nth-child(2) .rswipe').nth(1).boundingBox();
    const t0 = await page.locator('.pane:nth-child(2) .rswipe').nth(1).innerText();
    await swipe(80, a.y + 30, 260, a.y + 32, 8);
    await page.waitForTimeout(400); await shot('04b-confirm');
    r.confirmNeg = { before: t0.split('\n')[0], after: (await page.locator('.pane:nth-child(2) .rcards > *').nth(1).innerText()).slice(0,80), sheet: await page.locator('.sheet').count() };
    const undo = page.locator('.pane:nth-child(2)').getByText('Desfer').first();
    r.undoVisible = await undo.count();
    if (r.undoVisible) { await undo.tap(); await page.waitForTimeout(800); r.afterUndo = (await page.locator('.pane:nth-child(2) .rcards > *').nth(1).innerText()).slice(0,40); }
  }
  // 3 swipe left on card middle -> Repartir sheet
  const c2 = await page.locator('.pane:nth-child(2) .rswipe').nth(1).boundingBox();
  await swipe(280, c2.y + 30, 100, c2.y + 32); r.leftCardSheet = await page.locator('.sheet').count(); r.pathAfterLeft = await path(); await shot('05-repartir');
  // close sheet by drag down on header
  if (r.leftCardSheet) { const h = await page.locator('.sheet header').boundingBox(); await swipe(W/2, h.y + 10, W/2, h.y + 400, 10); r.sheetClosed = (await page.locator('.sheet').count()) === 0; }
  // 4 edge swipe starting over card -> tab change (to Analitzar)
  const c3 = await page.locator('.pane:nth-child(2) .rswipe').first().boundingBox();
  await swipe(W - 10, c3.y + 30, W - 250, c3.y + 34); r.edgeOverCard = await path();
  // 5 swipe right edge back -> Revisar
  await swipe(10, 300, 260, 300); r.edgeBack = await path();
  await page.goto(B + '/revisar'); await page.waitForTimeout(1200);
  // 6 vertical scroll in Revisar not hijacked
  const st0 = await page.evaluate(() => document.querySelectorAll('.pane')[1].scrollTop);
  await swipe(200, 650, 215, 250, 10); 
  r.scroll = [st0, await page.evaluate(() => document.querySelectorAll('.pane')[1].scrollTop)]; r.pathAfterScroll = await path();
  // diagonal-ish: dx 40 dy 60 -> should be scroll, not tab
  await swipe(200, 500, 240, 440, 8); r.diagonal = await path();
  // 7 tap bar tab Deutes
  const bar = await page.locator('nav.tabbar').boundingBox();
  await tap(bar.x + bar.width * 7/8, bar.y + bar.height/2); r.tapDeutes = await path(); await shot('06-deutes');
  // 8 drag along bar to Inici
  await swipe(bar.x + bar.width * 7/8, bar.y + 30, bar.x + 20, bar.y + 30, 15, 20); r.barDrag = await path();
  // 9 Deutes row swipe left -> action
  await tap(bar.x + bar.width * 7/8, bar.y + bar.height/2);
  const row = await page.locator('.pane:nth-child(4) .dswipe').first().boundingBox();
  r.deutesRow = !!row;
  if (row) {
    await swipe(300, row.y + 25, 120, row.y + 27); await page.waitForTimeout(200); await shot('07-deute-row');
    r.toast = await page.locator('.toast').allTextContents(); r.pathAfterRow = await path();
    await page.waitForTimeout(600);
    await swipe(120, row.y + 25, 330, row.y + 27); r.rowRight = await path();
  }
  // 10 + button opens sheet
  await page.goto(B + '/'); await page.waitForTimeout(1200);
  await page.locator('.tabadd').tap(); await page.waitForTimeout(500); r.addSheet = await page.locator('.sheet').count(); await shot('08-add');
  r.hint = await page.evaluate(() => /Llisca|des de la vora/i.test(document.body.innerText));
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  if (await page.locator('.sheet').count()) { const h = await page.locator('.sheet header').boundingBox(); await swipe(W/2, h.y + 10, W/2, h.y + 400, 10); }
  r.addClosed = (await page.locator('.sheet').count()) === 0;
  // 11 month capsule
  await page.locator('.mcap').first().tap(); await page.waitForTimeout(400); await shot('09-month'); r.monthPop = await page.locator('.mcap-pop').count();
  const opts = page.locator('.mcap-pop [role=option]'); r.monthOpts = await opts.count();
  if (r.monthOpts > 1) { await opts.nth(1).tap(); await page.waitForTimeout(500); r.monthText = await page.locator('.mcap').first().innerText(); }
  // 12 gear -> Ajustos, swipe back
  await page.locator('a.gear').tap(); await page.waitForTimeout(600); r.ajustos = await path(); await shot('10-ajustos');
  await swipe(60, 400, 330, 405); await page.waitForTimeout(300); r.ajustosBack = await path(); r.pushedGone = (await page.locator('.pushed').count()) === 0;
  // 13 Analitzar long-press reorder
  await page.goto(B + '/analitzar'); await page.waitForTimeout(1500); await shot('11-analitzar');
  const lis = page.locator('.pane:nth-child(3) li'); r.anItems = await lis.count();
  const names0 = await lis.allInnerTexts();
  if (r.anItems > 2) {
    const b0 = await lis.nth(0).boundingBox(), b1 = await lis.nth(1).boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: b0.y + b0.height/2 }] });
    await page.waitForTimeout(600);
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: b0.y + b0.height/2 + i * (b1.height * 1.2) / 10 }] }); await page.waitForTimeout(20); }
    await shot('12-reorder');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(500);
    const names1 = await lis.allInnerTexts();
    r.reordered = names0[0] !== names1[0] ? 'yes' : 'no'; r.pathAfterReorder = await path();
    r.orderSaved = await page.evaluate(() => localStorage.getItem('analitzar_ordre_grups'));
  }
  // 14 rubber at ends: swipe right on Inici stays
  await page.goto(B + '/'); await page.waitForTimeout(1000); await swipe(100, 400, 350, 400); r.rubberStart = await path();
  r.errs = errs; console.log(JSON.stringify(r, null, 1)); await browser.close();
})();
