// ───────────────────────────────────────────────────────────
// USERS & ACCESS
//  · Staff users (admin only): Administrator · Inspector · View-only
//    View-only staff see selected customers: reports, view/print/
//    download certificates & documents. No edits.
//  · Customer users (admin + inspectors, and customer admins for
//    their own company). One person can belong to several customers.
//    By default access is FULL for each ticked customer; a per-
//    customer "Admin" tick lets them manage that customer's users.
//    Access can be limited to selected locations.
// ───────────────────────────────────────────────────────────
const LP_ROLE_LABEL = { admin: 'Administrator', inspector: 'Inspector', viewer: 'View-only', customer: 'Customer user' };

function UsersView() {
  const { s, role, user, act } = useLP();
  const isAdmin = role === 'admin'; const isStaff = role === 'admin' || role === 'inspector';
  const custAdminOf = role === 'customer' ? user.customerId : null;
  const [tab, setTab] = React.useState(isStaff ? 'customer' : 'customer');
  const [q, setQ] = React.useState(''); const [custF, setCustF] = React.useState(custAdminOf || 'all');
  const [dlg, setDlg] = React.useState(null); // {kind:'staff'|'customer', user?}

  const staffUsers = s.users.filter(u => lpIsStaff(u));
  let custUsers = s.users.filter(u => u.role === 'customer');
  if (custAdminOf) custUsers = custUsers.filter(u => lpAccess(u, custAdminOf));
  else if (custF !== 'all') custUsers = custUsers.filter(u => lpAccess(u, custF));
  const match = u => (u.name + u.email).toLowerCase().includes(q.toLowerCase());

  const accessSummary = (u, cid) => { const a = lpAccess(u, cid); if (!a) return null; const locs = a.locations;
    return <span className="us-acc" key={cid}>
      {!custAdminOf && <b>{lpCust(cid).name}</b>}
      {a.admin ? <Tag tone="info">Admin</Tag> : null}
      {locs ? <span className="us-locs" title={locs.map(l => lpLocPath(s.locations, l).join(' › ')).join('\n')}><Ico n="pin" s={11} />{locs.length} location{locs.length > 1 ? 's' : ''}: {locs.map(l => s.locations.find(x => x.id === l)?.name).filter(Boolean).join(', ')}</span> : <span className="us-full">Full access</span>}
    </span>; };
  const statusTag = u => u.status === 'invited' ? <Tag tone="warn">Invited</Tag> : u.status === 'suspended' ? <Tag tone="danger">Suspended</Tag> : <Tag tone="ok">Active</Tag>;

  return <div className="lp-page lp-page-wide">
    <SectionHead mono={custAdminOf ? lpCust(custAdminOf).name : 'People'} title="Users & access"
      sub={custAdminOf ? 'Add people from your company and choose which locations they can see.' : isAdmin ? 'Staff users are managed by administrators. Customer users can belong to more than one customer.' : 'You can add customer users. Only administrators can add staff and inspectors.'}
      right={<>{isAdmin && <Btn icon="plus" onClick={() => setDlg({ kind: 'staff' })}>Add staff user</Btn>}<Btn kind="primary" icon="plus" onClick={() => setDlg({ kind: 'customer' })}>Add customer user</Btn></>} />

    {isStaff && <div className="lp-tabs" style={{ marginTop: 0 }}>
      <button className={tab === 'customer' ? 'on' : ''} onClick={() => setTab('customer')}>Customer users <em className="us-n">{s.users.filter(u => u.role === 'customer').length}</em></button>
      <button className={tab === 'staff' ? 'on' : ''} onClick={() => setTab('staff')}>Staff users <em className="us-n">{staffUsers.length}</em></button>
    </div>}

    <div className="lp-toolbar" style={{ marginTop: isStaff ? 0 : 18 }}>
      <div className="lp-search"><Ico n="search" /><input placeholder="Search name or email" value={q} onChange={e => setQ(e.target.value)} /></div>
      {isStaff && tab === 'customer' && <select className="lp-in lp-sel" value={custF} onChange={e => setCustF(e.target.value)}><option value="all">All customers</option>{LP_CUSTOMERS.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    </div>

    {tab === 'customer' || !isStaff ? <div className="us-t">
      <div className="us-r us-h"><span>User</span><span>{custAdminOf ? 'Access' : 'Customers & access'}</span><span>Status</span><span /></div>
      {custUsers.filter(match).map(u => { const cids = custAdminOf ? [custAdminOf] : u.access.map(x => x.customerId);
        const canEdit = isStaff || (custAdminOf && u.id !== user.id);
        return <div key={u.id} className="us-r">
          <span className="us-who"><span className="lp-av">{u.initials}</span><span><b>{u.name}{u.id === user.id && <small className="us-you"> (you)</small>}</b><small>{u.email}</small></span></span>
          <span className="us-accs">{cids.map(c => accessSummary(u, c))}{custAdminOf && u.access.length > 1 && <small className="lp-muted">+ access to {u.access.length - 1} other customer{u.access.length > 2 ? 's' : ''}</small>}</span>
          <span>{statusTag(u)}</span>
          <span className="us-a">{canEdit && <><Btn size="sm" icon="pen" onClick={() => setDlg({ kind: 'customer', user: u })}>Edit</Btn><UserMenu u={u} scopeCust={custAdminOf} /></>}</span>
        </div>; })}
      {!custUsers.filter(match).length && <div className="us-r"><span className="lp-muted">No users found</span></div>}
    </div> : <div className="lp-stack">
      {[['admin', 'Administrators', 'Full control, including staff, inspection types and authentication.'], ['inspector', 'Inspectors', 'Carry out examinations, add customer users, and authenticate other inspectors’ reports.'], ['viewer', 'View-only staff', 'Selected customers only: run reports, view, download and print certificates and documents.']].map(([r, l, d]) =>
        <div key={r} className="us-grp"><div className="us-grp-h"><h4>{l}</h4><span className="lp-muted">{d}</span></div>
          <div className="us-t">{staffUsers.filter(u => u.role === r && match(u)).map(u => <div key={u.id} className="us-r">
            <span className="us-who"><span className="lp-av">{u.initials}</span><span><b>{u.name}{u.id === user.id && <small className="us-you"> (you)</small>}</b><small>{u.email}</small></span></span>
            <span className="us-accs">{r === 'viewer' ? <span className="us-chips">{(u.customers || []).map(c => <Tag key={c}>{lpCust(c).name}</Tag>)}</span> : r === 'inspector' ? <span className="lp-muted">{u.quals} · all customers</span> : <span className="lp-muted">{u.quals} · all customers</span>}</span>
            <span>{statusTag(u)}</span>
            <span className="us-a">{isAdmin && u.id !== user.id && <><Btn size="sm" icon="pen" onClick={() => setDlg({ kind: 'staff', user: u })}>Edit</Btn><UserMenu u={u} /></>}</span>
          </div>)}{!staffUsers.filter(u => u.role === r && match(u)).length && <div className="us-r"><span className="lp-muted">None</span></div>}</div></div>)}
    </div>}

    {dlg?.kind === 'customer' && <CustomerUserDialog edit={dlg.user} scopeCust={custAdminOf} onClose={() => setDlg(null)} />}
    {dlg?.kind === 'staff' && isAdmin && <StaffUserDialog edit={dlg.user} onClose={() => setDlg(null)} />}
  </div>;
}

function UserMenu({ u, scopeCust }) {
  const { act } = useLP(); const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (!open) return; const c = () => setOpen(false); setTimeout(() => window.addEventListener('click', c), 0); return () => window.removeEventListener('click', c); }, [open]);
  return <div className="lp-menu-w"><button className="lp-x" onClick={() => setOpen(!open)} aria-label="More">⋯</button>
    {open && <div className="lp-menu">
      {u.status === 'invited' && <button onClick={() => act.setUserStatus(u.id, 'invited')}><b>Resend invite</b></button>}
      {u.status !== 'suspended' ? <button onClick={() => act.setUserStatus(u.id, 'suspended')}><b>Suspend</b><small>Blocks sign-in, keeps settings</small></button> : <button onClick={() => act.setUserStatus(u.id, 'active')}><b>Re-activate</b></button>}
      <button onClick={() => { if (confirm(scopeCust ? `Remove ${u.name}'s access to ${lpCust(scopeCust).name}?` : `Remove ${u.name}?`)) act.removeUserAccess(u.id, scopeCust ? [scopeCust] : null); }}><b style={{ color: 'var(--bad)' }}>{scopeCust ? 'Remove from this customer' : 'Remove user'}</b></button>
    </div>}</div>;
}

// Location access picker — ticking a location includes all its sub-locations
function LocAccessPicker({ customerId, value, onChange }) {
  const { s } = useLP(); const flat = lpLocFlat(s.locations, customerId);
  const covered = new Set((value || []).flatMap(id => lpLocDescIds(s.locations, id)));
  const toggle = (id, on) => { let n = (value || []).filter(x => !lpLocDescIds(s.locations, id).includes(x)); if (on) n.push(id); onChange(n); };
  if (!flat.length) return <p className="lp-muted" style={{ fontSize: 13 }}>This customer has no locations yet. Add them under Locations first.</p>;
  return <div className="us-locpick">{flat.map(l => { const direct = (value || []).includes(l.id); const inh = !direct && covered.has(l.id);
    return <label key={l.id} className={'rg-colopt' + (inh ? ' inh' : '')} style={{ paddingLeft: 4 + l.depth * 18 }}>
      <input type="checkbox" checked={direct || inh} disabled={inh} onChange={e => toggle(l.id, e.target.checked)} /><Ico n="folder" s={13} /><span>{l.name}</span>{inh && <em>included</em>}</label>; })}</div>;
}

function CustomerUserDialog({ edit, scopeCust, onClose }) {
  const { s, role, user, act } = useLP();
  const [name, setName] = React.useState(edit?.name || ''); const [email, setEmail] = React.useState(edit?.email || '');
  const [access, setAccess] = React.useState(() => edit ? edit.access.map(x => ({ ...x })) : scopeCust ? [{ customerId: scopeCust, admin: false, locations: [] }] : []);
  const [openLoc, setOpenLoc] = React.useState(scopeCust || null);
  const custs = scopeCust ? [lpCust(scopeCust)] : LP_CUSTOMERS;
  const acc = cid => access.find(x => x.customerId === cid);
  const setAcc = (cid, patch) => setAccess(a => a.map(x => x.customerId === cid ? { ...x, ...patch } : x));
  const tick = (cid, on) => { setAccess(a => on ? [...a, { customerId: cid, admin: false, locations: null }] : a.filter(x => x.customerId !== cid)); if (!on && openLoc === cid) setOpenLoc(null); };
  const valid = name && /\S+@\S+\.\S+/.test(email) && access.length && access.every(x => !x.locations || x.locations.length);
  const save = () => {
    // customer admins only edit their own customer's slice; keep other customers' access intact
    const merged = scopeCust && edit ? [...edit.access.filter(x => x.customerId !== scopeCust), ...access] : access;
    act.saveUser({ ...(edit || {}), name, email, role: 'customer', access: merged }); onClose();
  };
  return <Modal title={edit ? 'Edit customer user' : 'Add customer user'} sub={scopeCust ? lpCust(scopeCust).name : 'Tick every customer this person works for'} onClose={onClose} width={640}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!valid} onClick={save}>{edit ? 'Save changes' : 'Send invite'}</Btn></>}>
    <div className="lp-stack">
      <div className="us-2"><Field label="Full name"><input className="lp-in" autoFocus value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Email"><input className="lp-in" type="email" value={email} onChange={e => setEmail(e.target.value)} disabled={!!edit} /></Field></div>
      <div>
        <div className="lp-field-l" style={{ marginBottom: 8 }}>{scopeCust ? 'Access' : 'Customers'}</div>
        <div className="us-custs">
          {custs.map(c => { const a = acc(c.id); const on = !!a;
            return <div key={c.id} className={'us-c' + (on ? ' on' : '')}>
              <div className="us-c-h">
                {!scopeCust ? <label className="lp-check"><input type="checkbox" checked={on} onChange={e => tick(c.id, e.target.checked)} /><b>{c.name}</b></label> : <b>{c.name}</b>}
                {on && <span className="us-c-opts">
                  <Seg size="sm" value={a.locations ? 'some' : 'all'} onChange={v => { setAcc(c.id, { locations: v === 'all' ? null : [] }); setOpenLoc(v === 'all' ? null : c.id); }} options={[{ v: 'all', l: 'Full access' }, { v: 'some', l: 'Selected locations' }]} />
                  <label className="lp-check us-adm" title="Can add and manage this customer's users"><input type="checkbox" checked={a.admin} onChange={e => setAcc(c.id, { admin: e.target.checked })} />Admin</label>
                </span>}
              </div>
              {on && a.locations && <div className="us-c-b">
                {openLoc === c.id ? <LocAccessPicker customerId={c.id} value={a.locations} onChange={v => setAcc(c.id, { locations: v })} />
                  : <button className="lp-link" onClick={() => setOpenLoc(c.id)}>{a.locations.length ? `${a.locations.length} location${a.locations.length > 1 ? 's' : ''} selected: edit` : 'Choose locations'}</button>}
                {!a.locations.length && <span className="lp-err" style={{ fontSize: 12.5 }}>Pick at least one location</span>}
              </div>}
            </div>; })}
        </div>
      </div>
      <p className="us-help">Customer users get <b>full access</b> to each ticked customer by default. Tick <b>Admin</b> to let them add and manage that customer’s users. <b>Selected locations</b> limits them to equipment in those locations and their sub-locations.</p>
    </div>
  </Modal>;
}

function StaffUserDialog({ edit, onClose }) {
  const { act } = useLP();
  const [name, setName] = React.useState(edit?.name || ''); const [email, setEmail] = React.useState(edit?.email || '');
  const [r, setR] = React.useState(edit?.role || 'inspector'); const [quals, setQuals] = React.useState(edit?.quals || '');
  const [custs, setCusts] = React.useState(edit?.customers || []);
  const valid = name && /\S+@\S+\.\S+/.test(email) && (r !== 'viewer' || custs.length) && (r !== 'inspector' || quals);
  return <Modal title={edit ? 'Edit staff user' : 'Add staff user'} sub="Larkin staff · administrators only" onClose={onClose} width={600}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!valid} onClick={() => { act.saveUser({ ...(edit || {}), name, email, role: r, quals: r === 'viewer' ? 'Compliance reporting' : quals, customers: r === 'viewer' ? custs : undefined, access: undefined }); onClose(); }}>{edit ? 'Save changes' : 'Send invite'}</Btn></>}>
    <div className="lp-stack">
      <div className="us-2"><Field label="Full name"><input className="lp-in" autoFocus value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Email"><input className="lp-in" type="email" value={email} onChange={e => setEmail(e.target.value)} disabled={!!edit} /></Field></div>
      <Field label="Role">
        <div className="us-roles">{[['admin', 'Administrator', 'Everything, including staff users and inspection types'], ['inspector', 'Inspector', 'Examinations, customer users, authenticating others’ reports'], ['viewer', 'View-only', 'Selected customers: reports, certificates and documents']].map(([k, l, d]) =>
          <button key={k} type="button" className={'us-role' + (r === k ? ' on' : '')} onClick={() => setR(k)}><b>{l}</b><small>{d}</small></button>)}</div>
      </Field>
      {r !== 'viewer' && <Field label={r === 'inspector' ? 'Qualification / LEEA no. *' : 'Position'}><input className="lp-in" value={quals} onChange={e => setQuals(e.target.value)} placeholder={r === 'inspector' ? 'LEEA 12345' : 'Authorising Engineer'} /></Field>}
      {r === 'viewer' && <Field label="Customers they can view">
        <div className="us-vc">{LP_CUSTOMERS.map(c => <label key={c.id} className="lp-check"><input type="checkbox" checked={custs.includes(c.id)} onChange={e => setCusts(e.target.checked ? [...custs, c.id] : custs.filter(x => x !== c.id))} />{c.name}</label>)}</div>
        <div className="us-perm"><span><Ico n="check" s={13} />Run and export reports</span><span><Ico n="check" s={13} />View, download and print certificates</span><span><Ico n="check" s={13} />View and download documents</span><span className="no"><Ico n="x" s={13} />Edit assets, locations or users</span><span className="no"><Ico n="x" s={13} />Inspect or authenticate</span></div>
      </Field>}
    </div>
  </Modal>;
}

// ── View-only staff home: certificates across their customers ─
function ViewerHome({ go, view }) {
  const { s, user, openCert, toast } = useLP();
  const cids = lpUserCusts(user);
  const [cust, setCust] = React.useState('all'); const [q, setQ] = React.useState('');
  if (view === 'assets') return <div className="lp-page"><SectionHead mono="View only" title="Equipment" sub={`${s.assets.filter(a => cids.includes(a.customerId)).length} assets across ${cids.length} customers`} /><AssetSearchList go={go} /></div>;
  const certs = s.inspections.filter(i => i.status === 'issued').map(i => ({ i, a: s.assets.find(a => a.id === i.assetId) })).filter(x => x.a && cids.includes(x.a.customerId) && (cust === 'all' || x.a.customerId === cust) && (x.a.description + x.a.id + x.a.serial + x.i.reportNo).toLowerCase().includes(q.toLowerCase())).sort((x, y) => y.i.date.localeCompare(x.i.date));
  const docs = s.docs.filter(d => { const a = s.assets.find(x => x.id === d.assetId); return a && cids.includes(a.customerId) && (cust === 'all' || a.customerId === cust); });
  return <div className="lp-page">
    <SectionHead mono="Staff · view only" title="Certificates & documents" sub={cids.map(c => lpCust(c).name).join(' · ')} right={<Btn kind="primary" icon="down" onClick={() => toast(`Preparing ZIP of ${certs.length} certificate PDFs`)}>Download {certs.length} (ZIP)</Btn>} />
    <div className="lp-toolbar">
      <div className="lp-search"><Ico n="search" /><input placeholder="Search report, asset, serial" value={q} onChange={e => setQ(e.target.value)} /></div>
      <select className="lp-in lp-sel" value={cust} onChange={e => setCust(e.target.value)}><option value="all">All my customers</option>{cids.map(c => <option key={c} value={c}>{lpCust(c).name}</option>)}</select>
    </div>
    <div className="lp-table">
      <div className="lp-tr lp-th vw"><span>Report</span><span>Equipment</span><span>Customer</span><span>Date</span><span>Result</span><span>Next due</span><span /></div>
      {certs.slice(0, 40).map(({ i, a }) => <div key={i.id} className="lp-tr vw"><span><Mono>{i.reportNo}</Mono></span><span><b>{a.description}</b> <small className="lp-muted">{a.id} · {a.serial}</small></span><span>{lpCust(a.customerId).name}</span><span>{lpFmt(i.date)}</span><span>{i.safe ? <Tag tone="ok">Safe</Tag> : <Tag tone="danger">Unsafe</Tag>}</span><span>{lpFmt(i.next)}</span>
        <span className="vw-a"><Btn size="sm" icon="eye" onClick={() => openCert(i.id)}>View</Btn><button className="lp-x" title="Print" onClick={() => openCert(i.id)}><Ico n="print" /></button><button className="lp-x" title="Download locked PDF" onClick={() => toast(`${i.reportNo.replace('/', '')}.pdf downloaded (locked, read-only)`)}><Ico n="down" /></button></span></div>)}
    </div>
    <h4 className="lp-h4">Documents</h4>
    <DocList docs={docs} showAsset />
  </div>;
}

Object.assign(window, { UsersView, ViewerHome, LP_ROLE_LABEL });
