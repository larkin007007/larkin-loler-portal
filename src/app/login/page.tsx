'use client';

import { useActionState } from 'react';
import { loginAction, type LoginState } from './actions';

export default function LoginPage() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(
    loginAction,
    {}
  );

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: 'minmax(0,1fr) minmax(0,420px)',
        background: 'var(--surface)',
      }}
    >
      {/* brand panel — hidden on narrow viewports */}
      <section
        style={{
          background: 'var(--surface-inverse)',
          color: 'var(--text-inverse)',
          padding: 56,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
        }}
        className="brand-panel"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 10,
              background: 'var(--accent)',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 700,
              fontSize: 22,
            }}
          >
            L
          </div>
          <div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: '0.18em',
              }}
            >
              LARKIN
            </div>
            <div style={{ fontSize: 12, letterSpacing: '0.06em', opacity: 0.7 }}>
              Engineering
            </div>
          </div>
        </div>

        <h1
          style={{
            fontSize: 40,
            lineHeight: 1.15,
            fontWeight: 700,
            letterSpacing: '-0.02em',
            margin: '44px 0 16px',
          }}
        >
          Every examination.
          <br />
          Every asset.
          <br />
          One record.
        </h1>
        <p style={{ fontSize: 15, lineHeight: 1.6, opacity: 0.75, maxWidth: 420 }}>
          Thorough examination records for lifting equipment — the round sheet,
          the certificate, and the customer&rsquo;s view of their own assets, all
          in one place.
        </p>

        <div
          style={{
            marginTop: 44,
            paddingTop: 20,
            borderTop: '1px solid rgba(255,255,255,.15)',
            fontSize: 12,
            opacity: 0.6,
            lineHeight: 1.6,
          }}
        >
          Audit trail kept for every sign-in, examination and tag write.
          <br />
          LOLER 1998 · regulation 11 retention applied per record.
        </div>
      </section>

      {/* sign-in form */}
      <section
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
        }}
      >
        <div style={{ width: '100%', maxWidth: 380 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Sign in
          </div>
          <h2
            style={{
              fontSize: 30,
              lineHeight: 1.1,
              fontWeight: 700,
              letterSpacing: '-0.01em',
              margin: '0 0 8px',
            }}
          >
            Customers and staff
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 24 }}>
            One door for everyone. What you see after signing in depends on your
            role.
          </p>

          {state.error && (
            <div className="banner" role="alert" style={{ marginBottom: 16 }}>
              {state.error}
            </div>
          )}

          <form action={formAction} style={{ display: 'grid', gap: 16 }}>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                required
                autoFocus
                placeholder="you@company.co.uk"
                disabled={pending}
              />
            </div>

            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                disabled={pending}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-xl btn-full"
              disabled={pending}
              style={{ marginTop: 8 }}
            >
              {pending ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <p
            className="muted"
            style={{ fontSize: 11.5, marginTop: 24, lineHeight: 1.6 }}
          >
            Access is logged. Lifting Equipment Examinations — records kept for
            the statutory period.
          </p>
        </div>
      </section>

      <style>{`
        @media (max-width: 900px) {
          .brand-panel { display: none !important; }
          main { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </main>
  );
}
