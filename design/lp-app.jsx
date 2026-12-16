// ───────────────────────────────────────────────────────────
// App shell, store actions, routing, tweaks
// ───────────────────────────────────────────────────────────
const LP_ROLE_USER = { public: null, customer: 'u-mark', custuser: 'u-dave', inspector: 'u-chris', viewer: 'u-helen', admin: 'u-rob' };

function lpStamp() { return LP_TODAY + ' ' + new Date().toTimeString().slice(0, 5); }

function useStore() {
  const [s, setS] = React.useState(lpInitialState);
  const [toasts, setToasts] = React.useState([]);
  const toast = (text) => { const id = Math.random(); setToasts(t => [...t, { id, text }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 2800); };
  React.useEffect(() => { const h = e => toast(e.detail); window.addEventListener('lp-toast', h); return () => window.removeEventListener('lp-toast', h); }, []);
  window.__lpTypes = s.types; window.__lpUsers = s.users;
  const log = (st, who, what, ref) => ({ ...st, audit: [{ at: lpStamp(), who, what, ref }, ...st.audit] });
  const make = (user) => ({
    ...lpOpsActions({ setS, user, toast, log }),
    addDefect(d) {
      setS(st => { const id = 'D-' + st.nextDefect; const by = d.raisedBy ? lpUser(d.raisedBy).name : 'Public (tag scan)';
        let n = { ...st, nextDefect: st.nextDefect + 1, defects: [{ id, assetId: d.assetId, raisedBy: d.raisedBy, raisedAt: LP_TODAY, source: d.source, cat: d.cat, title: d.title, desc: d.desc, photos: d.photos, status: 'open', actions: [{ at: lpStamp(), by, text: 'Reported' + (d.oos ? ' and asset marked out of service.' : '.') }] }, ...st.defects] };
        if (d.oos) n.assets = n.assets.map(a => a.id === d.assetId ? { ...a, oos: true, quarantine: { reason: 'Dangerous defect reported', detail: d.title, photos: d.photos || 0, by: d.raisedBy, byName: by, at: lpStamp() } } : a);
        return log(n, by, `Raised defect ${id}`, d.assetId); });
      toast('Defect reported — Larkin notified');
    },
    defectAction(id, text, status) {
      setS(st => { const n = { ...st, defects: st.defects.map(d => d.id === id ? { ...d, status: status || d.status, actions: [...d.actions, { at: lpStamp(), by: user?.name, text }] } : d) };
        const d = st.defects.find(x => x.id === id);
        if (status === 'closed') {
          const at = lpStamp();
          n.assets = n.assets.map(a => a.id === d.assetId && d.cat === 'danger' ? { ...a, oos: false } : a);
          // Resolved defects and their files are archived, never deleted
          n.defects = n.defects.map(x => x.id === id ? { ...x, archived: true, archivedAt: at, archivedBy: user?.name } : x);
          n.docs = n.docs.map(x => x.defectId === id && !x.archived ? { ...x, archived: true, archivedAt: at, archivedBy: user?.name, archivedWhy: `Defect ${id} resolved` } : x);
        }
        return log(n, user?.name, status ? `Defect ${id} → ${status}` : `Note on ${id}`, d.assetId); });
      toast(status === 'closed' ? 'Defect signed off. Defect and its files archived (not deleted)' : status === 'remedied' ? 'Marked remedied — sent for sign-off' : 'Note added');
    },
    classify(id, cat) { setS(st => ({ ...st, defects: st.defects.map(d => d.id === id ? { ...d, cat, actions: [...d.actions, { at: lpStamp(), by: user?.name, text: 'Classified: ' + LP_CAT[cat][0] }] } : d) })); },
    addAssets(recs, how) {
      setS(st => { let assets = [...st.assets]; let added = 0, updated = 0;
        recs.forEach(r => { const clean = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v != null));
          const i = r.id ? assets.findIndex(a => a.id === r.id) : -1;
          if (i >= 0) { assets[i] = { ...assets[i], ...clean }; updated++; }
          else { assets.push({ ...r, id: r.id || lpNextAssetId(assets), last: null }); added++; } });
        return log({ ...st, assets }, user?.name, how === 'import' ? `Imported ${added} new, ${updated} updated assets` : `Added asset ${recs[0].id}`, how === 'import' ? 'register' : recs[0].id); });
      if (how === 'import') toast(`Imported ${recs.length} assets`); else toast(`${recs[0].id} added`);
    },
    setPhoto(id, url) { setS(st => log({ ...st, assets: st.assets.map(a => a.id === id ? { ...a, photo: url } : a) }, user?.name, 'Updated asset photo', id)); toast('Photo saved'); },
    addDoc(d) { setS(st => log({ ...st, docs: [{ id: 'doc-' + Date.now(), ...d }, ...st.docs] }, user?.name, `Uploaded ${d.name}`, d.assetId)); toast('Document uploaded'); },
    toggleOOS(id, why) { setS(st => { const a = st.assets.find(x => x.id === id); return log({ ...st, assets: st.assets.map(x => x.id === id ? { ...x, oos: !x.oos } : x) }, user?.name, (a.oos ? 'Returned to service' : 'Marked out of service') + (why ? ': ' + why : ''), id); }); toast('Asset status updated'); },
    addRequest(r) { setS(st => ({ ...st, requests: [{ id: 'R-0' + (32 + st.requests.length), customerId: user.customerId, status: 'requested', by: user.name, ...r }, ...st.requests] })); toast('Request sent to Larkin'); },
    submitInspection(ins) {
      let out;
      if (ins.meters) this.addReadings(ins.assetId, ins.meters);
      setS(st => { const no = '/' + st.nextReport; const id = 'ins-new-' + st.nextReport; const queued = !st.online;
        out = { id, reportNo: no };
        const rec = { id, reportNo: no, job: 'J26-4' + (50 + st.nextReport % 50), status: queued ? 'queued' : 'pending', authoriser: null, submitted: lpStamp(), ...ins };
        const n = { ...st, nextReport: st.nextReport + 1, inspections: [...st.inspections, rec], outbox: queued ? [...st.outbox, id] : st.outbox };
        return queued ? n : log(n, user.name, `Submitted ROTE ${no} for review`, ins.assetId); });
      return out;
    },
    sync() { setS(st => log({ ...st, outbox: [], inspections: st.inspections.map(i => i.status === 'queued' ? { ...i, status: 'pending' } : i) }, user?.name, `Synced ${st.outbox.length} reports`, 'device')); toast('Outbox uploaded'); },
    setOnline(v) { setS(st => ({ ...st, online: v })); },
    approve(id) { setS(st => { const i = st.inspections.find(x => x.id === id); const at = lpStamp(); let n = { ...st, inspections: st.inspections.map(x => x.id === id ? { ...x, status: 'issued', authoriser: user.id, authAt: at } : x) }; n = lpResolveVerify(n, i, at, lpUser(i.inspector).name); return log(n, user.name, `Authenticated & issued ${i.reportNo}`, i.assetId); }); toast('Certificate issued — customer & public page updated'); },
    approveBatch(ids) {
      setS(st => { const at = lpStamp(); const mine = ids.filter(id => st.inspections.find(x => x.id === id)?.inspector !== user.id);
        let n = { ...st, inspections: st.inspections.map(x => mine.includes(x.id) ? { ...x, status: 'issued', authoriser: user.id, authAt: at } : x) };
        mine.forEach(id => { const i = st.inspections.find(x => x.id === id); n = lpResolveVerify(n, i, at, lpUser(i.inspector).name); n = log(n, user.name, `Authenticated & issued ${i.reportNo}`, i.assetId); });
        return n; });
      toast(`${ids.length} certificate${ids.length > 1 ? 's' : ''} issued — customers & public pages updated`);
    },
    rejectBatch(ids, why) { setS(st => ({ ...st, inspections: st.inspections.map(x => ids.includes(x.id) ? { ...x, status: 'returned', returnNote: why } : x) })); toast(`${ids.length} returned to inspector`); },
    reject(id, why) { setS(st => ({ ...st, inspections: st.inspections.map(x => x.id === id ? { ...x, status: 'returned', returnNote: why } : x) })); toast('Returned to inspector'); },
    // ── Locations (system-only) ──
    addLocation({ customerId, parentId, name }) {
      const id = 'l-' + Date.now().toString(36) + Math.floor(Math.random() * 99);
      setS(st => log({ ...st, locations: [...st.locations, { id, customerId, parentId: parentId || null, name }] }, user?.name, `Added location “${name}”`, lpCust(customerId)?.name));
      toast(parentId ? 'Sub-location added' : 'Location added'); return id;
    },
    renameLocation(id, name) { setS(st => ({ ...st, locations: st.locations.map(l => l.id === id ? { ...l, name } : l) })); },
    deleteLocation(id) {
      setS(st => { const l = st.locations.find(x => x.id === id); if (!l) return st;
        return log({ ...st, locations: st.locations.filter(x => x.id !== id).map(x => x.parentId === id ? { ...x, parentId: l.parentId } : x), assets: st.assets.map(a => a.locationId === id ? { ...a, locationId: l.parentId } : a) }, user?.name, `Removed location “${l.name}” — contents moved up`, lpCust(l.customerId)?.name); });
      toast('Location removed — contents moved up a level');
    },
    moveLocation(id, parentId) {
      setS(st => { if (parentId && lpLocDescIds(st.locations, id).includes(parentId)) return st;
        return { ...st, locations: st.locations.map(l => l.id === id ? { ...l, parentId } : l) }; });
    },
    moveAssets(ids, locId) {
      setS(st => { const name = locId ? lpLocPath(st.locations, locId).join(' › ') : 'Unallocated';
        let n = { ...st, assets: st.assets.map(a => ids.includes(a.id) ? { ...a, locationId: locId } : a) };
        return log(n, user?.name, `Moved ${ids.length > 1 ? ids.length + ' assets' : ids[0]} → ${name}`, ids.length > 1 ? 'locations' : ids[0]); });
      toast(`${ids.length} asset${ids.length > 1 ? 's' : ''} moved`);
    },
    setAssetField(id, key, value) {
      setS(st => log({ ...st, assets: st.assets.map(a => a.id !== id ? a : key.startsWith('attr.') ? { ...a, attrs: { ...a.attrs, [key.slice(5)]: value } } : { ...a, [key]: value }) }, user?.name, `Edited ${key.replace('attr.', '')}`, id));
    },
    // ── Users ──
    saveUser(u) {
      const isNew = !u.id; const id = u.id || 'u-' + Date.now().toString(36);
      const initials = u.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
      setS(st => { const rec = { ...u, id, initials, status: u.status || 'invited', customerId: u.role === 'customer' ? (u.access[0]?.customerId) : undefined, createdBy: u.createdBy || user?.name };
        const users = isNew ? [...st.users, rec] : st.users.map(x => x.id === id ? { ...x, ...rec } : x);
        return log({ ...st, users }, user?.name, isNew ? `Invited ${u.name} (${u.role === 'customer' ? 'customer user' : u.role})` : `Updated access for ${u.name}`, u.email); });
      toast(isNew ? `Invite emailed to ${u.email}` : 'Access updated'); return id;
    },
    removeUserAccess(id, customerIds) {
      setS(st => { const u = st.users.find(x => x.id === id); if (!u) return st;
        let users;
        if (customerIds && u.role === 'customer') { const access = u.access.filter(x => !customerIds.includes(x.customerId)); users = access.length ? st.users.map(x => x.id === id ? { ...x, access, customerId: access[0].customerId } : x) : st.users.filter(x => x.id !== id); }
        else users = st.users.filter(x => x.id !== id);
        return log({ ...st, users }, user?.name, `Removed access for ${u.name}`, u.email); });
      toast('User access removed');
    },
    setUserStatus(id, status) { setS(st => ({ ...st, users: st.users.map(u => u.id === id ? { ...u, status } : u) })); toast(status === 'suspended' ? 'User suspended' : status === 'invited' ? 'Invite re-sent' : 'User re-activated'); },
    addAttrDef(def) { setS(st => ({ ...st, attrDefs: [...st.attrDefs, def] })); toast(`Attribute “${def.label}” added`); },
    updateType(id, patch) { setS(st => ({ ...st, types: st.types.map(t => t.id === id ? { ...t, ...patch } : t) })); },
    addType({ name, from, kind }) { const id = 't-x' + Date.now(); setS(st => { const src = st.types.find(t => t.id === from); return { ...st, types: [...st.types, { id, code: 'QC-LARK-1' + (20 + st.types.length), name, kind, interval: src?.interval || 6, template: kind === 'proof' ? 'proof' : kind === 'maint' ? 'checksheet' : 'leea', checklist: src?.checklist ? JSON.parse(JSON.stringify(src.checklist)) : [['5.1', 'New section', ['New inspection point']]], appliesTo: '', status: 'draft' }] }; }); toast('Draft created'); return id; },
  });
  return { s, setS, toasts, toast, make };
}

const LP_NAV = {
  customer: [['home', 'Equipment', 'grid'], ['register', 'Register', 'table'], ['locations', 'Locations', 'pin'], ['defects', 'Defects', 'warn'], ['certs', 'Certificates', 'doc'], ['requests', 'Visits', 'cal'], ['emails', 'Email reports', 'mail']],
  inspector: [['home', 'Today', 'cal'], ['queue', 'Queue', 'list'], ['review', 'Review', 'shield'], ['assets', 'Assets', 'search'], ['register', 'Register', 'table'], ['locations', 'Locations', 'pin'], ['users', 'Users', 'user'], ['emails', 'Email reports', 'mail']],
  viewer: [['home', 'Certificates', 'doc'], ['assets', 'Equipment', 'grid'], ['register', 'Reports', 'table']],
  admin: [['home', 'Overview', 'home'], ['review', 'Review', 'shield'], ['assets', 'Equipment', 'grid'], ['register', 'Register', 'table'], ['queue', 'Queue', 'list'], ['locations', 'Locations', 'pin'], ['types', 'Setup', 'layers'], ['customers', 'Customers', 'home'], ['users', 'Users', 'user'], ['emails', 'Emails', 'mail'], ['audit', 'Audit trail', 'list']],
};

function LPApp() {
  const [tw, setTw] = useTweaks(window.LP_TWEAKS);
  const store = useStore();
  const role = tw.role === 'custuser' ? 'customer' : tw.role;
  const baseUser = LP_ROLE_USER[tw.role] ? (store.s.users.find(u => u.id === LP_ROLE_USER[tw.role]) || lpUser(LP_ROLE_USER[tw.role])) : null;
  const [activeCust, setActiveCust] = React.useState(() => localStorage.getItem('lp-active-cust-' + tw.role) || '');
  React.useEffect(() => { setActiveCust(localStorage.getItem('lp-active-cust-' + tw.role) || ''); }, [tw.role]);
  const custIds = role === 'customer' && baseUser ? (baseUser.access || []).map(x => x.customerId) : [];
  const curCust = custIds.includes(activeCust) ? activeCust : custIds[0];
  const user = baseUser && role === 'customer' ? { ...baseUser, customerId: curCust } : baseUser;
  const switchCust = (cid) => { localStorage.setItem('lp-active-cust-' + tw.role, cid); setActiveCust(cid); setRoute({ view: 'home' }); store.toast('Switched to ' + lpCust(cid).name); };
  const routeKey = 'lp-route-' + tw.role;
  const [route, setRoute] = React.useState(() => { try { return JSON.parse(localStorage.getItem(routeKey)) || { view: 'home' }; } catch (e) { return { view: 'home' }; } });
  const [cert, setCert] = React.useState(null);
  React.useEffect(() => { try { setRoute(JSON.parse(localStorage.getItem(routeKey)) || { view: 'home' }); } catch (e) { setRoute({ view: 'home' }); } }, [tw.role]);
  React.useEffect(() => { localStorage.setItem(routeKey, JSON.stringify(route)); document.querySelector('.lp-main')?.scrollTo(0, 0); }, [route]);
  React.useEffect(() => { document.documentElement.dataset.theme = tw.theme; }, [tw.theme]);
  React.useEffect(() => { store.make(user).setOnline(tw.online); }, [tw.online]);

  const go = (view, id) => setRoute({ view, id, back: route.view === 'asset' || route.view === 'inspect' ? route.back : route.view });
  const ctx = { s: store.s, role, user, act: store.make(user), toast: store.toast, toasts: store.toasts, openCert: setCert };

  const onSignedIn = (uid, assetId) => { const u = lpUser(uid); localStorage.setItem('lp-route-customer', JSON.stringify({ view: 'asset', id: assetId, back: 'home' })); setTw('role', 'customer'); store.toast(`Signed in as ${u.name}`); };

  let body;
  if (role === 'public') body = <PublicShell accessMode={tw.accessMode} onSignedIn={onSignedIn} />;
  else if (route.view === 'asset' && store.s.assets.some(a => a.id === route.id && lpCanSee(store.s, user, a))) body = <div className="lp-page"><AssetDetail assetId={route.id} onBack={() => setRoute({ view: route.back || 'home' })} onInspect={id => setRoute({ view: 'inspect', id, back: route.back })} /></div>;
  else if (route.view === 'inspect' && role === 'inspector') body = <InspectWizard key={route.id} assetId={route.id} onExit={() => setRoute({ view: route.back || 'home' })} />;
  else if (route.view === 'review' && (role === 'admin' || role === 'inspector')) body = <BatchReview />;
  else if (route.view === 'queue' && (role === 'admin' || role === 'inspector')) body = <QueueView go={go} />;
  else if (route.view === 'types' && role === 'admin') body = <SetupView builderMode={tw.builderMode} />;
  else if (route.view === 'emails' && role !== 'viewer') body = <EmailReportsView key={tw.role + curCust} />;
  else if (route.view === 'register') body = <RegisterView go={go} key={tw.role + curCust} />;
  else if (route.view === 'locations' && role !== 'viewer') body = <LocationsView go={go} key={tw.role + curCust} />;
  else if (route.view === 'users' && (role === 'admin' || role === 'inspector' || (role === 'customer' && lpIsCustAdmin(user, curCust)))) body = <UsersView key={tw.role + curCust} />;
  else if (role === 'viewer') body = <ViewerHome go={go} view={route.view} />;
  else if (role === 'customer') body = <CustomerHome go={go} view={route.view} />;
  else if (role === 'inspector') body = <InspectorHome go={go} view={route.view} />;
  else body = <AdminHome go={go} view={route.view} builderMode={tw.builderMode} />;

  let nav = LP_NAV[role] || [];
  if (role === 'customer' && lpIsCustAdmin(user, curCust)) nav = [...nav, ['users', 'Users', 'user']];
  const pendN = store.s.inspections.filter(i => i.status === 'pending' && i.inspector !== user?.id).length;
  const qN = user ? (store.s.queues?.[user.id] || []).length : 0;
  const active = route.view === 'asset' || route.view === 'inspect' ? route.back || 'home' : route.view;

  return <LPCtx.Provider value={ctx}>
    <div className={'lp-app role-' + role + (route.view === 'inspect' ? ' is-wizard' : '')} data-screen-label={role + ' · ' + route.view}>
      {role !== 'public' && <header className="lp-top">
        <div className="lp-top-l"><Logo h={30} /><span className="lp-top-app">Inspection Portal</span></div>
        <nav className="lp-nav">{nav.map(([k, l, ic]) => <button key={k} className={active === k ? 'on' : ''} onClick={() => setRoute({ view: k })}><Ico n={ic} s={15} /><span>{l}</span>{k === 'review' && pendN > 0 && <em>{pendN}</em>}{k === 'queue' && qN > 0 && <em className="q">{qN}</em>}</button>)}</nav>
        <div className="lp-top-r">
          <NotifBell go={go} />
          {role === 'inspector' && <span className={'lp-net' + (store.s.online ? '' : ' off')}><Ico n={store.s.online ? 'sync' : 'cloudoff'} s={14} />{store.s.online ? 'Online' : 'Offline'}{store.s.outbox.length > 0 && <em>{store.s.outbox.length}</em>}</span>}
          {role === 'customer' && custIds.length > 1 && <select className="lp-custsw" value={curCust} onChange={e => switchCust(e.target.value)} title="Switch customer">{custIds.map(c => <option key={c} value={c}>{lpCust(c).name}{lpIsCustAdmin(user, c) ? ' · admin' : ''}</option>)}</select>}
          <span className="lp-me"><span className="lp-av">{user.initials}</span><span className="lp-me-t"><b>{user.name}</b><small>{role === 'customer' ? (custIds.length > 1 ? (lpIsCustAdmin(user, curCust) ? 'Customer admin' : lpAllowedLocs(store.s, user, curCust) ? 'Selected locations' : 'Full access') : lpCust(user.customerId).name + (lpIsCustAdmin(user, curCust) ? ' · Admin' : lpAllowedLocs(store.s, user, curCust) ? ' · Selected locations' : '')) : role === 'admin' ? 'Administrator' : role === 'viewer' ? 'Staff · View only' : 'Inspector · ' + user.quals}</small></span></span>
          <button className="lp-x" title="Sign out" onClick={() => setTw('role', 'public')}><Ico n="out" /></button>
        </div>
      </header>}
      <main className="lp-main">{body}</main>
      {role !== 'public' && route.view !== 'inspect' && <nav className="lp-tabbar">{nav.slice(0, 5).map(([k, l, ic]) => <button key={k} className={active === k ? 'on' : ''} onClick={() => setRoute({ view: k })}><Ico n={ic} s={20} /><span>{l.split(' ')[0]}</span>{k === 'review' && pendN > 0 && <em>{pendN}</em>}</button>)}</nav>}
    </div>
    {cert && <CertViewer insId={cert} onClose={() => setCert(null)} actions={(role === 'admin' || role === 'inspector') && store.s.inspections.find(i => i.id === cert)?.status === 'pending' && store.s.inspections.find(i => i.id === cert)?.inspector !== user?.id ? <Btn kind="primary" icon="check" onClick={() => { ctx.act.approve(cert); }}>Authenticate &amp; issue</Btn> : null} />}
    <Toasts />
    <TweaksPanel>
      <TweakSection label="View as">
        <TweakSelect label="Role" value={tw.role} options={[{ value: 'public', label: 'Public (tag scan)' }, { value: 'customer', label: 'Customer admin · Mark Peel' }, { value: 'custuser', label: 'Customer user · Dave Fell (1 location)' }, { value: 'inspector', label: 'Inspector · Chris Larkin' }, { value: 'viewer', label: 'Staff view-only · Helen Grice' }, { value: 'admin', label: 'Administrator · Robert Larkin' }]} onChange={v => setTw('role', v)} />
      </TweakSection>
      <TweakSection label="Visual direction">
        <TweakRadio label="Theme" value={tw.theme} options={['paper', 'workshop', 'hivis']} onChange={v => setTw('theme', v)} />
      </TweakSection>
      <TweakSection label="Options to compare">
        <TweakSelect label="Customer access from tag" value={tw.accessMode} options={[{ value: 'login', label: 'A · Email + password' }, { value: 'pin', label: 'B · Asset PIN, then sign in' }, { value: 'magic', label: 'C · Magic link by email' }]} onChange={v => setTw('accessMode', v)} />
        <TweakSelect label="Inspection type builder" value={tw.builderMode} options={[{ value: 'templates', label: 'A · Template + checklist editor' }, { value: 'builder', label: 'B · Full form builder' }, { value: 'simple', label: 'C · Checklist items only' }]} onChange={v => setTw('builderMode', v)} />
        <TweakToggle label="Inspector device online" value={tw.online} onChange={v => setTw('online', v)} />
      </TweakSection>
      <TweakSection label="Sample data">
        <TweakRadio label="Data set" value={window.LP_DATASET || 'legacy'} options={[{ value: 'demo', label: 'Demo (14)' }, { value: 'legacy', label: 'Legacy import' }]} onChange={v => { setTw('dataset', v); localStorage.setItem('lp-dataset', v); setTimeout(() => location.reload(), 300); }} />
      </TweakSection>
    </TweaksPanel>
  </LPCtx.Provider>;
}

ReactDOM.createRoot(document.getElementById('root')).render(<LPApp />);
