# fast_build — emergency websites in under an hour

A kit for putting up a safe, simple, bilingual (Serbian Latin / Cyrillic / English) website within an hour of a
disaster: offering housing, transport, volunteering — or any need nobody predicted, described as a JSON file.

First site: **`sites/baric-2026`** — housing for people displaced by the explosion in Barič (Obrenovac), 12 Dec 2026.

**What to do in an emergency → [PLAYBOOK.md](PLAYBOOK.md).**

## How it fits together

```
modules/*.json      one file per kind of form (fields, labels, which fields are public)  ← the "templates"
sites/<slug>/       one folder per emergency: site.config.json + content/info.*.md
content/*.md        shared pages (safety advice, privacy notice) — a site's own content/ overrides them
engine/             the website itself: plain HTML/CSS/JS, no framework, no build step
tools/              build.mjs, gen-sql.mjs, new-site.mjs, serve.sh, deploy-gh.sh
test/               unit tests, SQL security tests (Docker), headless-Chrome end-to-end test
```

`node tools/build.mjs <slug>` → `dist/<slug>/` (upload anywhere) + `sites/<slug>/schema.sql` (paste into Supabase).

| Command | What it does |
|---|---|
| `node tools/new-site.mjs <slug> "Naslov" "Title" mod1,mod2` | new site from `sites/_template` |
| `tools/serve.sh <slug>` | build and serve on http://localhost:8080 (demo mode if no database) |
| `npm test` | unit tests (validation, transliteration, SQL generator, every config and module) |
| `test/sql/run.sh <slug>` | applies the schema twice to a throwaway Postgres and attacks it as an anonymous visitor |
| `node test/e2e/smoke.mjs` | full volunteer flow in headless Chrome against the running local server |
| `tools/deploy-gh.sh <slug> <repo>` | publish to GitHub Pages (refuses demo-mode sites) |

Available modules: `housing_offer` (moderated, never public: matching only
through the coordinator), `housing_request` (private; the home page shows only how many are waiting), `transport_offer` (public list, moderated), `volunteer` (private).

## Security model — enforced by the database, not the page

- **Visitors** (Supabase `anon` role) can only INSERT the declared form fields. They cannot read, change or delete
  anything, cannot set `status`, and cannot exceed `maxPerMinute` submissions per table (flood trigger).
- **The public** sees only `<table>_public` views: rows with `status = 'approved'`, columns marked `"public": true`.
  Phone/e-mail fields can never be public (the generator refuses). Public free text must have `"noContact": true`,
  which rejects phone numbers, e-mails and links — in the browser *and* in a SQL CHECK.
- **Coordinators** log in with e-mail + password; only addresses listed in `public.admins` get any data.
- Every match between a request and an offer is logged in `public.matches` (who, when, which rows).
- `select public.fb_purge(90);` in the SQL editor deletes everything older than 90 days.
- **E-mail alerts** (`sites/<slug>/alerts.sql`, generated when the config has `"alerts"`): a trigger sends one e-mail
  per submission through Resend via Supabase's pg_net; the key lives in Supabase Vault, never in files. Only the
  entry number and short public fields are e-mailed. An e-mail failure never blocks a submission (tested).
- User data is only ever put into the page as text nodes, never as HTML.
- Supabase's security advisor will flag the `_public` views as "security definer views". That is intentional: it is
  exactly how the public reads approved rows without being able to read the table.

## Why it is built this way (and what was rejected)

- **Mediated matching, hidden host contacts.** Research on the 2022 Ukraine hosting schemes found open
  "offer a room" boards and Facebook groups let traffickers and scammers reach displaced people unrecorded. Vetting
  before placement and recording matches were the recommended safeguards. Cost: someone has to moderate.
- **Plain HTML/JS, no framework.** Loads on cheap phones and bad connections, editable without tooling, deployable
  anywhere. React/Next would add install/build steps that cost minutes during an emergency and nothing at this size.
- **Supabase (Postgres + row-level security).** Privacy rules live in the database where a visitor cannot bypass
  them; SQL is portable. Rejected: Google Forms/Sheets (no field-level privacy, manual moderation), Firebase (less
  auditable rules, harder export), Netlify Forms (no safe public read path).
- **Modules as JSON.** The next emergency will need something we did not foresee. Adding a need means writing one
  JSON file; the form, public list (if the module has one), admin view and database security are generated from it.
- **Password login for coordinators, not magic links.** Supabase's built-in mailer only sends to project members
  and needs redirect-URL setup; a password needs neither.
- **supabase-js vendored** (`engine/vendor/`, v2.120.0, MIT) so the site does not depend on a CDN being reachable.
- **Out of scope on purpose:** missing-person search (police and Red Cross tracing service) and collecting money
  (link to official accounts instead — a volunteer site taking money invites fraud and mistrust).
