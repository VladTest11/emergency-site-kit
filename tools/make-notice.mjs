#!/usr/bin/env node
// Printable A4 notice (poster) with a QR code, in Serbian Latin and Cyrillic.
// Text comes from sites/<slug>/outreach/notice.json; address and contact e-mail from the site config.
//
// Usage: node tools/make-notice.mjs <slug> <qr.svg>
//   (make the QR first, e.g. with segno (pip install segno):  segno --error=h --scale=10 --border=2 -o qr.svg https://example.rs)
// Writes sites/<slug>/outreach/notice.sr-Latn.html and notice.sr-Cyrl.html — print them to PDF from any browser.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCyrillic } from '../engine/translit.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [slug, qrPath] = process.argv.slice(2);
if (!slug || !qrPath) { console.error('usage: node tools/make-notice.mjs <slug> <qr.svg>'); process.exit(1); }

const config = JSON.parse(readFileSync(join(ROOT, 'sites', slug, 'site.config.json'), 'utf8'));
const n = JSON.parse(readFileSync(join(ROOT, 'sites', slug, 'outreach', 'notice.json'), 'utf8'));
// The QR box is 78mm. An <svg> with width/height but no viewBox does not scale to that box: the browser
// clips it instead, and a QR missing its right and bottom edge does not scan. Give it a viewBox from its own size.
const qr = readFileSync(qrPath, 'utf8').replace(/<\?xml[^>]*>/, '').replace(/<svg\b[^>]*>/, (tag) => {
  if (/\bviewBox=/.test(tag)) return tag;
  const w = tag.match(/\bwidth="([\d.]+)"/)?.[1], h = tag.match(/\bheight="([\d.]+)"/)?.[1];
  if (!w || !h) throw new Error('QR svg has neither viewBox nor width/height; cannot scale it');
  return tag.replace(/\s(width|height)="[^"]*"/g, '').replace('<svg', `<svg viewBox="0 0 ${w} ${h}"`);
});
const address = config.domain || 'adresa-sajta';
const email = config.coordinator?.email || '';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function page(script) {
  const T = (s) => esc(script === 'cyrl' ? toCyrillic(s) : s);
  return `<!DOCTYPE html>
<html lang="sr-${script === 'cyrl' ? 'Cyrl' : 'Latn'}"><head><meta charset="utf-8"><title>${T(config.title.sr)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Helvetica Neue", Arial, sans-serif; color: #111; }
  .sheet { height: 269mm; display: flex; flex-direction: column; gap: 6mm; }
  h1 { font-size: 30pt; line-height: 1.12; margin: 0; }
  .sub { font-size: 15pt; line-height: 1.35; margin: 0; }
  .mid { display: flex; gap: 8mm; align-items: center; }
  .qr { width: 78mm; height: 78mm; flex: none; }
  .qr svg { width: 100%; height: 100%; }
  ol { font-size: 15pt; line-height: 1.4; margin: 0; padding-left: 7mm; }
  ol li { margin-bottom: 3mm; }
  .url { font-size: 34pt; font-weight: 800; text-align: center; letter-spacing: .5px; border: 1.2mm solid ${config.accent || '#1f5f99'};
         border-radius: 4mm; padding: 3mm; color: ${config.accent || '#1f5f99'}; }
  .safety { font-size: 13.5pt; line-height: 1.35; background: #f1f1f1; border-left: 2mm solid #111; padding: 3mm 4mm; }
  .second { font-size: 15pt; font-weight: 700; }
  .foot { margin-top: auto; font-size: 11pt; color: #333; border-top: .3mm solid #999; padding-top: 3mm; }
</style></head>
<body><div class="sheet">
  <h1>${T(n.headline)}</h1>
  <p class="sub">${T(n.sub)}</p>
  <div class="mid">
    <div class="qr">${qr}</div>
    <ol>${n.steps.map((s) => `<li>${T(s)}</li>`).join('')}</ol>
  </div>
  <div class="url">${esc(address)}</div>
  <div class="safety">${T(n.safety)}</div>
  <div class="second">${T(n.second)}</div>
  <div class="foot">${T(n.footer)}${email ? ` ${T('Kontakt:')} ${esc(email)}` : ''}</div>
</div></body></html>`;
}

for (const script of ['latn', 'cyrl']) {
  const out = join(ROOT, 'sites', slug, 'outreach', `notice.sr-${script === 'cyrl' ? 'Cyrl' : 'Latn'}.html`);
  writeFileSync(out, page(script));
  console.log(`wrote ${out}`);
}
