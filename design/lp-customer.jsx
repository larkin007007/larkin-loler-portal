// ───────────────────────────────────────────────────────────
// CUSTOMER portal
// ───────────────────────────────────────────────────────────
function CustomerHome({ go, view }) {
  const { s, user, act, toast, openCert } = useLP();
  const cid = user.customerId;
  const assets = s.assets.filter(a => lpCanSee(s, user, a));
  const sts = assets.map(a => [a, lpAssetStatus(s, a)]);
  const count = k => sts.filter(([, st]) => k.includes(st.key)).length;
  const [filter, setFilter] = React.useState('all'); const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState([]); const [req, setReq] = React.useState(false);
  const list = sts.filter(([a, st]) => (filter === 'all' || (filter === 'attn' ? ['due', 'overdue', 'oos', 'danger'].includes(st.key) : st.key === filter)) && (a.description + a.id + a.serial).toLowerCase().includes(q.toLowerCase()));
  const defects = s.defects.filter(d => assets.some(a => a.id === d.assetId));
  const certs = s.inspections.filter(i => i.status === 'issued' && assets.some(a => a.id === i.assetId)).sort((a, b) => b.date.localeCompare(a.date));
  const exportCSV = (ids) => {
    const rows = [['Asset ID', 'Description', 'Serial', 'SWL', 'Status', 'Last ROTE', 'Report No', 'Next due']].concat(sts.filter(([a]) => !ids || ids.includes(a.id)).map(([a, st]) => [a.id, a.description, a.serial, a.swl, st.label, lpFmt(st.last?.date), st.last?.reportNo || '', lpFmt(st.next)]));
    lpDownload(`${lpCust(cid).name} - LOLER register.csv`, rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n'));
    toast(ids ? `Exported ${ids.length} assets + certificates zip queued` : 'Full register exported');
  };

  if (view === 'defects') return <div className="lp-page">
    <SectionHead mono="Defects" title="Defects & remedial actions" sub="Report what you find, record what you fixed, and Larkin signs it off." />
<DefectList defects={defects} showAsset />
  </div>;

  if (view === 'certs') return <div className="lp-page">
    <SectionHead mono="Records" title="Certificates" sub={`${certs.length} issued reports for ${lpCust(cid).name}`} right={<Btn kind="primary" icon="down" onClick={() => toast(`Preparing ZIP of ${certs.length} PDFs — we’ll email you when ready`)}>Download all (ZIP)</Btn>} />
    <div className="lp-table">
      <div className="lp-tr lp-th"><span>Report</span><span>Equipment</span><span>Date</span><span>Result</span><span>Next due</span><span /></div>
      {certs.map(i => { const a = s.assets.find(x => x.id === i.assetId); return <button key={i.id} className="lp-tr" onClick={() => openCert(i.id)}><span><Mono>{i.reportNo}</Mono></span><span><b>{a.description}</b> <small className="lp-muted">{a.id}</small></span><span>{lpFmt(i.date)}</span><span>{i.safe ? <Tag tone="ok">Safe</Tag> : <Tag tone="danger">Unsafe</Tag>}</span><span>{lpFmt(i.next)}</span><span className="lp-tr-go"><Ico n="chev" /></span></button>; })}
    </div>
  </div>;

  if (view === 'requests') return <div className="lp-page">
    <SectionHead mono="Visits" title="Inspection requests" right={<Btn kind="primary" icon="cal" onClick={() => setReq(true)}>New request</Btn>} />
    <div className="lp-table">
      <div className="lp-tr lp-th"><span>Ref</span><span>Type</span><span>Assets</span><span>Preferred</span><span>Status</span></div>
      {s.requests.filter(r => r.customerId === cid).map(r => <div key={r.id} className="lp-tr"><span><Mono>{r.id}</Mono></span><span>{r.type}</span><span>{r.assetIds.join(', ')}</span><span>{lpFmt(r.preferred)}</span><span><Tag tone={r.status === 'done' ? 'ok' : r.status === 'booked' ? 'info' : 'warn'}>{r.status}</Tag></span></div>)}
    </div>
    {req && <RequestDialog assetIds={assets.map(a => a.id)} onClose={() => setReq(false)} />}
  </div>;

  return <div className="lp-page">
    <SectionHead mono={lpCust(cid).name} title={`Good morning, ${user.name.split(' ')[0]}`} sub={lpAllowedLocs(s, user, cid) ? `${assets.length} items in your ${lpAccess(user, cid).locations.length} location${lpAccess(user, cid).locations.length > 1 ? 's' : ''}: ${lpAccess(user, cid).locations.map(l => s.locations.find(x => x.id === l)?.name).join(', ')}` : `${assets.length} items of equipment across ${new Set(assets.map(a => a.siteId)).size} site`} right={<ExportMenu assets={assets} label="Export register" />} />
    <div className="cu-kpis">
      {[['all', 'All equipment', assets.length, ''], ['ok', 'In date', count(['ok']), 'ok'], ['due', 'Due ≤ 30 days', count(['due']), 'due'], ['overdue', 'Overdue', count(['overdue', 'danger']), 'overdue'], ['oos', 'Out of service', count(['oos']), 'oos']].map(([k, l, n, c]) =>
        <button key={k} className={'cu-kpi' + (filter === k ? ' on' : '') + (c ? ' st-' + c : '')} onClick={() => setFilter(k)}><b>{n}</b><span>{l}</span></button>)}
    </div>
    {defects.some(d => d.status !== 'closed') && <div className="cu-alerts">{defects.filter(d => d.status !== 'closed').map(d => { const a = s.assets.find(x => x.id === d.assetId); return <button key={d.id} className={'cu-alert tone-' + LP_CAT[d.cat][1]} onClick={() => go('asset', a.id)}><Ico n="warn" /><span><b>{d.title}</b><small>{a.description} · {d.status === 'remedied' ? 'Remedied — awaiting Larkin sign-off' : 'Open'}</small></span><Ico n="chev" /></button>; })}</div>}
    <div className="lp-toolbar">
      <div className="lp-search"><Ico n="search" /><input placeholder="Search by description, asset ID or serial" value={q} onChange={e => setQ(e.target.value)} /></div>
      {sel.length > 0 && <div className="lp-bulk"><span>{sel.length} selected</span><Btn size="sm" icon="down" onClick={() => exportCSV(sel)}>Certificates</Btn><Btn size="sm" icon="cal" onClick={() => setReq(true)}>Request visit</Btn><button className="lp-link" onClick={() => setSel([])}>Clear</button></div>}
    </div>
    <div className="cu-list">
      {list.map(([a]) => <div key={a.id} className="cu-li"><input type="checkbox" checked={sel.includes(a.id)} onChange={e => setSel(e.target.checked ? [...sel, a.id] : sel.filter(x => x !== a.id))} aria-label={'Select ' + a.id} /><AssetRow a={a} onOpen={id => go('asset', id)} /></div>)}
      {!list.length && <Empty>No equipment matches.</Empty>}
    </div>
    {req && <RequestDialog assetIds={sel.length ? sel : assets.map(a => a.id)} onClose={() => { setReq(false); setSel([]); }} />}
  </div>;
}

Object.assign(window, { CustomerHome });
