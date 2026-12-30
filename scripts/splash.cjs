// Genera les pantalles d'inici d'iOS (apple-touch-startup-image) a web/public/splash/
// i imprimeix les etiquetes <link> per a index.html. Cal Playwright: node scripts/splash.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

// [amplada CSS, alçada CSS, densitat] en vertical. Cobreix els iPhone des del SE fins al 17.
const DEVICES = [
  [440, 956, 3], [420, 912, 3], [402, 874, 3], [430, 932, 3], [393, 852, 3], [428, 926, 3],
  [390, 844, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2], [375, 667, 2],
];
// iOS desa una sola pantalla d'inici quan s'afegeix l'app i no la canvia amb el mode clar/fosc,
// així que en fem una de neutra, amb el verd de la marca, que lliga amb tots dos modes.
const THEMES = { brand: { bg: "#1f6f5c", ink: "#f6f5f2" } };
const icon = fs.readFileSync(path.join(__dirname, "../web/public/icon.svg"), "utf8");
const out = path.join(__dirname, "../web/public/splash");
fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const links = [];
  for (const [w, h, dpr] of DEVICES) {
    for (const [name, t] of Object.entries(THEMES)) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
      await page.setContent(`<body style="margin:0;height:100vh;display:grid;place-content:center;justify-items:center;gap:18px;background:${t.bg};font:600 20px -apple-system,system-ui,sans-serif;color:${t.ink}">
        <div style="width:120px;height:120px">${icon.replace(/<rect[^>]*\/>/, "").replace("<svg ", '<svg width="120" height="120" ')}</div>
        <div style="letter-spacing:-0.01em">Despeses</div></body>`);
      const file = `splash-${w * dpr}x${h * dpr}-${name}.png`;
      await page.screenshot({ path: path.join(out, file) });
      await page.close();
      links.push(`<link rel="apple-touch-startup-image" href="/splash/${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)" />`);
    }
  }
  await browser.close();
  console.log(links.join("\n"));
})();
