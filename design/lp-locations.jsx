// ───────────────────────────────────────────────────────────
// LOCATIONS — per-customer tree of locations & sub-locations.
// Staff (admin / inspector) get an extra top level: every customer.
// Assets are dragged (or "Move to…") into any location.
// Locations are system-only: never printed on certificates.
// ───────────────────────────────────────────────────────────
function LocMoveSelect({ customerId, value, onChange, placeholder = 'Move to…', className = '' }) {
  const { s, user } = useLP(); const al = lpAllowedLocs(s, user, customerId); const flat = lpLocFlat(s.locations, customerId).filter(l => !al || al.includes(l.id));
  return <select className={'lp-in loc-move ' + className} value={value ?? ''} onChange={e => onChange(e.target.value === '__none' ? null : e.target.value)} onClick={e => e.stopPropagation()}>
    <option value="" disabled>{placeholder}</option>
    {!al && <option value="__none">— Unallocated —</option>}
    {flat.map(l => <option key={l.id} value={l.id}>{'\u00A0\u00A0'.repeat(l.depth) + (l.depth ? '└ ' : '') + l.name}</option>)}
  </select>;
}

function LocationPath({ locId, empty = 'Unallocated', short }) {
  const { s } = useLP(); const p = locId ? lpLocPath(s.locations, locId) : [];
  if (!p.length) return <span className="loc-path none">{empty}</span>;
  return <span className="loc-path" title={p.join(' › ')}><Ico n="pin" s={12} />{short && p.length > 2 ? ['…', ...p.slice(-2)].join(' › ') : p.join(' › ')}</span>;
}

function LocationsView({ go }) {
  const { s: s0, role, user, act, toast } = useLP();
  const staff = role !== 'customer';
  const allowed = lpAllowedLocs(s0, user, user.customerId);
  const L = allowed ? s0.locations.filter(l => allowed.includes(l.id)).map(l => allowed.includes(l.parentId) ? l : { ...l, parentId: null }) : s0.locations;
  const s = { ...s0, locations: L, assets: s0.assets.filter(a => lpCanSee(s0, user, a)) };
  const custs = staff ? LP_CUSTOMERS : [lpCust(user.customerId)];
  const [sel, setSel] = React.useState(() => localStorage.getItem('lp-loc-sel-' + role) || (staff ? 'c:c-leck' : 'c:' + user.customerId));
  React.useEffect(() => localStorage.setItem('lp-loc-sel-' + role, sel), [sel]);
  const [open, setOpen] = React.useState(() => new Set(['c:c-leck', 'c:' + (user.customerId || ''), 'l-leck-iron', 'l-leck-stores']));
  const [deep, setDeep] = React.useState(true);
  const [picked, setPicked] = React.useState([]);
  const [over, setOver] = React.useState(null);
  const [editing, setEditing] = React.useState(null);
  const [adding, setAdding] = React.useState(null); // {cid, parentId}
  const [nm, setNm] = React.useState('');
  const [q, setQ] = React.useState('');

  const [kind, key] = [sel.slice(0, 1), sel.slice(2)];
  const selLoc = kind === 'l' ? s.locations.find(l => l.id === key) : null;
  const cid = kind === 'l' ? selLoc?.customerId : key;
  React.useEffect(() => { if (kind === 'l' && !selLoc) setSel('c:' + (staff ? 'c-leck' : user.customerId)); }, [selLoc]);
  React.useEffect(() => setPicked([]), [sel]);

  const custAssets = (c) => s.assets.filter(a => a.customerId === c);
  const countIn = (locId) => { const ids = lpLocDescIds(s.locations, locId); return s.assets.filter(a => ids.includes(a.locationId)).length; };
  const unalloc = (c) => custAssets(c).filter(a => !a.locationId || !s.locations.some(l => l.id === a.locationId));

  let list = [];
  if (kind === 'c') list = custAssets(key);
  else if (kind === 'u') list = unalloc(key);
  else if (selLoc) { const ids = deep ? lpLocDescIds(s.locations, selLoc.id) : [selLoc.id]; list = s.assets.filter(a => ids.includes(a.locationId)); }
  if (q) list = list.filter(a => (a.description + a.id + a.serial + (a.ref || '')).toLowerCase().includes(q.toLowerCase()));
  const children = s.locations.filter(l => l.customerId === cid && l.parentId === (selLoc ? selLoc.id : null));

  const toggle = (k) => setOpen(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const expandTo = (locId) => setOpen(o => { const n = new Set(o); let l = s.locations.find(x => x.id === locId); while (l) { n.add(l.id); n.add('c:' + l.customerId); l = s.locations.find(x => x.id === l.parentId); } return n; });

  // drag & drop
  const onDragAsset = (e, id) => { const ids = picked.includes(id) ? picked : [id]; e.dataTransfer.setData('text/plain', 'asset:' + ids.join(',')); e.dataTransfer.effectAllowed = 'move'; };
  const onDragLoc = (e, id) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', 'loc:' + id); };
  const dropOn = (target, targetCust) => (e) => {
    e.preventDefault(); e.stopPropagation(); setOver(null);
    const d = e.dataTransfer.getData('text/plain'); if (!d) return;
    if (d.startsWith('asset:')) {
      const ids = d.slice(6).split(','); const wrong = ids.filter(id => s.assets.find(a => a.id === id)?.customerId !== targetCust);
      if (wrong.length) return toast('Assets can only move within their own customer');
      act.moveAssets(ids, target); setPicked([]); if (target) expandTo(target);
    } else if (d.startsWith('loc:')) {
      const id = d.slice(4); const l = s.locations.find(x => x.id === id);
      if (!l || l.customerId !== targetCust || id === target) return;
      if (target && lpLocDescIds(s.locations, id).includes(target)) return toast('Can’t move a location inside itself');
      act.moveLocation(id, target); toast(`“${l.name}” moved`);
    }
  };
  const dz = (k, target, targetCust) => ({ onDragOver: e => { e.preventDefault(); if (over !== k) setOver(k); }, onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => o === k ? null : o); }, onDrop: dropOn(target, targetCust) });

  const commitAdd = () => { if (nm.trim()) { const id = act.addLocation({ customerId: adding.cid, parentId: adding.parentId, name: nm.trim() }); if (adding.parentId) setOpen(o => new Set([...o, adding.parentId])); } setAdding(null); setNm(''); };
  const addRow = (depth) => <div className="loc-node adding" style={{ '--d': depth }}><span className="loc-tw" /><Ico n="folder" s={14} />
    <input autoFocus className="loc-in" value={nm} placeholder={adding.parentId ? 'Sub-location name' : 'Location name'} onChange={e => setNm(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commitAdd(); if (e.key === 'Escape') { setAdding(null); setNm(''); } }} onBlur={commitAdd} /></div>;

  const renderLocs = (c, parentId, depth) => {
    const kids = s.locations.filter(l => l.customerId === c && l.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name));
    return <>{kids.map(l => { const hasKids = s.locations.some(x => x.parentId === l.id); const isOpen = open.has(l.id); const k = 'l:' + l.id;
      return <React.Fragment key={l.id}>
        <div className={'loc-node' + (sel === k ? ' on' : '') + (over === k ? ' over' : '')} style={{ '--d': depth }} draggable={editing !== l.id} onDragStart={e => onDragLoc(e, l.id)} {...dz(k, l.id, c)} onClick={() => setSel(k)}>
          <button className={'loc-tw' + (isOpen ? ' open' : '')} onClick={e => { e.stopPropagation(); toggle(l.id); }} style={{ visibility: hasKids ? 'visible' : 'hidden' }} aria-label="Expand"><Ico n="chev" s={12} /></button>
          <Ico n="folder" s={14} />
          {editing === l.id ? <input autoFocus className="loc-in" defaultValue={l.name} onClick={e => e.stopPropagation()} onBlur={e => { e.target.value.trim() && act.renameLocation(l.id, e.target.value.trim()); setEditing(null); }} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setEditing(null); }} />
            : <span className="loc-name" onDoubleClick={e => { e.stopPropagation(); setEditing(l.id); }}>{l.name}</span>}
          <span className="loc-n">{countIn(l.id) || ''}</span>
          <span className="loc-acts" onClick={e => e.stopPropagation()}>
            <button title="Add sub-location" onClick={() => { setAdding({ cid: c, parentId: l.id }); setOpen(o => new Set([...o, l.id])); }}><Ico n="plus" s={12} /></button>
            <button title="Rename" onClick={() => setEditing(l.id)}><Ico n="pen" s={12} /></button>
            <button title="Delete" onClick={() => { if (confirm(`Delete “${l.name}”? Sub-locations and assets move up one level.`)) act.deleteLocation(l.id); }}><Ico n="x" s={12} /></button>
          </span>
        </div>
        {isOpen && renderLocs(c, l.id, depth + 1)}
        {adding && adding.parentId === l.id && addRow(depth + 1)}
      </React.Fragment>; })}</>;
  };

  const renderCustomer = (c) => {
    const base = staff ? 1 : 0; const isOpen = !staff || open.has('c:' + c.id); const k = 'c:' + c.id; const u = unalloc(c.id).length;
    return <div key={c.id} className="loc-cust">
      <div className={'loc-node cust' + (sel === k ? ' on' : '') + (over === k ? ' over' : '')} style={{ '--d': 0 }} onClick={() => { setSel(k); if (staff) setOpen(o => new Set([...o, k])); }} {...dz(k, null, c.id)} title="Drop a location here to make it top-level">
        {staff && <button className={'loc-tw' + (isOpen ? ' open' : '')} onClick={e => { e.stopPropagation(); toggle(k); }} aria-label="Expand"><Ico n="chev" s={12} /></button>}
        <Ico n={staff ? 'user' : 'home'} s={14} /><span className="loc-name">{staff ? c.name : 'All locations'}</span><span className="loc-n">{custAssets(c.id).length}</span>
        {!allowed && <span className="loc-acts" onClick={e => e.stopPropagation()}><button title="Add location" onClick={() => { setAdding({ cid: c.id, parentId: null }); setOpen(o => new Set([...o, k])); }}><Ico n="plus" s={12} /></button></span>}
      </div>
      {isOpen && <>
        {renderLocs(c.id, null, base)}
        {adding && adding.cid === c.id && !adding.parentId && addRow(base)}
        <div className={'loc-node unal' + (sel === 'u:' + c.id ? ' on' : '') + (over === 'u:' + c.id ? ' over' : '')} style={{ '--d': base }} onClick={() => setSel('u:' + c.id)} {...dz('u:' + c.id, null, c.id)}>
          <span className="loc-tw" /><Ico n="warn" s={14} /><span className="loc-name">Unallocated</span><span className={'loc-n' + (u ? ' warn' : '')}>{u || ''}</span>
        </div>
      </>}
    </div>;
  };

  const title = kind === 'l' ? selLoc?.name : kind === 'u' ? 'Unallocated' : staff ? lpCust(key)?.name : 'All locations';
  const crumbs = kind === 'l' && selLoc ? [lpCust(cid).name, ...lpLocPath(s.locations, selLoc.id)] : [lpCust(cid)?.name];
  const allPicked = list.length > 0 && list.every(a => picked.includes(a.id));

  return <div className="lp-page lp-page-wide">
    <SectionHead mono={staff ? 'All customers' : lpCust(user.customerId).name} title="Locations" sub="Organise equipment into locations and sub-locations. Drag assets onto the tree to move them."
      right={(!allowed || selLoc) && <Btn kind="primary" icon="plus" onClick={() => setAdding({ cid, parentId: selLoc ? selLoc.id : null })}>{selLoc ? 'Add sub-location' : 'Add location'}</Btn>} />
    <div className="lp-callout info loc-note"><Ico n="lock" />{allowed ? `You have access to ${user.access.find(x => x.customerId === user.customerId).locations.length} selected location(s) and everything inside them. ` : ''}Locations are for your records only. They never appear on certificates or the public tag page.</div>

    <div className="loc">
      <aside className="loc-tree" onDragEnd={() => setOver(null)}>
        <div className="loc-tree-h"><span className="lp-eyebrow" style={{ margin: 0 }}>{staff ? 'Customers › Locations' : 'Locations'}</span>
          {staff && <button className="lp-link" onClick={() => setOpen(new Set())}>Collapse</button>}</div>
        <div className="loc-tree-b">{custs.map(renderCustomer)}</div>
        <div className="loc-tree-f"><Ico n="move" s={13} />Drag folders to re-nest · double-click to rename</div>
      </aside>

      <section className="loc-main">
        <div className="loc-mh">
          <div><div className="loc-crumbs">{crumbs.map((c, i) => <span key={i}>{c}</span>)}</div><h3>{title}</h3></div>
          {kind === 'l' && <label className="lp-check loc-deep"><input type="checkbox" checked={deep} onChange={e => setDeep(e.target.checked)} />Include sub-locations</label>}
        </div>

        {kind !== 'u' && (children.length > 0 || kind === 'l') && <div className="loc-kids">
          {children.map(l => <button key={l.id} className={'loc-kid' + (over === 'k:' + l.id ? ' over' : '')} onClick={() => { setSel('l:' + l.id); expandTo(l.id); }} {...dz('k:' + l.id, l.id, cid)}>
            <Ico n="folder" s={16} /><span><b>{l.name}</b><small>{countIn(l.id)} asset{countIn(l.id) === 1 ? '' : 's'}{s.locations.some(x => x.parentId === l.id) ? ' · ' + s.locations.filter(x => x.parentId === l.id).length + ' sub' : ''}</small></span></button>)}
          <button className="loc-kid add" onClick={() => setAdding({ cid, parentId: selLoc ? selLoc.id : null })}><Ico n="plus" s={16} /><span><b>{selLoc ? 'Sub-location' : 'Location'}</b><small>Add here</small></span></button>
        </div>}

        <div className="lp-toolbar">
          <div className="lp-search"><Ico n="search" /><input placeholder="Search in this location" value={q} onChange={e => setQ(e.target.value)} /></div>
          {picked.length > 0 ? <div className="lp-bulk"><span>{picked.length} selected</span><LocMoveSelect customerId={cid} onChange={v => { act.moveAssets(picked, v); setPicked([]); }} placeholder={`Move ${picked.length} to…`} /><button className="lp-link" onClick={() => setPicked([])}>Clear</button></div>
            : <span className="lp-muted loc-hint">{list.length} asset{list.length === 1 ? '' : 's'}</span>}
        </div>

        <div className="loc-list">
          {list.length > 0 && <div className="loc-row head"><input type="checkbox" checked={allPicked} onChange={e => setPicked(e.target.checked ? list.map(a => a.id) : [])} aria-label="Select all" /><span /><span>Equipment</span><span>Location</span><span>Status</span><span>Move to</span></div>}
          {list.map(a => { const st = lpAssetStatus(s, a);
            return <div key={a.id} className={'loc-row' + (picked.includes(a.id) ? ' picked' : '')} draggable onDragStart={e => onDragAsset(e, a.id)}>
              <input type="checkbox" checked={picked.includes(a.id)} onChange={e => setPicked(e.target.checked ? [...picked, a.id] : picked.filter(x => x !== a.id))} aria-label={'Select ' + a.id} />
              <span className="loc-grip"><Ico n="grip" s={16} /></span>
              <button className="loc-row-m" onClick={() => go('asset', a.id)}><AssetPhoto a={a} size={36} /><span><b>{a.description}</b><small><Mono>{a.id}</Mono> · {a.serial} · SWL {a.swl}</small></span></button>
              <span className="loc-row-l"><LocationPath locId={a.locationId} short /></span>
              <span><StatusPill st={st} /></span>
              <LocMoveSelect customerId={a.customerId} value={a.locationId || '__none'} onChange={v => act.moveAssets([a.id], v)} />
            </div>; })}
          {!list.length && <Empty>{kind === 'u' ? 'Every asset has a location.' : 'No equipment here yet — drag assets from another location onto this one in the tree.'}</Empty>}
        </div>
      </section>
    </div>
  </div>;
}

// Asset detail → Attributes tab: certificate fields vs. system-only fields
function AssetAttributes({ a }) {
  const { s, role, user, act, toast } = useLP();
  const staff = role !== 'customer';
  const defs = s.attrDefs.filter(d => !d.customerId || d.customerId === a.customerId);
  const save = (key, v, num) => { act.setAssetField(a.id, key, num && v !== '' ? +v : v); toast('Saved'); };
  const certF = [['description', 'Description'], ['make', 'Make'], ['model', 'Model'], ['ref', 'Asset ID ref'], ['hours', 'Hours']];
  return <div className="aat">
    <section>
      <div className="aat-h"><h4>On the certificate</h4><Tag tone="info">Printed</Tag></div>
      <div className="aat-grid">
        {certF.map(([k, l]) => <Field key={k} label={l}><input className="lp-in" defaultValue={a[k] || ''} key={a.id + k} disabled={!staff && k === 'description'} onBlur={e => e.target.value !== (a[k] || '') && save(k, e.target.value)} /></Field>)}
        <Field label="Serial No"><input className="lp-in lp-mono" value={a.serial} disabled readOnly /></Field>
        <Field label="SWL"><input className="lp-in" value={a.swl} disabled readOnly /></Field>
        <Field label="Site"><input className="lp-in" value={lpSite(a.siteId)?.name || ''} disabled readOnly /></Field>
      </div>
      <p className="aat-note">Serial, SWL and site are controlled by Larkin — changes go through a re-examination.</p>
    </section>
    <section>
      <div className="aat-h"><h4>System only</h4><Tag>Not on certificate</Tag></div>
      <div className="aat-grid">
        <Field label="Location" wide><LocMoveSelect customerId={a.customerId} value={a.locationId || '__none'} onChange={v => act.moveAssets([a.id], v)} /></Field>
        {defs.map(d => { const v = a.attrs?.[d.key] ?? '';
          return <Field key={d.key} label={d.label + (d.customerId ? ' ·' : '')} wide={d.key === 'notes'} hint={d.customerId ? lpCust(d.customerId).name + ' only' : null}>
            {d.type === 'select' ? <select className="lp-in" value={v} onChange={e => save('attr.' + d.key, e.target.value)}><option value="">—</option>{d.options.map(o => <option key={o}>{o}</option>)}</select>
              : d.key === 'notes' ? <textarea className="lp-in" rows="2" defaultValue={v} key={a.id + d.key} onBlur={e => e.target.value !== v && save('attr.notes', e.target.value)} />
              : <input className="lp-in" key={a.id + d.key} type={d.type === 'date' ? 'date' : d.type === 'number' ? 'number' : 'text'} defaultValue={v} onBlur={e => String(e.target.value) !== String(v) && save('attr.' + d.key, e.target.value, d.type === 'number')} />}
          </Field>; })}
      </div>
      <p className="aat-note">Add more attribute columns from the Register → Columns → New attribute.</p>
    </section>
  </div>;
}

Object.assign(window, { LocationsView, LocMoveSelect, LocationPath, AssetAttributes });
