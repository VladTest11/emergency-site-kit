// Suggestions for the coordinator: which offers could fit a waiting request. A pure function over rows the admin page
// already holds, so it can be unit-tested and exposes nothing new. It only SUGGESTS: the coordinator still phones
// both sides before linking them (PLAYBOOK).
//
// The field names come from config.matching.suggest, so another kind of need (transport, volunteers…) can reuse this
// with its own fields. Example (housing):
//   "suggest": {
//     "size":     ["household_size", "capacity"],            request needs <= offer has
//     "requires": [["children", "children_ok"], ...],        request has it (true or > 0) → offer must allow it
//     "need":     "needed_from",                             request date
//     "from":     "available_from", "until": "available_until",   offer dates
//     "area":     ["preferred_area", "area"],                shown side by side, never compared (free text)
//     "share":    "share_ok"                                 two requests that both said yes may share one offer
//   }
//
// Hard rules (an offer that breaks one is not shown): offer not rejected/closed/matched, enough room, every
// "requires" pair, and the offer must not end before the family needs it. Everything else is shown, not judged.

const OPEN_OFFER = new Set(['approved', 'pending']);
const DAY = 86400000;

const has = (v) => v === true || (typeof v === 'number' && v > 0);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const day = (v) => (v ? Date.parse(`${String(v).slice(0, 10)}T00:00:00Z`) : null);

// days from the date the family needs a place to the date the offer starts; > 0 means the family would wait
export function gapDays(needed, from) {
  const a = day(needed); const b = day(from);
  return a === null || b === null ? null : Math.round((b - a) / DAY);
}

function fits(rule, offer, requests) {
  if (!OPEN_OFFER.has(offer.status)) return false;
  const [needKey, hasKey] = rule.size;
  const room = num(offer[hasKey]);
  const total = requests.reduce((n, r) => n + (num(r[needKey]) ?? 1), 0);
  if (room !== null && total > room) return false;
  for (const [need, ok] of rule.requires ?? []) {
    if (requests.some((r) => has(r[need])) && !offer[ok]) return false;
  }
  const until = day(offer[rule.until]);
  if (until !== null && requests.some((r) => day(r[rule.need]) !== null && until < day(r[rule.need]))) return false;
  return true;
}

function entry(rule, offer, request, extra = {}) {
  const room = num(offer[rule.size[1]]);
  return {
    offer,
    ...extra,
    checked: offer.status === 'approved',
    gap: gapDays(request[rule.need], offer[rule.from]),
    spare: room === null ? null : room - (num(request[rule.size[0]]) ?? 1) - (extra.partner ? (num(extra.partner[rule.size[0]]) ?? 1) : 0),
  };
}

// checked offers first; then the one that is free soonest (waiting days, 0 if already free); then the least empty room
function order(a, b) {
  return (b.checked - a.checked)
    || (Math.max(a.gap ?? 0, 0) - Math.max(b.gap ?? 0, 0))
    || ((a.spare ?? 0) - (b.spare ?? 0))
    || (a.offer.id - b.offer.id);
}

/**
 * @param rule      config.matching.suggest
 * @param request   the waiting request
 * @param offers    all offer rows (any status; closed/rejected/matched ones are skipped)
 * @param requests  all request rows (for sharing partners; only other pending ones that said yes are used)
 * @returns {{ singles: object[], pairs: object[] }}
 */
export function suggest(rule, request, offers, requests = []) {
  const singles = offers.filter((o) => fits(rule, o, [request])).map((o) => entry(rule, o, request)).sort(order);
  const pairs = [];
  if (rule.share && request[rule.share] === true) {
    const partners = requests.filter((p) => p.id !== request.id && p.status === 'pending' && p[rule.share] === true);
    for (const partner of partners) {
      for (const o of offers) if (fits(rule, o, [request, partner])) pairs.push(entry(rule, o, request, { partner }));
    }
    pairs.sort(order);
  }
  return { singles, pairs };
}
