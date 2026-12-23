'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  offlineDb,
  newClientUuid,
  type CachedAsset,
  type DraftInspection,
} from '@/lib/offline/db.client';
import { fetchAssetCache, fetchExamTypes, fetchWorkQueue, fetchPremisesAddresses, type QueuedAsset, type PremisesAddress } from './sync-actions';
import { LabelPrintButton } from '@/components/LabelPrint';
import { ReportChecklist, type ReportChecks } from './ReportChecklist';
import { ReportFields } from './ReportFields';
import { reportType } from '@/lib/reports';
import type { ReportFieldValues } from './ReportFields';
import { processPhoto, humanBytes } from '@/lib/offline/photo.client';
import { runSync, countPending, startSyncLoop } from '@/lib/offline/sync.client';
import {
  nextQueuedAsset,
  outstandingCount,
  positionInQueue,
} from '@/lib/offline/queue-next';
import {
  FALLBACK_EXAM_TYPES,
  nextDueFor,
  type ExamType,
} from '@/lib/exam-types';

/**
 * The offline capture form.
 *
 * Spec Ch.7 non-negotiables that are visibly implemented here rather than
 * merely described:
 *
 *   "The offline queue is a designed screen, not a toast."  -> a persistent
 *        status strip at the top showing connection, pending count and save
 *        state. Not a snackbar that disappears.
 *
 *   "Autosave to local storage, restore on open, no data questions."  -> every
 *        change writes to IndexedDB through autosaveDraft(), debounced by under
 *        a second, so a battery death loses at most one keystroke.
 *
 *   "Minimum 48px touch targets, ideally 56px for primary actions."  -> the
 *        primary Save & queue button is a full-height 56px target at the bottom
 *        of the screen, in the lower third where a gloved thumb reaches.
 *
 *   "Assume the app is opened in airplane-mode conditions."  -> the screen
 *        never waits on a network call to become usable. The asset list loads
 *        from the IndexedDB cache; a background refresh is optional.
 *
 *   "Which asset is being examined, by tag and description"  -> the sticky
 *        header repeats the chosen asset whenever you scroll.
 */

type FieldValue = string;

/**
 * The examination types are NOT a constant any more.
 *
 * They were four strings here until 21 Dec 2026, when Larkin asked for
 * "ability change test types i.e. add remove change. New screen for this area".
 * The list is now a table (migration 020), edited at /app/examination-types,
 * and fetched with the register so the form works offline.
 *
 * FALLBACK_EXAM_TYPES (lib/exam-types.ts) is the same three rows migration 020
 * seeds, kept in code so the form still works if the migration has not been
 * applied yet or the first fetch fails on a bad connection.
 */

export function ExamineClient({
  initialAssetId,
}: {
  initialAssetId?: string;
} = {}) {
  // NOTE: offlineDb() is NOT called here. A client component still renders once
  // on the server, where indexedDB does not exist — calling it at render time
  // throws "offlineDb() is browser-only" and the whole route 500s. It is
  // resolved inside effects and callbacks instead, which only run in the
  // browser.

  // ---- state -------------------------------------------------------------
  const [assets, setAssets] = useState<CachedAsset[]>([]);
  const [restoring, setRestoring] = useState(true);
  const [online, setOnline] = useState(true);
  const [queueDepth, setQueueDepth] = useState(0);

  const [draftUuid, setDraftUuid] = useState<string | null>(null);
  const [assetId, setAssetId] = useState('');
  // The list of examinations this organisation offers, cached in IndexedDB.
  const [examTypes, setExamTypes] = useState<ExamType[]>(FALLBACK_EXAM_TYPES);
  // What is selected: the CODE, so renaming a type does not detach a draft.
  const [examinationType, setExaminationType] = useState(FALLBACK_EXAM_TYPES[1].code);
  const [result, setResult] = useState<'' | 'pass' | 'pass_defects' | 'fail'>('');
  const [notes, setNotes] = useState<FieldValue>('');

  // ---- the six answers the report prints --------------------------------
  //
  // Larkin, 22 Dec 2026: "Is this the first examination after installation or
  // assembly at a new site or location? - this needs to be changeable during
  // test although default to No. upon yes additional question ... with answer
  // options Yes / No. again during test the following need to be adjustable
  // with defaults as shown currently".
  //
  // These are REPORT CONTENT, not examiner opinion: they are printed verbatim
  // in the boxes of a statutory form. So they are form fields with defaults,
  // not computed values — and the defaults are the ordinary case, which is the
  // case the sample report showed.
  const [firstAfterInstall, setFirstAfterInstall] = useState<'YES' | 'NO'>('NO');
  const [installedCorrectly, setInstalledCorrectly] = useState<'YES' | 'NO'>('YES');
  const [defectText, setDefectText] = useState('NONE');
  const [dangerText, setDangerText] = useState('N/A');
  const [repairText, setRepairText] = useState('N/A');
  const [testsText, setTestsText] = useState('NONE');

  // ---- the machine-specific report: ticks and equipment boxes ------------
  //
  // Larkin, 22 Dec 2026: "all to be input or tickable during examination".
  // Empty until the examiner answers: nothing is pre-ticked.
  const [reportChecks, setReportChecks] = useState<ReportChecks>({});
  const [reportFields, setReportFields] = useState<ReportFieldValues>({});

  // ---- the premises address ---------------------------------------------
  const [premisesList, setPremisesList] = useState<PremisesAddress[]>([]);
  const [premisesDirty, setPremisesDirty] = useState(false);
  const [premisesText, setPremisesText] = useState('');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  const [lastPhotoInfo, setLastPhotoInfo] = useState<string | null>(null);

  // ---- the work queue ----------------------------------------------------
  // Ch.7's examiner is gloved, in a basement, with a list. The queue is that
  // list. Held here so Save can move straight on to the next asset — asked for
  // 18 Dec 2026: "when in a queue and an examiner starts testing as they
  // proceed I want it to automatically start the next test."
  const [queue, setQueue] = useState<QueuedAsset[]>([]);
  /**
   * Assets examined in this session, so the queue can skip them.
   *
   * A Set in state, not a ref: the progress line ("3 of 7 done") and the
   * dropdown both have to re-render when it changes. Seeded on boot from the
   * rows the server says were examined earlier today, so a reload in the middle
   * of a visit does not offer the same asset all over again.
   */
  const [done, setDone] = useState<Set<string>>(new Set());
  /** Shown above the form for a few seconds after the queue moves on. */
  const [advanceNote, setAdvanceNote] = useState<string | null>(null);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === assetId) ?? null,
    [assets, assetId]
  );

  /**
   * THE DEFAULT "Address of premises at which the examination was made".
   *
   * Larkin, 22 Dec 2026: "Address of premises needs to be default to location of
   * the asset with the address of the customer and an option to change this".
   *
   * So: the asset's own site name (where the machine is) followed by the
   * customer's address (their postal address, which is the address a report
   * quotes). Where the asset has no site on file, the customer's address alone
   * — a report with a blank premises box is a report an inspector asks about,
   * and the customer's address is at least a real place.
   */
  const defaultPremises = useMemo(() => {
    const a = selectedAsset;
    if (!a) return '';
    const head = (a.siteName ?? '').trim();
    const body = ((a.siteAddress ?? a.customerAddress) ?? '').trim();
    if (head && body && !body.toLowerCase().includes(head.toLowerCase())) {
      return `${head}\n${body}`;
    }
    return body || head;
  }, [selectedAsset]);

  // The field shows what the examiner typed; until they type, it shows the
  // default. `premisesDirty` is what makes that distinction — a default that
  // silently overwrites an edit would be worse than no default at all.
  const premisesValue = premisesDirty ? premisesText : defaultPremises;

  /**
   * The examination type currently chosen, looked up in the list.
   *
   * Null when the stored value is not on the list — an imported inspection, or a
   * draft written before the types were configurable. The form then shows the
   * stored phrase unchanged (see the extra <option> in the dropdown) and the
   * next due date falls back to the short placeholder rather than crashing.
   */
  const selectedType = useMemo(
    () =>
      examTypes.find((t) => t.code === examinationType) ??
      examTypes.find((t) => t.label === examinationType) ??
      null,
    [examTypes, examinationType]
  );

  /**
   * Which report layout the chosen examination type prints. reportType()
   * falls back to the statutory LOLER form, so a type cached before report
   * types existed — or a type with no report_type — shows the checklist-free
   * form it always did.
   */
  const activeReport = useMemo(
    () => reportType(selectedType?.reportType ?? 'LOLER'),
    [selectedType]
  );

  const saveTimer = useRef<number | null>(null);

  // ---- boot: restore any in-progress draft, load the register from cache --
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const db = offlineDb();
      setOnline(navigator.onLine);

      // ---- the examination types -------------------------------------------
      // Read the cache first, then refresh. The list decides the next due date
      // and the answers printed on the report, so it must be present before the
      // first Save — and it must be present with no signal, which is why it is
      // in IndexedDB and not only on the server.
      const typeCache = await db.examTypes.toArray();
      if (!cancelled && typeCache.length > 0) {
        setExamTypes(
          typeCache
            .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
            .map((t) => ({
              code: t.code,
              label: t.label,
              defaultIntervalMonths: t.defaultIntervalMonths,
              sortOrder: t.sortOrder,
              answers: t.answers,
            }))
        );
      }
      if (navigator.onLine) {
        try {
          const fresh = await fetchExamTypes();
          if (fresh.length > 0) {
            await db.examTypes.clear();
            await db.examTypes.bulkPut(
              fresh.map((t) => ({ ...t, cachedAt: new Date().toISOString() }))
            );
            if (!cancelled) setExamTypes(fresh as ExamType[]);
          }
        } catch {
          // Migration 020 not applied, or no connection. The cache (or the
          // compiled-in fallback) stands.
        }
      }

      // The register comes from IndexedDB FIRST. Ch.7: "First paint must not
      // depend on the network." If the cache is empty (a fresh install) we try
      // the network once; if that fails we still render, with an empty list.
      const cached = await db.assets.toArray();
      if (!cancelled) setAssets(cached);

      // The work queue: cached copy first, so the form can start the next asset
      // with no signal. This is what `queueCache` is for — it is read again
      // further down to choose the opening asset.
      let queueCache: QueuedAsset[] = await db.queue.toArray();

      if (navigator.onLine) {
        try {
          const fresh = await fetchAssetCache();
          await db.assets.clear();
          await db.assets.bulkPut(
            fresh.map((a) => ({ ...a, cachedAt: new Date().toISOString() }))
          );
          if (!cancelled) setAssets(await db.assets.toArray());
        } catch {
          // no network, or the session expired: the cache is still usable
          if (!cancelled) setAssets(cached);
        }

        // The work queue. Fetched alongside the register and for the same
        // reason: it decides what the form does after Save, so it has to be
        // here before the first Save. A failure is not an error the examiner
        // should see — an empty queue simply means "pick the asset yourself",
        // which is what this screen did before there was a queue.
        try {
          // THE PREMISES ADDRESS LIST
          //
          // Cached beside the register so the picker on the capture form fills
          // with no signal. Failure here is silent: an empty list simply means
          // the examiner types the address, which is what they did before the
          // list existed.
          const pa = await fetchPremisesAddresses();
          await db.premises!.clear();
          await db.premises!.bulkPut(
            pa.map((x) => ({ ...x, cachedAt: new Date().toISOString() }))
          );
          if (!cancelled) setPremisesList(pa);
        } catch {
          // offline, or the migration is not applied yet: the cache stands.
        }

        try {
          const q = await fetchWorkQueue();
          queueCache = q;
          await db.queue.clear();
          await db.queue.bulkPut(
            q.map((x) => ({ ...x, cachedAt: new Date().toISOString() }))
          );
          if (!cancelled) {
            setQueue(q);
            // Anything the server says was examined today is already done. The
            // date is the server's, so two devices in a plant room agree.
            setDone(new Set(q.filter((x) => x.examinedToday).map((x) => x.assetId)));
          }
        } catch {
          if (!cancelled) {
            // Offline fallback: the cache is the queue.
            setQueue(queueCache);
            setDone(
              new Set(queueCache.filter((x) => x.examinedToday).map((x) => x.assetId))
            );
          }
        }
      } else if (!cancelled && queueCache.length > 0) {
        setQueue(queueCache);
        setDone(
          new Set(queueCache.filter((x) => x.examinedToday).map((x) => x.assetId))
        );
      }
      // Restore a draft that was open when the app was last killed.
      const open = await db.drafts
        .where('status')
        .anyOf('editing', 'failed')
        .toArray();

      if (open.length > 0 && !cancelled) {
        const d = open.sort((a, b) =>
          b.deviceUpdatedAt.localeCompare(a.deviceUpdatedAt)
        )[0];
        setDraftUuid(d.clientUuid);
        setAssetId(d.assetId);
        setExaminationType(d.examinationType || FALLBACK_EXAM_TYPES[1].code);
        setResult((d.result as typeof result) || '');
        setNotes(String(d.formData?.notes ?? ''));
        // Restore the six answers and the premises too, so a reloaded draft is
        // the same examination the examiner left.
        setDefectText(String(d.formData?.defects ?? 'NONE'));
        setDangerText(String(d.formData?.defectCouldBecomeDanger ?? 'N/A'));
        setRepairText(String(d.formData?.repairRequired ?? 'N/A'));
        setTestsText(String(d.testsCarriedOut ?? d.formData?.testsCarriedOut ?? 'NONE'));
        // The machine-specific ticks and equipment boxes, so a reloaded draft
        // is the same examination the examiner left.
        setReportChecks((d.reportChecks ?? {}) as ReportChecks);
        setReportFields((d.reportFields ?? {}) as ReportFieldValues);
        setFirstAfterInstall(
          (d.reportAnswers?.first_after_install as 'YES' | 'NO') === 'YES'
            ? 'YES'
            : 'NO'
        );
        setInstalledCorrectly(
          (d.reportAnswers?.installed_correctly as 'YES' | 'NO') === 'NO' ? 'NO' : 'YES'
        );
        if (d.premisesAddress) {
          setPremisesText(d.premisesAddress);
          setPremisesDirty(true);
        }
        setSavedAt(d.deviceUpdatedAt);
        setPhotoCount(
          await db.photos.where('draftClientUuid').equals(d.clientUuid).count()
        );
      } else if (!cancelled) {
        // nothing to restore: start a new draft id straight away so that the
        // very first keystroke has somewhere to land
        setDraftUuid(newClientUuid());
        // arrived from "Examine this equipment now" — pre-pick the asset.
        if (initialAssetId) {
          setAssetId(initialAssetId);
        } else if (queueCache.length > 0) {
          // THE QUEUE IS ALREADY OPEN. Nothing was being worked on, nothing was
          // named in the URL, and there is a list of assets the office wants
          // examined: start at the top of it rather than at an empty dropdown.
          // This is the other half of "automatically start the next test" — the
          // first one has to start itself too.
          const doneNow = new Set(
            queueCache.filter((x) => x.examinedToday).map((x) => x.assetId)
          );
          const first = nextQueuedAsset(queueCache, null, doneNow);
          if (first) {
            setAssetId(first.assetId);
            autosave({
              assetId: first.assetId,
              assetTag: first.assetTag,
              description: first.description,
            });
          }
        }
      }

      const pending = await countPending();
      if (!cancelled) setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);
      if (!cancelled) setRestoring(false);
    }

    void boot();
    startSyncLoop();

    const onOnline = () => {
      setOnline(true);
      void runSync().then(async () => {
        const p = await countPending();
        setQueueDepth(p.pendingDrafts + p.pendingPhotos);
      });
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- autosave ----------------------------------------------------------
  // Ch.7: "Every field change persists locally within a second." Debounced at
  // 400ms, so a burst of typing is one write, and a battery death in the middle
  // of a sentence loses at most the last four characters.
  const autosave = useCallback(
    (patch: Partial<DraftInspection>) => {
      if (!draftUuid) return;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        const db = offlineDb();
        setSaving(true);
        const existing = await db.drafts.get(draftUuid);
        const now = new Date().toISOString();
        const asset = assets.find((a) => a.id === (patch.assetId ?? assetId));

        const next: DraftInspection = {
          clientUuid: draftUuid,
          assetId: patch.assetId ?? assetId,
          assetTag: patch.assetTag ?? asset?.assetTag ?? existing?.assetTag ?? '',
          description: patch.description ?? asset?.description ?? existing?.description ?? '',
          examinationType: patch.examinationType ?? examinationType,
          result: patch.result ?? (result as DraftInspection['result']),
          examinedAt: patch.examinedAt ?? existing?.examinedAt ?? now,
          nextDueAt: patch.nextDueAt ?? existing?.nextDueAt ?? '',
          capturedAt: existing?.capturedAt ?? null,
          formData: { ...(existing?.formData ?? {}), ...(patch.formData ?? {}), notes },
          // Carried through, not rebuilt: the ticks and equipment boxes are
          // written by their own handlers, and a keystroke in the notes field
          // must not drop them.
          reportChecks: patch.reportChecks ?? existing?.reportChecks ?? null,
          reportFields: patch.reportFields ?? existing?.reportFields ?? null,
          deviceUpdatedAt: now,
          serverVersion: existing?.serverVersion ?? null,
          status: existing?.status === 'synced' ? 'synced' : 'editing',
          lastError: existing?.lastError ?? null,
          attempts: existing?.attempts ?? 0,
          serverInspectionId: existing?.serverInspectionId ?? null,
          certificateState: existing?.certificateState ?? null,
        };

        await db.drafts.put(next);
        setSavedAt(now);
        setSaving(false);
      }, 400);
    },
    [draftUuid, assetId, assets, examinationType, result, notes]
  );

  // ---- the machine-specific report: ticks and equipment boxes -------------
  //
  // Larkin, 22 Dec 2026: "for all the tick boxes must be manually pressed and
  // comments to be written if required." So a tick is only ever set by a press,
  // and a press on an already-set tick clears it — a mistap on a gloved thumb
  // has to be undoable without a separate control.
  const setCheckTick = useCallback(
    (itemRef: string, tick: string) => {
      setReportChecks((prev) => {
        const next: ReportChecks = { ...prev, [itemRef]: { ...(prev[itemRef] ?? {}), tick } };
        // Drop the row entirely when both parts are empty, so the count of
        // answered points and the size of what is synced stay honest.
        if (!next[itemRef].tick && !String(next[itemRef].comment ?? '').trim()) {
          delete next[itemRef];
        }
        autosave({ reportChecks: next });
        return next;
      });
    },
    [autosave]
  );

  const setCheckComment = useCallback(
    (itemRef: string, comment: string) => {
      setReportChecks((prev) => {
        const next: ReportChecks = { ...prev, [itemRef]: { ...(prev[itemRef] ?? {}), comment } };
        if (!next[itemRef].tick && !comment.trim()) delete next[itemRef];
        autosave({ reportChecks: next });
        return next;
      });
    },
    [autosave]
  );

  const setReportField = useCallback(
    (key: string, value: string) => {
      setReportFields((prev) => {
        const next: ReportFieldValues = { ...prev, [key]: value };
        autosave({ reportFields: next });
        return next;
      });
    },
    [autosave]
  );

  // ---- actions -----------------------------------------------------------
  function chooseAsset(id: string) {
    setAssetId(id);
    // A different asset is a different yard: the premises default has to follow
    // it, so an edit made for the last machine does not travel to this one.
    setPremisesDirty(false);
    setPremisesText('');
    const a = assets.find((x) => x.id === id);

    /**
     * Default the examination type to the one this machine was last examined
     * under (Larkin, 22 Dec 2026).
     *
     * The cached value is whatever the last inspection recorded — a code when
     * the capture screen sent one, a label when a type was picked before codes
     * were stored — so both are matched here. Only set when the type is still
     * in the list: a type since deleted must not silently select nothing and
     * leave the form looking filled in.
     */
    const last = a?.lastExaminationType ?? null;
    if (last) {
      const match =
        examTypes.find((t) => t.code === last) ??
        examTypes.find((t) => t.label === last);
      if (match) {
        // A type carries its own interval, so the next-due date moves with it.
        setExaminationType(match.code);
      }
    }

    autosave({
      assetId: id,
      assetTag: a?.assetTag ?? '',
      description: a?.description ?? '',
    });
  }

  async function attachPhoto(file: File) {
    if (!draftUuid) return;
    setLastPhotoInfo('Downscaling…');
    const db = offlineDb();
    const processed = await processPhoto(file);

    const clientPhotoId = newClientUuid();
    await db.photos.put({
      clientPhotoId,
      draftClientUuid: draftUuid,
      filename: file.name || `${clientPhotoId}.jpg`,
      mimeType: processed.mimeType,
      blob: processed.blob,
      bytes: processed.bytesAfter,
      status: 'queued',
      bytesSent: 0,
      lastError: null,
    });

    // Ch.7: "shows the file size so the examiner trusts it went small"
    setLastPhotoInfo(
      `${humanBytes(processed.bytesBefore)} → ${humanBytes(processed.bytesAfter)}` +
        (processed.width
          ? ` · ${processed.width}×${processed.height}`
          : '')
    );
    const n = await db.photos.where('draftClientUuid').equals(draftUuid).count();
    setPhotoCount(n);
    const pending = await countPending();
    setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);
  }

  /** Ch.7 flow shape ends at "record result → photograph defects → sign → issue",
   *  and Ch.16 says the issue is held until sync. So this QUEUES rather than
   *  issues: the record is marked ready, and the sync engine takes it from here. */
  async function saveAndQueue() {
    if (!draftUuid || !assetId || !result) return;
    const now = new Date().toISOString();

    const db = offlineDb();
    const existing = await db.drafts.get(draftUuid);
    // THE NEXT DUE DATE COMES FROM THE TYPE, NOT FROM A FIXED SIX MONTHS.
    //
    // Until 21 Dec 2026 this was `setMonth(+6)` for everything, so a 12-monthly
    // thorough examination produced a certificate that expired in six months and
    // the register then showed the machine as due a year early. The interval is
    // a property of the examination type (migration 020) and the arithmetic is
    // calendar months — the reference report goes 01/05/2025 -> 01/11/2025.
    //
    // An exceptional-circumstances examination sets no interval of its own, so
    // nextDue stays 7 days out as a placeholder the office must correct — the
    // certificate prints whatever is stored, and the register needs *a* date.
    const nextDueDate = nextDueFor(new Date(), selectedType);
    const nextDue = nextDueDate ?? new Date(Date.now() + 7 * 86_400_000);

    await db.drafts.put({
      clientUuid: draftUuid,
      assetId,
      assetTag: selectedAsset?.assetTag ?? existing?.assetTag ?? '',
      description: selectedAsset?.description ?? existing?.description ?? '',
      examinationType,
      result,
      examinedAt: now,
      nextDueAt: nextDue.toISOString().slice(0, 10),
      // How the date was worked out, so a report printed later can say
      // "within an interval of 6 months" truthfully even if the type's default
      // has since been edited.
      intervalMonths: selectedType?.defaultIntervalMonths ?? null,
      capturedAt: now,
      formData: { ...(existing?.formData ?? {}), notes },
      // The name is the first line — and a comma is a line break as far as the
      // certificate is concerned, so "Unit 7, Dockside Estate" is named by its
      // first part, not by the whole string. See addressLines() in certificate.ts.
      premisesName: (premisesValue.split(/[\n,]/)[0] ?? '').trim() || null,
      premisesAddress: premisesValue.trim() || null,
      // The four answers the report prints about the interval and the scheme
      // come from the chosen examination type, plus the two new ones the
      // examiner answered on the form.
      reportAnswers: {
        ...(selectedType?.answers ?? {}),
        first_after_install: firstAfterInstall,
        installed_correctly:
          firstAfterInstall === 'YES' ? installedCorrectly : 'N/A',
      },
      testsCarriedOut: testsText.trim() || 'NONE',
      // The machine-specific checklist and equipment boxes. Left null for the
      // statutory LOLER form, which has neither — a null is "no checklist",
      // and the database constraint allows it.
      reportChecks:
        Object.keys(reportChecks).length > 0 ? reportChecks : null,
      reportFields:
        Object.keys(reportFields).filter((k) => String(reportFields[k] ?? '').trim() !== '')
          .length > 0
          ? reportFields
          : null,
      deviceUpdatedAt: now,
      serverVersion: existing?.serverVersion ?? null,
      status: 'ready',
      lastError: null,
      attempts: existing?.attempts ?? 0,
      serverInspectionId: existing?.serverInspectionId ?? null,
      certificateState: existing?.certificateState ?? null,
    });

    // ---- move on to the next one -----------------------------------------
    // Asked for 18 Dec 2026: "when in a queue and an examiner starts testing as
    // they proceed I want it to automatically start the next test."
    //
    // `next` is worked out from the asset just finished and the set that
    // already includes it, so the answer can never be the asset still on screen.
    // It is computed BEFORE the state is reset, and the finished asset is added
    // to `done` in the same breath — a person who presses Save twice quickly
    // must not have the second press wipe the fields of the asset that just
    // opened.
    const finished = assetId;
    const doneNow = new Set(done);
    doneNow.add(finished);
    setDone(doneNow);
    const next = nextQueuedAsset(queue, finished, doneNow);

    // A fresh draft id so the examiner can immediately start the next asset.
    setDraftUuid(newClientUuid());
    setResult('');
    setNotes('');
    setPhotoCount(0);
    setLastPhotoInfo(null);
    setSavedAt(null);
    // Back to the defaults for the next asset: the four defect rows and the
    // first-examination question are about ONE machine, and a "NONE" carried
    // over a defect finding from the last one would be a false statement on a
    // statutory report. The premises default follows the new asset by itself
    // (chooseAsset below clears the dirty flag).
    setDefectText('NONE');
    setDangerText('N/A');
    setRepairText('N/A');
    setTestsText('NONE');
    setFirstAfterInstall('NO');
    setInstalledCorrectly('YES');
    setPremisesDirty(false);
    setPremisesText('');

    if (next) {
      // Straight in. No dialog, no "continue" button: the queue is the plan and
      // the next line of it is already the thing the examiner came out to do.
      setAssetId(next.assetId);
      setAdvanceNote(
        `Saved. Next: ${next.assetTag} — ${next.description} (${next.customerName}).`
      );
      autosave({
        assetId: next.assetId,
        assetTag: next.assetTag,
        description: next.description,
      });
    } else {
      setAssetId('');
      setAdvanceNote(
        queue.length === 0
          ? null
          : outstandingCount(queue, doneNow) === 0
            ? `Saved. That was the last one on the work queue — all ${queue.length} done.`
            : 'Saved.'
      );
    }

    const pending = await countPending();
    setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);

    if (navigator.onLine) void runSync();
  }

  if (restoring) {
    return (
      <div className="card" style={{ padding: 32 }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Restoring your work…</p>
        <p className="muted" style={{ marginTop: 8 }}>
          Any examination open on this device is coming back from local storage.
        </p>
      </div>
    );
  }

  const remaining = outstandingCount(queue, done);
  const here = assetId ? positionInQueue(queue, assetId) : null;
  const queuedIds = new Set(queue.map((q) => q.assetId));

  /**
   * Move to the next outstanding asset without saving.
   *
   * The other half of auto-advance. Somebody who opens an asset, finds the
   * customer has taken it out of service, or is interrupted before recording a
   * result, needs a way past it that is not "save a lie". This skips forward
   * exactly like Save does but without marking anything done.
   */
  function skipToNext() {
    const next = nextQueuedAsset(
      queue,
      assetId || null,
      // The asset on screen is skipped but NOT marked done: "skip" means "not
      // now", not "finished".
      new Set([...done, ...(assetId ? [assetId] : [])])
    );
    if (!next) {
      setAdvanceNote(
        queue.length === 0
          ? null
          : `Nothing left on the work queue that is not already done — ${remaining} still outstanding.`
      );
      return;
    }
    setAssetId(next.assetId);
    setResult('');
    setNotes('');
    setPhotoCount(0);
    setLastPhotoInfo(null);
    autosave({
      assetId: next.assetId,
      assetTag: next.assetTag,
      description: next.description,
    });
    setAdvanceNote(`Skipped to ${next.assetTag} — ${next.description}.`);
  }

  return (
    <div style={{ maxWidth: 720 }}>
      {/* ---- the queue strip. Ch.7: "a designed screen, not a toast" ---- */}
      <section
        className="card"
        style={{
          padding: '12px 16px',
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          borderColor: online ? 'var(--border)' : 'var(--st-due-border)',
          background: online ? 'var(--surface-raised)' : 'var(--st-due-bg)',
        }}
      >
        <span
          className={`pill ${online ? 'pill-in_test' : 'pill-due_soon'}`}
          style={{ fontWeight: 700 }}
        >
          {online ? '● Online' : '○ Offline'}
        </span>
        <span style={{ fontSize: 13, color: online ? 'var(--text-muted)' : 'var(--st-due-text)' }}>
          {queueDepth === 0
            ? 'Nothing waiting on this device.'
            : `${queueDepth} item${queueDepth === 1 ? '' : 's'} waiting to upload.`}
        </span>
        {saving ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Saving…
          </span>
        ) : savedAt ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Saved locally {new Date(savedAt).toLocaleTimeString('en-GB')}
          </span>
        ) : null}
      </section>

      {/* ---- the work queue ------------------------------------------------
          A designed strip, not a toast — the same rule Ch.7 sets for the upload
          queue. It says three things and nothing else: how many are on the list,
          how far through it this device is, and where the asset on screen sits.
          The progress is the whole point of the feature: an examiner working a
          morning's list wants to know whether they are nearly finished.

          Nothing here is a button that removes an entry. Taking an asset off
          the queue is an office decision made on the work queue page; this
          screen only moves through the list. */}
      {queue.length > 0 ? (
        <section
          className="card"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span className="eyebrow" style={{ margin: 0 }}>
            Work queue
          </span>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {remaining === 0
              ? `All ${queue.length} done`
              : `${queue.length - remaining} of ${queue.length} done`}
          </span>
          {here ? (
            <span className="muted" style={{ fontSize: 12 }}>
              on number {here.index} of {here.total}
            </span>
          ) : null}
          <span style={{ flex: '1 1 auto' }} />
          {remaining > 0 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={skipToNext}
              style={{ height: 36 }}
              title="Move to the next asset on the work queue without recording a result"
            >
              {assetId ? 'Skip to next' : 'Start the queue'}
            </button>
          ) : null}
          {/* 7 of 7: a bar, because "6 of 7" and "7 of 7" look alike at a glance */}
          <div
            aria-hidden="true"
            style={{
              width: '100%',
              height: 4,
              background: 'var(--surface-sunken)',
              borderRadius: 999,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${Math.round(((queue.length - remaining) / queue.length) * 100)}%`,
                height: '100%',
                background: 'var(--st-in-text)',
                transition: 'width 240ms ease',
              }}
            />
          </div>
        </section>
      ) : null}

      {/* What Save just did. Deliberately in the flow and not a toast: the form
          below it has just changed under the person's hands, and the sentence
          is the only thing that says why. It stays until the next action
          replaces it, because the next thing the examiner does may be several
          minutes of work on the asset that just opened. */}
      {advanceNote ? (
        <div
          className="card"
          role="status"
          aria-live="polite"
          style={{
            padding: '10px 14px',
            marginBottom: 20,
            borderLeft: '4px solid var(--st-in-text, #0a7a45)',
            fontSize: 13,
          }}
        >
          {advanceNote}
        </div>
      ) : null}

      {/* ---- sticky identity, Ch.7 "what must be visible at all times" ---- */}
      {selectedAsset && (
        <section
          className="card"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            position: 'sticky',
            top: 0,
            zIndex: 5,
          }}
        >
          <div className="eyebrow">Examining</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
            <span className="mono" style={{ fontWeight: 700, fontSize: 16 }}>
              {selectedAsset.assetTag}
            </span>
            <span style={{ fontSize: 14 }}>{selectedAsset.description}</span>
          </div>
          {/* Print the label for the asset in your hand. Asked for 18 Dec 2026:
              "when adding/inspecting asset page as well so when adding/inspecting
              assets can be printed quickly." An examiner who has just examined a
              machine is standing in front of it with the label gun — this is the
              moment the sticker goes on. */}
          <div style={{ marginTop: 10 }}>
            <LabelPrintButton
              assetId={selectedAsset.id}
              assetTag={selectedAsset.assetTag}
              label="Print label"
            />
          </div>
        </section>
      )}

      {/* ---- which asset ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="asset">Asset</label>
        <select
          id="asset"
          value={assetId}
          onChange={(e) => chooseAsset(e.target.value)}
          style={{ minHeight: 56 }}
        >
          <option value="">Choose an asset…</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.assetTag} — {a.description} ({a.customerName})
              {/* Marked so a person picking by hand can see what the office put
                  on the list, and which of it is already finished today. */}
              {queuedIds.has(a.id) ? (done.has(a.id) ? ' · queued, done' : ' · queued') : ''}
            </option>
          ))}
        </select>
        {assets.length === 0 && (
          <span className="muted" style={{ fontSize: 12 }}>
            No assets cached on this device yet. Connect once to load the register.
          </span>
        )}
      </div>

      {/* ---- examination type ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="type">Examination type</label>
        <select
          id="type"
          value={examinationType}
          onChange={(e) => {
            setExaminationType(e.target.value);
            autosave({ examinationType: e.target.value });
          }}
          style={{ minHeight: 56 }}
        >
          {examTypes.map((t) => (
            <option key={t.code} value={t.code}>
              {t.label}
              {t.defaultIntervalMonths === null ? ' — no interval' : ` — next due in ${t.defaultIntervalMonths}m`}
            </option>
          ))}
          {/* A draft restored from before a type was renamed still carries the
              old phrase. Without this option the select would render empty and
              the examiner would not know what was recorded. */}
          {!selectedType && examinationType ? (
            <option value={examinationType}>{examinationType}</option>
          ) : null}
        </select>
      </div>

      {/* ---- the machine-specific report ----------------------------------
          Larkin, 22 Dec 2026: the four QC-LARK forms are "all to be input or
          tickable during examination". Shown only for a type that prints one:
          the statutory LOLER form has no checklist and no equipment boxes, so
          it gets nothing here. */}
      {activeReport.checklist.length > 0 || activeReport.equipment.length > 0 ? (
        <section className="card" style={{ padding: 16, marginBottom: 18 }}>
          <ReportFields
            type={activeReport}
            values={reportFields}
            onChange={setReportField}
            defaults={{
                    make: selectedAsset ? '' : '',
            }}
            disabled={false}
          />
        </section>
      ) : null}

      {activeReport.checklist.length > 0 ? (
        <section className="card" style={{ padding: 16, marginBottom: 18 }}>
          <ReportChecklist
            type={activeReport}
            checks={reportChecks}
            onTick={setCheckTick}
            onComment={setCheckComment}
          />
        </section>
      ) : null}

      {/* ---- result: three large targets, gloved thumb ---- */}
      <div style={{ marginBottom: 18 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          Result
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          {(
            [
              ['pass', 'Pass', 'No defects found'],
              ['pass_defects', 'Pass with defects', 'Safe to use, with observations noted'],
              ['fail', 'Fail', 'Not safe to use'],
            ] as const
          ).map(([value, label, hint]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setResult(value);
                autosave({ result: value });
              }}
              className={
                result === value ? 'btn btn-primary btn-xl' : 'btn btn-secondary btn-xl'
              }
              style={{
                justifyContent: 'flex-start',
                flexDirection: 'column',
                alignItems: 'flex-start',
                height: 'auto',
                padding: '14px 16px',
                gap: 2,
              }}
            >
              <span style={{ fontWeight: 700 }}>{label}</span>
              <span style={{ fontSize: 12, opacity: 0.85 }}>{hint}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ---- the report's own answers -----------------------------------

          Larkin, 22 Dec 2026: the first-examination question "needs to be
          changeable during test although default to No. upon yes additional
          question ... with answer options Yes / No". These are printed in the
          boxes of the statutory form, so they are fields on the form rather
          than something derived and hidden — the examiner is the one who knows
          whether the machine was just installed. */}
      <section className="card" style={{ padding: 16, marginBottom: 18 }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Report answers
        </div>

        <div className="field" style={{ marginBottom: 14 }}>
          <label htmlFor="first-install">
            Is this the first examination after installation or assembly at a
            new site or location?
          </label>
          <select
            id="first-install"
            value={firstAfterInstall}
            onChange={(e) => {
              const v = e.target.value as 'YES' | 'NO';
              setFirstAfterInstall(v);
              autosave({
                formData: {
                  first_after_install: v,
                  installed_correctly: v === 'YES' ? installedCorrectly : 'N/A',
                },
              });
            }}
            style={{ maxWidth: 200 }}
          >
            <option value="NO">No</option>
            <option value="YES">Yes</option>
          </select>
        </div>

        {/* Only asked when the answer above is YES — the form's own wording:
            "If the answer to the above is YES has the equipment been installed
            correctly?" */}
        {firstAfterInstall === 'YES' && (
          <div className="field" style={{ marginBottom: 14 }}>
            <label htmlFor="installed-correct">
              Has the equipment been installed correctly?
            </label>
            <select
              id="installed-correct"
              value={installedCorrectly}
              onChange={(e) => {
                const v = e.target.value as 'YES' | 'NO';
                setInstalledCorrectly(v);
                autosave({ formData: { installed_correctly: v } });
              }}
              style={{ maxWidth: 200 }}
            >
              <option value="YES">Yes</option>
              <option value="NO">No</option>
            </select>
          </div>
        )}
      </section>

      {/* ---- the four defect and test rows ------------------------------ */}
      <section className="card" style={{ padding: 16, marginBottom: 18 }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Defects and tests
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: 12.5 }}>
          The defaults are what the form expects of a clean examination. Change
          them only where the box would say something else.
        </p>

        <div className="field" style={{ marginBottom: 14 }}>
          <label htmlFor="defect-text">
            Identification of any part found to have a defect which is or could
            become a danger to persons and a description of the defect:
          </label>
          <textarea
            id="defect-text"
            rows={2}
            value={defectText}
            onChange={(e) => {
              setDefectText(e.target.value);
              autosave({ formData: { defects: e.target.value } });
            }}
          />
        </div>

        <div className="field" style={{ marginBottom: 14 }}>
          <label htmlFor="danger-text">
            Is the above a defect which is not yet but could become a danger to
            persons: (If YES state the date by when)
          </label>
          <textarea
            id="danger-text"
            rows={2}
            value={dangerText}
            onChange={(e) => {
              setDangerText(e.target.value);
              autosave({ formData: { defectCouldBecomeDanger: e.target.value } });
            }}
          />
        </div>

        <div className="field" style={{ marginBottom: 14 }}>
          <label htmlFor="repair-text">
            Particulars of any repair, renewal or alteration required to remedy
            the defect identified above:
          </label>
          <textarea
            id="repair-text"
            rows={2}
            value={repairText}
            onChange={(e) => {
              setRepairText(e.target.value);
              autosave({ formData: { repairRequired: e.target.value } });
            }}
          />
        </div>

        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="tests-text">
            Particulars of any tests carried out as part of the examination.
            (If None, state NONE)
          </label>
          <textarea
            id="tests-text"
            rows={2}
            value={testsText}
            onChange={(e) => {
              setTestsText(e.target.value);
              autosave({
                formData: { testsCarriedOut: e.target.value },
                testsCarriedOut: e.target.value,
              });
            }}
          />
        </div>
      </section>

      {/* ---- address of premises at which the examination was made ------

          Larkin, 22 Dec 2026: "Address of premises needs to be default to
          location of the asset with the address of the customer and an option
          to change this - this would then allow typing of new address on a new
          table with drop down of other addresses already typed for quick
          selection." */}
      <section className="card" style={{ padding: 16, marginBottom: 18 }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Address of premises at which the examination was made
        </div>

        {premisesList.length > 0 && (
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="premises-pick">Pick an address already used</label>
            <select
              id="premises-pick"
              defaultValue=""
              onChange={(e) => {
                const chosen = premisesList.find((p) => p.id === e.target.value);
                if (!chosen) return;
                setPremisesText(chosen.address);
                setPremisesDirty(true);
                autosave({
                  premisesName: chosen.name,
                  premisesAddress: chosen.address,
                });
              }}
            >
              <option value="">— choose —</option>
              {premisesList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name ? `${p.name} — ` : ''}
                  {p.address.split(/[\n,]/)[0]}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field" style={{ marginBottom: 8 }}>
          <label htmlFor="premises-address">Address</label>
          <textarea
            id="premises-address"
            rows={4}
            value={premisesValue}
            onChange={(e) => {
              setPremisesText(e.target.value);
              setPremisesDirty(true);
              autosave({
                premisesName: (e.target.value.split(/[\n,]/)[0] ?? '').trim() || null,
                premisesAddress: e.target.value,
              });
            }}
          />
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {premisesDirty
              ? 'This is what the certificate will print. A new address is remembered for next time.'
              : 'Filled in from this asset’s location and the customer’s address. Type over it to change it.'}
          </p>
        </div>

        {premisesDirty && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setPremisesDirty(false);
              setPremisesText('');
              autosave({ premisesName: null, premisesAddress: null });
            }}
            style={{ fontSize: 13 }}
          >
            Use the asset’s location again
          </button>
        )}
      </section>

      {/* ---- notes ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="notes">Observations</label>
        <textarea
          id="notes"
          rows={4}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            autosave({ formData: { notes: e.target.value } });
          }}
        />
      </div>

      {/* ---- photos ---- */}
      <section className="card" style={{ padding: 16, marginBottom: 20 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          Photographs ({photoCount})
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Downscaled in the browser to a 2000px longest edge before being stored
          on this device.
        </p>
        <label
          className="btn btn-secondary btn-xl btn-full"
          style={{ cursor: 'pointer' }}
        >
          Add a photograph
          <input
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void attachPhoto(f);
              e.target.value = '';
            }}
          />
        </label>
        {lastPhotoInfo && (
          <p className="mono" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
            {lastPhotoInfo}
          </p>
        )}
      </section>

      {/* ---- primary action, lower third ---- */}
      <button
        type="button"
        onClick={() => void saveAndQueue()}
        disabled={!assetId || !result}
        className="btn btn-primary btn-xl btn-full"
        style={{ position: 'sticky', bottom: 16 }}
      >
        {online ? 'Save and upload for approval' : 'Save to queue — uploads when back on data'}
      </button>

      <p className="muted" style={{ fontSize: 11.5, marginTop: 14, lineHeight: 1.6 }}>
        Signing an examination does not issue a certificate. It queues the record
        on this device; when it uploads it goes to an administrator for approval,
        and only then becomes a certificate.
      </p>
    </div>
  );
}
