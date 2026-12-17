'use client';

import { useActionState } from 'react';
import {
  createUser,
  setUserRole,
  setUserStatus,
  resetUserPassword,
  setUserSignatory,
  removeUser,
  type UserState,
} from './actions';
import { actAsUserAction } from '@/app/actions';

const EMPTY: UserState = {};

const STAFF_ROLES = [
  { value: 'examiner', label: 'Examiner' },
  { value: 'admin', label: 'Administrator' },
];

const CUSTOMER_ROLES = [
  { value: 'customer_viewer', label: 'Customer viewer' },
  { value: 'customer_admin', label: 'Customer administrator' },
];

function Message({ state }: { state: UserState }) {
  if (state.error) {
    return (
      <div className="banner" role="alert" style={{ marginTop: 12 }}>
        {state.error}
      </div>
    );
  }
  if (state.ok) {
    return (
      <div
        className="card"
        style={{
          padding: '10px 14px',
          marginTop: 12,
          borderLeft: '4px solid var(--st-in-text, #0a7a45)',
        }}
      >
        {state.ok}
      </div>
    );
  }
  return null;
}

export function CreateUserForm({
  customers,
  isPlatformAdmin,
}: {
  customers: { id: string; name: string }[];
  isPlatformAdmin: boolean;
}) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    createUser,
    EMPTY
  );

  const roles = [
    ...STAFF_ROLES,
    ...(isPlatformAdmin
      ? [{ value: 'platform_admin', label: 'Platform administrator' }]
      : []),
    ...(customers.length > 0 ? CUSTOMER_ROLES : []),
  ];

  return (
    <form action={action}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="u-name">Name</label>
          <input id="u-name" name="name" required disabled={pending} />
        </div>
        <div className="field">
          <label htmlFor="u-email">Email</label>
          <input
            id="u-email"
            name="email"
            type="email"
            required
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="u-role">Role</label>
          <select id="u-role" name="role" required disabled={pending}>
            {roles.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        {customers.length > 0 && (
          <div className="field">
            <label htmlFor="u-customer">Customer (customer roles only)</label>
            <select id="u-customer" name="customerId" disabled={pending}>
              <option value="">— none, this is staff —</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="u-password">Initial password (10+ characters)</label>
          <input
            id="u-password"
            name="password"
            type="text"
            required
            minLength={10}
            disabled={pending}
          />
        </div>
      </div>
      <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
        Give this password to the user yourself. They will be asked to change it
        at first sign-in. There is no email invite yet.
      </p>
      <button
        className="btn btn-primary"
        style={{ marginTop: 14 }}
        disabled={pending}
      >
        {pending ? 'Creating…' : 'Create user'}
      </button>
      <Message state={state} />
    </form>
  );
}

export function RoleForm({
  id,
  role,
  options,
}: {
  id: string;
  role: string;
  options: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    setUserRole,
    EMPTY
  );

  return (
    <form action={action} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input type="hidden" name="id" value={id} />
      <select
        name="role"
        defaultValue={role}
        disabled={pending}
        style={{ height: 30, fontSize: 12 }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
      >
        Set
      </button>
      <Message state={state} />
    </form>
  );
}

export function StatusButton({
  id,
  status,
}: {
  id: string;
  status: string;
}) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    setUserStatus,
    EMPTY
  );
  const suspended = status === 'suspended';

  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input
        type="hidden"
        name="status"
        value={suspended ? 'active' : 'suspended'}
      />
      <button
        className={`btn ${suspended ? 'btn-secondary' : 'btn-danger'}`}
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
      >
        {pending ? '…' : suspended ? 'Restore' : 'Suspend'}
      </button>
      <Message state={state} />
    </form>
  );
}

export function PasswordResetForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    resetUserPassword,
    EMPTY
  );

  return (
    <form action={action} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input type="hidden" name="id" value={id} />
      <input
        name="password"
        type="text"
        placeholder="new password"
        minLength={10}
        required
        disabled={pending}
        style={{ height: 30, fontSize: 12, width: 150 }}
      />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
      >
        {pending ? '…' : 'Set'}
      </button>
      <Message state={state} />
    </form>
  );
}

export function SignatoryToggle({
  id,
  canSign,
  isSelf,
}: {
  id: string;
  canSign: boolean;
  isSelf: boolean;
}) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    setUserSignatory,
    EMPTY
  );

  // You cannot award the designation to yourself, so the control is disabled
  // rather than offering a button that always fails.
  const blocked = isSelf && !canSign;

  return (
    <form action={action} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="on" value={canSign ? 'false' : 'true'} />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending || blocked}
        title={
          blocked
            ? 'Another administrator has to make this designation'
            : undefined
        }
      >
        {pending ? '…' : canSign ? 'Revoke' : 'Designate'}
      </button>
      <Message state={state} />
    </form>
  );
}

/**
 * Remove a user and free their email address.
 *
 * One button, two possible outcomes, and the user is not asked to choose
 * between them: the database counts how many records point at this person and
 * deletes the row when there are none, or tombstone it (keeping the name on
 * every history record, freeing the address) when there are.
 *
 * The confirmation is the browser's own — `confirm()` is ugly, but destroying
 * an account is a decision that deserves a second click, and a two-step React
 * state machine to say the same thing would be more to go wrong.
 */
export function RemoveButton({
  id,
  name,
  email,
}: {
  id: string;
  name: string;
  email: string;
}) {
  const [state, action, pending] = useActionState<UserState, FormData>(
    removeUser,
    EMPTY
  );

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const ok = window.confirm(
          `Remove ${name} (${email})?\n\nIf they have never done anything, the account is deleted outright. If they have examinations or certificates against their name, the account is kept out of the list so the name stays on those records — and the email address becomes free to use again.`
        );
        if (!ok) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button
        className="btn btn-danger"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
        title="Remove this user and free the email address"
      >
        {pending ? '…' : 'Remove'}
      </button>
      <Message state={state} />
    </form>
  );
}

/**
 * Act as this user.
 *
 * Administrator only, and the page still refuses it server-side — this is the
 * button, not the control. While acting, the session carries this user's role,
 * so the administrator genuinely loses their own privileges until they switch
 * back. The banner across the top of every page is how they get back.
 */
export function ActAsButton({ id, name }: { id: string; name: string }) {
  return (
    <form action={actAsUserAction}>
      <input type="hidden" name="id" value={id} />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        title={`See the portal exactly as ${name} sees it`}
      >
        Act as
      </button>
    </form>
  );
}
