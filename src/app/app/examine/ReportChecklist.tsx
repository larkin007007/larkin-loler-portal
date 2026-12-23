'use client';

import { useMemo } from 'react';
import type { ReportType } from '@/lib/reports';

/** The three tick marks, in the order they print. Mirrors TICK_VALUES in
 *  src/lib/report-form.ts — that module pulls in pdf-lib, so the constant is
 *  repeated here rather than dragging the PDF library into the client bundle. */
const TICK_VALUES = ['OK', 'DEFECT', 'N/A'] as const;

/**
 * THE CHECKLIST AN EXAMINER TICKS ON SCREEN.
 *
 * Larkin, 22 Dec 2026: "New ones to be added I.E. FLT, Genie Hoist, TH
 * (Telehandler) Excavator, MEWP : Samples attached to copy - all to be input
 * or tickable during examination."
 *
 * One row per inspection point, as the paper form has it: the reference, the
 * point in the form's own words, three tick buttons (OK / DEFECT / N/A) and a
 * comment box. Nothing is pre-ticked — Larkin was explicit: "for all the tick
 * boxes must be manually pressed and comments to be written if required". A
 * pre-ticked row is an assertion the examiner did not make.
 *
 * WHY THE BUTTONS AND NOT CHECKBOXES
 *
 * A checkbox has two states; there are three answers and "no answer" is a
 * fourth. A tri-state button group reads as one control, is large enough for a
 * gloved thumb, and a second press on the same value clears it so a mistap is
 * recoverable without a separate control.
 *
 * DEFECT is red because a defect ticked on a report is the sentence the client
 * reads first.
 */

export type CheckAnswer = { tick?: string; comment?: string };
export type ReportChecks = Record<string, CheckAnswer>;

export function ReportChecklist({
  type,
  checks,
  onTick,
  onComment,
  disabled,
}: {
  type: ReportType;
  checks: ReportChecks;
  onTick: (itemRef: string, tick: string) => void;
  onComment: (itemRef: string, comment: string) => void;
  disabled?: boolean;
}) {
  const answered = useMemo(
    () => Object.values(checks).filter((c) => c && c.tick).length,
    [checks]
  );

  if (type.checklist.length === 0) return null;

  // Group by section so the screen reads down the form the same way the paper
  // does: section heading, then its points.
  const groups: { section: string; rows: typeof type.checklist }[] = [];
  for (const row of type.checklist) {
    const last = groups[groups.length - 1];
    if (last && last.section === row.section) last.rows.push(row);
    else groups.push({ section: row.section, rows: [row] });
  }

  return (
    <div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 4,
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginBottom: 10,
        }}
      >
        <div className="eyebrow" style={{ flex: '1 1 100%' }}>
          {type.name} — inspection points
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          {answered} of {type.checklist.length} answered
        </div>
      </div>

      {groups.map((g) => (
        <div key={g.section} style={{ marginBottom: 16 }}>
          <div
            style={{
              fontWeight: 700,
              fontSize: 12,
              padding: '6px 8px',
              background: 'var(--surface-2, #f4f5f7)',
              borderRadius: 6,
              marginBottom: 4,
            }}
          >
            {g.section}
          </div>

          {g.rows.map((row) => {
            const a = checks[row.itemRef] ?? {};
            return (
              <div
                key={`${row.section}|${row.itemRef}|${row.point}`}
                style={{
                  borderBottom: '1px solid var(--rule, #e6e8ec)',
                  padding: '8px 4px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    gap: 10,
                    alignItems: 'flex-start',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    className="mono muted"
                    style={{ fontSize: 11, minWidth: 34, paddingTop: 6 }}
                  >
                    {row.itemRef === '-' ? '' : row.itemRef}
                  </span>
                  <span style={{ flex: '1 1 200px', fontSize: 13, paddingTop: 5 }}>
                    {row.point}
                  </span>

                  <span style={{ display: 'inline-flex', gap: 6 }}>
                    {TICK_VALUES.map((v) => {
                      const on = (a.tick ?? '').toUpperCase() === v;
                      const isDefect = v === 'DEFECT';
                      return (
                        <button
                          key={v}
                          type="button"
                          disabled={disabled}
                          aria-pressed={on}
                          onClick={() => onTick(row.itemRef, on ? '' : v)}
                          className={on ? 'btn btn-primary' : 'btn btn-secondary'}
                          style={{
                            height: 30,
                            fontSize: 12,
                            padding: '0 10px',
                            ...(on && isDefect
                              ? { background: '#b3261e', borderColor: '#b3261e' }
                              : {}),
                          }}
                        >
                          {v}
                        </button>
                      );
                    })}
                  </span>
                </div>

                <input
                  type="text"
                  aria-label={`Comment for ${row.itemRef}`}
                  placeholder="Comment (only if required)"
                  disabled={disabled}
                  value={a.comment ?? ''}
                  onChange={(e) => onComment(row.itemRef, e.target.value)}
                  style={{
                    marginTop: 6,
                    marginLeft: 44,
                    width: 'calc(100% - 44px)',
                    fontSize: 12,
                  }}
                />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
