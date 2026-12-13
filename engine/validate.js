// Field validation shared by the browser form and the tests.
// The same rules are enforced again in SQL (tools/gen-sql.mjs) — the browser check is for kindness,
// the database check is for safety.

// Patterns are written once here and reused verbatim by gen-sql so the two layers cannot drift.
export const PATTERNS = {
  phone: '^\\+?[0-9][0-9 /-]{5,18}$',
  email: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$',
  // characters stripped before looking for a run of 7+ digits (a phone number hidden in free text)
  contactStrip: '[\\s/()-]',
  contactDigits: '[0-9]{7,}',
  contactUrl: '(https?://|www\\.)',
};

export function containsContact(text) {
  if (!text) return false;
  const compact = String(text).replace(new RegExp(PATTERNS.contactStrip, 'g'), '');
  return new RegExp(PATTERNS.contactDigits).test(compact)
    || String(text).includes('@')
    || new RegExp(PATTERNS.contactUrl, 'i').test(text);
}

export const DEFAULT_MAX = { text: 120, textarea: 1000, phone: 25, email: 120 };

// Returns { ok, errors: {field: code}, row } where row holds only declared, typed values.
export function validateRow(module, input) {
  const errors = {};
  const row = {};
  for (const f of module.fields) {
    let v = input[f.name];
    if (typeof v === 'string') v = v.trim();
    const empty = v === undefined || v === null || v === '';

    if (f.type === 'boolean') { row[f.name] = v === true || v === 'true' || v === 'on'; continue; }
    if (empty) {
      if (f.required) errors[f.name] = 'required';
      continue;
    }
    switch (f.type) {
      case 'text': case 'textarea': case 'phone': case 'email': {
        const max = f.max ?? DEFAULT_MAX[f.type];
        if (v.length > max) { errors[f.name] = 'too_long'; break; }
        if (f.type === 'phone' && !new RegExp(PATTERNS.phone).test(v)) { errors[f.name] = 'bad_phone'; break; }
        if (f.type === 'email' && !new RegExp(PATTERNS.email).test(v)) { errors[f.name] = 'bad_email'; break; }
        if (f.noContact && containsContact(v)) { errors[f.name] = 'contains_contact'; break; }
        row[f.name] = v;
        break;
      }
      case 'integer': {
        const n = Number(v);
        if (!Number.isInteger(n)) { errors[f.name] = 'not_integer'; break; }
        if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) { errors[f.name] = 'out_of_range'; break; }
        row[f.name] = n;
        break;
      }
      case 'date': {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) { errors[f.name] = 'bad_date'; break; }
        row[f.name] = v;
        break;
      }
      case 'select': {
        if (!f.options.some((o) => o.value === v)) { errors[f.name] = 'bad_option'; break; }
        row[f.name] = v;
        break;
      }
      default:
        throw new Error(`Unknown field type "${f.type}" in module ${module.id}`);
    }
  }
  // cross-field: a date that must not be before another date
  for (const f of module.fields) {
    if (f.notBefore && row[f.name] && row[f.notBefore] && row[f.name] < row[f.notBefore]) {
      errors[f.name] = 'date_order';
    }
  }
  if (input.consent !== true && input.consent !== 'on') errors.consent = 'required';
  return { ok: Object.keys(errors).length === 0, errors, row };
}
