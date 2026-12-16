// ───────────────────────────────────────────────────────────
// PUBLIC — page reached by tapping an NFC tag / scanning QR
// ───────────────────────────────────────────────────────────
function PublicAsset({ assetId, accessMode, onSignedIn, scanVia }) {
  const { s, openCert } = useLP();
  const a = s.assets.find(x => x.id === assetId);
  const st = lpAssetStatus(s, a); const t = lpType(a.typeId);
  const docs = s.docs.filter(d => (d.assetId === a.id || (d.assetId === '*leea' && a.typeId === 't-leea')));
  const pub = docs.filter(d => d.public);
  const [gate, setGate] = React.useState(false);
  const [report, setReport] = React.useState(false);
  const [pinOk, setPinOk] = React.useState(false);
  const [qz, setQz] = React.useState(false);
  const big = { ok: 'SAFE TO USE', due: 'SAFE TO USE', overdue: 'DO NOT USE', danger: 'DO NOT USE', oos: 'QUARANTINED: DO NOT USE', none: 'NOT VERIFIED' }[st.key];

  return <div className="pub">
    <div className="pub-top"><Logo h={30} /><span className="pub-via"><Ico n={scanVia === 'qr' ? 'qr' : 'nfc'} s={14} />{scanVia === 'qr' ? 'QR scan' : 'NFC tag'} verified</span></div>

    <div className={'pub-hero st-' + st.key}>
      <div className="pub-hero-k">{big}</div>
      <div className="pub-hero-l">{st.label}</div>
      <div className="pub-hero-s">{st.sub}</div>
      {a.quarantine && <div className="pub-hero-s">Reported by {a.quarantine.reporter || a.quarantine.byName} · {a.quarantine.at}</div>}
    </div>

    <div className="pub-card">
      <AssetPhoto a={a} size={120} className="pub-photo" />
      <div className="pub-eyebrow">Equipment</div>
      <h1>{a.description}</h1>
      <dl className="pub-dl">
        <div><dt>Asset ID</dt><dd><Mono>{a.id}</Mono></dd></div>
        <div><dt>Safe working load</dt><dd className="pub-swl">{a.swl}</dd></div>
        <div><dt>Serial no.</dt><dd><Mono>{a.serial}</Mono></dd></div>
        <div><dt>Equipment type</dt><dd>{t.name}</dd></div>
        <div><dt>Last examined</dt><dd>{lpFmt(st.last?.date)}</dd></div>
        <div><dt>Next due</dt><dd>{lpFmt(st.next)}</dd></div>
      </dl>
    </div>

    {st.last && <button className="pub-cert" onClick={() => openCert(st.last.id)}>
      <span className="pub-cert-ic"><Ico n="doc" s={22} /></span>
      <span><b>Latest certificate</b><small>Report of Thorough Examination {st.last.reportNo} · {lpFmt(st.last.date)}</small></span>
      <Ico n="chev" />
    </button>}

    <div className="pub-card">
      <div className="pub-eyebrow">Manuals &amp; safe operating instructions</div>
      {pub.filter(d => !d.archived).length ? <div className="pub-docs">{pub.filter(d => !d.archived).map(d => <DocCard key={d.id} d={d} />)}</div> : <p className="pub-muted">No public documents for this item.</p>}
      {(docs.length - pub.length > 0 || pinOk) && <div className={'pub-doc locked' + (pinOk ? ' open' : '')} onClick={() => setGate(true)}><Ico n="lock" /><span>{pinOk ? `${docs.length - pub.length} owner documents unlocked` : `${docs.length - pub.length || 2} further documents for the owner`}<small>{pinOk ? docs.filter(d => !d.public).map(d => d.name).join(' · ') : 'Customer access required'}</small></span><Ico n="chev" /></div>}
    </div>

    <div className="pub-actions">
      <Btn kind="primary" size="lg" icon="lock" onClick={() => setGate(true)}>Customer access</Btn>
      <Btn kind="ghost" size="lg" icon="warn" onClick={() => setReport(true)}>Report a problem</Btn>
      {!a.oos && <Btn kind="dangerline" size="lg" icon="stop" onClick={() => setQz(true)}>Quarantine: stop use now</Btn>}
    </div>

    <div className="pub-contact">
      <div className="pub-eyebrow">Inspected &amp; certified by</div>
      <b>{LP_COMPANY.name}</b>
      <span>{LP_COMPANY.address}</span>
      <div className="pub-contact-r"><a><Ico n="phone" />{LP_COMPANY.phone}</a><a><Ico n="mail" />{LP_COMPANY.email}</a></div>
      <img src="assets/cert-img-0.jpg" alt="LEEA Full Member" className="pub-leea" />
    </div>

    {gate && <CustomerGate mode={accessMode} asset={a} onClose={() => setGate(false)} onPin={() => { setPinOk(true); setGate(false); }} onSignedIn={onSignedIn} pinOk={pinOk} />}
    {report && <PublicReport asset={a} onClose={() => setReport(false)} />}
    {qz && <QuarantineDialog assets={[a]} publicMode onClose={() => setQz(false)} />}
  </div>;
}

// Three alternative access patterns, switchable in Tweaks
function CustomerGate({ mode, asset, onClose, onSignedIn, onPin, pinOk }) {
  const cust = lpCust(asset.customerId);
  const user = LP_USERS.find(u => u.customerId === asset.customerId) || LP_USERS.find(u => u.role === 'customer');
  const [step, setStep] = React.useState(mode === 'pin' && pinOk ? 'login' : 'start');
  const [pin, setPin] = React.useState(''); const [err, setErr] = React.useState('');
  const [email, setEmail] = React.useState(user.email); const [pw, setPw] = React.useState('••••••••••');

  if (mode === 'magic') return <Modal title="Customer access" sub={`Owned by ${cust.name}`} onClose={onClose} width={420}>
    {step === 'start' ? <div className="lp-stack">
      <p className="lp-muted">Enter the email address registered to your account. We’ll send a one-time sign-in link that opens this asset.</p>
      <Field label="Work email"><input className="lp-in" value={email} onChange={e => setEmail(e.target.value)} /></Field>
      <Btn kind="primary" size="lg" onClick={() => setStep('sent')}>Email me a sign-in link</Btn>
    </div> : <div className="lp-stack lp-center">
      <div className="gate-ic"><Ico n="mail" s={28} /></div>
      <h4>Check your inbox</h4>
      <p className="lp-muted">Link sent to <b>{email}</b>. It expires in 15 minutes and only works on this device.</p>
      <Btn kind="primary" onClick={() => onSignedIn(user.id, asset.id)}>Simulate: open link from email</Btn>
    </div>}
  </Modal>;

  if (mode === 'pin' && step === 'start') return <Modal title="Unlock owner documents" sub={`Asset PIN is printed on your ${cust.name} asset register`} onClose={onClose} width={420}>
    <div className="lp-stack">
      <div className="gate-pin">{[0, 1, 2, 3, 4, 5].map(i => <span key={i} className={pin.length > i ? 'on' : ''}>{pin[i] ? '•' : ''}</span>)}</div>
      <div className="gate-keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => k === '' ? <span key={i} /> : <button key={i} onClick={() => { setErr(''); const n = k === '⌫' ? pin.slice(0, -1) : (pin + k).slice(0, 6); setPin(n); if (n.length === 6) setTimeout(() => onPin(), 250); }}>{k}</button>)}</div>
      {err && <p className="lp-err">{err}</p>}
      <p className="lp-muted lp-center" style={{ fontSize: 13 }}>Any 6 digits work in this prototype. Unlocks view-only owner documents.<br />Uploading defects and files requires a full sign-in.</p>
      <button className="lp-link" onClick={() => setStep('login')}>Skip — sign in with email instead</button>
    </div>
  </Modal>;

  return <Modal title="Customer sign in" sub={`You’ll return to ${asset.id} after signing in`} onClose={onClose} width={420}>
    <div className="lp-stack">
      <Field label="Email"><input className="lp-in" value={email} onChange={e => setEmail(e.target.value)} /></Field>
      <Field label="Password"><input className="lp-in" type="password" value={pw} onChange={e => setPw(e.target.value)} /></Field>
      <Btn kind="primary" size="lg" onClick={() => onSignedIn(user.id, asset.id)}>Sign in</Btn>
      <div className="lp-row-between"><button className="lp-link">Forgot password?</button><span className="lp-muted" style={{ fontSize: 13 }}>No account? Ask your site manager.</span></div>
    </div>
  </Modal>;
}

function PublicReport({ asset, onClose }) {
  const { act } = useLP(); const [photos, setPhotos] = React.useState([]); const [desc, setDesc] = React.useState(''); const [done, setDone] = React.useState(false);
  return <Modal title="Report a problem" sub={`${asset.description} · ${asset.id}`} onClose={onClose} width={460}
    foot={!done && <><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!desc} onClick={() => { act.addDefect({ assetId: asset.id, cat: 'unclassified', title: desc.slice(0, 60), desc, photos: photos.length, source: 'public', raisedBy: null }); setDone(true); }}>Send report</Btn></>}>
    {done ? <div className="lp-stack lp-center"><div className="gate-ic ok"><Ico n="check" s={28} /></div><h4>Thanks — report sent</h4><p className="lp-muted">Larkin and the equipment owner have been notified. If the equipment is unsafe, do not use it and inform your supervisor.</p><Btn kind="primary" onClick={onClose}>Done</Btn></div>
      : <div className="lp-stack">
        <div className="lp-callout warn"><Ico n="warn" />If anyone is in immediate danger, stop work and call your supervisor first.</div>
        <Field label="What’s wrong?"><textarea className="lp-in" rows="3" value={desc} onChange={e => setDesc(e.target.value)} placeholder="e.g. Sling has a cut in the webbing near the eye" /></Field>
        <PhotoPicker photos={photos} setPhotos={setPhotos} />
        <Field label="Your name & phone (optional)"><input className="lp-in" placeholder="So we can follow up" /></Field>
      </div>}
  </Modal>;
}

// Wrapper for the Public role: a "scan simulator" beside a phone-width page
function PublicShell({ accessMode, onSignedIn }) {
  const { s } = useLP();
  const [aid, setAid] = React.useState(() => localStorage.getItem('lp-pub-asset') || 'LES-0505');
  const [via, setVia] = React.useState('nfc');
  React.useEffect(() => localStorage.setItem('lp-pub-asset', aid), [aid]);
  const pick = s.assets.slice(0, 14);
  return <div className="pub-shell">
    <aside className="pub-sim">
      <div className="lp-eyebrow">Prototype · simulate a scan</div>
      <h3>Tap a tag</h3>
      <p className="lp-muted">Every asset carries an NFC tag and a printed QR with the same URL. No app, no login.</p>
      <Seg value={via} onChange={setVia} options={[{ v: 'nfc', l: 'NFC tap' }, { v: 'qr', l: 'QR scan' }]} />
      <div className="pub-sim-list">{pick.map(a => { const st = lpAssetStatus(s, a); return <button key={a.id} className={aid === a.id ? 'on' : ''} onClick={() => setAid(a.id)}><span className={'dot st-' + st.key} /><span><b>{a.id}</b><small>{a.description}</small></span></button>; })}</div>
      <div className="pub-sim-url"><Mono>portal.larkineng.com/a/{aid}</Mono></div>
    </aside>
    <div className="pub-phone"><div className="pub-phone-in" key={aid + via}><PublicAsset assetId={aid} accessMode={accessMode} onSignedIn={onSignedIn} scanVia={via} /></div></div>
  </div>;
}

Object.assign(window, { PublicAsset, PublicShell, CustomerGate, PublicReport });
