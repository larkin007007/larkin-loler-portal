import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { getPublicAsset, hasPublicAssetPhoto, type PublicStatus } from '@/lib/public';
import { STATUS_BANNER } from '@/lib/status';
import { submitRecordRequest } from './actions';
import '../a.css';

/**
 * /a/{token} — the public asset page.
 *
 * Spec Ch.8 calls this "the highest-risk surface in the product". Ch.4:
 * "Zero shell. No header, no footer, no cookie banner beyond analytics, no
 * navigation. A safety status card and nothing competitive."
 *
 * This is a SERVER component that requires no JavaScript to render the status
 * — Ch.8: "no JavaScript required for the status to render", "Load in under two
 * seconds". The only client-side interactivity on the page is the optional
 * "request full record" form, which is a plain progressive-enhancement POST.
 *
 * There is no <Shell>, no nav, no sign-in prompt, and no link to anything else.
 */

// Ch.8: "No indexing. noindex, nofollow plus a robots.txt exclusion. Public
// does not mean discoverable by search engines."
//
// The per-page meta tag is the belt; src/app/robots.ts is the braces. This is
// generateMetadata rather than a static `metadata` because the title carries
// the asset tag — but the robots directive is unconditional either way.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const asset = await getPublicAsset(token);

  return {
    title: asset ? `${asset.asset_tag} — LOLER equipment status` : 'LOLER equipment status',
    robots: { index: false, follow: false, nocache: true },
  };
}

// The liability rule: "The public status must change the moment an asset is
// marked out of service — not on the next report, not overnight... The status
// is therefore derived from the live asset record, never baked into a
// generated PDF or cached for long."
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** Word + glyph per state. Never colour alone (Ch.8, Ch.5).
 *
 * The table lives in src/lib/status.ts so the public page, the register and the
 * customer portal cannot disagree about what a state is called. It gained a
 * fifth entry — never_tested — when Larkin pointed out that a newly added asset
 * was displaying as IN TEST without anyone having examined it. */
const STATUS_COPY = STATUS_BANNER as Record<
  PublicStatus,
  { word: string; glyph: string; sub: string }
>;

/** Plain dates, no jargon abbreviations (Ch.8 rank 3). */
function plainDate(iso: string | null): string {
  if (!iso) return 'Not recorded';
  const [y, m, d] = iso.split('-').map(Number);
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${d} ${months[m - 1]} ${y}`;
}

function grams(kg: number | null): string | null {
  if (kg == null) return null;
  return kg >= 1000 ? `${(kg / 1000).toLocaleString('en-GB')} tonnes` : `${kg} kg`;
}

export default async function PublicAssetPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const asset = await getPublicAsset(token);

  // Dead-token state. Ch.8: "This label is no longer active — explicitly
  // different from any inspection outcome. A reissued label must never read as
  // a failure."
  //
  // Note that an unknown token, a deleted asset and a customer with public
  // visibility switched off all land here together. That is deliberate: an
  // anonymous visitor must not be able to tell a real token from a guess.
  if (!asset) {
    return (
      <div className="pub">
        <div className="pub-wrap">
          <div className="pub-dead">
            <div className="glyph" aria-hidden="true">
              ⬚
            </div>
            <h1>This label is no longer active</h1>
            <p>
              The equipment this label referred to is no longer listed, or the
              label has been superseded by a new one. This is not a statement
              about the equipment&rsquo;s condition.
            </p>
            <p style={{ marginTop: 16 }}>
              If you need the current record, contact the equipment owner or the
              company named on the label.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // An unknown status is NOT assumed to be in test. The old fallback said
  // STATUS_COPY.in_test, which meant a state the page did not recognise would
  // render as a pass — the one direction this page must never fail in. Fail
  // towards "not verified" instead.
  const copy = STATUS_COPY[asset.status] ?? STATUS_COPY.never_tested;
  const swl = grams(asset.swl_kg);
  const hasPhoto = await hasPublicAssetPhoto(token);

  return (
    <div className="pub">
      <div className="pub-wrap">
        {/* ---- 1. STATUS BANNER ------------------------------------- */}
        <section
          className={`pub-status ${asset.status}`}
          role="status"
          aria-live="off"
        >
          <span className="glyph" aria-hidden="true">
            {copy.glyph}
          </span>
          <div>
            <h1 className="word">{copy.word}</h1>
            <p className="sub">{copy.sub}</p>
          </div>
        </section>

        {/* ---- 2. ASSET IDENTIFICATION ------------------------------- */}
        <section className="pub-ident">
          <p className="desc">{asset.description}</p>
          <div className="tag">{asset.asset_tag}</div>
          <dl>
            {swl && (
              <>
                <dt>Safe working load</dt>
                <dd>{swl}</dd>
              </>
            )}
          </dl>
        </section>

        {/* ---- 2b. IDENTIFICATION PHOTOGRAPH --------------------------
            Ch.8 rank 2: "Enough that the scanner is certain they are looking at
            the right machine." A picture does that better than any amount of
            text. Deliberately BELOW the status banner: Ch.8's practical
            requirements say "no images above the status", and the status is the
            entire purpose of the page.

            This can only ever be an asset-level `public_summary` photograph.
            A defect photograph is attached to an inspection and the database
            function that resolves this never looks at one — so Ch.8's
            must-never-appear list holds by construction, not by filtering. */}
        {hasPhoto && (
          <section className="pub-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/a/${token}/photo`}
              alt={`Photograph of ${asset.description}`}
              width={640}
              height={480}
              loading="lazy"
            />
          </section>
        )}

        {/* ---- 3. DATES ---------------------------------------------- */}
        <section className="pub-dates">
          <div className="cell">
            <div className="k">Last examination</div>
            <div className="v">{plainDate(asset.last_examined_at)}</div>
          </div>
          <div className="cell">
            <div className="k">Next examination due</div>
            <div className="v">{plainDate(asset.next_due_at)}</div>
          </div>
        </section>

        {/* ---- 4. OWNER ---------------------------------------------- */}
        {asset.owner_name && (
          <section className="pub-owner">
            <div className="k">Registered owner</div>
            <div className="v">{asset.owner_name}</div>
          </section>
        )}

        {/* ---- 5. REQUEST FULL RECORD --------------------------------
            "A form, not a download." No link to a certificate, ever. */}
        <section className="pub-request">
          <h2>Request the full record</h2>
          <p className="muted">
            We will pass your details to the equipment owner, who can send you
            the examination record.
          </p>
          <form
            action={submitRecordRequest}
            style={{ display: 'grid', gap: 12 }}
          >
            <input type="hidden" name="token" value={token} />
            <div className="field">
              <label htmlFor="pub-name">Your name</label>
              <input
                id="pub-name"
                name="name"
                type="text"
                autoComplete="name"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pub-email">Your email</label>
              <input
                id="pub-email"
                name="email"
                type="email"
                autoComplete="email"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-xl btn-full">
              Send request
            </button>
          </form>
        </section>
      </div>

      <footer className="pub-foot">
        Equipment status shown from the live register. If this label is damaged
        or unreadable, contact the equipment owner.
      </footer>
    </div>
  );
}
