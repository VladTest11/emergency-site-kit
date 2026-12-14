import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { toCyrillic } from '../engine/translit.js';
import { validateRow, containsContact } from '../engine/validate.js';
import { markdown, toCsv, fillPlaceholders, pluralKey } from '../engine/util.js';
import { generateSql, loadSite } from '../tools/gen-sql.mjs';
import { checkConfig, build } from '../tools/build.mjs';
import { suggest } from '../engine/match.js';

const offer = JSON.parse(readFileSync(new URL('../modules/housing_offer.json', import.meta.url)));
const good = {
  consent: true, area: 'Obrenovac', kind: 'room', capacity: '3', available_from: '2026-12-14', cost: 'free',
  contact_name: 'Pera', phone: '064 123 4567', address: 'Ulica 1', description: 'Topla soba',
};

test('transliteration handles digraphs, case and leaves foreign/URLs alone', () => {
  assert.equal(toCyrillic('Smeštaj za Barič'), 'Смештај за Барич');
  assert.equal(toCyrillic('Ljubljana NJIVA Džemper'), 'Љубљана ЊИВА Џемпер');
  assert.equal(toCyrillic('pomoczabaric.com i www.redcross.org.rs'), 'pomoczabaric.com и www.redcross.org.rs');
  assert.equal(toCyrillic('Wi-Fi  i  e-mail pera@x.rs'), 'Wi-Fi  и  е-маил pera@x.rs');
  assert.equal(toCyrillic('192 · 064 123'), '192 · 064 123');
});

test('contact detection catches phones, e-mails and links but not dates or room counts', () => {
  for (const s of ['zovi 0641234567', 'tel 064/123-4567', '+381 64 123 45 67', 'a@b.rs', 'www.x.rs', 'https://x']) {
    assert.ok(containsContact(s), s);
  }
  for (const s of ['od 15.12.2026', '2 sobe, 3. sprat', 'grejanje 24h']) assert.ok(!containsContact(s), s);
});

test('valid offer passes and is typed', () => {
  const r = validateRow(offer, good);
  assert.deepEqual(r.errors, {});
  assert.equal(r.row.capacity, 3);
  assert.equal(r.row.pets_ok, false);
  assert.ok(!('consent' in r.row));
});

test('invalid offers are rejected with the right codes', () => {
  const cases = [
    [{ area: '' }, 'area', 'required'],
    [{ capacity: '0' }, 'capacity', 'out_of_range'],
    [{ capacity: '2.5' }, 'capacity', 'not_integer'],
    [{ kind: 'castle' }, 'kind', 'bad_option'],
    [{ phone: 'zovi me' }, 'phone', 'bad_phone'],
    [{ email: 'x@' }, 'email', 'bad_email'],
    [{ description: 'zovite 064 123 4567' }, 'description', 'contains_contact'],
    [{ available_until: '2026-12-01' }, 'available_until', 'date_order'],
    [{ consent: false }, 'consent', 'required'],
  ];
  for (const [patch, field, code] of cases) {
    assert.equal(validateRow(offer, { ...good, ...patch }).errors[field], code, JSON.stringify(patch));
  }
});

test('markdown escapes HTML and only allows safe link schemes', () => {
  const html = markdown('# T\n\n<script>x</script> **b** [ok](https://a.rs) [bad](javascript:alert(1))');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('<strong>b</strong>'));
  assert.ok(html.includes('href="https://a.rs"'));
  assert.ok(!html.includes('href="javascript'));
});

test('csv quotes separators and starts with a BOM', () => {
  const csv = toCsv([{ a: 'x;y', b: 'he said "hi"' }], ['a', 'b']);
  assert.ok(csv.startsWith('﻿a;b'));
  assert.ok(csv.includes('"x;y";"he said ""hi"""'));
});

test('placeholders fill known keys and leave unknown ones visible', () => {
  assert.equal(fillPlaceholders('{{a}} {{b}}', { a: '1' }), '1 {{b}}');
});

test('Serbian and English plural forms for the waiting counter', () => {
  const sr = [1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112].map((n) => pluralKey('sr', n));
  assert.deepEqual(sr, ['one', 'few', 'few', 'many', 'many', 'many', 'many', 'one', 'few', 'many', 'one', 'many', 'many']);
  assert.deepEqual([1, 2].map((n) => pluralKey('en', n)), ['one', 'other']);
});

test('requests expose only a count function; offers have none and a leftover one is dropped', () => {
  const request = JSON.parse(readFileSync(new URL('../modules/housing_request.json', import.meta.url)));
  const sql = generateSql([request]);
  const fn = sql.slice(sql.indexOf('create or replace function public.fb_count_housing_requests'));
  assert.match(fn, /returns integer[\s\S]*select count\(\*\)::integer from public\.housing_requests where status = 'pending';/);
  assert.ok(sql.includes('grant execute on function public.fb_count_housing_requests() to anon, authenticated;'));
  assert.ok(generateSql([offer]).includes('drop function if exists public.fb_count_housing_offers();'));
});

test('housing offers have no public list, and the SQL removes a leftover public view', () => {
  assert.equal(offer.publicList, false);
  const sql = generateSql([offer]);
  assert.ok(!sql.includes('create view'), 'no public view is created');
  assert.ok(sql.includes('drop view if exists public.housing_offers_public;'), 'a leftover view is dropped');
});

test('generated SQL never exposes private fields in the public view', () => {
  const sql = generateSql([{ ...offer, publicList: true }]);
  const view = sql.slice(sql.indexOf('create view'), sql.indexOf('where status'));
  for (const f of offer.fields) {
    assert.equal(view.includes(f.name), !!f.public, `${f.name} public=${!!f.public}`);
  }
});

test('gen-sql refuses a public phone field and unsafe identifiers', () => {
  const bad = { ...offer, fields: [...offer.fields, { name: 'p2', type: 'phone', public: true, label: { sr: 'x' } }] };
  assert.throws(() => generateSql([bad]), /never be public/);
  assert.throws(() => generateSql([{ ...offer, table: 'x; drop table y' }]), /Unsafe SQL identifier/);
  assert.throws(() => generateSql([offer], { rateLimit: { ipHeader: "x'); drop table y; --" } }), /not a plain header name/);
});

test('every site config in sites/ builds without blocking problems', () => {
  for (const slug of readdirSync(new URL('../sites/', import.meta.url)).filter((s) => !s.startsWith('_') && !s.startsWith('.'))) {
    const { config, modules } = loadSite(slug);
    assert.deepEqual(checkConfig(config, modules).problems, [], slug);
  }
});

test('a build stamps one build id on config.json and on every engine import, and index.html loads boot.js', () => {
  const out = build('baric-2026');
  const config = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8'));
  assert.match(config.build, /^[0-9a-f]{10}$/);
  const index = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(index, /<script type="module" src="boot\.js"><\/script>/);
  assert.doesNotMatch(index, /app\.js|styles\.css/, 'index.html must not load app.js or styles.css unversioned');
  let stamped = 0;
  for (const f of readdirSync(out).filter((x) => x.endsWith('.js') && x !== 'boot.js')) {
    const src = readFileSync(join(out, f), 'utf8');
    // any relative specifier at all, stamped or not — each one must carry exactly this build's id
    for (const [, spec] of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      assert.ok(spec.endsWith(`.js?v=${config.build}`), `${f}: ${spec}`);
      stamped++;
    }
  }
  const engine = new URL('../engine/', import.meta.url);
  const inSource = readdirSync(engine).filter((x) => x.endsWith('.js'))
    .reduce((n, f) => n + [...readFileSync(new URL(f, engine), 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]\.{1,2}\//g)].length, 0);
  assert.equal(stamped, inSource, 'every relative import in engine/ was found and stamped');
  assert.equal(build('baric-2026') && JSON.parse(readFileSync(join(out, 'config.json'), 'utf8')).build, config.build, 'same input, same build id');
});

test('every module definition is well-formed', () => {
  const dir = new URL('../modules/', import.meta.url);
  const types = new Set(['text', 'textarea', 'integer', 'date', 'select', 'boolean', 'phone', 'email']);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const m = JSON.parse(readFileSync(new URL(file, dir)));
    assert.equal(`${m.id}.json`, file);
    assert.ok(m.table && m.title?.sr && m.title?.en, file);
    for (const f of m.fields) {
      assert.ok(types.has(f.type), `${file}:${f.name} type ${f.type}`);
      assert.ok(f.label?.sr && f.label?.en, `${file}:${f.name} labels`);
      if (f.type === 'select') assert.ok(f.options?.length, `${file}:${f.name} options`);
      if (f.public && f.type === 'textarea') assert.ok(f.noContact, `${file}:${f.name} public free text needs noContact`);
    }
  }
});

// ---- matching suggestions (engine/match.js) ----
const RULE = JSON.parse(readFileSync(new URL('../sites/baric-2026/site.config.json', import.meta.url))).matching.suggest;
const offerRow = (id, o = {}) => ({ id, status: 'approved', kind: 'house', capacity: 4, available_from: '2026-12-15', available_until: null,
  children_ok: true, pets_ok: true, accessible: true, area: 'Obrenovac', ...o });
const reqRow = (id, o = {}) => ({ id, status: 'pending', household_size: 2, children: 0, has_pets: false, needs_accessible: false,
  share_ok: false, needed_from: '2026-12-14', ...o });
const ids = (list) => list.map((x) => x.offer.id);

test('suggest: enough room is required, exactly enough is fine', () => {
  const offers = [offerRow(1, { capacity: 1 }), offerRow(2, { capacity: 2 }), offerRow(3, { capacity: null })];
  assert.deepEqual(ids(suggest(RULE, reqRow(9), offers).singles), [2, 3]);
});

test('suggest: children, pets and accessibility each exclude an offer that does not allow them', () => {
  const offers = [offerRow(1, { children_ok: false }), offerRow(2, { pets_ok: false }), offerRow(3, { accessible: false }), offerRow(4)];
  assert.deepEqual(ids(suggest(RULE, reqRow(9, { children: 1 }), offers).singles), [2, 3, 4]);
  assert.deepEqual(ids(suggest(RULE, reqRow(9, { has_pets: true }), offers).singles), [1, 3, 4]);
  assert.deepEqual(ids(suggest(RULE, reqRow(9, { needs_accessible: true }), offers).singles), [1, 2, 4]);
  assert.deepEqual(ids(suggest(RULE, reqRow(9, { children: 0 }), offers).singles), [1, 2, 3, 4], 'children: 0 needs nothing');
});

test('suggest: an offer that ends before the family needs it is excluded; ending that day is fine', () => {
  const offers = [offerRow(1, { available_until: '2026-12-13' }), offerRow(2, { available_until: '2026-12-14' })];
  assert.deepEqual(ids(suggest(RULE, reqRow(9), offers).singles), [2]);
});

test('suggest: rejected, closed and matched offers are skipped; unchecked ones are shown and marked', () => {
  const offers = ['rejected', 'closed', 'matched', 'pending', 'approved'].map((status, i) => offerRow(i + 1, { status }));
  const { singles } = suggest(RULE, reqRow(9), offers);
  assert.deepEqual(ids(singles), [5, 4], 'checked first');
  assert.deepEqual(singles.map((x) => x.checked), [true, false]);
});

test('suggest: order is checked first, then soonest free, then least empty room; the day gap is reported', () => {
  const offers = [offerRow(1, { available_from: '2026-12-20' }), offerRow(2, { capacity: 6 }), offerRow(3), offerRow(4, { available_from: '2026-12-01' })];
  const { singles } = suggest(RULE, reqRow(9), offers);
  assert.deepEqual(ids(singles), [4, 3, 2, 1]);
  assert.deepEqual(singles.map((x) => x.gap), [-13, 1, 1, 6]);
});

test('suggest: two families are paired only when both said they can share, and only if together they fit', () => {
  const me = reqRow(1, { share_ok: true });
  const others = [reqRow(2, { share_ok: true }), reqRow(3, { share_ok: false }), reqRow(4, { share_ok: true, status: 'matched' }),
    reqRow(5, { share_ok: true, household_size: 3 }), reqRow(6, { share_ok: true, has_pets: true })];
  const offers = [offerRow(10, { capacity: 4, pets_ok: false })];
  const { singles, pairs } = suggest(RULE, me, offers, [me, ...others]);
  assert.deepEqual(ids(singles), [10]);
  assert.deepEqual(pairs.map((x) => x.partner.id), [2], 'not 3 (said no), 4 (not waiting), 5 (too big), 6 (pets not allowed)');
  assert.deepEqual(suggest(RULE, { ...me, share_ok: false }, offers, [me, ...others]).pairs, [], 'I said no: no pairs');
});

test('build blocks a matching rule that names a field the modules do not have', () => {
  const { config, modules } = loadSite('baric-2026');
  const broken = { ...config, matching: { ...config.matching, suggest: { ...config.matching.suggest, requires: [['has_pets', 'pets_allowed']] } } };
  assert.ok(checkConfig(broken, modules).problems.some((p) => p.includes('"pets_allowed" is not a field of housing_offer')));
});

test('admin place filter groups free-text places across case, diacritics, script and extra words', async () => {
  const { groupPlaces, placeField, fold } = await import('../engine/places.js');
  const rows = ['Beograd, Višnjica', 'beograd', 'Београд', 'Obrenovac', 'Opština Obrenovac', '', 'Ниш', 'Niš - centar']
    .map((area) => ({ area }));
  const g = groupPlaces(rows, 'area');
  assert.deepEqual(g.map((x) => [x.key, x.count]), [['beograd', 3], ['nis', 2], ['obrenovac', 2], ['', 1]]);
  assert.equal(g[0].label, 'Beograd');
  assert.equal(fold('Višnjica'), fold('Вишњица'));
  const site = JSON.parse(readFileSync(new URL('../sites/baric-2026/site.config.json', import.meta.url)));
  const request = JSON.parse(readFileSync(new URL('../modules/housing_request.json', import.meta.url)));
  assert.equal(placeField(site, offer), 'area');
  assert.equal(placeField(site, request), 'preferred_area');
});
