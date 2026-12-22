'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { saveSignature, removeSignature, type SignatureState } from './actions';

const EMPTY: SignatureState = {};

/**
 * The signature pad.
 *
 * Two ways in, one thing out. A staff member can either DRAW their signature
 * with a finger or a mouse, or UPLOAD a photograph of the one they sign on
 * paper. Both end up as the same PNG/JPEG `File` in the same field, so the
 * server has one path to validate and the certificate has one path to embed.
 *
 * WHY THE CANVAS IS EXPORTED INTO A FILE INPUT rather than posted as a base64
 * string.
 *
 *   A signature drawn at 900×300 is a few kilobytes as PNG and ~350 KB as
 *   base64 text, and base64 in a form field is a string that the server has to
 *   remember not to log. The canvas is turned into a real Blob and put into the
 *   real `<input type="file">` through a DataTransfer, so what the server
 *   receives is indistinguishable from a picked file — same size check, same
 *   magic-number sniff, same code path.
 *
 * WHY THE STROKES ARE NOT SMOOTHED.
 *
 *   A signature is evidence of a hand. Curves here are round joins and a line
 *   width that survives being scaled down to a 104×30 box on a PDF, not an
 *   interpolation that would draw a line the person did not draw.
 */
export function SignatureForm({
  hasSignature,
  signatureAt,
}: {
  hasSignature: boolean;
  signatureAt: string | null;
}) {
  const [state, action, pending] = useActionState<SignatureState, FormData>(
    saveSignature,
    EMPTY
  );
  const [removeState, removeAction, removePending] = useActionState<
    SignatureState,
    FormData
  >(removeSignature, EMPTY);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  const [strokes, setStrokes] = useState(0);
  const [mode, setMode] = useState<'draw' | 'upload'>('draw');

  // A canvas has no intrinsic pixel size until it is given one. Setting
  // width/height attributes (not CSS) is what decides the resolution of the
  // exported PNG; CSS then scales it to fit the pad.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    c.width = 900;
    c.height = 300;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#10131a';
  }, [mode]);

  /** Push the canvas contents into the file input as a PNG Blob. */
  const commitCanvas = () => {
    const c = canvasRef.current;
    const input = fileRef.current;
    if (!c || !input) return;

    c.toBlob((blob) => {
      if (!blob) return;
      // DataTransfer is how a script puts a File into a file input. Not every
      // browser allowed this once; all current ones do.
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'signature.png', { type: 'image/png' }));
      input.files = dt.files;
    }, 'image/png');
  };

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * c.width,
      y: ((e.clientY - r.top) / r.height) * c.height,
    };
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    // A dot, so tapping the pad leaves a mark rather than nothing.
    ctx.lineTo(p.x + 0.01, p.y + 0.01);
    ctx.stroke();
  };

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setStrokes((n) => n + 1);
    commitCanvas();
  };

  const clearPad = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    setStrokes(0);
    if (fileRef.current) fileRef.current.value = '';
  };

  const error = state.error || removeState.error;
  const ok = state.ok || removeState.ok;

  return (
    <>
      {hasSignature && (
        <div
          className="card"
          style={{ padding: 14, marginBottom: 20, display: 'grid', gap: 10 }}
        >
          <div style={{ fontWeight: 600, fontSize: 13 }}>Your current signature</div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/api/account/signature"
            alt="Your saved signature"
            style={{
              maxWidth: 320,
              width: '100%',
              border: '1px solid var(--border)',
              borderRadius: 4,
              background: '#fff',
              padding: 8,
            }}
          />
          <div className="muted" style={{ fontSize: 12 }}>
            {signatureAt
              ? `Last set ${new Date(signatureAt).toLocaleString('en-GB')}.`
              : 'In use when you approve certificates.'}
          </div>
          <form action={removeAction}>
            <button
              className="btn btn-secondary"
              type="submit"
              disabled={removePending}
              style={{ fontSize: 13 }}
            >
              {removePending ? 'Removing…' : 'Remove signature'}
            </button>
          </form>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button
          type="button"
          className={mode === 'draw' ? 'btn btn-primary' : 'btn btn-secondary'}
          onClick={() => setMode('draw')}
          style={{ fontSize: 13 }}
        >
          Draw it
        </button>
        <button
          type="button"
          className={mode === 'upload' ? 'btn btn-primary' : 'btn btn-secondary'}
          onClick={() => setMode('upload')}
          style={{ fontSize: 13 }}
        >
          Upload an image
        </button>
      </div>

      <form action={action}>
        {mode === 'draw' ? (
          <>
            <p className="muted" style={{ marginTop: 0, marginBottom: 10, fontSize: 13 }}>
              Sign in the box below with your finger, stylus or mouse.
            </p>
            <canvas
              ref={canvasRef}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerLeave={up}
              style={{
                display: 'block',
                width: '100%',
                maxWidth: 520,
                aspectRatio: '3 / 1',
                background: '#ffffff',
                border: '2px dashed var(--border-strong)',
                borderRadius: 6,
                touchAction: 'none',
                cursor: 'crosshair',
              }}
            />
            <div style={{ marginTop: 10, display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearPad}
                disabled={pending}
                style={{ fontSize: 13 }}
              >
                Clear
              </button>
            </div>
          </>
        ) : (
          <div className="field" style={{ maxWidth: 420, marginBottom: 14 }}>
            <label htmlFor="sig-file">Signature image</label>
            <input
              id="sig-file"
              ref={fileRef}
              type="file"
              name="signature_file"
              accept="image/png,image/jpeg"
              disabled={pending}
            />
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              A PNG or JPEG. A photograph of your signature on white paper works
              well. Up to 2 MB.
            </p>
          </div>
        )}

        {/* The drawn pad commits into this input; the upload tab uses it
            directly. Either way the server sees one field. */}
        {mode === 'draw' && (
          <input ref={fileRef} type="file" name="signature_file" hidden />
        )}

        <button
          className="btn btn-primary"
          type="submit"
          disabled={pending}
          style={{ marginTop: 14 }}
        >
          {pending ? 'Saving…' : 'Save signature'}
        </button>

        {mode === 'draw' && strokes === 0 && (
          <span className="muted" style={{ marginLeft: 12, fontSize: 12 }}>
            Nothing drawn yet.
          </span>
        )}
      </form>

      {error && (
        <div className="banner" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      {ok && (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            marginTop: 12,
            borderLeft: '4px solid var(--st-intest-border)',
          }}
        >
          {ok}
        </div>
      )}
    </>
  );
}
