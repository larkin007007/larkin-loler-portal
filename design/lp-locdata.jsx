// ───────────────────────────────────────────────────────────
// Locations (system-only, never printed on certificates) and
// extended asset attributes beyond the certificate fields.
// ───────────────────────────────────────────────────────────
const LP_LOCATIONS = [
  // Larkin Hire
  { id: 'l-lar-shop', customerId: 'c-lar', parentId: null, name: 'Walney Rd hire shop' },
  { id: 'l-lar-rack1', customerId: 'c-lar', parentId: 'l-lar-shop', name: 'Rigging rack 1' },
  { id: 'l-lar-rack2', customerId: 'c-lar', parentId: 'l-lar-shop', name: 'Rigging rack 2' },
  { id: 'l-lar-returns', customerId: 'c-lar', parentId: 'l-lar-shop', name: 'Returns bay' },
  { id: 'l-lar-onhire', customerId: 'c-lar', parentId: null, name: 'On hire' },
  { id: 'l-lar-onhire-a', customerId: 'c-lar', parentId: 'l-lar-onhire', name: 'Barrow Waterfront project' },
  // Orsted
  { id: 'l-ors-wods', customerId: 'c-ors', parentId: null, name: 'WODS base' },
  { id: 'l-ors-quay', customerId: 'c-ors', parentId: 'l-ors-wods', name: 'Quayside' },
  { id: 'l-ors-ws', customerId: 'c-ors', parentId: 'l-ors-wods', name: 'Workshop' },
  { id: 'l-ors-loft', customerId: 'c-ors', parentId: 'l-ors-ws', name: 'Rigging loft' },
  // Dennison
  { id: 'l-den-works', customerId: 'c-den', parentId: null, name: 'Caton Rd works' },
  { id: 'l-den-wood', customerId: 'c-den', parentId: 'l-den-works', name: 'Woodshop' },
  { id: 'l-den-steel', customerId: 'c-den', parentId: 'l-den-works', name: 'Steel area' },
  { id: 'l-den-yard', customerId: 'c-den', parentId: null, name: 'Yard' },
  // GAC
  { id: 'l-gac-bos', customerId: 'c-gac', parentId: null, name: 'BOS Precious' },
  { id: 'l-gac-deck', customerId: 'c-gac', parentId: 'l-gac-bos', name: 'Deck stores' },
  // Leck
  { id: 'l-leck-iron', customerId: 'c-leck', parentId: null, name: 'Ironworks Rd depot' },
  { id: 'l-leck-plant', customerId: 'c-leck', parentId: 'l-leck-iron', name: 'Plant compound' },
  { id: 'l-leck-stores', customerId: 'c-leck', parentId: 'l-leck-iron', name: 'Stores' },
  { id: 'l-leck-cageA', customerId: 'c-leck', parentId: 'l-leck-stores', name: 'Lifting cage A' },
  { id: 'l-leck-cageB', customerId: 'c-leck', parentId: 'l-leck-stores', name: 'Lifting cage B' },
  { id: 'l-leck-sites', customerId: 'c-leck', parentId: null, name: 'Live sites' },
  { id: 'l-leck-marina', customerId: 'c-leck', parentId: 'l-leck-sites', name: 'Marina Village Ph.2' },
];

// Attribute definitions. customerId = null → available to every customer.
// type: text | number | date | select
const LP_ATTR_DEFS = [
  { key: 'dept', label: 'Department', type: 'select', options: ['Operations', 'Hire fleet', 'Maintenance', 'Stores', 'Marine'], customerId: null },
  { key: 'assigned', label: 'Assigned to', type: 'text', customerId: null },
  { key: 'colour', label: 'Colour / marking', type: 'text', customerId: null },
  { key: 'length', label: 'Length / reach', type: 'text', customerId: null },
  { key: 'weight', label: 'Self weight', type: 'text', customerId: null },
  { key: 'supplier', label: 'Supplier', type: 'text', customerId: null },
  { key: 'purchased', label: 'Purchase date', type: 'date', customerId: null },
  { key: 'cost', label: 'Purchase cost (£)', type: 'number', customerId: null },
  { key: 'warranty', label: 'Warranty expiry', type: 'date', customerId: null },
  { key: 'notes', label: 'Notes', type: 'text', customerId: null },
  { key: 'costcode', label: 'Cost code', type: 'text', customerId: 'c-leck' },
];

const LP_ASSET_EXTRA = {
  'LES-0143': { loc: 'l-lar-rack1', attrs: { dept: 'Hire fleet', colour: 'Yellow tag', length: '10 m', weight: '5.4 kg', supplier: 'Arco', purchased: '2021-04-12', cost: 389, warranty: '2026-04-12' } },
  'LES-0151': { loc: 'l-lar-rack1', attrs: { dept: 'Hire fleet', colour: 'Green tag', length: '2 m legs', weight: '24 kg', supplier: 'Lifting Gear Direct', purchased: '2022-02-03', cost: 612 } },
  'LES-0152': { loc: 'l-lar-returns', attrs: { dept: 'Hire fleet', weight: '410 kg', supplier: 'In-house', purchased: '2019-06-20', notes: 'Gate hinge repainted 2025' } },
  'LES-0160': { loc: 'l-lar-onhire-a', attrs: { dept: 'Hire fleet', assigned: 'Leck Construction', weight: '153 kg', supplier: 'Genie UK', purchased: '2018-09-01', cost: 4250 } },
  'LES-0161': { loc: 'l-lar-onhire-a', attrs: { dept: 'Hire fleet', assigned: 'Leck Construction', weight: '1,237 kg', supplier: 'Genie UK', purchased: '2016-05-11', cost: 9800 } },
  'LES-0204': { loc: 'l-ors-loft', attrs: { dept: 'Marine', colour: 'Violet', length: '3 m', supplier: 'SpanSet', purchased: '2025-03-14', cost: 38 } },
  'LES-0207': { loc: 'l-ors-quay', attrs: { dept: 'Operations', assigned: 'Truck WODS-2', weight: '1,890 kg', supplier: 'HIAB', purchased: '2017-11-02', cost: 42000, notes: 'Mounted on DAF CF reg PN17 XKD' } },
  'LES-0311': { loc: 'l-den-wood', attrs: { dept: 'Operations', assigned: 'J. Pearson', colour: 'Blue', length: '1.8 m', supplier: 'Miller', purchased: '2023-01-20', cost: 64 } },
  'LES-0312': { loc: 'l-den-steel', attrs: { dept: 'Operations', weight: '1,360 kg', supplier: 'Skyjack', purchased: '2019-07-08', cost: 8600, warranty: '2022-07-08' } },
  'LES-0315': { loc: 'l-den-yard', attrs: { dept: 'Stores', assigned: 'Yard team', weight: '3,040 kg', supplier: 'Toyota MH', purchased: '2020-02-17', cost: 21500 } },
  'LES-0402': { loc: 'l-gac-deck', attrs: { dept: 'Marine', colour: 'Violet', length: '2 m', supplier: 'Lift-Tex', purchased: '2023-03-01', cost: 22 } },
  'LES-0501': { loc: 'l-leck-cageA', attrs: { dept: 'Stores', length: '3 m', supplier: 'Bridon', purchased: '2025-01-13', cost: 145, costcode: 'LC-OH-201' } },
  'LES-0505': { loc: 'l-leck-plant', attrs: { dept: 'Operations', assigned: 'D. Fell', weight: '7,600 kg', supplier: 'JCB Finance', purchased: '2021-03-30', cost: 68500, warranty: '2024-03-30', costcode: 'LC-PL-114' } },
  'LES-0508': { loc: null, attrs: { dept: 'Operations', weight: '8,300 kg', supplier: 'Kubota UK', purchased: '2020-05-04', cost: 54900, costcode: 'LC-PL-109', notes: 'Returned from Marina site — not yet allocated' } },
};
LP_ASSETS.forEach(a => { const x = LP_ASSET_EXTRA[a.id]; a.locationId = x ? x.loc : null; a.attrs = x ? { ...x.attrs } : {}; });

// ── helpers (pure) ────────────────────────────────────────────
const lpLocPath = (locs, id) => { const out = []; let l = locs.find(x => x.id === id); let g = 0; while (l && g++ < 20) { out.unshift(l.name); l = locs.find(x => x.id === l.parentId); } return out; };
const lpLocDescIds = (locs, id) => { const res = [id]; for (let i = 0; i < res.length; i++) locs.forEach(l => { if (l.parentId === res[i]) res.push(l.id); }); return res; };
const lpLocFlat = (locs, customerId) => {
  const out = []; const walk = (pid, d) => locs.filter(l => l.customerId === customerId && l.parentId === pid).sort((a, b) => a.name.localeCompare(b.name)).forEach(l => { out.push({ ...l, depth: d }); walk(l.id, d + 1); });
  walk(null, 0); return out;
};

Object.assign(window, { LP_LOCATIONS, LP_ATTR_DEFS, lpLocPath, lpLocDescIds, lpLocFlat });
