// ───────────────────────────────────────────────────────────
// ADMIN — overview, review queue, inspection-type builder,
// customers & users, audit trail
// ───────────────────────────────────────────────────────────
function AdminHome({ go, view, builderMode }) {
  const { s, act, openCert, toast } = useLP();
  const pend = s.inspections.filter(i => i.status === 'pending');
  const sts = s.assets.map(a => [a, lpAssetStatus(s, a)]);
  const n = k => sts.filter(([, st]) => k.includes(st.key)).length;

  if (view === 'review') return <ReviewQueue />;
  if (view === 'types') return <TypeBuilder mode={builderMode} />;
  if (view === 'assets') return <div className="lp-page"><SectionHead mono="Register" title="All equipment" sub={`${s.assets.length} assets · ${LP_CUSTOMERS.length} customers`} right={<AssetRegisterBar />} /><AssetSearchList go={go} /></div>;
  if (view === 'customers') return <CustomersAdmin go={go} />;
  if (view === 'audit') return <div className="lp-page"><SectionHead mono="Records" title="Audit trail" sub="Every view, edit, submission and sign-off — immutable." right={<Btn icon="down" onClick={() => lpDownload('audit.csv', s.audit.map(a => [a.at, a.who, a.what, a.ref].join(',')).join('\n'))}>Export</Btn>} />
    <div className="lp-table"><div className="lp-tr lp-th au"><span>When</span><span>Who</span><span>Event</span><span>Ref</span></div>{s.audit.map((e, i) => <div key={i} className="lp-tr au"><span><Mono>{e.at}</Mono></span><span>{e.who}</span><span>{e.what}</span><span><Mono>{e.ref}</Mono></span></div>)}</div></div>;

  const due = sts.filter(([, st]) => ['due', 'overdue'].includes(st.key)).sort((x, y) => (x[1].days ?? 0) - (y[1].days ?? 0));
  const openDef = s.defects.filter(d => d.status !== 'closed');
  return <div className="lp-page">
    <SectionHead mono={lpFmtLong(LP_TODAY)} title="Operations overview" />
    <div className="ad-kpis">
      <button className="ad-kpi hl" onClick={() => go('review')}><small>Awaiting your authentication</small><b>{pend.length}</b><span>Reports</span></button>
      <div className="ad-kpi"><small>Equipment in date</small><b>{n(['ok'])}<em>/{s.assets.length}</em></b><span className="ad-bar"><i style={{ width: (n(['ok']) / s.assets.length * 100) + '%' }} /></span></div>
      <div className="ad-kpi st-due"><small>Due in 30 days</small><b>{n(['due'])}</b><span>Book visits</span></div>
      <div className="ad-kpi st-overdue"><small>Overdue / out of service</small><b>{n(['overdue', 'oos', 'danger'])}</b><span>Customers notified</span></div>
    </div>
    <div className="ad-cols">
      <section><h4 className="lp-h4">Due &amp; overdue</h4>
        <div className="lp-stack-tight">{due.map(([a]) => <AssetRow key={a.id} a={a} onOpen={id => go('asset', id)} right={<span className="lp-arow-cust">{lpCust(a.customerId).name}</span>} />)}</div>
        <Btn icon="mail" className="mt" onClick={() => toast(`Reminder emails sent to ${new Set(due.map(([a]) => a.customerId)).size} customers`)}>Send due reminders</Btn>
      </section>
      <section><h4 className="lp-h4">Open defects</h4><div className="lp-stack-tight">{openDef.map(d => <DefectCard key={d.id} d={d} showAsset />)}</div>
        <h4 className="lp-h4">Recent activity</h4><div className="lp-feed">{s.audit.slice(0, 6).map((e, i) => <div key={i}><Mono>{e.at}</Mono><b>{e.who}</b><span>{e.what}</span></div>)}</div>
      </section>
    </div>
  </div>;
}

function ReviewQueue() {
  const { s, act, openCert } = useLP();
  const pend = s.inspections.filter(i => i.status === 'pending');
  const [sel, setSel] = React.useState(pend[0]?.id); const [rej, setRej] = React.useState(false); const [why, setWhy] = React.useState('');
  const ins = s.inspections.find(i => i.id === sel && i.status === 'pending') || pend[0];
  const wrap = React.useRef(); const [z, setZ] = React.useState(0.7);
  React.useEffect(() => { const f = () => wrap.current && setZ(Math.min(1, (wrap.current.clientWidth - 24) / 794)); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, [ins?.id]);
  return <div className="lp-page rv">
    <SectionHead mono="Second-person review" title="Authenticate reports" sub="A second competent person checks each report before the certificate is issued." />
    {!pend.length ? <Empty>Queue clear — nothing awaiting authentication.</Empty> : <div className="rv-grid">
      <div className="rv-list">{pend.map(i => { const a = s.assets.find(x => x.id === i.assetId); return <button key={i.id} className={ins.id === i.id ? 'on' : ''} onClick={() => setSel(i.id)}>
        <span className="rv-l-t"><Mono>{i.reportNo}</Mono>{i.defects.length > 0 && <Tag tone="warn">{i.defects.length} defect</Tag>}{!i.safe && <Tag tone="danger">Unsafe</Tag>}</span>
        <b>{a.description}</b><small>{lpCust(a.customerId).name} · {lpUser(i.inspector).name} · {i.submitted}</small></button>; })}</div>
      <div className="rv-doc">
        <div className="rv-bar"><span><b>{ins.reportNo}</b> by {lpUser(ins.inspector).name}</span><div className="lp-row-gap"><Btn icon="eye" onClick={() => openCert(ins.id)}>Full screen</Btn><Btn kind="dangerline" onClick={() => setRej(true)}>Return to inspector</Btn><Btn kind="primary" icon="check" onClick={() => act.approve(ins.id)}>Authenticate &amp; issue</Btn></div></div>
        <div className="rv-scroll" ref={wrap}><div className="cert-stack" style={{ zoom: z }}><CertDoc ins={ins} asset={s.assets.find(a => a.id === ins.assetId)} /></div></div>
      </div>
    </div>}
    {rej && <Modal title="Return report to inspector" onClose={() => setRej(false)} width={440} foot={<><Btn onClick={() => setRej(false)}>Cancel</Btn><Btn kind="danger" disabled={!why} onClick={() => { act.reject(ins.id, why); setRej(false); setWhy(''); }}>Return</Btn></>}>
      <Field label="What needs correcting?"><textarea className="lp-in" rows="3" value={why} onChange={e => setWhy(e.target.value)} placeholder="e.g. Fork heel measurement missing from comments" /></Field></Modal>}
  </div>;
}

// ── Inspection type builder — 3 approaches (Tweak: builderMode) ─────
function TypeBuilder({ mode }) {
  const { s, act, toast } = useLP();
  const [sel, setSel] = React.useState('t-mewp'); const [creating, setCreating] = React.useState(false);
  const t = s.types.find(x => x.id === sel);
  const groups = [['rote', 'Thorough examinations (ROTE)'], ['proof', 'Test certificates'], ['maint', 'Maintenance check sheets']];
  return <div className="lp-page">
    <SectionHead mono="Configuration" title="Inspection types" sub={{ templates: 'Approach A · start from a template, edit the checklist', builder: 'Approach B · full form builder with field types, logic & certificate mapping', simple: 'Approach C · one standard form, admins only add/remove checklist items' }[mode]} right={<Btn kind="primary" icon="plus" onClick={() => setCreating(true)}>New inspection type</Btn>} />
    <div className="tb">
      <div className="tb-list">{groups.map(([k, l]) => <div key={k}><div className="lp-eyebrow">{l}</div>{s.types.filter(x => x.kind === k).map(x => <button key={x.id} className={sel === x.id ? 'on' : ''} onClick={() => setSel(x.id)}><b>{x.name}</b><small><Mono>{x.code}</Mono>{x.interval ? ` · ${x.interval}m` : ''}{x.status === 'draft' ? ' · draft' : ''}</small></button>)}</div>)}</div>
      <div className="tb-edit" key={sel + mode}>
        {mode === 'simple' ? <TBSimple t={t} /> : mode === 'builder' ? <TBBuilder t={t} /> : <TBTemplates t={t} />}
      </div>
    </div>
    {creating && <NewTypeDialog mode={mode} onClose={() => setCreating(false)} onMade={id => { setSel(id); setCreating(false); }} />}
  </div>;
}

function TBHeader({ t }) {
  const { act } = useLP();
  return <div className="tb-h">
    <div className="tb-h-grid">
      <Field label="Name"><input className="lp-in" defaultValue={t.name} onBlur={e => act.updateType(t.id, { name: e.target.value })} /></Field>
      <Field label="Form code"><input className="lp-in lp-mono" defaultValue={t.code} onBlur={e => act.updateType(t.id, { code: e.target.value })} /></Field>
      <Field label="Interval"><select className="lp-in" defaultValue={t.interval} onChange={e => act.updateType(t.id, { interval: +e.target.value })}>{[0, 3, 6, 12].map(m => <option key={m} value={m}>{m ? m + ' months' : 'One-off'}</option>)}</select></Field>
      <Field label="Certificate output"><select className="lp-in" defaultValue={t.template} onChange={e => act.updateType(t.id, { template: e.target.value })}><option value="leea">LEEA Report of Thorough Examination</option><option value="proof">Proof Load Test Certificate</option><option value="checksheet">Maintenance Check Sheet</option></select></Field>
    </div>
    <Field label="Applies to"><input className="lp-in" defaultValue={t.appliesTo} /></Field>
    {t.kind !== 'proof' && <TBMeters t={t} />}
  </div>;
}

function TBTemplates({ t }) {
  const { act } = useLP(); const ck = t.checklist || [];
  const upd = (nck) => act.updateType(t.id, { checklist: nck });
  return <div className="lp-stack">
    <TBHeader t={t} />
    {t.template === 'leea' && <div className="lp-callout info"><Ico n="doc" />Page 1 always uses the fixed LEEA certificate layout. The checklist below prints as page 2.</div>}
    {!ck.length && <Empty>This type uses the certificate fields only — no checklist. <button className="lp-link" onClick={() => upd([['5.1', 'New section', ['New inspection point']]])}>Add a checklist</button></Empty>}
    {ck.map(([ref, sec, items], si) => <div key={si} className="tb-sec">
      <div className="tb-sec-h"><Mono>{ref}</Mono><input className="lp-in tb-in" defaultValue={sec} onBlur={e => { const n = ck.map(x => [...x]); n[si][1] = e.target.value; upd(n); }} /><button className="lp-link" onClick={() => upd(ck.filter((_, j) => j !== si))}>Remove section</button></div>
      {items.map((it, k) => <div key={k + it} className="tb-item"><Mono>{ref}.{k + 1}</Mono><input className="lp-in tb-in" defaultValue={it} onBlur={e => { const n = ck.map(x => [x[0], x[1], [...x[2]]]); n[si][2][k] = e.target.value; upd(n); }} /><button className="lp-x" aria-label="Remove" onClick={() => { const n = ck.map(x => [x[0], x[1], [...x[2]]]); n[si][2].splice(k, 1); upd(n); }}><Ico n="x" s={13} /></button></div>)}
      <button className="tb-add" onClick={() => { const n = ck.map(x => [x[0], x[1], [...x[2]]]); n[si][2].push('New inspection point'); upd(n); }}><Ico n="plus" s={13} />Add inspection point</button>
    </div>)}
    {ck.length > 0 && <Btn icon="plus" onClick={() => upd([...ck, [`5.${ck.length + 1}`, 'New section', ['New inspection point']]])}>Add section</Btn>}
  </div>;
}

function TBBuilder({ t }) {
  const { act, toast } = useLP();
  const base = [
    { id: 'f1', label: 'Hours meter reading', type: 'number', req: true, cert: 'Hours' },
    { id: 'f2', label: 'Reason for thorough examination', type: 'choice', req: true, cert: 'Was the examination carried out', opts: '6 months · 12 months · Scheme · Exceptional' },
    { id: 'f3', label: 'Checklist: ' + ((t.checklist || [])[0]?.[1] || 'Structure'), type: 'checklist', req: true, cert: 'Page 2 table', opts: `${(t.checklist || []).reduce((n, x) => n + x[2].length, 0)} points · Pass / Fail / N/A` },
    { id: 'f4', label: 'Fork heel wear (%)', type: 'measure', req: false, cert: 'Measurements', logic: 'If > 10% → defect “Is a danger now”, Safe = NO' },
    { id: 'f5', label: 'Defect photos', type: 'photo', req: false, cert: '\u2014' },
    { id: 'f6', label: 'Competent person signature', type: 'signature', req: true, cert: 'Name & Qualifications' },
  ];
  const [fields, setFields] = React.useState(base); const [pick, setPick] = React.useState('f4');
  const f = fields.find(x => x.id === pick);
  const palette = [['text', 'Text'], ['number', 'Number'], ['measure', 'Measurement'], ['choice', 'Choice'], ['checklist', 'Checklist group'], ['photo', 'Photo'], ['date', 'Date'], ['signature', 'Signature']];
  return <div className="lp-stack">
    <TBHeader t={t} />
    <div className="tbb">
      <div className="tbb-pal"><div className="lp-eyebrow">Field types</div>{palette.map(([k, l]) => <button key={k} onClick={() => { const id = 'f' + Date.now(); setFields([...fields, { id, label: 'New ' + l.toLowerCase(), type: k, req: false, cert: '\u2014' }]); setPick(id); }}><Ico n="plus" s={12} />{l}</button>)}</div>
      <div className="tbb-canvas">{fields.map((x, i) => <button key={x.id} className={'tbb-f' + (pick === x.id ? ' on' : '')} onClick={() => setPick(x.id)}>
        <span className="tbb-n">{i + 1}</span><span><b>{x.label}{x.req && <em>*</em>}</b><small>{x.type}{x.opts ? ' · ' + x.opts : ''}</small>{x.logic && <small className="tbb-logic">⤷ {x.logic}</small>}</span><Tag>{x.cert}</Tag></button>)}</div>
      {f && <div className="tbb-props"><div className="lp-eyebrow">Field properties</div>
        <Field label="Label"><input className="lp-in" value={f.label} onChange={e => setFields(fields.map(x => x.id === f.id ? { ...x, label: e.target.value } : x))} /></Field>
        <Field label="Type"><select className="lp-in" value={f.type} onChange={e => setFields(fields.map(x => x.id === f.id ? { ...x, type: e.target.value } : x))}>{palette.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <label className="lp-check"><input type="checkbox" checked={f.req} onChange={e => setFields(fields.map(x => x.id === f.id ? { ...x, req: e.target.checked } : x))} />Required</label>
        <Field label="Prints on certificate as"><select className="lp-in" value={f.cert} onChange={e => setFields(fields.map(x => x.id === f.id ? { ...x, cert: e.target.value } : x))}>{['\u2014', 'Hours', 'Measurements', 'Page 2 table', 'Tests carried out', 'Was the examination carried out', 'Name & Qualifications'].map(o => <option key={o}>{o}</option>)}</select></Field>
        <Field label="Logic rule" hint="Automatically raise defects or set Safe = NO"><input className="lp-in" value={f.logic || ''} placeholder="If value > … then …" onChange={e => setFields(fields.map(x => x.id === f.id ? { ...x, logic: e.target.value } : x))} /></Field>
        <button className="lp-link" onClick={() => { setFields(fields.filter(x => x.id !== f.id)); setPick(null); }}>Delete field</button>
      </div>}
    </div>
    <div className="lp-row-gap"><Btn icon="eye" onClick={() => toast('Preview opens inspector view — next iteration')}>Preview as inspector</Btn><Btn kind="primary" onClick={() => toast('Version 2 published — new inspections use it; old reports keep v1')}>Publish version</Btn></div>
  </div>;
}

function TBSimple({ t }) {
  const { act } = useLP(); const all = (t.checklist || []).flatMap(x => x[2]); const [items, setItems] = React.useState(all); const [nv, setNv] = React.useState('');
  const save = (n) => { setItems(n); act.updateType(t.id, { checklist: n.length ? [['5.1', 'Inspection points', n]] : null }); };
  return <div className="lp-stack">
    <div className="tb-h"><div className="tb-h-grid"><Field label="Name"><input className="lp-in" defaultValue={t.name} /></Field><Field label="Interval"><select className="lp-in" defaultValue={t.interval}>{[3, 6, 12].map(m => <option key={m} value={m}>{m} months</option>)}</select></Field></div></div>
    <div className="lp-callout info"><Ico n="doc" />Every type uses the same LEEA certificate and the same Pass / Fail / N/A checklist. Only the list of points changes.</div>
    <div className="tbs">{items.map((it, i) => <div key={i + it} className="tbs-i"><Mono>{String(i + 1).padStart(2, '0')}</Mono><span>{it}</span><button className="lp-x" onClick={() => save(items.filter((_, j) => j !== i))} aria-label="Remove"><Ico n="x" s={13} /></button></div>)}
      <form className="tbs-add" onSubmit={e => { e.preventDefault(); if (nv) { save([...items, nv]); setNv(''); } }}><input className="lp-in" placeholder="Type an inspection point and press Enter" value={nv} onChange={e => setNv(e.target.value)} /><Btn kind="primary" icon="plus" onClick={() => { if (nv) { save([...items, nv]); setNv(''); } }}>Add</Btn></form>
    </div>
  </div>;
}

function NewTypeDialog({ mode, onClose, onMade }) {
  const { s, act } = useLP(); const [name, setName] = React.useState('Scissor Lift (electric)'); const [from, setFrom] = React.useState('t-mewp'); const [kind, setKind] = React.useState('rote');
  return <Modal title="New inspection type" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!name} onClick={() => onMade(act.addType({ name, from, kind }))}>Create draft</Btn></>}>
    <div className="lp-stack">
      <Field label="Name"><input className="lp-in" value={name} onChange={e => setName(e.target.value)} /></Field>
      <Field label="Kind"><Seg value={kind} onChange={setKind} options={[{ v: 'rote', l: 'Thorough examination' }, { v: 'maint', l: 'Maintenance check' }, { v: 'proof', l: 'Test certificate' }]} /></Field>
      {mode !== 'simple' && <Field label="Start from"><div className="ntd">{[{ id: '', name: 'Blank', code: '—' }, ...s.types.filter(x => x.kind === kind)].map(x => <button key={x.id} className={from === x.id ? 'on' : ''} onClick={() => setFrom(x.id)}><b>{x.name}</b><small>{x.code}</small></button>)}</div></Field>}
    </div>
  </Modal>;
}

function CustomersAdmin({ go }) {
  const { s, toast } = useLP(); const [sel, setSel] = React.useState('c-leck');
  const c = lpCust(sel); const users = s.users.filter(u => lpAccess(u, sel)); const assets = s.assets.filter(a => a.customerId === sel);
  return <div className="lp-page">
    <SectionHead mono="People" title="Customers & users" right={<Btn kind="primary" icon="user" onClick={() => go('users')}>Users &amp; access</Btn>} />
    <div className="tb">
      <div className="tb-list"><div className="lp-eyebrow">Customers</div>{LP_CUSTOMERS.map(x => <button key={x.id} className={sel === x.id ? 'on' : ''} onClick={() => setSel(x.id)}><b>{x.name}</b><small>{s.assets.filter(a => a.customerId === x.id).length} assets</small></button>)}
        <div className="lp-eyebrow" style={{ marginTop: 18 }}>Larkin staff</div>{s.users.filter(u => lpIsStaff(u)).map(u => <div key={u.id} className="cu-staff"><b>{u.name}</b><small>{u.role} · {u.quals}</small></div>)}</div>
      <div className="tb-edit lp-stack">
        <div className="tb-h"><h3 style={{ margin: 0 }}>{c.name}</h3><p className="lp-muted">{c.address}</p></div>
        <h4 className="lp-h4">Portal users</h4>
        <div className="lp-table"><div className="lp-tr lp-th cu"><span>Name</span><span>Email</span><span>Access</span><span /></div>
          {users.map(u => <div key={u.id} className="lp-tr cu"><span>{u.name}</span><span className="lp-muted">{u.email}</span><span>{lpAccess(u, sel).admin ? <Tag tone="info">Admin</Tag> : lpAccess(u, sel).locations ? <Tag>{lpAccess(u, sel).locations.length} location(s)</Tag> : <Tag tone="ok">Full access</Tag>}</span><span><button className="lp-link" onClick={() => go('users')}>Manage</button></span></div>)}
          {!users.length && <div className="lp-tr cu"><span className="lp-muted">No users yet</span></div>}</div>
        <h4 className="lp-h4">Access options</h4>
        <div className="cu-opts"><label className="lp-check"><input type="checkbox" defaultChecked />Customer users can upload documents</label><label className="lp-check"><input type="checkbox" defaultChecked />Customer users can mark assets out of service</label><label className="lp-check"><input type="checkbox" />Asset PIN unlocks private docs without sign-in</label><label className="lp-check"><input type="checkbox" defaultChecked />Email 30-day due reminders</label></div>
        <h4 className="lp-h4">Equipment ({assets.length})</h4>
        <div className="lp-stack-tight">{assets.map(a => <AssetRow key={a.id} a={a} onOpen={id => go('asset', id)} />)}</div>
      </div>
    </div>
  </div>;
}

Object.assign(window, { AdminHome, ReviewQueue, TypeBuilder, CustomersAdmin });
