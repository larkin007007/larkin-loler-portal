import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { CreateTypeForm, TypeRow, type ExaminationType } from './forms';

/**
 * Examination types — add, change, remove.
 *
 * Asked for by Larkin, 21 Dec 2026:
 *
 *   "need ability change test types i.e. add remove change. New screen for
 *    this area ... The three main examinations for lifting accessories will be
 *    6 monthly, 12 monthly & after Exceptional Circumstances"
 *
 * WHAT THIS SCREEN IS
 *
 *   The list of examinations this organisation performs. It drives the
 *   Examination type dropdown on the capture screen, and it supplies the
 *   answers printed on the report of thorough examination — which of "within an
 *   interval of 6 months", "within an interval of 12 months", "in accordance
 *   with an examination scheme" and "after the occurrence of exceptional
 *   circumstances" this type of examination says YES to.
 *
 * WHY THE INTERVAL MATTERS
 *
 *   `default_interval_months` is what sets the next-due date. Before this
 *   screen existed the capture form added six months to everything, so a
 *   12-monthly examination produced a certificate with a six-month expiry and
 *   the register then showed a machine as due a year early. The reference
 *   certificate has 01/05/2025 → 01/11/2025, which is six calendar months, and
 *   that is the arithmetic now: calendar months, not 182 days.
 *
 * THE THREE THAT SHIP WITH IT
 *
 *   Migration 020 seeds THOROUGH_6M, THOROUGH_12M and EXCEPTIONAL for every
 *   organisation. They are ordinary rows — rename them, change the interval,
 *   retire them, add your own.
 *
 * AN EXAMINATION TYPE THAT IS NOT ON THE LIST
 *
 *   `inspections.examination_type` is free text, so a register imported from
 *   another system may quote a phrase this list has never heard of. Any such
 *   value is shown at the bottom with a count, because otherwise it is invisible
 *   and the phrase can never be retired or corrected.
 */

type UsedElsewhere = { examination_type: string; n: number };

export default async function ExaminationTypesPage() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const data = await withTenant(tenantOf(user), async (c) => {
    const types = await c.query<{
      id: string;
      code: string;
      label: string;
      default_interval_months: number | null;
      sort_order: number;
      is_active: boolean;
      answers_json: Record<string, string> | null;
      report_type: string;
      uses: number;
    }>(
      // `uses` counts both the code and the label, because a row written before
      // the code existed carries the label text and one written after carries
      // the code. Counting one of them would report "never used" for a type that
      // is quoted by every inspection in the register.
      `SELECT t.id, t.code, t.label, t.default_interval_months, t.sort_order,
              t.is_active, t.answers_json, t.report_type,
              (SELECT count(*)::int FROM inspections i
                WHERE i.organisation_id = t.organisation_id
                  AND (i.examination_type = t.code OR i.examination_type = t.label)) AS uses
         FROM examination_types t
        ORDER BY t.sort_order, t.label COLLATE "C"`
    );

    // Text in the data that no row accounts for.
    const stray = await c.query<{ examination_type: string; n: number }>(
      `SELECT i.examination_type, count(*)::int AS n
         FROM inspections i
        WHERE NOT EXISTS (
                SELECT 1 FROM examination_types t
                 WHERE t.organisation_id = i.organisation_id
                   AND (i.examination_type = t.code OR i.examination_type = t.label))
        GROUP BY i.examination_type
        ORDER BY n DESC`
    );

    return { types: types.rows, stray: stray.rows };
  });

  const nextOrder =
    data.types.reduce((max, t) => Math.max(max, t.sort_order), 0) + 10;

  return (
    <Shell
      nav={staffNav(user)}
      title="Examination types"
      scope={admin ? 'admin' : 'examiner'}
    >
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Examination types
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6 }}>
        The examinations this organisation carries out. This list is the
        Examination type dropdown on the capture screen, and each entry says what
        its report prints and how far ahead it sets the next due date.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, fontSize: 12 }}>
        Changing a name here does not rewrite a certificate that has already been
        issued — a certificate is a record of what was signed on the day.
      </p>

      {data.types.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center', marginBottom: 20 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>No examination types yet.</p>
          <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
            Add one below. A 6-monthly and a 12-monthly thorough examination are
            the usual starting pair.
          </p>
        </div>
      ) : (
        <div style={{ marginBottom: 20 }}>
          {data.types.map((t) => (
            <TypeRow key={t.id} t={t as ExaminationType} />
          ))}
        </div>
      )}

      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>
          Add an examination type
        </h2>
        <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>
          The interval is in calendar months: a 6-monthly examination examined on
          the 1st of May is next due on the 1st of November. Leave the interval
          empty for a type that sets no next due date of its own, such as an
          examination after an incident.
        </p>
        <CreateTypeForm nextOrder={nextOrder} />
      </div>

      {data.stray.length > 0 && (
        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>
            Types found in your records that are not on this list
          </h2>
          <p className="muted" style={{ margin: '0 0 14px', fontSize: 13 }}>
            These phrases are stored on existing examinations but do not match
            any type above — usually because the register was imported. They are
            left exactly as they were: nothing has been rewritten.
          </p>
          <table className="data">
            <thead>
              <tr>
                <th>Examination type in the data</th>
                <th style={{ textAlign: 'right' }}>Examinations</th>
              </tr>
            </thead>
            <tbody>
              {data.stray.map((s) => (
                <tr key={s.examination_type}>
                  <td>{s.examination_type}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>
                    {s.n}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
