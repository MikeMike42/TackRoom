# Tack Room

A small, shared back-office for a horse-lesson business: waivers, contracts (lesson packages and horse leases), offerings, email/text/YouTube scripts, and homework & worksheets. Built with React + Vite + TypeScript on the front, Supabase (Postgres, Storage, Auth) behind it, deployed as a static site on Netlify.

## What's inside

| Area | What it holds |
| --- | --- |
| **Overview** | Documents expiring in the next 30 days, documents awaiting signature, recent activity |
| **Waivers** | Liability / photo / medical / minor-consent waivers per rider, with status, signed and expiry dates, and the signed PDF attached |
| **Contracts** | Lesson-package agreements (linked to an offering) and horse leases (linked to a horse), with status, dates, amount, billing, key terms, and the signed PDF |
| **Offerings** | Lesson package levels, private/group lessons, workshops, clinics, camps: price, lessons included, lesson length, validity, description |
| **Scripts** | Email, text and YouTube scripts with a one-click **Copy**. Write `{{first_name}}`-style placeholders and they're highlighted |
| **Homework** | Homework, worksheets, reading and quizzes per course, written in Markdown (with a live preview) and/or attached as a PDF |
| **Riders / Horses** | The people and horses the documents link to |

Every table is live: when one instructor edits a record, everyone else's screen updates.

Everything is driven by `src/lib/modules.ts`. To add a field, add a column to the table and one line to the module's `fields` array; the list, filters, and form pick it up.

## Setup (about 15 minutes)

### 1. Create the Supabase project

1. Go to [supabase.com](https://supabase.com), create a project, and pick a region near you.
2. Open **SQL Editor → New query**, paste the contents of `supabase/schema.sql`, and run it. It creates the tables, row-level-security policies, audit triggers, the private `documents` storage bucket, and enables live updates.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.

### 2. Create staff accounts

Sign-ups are closed; the owner creates accounts.

1. **Authentication → Providers → Email**: leave Email enabled. You can turn off "Confirm email" so new accounts work immediately.
2. **Authentication → Users → Add user → Create new user**: enter the email and a starting password. A `profiles` row is created automatically.
3. Optionally in **Table Editor → profiles**, set `full_name`, and set `role` to `owner` for the business owner.

Staff can use "Forgot your password?" on the login screen to set their own password. (For that email to work, set the Site URL under **Authentication → URL Configuration** to your Netlify URL.)

### 3. Run locally

```bash
npm install
cp .env.example .env.local   # then paste the URL and anon key
npm run dev
```

### 4. Deploy on Netlify

1. Push this folder to a GitHub repo.
2. In Netlify: **Add new site → Import an existing project**, pick the repo. `netlify.toml` already sets the build command (`npm run build`) and publish directory (`dist`) and adds the SPA redirect.
3. **Site configuration → Environment variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. Deploy. If the site loads with an "Almost there" screen, the variables aren't set for that build; add them and trigger a new deploy.
5. Back in Supabase, **Authentication → URL Configuration**: set Site URL to your Netlify URL so password-reset links point at the live site.

## E-signatures for waivers

Replaces WaiverForever. Staff write **waiver templates** (Waivers → Templates), create a waiver for a rider, and click **Send for signature**. The rider gets an email with a private link to `/sign/<token>`, reads the text, types their name, draws a signature (plus a parent/guardian name and signature if under 18), ticks the e-sign consent, and submits. The waiver flips to **Signed** live, and **Signed PDF** on the waiver row builds a PDF with the exact text they agreed to, their signature image(s), and an audit block (sent/signed timestamps, consent sentence, device, document ID).

Security: the signing page uses the public anon key but can only call two database functions keyed on a 64-character random token (single use, 14-day expiry). It cannot read any table. Signature PNGs go into a `signatures/<token>/` folder in the private bucket, write-only for anonymous users.

### One-time setup

1. **Database**: run `supabase/migrations/002_esign.sql` in the SQL Editor.
2. **Email provider**: create a free account at [resend.com](https://resend.com) (3,000 emails/month). Add and verify your domain, or use `onboarding@resend.dev` as the sender while testing (it can only send to your own address). Copy an API key.
3. **Deploy the Edge Function** (needs the [Supabase CLI](https://supabase.com/docs/guides/cli), `npm i -g supabase`):
   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   supabase secrets set RESEND_API_KEY=re_xxx \
     FROM_EMAIL="Your Barn <waivers@yourdomain.com>" \
     APP_URL=https://your-site.netlify.app \
     BUSINESS_NAME="Your Barn"
   supabase functions deploy send-waiver
   ```
   For local testing set `APP_URL=http://localhost:5173` first, then change it to the Netlify URL and redeploy once live.
4. Write at least one template under **Waivers → Templates**, then create a waiver, pick the template, and send it to yourself to try the flow end to end.

## Lessons, progress and the calendar

- **Offerings** keep the order you give them (up/down arrows on each card; new ones go to the bottom).
- **Lessons**: on any lesson-package card, **Lessons** opens the list of named sessions in that package (reorderable, with descriptions).
- **Contract progress**: lesson-package contracts show "4 of 10 done"; click it for the checklist with dates, mark lessons done by hand, or undo.
- **Calendar**: paste the Google Calendar *secret iCal address* on the Calendar page. The `sync-calendar` function pulls 60 days back / 60 ahead (repeating events included), and matches each event to a rider whose name, or one of their "Also appears on the calendar as" aliases, is in the title. Unmatched events can be assigned once; the alias then matches them next time.
- **Dashboard → Log lessons**: every finished event with a rider shows a card: pick the contract (automatic when there's one), pick the lesson (defaults to the next not-yet-done lesson), **Log lesson** or **Skip**. Events that aren't lessons (vet, farrier) get "Not a lesson". A dedicated lessons calendar keeps this tidy.

### Setup

1. Run `supabase/migrations/003_lessons_calendar.sql` in the SQL Editor.
2. Deploy the sync function: `supabase functions deploy sync-calendar` (no new secrets).
3. In the app: Calendar → Connect calendar → paste the secret iCal address → Save and sync.

The app syncs when opened if the last sync is older than 15 minutes. For background syncing with the app closed, enable the `pg_cron` and `pg_net` extensions (Database → Extensions) and run:

```sql
select cron.schedule('sync-calendar', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/sync-calendar',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer <service-role-key>"}'::jsonb,
    body := '{}'::jsonb);
$$);
```

## Contracts with e-signature

Contracts work like waivers. Write a **contract template** per type (Contracts → Templates) using fields such as `{{client}}`, `{{package}}`, `{{amount}}`, `{{start}}`, `{{end}}`, `{{horse}}`, `{{lessons}}`, `{{terms}}`, `{{business}}`. A new contract auto-fills its title (year · client · type), end date (start + 365 days), amount (from the package price), billing (one time) and template. **Send for signature** fills the template, emails one link, and pairs a liability waiver if the rider has no current signed one: the client signs the contract, then the waiver, in one sitting. **Signed PDF** builds the document with signature and audit trail.

Setup: run `supabase/migrations/011_contract_esign.sql`, then `supabase functions deploy send-contract` (same secrets as send-waiver). Optionally set `business_name` and `default_waiver_template_id` on the `settings` row.

## Horse care log

Each horse has a **Care log** tab: farrier, deworming, vet, vaccination, dental and other entries with who did it (Me, a provider, or other), cost, notes and attachments. Providers are managed from the log. Predicted next farrier (8–12 weeks) and deworming (6–8 months) show on the horse and on the dashboard. Setup: run `supabase/migrations/010_horse_care.sql`.

## Public booking (`/book`)

Link the website's Schedule button to `https://<your-app>/book`. The rider picks an open time (computed from the weekly hours set under Calendar → Booking & sync settings, minus anything already on the synced Google Calendar), fills in name, email, phone and date of birth (guardian if under 18), then signs the liability waiver. The request appears on the dashboard; **Confirm + add to Google Calendar** opens a pre-filled Google event titled "Name: Lesson" so the next sync matches it. Setup: run `supabase/migrations/012_booking.sql`, set weekly hours on the Calendar page, redeploy `sync-calendar` (it now honors the ignore list).

## Pay and lesson counts

**Pay** (nav) shows each two-week period: *Planned* (hourly rate × planned days/week × hours/day × 2, set under Rate & plan) beside *Actual* (minutes of logged lessons + hours of other work, at the same rate), lesson counts for the period and the year, and a day-by-day list. Other work is added inline (date, hours, what). Lessons are counted from the dashboard **Log lessons** cards, which now record the horse used and the session length, offer **No show**, and can log an **intro lesson** for a rider without a package. Setup: run `supabase/migrations/013_pay_lessons.sql`.

## Security model

- Only signed-in users can read or write anything (RLS policies on every table and on the storage bucket).
- The anon key in the browser is designed to be public; RLS is what protects the data.
- Any staff member has full access to all records. If you later need read-only staff, tighten the policies in `schema.sql` using the `profiles.role` column.
- PDFs live in a **private** bucket and are opened through 10-minute signed URLs.

## Project layout

```
src/
  lib/modules.ts       Module + field definitions (the app's schema)
  lib/api.ts           Supabase queries, uploads, signed URLs
  lib/store.tsx        Loads all tables once, subscribes to live changes
  components/
    RecordsModule.tsx  Generic list (table or cards), search, filters
    RecordForm.tsx     Generic create/edit modal
    fields.tsx         Field editors: text, select, date, money, tags, markdown, file upload
    Dashboard.tsx      Overview page
    Shell.tsx          Navigation, theme toggle, sign-out
supabase/schema.sql    Run once in the Supabase SQL editor
netlify.toml           Build + SPA redirect
```
