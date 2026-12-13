#!/usr/bin/env node
// Creates a new site from sites/_template.
// Usage: node tools/new-site.mjs <slug> "<Serbian title>" "<English title>" [module,module,...]
// Example: node tools/new-site.mjs poplave-sabac-2027 "Pomoć za Šabac" "Help for Šabac" housing_offer,housing_request,volunteer
// Then edit sites/<slug>/site.config.json and sites/<slug>/content/info.*.md — see PLAYBOOK.md.

import { cpSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [slug, titleSr, titleEn, mods] = process.argv.slice(2);
if (!slug || !titleSr) {
  console.error('usage: node tools/new-site.mjs <slug> "<Serbian title>" ["<English title>"] [module,module,...]');
  console.error(`available modules: ${readdirSync(join(ROOT, 'modules')).map((f) => f.replace('.json', '')).join(', ')}`);
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) { console.error('slug: lowercase letters, digits and dashes only'); process.exit(1); }
const target = join(ROOT, 'sites', slug);
if (existsSync(target)) { console.error(`sites/${slug} already exists`); process.exit(1); }

cpSync(join(ROOT, 'sites', '_template'), target, { recursive: true });
const cfgPath = join(target, 'site.config.json');
const config = JSON.parse(readFileSync(cfgPath, 'utf8'));
config.slug = slug;
config.title = { sr: titleSr, en: titleEn || titleSr };
config.updated = new Date().toISOString().slice(0, 10);
if (mods) {
  config.modules = mods.split(',').map((m) => m.trim());
  for (const m of config.modules) if (!existsSync(join(ROOT, 'modules', `${m}.json`))) { console.error(`unknown module ${m}`); process.exit(1); }
  // home buttons: a form for every module, a list for every module that has a public list
  config.home = [];
  for (const id of config.modules) {
    const m = JSON.parse(readFileSync(join(ROOT, 'modules', `${id}.json`), 'utf8'));
    config.home.push({ module: id, view: 'form', style: 'primary' });
    if (m.publicList) config.home.push({ module: id, view: 'list', style: 'secondary' });
  }
  if (!(config.modules.includes('housing_offer') && config.modules.includes('housing_request'))) delete config.matching;
}
writeFileSync(cfgPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`✓ created sites/${slug}/ — next: edit site.config.json and content/info.sr.md, then: node tools/build.mjs ${slug}`);
