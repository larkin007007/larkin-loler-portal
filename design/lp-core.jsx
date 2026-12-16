// ───────────────────────────────────────────────────────────
// Core: store/context, status logic, shared primitives
// ───────────────────────────────────────────────────────────
const LPCtx = React.createContext(null);
const useLP = () => React.useContext(LPCtx);

const lpUser = (id) => (window.__lpUsers || LP_USERS).find(u => u.id === id) || LP_USERS.find(u => u.id === id) || { name: '\u2014', initials: '?' };

// ── Access scoping ──────────────────────────────────────────
const lpIsStaff = (u) => u && ['admin', 'inspector', 'viewer'].includes(u.role);
const lpAccess = (u, cid) => u?.access?.find(x => x.customerId === cid);
const lpIsCustAdmin = (u, cid) => !!lpAccess(u, cid)?.admin;
// customers a user can see at all
const lpUserCusts = (u) => !u ? [] : u.role === 'admin' || u.role === 'inspector' ? LP_CUSTOMERS.map(c => c.id) : u.role === 'viewer' ? (u.customers || []) : (u.access || []).map(x => x.customerId);
// null = all locations; array = allowed location ids incl. descendants
const lpAllowedLocs = (s, u, cid) => { if (!u || u.role !== 'customer') return null; const acc = lpAccess(u, cid); if (!acc || !acc.locations) return null; return [...new Set(acc.locations.flatMap(l => lpLocDescIds(s.locations, l)))]; };
function lpCanSee(s, u, a) {
  if (!u) return true;
  if (u.role === 'customer') { if (a.customerId !== u.customerId) return false; const al = lpAllowedLocs(s, u, a.customerId); return !al || al.includes(a.locationId); }
  return lpUserCusts(u).includes(a.customerId);
}
const lpType = (id) => LP_TYPES.find(t => t.id === id) || (window.__lpTypes || []).find(t => t.id === id);
const lpCust = (id) => LP_CUSTOMERS.find(c => c.id === id);
const lpSite = (id) => LP_SITES.find(c => c.id === id);

function lpInitialState() {
  return {
    assets: LP_ASSETS.map(a => ({ ...a, attrs: { ...(a.attrs || {}) } })),
    locations: LP_LOCATIONS.map(l => ({ ...l })),
    users: LP_USERS.map(u => ({ ...u, access: u.access ? u.access.map(x => ({ ...x })) : undefined })),
    attrDefs: LP_ATTR_DEFS.map(d => ({ ...d })),
    types: LP_TYPES.map(t => ({ ...t })),
    inspections: lpSeedInspections(),
    defects: LP_DEFECTS.map(d => ({ ...d, actions: [...d.actions] })),
    docs: LP_DOCS.map(d => ({ ...d })),
    requests: LP_REQUESTS.map(r => ({ ...r })),
    jobs: LP_JOBS.map(j => ({ ...j })),
    audit: LP_AUDIT.map(a => ({ ...a })),
    outbox: [],
    online: true,
    nextReport: 1525,
    nextDefect: 119,
  };
}

// Per-assetId index over the inspections array (rebuilt whenever the array identity changes)
const __lpInsIdx = new WeakMap();
function lpInsByAsset(s) {
  let m = __lpInsIdx.get(s.inspections);
  if (!m) { m = {}; s.inspections.forEach(i => { (m[i.assetId] || (m[i.assetId] = [])).push(i); }); __lpInsIdx.set(s.inspections, m); }
  return m;
}
function lpLatestIssued(s, assetId) {
  return (lpInsByAsset(s)[assetId] || []).filter(i => i.status === 'issued' && lpType(i.typeId)?.kind !== 'maint')
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

// status: ok | due | overdue | danger | oos | none
function lpAssetStatus(s, a) {
  const last = lpLatestIssued(s, a.id);
  const openDanger = s.defects.some(d => d.assetId === a.id && d.cat === 'danger' && d.status === 'open');
  const next = last?.next;
  const days = next ? lpDaysBetween(LP_TODAY, next) : null;
  let key = 'ok', label = 'In date', sub = next ? `Next examination due ${lpFmt(next)}` : '';
  if (!last) { key = 'none'; label = 'No record'; sub = 'Awaiting first examination'; }
  else if (!last.safe) { key = 'danger'; label = 'Do not use'; sub = 'Failed thorough examination'; }
  else if (days < 0) { key = 'overdue'; label = 'Overdue'; sub = `Examination overdue by ${-days} day${days === -1 ? '' : 's'}`; }
  else if (days <= 30) { key = 'due'; label = 'Due soon'; sub = `Due in ${days} day${days === 1 ? '' : 's'} \u2014 ${lpFmt(next)}`; }
  if (a.oos || openDanger) { key = 'oos'; label = 'Quarantined'; sub = a.quarantine ? `${a.quarantine.reason} \u2014 do not use` : openDanger ? 'Dangerous defect reported \u2014 do not use' : 'Quarantined \u2014 do not use'; }
  return { key, label, sub, next, last, days };
}

function Ico({ n, s = 16 }) {
  const p = { width: s, height: s, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const paths = {
    plus: <path d="M8 3v10M3 8h10" />,
    x: <path d="M4 4l8 8M12 4l-8 8" />,
    check: <path d="M3 8.5l3 3 7-7" />,
    chev: <path d="M6 3l5 5-5 5" />,
    back: <path d="M10 3L5 8l5 5" />,
    down: <path d="M8 2v9M4 7l4 4 4-4M3 14h10" />,
    up: <path d="M8 13V4M4 8l4-4 4 4M3 2h10" />,
    doc: <><path d="M4 1.5h5l3 3v10H4z" /><path d="M9 1.5v3h3" /></>,
    cam: <><rect x="1.5" y="4" width="13" height="9" rx="1" /><circle cx="8" cy="8.5" r="2.5" /><path d="M5.5 4l1-2h3l1 2" /></>,
    warn: <><path d="M8 1.8l6.5 12H1.5z" /><path d="M8 6.5v3.2M8 11.6v.1" /></>,
    nfc: <path d="M5 4.5c2 2 2 5 0 7M8 3c3 3 3 7 0 10M11 1.5c4 4 4 9 0 13" />,
    lock: <><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 016 0v2" /></>,
    search: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></>,
    sync: <><path d="M2.5 8a5.5 5.5 0 019.5-3.8M13.5 8A5.5 5.5 0 014 11.8" /><path d="M12 1.5v3h-3M4 14.5v-3h3" /></>,
    cloudoff: <><path d="M2 2l12 12" /><path d="M5 5.2A3.5 3.5 0 004 12h7M12.5 11.6A2.6 2.6 0 0011.5 7a4 4 0 00-4.6-3" /></>,
    phone: <><rect x="4" y="1.5" width="8" height="13" rx="1.5" /><path d="M7 12.5h2" /></>,
    mail: <><rect x="1.5" y="3.5" width="13" height="9" rx="1" /><path d="M2 4l6 5 6-5" /></>,
    grid: <><rect x="2" y="2" width="5" height="5" /><rect x="9" y="2" width="5" height="5" /><rect x="2" y="9" width="5" height="5" /><rect x="9" y="9" width="5" height="5" /></>,
    list: <path d="M5 4h9M5 8h9M5 12h9M2 4h.1M2 8h.1M2 12h.1" />,
    cal: <><rect x="2" y="3" width="12" height="11" rx="1" /><path d="M2 6.5h12M5 1.5v3M11 1.5v3" /></>,
    user: <><circle cx="8" cy="5.5" r="3" /><path d="M2.5 14.5c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" /></>,
    shield: <><path d="M8 1.5l5.5 2v4.5c0 3.2-2.4 5.6-5.5 6.5-3.1-.9-5.5-3.3-5.5-6.5V3.5z" /><path d="M5.5 8l2 2 3-3.5" /></>,
    stop: <><circle cx="8" cy="8" r="6.5" /><path d="M3.5 12.5l9-9" /></>,
    pen: <path d="M11 2l3 3-8.5 8.5H2.5v-3z" />,
    layers: <><path d="M8 1.5l6.5 3.5L8 8.5 1.5 5z" /><path d="M1.5 8L8 11.5 14.5 8M1.5 11L8 14.5 14.5 11" /></>,
    clock: <><circle cx="8" cy="8" r="6.5" /><path d="M8 4.5V8l2.5 1.5" /></>,
    qr: <><rect x="2" y="2" width="4.5" height="4.5" /><rect x="9.5" y="2" width="4.5" height="4.5" /><rect x="2" y="9.5" width="4.5" height="4.5" /><path d="M9.5 9.5h2v2h-2zM12 12h2v2h-2z" /></>,
    print: <><path d="M4 6V1.5h8V6M4 11.5H2.5V6h11v5.5H12" /><rect x="4" y="9.5" width="8" height="5" /></>,
    eye: <><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="8" cy="8" r="2" /></>,
    out: <path d="M6 2.5H2.5v11H6M10.5 5L13.5 8l-3 3M13.5 8H6" />,
    home: <path d="M2 7.5L8 2l6 5.5V14H2z" />,
    pin: <><path d="M8 14.5s-4.5-4.3-4.5-8a4.5 4.5 0 019 0c0 3.7-4.5 8-4.5 8z" /><circle cx="8" cy="6.5" r="1.6" /></>,
    table: <><rect x="1.5" y="2.5" width="13" height="11" rx="1" /><path d="M1.5 6h13M1.5 9.5h13M6 6v7.5" /></>,
    cols: <><rect x="1.5" y="2.5" width="13" height="11" rx="1" /><path d="M6 2.5v11M10 2.5v11" /></>,
    filter: <path d="M2 3h12l-4.5 5.5V13l-3 1.5v-6z" />,
    sort: <path d="M5 2.5v11M2.5 11L5 13.5 7.5 11M11 13.5v-11M8.5 5L11 2.5 13.5 5" />,
    move: <path d="M8 1.5v13M1.5 8h13M8 1.5L6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" />,
    folder: <path d="M1.5 4v9h13V5.5H7.5L6 4z" />,
    grip: <path d="M6 3.5h.1M10 3.5h.1M6 8h.1M10 8h.1M6 12.5h.1M10 12.5h.1" />,
    bell: <><path d="M4 11.5V7a4 4 0 018 0v4.5l1.5 1.5h-11z" /><path d="M6.5 14.5h3" /></>,
    archive: <><rect x="1.5" y="2.5" width="13" height="3.5" rx=".5" /><path d="M2.5 6v7.5h11V6M6.5 9h3" /></>,
    gauge: <><path d="M2 11a6 6 0 1112 0" /><path d="M8 11l3-4" /></>,
  };
  return <svg {...p} aria-hidden="true">{paths[n]}</svg>;
}

function Logo({ h = 28 }) {
  return <span className="lp-logo" style={{ height: h }}><img src="assets/larkin-logo-a.jpg" alt="Larkin Eng Services ltd" /></span>;
}

function Btn({ kind = 'ghost', size, icon, children, className = '', ...rest }) {
  return <button type="button" className={`lp-btn lp-btn-${kind}${size ? ' lp-btn-' + size : ''} ${className}`} {...rest}>{icon && <Ico n={icon} s={size === 'lg' ? 18 : 15} />}{children != null && <span>{children}</span>}</button>;
}

function StatusPill({ st, size }) {
  return <span className={`lp-status st-${st.key}${size ? ' lp-status-' + size : ''}`}><i />{st.label}</span>;
}

function Tag({ children, tone }) { return <span className={'lp-tag' + (tone ? ' tag-' + tone : '')}>{children}</span>; }
function Mono({ children, className = '' }) { return <span className={'lp-mono ' + className}>{children}</span>; }

function Field({ label, hint, children, wide }) {
  return <label className={'lp-field' + (wide ? ' wide' : '')}><span className="lp-field-l">{label}</span>{children}{hint && <span className="lp-field-h">{hint}</span>}</label>;
}

function Seg({ value, options, onChange, size }) {
  return <div className={'lp-seg' + (size ? ' lp-seg-' + size : '')} role="radiogroup">
    {options.map(o => { const v = typeof o === 'string' ? o : o.v; const l = typeof o === 'string' ? o : o.l; const tone = o.tone;
      return <button key={v} type="button" role="radio" aria-checked={value === v} className={(value === v ? 'on ' : '') + (tone ? 'tone-' + tone : '')} onClick={() => onChange(v)}>{l}</button>; })}
  </div>;
}

function Modal({ title, sub, onClose, children, foot, width = 560, className = '' }) {
  React.useEffect(() => { const k = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return ReactDOM.createPortal(<div className="lp-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className={'lp-modal ' + className} style={{ maxWidth: width }} role="dialog" aria-label={title}>
      <header><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div><button className="lp-x" onClick={onClose} aria-label="Close"><Ico n="x" /></button></header>
      <div className="lp-modal-b">{children}</div>
      {foot && <footer>{foot}</footer>}
    </div>
  </div>, document.getElementById('lp-portal'));
}

function Toasts() {
  const { toasts } = useLP();
  return <div className="lp-toasts">{toasts.map(t => <div key={t.id} className="lp-toast"><Ico n="check" />{t.text}</div>)}</div>;
}

function Empty({ children }) { return <div className="lp-empty">{children}</div>; }

function SectionHead({ title, sub, right, mono }) {
  return <div className="lp-sh"><div>{mono && <div className="lp-eyebrow">{mono}</div>}<h2>{title}</h2>{sub && <p>{sub}</p>}</div>{right && <div className="lp-sh-r">{right}</div>}</div>;
}

function QR({ text, size = 120 }) {
  const svg = React.useMemo(() => {
    try { if (!window.qrcode) return null; const q = window.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch (e) { return null; }
  }, [text]);
  if (!svg) return <div className="lp-qr-ph" style={{ width: size, height: size }}>QR</div>;
  return <div className="lp-qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

function PhotoPicker({ photos, setPhotos, label = 'Add photos' }) {
  const ref = React.useRef();
  const add = (files) => setPhotos([...photos, ...Array.from(files).map(f => ({ name: f.name, url: URL.createObjectURL(f) }))]);
  return <div className="lp-photos">
    {photos.map((p, i) => <div key={i} className="lp-photo" style={{ backgroundImage: `url(${p.url})` }}><button type="button" onClick={() => setPhotos(photos.filter((_, j) => j !== i))} aria-label="Remove"><Ico n="x" s={12} /></button></div>)}
    <button type="button" className="lp-photo-add" onClick={() => ref.current.click()}><Ico n="cam" s={20} /><span>{label}</span></button>
    <input ref={ref} type="file" accept="image/*" capture="environment" multiple hidden onChange={e => add(e.target.files)} />
  </div>;
}

function PhotoStub({ n = 1, label }) {
  return <div className="lp-photos">{Array.from({ length: n }).map((_, i) => <div key={i} className="lp-photo stub"><span>{label || 'site photo'}</span></div>)}</div>;
}

function SigPad({ onChange, height = 120 }) {
  const ref = React.useRef(); const drawing = React.useRef(false); const [has, setHas] = React.useState(false);
  React.useEffect(() => { const c = ref.current; const r = c.getBoundingClientRect(); c.width = r.width * 2; c.height = r.height * 2; const x = c.getContext('2d'); x.scale(2, 2); x.lineWidth = 2; x.lineCap = 'round'; x.strokeStyle = '#111'; }, []);
  const pos = e => { const r = ref.current.getBoundingClientRect(); const t = e.touches ? e.touches[0] : e; return [t.clientX - r.left, t.clientY - r.top]; };
  const start = e => { drawing.current = true; const x = ref.current.getContext('2d'); x.beginPath(); x.moveTo(...pos(e)); };
  const move = e => { if (!drawing.current) return; e.preventDefault(); const x = ref.current.getContext('2d'); x.lineTo(...pos(e)); x.stroke(); if (!has) setHas(true); };
  const end = () => { if (drawing.current) { drawing.current = false; onChange && onChange(ref.current.toDataURL()); } };
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); setHas(false); onChange && onChange(null); };
  return <div className="lp-sig"><canvas ref={ref} style={{ height }} onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end} onTouchStart={start} onTouchMove={move} onTouchEnd={end} />
    {!has && <span className="lp-sig-ph">Sign here</span>}<button type="button" onClick={clear}>Clear</button></div>;
}

function lpDownload(name, text, mime = 'text/csv') {
  const b = new Blob([text], { type: mime }); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 500);
}

// Asset row used in lists
function AssetRow({ a, onOpen, right }) {
  const { s, role } = useLP(); const st = lpAssetStatus(s, a); const t = lpType(a.typeId);
  const flag = a.rts && (role === 'admin' || role === 'inspector');
  return <button type="button" className="lp-arow" onClick={() => onOpen(a.id)}>
    {flag && <span className="lp-arow-flag" title="Returned to service by customer: verify the fix"><Ico n="search" s={12} />Verify fix</span>}
    <span className={'lp-arow-bar st-' + st.key} />
    <AssetPhoto a={a} size={44} />
    <span className="lp-arow-main"><b>{a.description}</b><small><Mono>{a.id}</Mono> · {t.name} · SWL {a.swl}</small></span>
    <span className="lp-arow-due"><small>Next due</small><b>{lpFmt(st.next)}</b></span>
    <StatusPill st={st} />
    {right}
    <Ico n="chev" />
  </button>;
}

Object.assign(window, { lpIsStaff, lpAccess, lpIsCustAdmin, lpUserCusts, lpAllowedLocs, lpCanSee, LPCtx, useLP, lpUser, lpType, lpCust, lpSite, lpInitialState, lpLatestIssued, lpAssetStatus, Ico, Logo, Btn, StatusPill, Tag, Mono, Field, Seg, Modal, Toasts, Empty, SectionHead, QR, PhotoPicker, PhotoStub, SigPad, lpDownload, AssetRow });
