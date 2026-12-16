'use client';

import { useActionState } from 'react';
import { createCustomer, createSite, type CustomerState } from './actions';

const EMPTY: CustomerState = {};

function Message({ state }: { state: CustomerState }) {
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

export function CreateCustomerForm() {
  const [state, action, pending] = useActionState<CustomerState, FormData>(
    createCustomer,
    EMPTY
  );

  return (
    <form action={action}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="cu-name">Name</label>
          <input id="cu-name" name="name" required disabled={pending} />
        </div>
        <div className="field">
          <label htmlFor="cu-trading">Trading name</label>
          <input id="cu-trading" name="trading_name" disabled={pending} />
        </div>
        <div className="field">
          <label htmlFor="cu-ref">Account ref</label>
          <input id="cu-ref" name="account_ref" disabled={pending} />
        </div>
      </div>
      <button
        className="btn btn-primary"
        style={{ marginTop: 14 }}
        disabled={pending}
      >
        {pending ? 'Adding…' : 'Add customer'}
      </button>
      <Message state={state} />
    </form>
  );
}

export function CreateSiteForm({
  customers,
}: {
  customers: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<CustomerState, FormData>(
    createSite,
    EMPTY
  );

  return (
    <form action={action}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="st-customer">Customer</label>
          <select id="st-customer" name="customerId" required disabled={pending}>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="st-name">Site name</label>
          <input id="st-name" name="name" required disabled={pending} />
        </div>
        <div className="field">
          <label htmlFor="st-postcode">Postcode</label>
          <input id="st-postcode" name="postcode" disabled={pending} />
        </div>
      </div>
      <button
        className="btn btn-primary"
        style={{ marginTop: 14 }}
        disabled={pending}
      >
        {pending ? 'Adding…' : 'Add site'}
      </button>
      <Message state={state} />
    </form>
  );
}
