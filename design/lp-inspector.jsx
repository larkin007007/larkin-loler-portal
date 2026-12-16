// ───────────────────────────────────────────────────────────
// INSPECTOR — today's jobs, offline outbox, inspection wizard
// ───────────────────────────────────────────────────────────
function InspectorHome({ go, view }) {
  const { s, user, act, toast } = useLP();
  const [scan, setScan] = React.useState(false);
  const jobs = s.jobs.filter(j => j.inspector === user.id);
  const mine = s.inspections.filter(i => i.inspector === user.id && i.status !== 'issued');

  if (view === 'assets') return <div className="lp-page">
    <SectionHead mono="All equipment" title="Find an asset" sub="Tap an NFC tag with this device, scan a QR, or search." right={<><Btn icon="nfc" onClick={() => setScan(true)}>Scan tag</Btn><AssetRegisterBar /></>} />
    <AssetSearchList go={go} />
    {scan && <ScanDialog onClose={() => setScan(false)} onFound={id => { setScan(false); go('asset', id); }} />}
  </div>;

  return <div className="lp-page">
    <SectionHead mono={lpFmtLong(LP_TODAY)} title="Today’s jobs" sub={`${jobs.filter(j => j.date === LP_TODAY).length} visits · ${jobs.filter(j => j.date === LP_TODAY).reduce((n, j) => n + j.assets.length, 0)} items to examine`} right={<Btn kind="primary" icon="nfc" onClick={() => setScan(true)}>Scan tag</Btn>} />

    <div className={'in-sync' + (s.online ? '' : ' off')}>
      <Ico n={s.online ? 'sync' : 'cloudoff'} s={18} />
      <span><b>{s.online ? 'Online — all records synced' : 'Offline — working from device'}</b><small>{s.outbox.length ? `${s.outbox.length} report${s.outbox.length > 1 ? 's' : ''} waiting to upload` : 'Jobs, checklists and previous reports are cached for offline use'}</small></span>
      {s.outbox.length > 0 && s.online && <Btn size="sm" kind="primary" onClick={act.sync}>Sync now</Btn>}
    </div>

    {jobs.map(j => { const site = lpSite(j.siteId); const done = j.assets.filter(id => s.inspections.some(i => i.assetId === id && i.date === LP_TODAY)).length;
      return <div key={j.id} className="in-job">
        <div className="in-job-h">
          <div><div className="lp-eyebrow"><Mono>{j.id}</Mono> · {j.date === LP_TODAY ? 'Today' : lpFmtLong(j.date)} · {j.window}</div><h3>{site.name}</h3><small>{lpCust(site.customerId).name} · {site.address}</small></div>
          <div className="in-prog"><b>{done}/{j.assets.length}</b><span>done</span></div>
        </div>
        {j.note && <div className="in-note"><Ico n="warn" s={14} />{j.note}</div>}
        <div className="in-job-a">{j.assets.map(id => { const a = s.assets.find(x => x.id === id); const isDone = s.inspections.some(i => i.assetId === id && i.date === LP_TODAY);
          return <div key={id} className={'in-ai' + (isDone ? ' done' : '')}>
            <button className="in-ai-m" onClick={() => go('asset', id)}><b>{a.description}</b><small><Mono>{a.id}</Mono> · {lpType(a.typeId).code}</small></button>
            {isDone ? <Tag tone="ok">Submitted</Tag> : <Btn size="sm" kind="primary" onClick={() => go('inspect', id)}>Inspect</Btn>}
          </div>; })}</div>
      </div>; })}

    {mine.length > 0 && <><h4 className="lp-h4">My reports awaiting authentication</h4>
      <div className="lp-stack">{mine.map(i => { const a = s.assets.find(x => x.id === i.assetId); return <div key={i.id} className="in-ai"><span className="in-ai-m"><b>{a.description}</b><small><Mono>{i.reportNo}</Mono> · submitted {i.submitted}</small></span><Tag tone={i.status === 'queued' ? 'muted' : 'warn'}>{i.status === 'queued' ? 'In outbox' : 'With reviewer'}</Tag></div>; })}</div></>}
    {scan && <ScanDialog onClose={() => setScan(false)} onFound={id => { setScan(false); go('asset', id); }} />}
  </div>;
}

function AssetSearchList({ go, filterCust }) {
  const { s, user } = useLP(); const [q, setQ] = React.useState(''); const [cust, setCust] = React.useState(filterCust || 'all'); const my = lpUserCusts(user);
  const list = s.assets.filter(a => lpCanSee(s, user, a) && (cust === 'all' || a.customerId === cust) && (a.description + a.id + a.serial + a.ref).toLowerCase().includes(q.toLowerCase()));
  return <><div className="lp-toolbar">
    <div className="lp-search"><Ico n="search" /><input placeholder="Search description, asset ID, serial" value={q} onChange={e => setQ(e.target.value)} /></div>
    <select className="lp-in lp-sel" value={cust} onChange={e => setCust(e.target.value)}><option value="all">All customers</option>{LP_CUSTOMERS.filter(c => my.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
  </div>
  <div className="lp-stack-tight">{list.map(a => <AssetRow key={a.id} a={a} onOpen={id => go('asset', id)} right={<span className="lp-arow-cust">{lpCust(a.customerId).name}</span>} />)}</div></>;
}

function ScanDialog({ onClose, onFound }) {
  const { s } = useLP(); const [st, setSt] = React.useState('wait');
  React.useEffect(() => { const t = setTimeout(() => setSt('found'), 1600); return () => clearTimeout(t); }, []);
  const a = s.assets.find(x => x.id === 'LES-0505');
  return <Modal title="Scan asset tag" onClose={onClose} width={380}>
    <div className="lp-stack lp-center">
      <div className={'scan-ring' + (st === 'found' ? ' ok' : '')}><Ico n={st === 'found' ? 'check' : 'nfc'} s={36} /></div>
      {st === 'wait' ? <><h4>Hold the top of your device to the tag</h4><p className="lp-muted">Or point the camera at the QR label.</p></> :
        <><h4>{a.description}</h4><p className="lp-muted"><Mono>{a.id}</Mono> · UID {a.tag}</p><Btn kind="primary" size="lg" onClick={() => onFound(a.id)}>Open asset</Btn></>}
    </div>
  </Modal>;
}

// ── Inspection wizard ─────────────────────────────────────────
function InspectWizard({ assetId, onExit }) {
  const { s, act, user, openCert } = useLP();
  const a = s.assets.find(x => x.id === assetId);
  const types = s.types.filter(t => t.status === 'live');
  const [typeId, setTypeId] = React.useState(a.typeId);
  const t = s.types.find(x => x.id === typeId);
  const prev = lpLatestIssued(s, a.id);
  const [step, setStep] = React.useState(0);
  const meterDefs = t.meters || [];
  const [f, setF] = React.useState({ meters: {}, reason: t.interval === 6 ? '6m' : '12m', firstExam: false, installedOk: 'N/A', results: {}, comments: {}, photos: {}, defects: [], tests: 'Visual,Functional', safe: true, declaration: 'none', sig: null, applied: '', pct: 125 });
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const items = (t.checklist || []).flatMap(([ref, sec, its]) => its.map((it, k) => ({ id: t.kind === 'maint' ? `M.${k + 1}` : `${ref}.${k + 1}`, sec, it })));
  const answered = items.filter(i => f.results[i.id]).length;
  const fails = items.filter(i => f.results[i.id] === 'fail');
  const steps = ['Details', ...(items.length ? ['Checklist'] : []), t.kind === 'proof' ? 'Load test' : 'Defects', 'Declaration'];
  const cur = steps[step];
  const danger = f.defects.filter(d => d.cat === 'danger'); const future = f.defects.filter(d => d.cat === 'future');
  React.useEffect(() => { if (danger.length) { set('safe', false); set('declaration', 'stop'); } else if (future.length) set('declaration', 'faults'); }, [f.defects.length]);
  const [done, setDone] = React.useState(null);
  const [verify, setVerify] = React.useState({});
  const needVerify = !!(a.rts?.faults || []).length;
  const verifyOk = !needVerify || lpVerifyDone(a, verify);
  // A fault the customer said was fixed but isn't → dangerous defect on this report
  React.useEffect(() => { if (!needVerify) return; const bad = (a.rts.faults || []).filter(x => verify[x.key]?.ok === false);
    setF(p => ({ ...p, defects: [...p.defects.filter(d => !d.fromVerify), ...bad.map(x => ({ fromVerify: x.key, part: x.title, desc: 'Not rectified after customer return to service: ' + (verify[x.key].note || ''), cat: 'danger', timescale: 'Within 1 week', repair: '' }))] })); }, [JSON.stringify(verify)]);

  const submit = () => {
    const ins = {
      verify: needVerify ? verify : undefined,
      assetId: a.id, typeId, date: LP_TODAY, prevDate: prev?.date || null, reason: f.reason, firstExam: f.firstExam, installedOk: f.firstExam ? f.installedOk : 'N/A',
      defectDanger: danger.length ? danger.map(d => `${d.part}: ${d.desc}`).join('; ') : 'NONE',
      defectFuture: future.length ? `YES \u2014 by ${lpFmt(lpAddMonths(LP_TODAY, 1))}` : 'N/A',
      repair: f.defects.length ? f.defects.map(d => d.repair || d.desc).join('; ') : 'N/A',
      tests: f.tests, safe: f.safe, next: t.interval ? lpAddMonths(LP_TODAY, t.interval) : null, inspector: user.id,
      results: f.results, comments: f.comments, defects: f.defects, declaration: f.declaration, applied: f.applied, pct: f.pct,
      meters: Object.fromEntries(meterDefs.map(m => [m.key, f.meters[m.key] || ''])),
    };
    setDone(act.submitInspection(ins));
  };

  if (done) return <div className="wz-done">
    <div className="gate-ic ok"><Ico n="check" s={32} /></div>
    <h2>{s.online ? 'Submitted for authentication' : 'Saved to device outbox'}</h2>
    <p className="lp-muted">{s.online ? `Report ${done.reportNo} is with Robert Larkin for second-person review. The certificate is issued and the asset page updates as soon as it’s approved.` : `No signal. Report ${done.reportNo} will upload automatically when you’re back online.`}</p>
    <div className="lp-row-gap"><Btn icon="eye" onClick={() => openCert(done.id)}>Preview draft certificate</Btn><Btn kind="primary" onClick={onExit}>Back to jobs</Btn></div>
  </div>;

  return <div className="wz">
    <div className="wz-top">
      <button className="lp-back" onClick={onExit}><Ico n="x" />Exit</button>
      <div className="wz-t"><b>{a.description}</b><small><Mono>{a.id}</Mono> · {t.code}</small></div>
      {!s.online && <Tag tone="muted"><Ico n="cloudoff" s={12} /> Offline</Tag>}
    </div>
    <div className="wz-steps">{steps.map((x, i) => <button key={x} className={(i === step ? 'on ' : '') + (i < step ? 'done' : '')} onClick={() => i <= step && setStep(i)}><span>{i < step ? '\u2713' : i + 1}</span>{x}</button>)}</div>

    <div className="wz-body">
      {cur === 'Details' && <div className="lp-stack">
        <Field label="Inspection type"><select className="lp-in" value={typeId} onChange={e => setTypeId(e.target.value)}>{types.map(x => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></Field>
        <div className="wz-prev"><div><small>Previous thorough examination</small><b>{prev ? `${lpFmt(prev.date)} · ${prev.reportNo}` : 'None on record'}</b></div><div><small>Customer</small><b>{lpCust(a.customerId).name}</b></div><div><small>SWL</small><b>{a.swl}</b></div><div><small>Serial</small><b>{a.serial}</b></div></div>
        <Field label="Reason for thorough examination"><Seg value={f.reason} onChange={v => set('reason', v)} options={[{ v: '6m', l: 'Within 6 months' }, { v: '12m', l: 'Within 12 months' }, { v: 'scheme', l: 'Exam. scheme' }, { v: 'exceptional', l: 'Exceptional circs.' }]} /></Field>
        <Field label="First examination after installation or assembly at a new site?"><Seg value={f.firstExam ? 'y' : 'n'} onChange={v => set('firstExam', v === 'y')} options={[{ v: 'n', l: 'No' }, { v: 'y', l: 'Yes' }]} /></Field>
        <VerifyFixes a={a} value={verify} onChange={setVerify} />
        {f.firstExam && <Field label="Has the equipment been installed correctly?"><Seg value={f.installedOk} onChange={v => set('installedOk', v)} options={['YES', 'NO']} /></Field>}
        {meterDefs.length > 0 && <div className="wz-meters"><div className="lp-eyebrow"><Ico n="gauge" s={12} /> Meter readings · required for {t.code}</div>
          {meterDefs.map(m => { const last = lpLastReading(a, m.key); const v = f.meters[m.key] || ''; const low = v && last && +v < +last.value;
            return <Field key={m.key} label={`${m.label} (${m.unit}) *`} hint={low ? null : last ? `Last: ${Number(last.value).toLocaleString('en-GB')} ${m.unit} on ${lpFmt(last.date)}` : 'No previous reading'}>
              <input className="lp-in lp-mono" inputMode="numeric" value={v} onChange={e => set('meters', { ...f.meters, [m.key]: e.target.value.replace(/[^\d.]/g, '') })} placeholder={last ? String(last.value) : ''} />
              {low && <span className="lp-err" style={{ fontSize: 13 }}>Lower than the last reading ({Number(last.value).toLocaleString('en-GB')}). Check it, or note a meter change in the defects step.</span>}
            </Field>; })}</div>}
      </div>}

      {cur === 'Checklist' && <div className="wz-ck">
        <div className="wz-ck-bar"><span>{answered}/{items.length} answered{fails.length ? ` · ${fails.length} fail` : ''}</span><Btn size="sm" onClick={() => set('results', Object.fromEntries(items.map(i => [i.id, f.results[i.id] || 'pass'])))}>Mark remaining as pass</Btn></div>
        {(t.checklist || []).map(([ref, sec, its]) => <div key={ref + sec} className="wz-sec"><h4><Mono>{ref}</Mono> {sec}</h4>
          {its.map((it, k) => { const id = t.kind === 'maint' ? `M.${k + 1}` : `${ref}.${k + 1}`; const r = f.results[id];
            return <div key={id} className={'wz-item r-' + (r || 'none')}>
              <div className="wz-item-l"><Mono>{id}</Mono><span>{it}</span></div>
              <Seg size="sm" value={r} onChange={v => { set('results', { ...f.results, [id]: v }); if (v === 'fail' && !f.defects.some(d => d.ref === id)) set('defects', [...f.defects, { ref: id, part: it, desc: '', cat: 'future', timescale: 'Within 1 month', repair: '' }]); }} options={[{ v: 'pass', l: 'Pass', tone: 'ok' }, { v: 'fail', l: 'Fail', tone: 'danger' }, { v: 'na', l: 'N/A' }]} />
              {r === 'fail' && <input className="lp-in wz-cmt" placeholder="Comment (carried to defects)" value={f.comments[id] || ''} onChange={e => set('comments', { ...f.comments, [id]: e.target.value })} />}
            </div>; })}
        </div>)}
      </div>}

      {cur === 'Defects' && <div className="lp-stack">
        <p className="lp-muted">Failed checklist items are carried here automatically. Categorise each as per the ROTE.</p>
        {f.defects.map((d, i) => <div key={i} className="wz-def">
          <div className="lp-row-between"><b>{d.ref ? <Mono>{d.ref}</Mono> : null} {d.part || 'New defect'}</b><button className="lp-link" onClick={() => set('defects', f.defects.filter((_, j) => j !== i))}>Remove</button></div>
          {!d.ref && <input className="lp-in" placeholder="Part affected" value={d.part} onChange={e => { const n = [...f.defects]; n[i] = { ...d, part: e.target.value }; set('defects', n); }} />}
          <Seg value={d.cat} onChange={v => { const n = [...f.defects]; n[i] = { ...d, cat: v }; set('defects', n); }} options={[{ v: 'danger', l: 'Is a danger now', tone: 'danger' }, { v: 'future', l: 'Could become a danger', tone: 'warn' }, { v: 'obs', l: 'Observation' }]} />
          <textarea className="lp-in" rows="2" placeholder="Description of defect" value={d.desc || f.comments[d.ref] || ''} onChange={e => { const n = [...f.defects]; n[i] = { ...d, desc: e.target.value }; set('defects', n); }} />
          <input className="lp-in" placeholder="Repair, renewal or alteration required" value={d.repair} onChange={e => { const n = [...f.defects]; n[i] = { ...d, repair: e.target.value }; set('defects', n); }} />
          {d.cat === 'future' && <Field label="Timescale"><Seg size="sm" value={d.timescale} onChange={v => { const n = [...f.defects]; n[i] = { ...d, timescale: v }; set('defects', n); }} options={['Within 1 week', 'Within 1 month', 'Within 3 months', 'Before next exam']} /></Field>}
          <PhotoPicker photos={f.photos[i] || []} setPhotos={p => set('photos', { ...f.photos, [i]: p })} label="Photo" />
        </div>)}
        <Btn icon="plus" onClick={() => set('defects', [...f.defects, { part: '', desc: '', cat: 'future', timescale: 'Within 1 month', repair: '' }])}>Add defect</Btn>
        {!f.defects.length && <div className="lp-callout ok"><Ico n="check" />No defects — certificate will read <b>NONE</b>.</div>}
        <Field label="Tests carried out"><Seg value={f.tests} onChange={v => set('tests', v)} options={['Visual,Functional', 'Visual,Functional,Load', 'Visual', 'NONE']} /></Field>
      </div>}

      {cur === 'Load test' && <div className="lp-stack">
        <div className="wz-prev"><div><small>WLL</small><b>{a.swl}</b></div></div>
        <Field label="Proof load % of WLL"><Seg value={f.pct} onChange={v => set('pct', v)} options={[{ v: 110, l: '110%' }, { v: 125, l: '125%' }, { v: 150, l: '150%' }, { v: 200, l: '200%' }]} /></Field>
        <Field label="Proof load applied (kg)"><input className="lp-in" value={f.applied} onChange={e => set('applied', e.target.value)} placeholder="e.g. 1250" /></Field>
        <Field label="Details of the test"><textarea className="lp-in" rows="2" onChange={e => set('tests', e.target.value)} placeholder="Test rig, duration, hold time…" /></Field>
      </div>}

      {cur === 'Declaration' && <div className="lp-stack">
        <div className={'wz-safe ' + (f.safe ? 'yes' : 'no')}><span>IS THIS EQUIPMENT SAFE TO OPERATE?</span><Seg value={f.safe ? 'y' : 'n'} onChange={v => set('safe', v === 'y')} options={[{ v: 'y', l: 'YES', tone: 'ok' }, { v: 'n', l: 'NO', tone: 'danger' }]} /></div>
        {danger.length > 0 && f.safe && <div className="lp-callout warn"><Ico n="warn" />You’ve recorded a defect that is a danger now — are you sure it’s safe?</div>}
        <div className="wz-decl">{[['none', 'No faults have been detected.'], ['faults', 'Faults have been detected and the above actions are required within the time limits specified.'], ['stop', 'The equipment must not be used until the above recommendations are carried out.']].map(([k, l]) => <label key={k} className={f.declaration === k ? 'on' : ''}><input type="radio" checked={f.declaration === k} onChange={() => set('declaration', k)} />{l}</label>)}</div>
        <div className="wz-prev"><div><small>Next examination due</small><b>{t.interval ? lpFmt(lpAddMonths(LP_TODAY, t.interval)) : '\u2014'}</b></div><div><small>Competent person</small><b>{user.name} — {user.quals}</b></div></div>
        <Field label="Signature of competent person"><SigPad onChange={v => set('sig', v)} /></Field>
        <p className="lp-muted" style={{ fontSize: 13 }}>On submit this report goes to a second competent person for authentication before the certificate is issued.</p>
      </div>}
    </div>

    <div className="wz-foot">
      <Btn disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Btn>
      {step < steps.length - 1 ? <Btn kind="primary" size="lg" disabled={cur === 'Details' && (meterDefs.some(m => !f.meters[m.key]) || !verifyOk)} onClick={() => setStep(step + 1)}>Continue</Btn>
        : <Btn kind="primary" size="lg" disabled={!f.sig} onClick={submit}>{s.online ? 'Sign & submit for review' : 'Sign & save to outbox'}</Btn>}
    </div>
  </div>;
}

Object.assign(window, { InspectorHome, InspectWizard, AssetSearchList, ScanDialog });
