'use client';

import { useState } from 'react';

/**
 * THE QUICK PRINT BUTTON — one asset, one 50 × 30 mm label.
 *
 * Asked for by Larkin, 18 Dec 2026: "With a quick print function for each. I am
 * using Nelko PM220 printer so ideally want this on the add asset page and
 * inspecting asset page as well so when adding/inspecting assets can be printed
 * quickly."
 *
 * WHAT THE BUTTON DOES, AND WHY IT IS NOT `window.print()`
 *
 *   window.print() would print whatever is on the screen — the whole asset page,
 *   the side rail, the toolbar — and the Nelko driver would then scale that to
 *   50 × 30 mm. The label would be unreadable.
 *
 *   So this opens a tiny new window whose ENTIRE content is the label SVG at its
 *   true 50 × 30 mm, with a print stylesheet that sets @page size and zero
 *   margins. The browser's print dialog then has exactly one thing to print at
 *   exactly the right size.
 *
 * THE THREE WAYS OUT, BECAUSE THE NELKO IS A WINDOWS APP
 *
 *   Print     — for a printer already mapped to the browser. One click after the
 *               dialog opens, and the size is correct.
 *   PNG       — the download the Nelko desktop app imports. 300 dpi, 591 × 354.
 *   SVG       — the vector, for anything else, and for a real label app.
 *
 * All three come from the same server route (/api/assets/<id>/label), so all
 * three are the same drawing at the same size. Nothing is redrawn here.
 */
export function LabelPrintButton({
  assetId,
  assetTag,
  variant = 'secondary',
  label,
}: {
  assetId: string;
  assetTag: string;
  variant?: 'primary' | 'secondary';
  /** Overrides the button text. "Print label" by default. */
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const src = `/api/assets/${assetId}/label`;
  const pngHref = `${src}?format=png&download=1`;
  const svgHref = `${src}?download=1`;

  /**
   * Open the label in a window of its own and bring up print.
   *
   * A popup is the only way to print one element at true size without the page
   * around it. If the popup is blocked — a browser can decide that when the
   * click is inside a form — the person still gets the two download links
   * beside the button, which is why they are always shown rather than hidden
   * behind a menu.
   */
  async function printLabel() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(
          res.status === 404 ? 'That asset could not be found.' : 'The label could not be built.'
        );
      }
      const svg = await res.text();

      const win = window.open('', '_blank', 'width=420,height=320');
      if (!win) {
        throw new Error(
          'Your browser blocked the print window. Use the PNG button beside this one.'
        );
      }

      // The label is inline in the new document, already at 50 × 30 mm. The
      // @page rule is what tells the print dialog the paper size and to leave no
      // margin — without it the driver adds 6 mm each side and the label is
      // cropped.
      win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(assetTag)}</title>
<style>
  @page { size: 50mm 30mm; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  svg { display: block; width: 50mm; height: 30mm; }
  @media screen {
    body { padding: 12px; display: flex; flex-direction: column; align-items: center; gap: 10px; font-family: system-ui, sans-serif; }
    .hint { font-size: 12px; color: #555; margin: 0; text-align: center; }
  }
  @media print { .hint { display: none; } }
</style>
</head>
<body>
${svg}
<p class="hint">Close this window after printing. Paper size 50 &times; 30 mm.</p>
</body>
</html>`);
      win.document.close();

      // Wait a frame for the SVG to lay out, then print. Printing before the
      // document has painted is how a blank sheet comes out.
      win.focus();
      const doPrint = () => {
        try {
          win.print();
        } catch {
          /* some browsers throw if the window is already closing */
        }
      };
      if (win.document.readyState === 'complete') window.setTimeout(doPrint, 120);
      else win.addEventListener('load', () => window.setTimeout(doPrint, 120), { once: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The label could not be printed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <button
        type="button"
        className={variant === 'primary' ? 'btn btn-primary' : 'btn btn-secondary'}
        onClick={() => void printLabel()}
        disabled={busy}
        style={{ height: 36, fontSize: 13 }}
        title="Print a 50 × 30 mm label for this asset"
      >
        {busy ? 'Building…' : (label ?? 'Print label')}
      </button>

      {/* Always visible, not behind a menu: the Nelko app is a download, not a
          print dialog, and the browser may well block the popup. */}
      <a
        className="btn btn-secondary"
        href={pngHref}
        style={{ height: 36, fontSize: 13, display: 'inline-flex', alignItems: 'center' }}
        title="PNG at 300 dpi, 50 × 30 mm — for the Nelko app"
      >
        PNG
      </a>
      <a
        className="btn btn-secondary"
        href={svgHref}
        style={{ height: 36, fontSize: 13, display: 'inline-flex', alignItems: 'center' }}
        title="Vector 50 × 30 mm"
      >
        SVG
      </a>

      {error ? (
        <span
          role="alert"
          style={{ fontSize: 12, color: 'var(--danger)', flexBasis: '100%' }}
        >
          {error}
        </span>
      ) : null}
    </span>
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
