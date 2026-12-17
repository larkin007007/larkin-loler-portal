'use client';

/**
 * Which asset comes next on the work queue.
 *
 * Kept as a pure function, out of the component, because the rule is the whole
 * feature and it has three cases that are easy to get wrong:
 *
 *   1. THE QUEUE IS THE ORDER. `fetchWorkQueue` returns customer name then
 *      asset tag — the same order the work queue page shows. "Next" means next
 *      in that list, not next by due date and not next alphabetically by tag.
 *      An examiner reading a printed queue and pressing Save must land on the
 *      line below the one they just did.
 *
 *   2. IT WRAPS. The last asset on the queue is followed by the first one that
 *      is still outstanding. Stopping at the end would mean a person who worked
 *      the list out of order is left on a dead screen with no idea that three
 *      assets are still waiting above them.
 *
 *   3. FINISHED ASSETS ARE SKIPPED, not removed. The queue entry is the
 *      office's decision, not the examiner's, and it survives the examination
 *      on purpose — taking it off the list is a separate act, done by a person
 *      on the work queue page. So "done" is held on the device for the session
 *      and the entry stays where it is.
 */

export type QueueItem = {
  queueId: string;
  assetId: string;
  assetTag: string;
  description: string;
  customerName: string;
  nextDueAt: string | null;
  note: string | null;
};

/**
 * The next queued asset to examine.
 *
 * @param queue       the work queue, in the order the office put it in
 * @param fromAssetId the asset just finished; null when nothing has been done yet
 * @param doneAssetIds assets already examined in this session (or earlier today)
 * @returns the next item, or null when the whole queue is done
 */
export function nextQueuedAsset(
  queue: QueueItem[],
  fromAssetId: string | null,
  doneAssetIds: ReadonlySet<string>
): QueueItem | null {
  const outstanding = queue.filter((q) => !doneAssetIds.has(q.assetId));
  if (outstanding.length === 0) return null;

  // Nothing done yet: start at the top of the queue.
  if (!fromAssetId) return outstanding[0];

  const at = queue.findIndex((q) => q.assetId === fromAssetId);

  // The asset was not on the queue at all — it was picked by hand from the
  // register, or taken off the queue while the form was open. The top of the
  // outstanding list is the only sensible place to go.
  if (at < 0) return outstanding[0];

  // Walk forward from where we are, wrapping round the end. `<= queue.length`
  // so a full lap is examined but no more.
  for (let step = 1; step <= queue.length; step++) {
    const candidate = queue[(at + step) % queue.length];
    if (!doneAssetIds.has(candidate.assetId)) return candidate;
  }
  return null;
}

/** How many are still to do. Shown next to the form so the person can see the end. */
export function outstandingCount(
  queue: QueueItem[],
  doneAssetIds: ReadonlySet<string>
): number {
  return queue.filter((q) => !doneAssetIds.has(q.assetId)).length;
}

/** Where the current asset sits in the queue, 1-based, or null if it is not on it. */
export function positionInQueue(
  queue: QueueItem[],
  assetId: string
): { index: number; total: number } | null {
  const i = queue.findIndex((q) => q.assetId === assetId);
  if (i < 0) return null;
  return { index: i + 1, total: queue.length };
}
