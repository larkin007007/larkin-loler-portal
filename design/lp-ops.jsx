// ───────────────────────────────────────────────────────────
// Ops: categories · meter readings · smart codes (NFC links)
// · queue (batch work) · quarantine + notifications.
// Loaded after lp-users, before lp-app.
// ───────────────────────────────────────────────────────────

// ── Meters: only on plant-type examinations ───────────────────
const LP_TYPE_METERS = {
  't-thflt': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-mewp': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-exc': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-hiab': [{ key: 'hours', label: 'Crane hours', unit: 'hrs' }, { key: 'miles', label: 'Vehicle mileage', unit: 'miles' }],
  't-m-th': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-m-exc': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-m-gen': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-m-flt': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-m-lt': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
  't-m-mewp': [{ key: 'hours', label: 'Hours', unit: 'hrs' }],
};
LP_TYPES.forEach(t => { if (!t.meters) t.meters = (LP_TYPE_METERS[t.id] || []).map(m => ({ ...m })); });
const lpTypeS = (s, id) => s.types.find(t => t.id === id) || lpType(id);
const lpLastReading = (a, key) => (a.readings || []).filter(r => r.key === key).sort((x, y) => y.date.localeCompare(x.date))[0];

// ── Categories (starter list from legacy descriptions — to be replaced by SiteCert list)
// m = regex used to auto-assign legacy assets; order matters (first match wins)
const LP_CATEGORIES = [
  { id: 'cat-th', group: 'Plant & machinery', name: 'Telehandler', typeId: 't-thflt', m: 'telehandler' },
  { id: 'cat-flt', group: 'Plant & machinery', name: 'Fork lift truck', typeId: 't-thflt', m: 'fork lift truck|\\bflt\\b' },
  { id: 'cat-mewp', group: 'Plant & machinery', name: 'MEWP / scissor lift', typeId: 't-mewp', m: 'mewp|scissor|boom lift' },
  { id: 'cat-exc', group: 'Plant & machinery', name: 'Excavator (lifting duty)', typeId: 't-exc', m: 'excavator' },
  { id: 'cat-hiab', group: 'Plant & machinery', name: 'Lorry loader / HIAB', typeId: 't-hiab', m: 'hiab|lorry loader' },
  { id: 'cat-genie', group: 'Plant & machinery', name: 'Material lift', typeId: 't-genie', m: 'genie hoist|material lift' },
  { id: 'cat-lever', group: 'Lifting appliances', name: 'Lever hoist', typeId: 't-gen', m: 'lever hoist' },
  { id: 'cat-cblock', group: 'Lifting appliances', name: 'Chain block', typeId: 't-gen', m: 'chainblock|chain block' },
  { id: 'cat-ehoist', group: 'Lifting appliances', name: 'Electric chain hoist', typeId: 't-gen', m: 'electric.*hoist|chainhoist' },
  { id: 'cat-davit', group: 'Lifting appliances', name: 'Davit', typeId: 't-gen', m: 'davit' },
  { id: 'cat-jack', group: 'Lifting appliances', name: 'Jacks, winches & pallet trucks', typeId: 't-gen', m: 'jack|pallet truck|skates|magnet|winch' },
  { id: 'cat-web', group: 'Lifting accessories', name: 'Webbing sling', typeId: 't-leea', m: 'webbing' },
  { id: 'cat-round', group: 'Lifting accessories', name: 'Roundsling', typeId: 't-leea', m: 'roundsling' },
  { id: 'cat-chain', group: 'Lifting accessories', name: 'Chain sling', typeId: 't-leea', m: 'chain sling' },
  { id: 'cat-wire', group: 'Lifting accessories', name: 'Wire rope sling', typeId: 't-leea', m: 'wire rope' },
  { id: 'cat-shackle', group: 'Lifting accessories', name: 'Shackle', typeId: 't-leea', m: 'shackle' },
  { id: 'cat-eye', group: 'Lifting accessories', name: 'Eye bolt / eye nut', typeId: 't-leea', m: 'eye bolt|eye nut' },
  { id: 'cat-swivel', group: 'Lifting accessories', name: 'Swivels & load rings', typeId: 't-leea', m: 'swivel|load ring|masterlink' },
  { id: 'cat-clamp', group: 'Lifting accessories', name: 'Lifting clamp', typeId: 't-leea', m: 'clamp' },
  { id: 'cat-lug', group: 'Lifting accessories', name: 'Lifting eyes & lugs', typeId: 't-leea', m: 'lifting eye|lugs|clutch' },
  { id: 'cat-frame', group: 'Lifting accessories', name: 'Frames, cages & beams', typeId: 't-leea', m: 'cage|frame|beam|spreader|plate' },
  { id: 'cat-harness', group: 'Fall protection & PPE', name: 'Harness', typeId: 't-leea', m: 'harness' },
  { id: 'cat-lanyard', group: 'Fall protection & PPE', name: 'Lanyard / strop', typeId: 't-leea', m: 'lanyard|strop' },
  { id: 'cat-fab', group: 'Fall protection & PPE', name: 'Fall arrest block', typeId: 't-leea', m: 'fall arrest' },
  { id: 'cat-helmet', group: 'Fall protection & PPE', name: 'Safety helmet', typeId: 't-leea', m: 'helmet' },
  { id: 'cat-conn', group: 'Fall protection & PPE', name: 'Connectors & rope devices', typeId: 't-leea', m: 'karabiner|kongfrog|claw|cabloc|glideloc|ascender|rope' },
  { id: 'cat-rescue', group: 'Fall protection & PPE', name: 'Rescue kit & lifting bags', typeId: 't-leea', m: 'rescue|lifting bag|stretcher' },
  { id: 'cat-other', group: 'Other', name: 'Other lifting equipment', typeId: 't-gen', m: null },
];
const LP_CAT_GROUPS = ['Plant & machinery', 'Lifting appliances', 'Lifting accessories', 'Fall protection & PPE', 'Other'];
const __lpCatRx = LP_CATEGORIES.filter(c => c.m).map(c => [c.id, new RegExp(c.m)]);
function lpGuessCat(desc) { const d = (desc || '').toLowerCase(); const hit = __lpCatRx.find(([, r]) => r.test(d)); return hit ? hit[0] : 'cat-other'; }

// ── SiteCert category tree (lp-sitecert.js → window.LP_SITECERT: [guid, name, parentIndex]) ──
// Legacy keyword match → SiteCert path, used only when the description doesn't start with a SiteCert path.
const LP_SC_FALLBACK = { 'cat-th': 'Plant, Telehandler', 'cat-flt': 'Plant, Forklift', 'cat-mewp': 'MEWP', 'cat-exc': 'Plant, Excavator', 'cat-hiab': 'HIAB', 'cat-genie': 'Hoist, (Genie)', 'cat-lever': 'Lever Hoist', 'cat-cblock': 'Chainblock', 'cat-ehoist': 'Electric Chainhoist', 'cat-davit': 'Davit', 'cat-jack': 'Material Moving', 'cat-web': 'Webbing Sling', 'cat-round': 'Roundsling', 'cat-chain': '1 Leg Chain Sling', 'cat-wire': 'Wire Rope Sling', 'cat-shackle': 'Shackle', 'cat-eye': 'Eye Bolt', 'cat-swivel': 'Masterlink', 'cat-clamp': 'Clamp', 'cat-lug': 'Lifting Eye/Lugs', 'cat-frame': 'Spreader beam', 'cat-harness': 'PPE, Harness', 'cat-lanyard': 'PPE, Lanyard', 'cat-fab': 'PPE, Fall Arrest Block', 'cat-helmet': 'PPE, Safety Helmet', 'cat-conn': 'PPE, Karabiner', 'cat-rescue': 'PPE, Rescue' };
// Default inspection type by SiteCert path (children inherit). Anything top-level not listed → LEEA accessory.
const LP_SC_TYPE = { 'plant': 't-thflt', 'plant, excavator': 't-exc', 'mewp': 't-mewp', 'hiab': 't-hiab', 'crane': 't-gen', 'crane, hi-ab': 't-hiab', 'hoist': 't-gen', 'hoist, (genie)': 't-genie', 'lifting appliance': 't-gen', 'chainblock': 't-gen', 'lever hoist': 't-gen', 'electric chainhoist': 't-gen', 'combination chain block and push travel trolley': 't-gen', 'winch': 't-gen', 'davit': 't-gen', 'gantry': 't-gen', 'mobile gantry': 't-gen', 'portable gantry': 't-gen', 'material moving': 't-gen', 'car lift': 't-gen', 'tail lift': 't-gen', 'lift table': 't-gen', 'elevator': 't-gen', 'machines': 't-gen', 'vacuum lifter': 't-gen', 'glass boy floor crane': 't-gen', 'machine skates': 't-gen' };
let __lpScIndex = null;
function lpRepath(list) {
  const m = new Map(list.map(c => [c.id, c]));
  const pathOf = (c, seen = 0) => { const p = c.parentId && m.get(c.parentId); return p && seen < 8 ? pathOf(p, seen + 1).concat(c.name) : [c.name]; };
  return list.map(c => { const parts = pathOf(c); return { ...c, path: parts.join(', '), depth: parts.length - 1 }; });
}
function lpBuildSiteCert() {
  const src = window.LP_SITECERT || [];
  let out = src.map(([guid, name, p], i) => ({ id: 'sc-' + i, guid, name, parentId: p >= 0 ? 'sc-' + p : null, typeId: null, interval: null }));
  out = lpRepath(out);
  out.forEach(c => { const t = LP_SC_TYPE[c.path.toLowerCase()]; if (t) c.typeId = t; else if (!c.parentId) c.typeId = 't-leea'; });
  __lpScIndex = new Map(out.map(c => [c.path.toLowerCase(), c.id]));
  return out;
}
function lpMatchCat(desc) {
  if (!__lpScIndex) return null;
  const parts = (desc || '').split(',').map(x => x.trim()).filter(Boolean);
  for (let n = parts.length; n > 0; n--) { const id = __lpScIndex.get(parts.slice(0, n).join(', ').toLowerCase()); if (id) return id; }
  const fb = LP_SC_FALLBACK[lpGuessCat(desc)]; return fb ? (__lpScIndex.get(fb.toLowerCase()) || null) : null;
}
const __lpCatMaps = new WeakMap();
function lpCatMap(s) { let m = __lpCatMaps.get(s.categories); if (!m) { m = new Map(s.categories.map(c => [c.id, c])); __lpCatMaps.set(s.categories, m); } return m; }
const lpCatName = (s, id) => lpCatMap(s).get(id)?.path || '\u2014';
function lpCatType(s, id) { const m = lpCatMap(s); let c = m.get(id), g = 0; while (c && g++ < 9) { if (c.typeId) return c.typeId; c = m.get(c.parentId); } return null; }
const lpCatGroups = (s) => s.categories.filter(c => !c.parentId).map(c => c.name);

// ── Smart codes ───────────────────────────────────────────────
const LP_CODE_A = 'ACDEFGHJKLMNPQRTUVWXY34679';
function lpMakeCode(n) { let x = ((n + 1) * 2654435761) % 2147483647 || 7; let out = ''; for (let i = 0; i < 6; i++) { x = (x * 48271) % 2147483647; out += LP_CODE_A[x % LP_CODE_A.length]; } return out; }
const lpCodeUrl = (c) => `https://portal.larkineng.com/t/${c}`;
function lpNewCodes(existing, start, n) {
  const have = new Set(existing.map(c => c.code)); const list = []; let k = start;
  while (list.length < n) { const c = lpMakeCode(k++); if (!have.has(c)) { have.add(c); list.push(c); } }
  return { list, next: k };
}

// ── Quarantine ────────────────────────────────────────────────
const LP_Q_REASONS = ['Damaged or worn', 'Defect found in pre-use check', 'Involved in incident / overload', 'ID or SWL marking missing', 'Examination overdue', 'Parts missing', 'Other'];
function lpNotifyTo(s, customerId) {
  return s.users.filter(u => u.status !== 'suspended' && (u.role === 'admin' || u.role === 'inspector' || (u.role === 'customer' && (u.access || []).some(x => x.customerId === customerId && x.admin)))).map(u => u.id);
}
const lpCanRelease = (role, user, a) => role === 'admin' || role === 'inspector' || (role === 'customer' && lpIsCustAdmin(user, a.customerId));

// ── Extend initial state ──────────────────────────────────────
const __lpBaseInit = window.lpInitialState;
window.lpInitialState = function () {
  const st = __lpBaseInit();
  st.categories = lpBuildSiteCert();
  const codes = []; let seq = 0;
  st.assets = st.assets.map(a => {
    const out = { ...a, categoryId: a.categoryId || lpMatchCat(a.description), readings: [], quarantine: null, code: null, releases: [] };
    if (a.tag && !a.legacy) { const c = lpMakeCode(seq++); out.code = c; codes.push({ code: c, batch: 'B-2611-1', created: '2026-11-02', assetId: a.id, uid: a.tag, assignedAt: '2026-11-04' }); }
    if (a.hours) { const v = +String(a.hours).replace(/,/g, ''); out.readings = [{ key: 'hours', value: String(Math.round(v * 0.82)), date: lpAddMonths(a.last, -12), by: 'u-chris' }, { key: 'hours', value: String(v), date: a.last, by: 'u-chris' }]; }
    if (a.typeId === 't-hiab') out.readings = [{ key: 'hours', value: '2140', date: a.last, by: 'u-chris' }, { key: 'miles', value: '118402', date: a.last, by: 'u-chris' }];
    if (a.oos) out.quarantine = { reason: 'Defect found in pre-use check', detail: 'Hydraulic hose weeping on boom lift ram. Machine parked up, keys removed.', photos: 2, by: 'u-mark', byName: 'Mark Peel', at: '2026-12-11 09:14' };
    return out;
  });
  for (let i = 0; i < 46; i++) codes.push({ code: lpMakeCode(seq++), batch: 'B-2611-1', created: '2026-11-02', assetId: null });
  for (let i = 0; i < 24; i++) codes.push({ code: lpMakeCode(seq++), batch: 'B-2612-1', created: '2026-12-09', assetId: null });
  st.codes = codes; st.nextCode = seq;
  st.queues = { 'u-chris': ['LES-0505', 'LES-0508', 'LES-0501'], 'u-rob': [] };
  st.emails = [{ id: 'E-1', at: '2026-12-11 09:14', kind: 'quarantine', subject: 'QUARANTINED: LES-0505 · JCB 535-95 Telehandler', to: lpEmailTo(st, 'c-leck'), assetId: 'LES-0505', customerId: 'c-leck', body: 'Defect found in pre-use check: Hydraulic hose weeping on boom lift ram. · Reported by Mark Peel · 2 photos attached' }, { id: 'E-0', at: '2026-12-14 07:00', kind: 'digest', subject: 'Daily summary · Leck Construction · 14/12/2026', to: ['m.peel@leckconstruction.co.uk'], customerId: 'c-leck', body: '1 quarantined · 3 due within 30 days · 0 overdue · 1 open defect' }];
  st.reportPrefs = { 'u-mark': { 'c-leck': { freq: 'weekly', day: 'Mon', time: '07:00', incl: ['quarantined', 'due', 'overdue', 'defects', 'issued'], extra: '' } }, 'u-rob': { '*': { freq: 'daily', day: 'Mon', time: '07:00', incl: ['quarantined', 'due', 'overdue', 'defects', 'pending'], extra: '' } } };
  st.notes = [{ id: 'N-1', at: '2026-12-11 09:14', kind: 'quarantine', assetId: 'LES-0505', customerId: 'c-leck', byName: 'Mark Peel', title: 'LES-0505 quarantined', body: 'Defect found in pre-use check: Hydraulic hose weeping on boom lift ram.', to: lpNotifyTo(st, 'c-leck'), read: ['u-rob'] }];
  return st;
};

// ── Store actions (spread into useStore().make) ───────────────
function lpEmailTo(s, customerId) { return lpNotifyTo(s, customerId).map(id => s.users.find(u => u.id === id)?.email).filter(Boolean); }

function lpOpsActions({ setS, user, toast, log }) {
  const who = user?.name || 'Public (tag scan)';
  return {
    // Every quarantine fires its OWN email immediately — never batched, never folded into a digest.
    quarantine(ids, q) {
      setS(st => { let n = { ...st }; const at = lpStamp();
        ids.forEach((id, k) => { const a = n.assets.find(x => x.id === id); if (!a) return;
          n.assets = n.assets.map(x => x.id === id ? { ...x, oos: true, quarantine: { ...q, by: user?.id || null, byName: who, at } } : x);
          const body = q.reason + (q.detail ? ': ' + q.detail : '');
          n.notes = [{ id: 'N-' + Date.now().toString(36) + id, at, kind: 'quarantine', assetId: id, customerId: a.customerId, byName: who, title: `${id} quarantined`, body, to: lpNotifyTo(n, a.customerId), read: user ? [user.id] : [] }, ...(n.notes || [])];
          n.emails = [{ id: 'E-' + Date.now().toString(36) + k, at, kind: 'quarantine', subject: `QUARANTINED: ${id} · ${a.description}`, to: lpEmailTo(n, a.customerId), assetId: id, customerId: a.customerId, body: body + ' · Reported by ' + (q.reporter || who) + (q.photos ? ` · ${q.photos} photo${q.photos > 1 ? 's' : ''} attached` : '') }, ...(n.emails || [])];
          n = log(n, who, `Quarantined: ${q.reason}`, id); });
        return n; });
      toast(ids.length > 1 ? `${ids.length} assets quarantined. ${ids.length} separate alert emails sent now` : 'Quarantined. Alert email sent to customer admin & Larkin');
    },
    release(id, r) {
      const rec = typeof r === 'string' ? { why: r } : r;
      setS(st => { const a = st.assets.find(x => x.id === id); const at = lpStamp();
        // Customer return clears the block. Open defects move to 'verify' so the next inspector must check each fix.
        const openDefs = rec.asCustomer ? st.defects.filter(d => d.assetId === id && (d.status === 'open' || d.status === 'remedied')) : [];
        const faults = [...(a.quarantine ? [{ key: 'qz', title: a.quarantine.reason, desc: a.quarantine.detail || '', photos: a.quarantine.photos || 0 }] : []), ...openDefs.map(d => ({ key: d.id, defectId: d.id, title: d.title, desc: d.desc, cat: d.cat, photos: d.photos || 0 }))];
        const entry = { at, by: user?.id || null, byName: who, asCustomer: !!rec.asCustomer, why: rec.why, checkedBy: rec.checkedBy || null, ack: !!rec.ack, visit: !!rec.visit, quarantine: a.quarantine || null, faults };
        let n = { ...st, assets: st.assets.map(x => x.id === id ? { ...x, oos: false, quarantine: null, releases: [...(x.releases || []), entry], rts: rec.asCustomer ? entry : null } : x) };
        if (openDefs.length) n.defects = st.defects.map(d => openDefs.some(o => o.id === d.id) ? { ...d, status: 'verify', actions: [...d.actions, { at, by: who, text: `Returned to service by customer admin: ${rec.why} (checked by ${rec.checkedBy}). Flagged for the inspector to verify the fix at the next inspection.` }] } : d);
        const body = rec.why + (rec.checkedBy ? ` · Checked by ${rec.checkedBy}` : '') + (rec.asCustomer ? ' · Returned by customer admin. Re-examination by a qualified inspector recommended; acceptance recorded.' : '');
        n.notes = [{ id: 'N-' + Date.now().toString(36), at, kind: 'release', assetId: id, customerId: a.customerId, byName: who, title: `${id} returned to service${rec.asCustomer ? ' by customer' : ''}`, body, to: lpNotifyTo(n, a.customerId), read: user ? [user.id] : [] }, ...(n.notes || [])];
        n.emails = [{ id: 'E-' + Date.now().toString(36), at, kind: 'release', subject: `Returned to service${rec.asCustomer ? ' by customer admin' : ''}: ${id} · ${a.description}`, to: lpEmailTo(n, a.customerId), assetId: id, customerId: a.customerId, body }, ...(n.emails || [])];
        if (rec.visit) n.requests = [{ id: 'R-0' + (32 + st.requests.length), customerId: a.customerId, status: 'requested', by: who, type: 'Defect repair & re-examination', assetIds: [id], preferred: LP_TODAY, note: 'Raised automatically: returned to service by customer admin' }, ...st.requests];
        return log(n, who, (rec.asCustomer ? 'Returned to service by customer admin (re-examination risk accepted): ' : 'Returned to service: ') + rec.why, id); });
      toast(rec.asCustomer ? 'Returned to service. Your acceptance is recorded and Larkin notified' : 'Returned to service');
    },
    // Called when a report is authenticated: closes the loop on any customer return-to-service
    resolveVerifications(st, ins, at, by) {
      const v = ins.verify; if (!v || !Object.keys(v).length) return st;
      const a = st.assets.find(x => x.id === ins.assetId); if (!a?.rts) return st;
      const allOk = Object.values(v).every(x => x.ok === true);
      const defects = st.defects.map(d => { const r = v[d.id]; if (!r) return d; return r.ok ? { ...d, status: 'closed', archived: true, archivedAt: at, archivedBy: by, actions: [...d.actions, { at, by, text: `Fix verified at examination ${ins.reportNo}${r.note ? ': ' + r.note : ''}. Closed and archived.` }] } : { ...d, status: 'open', actions: [...d.actions, { at, by, text: `NOT rectified, found at examination ${ins.reportNo}${r.note ? ': ' + r.note : ''}` }] }; });
      const assets = st.assets.map(x => x.id !== a.id ? x : { ...x, rts: null, releases: (x.releases || []).map(r => r.at === a.rts.at ? { ...r, verified: { at, by, report: ins.reportNo, ok: allOk, results: v } } : r) });
      return { ...st, defects, assets };
    },
    readNotes(ids) { if (!user) return; setS(st => ({ ...st, notes: st.notes.map(x => ids.includes(x.id) && !x.read.includes(user.id) ? { ...x, read: [...x.read, user.id] } : x) })); },
    queueAdd(ids) {
      let added = 0;
      setS(st => { const q = st.queues[user.id] || []; const nw = ids.filter(i => !q.includes(i)); added = nw.length; return { ...st, queues: { ...st.queues, [user.id]: [...q, ...nw] } }; });
      toast(`${ids.length} asset${ids.length > 1 ? 's' : ''} added to your queue`);
    },
    queueRemove(ids) { setS(st => ({ ...st, queues: { ...st.queues, [user.id]: (st.queues[user.id] || []).filter(i => !ids.includes(i)) } })); },
    addCodes(list, batch, next) {
      setS(st => log({ ...st, nextCode: Math.max(st.nextCode, next), codes: [...st.codes, ...list.map(code => ({ code, batch, created: LP_TODAY, assetId: null }))] }, who, `Generated ${list.length} smart code${list.length > 1 ? 's' : ''} (${batch})`, batch));
    },
    assignCode(code, assetId) {
      setS(st => { const a = st.assets.find(x => x.id === assetId); const at = lpStamp();
        const codes = st.codes.map(c => c.code === code ? { ...c, assetId, assignedAt: at } : (a.code && c.code === a.code ? { ...c, void: true, voidAt: at } : c));
        return log({ ...st, codes, assets: st.assets.map(x => x.id === assetId ? { ...x, code } : x) }, who, `Assigned smart code ${code}${a.code ? ' (replaced ' + a.code + ')' : ''}`, assetId); });
      toast(`Smart code ${code} assigned`);
    },
    voidCode(assetId) {
      setS(st => { const a = st.assets.find(x => x.id === assetId); if (!a?.code) return st;
        return log({ ...st, codes: st.codes.map(c => c.code === a.code ? { ...c, void: true, voidAt: lpStamp() } : c), assets: st.assets.map(x => x.id === assetId ? { ...x, code: null } : x) }, who, `Voided smart code ${a.code}`, assetId); });
      toast('Tag voided. Link now shows "tag no longer in use"');
    },
    addReadings(assetId, meters) {
      const ent = Object.entries(meters || {}).filter(([, v]) => v !== '' && v != null); if (!ent.length) return;
      setS(st => ({ ...st, assets: st.assets.map(a => a.id !== assetId ? a : { ...a, hours: meters.hours ? Number(meters.hours).toLocaleString('en-GB') : a.hours, readings: [...(a.readings || []), ...ent.map(([key, value]) => ({ key, value: String(value), date: LP_TODAY, by: user?.id }))] }) }));
    },
    saveCategory(c) {
      setS(st => { const isNew = !c.id; const rec = isNew ? { ...c, id: 'cat-' + Date.now().toString(36), guid: null } : c;
        const list = lpRepath(isNew ? [...st.categories, rec] : st.categories.map(x => x.id === c.id ? { ...x, ...rec } : x));
        return log({ ...st, categories: list }, who, `${isNew ? 'Added' : 'Updated'} category “${c.name}”`, 'categories'); });
      toast('Category saved');
    },
    setReportPrefs(key, prefs) { if (!user) return; setS(st => log({ ...st, reportPrefs: { ...st.reportPrefs, [user.id]: { ...(st.reportPrefs?.[user.id] || {}), [key]: prefs } } }, who, `Email report set to ${prefs.freq}`, 'emails')); toast(prefs.freq === 'off' ? 'Scheduled report turned off' : `${prefs.freq[0].toUpperCase() + prefs.freq.slice(1)} report saved`); },
    sendTestReport(subject, to) { setS(st => ({ ...st, emails: [{ id: 'E-' + Date.now().toString(36), at: lpStamp(), kind: 'test', subject: '[Test] ' + subject, to, body: 'Test send from email report settings' }, ...(st.emails || [])] })); toast('Test email sent to ' + to.join(', ')); },
    archiveDoc(id, why) { setS(st => { const d = st.docs.find(x => x.id === id); return log({ ...st, docs: st.docs.map(x => x.id === id ? { ...x, archived: true, archivedAt: lpStamp(), archivedBy: who, archivedWhy: why } : x) }, who, `Archived ${d.name}${why ? ': ' + why : ''}`, d.assetId); }); toast('Archived. Still viewable under Archived'); },
    deleteCategory(id) { setS(st => ({ ...st, categories: st.categories.filter(c => c.id !== id) })); toast('Category removed'); },
  };
}

// ───────────────────────────────────────────────────────────
// QUARANTINE UI
// ───────────────────────────────────────────────────────────
function QuarantineDialog({ assets, onClose, publicMode, onDone }) {
  const { s, act } = useLP();
  const [reason, setReason] = React.useState(''); const [detail, setDetail] = React.useState(''); const [photos, setPhotos] = React.useState([]); const [name, setName] = React.useState('');
  const custs = [...new Set(assets.map(a => a.customerId))];
  const to = [...new Set(custs.flatMap(c => lpNotifyTo(s, c)))].map(id => s.users.find(u => u.id === id)).filter(Boolean);
  const ok = reason && (reason !== 'Other' || detail.trim()) && (!publicMode || name.trim());
  const one = assets.length === 1;
  return <Modal title={one ? 'Quarantine asset' : `Quarantine ${assets.length} assets`} sub={one ? `${assets[0].description} · ${assets[0].id}` : 'All selected assets get the same reason and photos'} onClose={onClose} width={580}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="danger" icon="stop" disabled={!ok} onClick={() => { act.quarantine(assets.map(a => a.id), { reason, detail: detail.trim(), photos: photos.length, photoUrls: photos.map(p => p.url), reporter: publicMode ? name.trim() : null }); onDone && onDone(); onClose(); }}>Quarantine: do not use</Btn></>}>
    <div className="lp-stack">
      <div className="lp-callout warn"><Ico n="stop" />Anyone who scans the tag sees <b>&nbsp;QUARANTINED: DO NOT USE&nbsp;</b> immediately. Only Larkin or the customer admin can return it to service.</div>
      <div className="lp-field"><span className="lp-field-l">Reason *</span><div className="qz-reasons">{LP_Q_REASONS.map(r => <button type="button" key={r} className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>{r}</button>)}</div></div>
      <Field label={reason === 'Other' ? 'What’s wrong? *' : 'What’s wrong?'}><textarea className="lp-in" rows="2" value={detail} onChange={e => setDetail(e.target.value)} placeholder="e.g. Cut in webbing 200mm from eye" /></Field>
      <div className="lp-field"><span className="lp-field-l">Photos</span><PhotoPicker photos={photos} setPhotos={setPhotos} /></div>
      {publicMode && <Field label="Your name & phone *" hint="So Larkin can follow up"><input className="lp-in" value={name} onChange={e => setName(e.target.value)} /></Field>}
      {to.length > 0 && <div className="qz-to"><small>Notified by email &amp; in the portal</small><div className="lp-chips">{to.map(u => <Tag key={u.id}>{u.name} · {u.role === 'customer' ? 'customer admin' : u.role === 'admin' ? 'administrator' : 'inspector'}</Tag>)}</div></div>}
    </div>
  </Modal>;
}

function ReleaseDialog({ asset, onClose }) {
  const { s, act, role, user } = useLP(); const [why, setWhy] = React.useState(''); const [ok, setOk] = React.useState(false);
  const [checkedBy, setCheckedBy] = React.useState(''); const [ack, setAck] = React.useState(false); const [visit, setVisit] = React.useState(true);
  const asCustomer = role === 'customer';
  const openDanger = s.defects.some(d => d.assetId === asset.id && d.cat === 'danger' && d.status === 'open');
  const openDefs = s.defects.filter(d => d.assetId === asset.id && (d.status === 'open' || d.status === 'remedied'));
  const valid = why.trim() && ok && (!asCustomer || (checkedBy.trim() && ack));
  return <Modal title="Return to service" sub={`${asset.description} · ${asset.id}`} onClose={onClose} width={560}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" icon="check" disabled={!valid} onClick={() => { act.release(asset.id, { why: why.trim(), checkedBy: checkedBy.trim() || null, asCustomer, ack, visit: asCustomer && visit }); onClose(); }}>{asCustomer ? 'Accept & return to service' : 'Return to service'}</Btn></>}>
    <div className="lp-stack">
      {asset.quarantine && <QuarantineBanner a={asset} compact />}
      {openDanger && !asCustomer && <div className="lp-callout warn"><Ico n="warn" />A dangerous defect is still open. The tag page keeps showing DO NOT USE until it is signed off.</div>}
      {asCustomer && openDefs.length > 0 && <div className="lp-callout info"><Ico n="shield" /><span>{openDefs.length} open defect{openDefs.length > 1 ? 's' : ''} ({openDefs.map(d => d.id).join(', ')}) will be marked as fixed by you. The next Larkin inspector will be asked to check each fix closely.</span></div>}
      <Field label="What was done? *"><textarea className="lp-in" rows="2" value={why} onChange={e => setWhy(e.target.value)} placeholder="e.g. Hose replaced, function tested" /></Field>
      {asCustomer && <Field label="Checked by (name & role) *" hint="The person on your site who checked it"><input className="lp-in" value={checkedBy} onChange={e => setCheckedBy(e.target.value)} placeholder="e.g. J. Smith, Site fitter" /></Field>}
      <label className="lp-check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />A competent person has checked the equipment and it is safe to use</label>
      {asCustomer && <div className="rts-ack">
        <div className="rts-ack-h"><Ico n="warn" s={18} /><b>Before you return this to service</b></div>
        <p>This item was quarantined. In most cases it should get a new <b>thorough examination by a qualified inspector</b> before it is used again. Returning it yourself means:</p>
        <ul>
          <li>Your name, the time, your reason and who checked it are stored permanently against this asset.</li>
          <li>If anything happens while it is in use, this record shows who put it back into service.</li>
          <li>Larkin is notified by email straight away. The asset shows <b>Returned by customer, re-examination recommended</b> until an inspector examines it.</li>
        </ul>
        <label className="lp-check"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /><span>I, <b>{user?.name}</b>, accept that a new examination by a qualified inspector is likely needed. I am returning this item to service on behalf of {lpCust(asset.customerId)?.name} and accept that this is recorded.</span></label>
        <label className="lp-check"><input type="checkbox" checked={visit} onChange={e => setVisit(e.target.checked)} />Also ask Larkin to book a re-examination</label>
      </div>}
    </div>
  </Modal>;
}

// Shown on the asset once a customer admin has returned it to service, until the next issued examination
function RTSBanner({ a, onInspect }) {
  const { s, role } = useLP(); const r = a.rts; if (!r) return null;
  const staff = role === 'admin' || role === 'inspector';
  const pend = s.inspections.find(i => i.assetId === a.id && (i.status === 'pending' || i.status === 'queued') && i.verify);
  if (!staff) return <div className="rts-banner"><Ico n="warn" s={18} /><div><b>Returned to service by customer, re-examination recommended</b><small>{r.byName} · <Mono>{r.at}</Mono> · checked by {r.checkedBy} · “{r.why}”. Risk acceptance recorded. Larkin will check the fix at the next inspection.</small></div></div>;
  return <div className="rts-verify">
    <div className="rts-verify-h"><span className="rts-verify-ic"><Ico n="search" s={18} /></span><div><b>Check this fault closely: customer says it’s fixed</b><small>Returned to service by <b>{r.byName}</b> (customer admin) · <Mono>{r.at}</Mono> · checked by {r.checkedBy}</small></div>{pend ? <Tag tone="info">Checked on {pend.reportNo}, awaiting authentication</Tag> : onInspect && role === 'inspector' ? <Btn kind="primary" icon="shield" onClick={() => onInspect(a.id)}>Inspect &amp; verify</Btn> : null}</div>
    <div className="rts-faults">{(r.faults || []).map(f => <div key={f.key} className="rts-fault"><span className="rts-fault-k">{f.defectId ? <Mono>{f.defectId}</Mono> : 'Quarantine'}</span><div><b>{f.title}</b>{f.desc && <small>{f.desc}</small>}</div>{f.photos > 0 && <PhotoStub n={Math.min(f.photos, 3)} label="original" />}</div>)}</div>
    <div className="rts-fix"><small>What the customer says was done</small><span>“{r.why}”</span></div>
  </div>;
}

// Pops once per session when staff open an asset that a customer returned to service
function RTSAlert({ a, onInspect }) {
  const { role } = useLP(); const k = 'lp-rts-seen-' + a.id + '-' + (a.rts?.at || '');
  const [open, setOpen] = React.useState(() => !!a.rts && (role === 'admin' || role === 'inspector') && !sessionStorage.getItem(k));
  if (!open) return null;
  const close = () => { sessionStorage.setItem(k, '1'); setOpen(false); };
  return <Modal title="Customer returned this to service" sub={`${a.description} · ${a.id}`} onClose={close} width={540}
    foot={<><Btn onClick={close}>Got it</Btn>{role === 'inspector' && onInspect && <Btn kind="primary" icon="shield" onClick={() => { close(); onInspect(a.id); }}>Inspect &amp; verify now</Btn>}</>}>
    <div className="lp-stack">
      <p style={{ margin: 0 }}>This item was quarantined and then put back into use by <b>{a.rts.byName}</b> without a Larkin examination. Please look closely at the fault{(a.rts.faults || []).length > 1 ? 's' : ''} below and confirm it has been put right properly.</p>
      <div className="rts-faults">{(a.rts.faults || []).map(f => <div key={f.key} className="rts-fault"><span className="rts-fault-k">{f.defectId ? <Mono>{f.defectId}</Mono> : 'Quarantine'}</span><div><b>{f.title}</b>{f.desc && <small>{f.desc}</small>}</div></div>)}</div>
      <div className="rts-fix"><small>Customer’s fix · checked by {a.rts.checkedBy}</small><span>“{a.rts.why}”</span></div>
    </div>
  </Modal>;
}

// Inspection wizard block: one required answer per flagged fault
function VerifyFixes({ a, value, onChange }) {
  const faults = a.rts?.faults || []; if (!faults.length) return null;
  const setOne = (key, patch) => onChange({ ...value, [key]: { ...(value[key] || {}), ...patch } });
  return <div className="wz-verify">
    <div className="lp-eyebrow"><Ico n="search" s={12} /> Verify customer’s fix · required</div>
    <p className="lp-muted" style={{ margin: 0, fontSize: 13.5 }}>Returned to service by {a.rts.byName} on {a.rts.at.slice(0, 10)}: “{a.rts.why}” (checked by {a.rts.checkedBy}). Look closely at each fault.</p>
    {faults.map(f => { const r = value[f.key] || {};
      return <div key={f.key} className={'wz-vf' + (r.ok === false ? ' bad' : r.ok ? ' good' : '')}>
        <div className="wz-vf-l"><span className="rts-fault-k">{f.defectId ? <Mono>{f.defectId}</Mono> : 'Quarantine'}</span><div><b>{f.title}</b>{f.desc && <small>{f.desc}</small>}</div></div>
        <Seg size="sm" value={r.ok === true ? 'y' : r.ok === false ? 'n' : null} onChange={v => setOne(f.key, { ok: v === 'y' })} options={[{ v: 'y', l: 'Rectified correctly', tone: 'ok' }, { v: 'n', l: 'Not rectified', tone: 'danger' }]} />
        <input className="lp-in" placeholder={r.ok === false ? 'What’s still wrong? * (added to defects)' : 'What did you check? e.g. new hose fitted, no weep under load'} value={r.note || ''} onChange={e => setOne(f.key, { note: e.target.value })} />
      </div>; })}
  </div>;
}
const lpResolveVerify = (st, ins, at, by) => lpOpsActions({ setS: () => {}, toast: () => {}, log: x => x }).resolveVerifications(st, ins, at, by);
const lpVerifyDone = (a, v) => (a.rts?.faults || []).every(f => v[f.key] && v[f.key].ok != null && (v[f.key].ok || (v[f.key].note || '').trim()));

function ReleaseHistory({ a }) {
  const rs = (a.releases || []).slice().reverse();
  if (!rs.length) return null;
  return <section><h4 className="lp-h4">Return-to-service record</h4><div className="lp-table">
    <div className="lp-tr lp-th rh-tr"><span>When</span><span>Returned by</span><span>Quarantine reason</span><span>Work done · checked by</span><span>Acceptance</span></div>
    {rs.map((r, i) => <div key={i} className="lp-tr rh-tr"><span><Mono>{r.at}</Mono></span><span><b>{r.byName}</b><small className="lp-muted">{r.asCustomer ? ' customer admin' : ' Larkin'}</small></span><span>{r.quarantine?.reason || '\u2014'}</span><span>{r.why}{r.checkedBy ? <small className="lp-muted"> · {r.checkedBy}</small> : null}</span><span>{r.asCustomer ? <Tag tone="warn">Risk accepted</Tag> : <Tag tone="ok">Inspector</Tag>}</span></div>)}
  </div></section>;
}

function QuarantineBanner({ a, canRelease, onRelease, compact }) {
  const q = a.quarantine;
  return <div className={'qz-banner' + (compact ? ' compact' : '')}>
    <span className="qz-ic"><Ico n="stop" s={18} /></span>
    <div className="qz-b">
      <h4>Quarantined: do not use</h4>
      {q ? <><p><b>{q.reason}</b>{q.detail ? ' · ' + q.detail : ''}</p>
        <small>By {q.byName}{q.reporter ? ` (${q.reporter})` : ''} · <Mono>{q.at}</Mono></small>
        {q.photos > 0 && <div className="qz-ph">{q.photoUrls?.length ? <div className="lp-photos">{q.photoUrls.map((u, i) => <div key={i} className="lp-photo" style={{ backgroundImage: `url(${u})` }} />)}</div> : <PhotoStub n={q.photos} label="photo" />}</div>}</>
        : <p>Taken out of service.</p>}
    </div>
    {canRelease && <Btn icon="check" onClick={onRelease}>Return to service</Btn>}
  </div>;
}

// ── Notifications bell (header) ───────────────────────────────
function NotifBell({ go }) {
  const { s, user, act } = useLP(); const [open, setOpen] = React.useState(false);
  if (!user) return null;
  const mine = (s.notes || []).filter(n => n.to.includes(user.id));
  const unread = mine.filter(n => !n.read.includes(user.id));
  return <div className="nb">
    <button className={'nb-btn' + (unread.length ? ' has' : '')} onClick={() => setOpen(!open)} aria-label="Notifications" title="Notifications"><Ico n="bell" s={18} />{unread.length > 0 && <em>{unread.length}</em>}</button>
    {open && <><div className="nb-scrim" onClick={() => setOpen(false)} />
      <div className="nb-panel">
        <div className="nb-h"><b>Notifications</b>{unread.length > 0 && <button className="lp-link" onClick={() => act.readNotes(unread.map(n => n.id))}>Mark all read</button>}</div>
        {mine.length ? mine.slice(0, 40).map(n => { const a = s.assets.find(x => x.id === n.assetId);
          return <button key={n.id} className={'nb-i k-' + n.kind + (n.read.includes(user.id) ? '' : ' new')} onClick={() => { act.readNotes([n.id]); setOpen(false); if (a && lpCanSee(s, user, a)) go('asset', n.assetId); }}>
            <span className="nb-ic"><Ico n={n.kind === 'quarantine' ? 'stop' : 'check'} s={14} /></span>
            <span className="nb-t"><b>{n.title}</b><span>{a?.description} · {lpCust(n.customerId)?.name}</span><small>{n.body}</small><small className="nb-m"><Mono>{n.at}</Mono> · {n.byName}</small></span>
          </button>; }) : <div className="nb-empty">No notifications</div>}
      </div></>}
  </div>;
}

// ───────────────────────────────────────────────────────────
// QUEUE — inspector/admin batch work
// ───────────────────────────────────────────────────────────
function QueueView({ go }) {
  const { s, user, act, role, toast } = useLP();
  const ids = (s.queues[user.id] || []).filter(id => s.assets.some(a => a.id === id));
  const items = ids.map(id => s.assets.find(a => a.id === id));
  const [sel, setSel] = React.useState(ids);
  const key = ids.join('|');
  const prevKey = React.useRef(key);
  React.useEffect(() => { const before = prevKey.current.split('|'); setSel(p => [...p.filter(x => ids.includes(x)), ...ids.filter(x => !before.includes(x))]); prevKey.current = key; }, [key]);
  const [dlg, setDlg] = React.useState(null);
  const idx = lpInsByAsset(s);
  const done = id => (idx[id] || []).some(i => i.date === LP_TODAY);
  const chosen = items.filter(a => sel.includes(a.id));
  const custs = [...new Set(chosen.map(a => a.customerId))];
  const todo = chosen.filter(a => !done(a.id));
  const all = items.length > 0 && sel.length === items.length;
  const scanAdd = () => { const cand = s.assets.filter(a => !ids.includes(a.id) && lpCanSee(s, user, a)); const a = cand[Math.floor(Math.random() * Math.min(cand.length, 40))]; if (a) act.queueAdd([a.id]); };

  return <div className="lp-page">
    <SectionHead mono="Batch work" title="Queue" sub="Collect assets by tapping tags or from the register, then move, inspect or quarantine them together."
      right={<><Btn icon="nfc" onClick={() => setDlg('scan')}>Scan to add</Btn><Btn icon="search" onClick={() => setDlg('find')}>Find &amp; add</Btn></>} />
    {items.length ? <>
      <div className="qu-bar">
        <label className="lp-check"><input type="checkbox" checked={all} onChange={e => setSel(e.target.checked ? ids : [])} /><span><b>{sel.length}</b> of {items.length} selected</span></label>
        {role === 'inspector' && <Btn kind="primary" icon="shield" disabled={!todo.length} onClick={() => go('inspect', todo[0].id)}>Inspect {todo.length || ''}</Btn>}
        {custs.length === 1 ? <LocMoveSelect customerId={custs[0]} onChange={v => act.moveAssets(sel, v)} placeholder="Move to location…" /> : chosen.length > 0 && <span className="lp-muted qu-hint">Select one customer’s assets to move</span>}
        <Btn icon="stop" className="lp-btn-dangerline" disabled={!chosen.length} onClick={() => setDlg('qz')}>Quarantine</Btn>
        <Btn disabled={!sel.length} onClick={() => act.queueRemove(sel)}>Remove</Btn>
      </div>
      <div className="lp-table qu-t">{items.map(a => { const st = lpAssetStatus(s, a);
        return <div key={a.id} className={'qu-r' + (sel.includes(a.id) ? ' sel' : '')}>
          <input type="checkbox" checked={sel.includes(a.id)} onChange={e => setSel(e.target.checked ? [...sel, a.id] : sel.filter(x => x !== a.id))} aria-label={'Select ' + a.id} />
          <AssetPhoto a={a} size={40} />
          <button className="qu-m" onClick={() => go('asset', a.id)}><b>{a.description}</b><small><Mono>{a.id}</Mono> · {lpCust(a.customerId)?.name} · <LocationPath locId={a.locationId} short /></small></button>
          {done(a.id) && <Tag tone="ok">Inspected today</Tag>}
          <StatusPill st={st} />
          <button className="lp-x" aria-label="Remove from queue" onClick={() => act.queueRemove([a.id])}><Ico n="x" s={13} /></button>
        </div>; })}</div>
    </> : <Empty>Your queue is empty. Tap tags with <b>Scan to add</b>, or select assets in the Register and choose <b>Add to queue</b>.</Empty>}
    {dlg === 'qz' && <QuarantineDialog assets={chosen} onClose={() => setDlg(null)} />}
    {dlg === 'find' && <QueueFind onClose={() => setDlg(null)} inQueue={ids} />}
    {dlg === 'scan' && <QueueScan onClose={() => setDlg(null)} onScan={scanAdd} />}
  </div>;
}

function QueueScan({ onClose, onScan }) {
  const [n, setN] = React.useState(0); const [busy, setBusy] = React.useState(true);
  React.useEffect(() => { if (!busy) return; const t = setTimeout(() => { onScan(); setN(x => x + 1); setBusy(false); }, 1100); return () => clearTimeout(t); }, [busy]);
  return <Modal title="Scan to add" onClose={onClose} width={380}>
    <div className="lp-stack lp-center">
      <div className={'scan-ring' + (busy ? '' : ' ok')}><Ico n={busy ? 'nfc' : 'check'} s={36} /></div>
      <h4>{busy ? 'Hold the device to the next tag' : `${n} added this session`}</h4>
      <p className="lp-muted">Keep tapping tags. Each one is added to your queue.</p>
      <div className="lp-row-gap"><Btn onClick={onClose}>Done</Btn><Btn kind="primary" icon="nfc" disabled={busy} onClick={() => setBusy(true)}>Scan next</Btn></div>
    </div>
  </Modal>;
}

function QueueFind({ onClose, inQueue }) {
  const { s, user, act } = useLP(); const [q, setQ] = React.useState('');
  const res = q.length < 2 ? [] : s.assets.filter(a => lpCanSee(s, user, a) && (a.id + ' ' + a.description + ' ' + a.serial).toLowerCase().includes(q.toLowerCase())).slice(0, 30);
  return <Modal title="Find & add to queue" onClose={onClose} width={560}>
    <div className="lp-stack">
      <div className="lp-search"><Ico n="search" /><input autoFocus placeholder="Asset ID, description or serial" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="qu-find">{res.map(a => <div key={a.id} className="qu-r"><span className="qu-m"><b>{a.description}</b><small><Mono>{a.id}</Mono> · {a.serial} · {lpCust(a.customerId)?.name}</small></span>
        {inQueue.includes(a.id) ? <Tag>In queue</Tag> : <Btn size="sm" icon="plus" onClick={() => act.queueAdd([a.id])}>Add</Btn>}</div>)}
        {q.length >= 2 && !res.length && <Empty>No matches</Empty>}</div>
    </div>
  </Modal>;
}

// ───────────────────────────────────────────────────────────
// SETUP — Inspection types · Categories · Smart codes
// ───────────────────────────────────────────────────────────
function SetupView({ builderMode }) {
  const [tab, setTab] = React.useState(() => localStorage.getItem('lp-setup-tab') || 'types');
  React.useEffect(() => { localStorage.setItem('lp-setup-tab', tab); }, [tab]);
  return <div className="su">
    <div className="lp-page su-tabs"><div className="lp-tabs">{[['types', 'Inspection types'], ['categories', 'Categories'], ['codes', 'Smart codes']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div></div>
    {tab === 'types' ? <TypeBuilder mode={builderMode} />
      : tab === 'categories' ? <div className="lp-page"><CategoriesView /></div>
      : <div className="lp-page"><SmartCodesView /></div>}
  </div>;
}

function CategoriesView() {
  const { s } = useLP(); const [ed, setEd] = React.useState(null); const [q, setQ] = React.useState('');
  const [open, setOpen] = React.useState(() => new Set());
  const kids = React.useMemo(() => { const m = {}; s.categories.forEach(c => { (m[c.parentId || '_'] = m[c.parentId || '_'] || []).push(c); }); Object.values(m).forEach(l => l.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))); return m; }, [s.categories]);
  const counts = React.useMemo(() => { const own = {}; s.assets.forEach(a => { own[a.categoryId] = (own[a.categoryId] || 0) + 1; }); const tot = {}; const m = lpCatMap(s);
    Object.entries(own).forEach(([id, n]) => { let c = m.get(id), g = 0; while (c && g++ < 9) { tot[c.id] = (tot[c.id] || 0) + n; c = m.get(c.parentId); } }); return { own, tot }; }, [s.assets, s.categories]);
  const unmatched = s.assets.filter(a => !a.categoryId).length;
  const ql = q.trim().toLowerCase();
  const hits = ql.length > 1 ? s.categories.filter(c => c.path.toLowerCase().includes(ql)).slice(0, 120) : null;
  const toggle = id => setOpen(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const Row = ({ c }) => { const tId = lpCatType(s, c.id); const t = tId && lpTypeS(s, tId); const ivl = c.interval ?? t?.interval; const ch = kids[c.id] || []; const isOpen = open.has(c.id) || !!hits;
    return <>
      <div className={'lp-tr cat-tr d' + Math.min(c.depth, 3)}>
        <span className="cat-name" style={{ paddingLeft: hits ? 0 : c.depth * 22 }}>
          {!hits && (ch.length ? <button className="cat-tw" onClick={() => toggle(c.id)} aria-label={isOpen ? 'Collapse' : 'Expand'}><Ico n="chev" s={12} /></button> : <span className="cat-tw sp" />)}
          <span className="cat-nm">{hits ? <><small className="lp-muted">{c.path.split(', ').slice(0, -1).join(' › ')}{c.depth ? ' › ' : ''}</small><b>{c.name}</b></> : <b>{c.name}</b>}{!hits && ch.length > 0 && <small className="lp-muted"> · {ch.length}</small>}</span>
        </span>
        <span>{t ? <><Mono>{t.code}</Mono> {t.name}{!c.typeId && <small className="lp-muted"> · inherited</small>}</> : <span className="lp-muted">—</span>}</span>
        <span>{ivl ? ivl + ' months' : t ? 'One-off' : '—'}{c.interval != null && <small className="lp-muted"> · set here</small>}</span>
        <span className="lp-chips">{t?.meters?.length ? t.meters.map(m => <Tag key={m.key}>{m.label}</Tag>) : <span className="lp-muted">None</span>}</span>
        <span><Mono>{(counts.tot[c.id] || 0).toLocaleString('en-GB')}</Mono></span>
        <span><button className="lp-x" title="Edit" onClick={() => setEd(c)}><Ico n="pen" s={14} /></button></span>
      </div>
      {!hits && open.has(c.id) && ch.map(k => <Row key={k.id} c={k} />)}
    </>; };
  return <>
    <SectionHead mono="Configuration" title="Categories" sub={`SiteCert list · ${s.categories.filter(c => !c.parentId).length} top-level categories, ${s.categories.length.toLocaleString('en-GB')} in total. A category sets the default inspection type, interval and meter readings, and sub-categories inherit them.`} right={<Btn kind="primary" icon="plus" onClick={() => setEd({ name: '', parentId: null, typeId: null, interval: null })}>New category</Btn>} />
    <div className="lp-callout info"><Ico n="layers" /><span>Imported from <b>sitecert_categories.csv</b> (1,167 rows, 5 duplicates merged). Assets were matched by their description, e.g. “PPE, Lanyard, Twin Energy Absorbing”. {unmatched ? <><b>{unmatched.toLocaleString('en-GB')}</b> assets had no match and need a category.</> : 'Every asset matched a category.'}</span></div>
    <div className="lp-toolbar"><div className="lp-search"><Ico n="search" /><input placeholder="Search 1,162 categories, e.g. “violet” or “shackle”" value={q} onChange={e => setQ(e.target.value)} /></div>
      {!hits && <button className="lp-link" onClick={() => setOpen(new Set())}>Collapse all</button>}</div>
    <div className="lp-table cat-t">
      <div className="lp-tr lp-th cat-tr"><span>Category</span><span>Inspection type</span><span>Interval</span><span>Meter readings</span><span>Assets</span><span /></div>
      {(hits || kids['_'] || []).map(c => <Row key={c.id} c={c} />)}
      {hits && !hits.length && <Empty>No categories match “{q}”.</Empty>}
    </div>
    {ed && <CategoryDialog c={ed} count={counts.tot[ed.id] || 0} hasKids={!!(kids[ed.id] || []).length} onClose={() => setEd(null)} />}
  </>;
}

// Searchable picker over the whole tree (used in Add asset + category parent)
function CatPicker({ value, onChange, allowNone, noneLabel = 'Top level (no parent)', exclude }) {
  const { s } = useLP(); const [q, setQ] = React.useState(''); const [open, setOpen] = React.useState(false);
  const cur = lpCatMap(s).get(value);
  const ql = q.trim().toLowerCase();
  const list = s.categories.filter(c => (!exclude || !(c.id === exclude || c.path.startsWith(lpCatName(s, exclude) + ', '))) && (!ql || c.path.toLowerCase().includes(ql))).sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })).slice(0, 80);
  return <div className="cp">
    <button type="button" className="lp-in cp-btn" onClick={() => setOpen(!open)}>{cur ? <span>{cur.path.split(', ').map((p, i, arr) => i < arr.length - 1 ? <span key={i} className="lp-muted">{p} › </span> : <b key={i}>{p}</b>)}</span> : <span className="lp-muted">{allowNone ? noneLabel : 'Choose a category…'}</span>}<Ico n="chev" s={12} /></button>
    {open && <div className="cp-pop">
      <div className="lp-search"><Ico n="search" /><input autoFocus placeholder="Type to search, e.g. webbing violet" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="cp-list">
        {allowNone && <button type="button" onClick={() => { onChange(null); setOpen(false); }}><span className="lp-muted">{noneLabel}</span></button>}
        {list.map(c => <button type="button" key={c.id} className={c.id === value ? 'on' : ''} onClick={() => { onChange(c.id); setOpen(false); setQ(''); }}><span className="lp-muted">{c.path.split(', ').slice(0, -1).join(' › ')}{c.depth ? ' › ' : ''}</span><b>{c.name}</b></button>)}
        {!list.length && <div className="lp-muted cp-none">No match</div>}
      </div>
    </div>}
  </div>;
}

function CategoryDialog({ c, count, hasKids, onClose }) {
  const { s, act } = useLP(); const [f, setF] = React.useState({ ...c });
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const inherited = f.parentId ? lpCatType(s, f.parentId) : null;
  const effType = f.typeId || inherited; const t = effType && lpTypeS(s, effType);
  const save = () => { act.saveCategory(f); onClose(); };
  return <Modal title={c.id ? 'Edit category' : 'New category'} sub={c.id ? `${c.guid ? 'SiteCert ID ' + c.guid.slice(0, 8) + '… · ' : ''}${count.toLocaleString('en-GB')} assets incl. sub-categories` : null} onClose={onClose} width={560}
    foot={<>{c.id && !count && !hasKids && <Btn kind="dangerline" onClick={() => { act.deleteCategory(c.id); onClose(); }}>Delete</Btn>}<span style={{ flex: 1 }} /><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!f.name.trim() || (!f.parentId && !f.typeId)} onClick={save}>Save</Btn></>}>
    <div className="lp-stack">
      <Field label="Name"><input className="lp-in" value={f.name} onChange={e => set('name', e.target.value)} placeholder="e.g. 5Mtr" /></Field>
      <div className="lp-field"><span className="lp-field-l">Sits under</span><CatPicker value={f.parentId} onChange={v => set('parentId', v)} allowNone exclude={c.id} /></div>
      <Field label="Default inspection type" hint={f.parentId ? 'Leave as inherited to follow the parent category' : 'Required for top-level categories'}><select className="lp-in" value={f.typeId || ''} onChange={e => set('typeId', e.target.value || null)}>{f.parentId && <option value="">Inherit from parent{inherited ? ` (${lpTypeS(s, inherited)?.code})` : ''}</option>}{!f.parentId && !f.typeId && <option value="">Choose…</option>}{s.types.filter(x => x.kind !== 'maint').map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></Field>
      <Field label="Examination interval" hint={t ? `Leave as type default to follow ${t.code} (${t.interval ? t.interval + ' months' : 'one-off'})` : null}><select className="lp-in" value={f.interval ?? ''} onChange={e => set('interval', e.target.value === '' ? null : +e.target.value)}><option value="">Type default</option>{[3, 6, 12, 24].map(m => <option key={m} value={m}>{m} months</option>)}</select></Field>
      <div className="lp-callout info"><Ico n="clock" />{t?.meters?.length ? <>Inspectors record <b>&nbsp;{t.meters.map(m => m.label).join(' & ')}&nbsp;</b> at every examination. Set this on the inspection type.</> : 'No meter readings for this inspection type. That’s normal for accessories and PPE.'}</div>
    </div>
  </Modal>;
}

// Meter editor — shown inside the inspection-type header (lp-admin TBHeader)
function TBMeters({ t }) {
  const { act } = useLP(); const ms = t.meters || []; const [l, setL] = React.useState(''); const [u, setU] = React.useState('hrs');
  const add = () => { act.updateType(t.id, { meters: [...ms, { key: l.toLowerCase().replace(/\W+/g, '') || 'm' + Date.now() % 1000, label: l.trim(), unit: u }] }); setL(''); };
  return <div className="lp-field"><span className="lp-field-l">Meter readings recorded at each inspection</span>
    <div className="tb-meters">
      {ms.map(m => <span key={m.key} className="tb-meter"><b>{m.label}</b><Mono>{m.unit}</Mono><button type="button" aria-label="Remove" onClick={() => act.updateType(t.id, { meters: ms.filter(x => x.key !== m.key) })}><Ico n="x" s={11} /></button></span>)}
      <input className="lp-in tb-in" placeholder={ms.length ? 'Add another…' : 'e.g. Hours'} value={l} onChange={e => setL(e.target.value)} onKeyDown={e => e.key === 'Enter' && l.trim() && add()} />
      <select className="lp-in tb-in" value={u} onChange={e => setU(e.target.value)}>{['hrs', 'miles', 'km', 'cycles', 'lifts'].map(x => <option key={x}>{x}</option>)}</select>
      <Btn size="sm" icon="plus" disabled={!l.trim()} onClick={add}>Add</Btn>
    </div>
    <span className="lp-field-h">{ms.length ? 'Required before the inspector can continue. Printed on the certificate, with history kept on the asset.' : 'None. Typical for lifting accessories and PPE.'}</span>
  </div>;
}

// ── Smart codes ───────────────────────────────────────────────
function SmartCodesView() {
  const { s, toast } = useLP();
  const [f, setF] = React.useState('available'); const [batch, setBatch] = React.useState('all'); const [q, setQ] = React.useState(''); const [dlg, setDlg] = React.useState(null);
  const stOf = c => c.void ? 'void' : c.assetId ? 'assigned' : 'available';
  const batches = [...new Set(s.codes.map(c => c.batch))];
  const list = s.codes.filter(c => (f === 'all' || stOf(c) === f) && (batch === 'all' || c.batch === batch) && (!q || (c.code + ' ' + (c.assetId || '')).toLowerCase().includes(q.toLowerCase()))).slice().reverse();
  const cnt = k => s.codes.filter(c => stOf(c) === k).length;
  const csv = (rows, name) => lpDownload(name, ['code,url,batch,created,asset', ...rows.map(c => [c.code, lpCodeUrl(c.code), c.batch, c.created, c.assetId || ''].join(','))].join('\n'));
  return <>
    <SectionHead mono="Configuration" title="Smart codes" sub="Permanent web links for NFC tags and QR labels. Generate them in batches, encode them onto tags, and assign each tag by scanning it on an asset." right={<Btn kind="primary" icon="plus" onClick={() => setDlg('gen')}>Generate codes</Btn>} />
    <div className="sc-kpis">
      {[['available', 'Available to assign', 'ok'], ['assigned', 'Assigned to assets', ''], ['void', 'Voided', 'muted']].map(([k, l, tone]) => <button key={k} className={'ad-kpi sc-kpi' + (f === k ? ' on' : '') + (tone ? ' t-' + tone : '')} onClick={() => setF(k)}><small>{l}</small><b>{cnt(k)}</b></button>)}
      <button className={'ad-kpi sc-kpi' + (f === 'all' ? ' on' : '')} onClick={() => setF('all')}><small>Total generated</small><b>{s.codes.length}</b></button>
    </div>
    <div className="sc-bar">
      <div className="lp-search"><Ico n="search" /><input placeholder="Code or asset ID" value={q} onChange={e => setQ(e.target.value)} /></div>
      <select className="lp-in lp-sel" value={batch} onChange={e => setBatch(e.target.value)}><option value="all">All batches</option>{batches.map(b => <option key={b} value={b}>{b} ({s.codes.filter(c => c.batch === b).length})</option>)}</select>
      <span style={{ flex: 1 }} />
      <Btn icon="down" onClick={() => csv(list, `smart-codes-${batch}-${f}.csv`)}>Export CSV ({list.length})</Btn>
      <Btn icon="print" onClick={() => setDlg('print')}>Print QR labels</Btn>
    </div>
    <div className="lp-table">
      <div className="lp-tr lp-th sc-tr"><span>Code</span><span>Link encoded on tag</span><span>Batch</span><span>Created</span><span>Asset</span><span /></div>
      {list.slice(0, 200).map(c => { const a = c.assetId && s.assets.find(x => x.id === c.assetId);
        return <div key={c.code} className={'lp-tr sc-tr' + (c.void ? ' void' : '')}>
          <span><Mono className="sc-code">{c.code}</Mono></span>
          <span className="sc-link"><Mono>{lpCodeUrl(c.code).replace('https://', '')}</Mono></span>
          <span><Mono>{c.batch}</Mono></span>
          <span><Mono>{lpFmt(c.created)}</Mono></span>
          <span>{c.void ? <Tag tone="muted">Voided</Tag> : a ? <span className="sc-asset"><b>{a.id}</b><small>{a.description}</small></span> : <Tag tone="ok">Available</Tag>}</span>
          <span><button className="lp-x" title="Copy link" onClick={() => { navigator.clipboard?.writeText(lpCodeUrl(c.code)); toast('Link copied'); }}><Ico n="doc" s={13} /></button></span>
        </div>; })}
      {!list.length && <Empty>No codes match.</Empty>}
    </div>
    {dlg === 'gen' && <GenerateCodesDialog batches={batches} onClose={() => setDlg(null)} onMade={(b) => { setBatch(b); setF('available'); }} csv={csv} />}
    {dlg === 'print' && <PrintCodesDialog codes={list.filter(c => !c.void)} onClose={() => setDlg(null)} />}
  </>;
}

function GenerateCodesDialog({ batches, onClose, onMade, csv }) {
  const { s, act, toast } = useLP();
  const ym = LP_TODAY.slice(2, 4) + LP_TODAY.slice(5, 7);
  const [n, setN] = React.useState(50); const [label, setLabel] = React.useState(`B-${ym}-${batches.filter(b => b.startsWith('B-' + ym)).length + 1}`); const [dl, setDl] = React.useState(true);
  const go = () => { const r = lpNewCodes(s.codes, s.nextCode, n); act.addCodes(r.list, label, r.next); if (dl) csv(r.list.map(code => ({ code, batch: label, created: LP_TODAY })), `smart-codes-${label}.csv`); toast(`${n} codes generated in ${label}`); onMade(label); onClose(); };
  return <Modal title="Generate smart codes" sub="Each code becomes a permanent link: portal.larkineng.com/t/XXXXXX" onClose={onClose} width={500}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" icon="plus" disabled={!(n > 0 && n <= 5000) || !label.trim()} onClick={go}>Generate {n > 0 ? n : ''}</Btn></>}>
    <div className="lp-stack">
      <Field label="How many?"><div className="lp-row-gap"><Seg value={n} onChange={setN} options={[1, 10, 50, 100, 250, 500].map(v => ({ v, l: String(v) }))} /><input className="lp-in lp-mono" style={{ width: 100 }} type="number" min="1" max="5000" value={n} onChange={e => setN(+e.target.value)} /></div></Field>
      <Field label="Batch label" hint="Write this on the box of tags so you can match them up"><input className="lp-in lp-mono" value={label} onChange={e => setLabel(e.target.value)} /></Field>
      <label className="lp-check"><input type="checkbox" checked={dl} onChange={e => setDl(e.target.checked)} />Download CSV for the NFC encoder / tag supplier (one URL per row)</label>
      <div className="lp-callout info"><Ico n="nfc" />Codes stay in the pool as <b>&nbsp;Available&nbsp;</b> until a tag is scanned on an asset. Scanning an unassigned tag offers to assign it.</div>
    </div>
  </Modal>;
}

function PrintCodesDialog({ codes, onClose }) {
  const { toast } = useLP(); const show = codes.slice(0, 24);
  return <Modal title="Print QR labels" sub={`${codes.length} code${codes.length === 1 ? '' : 's'} · 50×30mm labels · preview of first ${show.length}`} onClose={onClose} width={720}
    foot={<><Btn onClick={onClose}>Close</Btn><Btn kind="primary" icon="print" disabled={!codes.length} onClick={() => { toast(`${codes.length} labels sent to printer`); onClose(); }}>Print {codes.length}</Btn></>}>
    <div className="sc-sheet">{show.map(c => <div key={c.code} className="sc-lab"><QR text={lpCodeUrl(c.code)} size={64} /><div><b>{c.code}</b><small>Tap or scan</small><small>LARKIN</small></div></div>)}</div>
  </Modal>;
}

// ── Meter history (asset tab) ─────────────────────────────────
function MeterHistory({ a, t }) {
  const rs = (a.readings || []).slice().sort((x, y) => y.date.localeCompare(x.date));
  if (!rs.length) return <Empty>No readings yet. They’re recorded at each inspection.</Empty>;
  return <div className="lp-table"><div className="lp-tr lp-th mt-tr"><span>Date</span><span>Reading</span><span>Value</span><span>Recorded by</span></div>
    {rs.map((r, i) => { const m = (t.meters || []).find(x => x.key === r.key); return <div key={i} className="lp-tr mt-tr"><span><Mono>{lpFmt(r.date)}</Mono></span><span>{m?.label || r.key}</span><span><Mono>{Number(r.value).toLocaleString('en-GB')} {m?.unit || ''}</Mono></span><span>{lpUser(r.by).name}</span></div>; })}</div>;
}

Object.assign(window, { lpResolveVerify, RTSAlert, VerifyFixes, lpVerifyDone, lpCatType, lpCatMap, lpMatchCat, CatPicker, RTSBanner, ReleaseHistory, lpEmailTo, LP_CATEGORIES, LP_CAT_GROUPS, LP_Q_REASONS, lpGuessCat, lpCatName, lpCatGroups, lpTypeS, lpLastReading, lpMakeCode, lpCodeUrl, lpNewCodes, lpNotifyTo, lpCanRelease, lpOpsActions, QuarantineDialog, ReleaseDialog, QuarantineBanner, NotifBell, QueueView, SetupView, CategoriesView, TBMeters, SmartCodesView, MeterHistory });
