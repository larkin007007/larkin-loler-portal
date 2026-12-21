'use client';

import { useActionState, useState } from 'react';
import {
  createCustomer,
  createSite,
  updateCustomer,
  updateSite,
  type CustomerState,
} from './actions';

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
        {/* The full postal address — printed as "Name and Address of Employer"
            on the report of thorough examination, so it is typed the way it
            reads on a letter. A textarea, not an input, because a real address
            has lines. */}
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="cu-address">Full address</label>
          <textarea
            id="cu-address"
            name="address"
            rows={3}
            placeholder="Meetings Industrial Park&#10;Park Rd&#10;Barrow-in-Furness, LA14 4TL"
            disabled={pending}
          />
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
        {/* "Address of premises at which the examination was made" on the
            certificate. Distinct from the customer's postal address: this is
            where the kit actually is. */}
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="st-address">Site address</label>
          <textarea
            id="st-address"
            name="address"
            rows={2}
            placeholder="Optional — printed as the premises on the certificate"
            disabled={pending}
          />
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

/**
 * Edit a customer's own details, including the full postal address.
 *
 * Asked for indirectly on 21 Dec 2026: the asset record gained "Customer Full
 * Address", and the report of thorough examination prints it under "Name and
 * Address of Employer for whom the thorough examination was made". A customer
 * registered before the column existed would otherwise print a dash for ever
 * and the only way to fix it would be the database console.
 *
 * Administrators only, matching the UPDATE policy on customers.
 */
export function EditCustomerForm({
  customer,
}: {
  customer: {
    id: string;
    name: string;
    trading_name: string | null;
    account_ref: string | null;
    address: string | null;
  };
}) {
  const [state, action, pending] = useActionState<CustomerState, FormData>(
    updateCustomer,
    EMPTY
  );
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 28, fontSize: 12, padding: '0 10px' }}
          onClick={() => setOpen(true)}
        >
          Edit details
        </button>
        {state.ok && (
          <span role="status" style={{ marginLeft: 10, fontSize: 12 }}>
            {state.ok}
          </span>
        )}
      </div>
    );
  }

  return (
    <form action={action} style={{ marginTop: 6 }}>
      <input type="hidden" name="id" value={customer.id} />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 12,
        }}
      >
        <div className="field">
          <label htmlFor={`ec-name-${customer.id}`}>Name</label>
          <input
            id={`ec-name-${customer.id}`}
            name="name"
            defaultValue={customer.name}
            required
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor={`ec-trading-${customer.id}`}>Trading name</label>
          <input
            id={`ec-trading-${customer.id}`}
            name="trading_name"
            defaultValue={customer.trading_name ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor={`ec-ref-${customer.id}`}>Account ref</label>
          <input
            id={`ec-ref-${customer.id}`}
            name="account_ref"
            defaultValue={customer.account_ref ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor={`ec-address-${customer.id}`}>Full address</label>
          <textarea
            id={`ec-address-${customer.id}`}
            name="address"
            rows={3}
            defaultValue={customer.address ?? ''}
            disabled={pending}
          />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
        <button className="btn btn-primary" style={{ height: 30, fontSize: 12 }} disabled={pending}>
          {pending ? 'Saving…' : 'Save details'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 30, fontSize: 12 }}
          onClick={() => setOpen(false)}
          disabled={pending}
        >
          Cancel
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

/**
 * Edit a site's name, postcode and address. The address is what the
 * certificate prints as "Address of premises at which the examination was
 * made" — a site with no address falls back to its name and postcode.
 */
export function EditSiteForm({
  site,
}: {
  site: {
    id: string;
    name: string;
    postcode: string | null;
    address: string | null;
  };
}) {
  const [state, action, pending] = useActionState<CustomerState, FormData>(
    updateSite,
    EMPTY
  );
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 26, fontSize: 11, padding: '0 8px' }}
          onClick={() => setOpen(true)}
        >
          Edit
        </button>
        {state.ok && (
          <span role="status" style={{ marginLeft: 8, fontSize: 11 }}>
            {state.ok}
          </span>
        )}
      </div>
    );
  }

  return (
    <form action={action} style={{ marginTop: 6 }}>
      <input type="hidden" name="id" value={site.id} />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        <div className="field">
          <label htmlFor={`es-name-${site.id}`}>Site name</label>
          <input
            id={`es-name-${site.id}`}
            name="name"
            defaultValue={site.name}
            required
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor={`es-pc-${site.id}`}>Postcode</label>
          <input
            id={`es-pc-${site.id}`}
            name="postcode"
            defaultValue={site.postcode ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor={`es-address-${site.id}`}>Site address</label>
          <textarea
            id={`es-address-${site.id}`}
            name="address"
            rows={2}
            defaultValue={site.address ?? ''}
            disabled={pending}
          />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
        <button className="btn btn-primary" style={{ height: 28, fontSize: 11 }} disabled={pending}>
          {pending ? 'Saving…' : 'Save site'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 28, fontSize: 11 }}
          onClick={() => setOpen(false)}
          disabled={pending}
        >
          Cancel
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
