'use client';

import type { ReportType } from '@/lib/reports';

/** Keyed by the report form's own field key (src/lib/report-form.ts). */
export type ReportFieldValues = Record<string, string | null | undefined>;

/**
 * THE MACHINE-SPECIFIC BOXES THE EXAMINER FILLS IN.
 *
 * Larkin, 22 Dec 2026: "other boxes must be completed during examinations -
 * Attachments, Hours, Forks Dimension and Wear, Measurements and other
 * examinations text writable field."
 *
 * So the capture screen offers the boxes the chosen report prints, and only
 * those: a mast configuration is not a question on an excavator's form, and a
 * boom length is not one on a forklift's. `type.equipment` is the form's own
 * list, read from src/lib/reports.ts.
 *
 * What the register already knows (make, serial, model, year, SWL, reach) is
 * pre-filled from the asset; the rest is blank and the examiner types it.
 * Attachments, hours, fork dimension/wear and the two free-text blocks are
 * always asked because every one of the four forms prints them.
 */



export function ReportFields({
  type,
  values,
  onChange,
  defaults,
  disabled,
}: {
  type: ReportType;
  values: ReportFieldValues;
  onChange: (key: string, value: string) => void;
  /** What the asset already holds, shown as the placeholder when blank. */
  defaults?: ReportFieldValues;
  disabled?: boolean;
}) {
  const wearIsOverall = type.wearBlock === 'overall';

  return (
    <div>
      <div className="eyebrow" style={{ marginBottom: 10 }}>
        {type.name} — equipment details
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        {type.equipment.map((f) => (
          <div className="field" key={f.key} style={{ marginBottom: 0 }}>
            <label htmlFor={`rf-${f.key}`}>{f.label}</label>
            <input
              id={`rf-${f.key}`}
              type="text"
              disabled={disabled}
              value={values[f.key] ?? ''}
              placeholder={defaults?.[f.key] ? String(defaults[f.key]) : f.hint ?? ''}
              onChange={(e) => onChange(f.key, e.target.value)}
            />
          </div>
        ))}
      </div>

      {/* Forks / Overall wear — the two measurements the forms print, plus the
          other-tests block. These are on the form as its own line, so they are
          asked of every report type. */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
          marginTop: 14,
        }}
      >
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="rf-forks_dimension">
            {wearIsOverall ? 'Overall — dimension' : 'Forks — dimension'}
          </label>
          <input
            id="rf-forks_dimension"
            type="text"
            disabled={disabled}
            value={values.forks_dimension ?? ''}
            placeholder="e.g. 1070 x 100 x 45"
            onChange={(e) => onChange('forks_dimension', e.target.value)}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="rf-forks_wear">
            {wearIsOverall ? 'Overall — wear' : 'Forks — wear'}
          </label>
          <input
            id="rf-forks_wear"
            type="text"
            disabled={disabled}
            value={values.forks_wear ?? ''}
            placeholder="e.g. 8mm / 500mm"
            onChange={(e) => onChange('forks_wear', e.target.value)}
          />
        </div>
      </div>

      <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
        <label htmlFor="rf-other_tests">Other tests performed / comments</label>
        <input
          id="rf-other_tests"
          type="text"
          disabled={disabled}
          value={values.other_tests ?? ''}
          placeholder="e.g. Brake test on 1:10 slope"
          onChange={(e) => onChange('other_tests', e.target.value)}
        />
      </div>

      <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
        <label htmlFor="rf-additional_information">
          Measurements and other examinations
        </label>
        <textarea
          id="rf-additional_information"
          rows={3}
          disabled={disabled}
          value={values.additional_information ?? ''}
          placeholder="Anything else the report should record"
          onChange={(e) => onChange('additional_information', e.target.value)}
        />
      </div>
    </div>
  );
}
