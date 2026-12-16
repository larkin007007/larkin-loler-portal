// ───────────────────────────────────────────────────────────
// Merge the legacy import (lp-realdata.js → window.LP_REAL) into the
// seed arrays. Runs after lp-data + lp-locdata, before lp-core.
// Data set switch: Tweaks → "Sample data" (stored in localStorage).
// ───────────────────────────────────────────────────────────
(function () {
  const pick = localStorage.getItem('lp-dataset') || (window.LP_TWEAKS && window.LP_TWEAKS.dataset) || 'legacy';
  window.LP_DATASET = pick;
  const R = window.LP_REAL;
  if (pick !== 'legacy' || !R) return;

  // A non-staff, non-customer user so legacy certificates have a name to print.
  LP_USERS.push({ id: 'u-legacy', name: 'Legacy system', role: 'legacy', quals: 'Imported record', initials: 'LG', email: '', status: 'active' });

  R.customers.forEach(([id, name, address]) => LP_CUSTOMERS.push({ id, name, address: address || 'Address to be confirmed', legacy: true }));
  R.sites.forEach(([id, customerId, name]) => LP_SITES.push({ id, customerId, name, address: 'Site address to be confirmed', legacy: true }));
  R.locations.forEach(([id, customerId, parentId, name]) => { if (!LP_LOCATIONS.some(l => l.id === id)) LP_LOCATIONS.push({ id, customerId, parentId: parentId || null, name }); });

  const byAsset = {};
  R.inspections.forEach(r => { (byAsset[r[0]] = byAsset[r[0]] || []).push(r); });

  R.assets.forEach(([id, customerId, siteId, t, description, serial, swl, ref, assigned, locationId, rawloc, conf]) => {
    const hist = (byAsset[id] || []).slice().sort((a, b) => a[2].localeCompare(b[2]));
    const attrs = {};
    if (assigned) attrs.assigned = assigned;
    attrs.notes = 'Imported from legacy system · location "' + rawloc + '"' + (conf === 'Low' || conf === 'None' ? ' · customer to be confirmed' : '');
    LP_ASSETS.push({
      id, tag: '', customerId, siteId, typeId: t === 'g' ? 't-gen' : 't-leea', description, ref: ref || '', serial, swl: swl || '',
      manuf: '', make: '', last: hist.length ? hist[hist.length - 1][2] : '', locationId: locationId || null, attrs, legacy: true,
    });
  });

  const seed = window.lpSeedInspections;
  window.lpSeedInspections = function () {
    const out = seed();
    R.inspections.forEach(([assetId, cert, date, prev, next, ivl, pass], k) => {
      out.push({
        id: 'ins-lg-' + k, reportNo: cert, job: '', assetId, typeId: LP_ASSETS.find(a => a.id === assetId)?.typeId || 't-leea',
        date, prevDate: prev || null, reason: ivl === 6 ? '6m' : ivl === 12 ? '12m' : 'scheme', firstExam: false, installedOk: 'N/A',
        defectDanger: pass ? 'NONE' : 'Failed examination. Details not held in legacy export', defectFuture: 'N/A', repair: pass ? 'N/A' : 'See original certificate',
        tests: 'Visual,Functional', safe: !!pass, next, inspector: 'u-legacy', authoriser: 'u-legacy', status: 'issued',
        results: {}, defects: [], declaration: pass ? 'none' : 'faults', legacy: true,
      });
    });
    return out;
  };
})();
