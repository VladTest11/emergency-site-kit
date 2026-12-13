#!/usr/bin/env node
// Assembles a deployable folder: dist/<slug>/ = engine + site config + its modules + content + generated SQL.
// No bundler, no dependencies: the output is plain files you can drag onto any static host.
//
// Usage:  node tools/build.mjs <site-slug>

import { cpSync, mkdirSync, rmSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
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
  writeFileSync(join(out, 'config.json'), JSON.stringify(config, null, 2));
  for (const m of modules) writeFileSync(join(out, 'modules', `${m.id}.json`), JSON.stringify(m, null, 2));

  // shared content first, then the site's own content overrides files with the same name
  for (const dir of [join(ROOT, 'content'), join(ROOT, 'sites', slug, 'content')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (f.endsWith('.md')) cpSync(join(dir, f), join(out, 'content', f));
  }
  for (const p of config.pages) {
    if (!existsSync(join(out, 'content', `${p}.sr.md`))) console.error(`! page "${p}" has no content/${p}.sr.md`);
  }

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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const slug = process.argv[2];
  if (!slug) { console.error('usage: node tools/build.mjs <site-slug>'); process.exit(1); }
  build(slug);
}
