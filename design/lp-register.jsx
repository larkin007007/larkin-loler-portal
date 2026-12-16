// ───────────────────────────────────────────────────────────
// REGISTER — spreadsheet view of every asset a user can see.
// Search · per-column filters · multi-sort · column chooser
// (incl. extended attributes) · inline edit · export PDF/XLSX/CSV.
// Staff see all customers; customers only their own.
// ───────────────────────────────────────────────────────────
const LP_REG_BASE_COLS = [
  // key, label, width, group, get(s,a,st), opts
  ['id', 'Asset ID', 104, 'Core', (s, a) => a.id, { mono: true, lock: true }],
  ['description', 'Description', 260, 'Core', (s, a) => a.description, { edit: true }],
  ['customer', 'Customer', 160, 'Core', (s, a) => lpCust(a.customerId)?.name, { staff: true }],
  ['location', 'Location', 220, 'Location', (s, a) => a.locationId ? lpLocPath(s.locations, a.locationId).join(' › ') : '', {}],
  ['locTop', 'Location (top level)', 150, 'Location', (s, a) => a.locationId ? lpLocPath(s.locations, a.locationId)[0] : '', {}],
  ['category', 'Category', 150, 'Core', (s, a) => lpCatName(s, a.categoryId), {}],
  ['site', 'Site (on cert)', 150, 'Certificate', (s, a) => lpSite(a.siteId)?.name, {}],
  ['status', 'Status', 130, 'Compliance', (s, a, st) => st.label, { status: true }],
  ['type', 'Inspection type', 170, 'Certificate', (s, a) => lpType(a.typeId)?.name, {}],
  ['typeCode', 'Form code', 110, 'Certificate', (s, a) => lpType(a.typeId)?.code, { mono: true }],
  ['make', 'Make', 120, 'Certificate', (s, a) => a.make || '', { edit: true }],
  ['model', 'Model', 110, 'Certificate', (s, a) => a.model || '', { edit: true }],
  ['serial', 'Serial No', 140, 'Certificate', (s, a) => a.serial, { mono: true }],
  ['ref', 'Asset ID ref', 110, 'Certificate', (s, a) => a.ref || '', { edit: true }],
  ['swl', 'SWL', 90, 'Certificate', (s, a) => a.swl, { num: true }],
  ['manuf', 'Manufactured', 105, 'Certificate', (s, a) => a.manuf || '', {}],
  ['hours', 'Hours', 80, 'Certificate', (s, a) => a.hours || '', { num: true, edit: true }],
  ['last', 'Last ROTE', 105, 'Compliance', (s, a, st) => st.last?.date || '', { date: true }],
  ['report', 'Report No', 95, 'Compliance', (s, a, st) => st.last?.reportNo || '', { mono: true }],
  ['next', 'Next due', 105, 'Compliance', (s, a, st) => st.next || '', { date: true }],
  ['days', 'Days to due', 95, 'Compliance', (s, a, st) => st.days ?? '', { num: true }],
  ['interval', 'Interval (m)', 90, 'Compliance', (s, a) => lpType(a.typeId)?.interval || '', { num: true }],
  ['defects', 'Open defects', 95, 'Compliance', (s, a) => s.defects.filter(d => d.assetId === a.id && d.status !== 'closed').length || '', { num: true }],
  ['code', 'Smart code', 100, 'System', (s, a) => a.code || '', { mono: true }],
  ['tag', 'NFC tag UID', 170, 'System', (s, a) => a.tag, { mono: true }],
];

const LP_REG_DEFAULT_VIS = ['id', 'description', 'customer', 'location', 'status', 'type', 'serial', 'swl', 'next', 'dept', 'assigned'];

function lpRegCols(s, staff, customerId) {
  const base = LP_REG_BASE_COLS.filter(c => staff || !c[5].staff).map(([key, label, w, group, get, o]) => ({ key, label, w, group, get, ...o }));
  const attrs = s.attrDefs.filter(d => staff || !d.customerId || d.customerId === customerId).map(d => ({ key: 'attr.' + d.key, label: d.label, w: d.type === 'text' && d.key === 'notes' ? 220 : 130, group: 'Attributes', attr: d, get: (s, a) => a.attrs?.[d.key] ?? '', edit: true, num: d.type === 'number', date: d.type === 'date', custom: d.customerId ? lpCust(d.customerId)?.name : null }));
  return [...base, ...attrs];
}
const lpRegFmt = (c, v) => v === '' || v == null ? '' : c.date ? lpFmt(v) : c.attr?.type === 'number' && c.key === 'attr.cost' ? '£' + Number(v).toLocaleString('en-GB') : String(v);
const lpRegNum = (v) => { const n = parseFloat(String(v).replace(/[^\d.-]/g, '')); return isNaN(n) ? null : n; };

function RegisterView({ go }) {
  const { s, role, user, act, toast } = useLP();
  const staff = role !== 'customer'; const ro = role === 'viewer'; const myCusts = lpUserCusts(user);
  const cols = lpRegCols(s, staff, user.customerId).map(c => ro ? { ...c, edit: false } : c);
  const LS = 'lp-reg-' + role;
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } })();
  const [vis, setVis] = React.useState(saved.vis || LP_REG_DEFAULT_VIS.filter(k => cols.some(c => c.key === k)));
  const [sort, setSort] = React.useState(saved.sort || [{ key: 'next', dir: 1 }]);
  const [filters, setFilters] = React.useState(saved.filters || {});
  const [q, setQ] = React.useState('');
  const [quick, setQuick] = React.useState(saved.quick || 'all');
  const [custF, setCustF] = React.useState(saved.custF || 'all');
  const [widths, setWidths] = React.useState(saved.widths || {});
  const [dense, setDense] = React.useState(saved.dense ?? false);
  const [panel, setPanel] = React.useState(null); // 'cols' | 'export' | {filter:key}
  const [sel, setSel] = React.useState([]);
  const [edit, setEdit] = React.useState(null); // {id,key}
  const [addAttr, setAddAttr] = React.useState(false);
  const [qz, setQz] = React.useState(false);
  const [dragCol, setDragCol] = React.useState(null);
  React.useEffect(() => { localStorage.setItem(LS, JSON.stringify({ vis, sort, filters, quick, custF, widths, dense })); }, [vis, sort, filters, quick, custF, widths, dense]);
  React.useEffect(() => { if (!panel) return; const c = (e) => { if (!e.target.closest('.rg-pop') && !e.target.closest('.rg-popbtn')) setPanel(null); }; window.addEventListener('mousedown', c); return () => window.removeEventListener('mousedown', c); }, [panel]);

  const vcols = vis.map(k => cols.find(c => c.key === k)).filter(Boolean);
  const scope = s.assets.filter(a => lpCanSee(s, user, a) && (!staff || custF === 'all' || a.customerId === custF));
  const rowsAll = scope.map(a => { const st = lpAssetStatus(s, a); const v = {}; cols.forEach(c => v[c.key] = c.get(s, a, st)); return { a, st, v }; });

  const qs = q.trim().toLowerCase();
  const quickMatch = (r) => quick === 'all' || (quick === 'attn' ? ['due', 'overdue', 'oos', 'danger'].includes(r.st.key) : quick === 'nolocation' ? !r.a.locationId : r.st.key === quick || (quick === 'overdue' && r.st.key === 'danger'));
  const filtMatch = (r) => Object.entries(filters).every(([k, f]) => { if (!f) return true; const v = r.v[k];
    if (f.values) return f.values.includes(String(v ?? ''));
    if (f.text) return String(lpRegFmt(cols.find(c => c.key === k) || {}, v)).toLowerCase().includes(f.text.toLowerCase());
    if (f.min != null || f.max != null) { const n = lpRegNum(v); if (n == null) return false; return (f.min == null || n >= f.min) && (f.max == null || n <= f.max); }
    if (f.from || f.to) return v && (!f.from || v >= f.from) && (!f.to || v <= f.to);
    return true; });
  let rows = rowsAll.filter(r => quickMatch(r) && filtMatch(r) && (!qs || cols.some(c => String(lpRegFmt(c, r.v[c.key])).toLowerCase().includes(qs))));
  rows = rows.slice().sort((x, y) => { for (const { key, dir } of sort) { const c = cols.find(cc => cc.key === key); if (!c) continue; let a = x.v[key], b = y.v[key];
    const ea = a === '' || a == null, eb = b === '' || b == null; if (ea !== eb) return ea ? 1 : -1;
    let r = c.num ? (lpRegNum(a) ?? 0) - (lpRegNum(b) ?? 0) : String(a).localeCompare(String(b), 'en', { numeric: true }); if (r) return r * dir; } return 0; });

  const clickSort = (e, key) => { setSort(prev => { const ex = prev.find(p => p.key === key);
    if (e.shiftKey) return ex ? (ex.dir === 1 ? prev.map(p => p.key === key ? { ...p, dir: -1 } : p) : prev.filter(p => p.key !== key)) : [...prev, { key, dir: 1 }];
    return ex && prev.length === 1 ? (ex.dir === 1 ? [{ key, dir: -1 }] : []) : [{ key, dir: 1 }]; }); };
  const activeFilters = Object.entries(filters).filter(([, f]) => f);
  const clearAll = () => { setFilters({}); setQ(''); setQuick('all'); setCustF('all'); };
  const startResize = (e, key) => { e.preventDefault(); e.stopPropagation(); const x0 = e.clientX; const w0 = widths[key] || cols.find(c => c.key === key).w;
    const mv = (ev) => setWidths(w => ({ ...w, [key]: Math.max(60, w0 + ev.clientX - x0) })); const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up); };
  const dropCol = (target) => { if (!dragCol || dragCol === target) return; setVis(v => { const n = v.filter(k => k !== dragCol); n.splice(n.indexOf(target), 0, dragCol); return n; }); setDragCol(null); };

  // export
  const exportRows = sel.length ? rows.filter(r => sel.includes(r.a.id)) : rows;
  const fileName = (staff ? (custF === 'all' ? 'Larkin' : lpCust(custF).name) : lpCust(user.customerId).name) + ' — asset register ' + LP_TODAY;
  const aoa = () => [vcols.map(c => c.label), ...exportRows.map(r => vcols.map(c => c.date ? (r.v[c.key] ? lpFmt(r.v[c.key]) : '') : r.v[c.key] ?? ''))];
  const doExport = (fmt) => {
    setPanel(null);
    if (fmt === 'csv') lpDownload(fileName + '.csv', aoa().map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));
    else if (fmt === 'xlsx' && window.XLSX) { const ws = XLSX.utils.aoa_to_sheet(aoa()); ws['!cols'] = vcols.map(c => ({ wch: Math.round((widths[c.key] || c.w) / 7) })); ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: exportRows.length, c: vcols.length - 1 } }) };
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Register'); XLSX.writeFile(wb, fileName + '.xlsx'); }
    else if (fmt === 'pdf') { setPrinting(true); return; }
    toast(`Exported ${exportRows.length} rows × ${vcols.length} columns (.${fmt})`);
  };
  const [printing, setPrinting] = React.useState(false);
  React.useEffect(() => { if (!printing) return; document.body.classList.add('pr-reg'); const t = setTimeout(() => { window.print(); }, 150);
    const done = () => { document.body.classList.remove('pr-reg'); setPrinting(false); }; window.addEventListener('afterprint', done, { once: true });
    return () => { clearTimeout(t); }; }, [printing]);

  const quickCounts = (k) => rowsAll.filter(r => { const qq = quick; return k === 'all' || (k === 'attn' ? ['due', 'overdue', 'oos', 'danger'].includes(r.st.key) : k === 'nolocation' ? !r.a.locationId : r.st.key === k || (k === 'overdue' && r.st.key === 'danger')); }).length;
  const gw = vcols.map(c => (widths[c.key] || c.w) + 'px').join(' ');
  const allSel = rows.length > 0 && rows.every(r => sel.includes(r.a.id));

  return <div className={'lp-page lp-page-full rg' + (dense ? ' dense' : '')}>
    <SectionHead mono={ro ? 'Staff · view only' : staff ? 'All customers' : lpCust(user.customerId).name} title={ro ? 'Reports' : 'Asset register'} sub={`${rows.length} of ${scope.length} assets · ${vcols.length} columns · click a header to sort, shift-click to add a sort level`}
      right={<div className="lp-menu-w"><Btn kind="primary" icon="down" className="rg-popbtn" onClick={() => setPanel(panel === 'export' ? null : 'export')}>Export{sel.length ? ` ${sel.length} selected` : ''}</Btn>
        {panel === 'export' && <div className="lp-menu rg-pop">
          <div className="rg-pop-note">{exportRows.length} rows · current columns, filters &amp; sort order</div>
          <button onClick={() => doExport('pdf')}><b>PDF</b><small>Landscape A4, print-ready</small></button>
          <button onClick={() => doExport('xlsx')}><b>Excel (.xlsx)</b><small>With header filters</small></button>
          <button onClick={() => doExport('csv')}><b>CSV (.csv)</b><small>For other systems</small></button>
        </div>}</div>} />

    <div className="rg-quick">
      {[['all', 'All'], ['attn', 'Needs attention'], ['ok', 'In date'], ['due', 'Due ≤ 30d'], ['overdue', 'Overdue'], ['oos', 'Out of service'], ['nolocation', 'No location']].map(([k, l]) =>
        <button key={k} className={'rg-chip' + (quick === k ? ' on' : '') + (k !== 'all' && k !== 'attn' && k !== 'nolocation' ? ' st-' + k : '')} onClick={() => setQuick(k)}>{l}<em>{quickCounts(k)}</em></button>)}
    </div>

    <div className="rg-bar">
      <div className="lp-search"><Ico n="search" /><input placeholder="Search every column…" value={q} onChange={e => setQ(e.target.value)} />{q && <button className="lp-x" style={{ width: 26, height: 26 }} onClick={() => setQ('')}><Ico n="x" s={12} /></button>}</div>
      {staff && <select className="lp-in lp-sel" value={custF} onChange={e => setCustF(e.target.value)}><option value="all">All {ro ? 'my ' : ''}customers ({s.assets.filter(a => myCusts.includes(a.customerId)).length})</option>{LP_CUSTOMERS.filter(c => myCusts.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name} ({s.assets.filter(a => a.customerId === c.id).length})</option>)}</select>}
      <div className="lp-menu-w"><Btn icon="cols" className="rg-popbtn" onClick={() => setPanel(panel === 'cols' ? null : 'cols')}>Columns <span className="rg-badge">{vcols.length}</span></Btn>
        {panel === 'cols' && <ColumnChooser cols={cols} vis={vis} setVis={setVis} onAddAttr={ro ? null : () => { setPanel(null); setAddAttr(true); }} onReset={() => { setVis(LP_REG_DEFAULT_VIS.filter(k => cols.some(c => c.key === k))); setWidths({}); }} />}</div>
      <Btn icon="list" onClick={() => setDense(!dense)} title="Row density">{dense ? 'Comfortable' : 'Compact'}</Btn>
    </div>

    {(activeFilters.length > 0 || sort.length > 0 || sel.length > 0) && <div className="rg-state">
      {sort.length > 0 && <span className="rg-st"><Ico n="sort" s={13} />Sorted by {sort.map((p, i) => <b key={p.key}>{i > 0 && ', then '}{cols.find(c => c.key === p.key)?.label} {p.dir === 1 ? '↑' : '↓'}</b>)}<button onClick={() => setSort([])} aria-label="Clear sort"><Ico n="x" s={11} /></button></span>}
      {activeFilters.map(([k, f]) => { const c = cols.find(x => x.key === k); if (!c) return null; const d = f.values ? f.values.map(v => v || '(blank)').join(', ') : f.text ? `contains “${f.text}”` : f.from || f.to ? `${f.from ? lpFmt(f.from) : '…'} – ${f.to ? lpFmt(f.to) : '…'}` : `${f.min ?? '…'} – ${f.max ?? '…'}`;
        return <span key={k} className="rg-st f"><Ico n="filter" s={12} /><b>{c.label}:</b> <span className="rg-st-v">{d}</span><button onClick={() => setFilters({ ...filters, [k]: null })} aria-label="Remove filter"><Ico n="x" s={11} /></button></span>; })}
      {(activeFilters.length > 0 || q || quick !== 'all') && <button className="lp-link" onClick={clearAll}>Clear all filters</button>}
      {sel.length > 0 && !ro && <span className="rg-selbar"><b>{sel.length} selected</b>
        {(() => { const cs = [...new Set(sel.map(id => s.assets.find(a => a.id === id)?.customerId))]; return cs.length === 1 ? <LocMoveSelect customerId={cs[0]} onChange={v => { act.moveAssets(sel, v); }} placeholder="Move to location…" /> : <span className="lp-muted" style={{ fontSize: 12.5 }}>Select one customer’s assets to move</span>; })()}
        {(role === 'admin' || role === 'inspector') && <Btn size="sm" icon="list" onClick={() => act.queueAdd(sel)}>Add to queue</Btn>}
        <Btn size="sm" icon="stop" className="lp-btn-dangerline" onClick={() => setQz(true)}>Quarantine</Btn>
        <button className="lp-link" onClick={() => setSel([])}>Clear</button></span>}
    {qz && <QuarantineDialog assets={s.assets.filter(a => sel.includes(a.id))} onClose={() => setQz(false)} onDone={() => setSel([])} />}
    </div>}

    <div className="rg-wrap">
      <div className="rg-grid" style={{ '--cols': gw }}>
        <div className="rg-row rg-head">
          <span className="rg-cb"><input type="checkbox" checked={allSel} onChange={e => setSel(e.target.checked ? rows.map(r => r.a.id) : [])} aria-label="Select all" /></span>
          {vcols.map((c, i) => { const so = sort.findIndex(p => p.key === c.key); const f = filters[c.key];
            return <div key={c.key} className={'rg-th' + (c.num ? ' num' : '') + (dragCol === c.key ? ' dragging' : '') + (i === 0 ? ' sticky' : '')} draggable onDragStart={() => setDragCol(c.key)} onDragOver={e => e.preventDefault()} onDrop={() => dropCol(c.key)} onDragEnd={() => setDragCol(null)}>
              <button className="rg-th-l" onClick={e => clickSort(e, c.key)} title={c.custom ? 'Custom attribute · ' + c.custom : c.group}>
                <span>{c.label}</span>
                {so >= 0 && <span className="rg-sort">{sort[so].dir === 1 ? '↑' : '↓'}{sort.length > 1 && <sub>{so + 1}</sub>}</span>}
              </button>
              <button className={'rg-fbtn rg-popbtn' + (f ? ' on' : '')} onClick={() => setPanel(panel?.filter === c.key ? null : { filter: c.key })} aria-label={'Filter ' + c.label}><Ico n="filter" s={12} /></button>
              {panel?.filter === c.key && <ColumnFilter c={c} rows={rowsAll} value={f} onChange={v => setFilters({ ...filters, [c.key]: v })} onSort={dir => setSort([{ key: c.key, dir }])} onHide={() => { setVis(vis.filter(k => k !== c.key)); setPanel(null); }} />}
              <span className="rg-rz" onMouseDown={e => startResize(e, c.key)} />
            </div>; })}
        </div>
        {rows.map(r => <div key={r.a.id} className={'rg-row' + (sel.includes(r.a.id) ? ' sel' : '')}>
          <span className="rg-cb"><input type="checkbox" checked={sel.includes(r.a.id)} onChange={e => setSel(e.target.checked ? [...sel, r.a.id] : sel.filter(x => x !== r.a.id))} aria-label={'Select ' + r.a.id} /></span>
          {vcols.map((c, i) => { const v = r.v[c.key]; const isEd = edit && edit.id === r.a.id && edit.key === c.key;
            let body;
            if (isEd) body = c.key === 'location' ? <LocMoveSelect customerId={r.a.customerId} value={r.a.locationId || '__none'} onChange={nv => { act.moveAssets([r.a.id], nv); setEdit(null); }} className="rg-ed" />
              : c.attr?.type === 'select' ? <select autoFocus className="rg-ed" defaultValue={v} onChange={e => { act.setAssetField(r.a.id, c.key, e.target.value); setEdit(null); }} onBlur={() => setEdit(null)}><option value="">—</option>{c.attr.options.map(o => <option key={o}>{o}</option>)}</select>
              : <input autoFocus className="rg-ed" type={c.date ? 'date' : c.num && c.attr ? 'number' : 'text'} defaultValue={v} onBlur={e => { if (String(e.target.value) !== String(v ?? '')) { act.setAssetField(r.a.id, c.key, c.attr?.type === 'number' && e.target.value !== '' ? +e.target.value : e.target.value); toast('Saved'); } setEdit(null); }} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setEdit(null); }} />;
            else if (c.key === 'id') body = <button className="rg-link" onClick={() => go('asset', r.a.id)}><Mono>{v}</Mono></button>;
            else if (c.status) body = <StatusPill st={r.st} />;
            else if (c.key === 'location') body = v ? <span className="rg-loc" title={v}>{v}</span> : <span className="rg-none">Unallocated</span>;
            else if (c.key === 'days' && v !== '') body = <span className={v < 0 ? 'rg-neg' : v <= 30 ? 'rg-warn' : ''}>{v}</span>;
            else body = <span className={c.mono ? 'lp-mono' : ''}>{lpRegFmt(c, v)}</span>;
            const editable = !ro && (c.edit || c.key === 'location') && !isEd;
            return <div key={c.key} className={'rg-td' + (c.num ? ' num' : '') + (editable ? ' ed' : '') + (isEd ? ' editing' : '') + (i === 0 ? ' sticky' : '')} onDoubleClick={() => editable && setEdit({ id: r.a.id, key: c.key })} title={editable ? 'Double-click to edit' : undefined}>{body}</div>; })}
        </div>)}
        {!rows.length && <div className="rg-empty">No assets match. <button className="lp-link" onClick={clearAll}>Clear filters</button></div>}
      </div>
    </div>
    <div className="rg-foot"><span>{rows.length} rows</span><span className="lp-muted">{ro ? '' : 'Double-click a highlighted cell to edit · '}drag headers to reorder · drag a header edge to resize · view is remembered</span></div>

    {addAttr && <AddAttrDialog staff={staff} onClose={() => setAddAttr(false)} onAdded={k => setVis(v => [...v, 'attr.' + k])} />}
    {printing && ReactDOM.createPortal(<RegisterPrint cols={vcols} rows={exportRows} title={fileName} filters={[q && `Search “${q}”`, quick !== 'all' && quick, ...activeFilters.map(([k]) => cols.find(c => c.key === k)?.label)].filter(Boolean)} />, document.body)}
  </div>;
}

function ColumnChooser({ cols, vis, setVis, onAddAttr, onReset }) {
  const [q, setQ] = React.useState('');
  const groups = [...new Set(cols.map(c => c.group))];
  return <div className="lp-menu rg-pop rg-cols">
    <div className="rg-cols-h"><input className="lp-in" placeholder="Find a column" value={q} onChange={e => setQ(e.target.value)} autoFocus /></div>
    <div className="rg-cols-b">{groups.map(g => { const gc = cols.filter(c => c.group === g && c.label.toLowerCase().includes(q.toLowerCase())); if (!gc.length) return null;
      return <div key={g}><div className="lp-eyebrow">{g}{g === 'Attributes' && <span className="rg-nocert"> · not on certificate</span>}</div>
        {gc.map(c => <label key={c.key} className="rg-colopt"><input type="checkbox" disabled={c.lock} checked={vis.includes(c.key)} onChange={e => setVis(e.target.checked ? [...vis, c.key] : vis.filter(k => k !== c.key))} /><span>{c.label}</span>{c.custom && <Tag>{c.custom}</Tag>}</label>)}</div>; })}</div>
    <div className="rg-cols-f"><button className="lp-link" onClick={() => setVis(cols.map(c => c.key))}>Show all</button><button className="lp-link" onClick={onReset}>Reset</button><span style={{ flex: 1 }} />{onAddAttr && <Btn size="sm" icon="plus" onClick={onAddAttr}>New attribute</Btn>}</div>
  </div>;
}

function ColumnFilter({ c, rows, value, onChange, onSort, onHide }) {
  const distinct = [...new Set(rows.map(r => String(r.v[c.key] ?? '')))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const useList = !c.date && !c.num && distinct.length <= 14;
  const [txt, setTxt] = React.useState(value?.text || '');
  const cur = value?.values || distinct;
  return <div className="lp-menu rg-pop rg-filter" onClick={e => e.stopPropagation()}>
    <div className="rg-f-sort"><button onClick={() => onSort(1)}><Ico n="sort" s={12} />Sort A → Z</button><button onClick={() => onSort(-1)}><Ico n="sort" s={12} />Sort Z → A</button></div>
    {useList ? <div className="rg-f-list">
      <label className="rg-colopt all"><input type="checkbox" checked={cur.length === distinct.length} onChange={e => onChange(e.target.checked ? null : { values: [] })} /><span>Select all</span></label>
      {distinct.map(v => <label key={v} className="rg-colopt"><input type="checkbox" checked={cur.includes(v)} onChange={e => { const n = e.target.checked ? [...cur, v] : cur.filter(x => x !== v); onChange(n.length === distinct.length ? null : { values: n }); }} /><span>{v ? lpRegFmt(c, v) : <i className="lp-muted">(blank)</i>}</span><em>{rows.filter(r => String(r.v[c.key] ?? '') === v).length}</em></label>)}
    </div> : c.date ? <div className="rg-f-range"><Field label="From"><input className="lp-in" type="date" value={value?.from || ''} onChange={e => onChange({ ...value, from: e.target.value })} /></Field><Field label="To"><input className="lp-in" type="date" value={value?.to || ''} onChange={e => onChange({ ...value, to: e.target.value })} /></Field></div>
      : c.num ? <div className="rg-f-range"><Field label="Min"><input className="lp-in" type="number" value={value?.min ?? ''} onChange={e => onChange({ ...value, min: e.target.value === '' ? null : +e.target.value })} /></Field><Field label="Max"><input className="lp-in" type="number" value={value?.max ?? ''} onChange={e => onChange({ ...value, max: e.target.value === '' ? null : +e.target.value })} /></Field></div>
      : <Field label="Contains"><input className="lp-in" autoFocus value={txt} onChange={e => { setTxt(e.target.value); onChange(e.target.value ? { text: e.target.value } : null); }} /></Field>}
    <div className="rg-cols-f">{value && <button className="lp-link" onClick={() => onChange(null)}>Clear filter</button>}<span style={{ flex: 1 }} />{!c.lock && <button className="lp-link" onClick={onHide}>Hide column</button>}</div>
  </div>;
}

function AddAttrDialog({ staff, onClose, onAdded }) {
  const { s, user, act } = useLP();
  const [label, setLabel] = React.useState(''); const [type, setType] = React.useState('text'); const [opts, setOpts] = React.useState('');
  const [scope, setScope] = React.useState(staff ? 'all' : user.customerId);
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'attr';
  const exists = s.attrDefs.some(d => d.key === key);
  return <Modal title="New attribute" sub="Extra information kept against each asset — never printed on certificates" onClose={onClose} width={480}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!label || exists} onClick={() => { act.addAttrDef({ key, label, type, options: type === 'select' ? opts.split(',').map(x => x.trim()).filter(Boolean) : undefined, customerId: scope === 'all' ? null : scope }); onAdded(key); onClose(); }}>Add column</Btn></>}>
    <div className="lp-stack">
      <Field label="Name" hint={exists ? 'An attribute with this name already exists' : null}><input className="lp-in" autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Ownership, Insurance ref, Colour code" /></Field>
      <Field label="Type"><Seg value={type} onChange={setType} options={[{ v: 'text', l: 'Text' }, { v: 'number', l: 'Number' }, { v: 'date', l: 'Date' }, { v: 'select', l: 'Pick list' }]} /></Field>
      {type === 'select' && <Field label="Options" hint="Separate with commas"><input className="lp-in" value={opts} onChange={e => setOpts(e.target.value)} placeholder="Owned, Hired, Leased" /></Field>}
      {staff && <Field label="Available to"><select className="lp-in" value={scope} onChange={e => setScope(e.target.value)}><option value="all">All customers</option>{LP_CUSTOMERS.map(c => <option key={c.id} value={c.id}>{c.name} only</option>)}</select></Field>}
    </div>
  </Modal>;
}

function RegisterPrint({ cols, rows, title, filters }) {
  return <div className="pr-sheet">
    <div className="pr-h"><img src="assets/larkin-logo-a.jpg" alt="" /><div><h1>{title}</h1><p>{rows.length} assets · printed {lpFmt(LP_TODAY)}{filters.length ? ' · filtered: ' + filters.join(', ') : ''}</p></div></div>
    <table><thead><tr>{cols.map(c => <th key={c.key}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.a.id}>{cols.map(c => <td key={c.key} className={c.num ? 'num' : ''}>{lpRegFmt(c, r.v[c.key])}</td>)}</tr>)}</tbody></table>
    <div className="pr-f">{LP_COMPANY.footer}</div>
  </div>;
}

Object.assign(window, { RegisterView });
