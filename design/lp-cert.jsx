// ───────────────────────────────────────────────────────────
// Certificates — faithful to the Larkin/LEEA "Report of Thorough
// Examination" sample. A4 portrait, 794×1123 css px.
// ───────────────────────────────────────────────────────────
function CertLEEA({ ins, asset, draft }) {
  const cust = lpCust(asset.customerId); const site = lpSite(asset.siteId);
  const insp = lpUser(ins.inspector); const auth = ins.authoriser ? lpUser(ins.authoriser) : null;
  const yn = (b) => b ? 'YES' : 'NO';
  const r = ins.reason;
  return <div className="cert-page">
    {draft && <div className="cert-draft">DRAFT — AWAITING AUTHENTICATION</div>}
    <div className="cert-head">
      <img className="cert-leea" src="assets/cert-img-0.jpg" alt="LEEA Full Member" />
      <div className="cert-brand">
        <img src="assets/cert-img-1.jpg" alt="Larkin Eng Services ltd" />
        <div className="cert-strap">{LP_COMPANY.strap}</div>
        <div className="cert-tel">T:{LP_COMPANY.phone}</div>
      </div>
    </div>
    <h1 className="cert-title">Report of Thorough Examination</h1>
    <p className="cert-comply">This report complies with the requirements of the Lifting Operations and Lifting Equipment Regulations 1998 and the Work at Height Regulations 2005</p>

    <table className="cert-t"><tbody>
      <tr>
        <td style={{ width: '35%' }}><div className="l">Date of Thorough Examination:</div><div className="v c">{lpFmt(ins.date)}</div></td>
        <td style={{ width: '31%' }}><div className="l">Date of Thorough Examination:</div><div className="v c">{lpFmt(ins.date)}</div></td>
        <td><div className="l">Report Number:</div><div className="v c">{ins.reportNo}</div></td>
      </tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr style={{ height: 120 }}>
        <td style={{ width: '35%' }}><div className="l">Name and Address of Employer for whom the thorough examination was made:</div>
          <div className="p">{cust.name}</div><div className="p">{cust.address}</div></td>
        <td><div className="l">Address of premises at which the examination was made:</div>
          <div className="p">{site.name}</div><div className="p">{site.address}</div></td>
      </tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr style={{ height: 124 }}>
        <td style={{ width: '35%' }}><div className="l">Description and Identification of the equipment:</div>
          <div className="v">{asset.description}</div>
          <div className="p">Asset ID Ref: <b>{asset.ref}</b></div>
          <div className="p">Asset Serial No: <b>{asset.serial}</b></div></td>
        <td style={{ width: '15%' }}><div className="l c">Safe Working Load (Kg):</div><div className="v c" style={{ marginTop: 34 }}>{asset.swl}</div></td>
        <td style={{ width: '26%' }}><div className="l c">Date of Manufacture:</div><div className="v c" style={{ marginTop: 34 }}>{asset.manuf}</div></td>
        <td><div className="l c">Date of Previous Thorough Examination:</div><div className="v c" style={{ marginTop: 14 }}>{lpFmt(ins.prevDate)}</div></td>
      </tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr style={{ height: 196 }}>
        <td style={{ width: '35%' }}>
          <div className="p">• Is this the first examination after installation or assembly at a new site or location?</div>
          <div className="v c">{yn(ins.firstExam)}</div>
          <div className="p" style={{ marginTop: 10 }}>• If the answer to the above is YES has the equipment been installed correctly?</div>
          <div className="v">{ins.installedOk}</div>
        </td>
        <td><div className="l">Was the examination carried out:</div>
          <div className="cert-yn">
            <div><span>• Within an interval of 6 months?</span><b>{yn(r === '6m')}</b></div>
            <div><span>• Within an interval of 12 months?</span><b>{yn(r === '12m')}</b></div>
            <div><span>• In accordance with an examination scheme?</span><b>{yn(r === 'scheme')}</b></div>
            <div><span>• After the occurrence of exceptional circumstances?</span><b>{yn(r === 'exceptional')}</b></div>
          </div>
        </td>
      </tr>
    </tbody></table>
    <table className="cert-t cert-def"><tbody>
      <tr><td style={{ width: '53%' }}>Identification of any part found to have a defect which is or could become a danger to persons and a description of the defect: (if none state NONE)</td><td className="v">{ins.defectDanger}</td><td style={{ width: '15%' }} /></tr>
      <tr><td>Is the above a defect which is not yet but could become a danger to persons: (If YES state the date by when)</td><td className="v">{ins.defectFuture}</td><td /></tr>
      <tr><td>Particulars of any repair, renewal or alteration required to remedy the defect identified above:</td><td className="v">{ins.repair}</td><td /></tr>
      <tr><td>Particulars of any tests carried out as part of the examination. (If None, state NONE)</td><td className="v">{ins.tests}</td><td /></tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr><td className="cert-safe-q">IS THIS EQUIPMENT SAFE TO OPERATE?</td><td className={'cert-safe-a ' + (ins.safe ? 'yes' : 'no')}>{ins.safe ? 'YES' : 'NO'}</td></tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr>
        <td rowSpan="2" style={{ width: '27%' }}><div className="l">Name &amp; Qualifications of person making this report:</div><div className="v c" style={{ marginTop: 18 }}>{insp.name}-{insp.quals}</div></td>
        <td style={{ width: '31%', height: 76 }}><div className="l">Name of person authenticating this report:</div><div className="v">{auth ? auth.name : <span className="cert-pending">Pending review</span>}</div></td>
        <td rowSpan="2"><div className="l">Latest date by which next thorough examination must be carried out:</div><div className="v c">{lpFmt(ins.next)}</div></td>
      </tr>
      <tr><td style={{ height: 52 }}><div className="cert-sigrow"><span className="l">Signature:</span>{auth && <img src="assets/cert-img-2.jpg" alt="signature" />}</div></td></tr>
    </tbody></table>
    <table className="cert-t"><tbody>
      <tr><td><div className="l">Name and address of employer or persons making and authenticating this report:</div><div className="v" style={{ marginTop: 6 }}>{LP_COMPANY.footer}</div></td></tr>
    </tbody></table>
    <div className="cert-verify"><QR text={`https://portal.larkineng.com/a/${asset.id}`} size={44} /><span>Verify this report online: portal.larkineng.com/a/{asset.id}<br />Electronically authenticated {auth ? '· ' + (ins.authAt || lpFmt(ins.date)) : '— not yet authenticated'}</span></div>
  </div>;
}

// Page 2 for checklist-based types (TH/FLT, MEWP, etc.)
function CertChecklist({ ins, asset }) {
  const t = lpType(ins.typeId); if (!t?.checklist) return null;
  return <div className="cert-page">
    <div className="cert-head sm"><div><div className="cert-p2t">Measurements and other examinations</div><div className="cert-p2s">{t.code}-FRM-R1 · Report in accordance with LOLER regs. 98{t.id === 't-thflt' ? ' & GN28' : ''} · Report {ins.reportNo}</div></div><img src="assets/cert-img-1.jpg" alt="" style={{ height: 30 }} /></div>
    <table className="cert-t cert-eq"><tbody>
      <tr><td><span className="l">Make</span><b>{asset.make || '\u2014'}</b></td><td><span className="l">Model</span><b>{asset.model || '\u2014'}</b></td><td><span className="l">Serial Number</span><b>{asset.serial}</b></td><td><span className="l">Manuf. Date</span><b>{asset.manuf}</b></td><td><span className="l">SWL</span><b>{asset.swl}</b></td></tr>
      {(() => { const ms = (lpType(ins.typeId)?.meters || []); const val = m => ins.meters?.[m.key] ? Number(ins.meters[m.key]).toLocaleString('en-GB') : m.key === 'hours' ? asset.hours : ''; const shown = ms.filter(m => val(m));
        return shown.length ? <tr>{shown.map(m => <td key={m.key}><span className="l">{m.label}</span><b>{val(m)} {m.unit}</b></td>)}<td colSpan={Math.max(1, 5 - shown.length)}><span className="l">Description</span><b>{asset.description}</b></td></tr> : null; })()}
    </tbody></table>
    <table className="cert-t cert-ck"><thead><tr><th style={{ width: 44 }}>Ref</th><th style={{ width: 150 }}>Section</th><th>Inspection Point</th><th style={{ width: 52 }}>Result</th><th style={{ width: 150 }}>Comments</th></tr></thead>
      <tbody>{t.checklist.map(([ref, sec, items]) => items.map((it, k) => { const id = `${ref}.${k + 1}`; const res = ins.results[id] || 'pass';
        return <tr key={id}>{k === 0 && <><td rowSpan={items.length} className="c">{ref}</td><td rowSpan={items.length}><b>{sec}</b></td></>}<td><span className="cert-ckid">{id}</span> {it}</td><td className={'c res-' + res}>{res === 'pass' ? '\u2713' : res === 'fail' ? '\u2717' : 'N/A'}</td><td className="cmt">{ins.comments?.[id] || ''}</td></tr>; }))}</tbody></table>
    <div className="cert-decl"><b>DECLARATION BY THE COMPETENT PERSON</b><p>I hereby declare that the equipment described in this report was thoroughly examined in line with the above.</p>
      {[['none', 'No faults have been detected.'], ['faults', 'Faults have been detected and the above actions are required within the time limits specified.'], ['stop', 'The equipment must not be used until the above recommendations are carried out.']].map(([k, l]) => <div key={k} className="cert-box"><span>{ins.declaration === k ? '\u2713' : ''}</span>{l}</div>)}
    </div>
  </div>;
}

function CertProof({ ins, asset }) {
  const cust = lpCust(asset.customerId); const site = lpSite(asset.siteId); const insp = lpUser(ins.inspector);
  const rows = [['Client', cust.name], ['Address of Client', cust.address], ['Address of Premises At Which Load Test Took Place', site.address], ['Proof Load Test Date', lpFmt(ins.date)], ['Item Description', asset.description], ['Serial Number', asset.serial], ['Manufacturer', asset.make], ['WLL', asset.swl], ['Proof Load Percentage of WLL', (ins.pct || 125) + '%'], ['Proof Load Applied', ins.applied || '\u2014'], ['Any Details of The Test', ins.tests], ['Observations/Defects', ins.defectDanger], ['Has the Item Passed the Load Test?', ins.safe ? 'YES' : 'NO'], ['Engineer Carrying Out the Test', `${insp.name} — ${insp.quals}`]];
  return <div className="cert-page">
    <div className="cert-head"><img className="cert-leea" src="assets/cert-img-0.jpg" alt="" /><div className="cert-brand"><img src="assets/cert-img-1.jpg" alt="" /><div className="cert-strap">{LP_COMPANY.strap}</div><div className="cert-tel">T:{LP_COMPANY.phone}</div></div></div>
    <h1 className="cert-title">Proof Load Test Certificate</h1>
    <p className="cert-comply">Certificate No: {ins.reportNo} &nbsp; LES Job No: {ins.job} &nbsp;—&nbsp; In line with LOLER 1998 &amp; PUWER 1998</p>
    <table className="cert-t cert-def"><tbody>{rows.map(([l, v]) => <tr key={l}><td style={{ width: '42%' }}>{l}:</td><td className="v">{v}</td></tr>)}</tbody></table>
    <table className="cert-t"><tbody><tr><td><div className="l">Name and address of employer or persons making and authenticating this report:</div><div className="v">{LP_COMPANY.footer}</div></td></tr></tbody></table>
  </div>;
}

function CertMaint({ ins, asset }) {
  const t = lpType(ins.typeId); const insp = lpUser(ins.inspector);
  return <div className="cert-page">
    <div className="cert-head sm"><div><div className="cert-p2t">{t.name}</div><div className="cert-p2s">{t.code}-FRM-R1</div></div><img src="assets/cert-img-1.jpg" alt="" style={{ height: 30 }} /></div>
    <table className="cert-t cert-eq"><tbody>
      <tr><td><span className="l">Asset No.</span><b>{asset.id}</b></td><td><span className="l">Serial No.</span><b>{asset.serial}</b></td><td><span className="l">Inspection Date</span><b>{lpFmt(ins.date)}</b></td></tr>
      <tr><td><span className="l">Type / Model</span><b>{asset.make} {asset.model}</b></td><td><span className="l">Name</span><b>{insp.name}</b></td><td><span className="l">Job Title</span><b>Plant Fitter</b></td></tr>
    </tbody></table>
    <table className="cert-t cert-ck"><thead><tr><th>Inspection Point</th><th style={{ width: 52 }}>Tick</th><th style={{ width: 200 }}>Comments</th></tr></thead>
      <tbody>{t.checklist[0][2].map((it, k) => { const id = `M.${k + 1}`; const res = ins.results[id] || 'pass'; return <tr key={id}><td>{it}</td><td className={'c res-' + res}>{res === 'pass' ? '\u2713' : res === 'fail' ? '\u2717' : 'N/A'}</td><td className="cmt">{ins.comments?.[id] || ''}</td></tr>; })}</tbody></table>
  </div>;
}

function CertDoc({ ins, asset }) {
  const t = lpType(ins.typeId);
  if (t.template === 'proof') return <CertProof ins={ins} asset={asset} />;
  if (t.template === 'checksheet') return <CertMaint ins={ins} asset={asset} />;
  return <><CertLEEA ins={ins} asset={asset} draft={ins.status !== 'issued'} /><CertChecklist ins={ins} asset={asset} /></>;
}

// Full-screen viewer with zoom-to-fit, print
function CertViewer({ insId, onClose, actions }) {
  const { s } = useLP(); const ins = s.inspections.find(i => i.id === insId); const asset = s.assets.find(a => a.id === ins.assetId);
  const wrap = React.useRef(); const [scale, setScale] = React.useState(1);
  React.useEffect(() => { const fit = () => { if (!wrap.current) return; setScale(Math.min(1, (wrap.current.clientWidth - 32) / 794)); }; fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit); }, []);
  React.useEffect(() => { const k = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const t = lpType(ins.typeId);
  return ReactDOM.createPortal(<div className="cert-viewer">
    <div className="cert-vbar">
      <button className="lp-x" onClick={onClose} aria-label="Close"><Ico n="back" /></button>
      <div className="cert-vt"><b>{t.template === 'proof' ? 'Proof Load Test' : t.kind === 'maint' ? 'Maintenance Check' : 'Report of Thorough Examination'} {ins.reportNo}</b><small>{asset.description} · {asset.id}</small></div>
      <div className="cert-va">{actions}{ins.status === 'issued' && <span className="cert-lock" title="Certificates are issued as locked PDFs: no editing, copying of form fields or annotation"><Ico n="lock" s={12} />Locked PDF</span>}<Btn kind="ghost-d" icon="down" disabled={ins.status !== 'issued'} onClick={() => window.dispatchEvent(new CustomEvent('lp-toast', { detail: `Certificate ${ins.reportNo.replace('/', '')}.pdf downloaded (locked, read-only)` }))}>Download PDF</Btn><Btn kind="ghost-d" icon="print" onClick={() => window.print()}>Print</Btn></div>
    </div>
    <div className="cert-scroll" ref={wrap}><div className="cert-stack" style={{ zoom: scale }}><CertDoc ins={ins} asset={asset} /></div></div>
  </div>, document.getElementById('lp-portal'));
}

Object.assign(window, { CertLEEA, CertChecklist, CertProof, CertMaint, CertDoc, CertViewer });
