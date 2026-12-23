// Regenerates public/link-preview.png, the picture a chat or a social network
// shows under a link to the app (the Open Graph tags of index.html). It is
// committed: it only changes with the logo or the tagline.
// Usage: npm run build:link-preview
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const font = readFileSync(new URL('public/fonts/archivo-latin-v25.woff2', root), 'base64');
const drop = /<path[^>]* d="([^"]+)"/.exec(readFileSync(new URL('public/icons/icon.svg', root), 'utf8'))[1];

/** Made-up prices, coloured as on the map */
const PINS = [
  { price: '1,729', color: '#eef1f3', x: 900, y: 118, size: 38 },
  { price: '1,659', color: '#3ddc84', x: 800, y: 268, size: 62 },
  { price: '1,899', color: '#f0915f', x: 950, y: 458, size: 38 },
];

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box }
body { width: 1200px; height: 630px; background: #101214; font-family: Archivo; color: #eef1f3; position: relative; overflow: hidden }
.brand { position: absolute; left: 84px; top: 190px; display: flex; align-items: center; gap: 26px; font-size: 128px; font-weight: 800; letter-spacing: -.02em; line-height: 1 }
.brand svg { width: 124px; height: 124px }
.tagline { position: absolute; left: 90px; top: 350px; font-size: 45px; font-weight: 500; line-height: 1.25; color: #b8c0c5 }
.pin { position: absolute; background: #1b2023; border: 2px solid; border-radius: 999px; padding: .32em .7em; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.15 }
</style>
<div class="brand"><svg viewBox="8 4 48 58"><path fill="#3ddc84" fill-rule="evenodd" d="${drop}"/></svg><span>Plein<span style="color:#3ddc84">.</span></span></div>
<div class="tagline">Le plein au juste prix</div>
${PINS.map((p) => `<div class="pin" style="left:${p.x}px;top:${p.y}px;font-size:${p.size}px;color:${p.color};border-color:${p.color}">${p.price} €</div>`).join('')}`;

const browser = await chromium.launch({ executablePath: process.env.PLEIN_CHROMIUM || undefined });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: fileURLToPath(new URL('public/link-preview.png', root)) });
await browser.close();
