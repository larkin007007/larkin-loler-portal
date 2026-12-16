'use client';

import { useActionState } from 'react';
import { changePassword, type PasswordState } from './actions';

const EMPTY: PasswordState = {};

export function ChangePasswordForm({ mustChange }: { mustChange: boolean }) {
  const [state, action, pending] = useActionState<PasswordState, FormData>(
    changePassword,
    EMPTY
  );

  return (
    <form action={action} style={{ display: 'grid', gap: 16 }}>
      {state.error && (
        <div className="banner" role="alert">
          {state.error}
        </div>
      )}

      <div className="field">
        <label htmlFor="current">
          {mustChange ? 'Password you were given' : 'Current password'}
        </label>
        <input
          id="current"
          name="current"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          disabled={pending}
        />
      </div>

      <div className="field">
        <label htmlFor="next">New password (10 characters or more)</label>
        <input
          id="next"
          name="next"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          disabled={pending}
        />
      </div>

      <div className="field">
        <label htmlFor="confirm">New password again</label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          disabled={pending}
        />
      </div>

      <button
        className="btn btn-primary btn-xl btn-full"
        type="submit"
        disabled={pending}
        style={{ marginTop: 4 }}
      >
        {pending ? 'Saving…' : 'Save password'}
      </button>
    </form>
  );
}
