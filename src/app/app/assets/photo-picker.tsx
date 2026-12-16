'use client';

import { useEffect, useRef, useState } from 'react';
import { processPhoto, humanBytes, type ProcessedPhoto } from '@/lib/offline/photo.client';

/**
 * Choose a photograph of a piece of equipment — from the camera or from the
 * phone's library.
 *
 * The two are the same input wearing different hats. `capture="environment"`
 * asks a phone to open the rear camera directly, which is what the person
 * standing in front of the machine wants; without it the phone offers its
 * library and the desktop browser offers a file dialog. So both buttons exist
 * and neither is hidden — a laptop has no camera worth using and a phone in a
 * yard has no useful file dialog.
 *
 * Spec Ch.7 wants the examiner to be able to see the file size "so the examiner
 * trusts it went small", which is why the sizes are printed under the preview.
 *
 * The image is downscaled here, in the browser, before anything is uploaded
 * (Ch.14): a 3.5 MB phone photo becomes roughly 300 KB. What the parent sends
 * to the server is the processed file, never the original.
 */
export function PhotoPicker({
  onPick,
  disabled,
  hint,
}: {
  onPick: (file: File | null) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<ProcessedPhoto | null>(null);
  const [name, setName] = useState<string>('photo.jpg');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // A blob URL lives until it is revoked, and a phone camera roll is large —
  // releasing the last one keeps a re-pick from piling them up.
  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function handleFile(file: File | undefined | null) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const processed = await processPhoto(file);
      const safe = (file.name || 'photo').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60);
      const named = safe.toLowerCase().endsWith('.jpg') ? safe : `${safe}.jpg`;
      setPhoto(processed);
      setName(named);
      setError(null);
      onPick(new File([processed.blob], named, { type: processed.mimeType }));
    } catch {
      setPhoto(null);
      onPick(null);
      setError('That image could not be read. Try another photograph.');
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    setPhoto(null);
    setError(null);
    onPick(null);
    if (cameraRef.current) cameraRef.current.value = '';
    if (libraryRef.current) libraryRef.current.value = '';
  }

  return (
    <div className="field">
      <label htmlFor="photo-camera">Photograph of the equipment (optional)</label>

      {/* Both inputs are the real control; the buttons below only click them.
          `hidden` keeps them out of the tab order but still lets .click() work. */}
      <input
        ref={cameraRef}
        id="photo-camera"
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        disabled={disabled || busy}
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      <input
        ref={libraryRef}
        id="photo-library"
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        disabled={disabled || busy}
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled || busy}
          onClick={() => cameraRef.current?.click()}
        >
          {busy ? 'Resizing…' : 'Take a photo'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled || busy}
          onClick={() => libraryRef.current?.click()}
        >
          Choose from library
        </button>
        {photo && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={disabled}
            onClick={clear}
          >
            Remove
          </button>
        )}
      </div>

      {photo && previewUrl && (
        <div
          style={{
            display: 'flex',
            gap: 12,
            alignItems: 'flex-start',
            marginTop: 12,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a blob URL
              has no loader to optimise it, and this is a local preview that
              never leaves the device. */}
          <img
            src={previewUrl}
            alt="Selected photograph"
            style={{
              width: 120,
              height: 120,
              objectFit: 'cover',
              borderRadius: 6,
              border: '1px solid var(--line)',
              flex: '0 0 auto',
            }}
          />
          <div style={{ fontSize: 12 }}>
            <p style={{ margin: '0 0 4px', fontWeight: 600 }} className="mono">
              {name}
            </p>
            <p className="muted" style={{ margin: 0 }}>
              {photo.width > 0
                ? `${photo.width} × ${photo.height} px · `
                : ''}
              {humanBytes(photo.bytesBefore)} → {humanBytes(photo.bytesAfter)}
            </p>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Resized in the browser before upload.
            </p>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--st-oos-text)' }}>
          {error}
        </p>
      )}

      <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>
        {hint ??
          'A photograph helps identify the equipment from the register. It is staff-only — it never appears on the public label page.'}
      </p>
    </div>
  );
}
