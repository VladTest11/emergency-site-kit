// Tiny DOM helpers. User-submitted data is ONLY ever inserted as text nodes (never innerHTML),
// so a malicious submission cannot inject script into the public list or the admin view.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function fmtDate(iso, lang) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'sr-Latn-RS', { day: 'numeric', month: 'numeric', year: 'numeric' });
}

// Minimal Markdown for content we author ourselves (info, safety, privacy pages).
// Supports: # headings, paragraphs, - lists, **bold**, [links](url), > notes. Text is escaped first.
export function markdown(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(((?:https?:|tel:|mailto:|#)[^)\s]*)\)/g, '<a href="$2" rel="noopener">$1</a>');
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`); list = null; } };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flushPara(); flushList(); const n = m[1].length + 1; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if ((m = line.match(/^\s*[-*]\s+(.*)$/))) { flushPara(); (list ||= []).push(m[1]); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); flushList(); out.push(`<div class="note">${inline(m[1])}</div>`); continue; }
    flushList();
    para.push(line.trim());
  }
  flushPara(); flushList();
  return out.join('\n');
}

// Plural form for a count: Serbian has one (1, 21, 31…), few (2–4, 22–24…) and many (5–20, 25…); English one/other.
export function pluralKey(lang, n) {
  if (lang === 'en') return n === 1 ? 'one' : 'other';
  const d = n % 10; const hd = n % 100;
  if (d === 1 && hd !== 11) return 'one';
  if (d >= 2 && d <= 4 && (hd < 12 || hd > 14)) return 'few';
  return 'many';
}

export function fillPlaceholders(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? `{{${k}}}`));
}

export function toCsv(rows, columns) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // ';' separator + BOM: opens correctly in Excel with Serbian locale and in Google Sheets
  return '﻿' + [columns.join(';'), ...rows.map((r) => columns.map((c) => cell(r[c])).join(';'))].join('\r\n');
}
