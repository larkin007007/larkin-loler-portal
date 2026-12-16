// ───────────────────────────────────────────────────────────
// Documents (view · download · print · archive) and
// Email reports (scheduled digests + immediate quarantine alerts).
// Loaded after lp-ops, before lp-app.
// ───────────────────────────────────────────────────────────

const lpIsImg = d => /^image\//.test(d.mime || '') || /\.(jpe?g|png|webp|gif)$/i.test(d.name || '');
const lpIsPdf = d => d.mime === 'application/pdf' || /\.pdf$/i.test(d.name || '');

function lpDocDownload(d, toast) {
  if (d.url) { const a = document.createElement('a'); a.href = d.url; a.download = d.name; a.click(); }
  toast(`${d.name} downloaded`);
}
function lpDocPrint(d) {
  if (!d.url) { document.body.classList.add('pr-doc'); window.print(); setTimeout(() => document.body.classList.remove('pr-doc'), 400); return; }
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.src = lpIsImg(d) ? 'about:blank' : d.url; document.body.appendChild(f);
  f.onload = () => { try { if (lpIsImg(d)) { f.contentDocument.body.innerHTML = `<img src="${d.url}" style="max-width:100%">`; } setTimeout(() => { f.contentWindow.print(); setTimeout(() => f.remove(), 1500); }, 200); } catch (e) { window.open(d.url); f.remove(); } };
  if (lpIsImg(d)) f.onload();
}

// One row/card for a document — every document is viewable, downloadable and printable
function DocCard({ d, showAsset, canArchive }) {
  const { s, toast } = useLP(); const [view, setView] = React.useState(false); const [arch, setArch] = React.useState(false);
  const a = showAsset && s.assets.find(x => x.id === d.assetId);
  return <div className={'ad-doc dk' + (d.archived ? ' archived' : '')}>
    <Ico n="doc" s={20} />
    <button className="dk-m" onClick={() => setView(true)}><b>{d.name}</b><small>{d.kind} · {d.size}{a ? ' · ' + a.id : ''}{d.uploadedBy ? ' · ' + d.uploadedBy : ''}{d.archived ? ` · archived ${d.archivedAt.slice(0, 10)}` : ''}</small></button>
    {d.archived ? <Tag tone="muted">Archived</Tag> : d.public ? <Tag tone="ok">Public</Tag> : null}
    <span className="dk-a">
      <button className="lp-x" title="View" onClick={() => setView(true)}><Ico n="eye" s={15} /></button>
      <button className="lp-x" title="Download" onClick={() => lpDocDownload(d, toast)}><Ico n="down" s={15} /></button>
      <button className="lp-x" title="Print" onClick={() => lpDocPrint(d)}><Ico n="print" s={15} /></button>
      {canArchive && !d.archived && <button className="lp-x" title="Archive (never deleted)" onClick={() => setArch(true)}><Ico n="archive" s={15} /></button>}
    </span>
    {view && <DocViewer d={d} onClose={() => setView(false)} />}
    {arch && <ArchiveDocDialog d={d} onClose={() => setArch(false)} />}
  </div>;
}

function DocViewer({ d, onClose }) {
  const { s, toast } = useLP(); const a = s.assets.find(x => x.id === d.assetId);
  React.useEffect(() => { const k = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return ReactDOM.createPortal(<div className="cert-viewer doc-viewer">
    <div className="cert-vbar">
      <button className="lp-x" onClick={onClose} aria-label="Close"><Ico n="back" /></button>
      <div className="cert-vt"><b>{d.name}</b><small>{d.kind} · {d.size}{a ? ` · ${a.description} · ${a.id}` : ''}{d.archived ? ' · Archived' : ''}</small></div>
      <div className="cert-va"><Btn kind="ghost-d" icon="down" onClick={() => lpDocDownload(d, toast)}>Download</Btn><Btn kind="ghost-d" icon="print" onClick={() => lpDocPrint(d)}>Print</Btn></div>
    </div>
    <div className="cert-scroll"><div className="doc-stage">
      {d.url && lpIsImg(d) ? <img src={d.url} alt={d.name} className="doc-img" />
        : d.url && lpIsPdf(d) ? <iframe src={d.url} title={d.name} className="doc-frame" />
        : <div className="doc-page">
          <div className="doc-page-h"><Logo h={26} /><span><Mono>{d.kind.toUpperCase()}</Mono></span></div>
          <h2>{d.name}</h2>
          {a && <p className="lp-muted">{a.description} · <Mono>{a.id}</Mono> · Serial <Mono>{a.serial}</Mono></p>}
          <div className="doc-lines">{Array.from({ length: 14 }).map((_, i) => <i key={i} style={{ width: (60 + (i * 37) % 40) + '%' }} />)}</div>
          <p className="doc-note">Document preview. The original file opens here at full size.</p>
        </div>}
    </div></div>
  </div>, document.getElementById('lp-portal'));
}

function ArchiveDocDialog({ d, onClose }) {
  const { act } = useLP(); const [why, setWhy] = React.useState('');
  return <Modal title="Archive document" sub={d.name} onClose={onClose} width={460}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" icon="archive" disabled={!why.trim()} onClick={() => { act.archiveDoc(d.id, why.trim()); onClose(); }}>Archive</Btn></>}>
    <div className="lp-stack">
      <div className="lp-callout info"><Ico n="lock" />Documents are never deleted. Archived files drop out of the main list but stay viewable, downloadable and printable under <b>&nbsp;Archived</b>.</div>
      <Field label="Reason *"><input className="lp-in" value={why} onChange={e => setWhy(e.target.value)} placeholder="e.g. Superseded by Rev C" /></Field>
    </div>
  </Modal>;
}

// Documents list with Active / Archived switch
function DocList({ docs, canArchive, showAsset, onAdd }) {
  const [arch, setArch] = React.useState(false);
  const live = docs.filter(d => !d.archived); const old = docs.filter(d => d.archived);
  const list = arch ? old : live;
  return <div className="lp-stack">
    {old.length > 0 && <Seg value={arch ? 'a' : 'l'} onChange={v => setArch(v === 'a')} options={[{ v: 'l', l: `Current (${live.length})` }, { v: 'a', l: `Archived (${old.length})` }]} />}
    <div className="ad-docs">
      {list.map(d => <DocCard key={d.id} d={d} canArchive={canArchive} showAsset={showAsset} />)}
      {!arch && onAdd && <button className="ad-doc add" onClick={onAdd}><Ico n="plus" s={20} /><span><b>Upload document</b><small>Manuals, maintenance records, DoC, photos</small></span></button>}
    </div>
    {!list.length && !onAdd && <Empty>{arch ? 'Nothing archived.' : 'No documents.'}</Empty>}
  </div>;
}

// ───────────────────────────────────────────────────────────
// EMAIL REPORTS
// ───────────────────────────────────────────────────────────
const LP_REP_ITEMS = [
  ['quarantined', 'Quarantined equipment'], ['overdue', 'Overdue examinations'], ['due', 'Due within 30 days'],
  ['defects', 'Open defects & remedial actions'], ['issued', 'Certificates issued in the period'], ['returned', 'Items returned to service by customer'], ['pending', 'Reports awaiting authentication'],
];
const LP_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function EmailReportsView() {
  const { s, user, role, act } = useLP();
  const staff = role === 'admin' || role === 'inspector';
  const key = staff ? '*' : user.customerId;
  const saved = s.reportPrefs?.[user.id]?.[key] || { freq: 'off', day: 'Mon', time: '07:00', dom: 1, incl: ['quarantined', 'overdue', 'due', 'defects'], extra: '' };
  const [p, setP] = React.useState(saved);
  React.useEffect(() => setP(saved), [key]);
  const set = (k, v) => setP(x => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(p) !== JSON.stringify(saved);
  const scope = staff ? 'All customers' : lpCust(user.customerId).name;
  const assets = s.assets.filter(a => lpCanSee(s, user, a));
  const sts = React.useMemo(() => assets.map(a => lpAssetStatus(s, a)), [s.assets, s.inspections, s.defects, key]);
  const n = { quarantined: sts.filter(x => x.key === 'oos').length, overdue: sts.filter(x => x.key === 'overdue' || x.key === 'danger').length, due: sts.filter(x => x.key === 'due').length, defects: s.defects.filter(d => d.status !== 'closed' && assets.some(a => a.id === d.assetId)).length, issued: s.inspections.filter(i => i.status === 'issued' && i.authAt && assets.some(a => a.id === i.assetId)).length, returned: assets.filter(a => a.rts).length, pending: s.inspections.filter(i => i.status === 'pending').length };
  const items = LP_REP_ITEMS.filter(([k]) => staff || k !== 'pending');
  const recips = [user.email, ...p.extra.split(/[,;\s]+/).filter(x => /@/.test(x))];
  const when = p.freq === 'daily' ? `Every day at ${p.time}` : p.freq === 'weekly' ? `Every ${p.day} at ${p.time}` : p.freq === 'monthly' ? `On day ${p.dom} of each month at ${p.time}` : 'Off';
  const subj = `${p.freq === 'off' ? 'Weekly' : p.freq[0].toUpperCase() + p.freq.slice(1)} summary · ${scope}`;
  const mine = (s.emails || []).filter(e => (e.to || []).includes(user.email) || (staff && role === 'admin'));

  return <div className="lp-page">
    <SectionHead mono="Notifications" title="Email reports" sub={`Choose how often you get a summary for ${scope}. Quarantine alerts are separate and always immediate.`} />

    <div className="er-alert">
      <span className="er-alert-ic"><Ico n="stop" s={18} /></span>
      <div><b>Quarantine alerts: sent immediately, one email per item</b><p>Every time an item is quarantined, by anyone (including a public tag scan), the customer admins and Larkin get their own email straight away, with the reason, who reported it and photos. These are never grouped together or held back for the summary, and can't be turned off.</p></div>
      <Tag tone="danger">Always on</Tag>
    </div>

    <div className="er-grid">
      <section className="er-card">
        <h4 className="lp-h4" style={{ marginTop: 0 }}>Scheduled summary</h4>
        <div className="lp-stack">
          <Field label="How often"><Seg value={p.freq} onChange={v => set('freq', v)} options={[{ v: 'off', l: 'Off' }, { v: 'daily', l: 'Daily' }, { v: 'weekly', l: 'Weekly' }, { v: 'monthly', l: 'Monthly' }]} /></Field>
          {p.freq !== 'off' && <div className="er-when">
            {p.freq === 'weekly' && <Field label="Day"><select className="lp-in" value={p.day} onChange={e => set('day', e.target.value)}>{LP_DAYS.map(d => <option key={d}>{d}</option>)}</select></Field>}
            {p.freq === 'monthly' && <Field label="Day of month"><select className="lp-in" value={p.dom || 1} onChange={e => set('dom', +e.target.value)}>{Array.from({ length: 28 }).map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></Field>}
            <Field label="Time"><select className="lp-in" value={p.time} onChange={e => set('time', e.target.value)}>{['06:00', '07:00', '08:00', '09:00', '12:00', '17:00'].map(t => <option key={t}>{t}</option>)}</select></Field>
          </div>}
          {p.freq !== 'off' && <div className="lp-field"><span className="lp-field-l">Include</span>
            <div className="er-incl">{items.map(([k, l]) => <label key={k} className="lp-check"><input type="checkbox" checked={p.incl.includes(k)} onChange={e => set('incl', e.target.checked ? [...p.incl, k] : p.incl.filter(x => x !== k))} /><span>{l}</span><Mono>{n[k]}</Mono></label>)}</div></div>}
          {p.freq !== 'off' && <Field label="Also send to" hint="Separate addresses with commas, e.g. your site manager"><input className="lp-in" value={p.extra} onChange={e => set('extra', e.target.value)} placeholder="name@company.co.uk" /></Field>}
          <div className="lp-row-gap">
            <Btn kind="primary" icon="check" disabled={!dirty || (p.freq !== 'off' && !p.incl.length)} onClick={() => act.setReportPrefs(key, p)}>Save</Btn>
            {p.freq !== 'off' && <Btn icon="mail" onClick={() => act.sendTestReport(subj, recips)}>Send a test now</Btn>}
            <span className="lp-muted" style={{ fontSize: 13 }}>{dirty ? 'Unsaved changes' : when}</span>
          </div>
        </div>
      </section>

      <section className="er-prev">
        <div className="er-prev-h"><small>To</small><span>{recips.join(', ')}</span><small>Subject</small><b>{subj}</b></div>
        <div className="er-prev-b">
          <Logo h={22} />
          {p.freq === 'off' ? <p className="lp-muted">Scheduled summary is off. You will still get quarantine alerts.</p> : <>
            <p>Hello {user.name.split(' ')[0]}, here is your {p.freq} summary for <b>{scope}</b>.</p>
            <div className="er-rows">{items.filter(([k]) => p.incl.includes(k)).map(([k, l]) => <div key={k} className={'er-row k-' + k + (n[k] ? '' : ' zero')}><span>{l}</span><b>{n[k]}</b></div>)}</div>
            <span className="er-btn">Open the portal</span>
            <small className="lp-muted">Attached: register as Excel (.xlsx). Certificates are links to locked PDFs.</small>
          </>}
        </div>
      </section>
    </div>

    <h4 className="lp-h4">Sent emails</h4>
    <div className="lp-table">
      <div className="lp-tr lp-th em-tr"><span>Sent</span><span>Type</span><span>Subject</span><span>To</span></div>
      {mine.slice(0, 40).map(e => <div key={e.id} className="lp-tr em-tr"><span><Mono>{e.at}</Mono></span><span>{e.kind === 'quarantine' ? <Tag tone="danger">Quarantine alert</Tag> : e.kind === 'release' ? <Tag tone="warn">Returned to service</Tag> : e.kind === 'test' ? <Tag>Test</Tag> : <Tag tone="info">Summary</Tag>}</span><span><b>{e.subject}</b><small className="lp-muted em-body">{e.body}</small></span><span className="em-to">{(e.to || []).join(', ')}</span></div>)}
      {!mine.length && <Empty>No emails sent yet.</Empty>}
    </div>
  </div>;
}

Object.assign(window, { DocCard, DocViewer, DocList, ArchiveDocDialog, EmailReportsView, lpDocDownload, lpDocPrint });
