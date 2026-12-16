// ───────────────────────────────────────────────────────────
// BATCH REVIEW — second-person authentication.
// Admin + inspectors can authenticate; an inspector can never
// authenticate their own report. Reports are grouped (job,
// customer, inspector, type, date) so whole batches are issued
// in one action.
// ───────────────────────────────────────────────────────────
const LP_RV_GROUPS = [
  ['job', 'Job / visit'], ['customer', 'Customer'], ['inspector', 'Inspector'], ['type', 'Inspection type'], ['date', 'Exam date'], ['none', 'No grouping'],
];

function BatchReview() {
  const { s, role, user, act, openCert } = useLP();
  const [groupBy, setGroupBy] = React.useState(() => localStorage.getItem('lp-rv-group') || 'job');
  React.useEffect(() => localStorage.setItem('lp-rv-group', groupBy), [groupBy]);
  const [tab, setTab] = React.useState('mine');
  const [sel, setSel] = React.useState([]);
  const [collapsed, setCollapsed] = React.useState(new Set());
  const [confirm, setConfirm] = React.useState(null); // ids
  const [ret, setRet] = React.useState(null);
  const [preview, setPreview] = React.useState(null);

  const pendAll = s.inspections.filter(i => i.status === 'pending');
  const canAuth = (i) => i.inspector !== user.id;
  const own = pendAll.filter(i => !canAuth(i));
  const list = tab === 'mine' ? pendAll.filter(canAuth) : own;
  React.useEffect(() => setSel(x => x.filter(id => list.some(i => i.id === id))), [s.inspections, tab]);

  const rowOf = (i) => { const a = s.assets.find(x => x.id === i.assetId); const t = lpType(i.typeId); return { i, a, t, cust: lpCust(a.customerId), site: lpSite(a.siteId) }; };
  const rows = list.map(rowOf).sort((x, y) => (x.i.job || '').localeCompare(y.i.job || '') || x.i.reportNo.localeCompare(y.i.reportNo));
  const keyOf = (r) => ({ job: r.i.job, customer: r.cust.id, inspector: r.i.inspector, type: r.t.id, date: r.i.date, none: 'all' }[groupBy]);
  const labelOf = (r) => ({
    job: <><Mono>{r.i.job}</Mono><span>{r.cust.name} · {r.site.name}</span></>,
    customer: <><b>{r.cust.name}</b></>,
    inspector: <><b>{lpUser(r.i.inspector).name}</b><span>{lpUser(r.i.inspector).quals}</span></>,
    type: <><Mono>{r.t.code}</Mono><span>{r.t.name}</span></>,
    date: <><b>{lpFmtLong(r.i.date)}</b></>,
    none: <><b>All reports</b></>,
  }[groupBy]);
  const groups = []; rows.forEach(r => { const k = keyOf(r); let g = groups.find(x => x.k === k); if (!g) groups.push(g = { k, label: labelOf(r), rows: [] }); g.rows.push(r); });

  const selectable = (r) => tab === 'mine' && canAuth(r.i);
  const toggle = (id, on) => setSel(x => on ? [...new Set([...x, id])] : x.filter(y => y !== id));
  const toggleGroup = (g, on) => { const ids = g.rows.filter(selectable).map(r => r.i.id); setSel(x => on ? [...new Set([...x, ...ids])] : x.filter(y => !ids.includes(y))); };
  const allIds = rows.filter(selectable).map(r => r.i.id);
  const selRows = rows.filter(r => sel.includes(r.i.id));
  const selDefects = selRows.filter(r => r.i.defects.length || !r.i.safe).length;

  return <div className="lp-page lp-page-full rvb">
    <SectionHead mono="Second-person review" title="Authenticate reports"
      sub={role === 'inspector' ? 'You can authenticate reports from other inspectors. Your own reports have to be authenticated by someone else.' : 'A second competent person checks each report before the certificate is issued. Group by job to issue a whole visit at once.'} />

    <div className="rvb-top">
      <div className="lp-tabs rvb-tabs">
        <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>Ready for me to authenticate <em>{pendAll.filter(canAuth).length}</em></button>
        {role === 'inspector' && <button className={tab === 'own' ? 'on' : ''} onClick={() => setTab('own')}>My reports with a reviewer <em>{own.length}</em></button>}
      </div>
      <label className="rvb-gb"><span>Group by</span><select className="lp-in lp-sel" value={groupBy} onChange={e => setGroupBy(e.target.value)}>{LP_RV_GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    </div>

    {tab === 'own' && <div className="lp-callout info" style={{ marginBottom: 12 }}><Ico n="lock" />You can’t authenticate your own reports. These are waiting for another inspector or an administrator.</div>}

    {!rows.length ? <Empty>{tab === 'mine' ? 'Queue clear. Nothing is waiting for you to authenticate.' : 'None of your reports are waiting for review.'}</Empty> :
    <div className="rvb-wrap">
      <table className="rvb-t">
        <thead><tr>
          <th className="cb">{tab === 'mine' && <input type="checkbox" checked={allIds.length > 0 && allIds.every(id => sel.includes(id))} onChange={e => setSel(e.target.checked ? allIds : [])} aria-label="Select all" />}</th>
          <th>Report</th><th>Asset ID</th><th>Description</th><th>Asset type</th><th>Make / model</th><th>Serial No</th><th className="num">SWL</th><th>Examined</th><th>Result</th><th>Next due</th>{groupBy !== 'inspector' && <th>Inspector</th>}<th />
        </tr></thead>
        {groups.map(g => { const gs = g.rows.filter(selectable); const gOn = gs.length > 0 && gs.every(r => sel.includes(r.i.id)); const gSome = gs.some(r => sel.includes(r.i.id)); const isC = collapsed.has(g.k); const gDef = g.rows.filter(r => r.i.defects.length || !r.i.safe).length;
          return <tbody key={g.k}>
            {groupBy !== 'none' && <tr className="rvb-gh">
              <td className="cb">{tab === 'mine' && <input type="checkbox" checked={gOn} ref={el => el && (el.indeterminate = !gOn && gSome)} onChange={e => toggleGroup(g, e.target.checked)} aria-label="Select group" />}</td>
              <td colSpan={groupBy !== 'inspector' ? 11 : 10}>
                <div className="rvb-gh-in">
                  <button className={'loc-tw' + (isC ? '' : ' open')} onClick={() => setCollapsed(c => { const n = new Set(c); n.has(g.k) ? n.delete(g.k) : n.add(g.k); return n; })} aria-label="Collapse"><Ico n="chev" s={12} /></button>
                  <span className="rvb-gl">{g.label}</span>
                  <Tag>{g.rows.length} report{g.rows.length > 1 ? 's' : ''}</Tag>
                  {gDef > 0 ? <Tag tone="warn">{gDef} with defects</Tag> : <Tag tone="ok">No defects</Tag>}
                </div>
              </td>
              <td className="rvb-gh-a">{tab === 'mine' && gs.length > 0 && <Btn size="sm" kind="primary" icon="check" onClick={() => setConfirm(gs.map(r => r.i.id))}>Authenticate {gs.length}</Btn>}</td>
            </tr>}
            {!isC && g.rows.map(r => { const on = sel.includes(r.i.id);
              return <tr key={r.i.id} className={'rvb-r' + (on ? ' sel' : '') + (preview === r.i.id ? ' pv' : '')} onClick={e => { if (e.target.closest('input,button')) return; selectable(r) ? toggle(r.i.id, !on) : null; }}>
                <td className="cb">{selectable(r) ? <input type="checkbox" checked={on} onChange={e => toggle(r.i.id, e.target.checked)} aria-label={'Select ' + r.i.reportNo} /> : <span title="Your own report"><Ico n="lock" s={13} /></span>}</td>
                <td><Mono>{r.i.reportNo}</Mono></td>
                <td><Mono>{r.a.id}</Mono></td>
                <td className="desc"><b>{r.a.description}</b>{groupBy !== 'customer' && groupBy !== 'job' && <small>{r.cust.name}</small>}</td>
                <td>{r.t.name}<small className="lp-mono">{r.t.code}</small></td>
                <td>{[r.a.make, r.a.model].filter(Boolean).join(' ') || '—'}</td>
                <td><Mono>{r.a.serial}</Mono></td>
                <td className="num">{r.a.swl}</td>
                <td>{lpFmt(r.i.date)}</td>
                <td>{!r.i.safe ? <Tag tone="danger">Unsafe</Tag> : r.i.defects.length ? <Tag tone="warn">Safe · {r.i.defects.length} defect</Tag> : <Tag tone="ok">Safe</Tag>}</td>
                <td>{lpFmt(r.i.next)}</td>
                {groupBy !== 'inspector' && <td><span className="rvb-insp"><span className="lp-av sm">{lpUser(r.i.inspector).initials}</span>{lpUser(r.i.inspector).name.split(' ')[0]}</span></td>}
                <td className="rvb-act"><Btn size="sm" icon="eye" onClick={() => openCert(r.i.id)}>View</Btn></td>
              </tr>; })}
          </tbody>; })}
      </table>
    </div>}

    {tab === 'mine' && sel.length > 0 && <div className="rvb-bar">
      <b>{sel.length} selected</b>
      <span className="lp-muted">{[...new Set(selRows.map(r => r.cust.name))].join(', ')}</span>
      {selDefects > 0 && <Tag tone="warn">{selDefects} with defects. Check before issuing.</Tag>}
      <span style={{ flex: 1 }} />
      <button className="lp-link" onClick={() => setSel([])}>Clear</button>
      <Btn kind="dangerline" onClick={() => setRet(sel)}>Return to inspector</Btn>
      <Btn kind="primary" icon="check" onClick={() => setConfirm(sel)}>Authenticate &amp; issue {sel.length}</Btn>
    </div>}

    {confirm && <BatchConfirm ids={confirm} onClose={() => setConfirm(null)} onDone={() => { setSel(x => x.filter(id => !confirm.includes(id))); setConfirm(null); }} />}
    {ret && <BatchReturn ids={ret} onClose={() => setRet(null)} onDone={() => { setSel([]); setRet(null); }} />}
  </div>;
}

function BatchConfirm({ ids, onClose, onDone }) {
  const { s, user, act } = useLP(); const [ok, setOk] = React.useState(false);
  const ins = ids.map(id => s.inspections.find(i => i.id === id)).filter(Boolean);
  const insps = [...new Set(ins.map(i => lpUser(i.inspector).name))];
  const def = ins.filter(i => i.defects.length || !i.safe);
  return <Modal title={`Authenticate & issue ${ins.length} certificate${ins.length > 1 ? 's' : ''}`} sub={`Examined by ${insps.join(', ')}`} onClose={onClose} width={620}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" icon="check" disabled={!ok} onClick={() => { act.approveBatch(ids); onDone(); }}>Issue {ins.length}</Btn></>}>
    <div className="lp-stack">
      <div className="rvb-cl">{ins.map(i => { const a = s.assets.find(x => x.id === i.assetId); return <div key={i.id}><Mono>{i.reportNo}</Mono><span>{a.description}</span><Mono>{a.serial}</Mono><span>{a.swl}</span>{!i.safe ? <Tag tone="danger">Unsafe</Tag> : i.defects.length ? <Tag tone="warn">Defects</Tag> : <Tag tone="ok">Safe</Tag>}</div>; })}</div>
      {def.length > 0 && <div className="lp-callout warn"><Ico n="warn" />{def.length} report{def.length > 1 ? 's include' : ' includes'} defects. Customers will be told about the remedial actions and timescales when the certificates are issued.</div>}
      <label className="lp-check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />I, {user.name}, have reviewed each of these reports as the second competent person. None of them is my own examination.</label>
    </div>
  </Modal>;
}

function BatchReturn({ ids, onClose, onDone }) {
  const { act } = useLP(); const [why, setWhy] = React.useState('');
  return <Modal title={`Return ${ids.length} report${ids.length > 1 ? 's' : ''} to inspector`} onClose={onClose} width={460}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="danger" disabled={!why} onClick={() => { act.rejectBatch(ids, why); onDone(); }}>Return</Btn></>}>
    <Field label="What needs correcting?"><textarea className="lp-in" rows="3" value={why} onChange={e => setWhy(e.target.value)} placeholder="e.g. SWL missing from the ID plate photo" /></Field>
  </Modal>;
}

Object.assign(window, { BatchReview });
