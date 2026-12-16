// ───────────────────────────────────────────────────────────
// Asset detail — shared by customer / inspector / admin with
// role-gated actions. Also defect thread + upload dialogs.
// ───────────────────────────────────────────────────────────
const LP_CAT = { danger: ['Dangerous — immediate', 'danger'], future: ['Could become dangerous — timescale', 'warn'], obs: ['Observation', 'info'], unclassified: ['Awaiting classification', 'muted'] };

function AssetDetail({ assetId, onBack, onInspect }) {
  const { s, role, act, openCert, user } = useLP();
  const a = s.assets.find(x => x.id === assetId); const st = lpAssetStatus(s, a); const t = lpType(a.typeId);
  const cust = lpCust(a.customerId); const site = lpSite(a.siteId);
  const hist = s.inspections.filter(i => i.assetId === a.id).sort((x, y) => y.date.localeCompare(x.date));
  const defects = s.defects.filter(d => d.assetId === a.id);
  const docs = s.docs.filter(d => d.assetId === a.id || (d.assetId === '*leea' && a.typeId === 't-leea'));
  const [tab, setTab] = React.useState('records');
  const [dlg, setDlg] = React.useState(null);
  const canEdit = role !== 'public' && role !== 'viewer';
  const tS = lpTypeS(s, a.typeId); const meters = tS.meters || [];
  const inQ = (s.queues?.[user?.id] || []).includes(a.id);

  return <div className="ad">
    <button className="lp-back" onClick={onBack}><Ico n="back" />Back</button>
    <div className="ad-head">
      <AssetPhotoEdit a={a} canEdit={canEdit} />
      <div className="ad-head-main">
        <div className="lp-eyebrow"><Mono>{a.id}</Mono> · {t.code} · {t.name}</div>
        <h1>{a.description}</h1>
        <div className="ad-meta"><span>{cust.name}</span>{site.name !== cust.name && <span>{site.name}</span>}<span>{lpCatName(s, a.categoryId)}</span><span>Smart code {a.code ? <Mono>{a.code}</Mono> : <em className="lp-muted">none</em>}</span></div>
        {canEdit && <div className="ad-loc"><LocationPath locId={a.locationId} /><LocMoveSelect customerId={a.customerId} value={a.locationId || '__none'} onChange={v => act.moveAssets([a.id], v)} placeholder="Move…" className="ad-loc-sel" /><span className="ad-loc-note"><Ico n="lock" s={11} />System only · not on certificate</span></div>}
      </div>
      <div className={'ad-status st-' + st.key}>
        <StatusPill st={st} size="lg" />
        <p>{st.sub}</p>
      </div>
    </div>

    {a.oos && <QuarantineBanner a={a} canRelease={lpCanRelease(role, user, a)} onRelease={() => setDlg('release')} />}
    {!a.oos && <RTSBanner a={a} onInspect={onInspect} />}
    {!a.oos && a.rts && <RTSAlert key={a.rts.at} a={a} onInspect={onInspect} />}

    <div className="ad-facts">
      {[['SWL', a.swl], ['Serial', a.serial], ['Make / model', [a.make, a.model].filter(Boolean).join(' ') || '\u2014'], ['Manufactured', a.manuf || '\u2014'], ['Last ROTE', lpFmt(st.last?.date)], ...(meters.length ? meters.map(m => { const r = lpLastReading(a, m.key); return [m.label, r ? Number(r.value).toLocaleString('en-GB') + ' ' + m.unit : '\u2014']; }) : [['Interval', t.interval ? t.interval + ' months' : '\u2014']])].slice(0, 6).map(([l, v]) => <div key={l}><small>{l}</small><b>{v}</b></div>)}
    </div>

    <div className="ad-actions">
      {st.last && <Btn kind="primary" icon="doc" onClick={() => openCert(st.last.id)}>Latest certificate</Btn>}
      {role === 'inspector' && <Btn kind="primary" icon="shield" onClick={() => onInspect(a.id)}>Start inspection</Btn>}
      {canEdit && <Btn icon="warn" onClick={() => setDlg('defect')}>Report defect</Btn>}
      {canEdit && <Btn icon="up" onClick={() => setDlg('upload')}>Upload document</Btn>}
      {canEdit && !a.oos && <Btn icon="stop" className="lp-btn-dangerline" onClick={() => setDlg('qz')}>Quarantine</Btn>}
      {(role === 'admin' || role === 'inspector') && <Btn icon={inQ ? 'check' : 'list'} disabled={inQ} onClick={() => act.queueAdd([a.id])}>{inQ ? 'In your queue' : 'Add to queue'}</Btn>}
      {role === 'customer' && <Btn icon="cal" onClick={() => setDlg('request')}>Request visit</Btn>}
      {(role === 'admin' || role === 'inspector') && <Btn icon="qr" onClick={() => setDlg('tag')}>{a.code ? 'Smart code' : 'Assign smart code'}</Btn>}
    </div>

    <div className="lp-tabs">{[['records', `Records (${hist.length})`], ...(canEdit ? [['attrs', 'Attributes']] : []), ...(meters.length ? [['meters', 'Meter readings']] : []), ['defects', `Defects (${defects.length})`], ['docs', `Documents (${docs.length})`], ['activity', 'Activity']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === 'records' && <div className="lp-table">
      <div className="lp-tr lp-th"><span>Report</span><span>Type</span><span>Date</span><span>Inspector</span><span>Result</span><span>Next due</span><span /></div>
      {hist.map(i => { const it = lpType(i.typeId); return <button key={i.id} className="lp-tr" onClick={() => openCert(i.id)}>
        <span><Mono>{i.reportNo}</Mono></span><span>{it.kind === 'maint' ? 'Maintenance' : it.kind === 'proof' ? 'Proof load' : 'ROTE'}</span><span>{lpFmt(i.date)}</span><span>{lpUser(i.inspector).name}</span>
        <span>{i.status !== 'issued' ? <Tag tone="warn">Awaiting review</Tag> : i.safe ? (i.defects.length ? <Tag tone="warn">Safe · defects</Tag> : <Tag tone="ok">Safe</Tag>) : <Tag tone="danger">Unsafe</Tag>}</span>
        <span>{lpFmt(i.next)}</span><span className="lp-tr-go"><Ico n="chev" /></span></button>; })}
    </div>}

    {tab === 'attrs' && <AssetAttributes a={a} />}
    {tab === 'meters' && <MeterHistory a={a} t={tS} />}

    {tab === 'defects' && <DefectList defects={defects} />}

    {tab === 'docs' && <DocList docs={docs} canArchive={canEdit} onAdd={canEdit ? () => setDlg('upload') : null} />}

    {tab === 'records' && <ReleaseHistory a={a} />}

    {tab === 'activity' && <div className="lp-feed">{s.audit.filter(x => x.ref === a.id).concat(hist.filter(h => h.status === 'issued').map(h => ({ at: h.date, who: lpUser(h.inspector).name, what: `ROTE ${h.reportNo} issued` }))).sort((x, y) => y.at.localeCompare(x.at)).map((e, i) => <div key={i}><Mono>{e.at}</Mono><b>{e.who}</b><span>{e.what}</span></div>)}</div>}

    {dlg === 'defect' && <DefectDialog asset={a} onClose={() => setDlg(null)} />}
    {dlg === 'upload' && <UploadDialog asset={a} onClose={() => setDlg(null)} />}
    {dlg === 'qz' && <QuarantineDialog assets={[a]} onClose={() => setDlg(null)} />}
    {dlg === 'release' && <ReleaseDialog asset={a} onClose={() => setDlg(null)} />}
    {dlg === 'request' && <RequestDialog assetIds={[a.id]} onClose={() => setDlg(null)} />}
    {dlg === 'tag' && <TagDialog asset={a} onClose={() => setDlg(null)} />}
  </div>;
}

function AssetPhotoEdit({ a, canEdit }) {
  const { act } = useLP(); const ref = React.useRef();
  return <div className="ad-photo">
    <AssetPhoto a={a} size={132} />
    {canEdit && <button type="button" className={'ad-photo-btn' + (a.photo ? '' : ' need')} onClick={() => ref.current.click()}><Ico n="cam" s={13} />{a.photo ? 'Retake' : 'Add photo'}</button>}
    <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={e => { const f = e.target.files[0]; if (f) act.setPhoto(a.id, URL.createObjectURL(f)); e.target.value = ''; }} />
  </div>;
}

// Open/remedied defects up top; resolved ones live in an archive (never deleted)
function DefectList({ defects, showAsset }) {
  const [arch, setArch] = React.useState(false);
  const live = defects.filter(d => !d.archived && d.status !== 'closed'); const old = defects.filter(d => d.archived || d.status === 'closed');
  const list = arch ? old : live;
  return <div className="lp-stack">
    <Seg value={arch ? 'a' : 'l'} onChange={v => setArch(v === 'a')} options={[{ v: 'l', l: `Active (${live.length})` }, { v: 'a', l: `Resolved · archived (${old.length})` }]} />
    {arch && old.length > 0 && <div className="lp-callout info"><Ico n="archive" />Resolved defects, their photos and files are kept here permanently. Nothing is deleted.</div>}
    {list.map(d => <DefectCard key={d.id} d={d} showAsset={showAsset} />)}
    {!list.length && <Empty>{arch ? 'No resolved defects yet.' : 'No active defects.'}</Empty>}
  </div>;
}

function DefectCard({ d, showAsset }) {
  const { s, role, act, user } = useLP(); const [open, setOpen] = React.useState(false); const [note, setNote] = React.useState('');
  const a = s.assets.find(x => x.id === d.assetId); const [cl, tone] = LP_CAT[d.cat];
  const stl = { open: ['Open', 'danger'], remedied: ['Remedied — awaiting sign-off', 'warn'], verify: ['Customer says fixed: verify at next inspection', 'info'], closed: ['Closed', 'ok'] }[d.status];
  return <div className={'dc' + (open ? ' open' : '')}>
    <button className="dc-head" onClick={() => setOpen(!open)}>
      <span className={'dc-bar tone-' + tone} />
      <span className="dc-main"><span className="dc-top"><Mono>{d.id}</Mono><Tag tone={tone}>{cl}</Tag><Tag tone={stl[1]}>{stl[0]}</Tag>{(d.archived || d.status === 'closed') && <Tag tone="muted">Archived</Tag>}</span><b>{d.title}</b>{showAsset && <small>{a.description} · <Mono>{a.id}</Mono></small>}</span>
      <span className="dc-date">{lpFmt(d.raisedAt)}</span><Ico n="chev" />
    </button>
    {open && <div className="dc-body">
      <p>{d.desc}</p>
      {d.photos > 0 && <PhotoStub n={d.photos} label="defect photo" />}
      {s.docs.some(x => x.defectId === d.id) && <div className="ad-docs">{s.docs.filter(x => x.defectId === d.id).map(x => <DocCard key={x.id} d={x} />)}</div>}
      <div className="dc-thread">{d.actions.map((x, i) => <div key={i}><span className="dc-dot" /><Mono>{x.at}</Mono><b>{x.by}</b><span>{x.text}</span></div>)}</div>
      {d.status !== 'closed' && <div className="dc-reply">
        <textarea className="lp-in" rows="2" placeholder={role === 'customer' ? 'Describe the remedial action taken…' : 'Add a note…'} value={note} onChange={e => setNote(e.target.value)} />
        <div className="dc-reply-a">
          <Btn size="sm" disabled={!note} onClick={() => { act.defectAction(d.id, note); setNote(''); }}>Add note</Btn>
          {d.status === 'open' && role === 'customer' && <Btn size="sm" kind="primary" disabled={!note} onClick={() => { act.defectAction(d.id, note, 'remedied'); setNote(''); }}>Mark remedied</Btn>}
          {d.status === 'open' && role !== 'customer' && d.cat === 'unclassified' && ['danger', 'future', 'obs'].map(c => <Btn key={c} size="sm" onClick={() => act.classify(d.id, c)}>{LP_CAT[c][0].split(' —')[0]}</Btn>)}
          {d.status === 'verify' && role !== 'customer' && <span className="lp-muted" style={{ fontSize: 13, alignSelf: 'center' }}>Closed automatically when the inspector confirms the fix on the next report</span>}
          {d.status === 'remedied' && role !== 'customer' && <Btn size="sm" kind="primary" icon="check" onClick={() => act.defectAction(d.id, note || 'Remedial work verified. Defect closed.', 'closed')}>Verify &amp; sign off</Btn>}
        </div>
      </div>}
    </div>}
  </div>;
}

function DefectDialog({ asset, onClose }) {
  const { act, user, role } = useLP(); const [cat, setCat] = React.useState(role === 'customer' ? 'danger' : 'future');
  const [title, setTitle] = React.useState(''); const [desc, setDesc] = React.useState(''); const [photos, setPhotos] = React.useState([]); const [oos, setOos] = React.useState(true);
  return <Modal title="Report a defect" sub={`${asset.description} · ${asset.id}`} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!title} onClick={() => { act.addDefect({ assetId: asset.id, cat, title, desc, photos: photos.length, source: role, raisedBy: user.id, oos: cat === 'danger' && oos }); onClose(); }}>Submit defect</Btn></>}>
    <div className="lp-stack">
      <Field label="Severity (as per ROTE)"><Seg value={cat} onChange={setCat} options={[{ v: 'danger', l: 'Dangerous', tone: 'danger' }, { v: 'future', l: 'Could become dangerous', tone: 'warn' }, { v: 'obs', l: 'Observation' }]} /></Field>
      <Field label="Part affected / short title"><input className="lp-in" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Hydraulic hose on lift ram" /></Field>
      <Field label="Description"><textarea className="lp-in" rows="3" value={desc} onChange={e => setDesc(e.target.value)} /></Field>
      <Field label="Photos"><PhotoPicker photos={photos} setPhotos={setPhotos} /></Field>
      {cat === 'danger' && <label className="lp-check"><input type="checkbox" checked={oos} onChange={e => setOos(e.target.checked)} />Mark asset out of service now (public page will show DO NOT USE)</label>}
    </div>
  </Modal>;
}

function UploadDialog({ asset, onClose }) {
  const { s, act, user } = useLP(); const ref = React.useRef(); const [file, setFile] = React.useState(null); const [kind, setKind] = React.useState('Maintenance'); const [pub, setPub] = React.useState(false);
  const openDefs = s.defects.filter(d => d.assetId === asset.id && d.status !== 'closed'); const [defId, setDefId] = React.useState('');
  return <Modal title="Upload document" sub={`${asset.description} · ${asset.id}`} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!file} onClick={() => { act.addDoc({ assetId: asset.id, name: file.name, kind, public: pub, size: Math.max(1, Math.round(file.size / 1024)) + ' KB', uploadedBy: user.name, url: URL.createObjectURL(file), mime: file.type, defectId: defId || null }); onClose(); }}>Upload</Btn></>}>
    <div className="lp-stack">
      <button className={'lp-drop' + (file ? ' has' : '')} onClick={() => ref.current.click()}><Ico n={file ? 'doc' : 'up'} s={24} /><b>{file ? file.name : 'Choose a file or take a photo'}</b><small>PDF, images, Word — up to 25 MB</small></button>
      <input ref={ref} type="file" hidden onChange={e => setFile(e.target.files[0])} />
      <Field label="Document type"><Seg value={kind} onChange={setKind} options={['Manual', 'SOI', 'Maintenance', 'DoC', 'Other']} /></Field>
      {openDefs.length > 0 && <Field label="Link to a defect" hint="Linked files are archived with the defect when it is resolved"><select className="lp-in" value={defId} onChange={e => setDefId(e.target.value)}><option value="">Not linked</option>{openDefs.map(d => <option key={d.id} value={d.id}>{d.id} · {d.title}</option>)}</select></Field>}
      <label className="lp-check"><input type="checkbox" checked={pub} onChange={e => setPub(e.target.checked)} />Show on the public asset page (anyone who scans the tag)</label>
      <p className="lp-muted" style={{ fontSize: 13, margin: 0 }}>Everyone with access can view, download and print uploaded documents.</p>
    </div>
  </Modal>;
}

function OOSDialog({ asset, onClose }) {
  const { act } = useLP(); const [why, setWhy] = React.useState('');
  return <Modal title={asset.oos ? 'Return to service?' : 'Mark out of service?'} sub={asset.description} onClose={onClose} width={440}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind={asset.oos ? 'primary' : 'danger'} onClick={() => { act.toggleOOS(asset.id, why); onClose(); }}>{asset.oos ? 'Return to service' : 'Quarantine asset'}</Btn></>}>
    <div className="lp-stack">
      {asset.oos ? <p className="lp-muted">The public page will revert to the certificate status. Any open dangerous defects will still show DO NOT USE until signed off by Larkin.</p>
        : <p className="lp-muted">Anyone scanning this tag will immediately see <b>DO NOT USE</b>. Larkin will be notified.</p>}
      <Field label="Reason"><input className="lp-in" value={why} onChange={e => setWhy(e.target.value)} placeholder={asset.oos ? 'e.g. Repair completed' : 'e.g. Damaged during lift'} /></Field>
    </div>
  </Modal>;
}

function RequestDialog({ assetIds, onClose }) {
  const { act, s } = useLP(); const [type, setType] = React.useState('Thorough examination'); const [date, setDate] = React.useState('2026-12-21'); const [note, setNote] = React.useState('');
  return <Modal title="Request an inspection visit" sub={`${assetIds.length} asset${assetIds.length > 1 ? 's' : ''} selected`} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => { act.addRequest({ assetIds, type, preferred: date, note }); onClose(); }}>Send request</Btn></>}>
    <div className="lp-stack">
      <Field label="Visit type"><Seg value={type} onChange={setType} options={['Thorough examination', 'Defect repair & re-examination', 'Proof load test', 'Servicing']} /></Field>
      <Field label="Preferred date"><input className="lp-in" type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Notes for the engineer"><textarea className="lp-in" rows="2" value={note} onChange={e => setNote(e.target.value)} placeholder="Access, contact on site, induction…" /></Field>
      <div className="lp-chips">{assetIds.map(id => <Tag key={id}>{id}</Tag>)}</div>
    </div>
  </Modal>;
}

function TagDialog({ asset, onClose }) {
  const { s, act, toast } = useLP(); const live = s.assets.find(x => x.id === asset.id) || asset;
  const [w, setW] = React.useState('idle'); const [pick, setPick] = React.useState('');
  const avail = s.codes.filter(c => !c.assetId && !c.void);
  const replacing = !!live.code && w !== 'idle';
  const scan = () => { setW('wait'); setTimeout(() => { const c = avail[0]; if (!c) { setW('idle'); toast('No available codes. Generate a batch in Setup'); return; } act.assignCode(c.code, live.id); setW('ok'); }, 1300); };
  const url = live.code ? lpCodeUrl(live.code) : null;
  return <Modal title="Smart code" sub={`${live.description} · ${live.id}`} onClose={onClose} width={560}>
    <div className="tagd">
      <div className={'tagd-label' + (url ? '' : ' empty')}>
        <div className="tagd-l-top"><img src="assets/cert-img-1.jpg" alt="" /><span>INSPECTED<br />EQUIPMENT</span></div>
        {url ? <QR text={url} size={118} /> : <div className="lp-qr-ph" style={{ width: 118, height: 118 }}>No code</div>}
        <b><Mono>{live.code || '\u2014'}</Mono></b><small>{live.id} · SWL {live.swl}</small><small className="tagd-tap"><Ico n="nfc" s={12} />Tap or scan for certificate</small>
      </div>
      <div className="lp-stack">
        {url && w !== 'pick' && <><Field label="Link on the tag"><input className="lp-in lp-mono" readOnly value={url} /></Field>
          <p className="lp-muted" style={{ fontSize: 13 }}>Assigned {s.codes.find(c => c.code === live.code)?.assignedAt || ''}. The link stays the same for life, so moving the asset or re-certifying it never means re-tagging.</p></>}
        {w === 'pick' ? <>
          <Field label="Choose an available code" hint={`${avail.length} codes in the pool`}><select className="lp-in lp-mono" value={pick} onChange={e => setPick(e.target.value)}><option value="">Select…</option>{avail.slice(0, 300).map(c => <option key={c.code} value={c.code}>{c.code} · {c.batch}</option>)}</select></Field>
          <div className="lp-row-gap"><Btn onClick={() => setW('idle')}>Back</Btn><Btn kind="primary" disabled={!pick} onClick={() => { act.assignCode(pick, live.id); setW('ok'); }}>Assign {pick}</Btn></div>
        </> : <>
          <Btn kind="primary" icon="nfc" onClick={scan}>{w === 'wait' ? 'Hold phone to the tag…' : live.code ? 'Scan replacement tag' : 'Scan a tag to assign'}</Btn>
          <button className="lp-link" onClick={() => setW('pick')}>{live.code ? 'Replace with a code from the list' : 'Or pick a code from the list'}</button>
          {live.code && <Btn icon="print" onClick={() => toast('QR label sent to printer (50×30mm)')}>Print QR label</Btn>}
          {live.code && <Btn kind="dangerline" icon="x" onClick={() => act.voidCode(live.id)}>Void tag (lost or damaged)</Btn>}
        </>}
        {!live.code && avail.length === 0 && <div className="lp-callout warn"><Ico n="warn" />No codes available. Generate a batch in Setup → Smart codes.</div>}
      </div>
    </div>
  </Modal>;
}

Object.assign(window, { AssetDetail, DefectList, DefectCard, DefectDialog, UploadDialog, OOSDialog, RequestDialog, TagDialog, LP_CAT });
