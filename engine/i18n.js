// Interface strings and language/script state.
// Languages: 'sr-Latn' (source), 'sr-Cyrl' (derived by transliteration), 'en'.
import { toCyrillic } from './translit.js';

export const state = { lang: 'sr-Latn' };
export const base = () => (state.lang === 'en' ? 'en' : 'sr');

const UI = {
  sr: {
    nav_info: 'Informacije', nav_safety: 'Bezbednost', nav_privacy: 'Privatnost', nav_admin: 'Za koordinatore',
    loading: 'Učitavanje…', back: '← Nazad na početnu',
    unofficial: 'Ovo je volonterska inicijativa građana, a ne zvaničan servis države, opštine ili Crvenog krsta.',
    contacts_title: 'Važni telefoni', unverified: 'proverava se', updated: 'Ažurirano',
    links_title: 'Korisni linkovi', more_info: 'Više informacija i prihvatni centri →',
    coordinator_title: 'Koordinator', coordinator_missing: 'Kontakt koordinatora biće objavljen uskoro.',
    required: 'obavezno', submit: 'Pošalji', sending: 'Šaljem…',
    consent: 'Slažem se da se moji podaci obrađuju radi pronalaženja smeštaja, kako je opisano u',
    consent_link: 'obaveštenju o privatnosti',
    form_errors: 'Proverite označena polja.',
    err_required: 'Ovo polje je obavezno.', err_too_long: 'Tekst je predugačak.', err_not_integer: 'Upišite ceo broj.',
    err_out_of_range: 'Broj nije u dozvoljenom opsegu.', err_bad_date: 'Neispravan datum.', err_bad_option: 'Izaberite jednu od ponuđenih opcija.',
    err_bad_phone: 'Upišite broj telefona, npr. 064 123 4567.', err_bad_email: 'Neispravna e-mail adresa.',
    err_contains_contact: 'U ovo polje ne upisujte telefon, e-mail ili link.', err_date_order: 'Ovaj datum je pre početnog datuma.',
    err_rate_limited: 'Trenutno stiže previše prijava. Sačekajte minut i pokušajte ponovo.',
    err_rate_limited_ip: 'Sa ove adrese je poslato previše prijava. Pokušajte ponovo kasnije ili se javite koordinatoru.',
    err_server: 'Server je odbio podatke. Proverite polja i pokušajte ponovo.',
    err_network: 'Slanje nije uspelo (veza?). Vaši podaci su i dalje u formularu — pokušajte ponovo.',
    yes: 'da', no: 'ne', people: 'osoba', any: 'Sve', filters: 'Filteri', search: 'Mesto…', min_capacity: 'Najmanje osoba',
    no_results: 'Trenutno nema objavljenih ponuda koje odgovaraju filterima.', ref: 'Br.',
    want_this: 'Želim ovaj smeštaj', list_note: 'Kontakt domaćina nije javan radi bezbednosti. Pošaljite zahtev i koordinator će vas povezati.',
    count: 'Prikazano: {n}',
    demo: 'DEMO REŽIM: baza nije povezana, podaci ostaju samo u ovom pregledaču.',
    admin_title: 'Koordinatori', email: 'E-mail', password: 'Lozinka', login: 'Prijava', logout: 'Odjava',
    login_failed: 'Prijava nije uspela. Proverite e-mail i lozinku.', not_admin: 'Ovaj nalog nije na listi koordinatora.',
    st_pending: 'Na čekanju', st_approved: 'Objavljeno', st_approved_unlisted: 'Provereno', act_approve_unlisted: 'Označi provereno', st_rejected: 'Odbijeno', st_matched: 'Povezano', st_closed: 'Zatvoreno', st_all: 'Sve',
    act_approve: 'Objavi', act_reject: 'Odbij', act_matched: 'Povezano', act_close: 'Zatvori', act_reopen: 'Vrati na čekanje', act_delete: 'Obriši',
    confirm_delete: 'Trajno obrisati ovaj unos?', export: 'Preuzmi CSV', refresh: 'Osveži', place_all: 'Sva mesta', place_none: 'Bez mesta', place_search: 'Pretraži mesto…', matches: 'Povezivanja',
    admin_note: 'Interna beleška', save: 'Sačuvaj', saved: 'Sačuvano.', err_not_saved: 'Nije sačuvano. Osvežite stranicu, proverite da ste prijavljeni i pokušajte ponovo.',
    match_with: 'Poveži sa ponudom br.', match_note: 'Beleška (npr. ko je koga pozvao)', match_save: 'Poveži',
    match_done: 'Povezano. Oba unosa su označena kao „Povezano“.', match_missing: 'Upišite broj ponude.',
    sug_title: 'Moguće ponude', sug_none: 'Nijedna ponuda trenutno ne ispunjava uslove (broj mesta, deca, ljubimci, pristupačnost, datum).',
    sug_unchecked: 'nije provereno', sug_places: 'mesta: {n}', sug_wanted: 'traže: {a}', sug_from: 'slobodno od {d}',
    sug_until: 'do {d}', sug_late: 'kasni {n} d.', sug_in_time: 'na vreme',
    sug_pairs_title: 'Zajedno sa još jednom porodicom (obe su rekle da mogu da dele)',
    sug_pair: 'sa zahtevom br. {id} (članova: {n})', sug_link_pair: 'Poveži obe porodice',
    sug_confirm: 'Da li ste telefonom proverili sa domaćinom i sa porodicom? Ponuda br. {offer} i ovaj zahtev biće označeni kao „Povezano“.',
    sug_confirm_pair: 'Da li ste telefonom proverili sa domaćinom i sa OBE porodice (br. {a} i br. {b})? Ponuda br. {offer} i oba zahteva biće označeni kao „Povezano“.',
    match_done_pair: 'Povezano. Ponuda i oba zahteva su označeni kao „Povezano“.', match_manual: 'Ili ručno:',
    received: 'Primljeno',
  },
  en: {
    nav_info: 'Information', nav_safety: 'Safety', nav_privacy: 'Privacy', nav_admin: 'Coordinators',
    loading: 'Loading…', back: '← Back to start',
    unofficial: 'This is a citizens’ volunteer initiative, not an official service of the state, the municipality or the Red Cross.',
    contacts_title: 'Important phone numbers', unverified: 'being verified', updated: 'Updated',
    links_title: 'Useful links', more_info: 'More information and reception centres →',
    coordinator_title: 'Coordinator', coordinator_missing: 'The coordinator’s contact will be published soon.',
    required: 'required', submit: 'Send', sending: 'Sending…',
    consent: 'I agree that my data is processed to find accommodation, as described in the',
    consent_link: 'privacy notice',
    form_errors: 'Please check the marked fields.',
    err_required: 'This field is required.', err_too_long: 'The text is too long.', err_not_integer: 'Enter a whole number.',
    err_out_of_range: 'The number is out of range.', err_bad_date: 'Invalid date.', err_bad_option: 'Choose one of the options.',
    err_bad_phone: 'Enter a phone number, e.g. +381 64 123 4567.', err_bad_email: 'Invalid e-mail address.',
    err_contains_contact: 'Do not put a phone, e-mail or link in this field.', err_date_order: 'This date is before the start date.',
    err_rate_limited: 'Too many submissions right now. Wait a minute and try again.',
    err_rate_limited_ip: 'Too many submissions from this address. Try again later or contact the coordinator.',
    err_server: 'The server rejected the data. Check the fields and try again.',
    err_network: 'Sending failed (connection?). Your data is still in the form — try again.',
    yes: 'yes', no: 'no', people: 'people', any: 'All', filters: 'Filters', search: 'Place…', min_capacity: 'At least people',
    no_results: 'No published offers match the filters right now.', ref: 'No.',
    want_this: 'I want this place', list_note: 'Hosts’ contacts are not public, for safety. Send a request and a coordinator will connect you.',
    count: 'Showing: {n}',
    demo: 'DEMO MODE: no database connected, data stays only in this browser.',
    admin_title: 'Coordinators', email: 'E-mail', password: 'Password', login: 'Log in', logout: 'Log out',
    login_failed: 'Login failed. Check e-mail and password.', not_admin: 'This account is not on the coordinator list.',
    st_pending: 'Pending', st_approved: 'Published', st_approved_unlisted: 'Checked', act_approve_unlisted: 'Mark checked', st_rejected: 'Rejected', st_matched: 'Matched', st_closed: 'Closed', st_all: 'All',
    act_approve: 'Publish', act_reject: 'Reject', act_matched: 'Matched', act_close: 'Close', act_reopen: 'Back to pending', act_delete: 'Delete',
    confirm_delete: 'Permanently delete this entry?', export: 'Download CSV', refresh: 'Refresh', place_all: 'All places', place_none: 'No place', place_search: 'Search place…', matches: 'Matches',
    admin_note: 'Internal note', save: 'Save', saved: 'Saved.', err_not_saved: 'Not saved. Reload the page, check that you are logged in, and try again.',
    match_with: 'Match with offer no.', match_note: 'Note (e.g. who called whom)', match_save: 'Match',
    match_done: 'Matched. Both entries are marked “Matched”.', match_missing: 'Enter an offer number.',
    sug_title: 'Possible offers', sug_none: 'No offer meets the conditions right now (places, children, pets, accessibility, date).',
    sug_unchecked: 'not checked yet', sug_places: 'places: {n}', sug_wanted: 'wanted: {a}', sug_from: 'free from {d}',
    sug_until: 'until {d}', sug_late: '{n} d. late', sug_in_time: 'in time',
    sug_pairs_title: 'Together with another family (both said they can share)',
    sug_pair: 'with request no. {id} (household: {n})', sug_link_pair: 'Match both families',
    sug_confirm: 'Have you checked by phone with the host and the family? Offer no. {offer} and this request will be marked “Matched”.',
    sug_confirm_pair: 'Have you checked by phone with the host and BOTH families (no. {a} and no. {b})? Offer no. {offer} and both requests will be marked “Matched”.',
    match_done_pair: 'Matched. The offer and both requests are marked “Matched”.', match_manual: 'Or by hand:',
    received: 'Received',
  },
};

export function t(key, vars = {}) {
  const s = UI[base()][key] ?? UI.sr[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

// Picks the right language from a {sr, en} object (or returns a plain string as-is).
export function L(obj) {
  if (obj === null || obj === undefined) return '';
  if (typeof obj !== 'object') return String(obj);
  return obj[base()] ?? obj.sr ?? '';
}

// When Cyrillic is selected, transliterate every visible text node and placeholder under root.
// Elements marked data-latin (phones, e-mails, URLs) are skipped.
export function applyScript(root) {
  if (state.lang !== 'sr-Cyrl') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('[data-latin],script,style,textarea') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) n.nodeValue = toCyrillic(n.nodeValue);
  root.querySelectorAll('[placeholder]').forEach((el) => { el.placeholder = toCyrillic(el.placeholder); });
}

export function langAttr() { return state.lang === 'en' ? 'en' : state.lang === 'sr-Cyrl' ? 'sr-Cyrl' : 'sr-Latn'; }
