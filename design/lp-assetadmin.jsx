// ───────────────────────────────────────────────────────────
// Asset photos, Add-asset (rapid batch), Excel/CSV import/export
// ───────────────────────────────────────────────────────────
const LP_ASSET_COLS = [
  ['id', 'Asset ID'], ['description', 'Description'], ['type', 'Inspection type code'], ['customer', 'Customer'], ['site', 'Site'],
  ['make', 'Make'], ['model', 'Model'], ['serial', 'Serial No'], ['ref', 'Asset ID Ref'], ['swl', 'SWL'], ['manuf', 'Date of manufacture'],
  ['hours', 'Hours'], ['tag', 'NFC tag UID'], ['last', 'Last ROTE'], ['next', 'Next due'], ['status', 'Status'],
];

function AssetPhoto({ a, size = 48, className = '' }) {
  const t = lpType(a.typeId);
  const short = (t?.name || '').split(/[ /&—]/)[0];
  if (a.photo) return <span className={'ap ' + className} style={{ width: size, height: size, backgroundImage: `url(${a.photo})` }} role="img" aria-label={a.description} />;
  return <span className={'ap ap-ph ' + className} style={{ width: size, height: size }} title="No photo yet">{size >= 64 ? <><Ico n="cam" s={size >= 120 ? 22 : 16} /><small>{short}</small></> : <Ico n="cam" s={14} />}</span>;
}

function lpNextAssetId(assets, offset = 0) {
  const n = Math.max(...assets.map(a => parseInt(a.id.replace(/\D/g, ''), 10) || 0)) + 1 + offset;
  return 'LES-' + String(n).padStart(4, '0');
}
function lpRandTag() { return '04:' + Array.from({ length: 6 }, () => Math.floor(Math.random() * 256).toString(16).toUpperCase().padStart(2, '0')).join(':'); }

// ── Add asset — photo first, then "save & add another" keeps everything but serial
function AddAssetDialog({ onClose, presetCustomer }) {
  const { s, act, role } = useLP();
  const roteTypes = s.types.filter(t => t.status === 'live');
  const blank = { photo: null, categoryId: null, typeId: 't-leea', customerId: presetCustomer || 'c-lar', siteId: '', locationId: null, description: '', make: '', model: '', swl: '', manuf: '', ref: '', serial: '', hours: '' };
  const [f, setF] = React.useState(blank);
  const [batch, setBatch] = React.useState([]);
  const [keepPhoto, setKeepPhoto] = React.useState(true);
  const [flash, setFlash] = React.useState(false);
  const camRef = React.useRef(); const serialRef = React.useRef();
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const sites = LP_SITES.filter(x => x.customerId === f.customerId);
  React.useEffect(() => { if (!sites.some(x => x.id === f.siteId)) set('siteId', sites[0]?.id || ''); if (f.locationId && s.locations.find(l => l.id === f.locationId)?.customerId !== f.customerId) set('locationId', null); }, [f.customerId]);
  const dupe = f.serial && (s.assets.some(a => a.serial.toLowerCase() === f.serial.toLowerCase()) || batch.some(b => b.serial.toLowerCase() === f.serial.toLowerCase()));
  const ok = f.photo && f.categoryId && f.description && f.serial && f.swl && !dupe;
  const nextId = lpNextAssetId(s.assets, batch.length);

  const save = (another) => {
    const rec = { ...f, id: nextId, tag: lpRandTag(), last: null, attrs: {} };
    act.addAssets([rec], 'manual');
    setBatch(b => [...b, rec]);
    if (another) {
      setF(p => ({ ...p, serial: '', ref: '', hours: '', photo: keepPhoto ? p.photo : null }));
      setFlash(true); setTimeout(() => setFlash(false), 700);
      setTimeout(() => (keepPhoto ? serialRef.current?.focus() : camRef.current?.click()), 50);
    } else onClose();
  };
  const takePhoto = (file) => file && set('photo', URL.createObjectURL(file));

  return <Modal title={batch.length ? `Add asset · item ${batch.length + 1}` : 'Add asset'} sub={batch.length ? `${batch.length} added this session — details carried over, enter the next serial number` : 'Start with a photo of the equipment and its ID plate'} onClose={onClose} width={720} className="aa-modal"
    foot={<><span className="aa-id">Will be created as <Mono>{nextId}</Mono></span><Btn onClick={onClose}>{batch.length ? 'Done' : 'Cancel'}</Btn><Btn disabled={!ok} onClick={() => save(false)}>Save</Btn><Btn kind="primary" icon="plus" disabled={!ok} onClick={() => save(true)}>Save &amp; add another</Btn></>}>
    <div className={'aa' + (flash ? ' flash' : '')}>
      <div className="aa-photo">
        <button type="button" className={'aa-shot' + (f.photo ? ' has' : '')} style={f.photo ? { backgroundImage: `url(${f.photo})` } : null} onClick={() => camRef.current.click()}>
          {!f.photo && <><span className="aa-shot-ic"><Ico n="cam" s={30} /></span><b>Take photo</b><small>Required · whole item, ID plate visible</small></>}
          {f.photo && <span className="aa-retake"><Ico n="cam" s={14} />Retake</span>}
        </button>
        <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={e => { takePhoto(e.target.files[0]); e.target.value = ''; setTimeout(() => serialRef.current?.focus(), 50); }} />
        {batch.length > 0 && <label className="lp-check aa-keep"><input type="checkbox" checked={keepPhoto} onChange={e => setKeepPhoto(e.target.checked)} />Reuse photo for next item (identical items)</label>}
        {batch.length > 0 && <div className="aa-batch"><div className="lp-eyebrow">Added this session</div>{batch.slice().reverse().map(b => <div key={b.id}><AssetPhoto a={b} size={28} /><Mono>{b.id}</Mono><span>{b.serial}</span><Ico n="check" s={13} /></div>)}</div>}
      </div>

      <div className="aa-form">
        <div className={'aa-serial' + (batch.length ? ' hot' : '')}>
          <Field label="Serial number *" hint={dupe ? null : batch.length ? 'Everything else is carried over from the previous item' : null}>
            <input ref={serialRef} className="lp-in lp-mono aa-serial-in" value={f.serial} onChange={e => set('serial', e.target.value)} placeholder="Scan or type" onKeyDown={e => { if (e.key === 'Enter' && ok) save(true); }} autoFocus={batch.length > 0} />
          </Field>
          {dupe && <span className="lp-err" style={{ fontSize: 13 }}>Serial already exists in the register</span>}
        </div>
        <div className="aa-grid">
          <div className="lp-field wide"><span className="lp-field-l">Category *</span><CatPicker value={f.categoryId} onChange={v => setF(p => ({ ...p, categoryId: v, typeId: lpCatType(s, v) || p.typeId, description: p.description || (v ? lpCatName(s, v) : '') }))} /><span className="lp-field-h">SiteCert list. Sets the inspection type and any meter readings</span></div>
          <Field label="Inspection type *" wide><select className="lp-in" value={f.typeId} onChange={e => set('typeId', e.target.value)}>{['rote', 'proof', 'maint'].map(k => <optgroup key={k} label={{ rote: 'Thorough examination', proof: 'Test certificate', maint: 'Maintenance' }[k]}>{roteTypes.filter(t => t.kind === k).map(t => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}</optgroup>)}</select></Field>
          <Field label="Description *" wide><input className="lp-in" value={f.description} onChange={e => set('description', e.target.value)} placeholder="e.g. Webbing Sling, Violet, 2Mtr ewl" /></Field>
          <Field label="Customer"><select className="lp-in" value={f.customerId} onChange={e => set('customerId', e.target.value)}>{LP_CUSTOMERS.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Site"><select className="lp-in" value={f.siteId} onChange={e => set('siteId', e.target.value)}>{sites.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Location (system only)" wide hint="Not printed on the certificate"><LocMoveSelect customerId={f.customerId} value={f.locationId || '__none'} onChange={v => set('locationId', v)} /></Field>
          <Field label="Make"><input className="lp-in" value={f.make} onChange={e => set('make', e.target.value)} /></Field>
          <Field label="Model"><input className="lp-in" value={f.model} onChange={e => set('model', e.target.value)} /></Field>
          <Field label="SWL *"><input className="lp-in" value={f.swl} onChange={e => set('swl', e.target.value)} placeholder="1000kg" /></Field>
          <Field label="Date of manufacture"><input className="lp-in" value={f.manuf} onChange={e => set('manuf', e.target.value)} placeholder="2025" /></Field>
          <Field label="Asset ID ref (customer’s)"><input className="lp-in" value={f.ref} onChange={e => set('ref', e.target.value)} /></Field>
          {(lpTypeS(s, f.typeId)?.meters || []).length > 0 && <Field label={`Current ${lpTypeS(s, f.typeId).meters.map(m => m.label.toLowerCase()).join(' / ')}`}><input className="lp-in" value={f.hours} onChange={e => set('hours', e.target.value)} /></Field>}
        </div>
      </div>
    </div>
  </Modal>;
}

// ── Export ────────────────────────────────────────────────────
function lpAssetRows(s, assets) {
  return assets.map(a => { const st = lpAssetStatus(s, a); const t = lpType(a.typeId);
    return { id: a.id, description: a.description, type: t?.code, customer: lpCust(a.customerId)?.name, site: lpSite(a.siteId)?.name, make: a.make || '', model: a.model || '', serial: a.serial, ref: a.ref || '', swl: a.swl, manuf: a.manuf || '', hours: a.hours || '', tag: a.tag, last: lpFmt(st.last?.date), next: lpFmt(st.next), status: st.label }; });
}
function lpExportAssets(s, assets, fmt, name = 'Larkin asset register') {
  const rows = lpAssetRows(s, assets);
  const header = LP_ASSET_COLS.map(c => c[1]);
  const aoa = [header, ...rows.map(r => LP_ASSET_COLS.map(c => r[c[0]] ?? ''))];
  if (fmt === 'xlsx' && window.XLSX) {
    const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = header.map((h, i) => ({ wch: i === 1 ? 34 : 16 }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Assets'); XLSX.writeFile(wb, name + '.xlsx');
  } else lpDownload(name + '.csv', aoa.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));
}
function lpTemplate(fmt) {
  const cols = LP_ASSET_COLS.filter(c => !['id', 'tag', 'last', 'next', 'status'].includes(c[0])).map(c => c[1]);
  const ex = ['Webbing Sling, Violet, 2Mtr ewl', 'LEEA ROTE', 'Orsted', 'WODS', 'SpanSet', '', 'WS1-2M-1001', '', '1000kg', '2026', ''];
  if (fmt === 'xlsx' && window.XLSX) { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols, ex]), 'Assets'); XLSX.writeFile(wb, 'Larkin asset import template.xlsx'); }
  else lpDownload('Larkin asset import template.csv', [cols, ex].map(r => r.map(c => `"${c}"`).join(',')).join('\n'));
}

function ExportMenu({ assets, label = 'Export' }) {
  const { s, toast } = useLP(); const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (!open) return; const c = () => setOpen(false); setTimeout(() => window.addEventListener('click', c), 0); return () => window.removeEventListener('click', c); }, [open]);
  const go = (fmt) => { lpExportAssets(s, assets, fmt); toast(`Exported ${assets.length} assets (.${fmt})`); };
  return <div className="lp-menu-w"><Btn icon="down" onClick={() => setOpen(!open)}>{label}</Btn>
    {open && <div className="lp-menu"><button onClick={() => go('xlsx')}><b>Excel (.xlsx)</b><small>{assets.length} assets, all columns</small></button><button onClick={() => go('csv')}><b>CSV (.csv)</b><small>For other systems</small></button></div>}
  </div>;
}

// ── Import ────────────────────────────────────────────────────
function ImportDialog({ onClose }) {
  const { s, act } = useLP(); const ref = React.useRef();
  const [rows, setRows] = React.useState(null); const [fname, setFname] = React.useState(''); const [err, setErr] = React.useState('');
  const norm = (h) => String(h).toLowerCase().replace(/[^a-z]/g, '');
  const map = Object.fromEntries(LP_ASSET_COLS.flatMap(([k, l]) => [[norm(l), k], [norm(k), k]]));
  Object.assign(map, { serialnumber: 'serial', serialno: 'serial', type: 'type', inspectiontype: 'type', safeworkingload: 'swl', wll: 'swl', manufacturer: 'make', yearofmanufacture: 'manuf' });

  const parse = async (file) => {
    setErr(''); setFname(file.name);
    try {
      let aoa;
      if (window.XLSX) { const buf = await file.arrayBuffer(); const wb = XLSX.read(buf, { type: 'array' }); aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }); }
      else { const txt = await file.text(); aoa = txt.split(/\r?\n/).filter(Boolean).map(l => l.split(',').map(c => c.replace(/^"|"$/g, ''))); }
      const [hdr, ...body] = aoa; const keys = hdr.map(h => map[norm(h)]);
      const seen = new Set(s.assets.map(a => a.serial.toLowerCase()));
      const out = body.filter(r => r.some(c => String(c).trim())).map((r, i) => {
        const o = {}; keys.forEach((k, j) => k && (o[k] = String(r[j] ?? '').trim()));
        const type = s.types.find(t => t.code.toLowerCase() === (o.type || '').toLowerCase() || t.name.toLowerCase() === (o.type || '').toLowerCase());
        const cust = LP_CUSTOMERS.find(c => c.name.toLowerCase() === (o.customer || '').toLowerCase());
        const site = LP_SITES.find(x => x.name.toLowerCase() === (o.site || '').toLowerCase() && (!cust || x.customerId === cust.id)) || LP_SITES.find(x => cust && x.customerId === cust.id);
        const existing = o.id && s.assets.find(a => a.id === o.id);
        const issues = [];
        if (!o.serial) issues.push('No serial');
        else if (!existing && seen.has(o.serial.toLowerCase())) issues.push('Duplicate serial');
        if (!o.description) issues.push('No description');
        if (!type) issues.push(o.type ? `Unknown type “${o.type}”` : 'No type');
        if (!cust) issues.push(o.customer ? `Unknown customer “${o.customer}”` : 'No customer');
        if (o.serial) seen.add(o.serial.toLowerCase());
        return { row: i + 2, o, typeId: type?.id, customerId: cust?.id, siteId: site?.id, existing, issues, include: !issues.length };
      });
      setRows(out);
    } catch (e) { setErr('Could not read that file. Use the template (.xlsx or .csv).'); }
  };
  const good = rows ? rows.filter(r => r.include && !r.issues.length) : [];
  const doImport = () => {
    const recs = good.map((r, i) => ({ id: r.existing ? r.o.id : null, description: r.o.description, typeId: r.typeId, customerId: r.customerId, siteId: r.siteId, make: r.o.make, model: r.o.model, serial: r.o.serial, ref: r.o.ref, swl: r.o.swl, manuf: r.o.manuf, hours: r.o.hours, tag: r.o.tag || lpRandTag(), photo: null }));
    act.addAssets(recs, 'import'); onClose();
  };

  return <Modal title="Import assets" sub="Excel (.xlsx, .xls) or CSV — one row per asset" onClose={onClose} width={rows ? 900 : 560}
    foot={rows ? <><button className="lp-link" onClick={() => setRows(null)}>Choose another file</button><span style={{ flex: 1 }} /><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!good.length} onClick={doImport}>Import {good.length} asset{good.length === 1 ? '' : 's'}</Btn></> : null}>
    {!rows ? <div className="lp-stack">
      <button className="lp-drop" onClick={() => ref.current.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.dataTransfer.files[0] && parse(e.dataTransfer.files[0]); }}><Ico n="up" s={26} /><b>Drop a spreadsheet or click to choose</b><small>.xlsx · .xls · .csv</small></button>
      <input ref={ref} type="file" hidden accept=".xlsx,.xls,.csv" onChange={e => e.target.files[0] && parse(e.target.files[0])} />
      {err && <p className="lp-err">{err}</p>}
      <div className="imp-help"><div><b>Required columns</b><span>Description · Inspection type code · Customer · Serial No · SWL</span></div><div><b>Optional</b><span>Site · Make · Model · Asset ID Ref · Date of manufacture · Hours · NFC tag UID</span></div><div><b>Updating existing assets</b><span>Include the Asset ID column (e.g. from an export) to update instead of create.</span></div></div>
      <div className="lp-row-gap"><span className="lp-muted" style={{ fontSize: 14 }}>Download template:</span><Btn size="sm" icon="down" onClick={() => lpTemplate('xlsx')}>Excel</Btn><Btn size="sm" icon="down" onClick={() => lpTemplate('csv')}>CSV</Btn></div>
      <p className="lp-muted" style={{ fontSize: 13 }}>Imported assets are flagged <b>needs photo</b> — take one at the next visit by tapping the tag.</p>
    </div> : <div className="lp-stack">
      <div className="imp-sum"><Ico n="doc" /><b>{fname}</b><span>{rows.length} rows</span><Tag tone="ok">{rows.filter(r => !r.issues.length && !r.existing).length} new</Tag>{rows.some(r => r.existing && !r.issues.length) && <Tag tone="info">{rows.filter(r => r.existing && !r.issues.length).length} updates</Tag>}{rows.some(r => r.issues.length) && <Tag tone="danger">{rows.filter(r => r.issues.length).length} with problems</Tag>}</div>
      <div className="imp-t"><div className="imp-tr imp-th"><span /><span>Row</span><span>Description</span><span>Type</span><span>Customer</span><span>Serial</span><span>SWL</span><span>Check</span></div>
        {rows.map((r, i) => <label key={i} className={'imp-tr' + (r.issues.length ? ' bad' : '')}>
          <span><input type="checkbox" disabled={!!r.issues.length} checked={r.include && !r.issues.length} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, include: e.target.checked } : x))} /></span>
          <span><Mono>{r.row}</Mono></span><span>{r.o.description || '—'}</span><span><Mono>{r.o.type}</Mono></span><span>{r.o.customer}</span><span><Mono>{r.o.serial}</Mono></span><span>{r.o.swl}</span>
          <span>{r.issues.length ? <span className="imp-bad">{r.issues.join(' · ')}</span> : r.existing ? <Tag tone="info">Update {r.o.id}</Tag> : <Tag tone="ok">New</Tag>}</span>
        </label>)}</div>
    </div>}
  </Modal>;
}

// Register toolbar for inspector + admin
function AssetRegisterBar() {
  const { s } = useLP(); const [dlg, setDlg] = React.useState(null);
  return <><div className="lp-row-gap">
    <ExportMenu assets={s.assets} />
    <Btn icon="up" onClick={() => setDlg('import')}>Import</Btn>
    <Btn kind="primary" icon="plus" onClick={() => setDlg('add')}>Add asset</Btn>
  </div>
  {dlg === 'add' && <AddAssetDialog onClose={() => setDlg(null)} />}
  {dlg === 'import' && <ImportDialog onClose={() => setDlg(null)} />}</>;
}

Object.assign(window, { AssetPhoto, AddAssetDialog, ImportDialog, ExportMenu, AssetRegisterBar, lpExportAssets, lpNextAssetId });
