# PLAYBOOK — from "disaster happened" to a working site

Each step says who does it: **[you]** = by hand in a browser, **[Claude]** = ask Claude Code in this folder.

## 0. First 15 minutes — before building anything

1. **[Claude]** "Search what is already running for <disaster>: official channels, Red Cross, volunteer sites."
   Do not duplicate a working effort — link to it instead (Barič: pomoczabaric.com already maps donations).
2. **[you]** Decide the **one** need the site serves first (housing? transport? volunteers?). One need done well
   beats five done badly.
3. **[you]** If you can, call the local Red Cross / municipality: "I am setting up a site for X, can I forward
   offers to you?" A working site is your introduction.

## 1. Create the site

**[Claude]** "Create a new fast_build site for <disaster> with modules <…>." (runs `tools/new-site.mjs`)

Then fill in `sites/<slug>/site.config.json`:

| Key | What to write |
|---|---|
| `title`, `tagline` | Neutral. **Never** a name or logo that looks like a government or Red Cross site. |
| `controller` | Who is legally responsible for the data — your full name (or the organisation's). Required by the data-protection law. |
| `coordinator.email` | A **separate** address for the site (e.g. a new Gmail) — not your personal one. Appears publicly. |
| `coordinator.phone` | Optional. Only a number you can answer. |
| `contacts` | Phone numbers. `"verified": false` shows "proverava se" until you have checked the number yourself. |
| `links` | Official sources and other useful volunteer sites. |
| `retentionUntil` | Date after which all data is deleted (put it in your calendar). |

And `sites/<slug>/content/info.sr.md` + `info.en.md`: **only facts with a source and a date.**

## 2. Database (Supabase) — once per site, about 10 minutes

**[you]**, step by step. (Do not copy the schema to the clipboard before step 3: copying the generated password in
step 2 overwrites it, and pasting the password into the SQL Editor gives "ERROR: 42601".)

1. Open **https://supabase.com/dashboard** → click **"Sign in with GitHub"** (or create an account).
2. Click the green **"New project"** button.
   - *Organization*: the default one is fine.
   - *Project name*: the site slug, e.g. `smestaj-baric`.
   - *Database password*: click **"Generate a password"**, then **"Copy"**, and save it in your password manager.
     (Claude does not need it.)
   - *Region*: choose **"Central EU (Frankfurt)"** — keeps the data in the EU.
   - Click **"Create new project"**. Wait 1–2 minutes until the dashboard appears.
3. Save the password in your password manager **now**. Then **[Claude]**: "Copy the schema for <slug> to my
   clipboard." (runs `tools/build.mjs <slug>`, then `pbcopy < sites/<slug>/schema.sql`). In the left sidebar click
   **"SQL Editor"** (icon `>_`).
4. Click in the big empty text area, press **Cmd+V** (pastes the schema Claude copied), then click **"Run"**
   (bottom right, or Cmd+Enter).
   - If a box warns about "destructive operations", click **"Run this query"** — the drops only refresh rules.
   - Expected result at the bottom: **"Success. No rows returned"**.
5. Create your coordinator login: left sidebar → **"Authentication"** → **"Users"** → button **"Add user"** →
   **"Create new user"**.
   - Email: the address you will log in with. Password: a strong one (save it).
   - Leave **"Auto Confirm User?"** ticked. Click **"Create user"**.
6. Make that login a coordinator: **"SQL Editor"** → **"+"** (new query) → paste this, put your e-mail between the
   quotes, click **"Run"**:
   ```sql
   insert into public.admins (email) values ('your-login-email@example.com');
   ```
7. Stop strangers from creating accounts: **"Authentication"** → **"Sign In / Providers"** (or "Providers") →
   switch **off** "Allow new users to sign up" → **"Save"**.
8. Get the two values Claude needs: click the **"Connect"** button at the top of the project page (or
   Project Settings ⚙ → **"API Keys"** / **"Data API"**).
   - Copy the **Project URL** (looks like `https://abcdefgh.supabase.co`).
   - Copy the **anon public** key (long text starting with `eyJ…`) — or the **publishable** key (`sb_publishable_…`)
     if that is what you see. **Never** copy the `service_role` / secret key.
   - Paste both to Claude: "URL: … key: …". (These two are public by design; the database rules protect the data.)

**[Claude]** puts them into `site.config.json`, rebuilds, tests submitting and reading against the real database.

### E-mail alerts on every new offer/request (10 minutes, strongly recommended)

Needs `"alerts"` in the site config (recipient = the site's own Gmail). The e-mail carries only the entry number and
short public fields — never names, phones, addresses or free text.

1. **[you]** Log in to the site's Gmail in the browser, open **https://resend.com/signup** → **"Continue with
   Google"** → choose the site's Gmail. Skip any "add a domain" step.
2. **[you]** The welcome page already shows a generated key under **"Add an API key"**. Optionally click
   **"Send email"** (a test to the same Gmail). Click the **copy icon** (two squares, not the eye) next to the key.
3. **[you]** Immediately, in Supabase → SQL Editor (new tab), type and run — pasting the key in place of KEY:
   `select vault.create_secret('KEY', 'resend_api_key');` → one row with an id. Never send the key to Claude.
4. **[Claude]** copies `sites/<slug>/alerts.sql` to the clipboard (only now, so copying the key cannot overwrite it).
5. **[you]** New SQL tab → Cmd+V → Run → "Success. No rows returned".
6. **[you]** Submit a TEST offer on the site, check the e-mail arrives (also Spam), delete the test offer.

Free Resend plan: 100 e-mails/day. Sending from `onboarding@resend.dev` only works to the Resend account's own address —
which is exactly the alert recipient, so no domain setup is needed.

### Daily summary e-mail (5 minutes, after the alerts)

Needs `"digestUtcHour"` in `"alerts"` (e.g. `8` = 9:00 Belgrade in winter, 10:00 in summer). Every morning one
e-mail lists:
- how many entries wait in each form, and for how long;
- placements made 3 days earlier, so you call and check on the family;
- a backup reminder;
- the data-deletion date, once it is within 30 days.

**It is sent even on a quiet day, so a missing e-mail means something is broken.** Like the alerts, it carries only
counts and entry numbers.

1. **[you]** Supabase → **Integrations** → **Cron** → enable it (if it offers a button; if it says already enabled,
   go on).
2. **[Claude]** copies `sites/<slug>/digest.sql` to the clipboard.
3. **[you]** New SQL tab → Cmd+V → Run → "Success".
4. **[you]** Test it now instead of waiting for the morning: new SQL tab → `select public.fb_daily_digest();` → Run.
   The e-mail "Dnevni pregled …" should arrive within a minute (also check Spam).

## 3. Publish

**[Claude]** "Deploy <slug> to GitHub Pages as repo <name>." (runs `tools/deploy-gh.sh` — it refuses a site without
a database). The address will be `https://<your-github-name>.github.io/<repo>/`.
Alternative without GitHub: drag the `dist/<slug>` folder onto **https://app.netlify.com/drop**.

**Own domain (strongly recommended — people dictate and print the address):** pick a name without dashes and
diacritics (`smestajbaric.com`, not `smeštaj-barič.com`). **[you]** buy it at any registrar; in the registrar's DNS
settings delete any existing `A`/`AAAA`/`CNAME` records for `@` and `www` (often "parking" records), then add:

| Type | Host / Name | Value |
|---|---|---|
| A | @ | 185.199.108.153 |
| A | @ | 185.199.109.153 |
| A | @ | 185.199.110.153 |
| A | @ | 185.199.111.153 |
| CNAME | www | `<github-name>.github.io` |

**Loopia (.rs):** the DNS editor is locked until you buy the **LoopiaDNS** upgrade (59 RSD/month as of Dec 2026).
Domain settings → Konfiguracija → "DNS" → "ovde" → **"Nadogradnja na LoopiaDNS"** — skip every hosting package.
Do not choose "Prosleđivanje": visitors would land on the long github.io address, likely with an HTTPS error.

**[Claude]** sets `"domain": "<name>"` in the site config and re-runs the deploy. HTTPS starts working minutes to an
hour after the DNS records are visible; re-run the deploy once more to enforce it.
**If there is no certificate after ~30 minutes** although `dig smestajbaric.rs` and `dig www.smestajbaric.rs` show the
right records at *both* registrar name servers: GitHub checked too early and does not retry. **[Claude]** removes and
re-adds the domain (`gh api -X PUT repos/<owner>/<repo>/pages` with `cname` null, then the name) — the certificate
was approved within seconds that way for smestajbaric.rs (2026-12-13).

Then **[you]**: open the address on your phone, submit a test offer, log in at `…/#/admin`, find it under
"Na čekanju", then delete the test entry. (If a module has a public list, also approve the test entry and check the
list shows no name/phone/address.)

## 4. Running it — every day

- Open `…/#/admin` at least morning, noon and evening. Housing offers are **never public**: matching happens only
  through you. When you have checked an offer by phone, click **"Označi provereno"** so you can tell checked offers
  from unchecked ones. (In a module with a public list, the same button is called **"Objavi"** and publishes it.)
- **Before marking an offer as checked, call the host.** Checklist:
  - Is the address real and does the description match? Who else lives there?
  - For how long, and what costs (should be none or utilities only)?
  - Explain the rules: no keeping guests' documents, no work or favours in exchange, the coordinator stays in touch.
  - **Red flags — reject:** wants only young women / only children; asks for documents or money; offers housing in
    exchange for work; vague about the address; will not talk on the phone; the same phone appears with many offers.
- **Requests** (people who need housing) are never public. Each waiting request card shows **"Moguće ponude"**:
  offers that are open (checked or still unchecked) and have enough places, and that allow children, pets or
  accessibility where the family needs it, and that do not end before the family needs them. The place and the date
  gap are shown, not judged — the area is free text, so you decide whether "Višnjica" works for a family from Barič.
  An offer marked **"nije provereno"** has not been phoned yet: call the host first (checklist above).
  Call the family and the host, then click **"Poveži"** next to the offer (it asks you to confirm), or type the offer
  number into **"Ili ručno: Poveži sa ponudom br."**. Both rows become "Povezano" and the match is logged.
- **Two families sharing one place**: only families that ticked "Možemo da delimo smeštaj sa još jednom porodicom"
  are paired, under "Zajedno sa još jednom porodicom". A tick means "we are open to it", not "yes": before
  **"Poveži obe porodice"**, phone **both families and the host** and get a yes from each, for this place and these
  people. Requests sent before the question was added (13.12.) never saw it — the box shows them as not sharing;
  ask by phone. Both requests and the offer become "Povezano"; two matches are logged.
- **Agreed by phone despite the form** (the host accepts the pet after all, a family that did not tick sharing now
  agrees, a family of 4 takes a place for 3): the suggestions only filter what is shown, they never block a match.
  Type the offer number into **"Ili ručno"** and click **"Poveži"**; for two families sharing, do it in each
  family's card with the same offer number. **Write what was agreed, with whom and when, in the note field before
  clicking** (e.g. "domaćin pristao na psa, telefonom 14.12.") — the form answers themselves cannot be changed, so
  the note is the only record that the exception was agreed.
- After any match: give each side only the other's name and phone. The family also gets the address (or a map
  link, see below) once the host has agreed. Nothing else is passed on.
- An offer with spare capacity can be made available again from "Povezano" with **"Označi provereno"**.
- Once a family is matched, you can send them the host's location as a map link by SMS or Viber, after the host has
  agreed. The site has no feature for this on purpose.
- **"Preuzmi CSV"** gives a spreadsheet you can hand to the Red Cross or municipality.
- If someone reports abuse: set the offer to **"Odbij"**, write why in "Interna beleška", and if it is a crime, call 192.

### Daily backup (Supabase's free plan keeps no backups)

The database is the only record of who was placed where. Every day, ideally when the morning summary arrives:
1. Admin page → on **each tab**, including **"Povezivanja"**, click **"Preuzmi CSV"**.
2. Move the files into an **encrypted** place, never the plain Downloads folder. These files hold names and phone
   numbers of displaced people. On a Mac, do this once:
   - Open **Disk Utility** → **File → New Image → Blank Image**.
   - Name it e.g. `rezerva`, size 100 MB, **Encryption: 128-bit AES**, choose a strong password.
   - Double-click the image to open it, and drop the CSVs in it.
3. Keep only the last ~7 days and delete older copies. Every copy is personal data that the privacy notice promises
   to delete by the deletion date (section 6).

### The morning summary did not arrive

Check Spam first, then:
1. **Open the site.** If forms give errors, Supabase may have **paused** the project: the free plan pauses after
   about a week of low activity. Supabase dashboard → the project shows "Paused" → **Restore**.
2. **Resend dashboard → Logs / Usage.** Has the 100-a-day quota run out, or was the key revoked?
3. **Supabase → Integrations → Cron → `fb_daily_digest` → run history.** Does it show an error?
4. Then tell the developer what you saw.

### Spam flood (an e-mail "Neuobičajena aktivnost" arrived, or the admin queue is full of junk)

The built-in protections: each address may send 5 submissions per 10 minutes and 20 per day, each form takes at most 20
per minute in total, and after 10 alerts in an hour the e-mails pause for the rest of that hour. Spam is never
published: nothing pending is visible to the public. So nothing is urgent. Clean up like this:

1. In the admin page, note when the junk **started** and **stopped**. Use the time shown on the cards.
2. Supabase → **SQL Editor** → **New query**. Paste this, put in your times, and click **Run**. It only **counts**
   and deletes nothing:
   ```sql
   select * from public.fb_flood_cleanup('2026-12-14 10:00 Europe/Belgrade', '2026-12-14 11:00 Europe/Belgrade');
   ```
3. **Check the counts.** If they look right, run the same line again with `, really => true` added before the
   closing bracket:
   ```sql
   select * from public.fb_flood_cleanup('2026-12-14 10:00 Europe/Belgrade', '2026-12-14 11:00 Europe/Belgrade', really => true);
   ```
   Only **pending** rows in that window are deleted. Anything already checked/published, matched or closed is never touched.
   A real person who submitted during the flood is deleted too, so tighten the window if you can.
4. If it keeps happening, tell the developer: the next defence is a CAPTCHA (it was left out on purpose, because it
   puts off older and stressed users).

## 5. Something nobody predicted — a new kind of form

**[Claude]** "Add a module for <need>: fields …; public: …; moderated: yes/no." Claude writes
`modules/<id>.json`, and the form, public list (if any), admin view and database rules all come from that file. Then rebuild,
paste the new `schema.sql` into the SQL Editor again (it is safe to re-run), and redeploy.

Field types: `text`, `textarea`, `integer` (with `min`/`max`), `date` (with `notBefore`), `select` (`options`),
`boolean`, `phone`, `email`. Per module: `publicList` (`true` shows approved rows to everyone; housing offers are `false`, because
matching goes through the coordinator and a public list helps impostors and discourages people when it is empty),
`publicCount` (the home page shows how many rows are open — a number from a database function, never a row; used for
housing requests: "Smeštaj trenutno traži 2 porodice", which tells hosts the need is real without describing anyone).
Per field: `required`, `public` (shown only if the module has `publicList: true`), `noContact` (required for public
free text),
`filter` (`search` / `select` / `min` / `check`), `label` and `help` as `{ "sr": …, "en": … }`. Write Serbian in Latin
script only — Cyrillic is generated automatically.

## 6. Closing down

1. Remove the forms from `home` in the config, add a closing note to `info.sr.md`, rebuild, redeploy.
2. On the `retentionUntil` date: SQL Editor → `select public.fb_purge(0);` (deletes everything), then delete the
   Supabase project (Project Settings → General → Delete project) and the GitHub repo.
   Also delete every CSV backup (the encrypted image from "Daily backup") and the alert/summary e-mails in the site's
   Gmail.
3. Cancel paid extras (e.g. LoopiaDNS) and decide whether to renew the domain — an expired domain can be bought by
   someone else and used to impersonate the site, so consider keeping it a year longer with a "closed" notice.
