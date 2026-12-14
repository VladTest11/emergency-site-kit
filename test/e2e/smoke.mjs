#!/usr/bin/env node
// End-to-end smoke test in headless Chrome (no npm dependencies: raw DevTools protocol over Node's WebSocket).
// Runs against a site served in DEMO mode (no Supabase configured) — exercises the full volunteer flow:
// offer → no public list anywhere → admin marks it checked → request (no offer-number field) → admin matches by number.
//
// Usage: tools/serve.sh baric-2026   (in another terminal)   then   node test/e2e/smoke.mjs [url] [screenshot-dir]

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.argv[2] || 'http://localhost:8080/';
const SHOTS = process.argv[3] || '';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;

const profile = mkdtempSync(join(tmpdir(), 'fb-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws; let seq = 0; const pending = new Map(); const errors = [];
async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
    } catch { /* not up yet */ }
    await sleep(200);
  }
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? 'exception');
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  });
}
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(`page JS failed: ${r.result.exceptionDetails.exception?.description}`);
  return r.result?.result?.value;
}
async function go(hash) { await js(`location.hash = ${JSON.stringify(hash)};`); await sleep(400); }
async function shot(name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}
const results = [];
function check(name, cond, detail = '') { results.push([cond, name, detail]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ` ${detail}`}`); }

// fills a form by field name; radios by value, checkboxes by true
const fill = (values) => js(`
  const v = ${JSON.stringify(values)};
  for (const [k, val] of Object.entries(v)) {
    const els = document.querySelectorAll('[name="' + k + '"]');
    for (const el of els) {
      if (el.type === 'radio') el.checked = el.value === val;
      else if (el.type === 'checkbox') el.checked = !!val;
      else { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  }`);
const submit = async () => { await js(`document.querySelector('form button[type=submit]').click();`); await sleep(500); };
const text = () => js('return document.body.innerText;');
const clickText = async (sel, label) => {
  const ok = await js(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(label)})); if (b) b.click(); return !!b;`);
  await sleep(500);
  return ok;
};

try {
  await connect();
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_ });
  await sleep(1200);
  check('first visit opens in Serbian Latin even in an English browser', (await js('return document.body.innerText;')).includes('Nudim smeštaj'));
  await js(`localStorage.clear(); localStorage.setItem('fb:lang', 'sr-Latn');`);
  await send('Page.reload'); await sleep(1200);

  let t = await text();
  check('home renders title', t.includes('Smeštaj za Barič'));
  check('demo banner shown without database', t.includes('DEMO REŽIM'));
  check('home has two actions (offer, request) and no offers list', (await js(`return document.querySelectorAll('.actions-home a').length;`)) === 2);
  check('no waiting counter while nobody is waiting', !(await text()).includes('trenutno traži'));
  check('official info line is on the home page', t.includes('064/127-66-00'));
  await shot('1-home');

  await go('#/form/housing_offer');
  const offer = { area: 'Obrenovac, Zvečka', kind: 'room', capacity: '3', available_from: '2026-12-14', cost: 'free', children_ok: true,
    description: 'Topla soba, zovite 064 123 4567', contact_name: 'Pera Perić', phone: '064 123 4567', address: 'Ulica 1', consent: true };
  await fill(offer);
  await submit();
  t = await text();
  check('phone number in the description is blocked', t.includes('ne upisujte telefon'));
  await shot('2-form-error');
  await fill({ description: 'Topla soba sa kupatilom, prizemlje.' });
  await submit();
  t = await text();
  check('valid offer is accepted', t.includes('Ponuda je primljena'));

  await go('#/list/housing_offer');
  t = await text();
  check('offers have no public list page', !t.includes('Topla soba') && !t.includes('Ponude smeštaja'));
  await go('#/');
  check('home has no link to an offers list', !(await text()).includes('Ponude smeštaja'));

  await go('#/admin');
  await fill({}); // no-op, page settles
  await js(`document.querySelector('input[type=email]').value = 'demo@example.org'; document.querySelector('input[type=password]').value = 'x'; document.querySelector('form').requestSubmit();`);
  await sleep(700);
  t = await text();
  check('admin sees pending offer with private phone', t.includes('064 123 4567') && t.includes('Na čekanju (1)'));
  await shot('3-admin');
  check('admin place filter groups the offer under Obrenovac', t.includes('Sva mesta (1)') && t.includes('Obrenovac (1)'));
  await js(`document.querySelector('.place-filter input').value = 'beograd'; document.querySelector('.place-filter input').dispatchEvent(new Event('input'));`);
  check('place search hides offers from other places', await js(`return document.querySelector('.card').style.display === 'none';`));
  await js(`document.querySelector('.place-filter input').value = 'zvecka'; document.querySelector('.place-filter input').dispatchEvent(new Event('input'));`);
  check('place search ignores diacritics', await js(`return document.querySelector('.card').style.display === '';`));
  await js(`document.querySelector('.place-filter input').value = ''; document.querySelector('.place-filter input').dispatchEvent(new Event('input'));`);
  await js(`document.querySelector('.card textarea').value = 'Pozvan domaćin, sve u redu';`);
  await clickText('.card button', 'Sačuvaj');
  await sleep(300);
  check('saving a note says "Sačuvano."', (await text()).includes('Sačuvano.'));
  await go('#/');
  await go('#/admin');
  await sleep(500);
  check('the note is still there after leaving and reopening admin', (await js(`return document.querySelector('.card textarea').value;`)) === 'Pozvan domaćin, sve u redu');
  check('admin can mark the offer checked (not "Objavi")', await clickText('.card button', 'Označi provereno'));
  await sleep(300);
  check('checked offer shows "Provereno"', (await text()).includes('Provereno (1)'));

  await go('#/list/housing_offer');
  t = await text();
  check('checked offer is still not public', !t.includes('Obrenovac, Zvečka') && !t.includes('Topla soba'));

  await go('#/form/housing_request');
  check('request form has no "offer number" field', (await js(`return document.querySelector('[name=offer_ref]') === null;`)));
  check('request form has the "share with another family" checkbox and its explanation',
    (await js(`return !!document.querySelector('[name=share_ok]');`)) && (await text()).includes('Možemo da delimo smeštaj sa još jednom porodicom') && (await text()).includes('pitamo i vas i drugu porodicu'));
  await js(`document.querySelector('[name=share_ok]').checked = true;`);
  await fill({ contact_name: 'Mika Mikić', phone: '+381 65 222 3333', household_size: '4', needed_from: '2026-12-14', duration: 'month', consent: true });
  await submit();
  check('request is accepted', (await text()).includes('Primili smo vaš zahtev'));
  await go('#/');
  await sleep(300);
  t = await text();
  check('home shows "1 porodica" waiting, and no details of the request', t.includes('Smeštaj trenutno traži 1 porodica.') && t.includes('javite se') && !t.includes('Mika'));
  await shot('5-home-waiting');

  await go('#/admin');
  await clickText('.tab', 'Tražim smeštaj');
  check('admin sees that the family can share', (await text()).includes('Možemo da delimo smeštaj sa još jednom porodicom'));
  check('no suggestion for a family of 4 when the only offer has 3 places', (await text()).includes('Nijedna ponuda trenutno ne ispunjava uslove'));

  // a second, smaller family: the checked offer (3 places, free from 14.12) fits and is suggested
  await go('#/form/housing_request');
  await fill({ contact_name: 'Pera Perić', phone: '+381 64 444 5555', household_size: '2', needed_from: '2026-12-14', duration: 'days', consent: true });
  await submit();
  await go('#/admin');
  await clickText('.tab', 'Tražim smeštaj');
  const cardOf = (name) => `[...document.querySelectorAll('.card')].find((c) => c.textContent.includes(${JSON.stringify(name)}))`;
  const sug = await js(`const li = ${cardOf('Pera Perić')}?.querySelector('.suggestion'); return li ? li.textContent : '';`);
  check('"Moguće ponude" lists offer 1 for the family of 2, checked and in time',
    sug.includes('Br. 1') && sug.includes('mesta: 3') && sug.includes('na vreme') && !sug.includes('nije provereno'), sug);
  await shot('6-admin-suggestions');
  check('the one-click "Poveži" asks for confirmation and links', await js(`
    let asked = ''; window.confirm = (q) => { asked = q; return true; };
    ${cardOf('Pera Perić')}.querySelector('.suggestion button').click();
    return asked.includes('Ponuda br. 1');`));
  await sleep(900);

  // the manual number stays as a fallback
  await js(`${cardOf('Mika Mikić')}.querySelector('.match input[type=number]').value = '1';`);
  check('admin matches a request to an offer by number', await js(`${cardOf('Mika Mikić')}.querySelector('.manual-match').click(); return true;`));
  await sleep(900);
  await clickText('.tab', 'Povezivanja');
  t = await text();
  check('both matches are logged', t.includes('housing_requests #1') && t.includes('housing_requests #2') && t.includes('housing_offers #1'), t.slice(0, 400));
  await go('#/');
  await sleep(300);
  check('a matched family is no longer counted as waiting', !(await text()).includes('trenutno traži'));

  await go('#/');
  await clickText('.langs button', 'Ћирилица');
  t = await text();
  check('Cyrillic switch works', t.includes('Смештај за Барич') && t.includes('192'));
  await shot('5-cyrillic');
  await clickText('.langs button', 'English');
  check('English switch works', (await text()).includes('I can offer accommodation'));

  await go('#/page/privacy');
  t = await text();
  check('privacy page renders with retention date', t.includes('Personal data notice') && /2027/.test(t));
  await go('#/page/safety');
  check('safety page renders', (await text()).includes('Nobody may take your identity documents'));

  check('no JavaScript errors in the console', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('smoke test ran to completion', false, e.stack);
} finally {
  ws?.close(); chrome.kill();
  const failed = results.filter(([ok]) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
