#!/usr/bin/env node
// Assembles a deployable folder: dist/<slug>/ = engine + site config + its modules + content + generated SQL.
// No bundler, no dependencies: the output is plain files you can drag onto any static host.
//
// Usage:  node tools/build.mjs <site-slug>

import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadSite, generateSql, generateAlertsSql, generateDigestSql } from './gen-sql.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function checkConfig(config, modules) {
  const problems = [];   // block the build
  const warnings = [];   // site works, but someone must fix this before going public
  for (const k of ['slug', 'title', 'languages', 'modules', 'home', 'contacts', 'pages']) if (!config[k]) problems.push(`config.${k} is missing`);
  for (const a of config.home ?? []) {
    if (!config.modules.includes(a.module)) problems.push(`home action uses unknown module ${a.module}`);
    const m = modules.find((x) => x.id === a.module);
    if (a.view === 'list' && m && !m.publicList) problems.push(`home action lists ${a.module}, which has no public list`);
  }
  if (config.matching) {
    for (const k of ['from', 'to']) if (!config.modules.includes(config.matching[k])) problems.push(`matching.${k} is not an enabled module`);
    const s = config.matching.suggest;
    const from = modules.find((x) => x.id === config.matching.from);
    const to = modules.find((x) => x.id === config.matching.to);
    if (s && from && to) {
      // [field, module it must exist in]: a typo here would silently drop a safety rule (e.g. pets), so it blocks the build
      const want = [[s.size?.[0], from], [s.size?.[1], to], [s.need, from],   // required; the rest only if given
        ...(s.from ? [[s.from, to]] : []), ...(s.until ? [[s.until, to]] : []),
        ...(s.requires ?? []).flatMap(([a, b]) => [[a, from], [b, to]]),
        ...(s.area ? [[s.area[0], from], [s.area[1], to]] : []), ...(s.share ? [[s.share, from]] : [])];
      for (const [name, m] of want) {
        if (!name || !m.fields.some((f) => f.name === name)) problems.push(`matching.suggest: "${name}" is not a field of ${m.id}`);
      }
    }
  }
  for (const m of modules) {
    if (m.publicCount) {
      for (const k of ['one', 'few', 'many']) if (!m.publicCount.text?.sr?.[k]?.includes('{{n}}')) problems.push(`${m.id}.publicCount.text.sr.${k} is missing or has no {{n}}`);
      if (!m.publicCount.cta?.sr) problems.push(`${m.id}.publicCount.cta has no Serbian text`);
    }
    for (const f of m.fields) {
      if (!f.label?.sr) problems.push(`${m.id}.${f.name} has no Serbian label`);
      if (f.public && ['phone', 'email'].includes(f.type)) problems.push(`${m.id}.${f.name}: phone/email can never be public`);
      if (f.public && f.type === 'textarea' && !f.noContact) warnings.push(`${m.id}.${f.name} is public free text without "noContact": true`);
    }
  }
  if (!config.supabase?.url || !config.supabase?.key) warnings.push('supabase url/key empty → the site runs in DEMO mode (data only in the visitor’s browser)');
  if (!config.coordinator?.email && !config.coordinator?.phone) warnings.push('coordinator email/phone empty → privacy notice and safety page have no contact');
  if (!config.controller) warnings.push('controller (who is legally responsible for the data) is empty → privacy notice falls back to the site title');
  for (const c of config.contacts ?? []) if (!c.verified) warnings.push(`contact "${c.label?.sr}" (${c.phone}) is marked unverified`);
  return { problems, warnings };
}

export function build(slug) {
  const { config, modules } = loadSite(slug);
  const { problems, warnings } = checkConfig(config, modules);
  if (problems.length) {
    console.error(`✗ ${slug}: cannot build\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  const out = join(ROOT, 'dist', slug);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'modules'), { recursive: true });
  mkdirSync(join(out, 'content'), { recursive: true });

  cpSync(join(ROOT, 'engine'), out, { recursive: true });
  for (const m of modules) writeFileSync(join(out, 'modules', `${m.id}.json`), JSON.stringify(m, null, 2));

  // shared content first, then the site's own content overrides files with the same name
  for (const dir of [join(ROOT, 'content'), join(ROOT, 'sites', slug, 'content')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (f.endsWith('.md')) cpSync(join(dir, f), join(out, 'content', f));
  }
  for (const p of config.pages) {
    if (!existsSync(join(out, 'content', `${p}.sr.md`))) console.error(`! page "${p}" has no content/${p}.sr.md`);
  }

  // build id: changes whenever any served file or the config changes. config.json carries it, boot.js reads it, and
  // every engine import gets "?v=<build>" so a browser can never pair cached old JS with the fresh JSON.
  const buildId = hashTree(out, JSON.stringify(config));
  writeFileSync(join(out, 'config.json'), JSON.stringify({ ...config, build: buildId }, null, 2));
  stampImports(out, buildId);

  // custom domain (e.g. "smestajbaric.com"): GitHub Pages reads it from a CNAME file at the site root
  if (config.domain) writeFileSync(join(out, 'CNAME'), `${config.domain}\n`);

  const sql = generateSql(modules, { maxPerMinute: config.maxPerMinute ?? 20, siteSlug: slug, rateLimit: config.rateLimit });
  writeFileSync(join(ROOT, 'sites', slug, 'schema.sql'), sql);
  const alerts = generateAlertsSql(config, modules);
  if (alerts) writeFileSync(join(ROOT, 'sites', slug, 'alerts.sql'), alerts);
  const digest = generateDigestSql(config, modules);
  if (digest) writeFileSync(join(ROOT, 'sites', slug, 'digest.sql'), digest);

  console.log(`✓ built dist/${slug}/  and  sites/${slug}/schema.sql`);
  if (warnings.length) console.log(`! before going public:\n  - ${warnings.join('\n  - ')}`);
  return out;
}

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath ?? e.path, e.name))
    .sort();
}

function hashTree(dir, extra) {
  const hash = createHash('sha256').update(extra);
  for (const f of filesUnder(dir)) hash.update(relative(dir, f)).update('\0').update(readFileSync(f)).update('\0');
  return hash.digest('hex').slice(0, 10);
}

// Every relative import in the engine gets the same "?v=<build>": two different URLs for one module would make the
// browser load it twice (two separate copies of its state, e.g. two database clients).
export const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"?]+\.js)\2/g;
function stampImports(dir, buildId) {
  for (const f of readdirSync(dir)) {   // top level only: vendor/ is loaded by a plain <script> and never changes
    if (!f.endsWith('.js')) continue;
    const p = join(dir, f);
    writeFileSync(p, readFileSync(p, 'utf8').replace(IMPORT_RE, `$1$2$3?v=${buildId}$2`));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const slug = process.argv[2];
  if (!slug) { console.error('usage: node tools/build.mjs <site-slug>'); process.exit(1); }
  build(slug);
}
