# LOLER Portal — design → build handover (v0.1)

Companion to `LOLER Portal Design.html`. Read with spec Part B. This lists what design has fixed, and what **build should own directly** (cheaper to generate in code than to draw).

## 1. Use these files as-is
| File | Use |
|---|---|
| `tokens.css` | Drop into the Next.js app as global CSS variables. Map shadcn/ui theme vars onto these (`--primary` → `--accent`, etc.). |
| `tokens.json` | Same values, for Tailwind config / certificate + email templates. Single source — don't retype. |
| `ui.css` | Reference implementation of pill, button, field, table, sync indicator. Port to components; keep class semantics. |

Status colours are **platform-fixed**: do not expose them to white-label overrides. Tenant overrides = `[data-tenant]` block, values only.

## 2. Designed (build to match)
- Public page: 4 statuses + dead token + request form. OUT OF SERVICE is the only inverted state.
- Examiner flow: round → scan → confirm → form → result → photo → sign → queue. Persistent dark asset strip on every exam step.
- Admin asset register (compact density, bulk bar, keyboard hints).
- Customer: magic-link sent, asset list, asset detail.
- QR label tile (63.5×38.1mm), certificate page 1.

## 3. Build owns these — don't wait for design
Compose from existing tokens/components; follow the patterns shown.
1. **State matrix (Ch.6)** — skeletons, empty-first-use, empty-filtered, recoverable error, 404-not-403 copy, expired session/link. Use one `<EmptyState>`, `<InlineError>`, `<Skeleton>` each; copy rules: plain English, one action, no codes.
2. **Remaining admin screens** — asset detail tabs, due board, certificate register, customers & users, bulk import, ingest review queue, label print dialog. All = filter bar + data table + detail panel. Same density tokens.
3. **Customer: certificate download / history pack** — already shown as links on asset detail; no extra screen needed.
4. **Page 2+ of certificate, label sheet layouts (12/24/48-up)** — tile is fixed; the sheet is a CSS grid on A4 print CSS.
5. **Emails (4)** — text-first, one button, sender from org record. Use `tokens.json` colours inline; plain-text twin required.
6. **Narrow/wide reflow** — examiner + customer designed at 390; admin at 1280. Customer at desktop = same column, max-width 640px, centred.
7. **LATER screens** (white-label settings, audit viewer, report a problem) — skip until scheduled.

## 4. Non-negotiables to test (from design side)
- Status never animates; never colour-only. Public status text ≥ 28px, 7:1 contrast.
- Public page renders with JS disabled; `noindex`; only the 7 public fields from a separate query.
- Examiner targets ≥ 48px, primary 56px; nothing destructive adjacent to primary.
- Offline is a calm state (hollow dot, "working normally") — no red banners, no modals.
- Sign & issue button names the asset tag. Offline → "awaiting issue" in queue.
- Photo shows "original → processed" size after downscale.
- Dead-token page must never use any status colour.

## 5. Tagging on site (NFC written as we go) — sprint 1
Screens T1–T7 in the design file. Build requirements:
- **Quick link everywhere:** "Tag" button on Confirm identity, Add asset ("Save & tag"), examiner asset view and admin asset detail (Copy / Open / Share the public URL; `C` shortcut on desk).
- **Both Android and iPhone.** Android: Web NFC (`NDEFReader.write`) in Chrome/PWA. iPhone: Safari cannot write NFC — wrap the same Next.js app in **Capacitor** with a Core NFC plugin (`@capawesome-team/capacitor-nfc` or equivalent). One codebase; a `writeTag(url)` adapter picks Web NFC or the native plugin. Needs Apple Developer account (£79/yr), NFC entitlement, and TestFlight/ad-hoc distribution to examiners (no public App Store listing required — use Apple Business Manager custom app or TestFlight). Safari users get screen I2 (open app / copy link / link QR). Reading tags works on both without the wrapper (iOS opens the URL natively).
- **Offline token pool:** server pre-issues ~200 random public tokens per device; new assets/NFC writes consume locally, confirmed on sync. Tokens never generated client-side.
- **Pre-printed QR rolls** with unassigned tokens; scanning binds label → asset.
- Write NDEF URL record → read back → verify → success. Record UID.
- New table `asset_tags(id, organisation_id, asset_id, kind nfc|qr, uid_or_short_code, written_by, written_at, revoked_at)` with RLS; audit event per write/overwrite.
- Tag already bound to another asset → explicit overwrite confirm (T5), never silent.
- Don't lock tags in pilot. Rotating a link revokes all its tags.

## 5b. Change customer (transfer) — sprint 1
Screens X1–X4. Roles: **admin** (single + bulk, can create customers) and **examiner** (single asset, existing customers only; offline-queued).
- Three change types with different data effects:
  - **New owner** — sold/hired. Write `asset_ownerships` row closing the old period at effective date. Old customer keeps read access to records up to that date; loses access after. Optional "share history" flag gives the new owner read access to earlier inspections.
  - **Correction** — data error. Whole history re-points to the new customer (old customer loses access). Admin only, or examiner with admin approval queue — recommend admin-only.
  - **Moved site** — same customer, `site_id` change only.
- New table `asset_ownerships(id, organisation_id, asset_id, customer_id, site_id, asset_tag, valid_from, valid_to, change_type, share_history bool, changed_by, note)`. `assets.customer_id` = current owner (denormalised for RLS speed).
- **RLS must change:** customer visibility of an inspection = owner *at examined_at* (via asset_ownerships) OR current owner with share_history. Add tests: old owner can't see post-transfer inspections; new owner can't see pre-transfer ones unless shared.
- **Inspections and certificates are never updated** — they keep `customer_id` as at examination (append-only rule stands). Certificates show owner at time of exam.
- `asset_tag` is unique per customer → clash detection on transfer, suggest the new customer's next free number; old tag kept in ownership history and remains searchable.
- Public page shows current owner immediately after sync. QR/NFC tags unchanged (token belongs to the asset, not the customer).
- Storage keys contain customer id (Ch.14 rule 4): **do not move objects**. Keys reflect the customer at upload; authorisation comes from the DB, not the path.
- Audit event per change with reason + note; examiner changes surface on the admin due board as "changed on site — review".
- Due-reminder emails switch to the new owner from the effective date.

## 6. Decided for sprint 1 (Larkin, 15 Dec 2026)
- "Due soon" = within 30 days.
- Examiner can sign offline; certificate issues on sync ("awaiting issue" in queue).
- Public record requests route to the equipment owner.
- Certificate template sign-off: Larkin (regulated doc).

## 7. Still open
- Brand assets (logo SVG, colour, typeface) → replace placeholder `--accent` and font.
- Examiners may change customer only as "New owner"/"Moved site", with Correction admin-only? (Designed that way — confirm.)
