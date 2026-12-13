// Renders a module's form from its JSON definition, validates, submits.
import { h, clear } from './util.js';
import { t, L, base, applyScript } from './i18n.js';
import { validateRow, containsContact } from './validate.js';
import { db } from './db.js';

function input(f, value) {
  const id = `f_${f.name}`;
  const common = { id, name: f.name, required: !!f.required };
  switch (f.type) {
    case 'textarea':
      return h('textarea', { ...common, rows: 4, maxlength: f.max ?? 1000 }, value ?? '');
    case 'integer':
      return h('input', { ...common, type: 'number', inputmode: 'numeric', min: f.min, max: f.max, step: 1, value: value ?? '' });
    case 'date':
      return h('input', { ...common, type: 'date', value: value ?? '' });
    case 'phone':
      return h('input', { ...common, type: 'tel', autocomplete: 'tel', maxlength: 25, value: value ?? '', 'data-latin': true });
    case 'email':
      return h('input', { ...common, type: 'email', autocomplete: 'email', maxlength: 120, value: value ?? '', 'data-latin': true });
    case 'select':
      // radio buttons: one tap per choice on a phone, all options visible at once
      return h('div', { class: 'radios', role: 'radiogroup', id },
        f.options.map((o) => h('label', { class: 'radio' },
          h('input', { type: 'radio', name: f.name, value: o.value, checked: value === o.value }), ' ', L(o.label))));
    default:
      return h('input', { ...common, type: 'text', maxlength: f.max ?? 120, value: value ?? '' });
  }
}

export function renderForm(module, ctx, prefill = {}) {
  const errorEls = {};
  // "Number of an offer you are interested in" only makes sense when offers are listed publicly
  const m = ctx.config.matching;
  const hideRef = m && m.from === module.id && !ctx.modules[m.to]?.publicList;
  const fieldRows = module.fields.filter((f) => !(hideRef && f.name === m.refField)).map((f) => {
    errorEls[f.name] = h('div', { class: 'error', 'aria-live': 'polite' });
    if (f.type === 'boolean') {
      return h('div', { class: 'field field-check' },
        h('label', {}, h('input', { type: 'checkbox', name: f.name, id: `f_${f.name}`, checked: prefill[f.name] === true }), ' ', L(f.label)),
        f.help ? h('div', { class: 'help' }, L(f.help)) : '',
        errorEls[f.name]);
    }
    const el = input(f, prefill[f.name]);
    if (f.noContact) {
      el.addEventListener('input', () => { errorEls[f.name].textContent = containsContact(el.value) ? t('err_contains_contact') : ''; });
    }
    return h('div', { class: 'field' },
      h('label', { for: `f_${f.name}` }, L(f.label), f.required ? h('span', { class: 'req' }, ` (${t('required')})`) : ''),
      f.help ? h('div', { class: 'help' }, L(f.help)) : '',
      el, errorEls[f.name]);
  });

  errorEls.consent = h('div', { class: 'error' });
  const summary = h('div', { class: 'error summary', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'btn primary big' }, t('submit'));
  const form = h('form', { class: 'form', novalidate: true },
    fieldRows,
    // honeypot: invisible to people, bots fill it, the database rejects any row where it is not empty
    h('div', { class: 'hp', 'aria-hidden': 'true' },
      h('label', {}, 'Website', h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off' }))),
    h('div', { class: 'field field-check consent' },
      h('label', {}, h('input', { type: 'checkbox', name: 'consent' }),
        h('span', {}, t('consent'), ' ', h('a', { href: '#/page/privacy', target: '_blank' }, t('consent_link')), '.')),
      errorEls.consent),
    summary, button);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const raw = { consent: fd.get('consent') === 'on' };
    for (const f of module.fields) raw[f.name] = f.type === 'boolean' ? fd.get(f.name) === 'on' : fd.get(f.name) ?? '';
    const { ok, errors, row } = validateRow(module, raw);
    for (const [name, el] of Object.entries(errorEls)) el.textContent = errors[name] ? t(`err_${errors[name]}`) : '';
    summary.textContent = '';
    if (!ok) {
      summary.textContent = t('form_errors');
      const first = Object.keys(errors)[0];
      form.querySelector(`[name="${first}"]`)?.focus();
      return;
    }
    button.disabled = true; button.textContent = t('sending');
    try {
      await db().submit(module, { ...row, consent: true, hp: String(fd.get('website') || '') });
      const done = h('div', { class: 'success', role: 'status' },
        h('h2', {}, '✓'), h('p', {}, L(module.success)), h('p', {}, h('a', { href: '#/', class: 'btn' }, t('back'))));
      clear(ctx.root).append(done);
      applyScript(ctx.root);
      window.scrollTo(0, 0);
    } catch (e) {
      summary.textContent = t(`err_${e.code ?? 'network'}`);
      // someone blocked by the per-address limit (e.g. a volunteer entering many families) needs a way to the coordinator
      const co = ctx.config?.coordinator ?? {};
      if (e.code === 'rate_limited_ip' && (co.email || co.phone)) {
        summary.append(' ', t('coordinator_title'), ': ');
        if (co.phone) summary.append(h('a', { href: `tel:${co.phone.replace(/[^\d+]/g, '')}`, 'data-latin': true }, co.phone));
        if (co.phone && co.email) summary.append(' · ');
        if (co.email) summary.append(h('a', { href: `mailto:${co.email}`, 'data-latin': true }, co.email));
      }
      applyScript(summary);
      console.error(e);
      button.disabled = false; button.textContent = t('submit');
    }
  });

  return h('section', { class: 'page', lang: base() },
    h('h1', {}, L(module.title)),
    module.intro ? h('p', { class: 'intro' }, L(module.intro)) : '',
    h('p', { class: 'small' }, h('a', { href: '#/page/safety' }, `${t('nav_safety')} →`)),
    form);
}
