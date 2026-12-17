'use client';

import { useActionState } from 'react';
import { clearQueueForCustomer, removeFromQueue, type QueueState } from './actions';

/**
 * The two buttons on the work queue.
 *
 * Both are plain forms with `useActionState`, so they work before hydration and
 * degrade to a normal submit if the JavaScript has not arrived. Neither has an
 * alert() confirmation: removing a queue entry deletes a note, not a record
 * (see actions.ts), and a dialog that fires on something that cannot lose data
 * teaches people to dismiss dialogs without reading them. The one that removes
 * forty entries at once DOES ask — via `confirm()` on a button that names the
 * customer and the count, because that is forty decisions made in one click.
 */

const EMPTY: QueueState = {};

export function RemoveQueueButton({ id, tag }: { id: string; tag: string }) {
  const [state, action, pending] = useActionState(removeFromQueue, EMPTY);

  return (
    <form action={action} style={{ margin: 0 }}>
      <input type="hidden" name="id" value={id} />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
        aria-label={`Take ${tag} off the queue`}
        title="Take this off the queue. The asset and its history are untouched."
      >
        {pending ? '…' : 'Remove'}
      </button>
      {state.error ? (
        <span
          role="alert"
          style={{ display: 'block', fontSize: 11, color: 'var(--danger)', marginTop: 4 }}
        >
          {state.error}
        </span>
      ) : null}
    </form>
  );
}

export function ClearCustomerButton({
  customerId,
  customerName,
  count,
}: {
  customerId: string;
  customerName: string;
  count: number;
}) {
  const [state, action, pending] = useActionState(clearQueueForCustomer, EMPTY);

  return (
    <form
      action={action}
      style={{ margin: 0 }}
      onSubmit={(e) => {
        // Forty decisions in one click deserves a question. The count and the
        // name are both in the sentence: "are you sure" is not a question
        // anybody can answer.
        const ok = window.confirm(
          `Take all ${count} asset${count === 1 ? '' : 's'} for ${customerName} off the work queue?\n\n` +
            `This only clears the list. The assets, their examinations and their certificates are not touched.`
        );
        if (!ok) e.preventDefault();
      }}
    >
      <input type="hidden" name="customerId" value={customerId} />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
      >
        {pending ? 'Clearing…' : `Clear all ${count}`}
      </button>
      {state.error ? (
        <span
          role="alert"
          style={{ display: 'block', fontSize: 11, color: 'var(--danger)', marginTop: 4 }}
        >
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
