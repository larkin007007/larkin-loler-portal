// ───────────────────────────────────────────────────────────
// Larkin Inspection Portal — seed data
// Dates are ISO strings; "today" in the prototype is 2026-12-14
// ───────────────────────────────────────────────────────────
const LP_TODAY = '2026-12-14';

const LP_COMPANY = {
  name: 'Larkin Eng Services Limited',
  short: 'Larkin Eng Services',
  strap: 'ENGINEERED SOLUTIONS PARTNER',
  phone: '+44 (0)1229 822979',
  email: 'inspections@larkineng.com',
  web: 'www.larkineng.com',
  address: 'Walney Road, Barrow-In-Furness, Cumbria, LA14 5UY, United Kingdom',
  footer: 'Larkin Eng Services Limited, Walney Road, , Barrow-In-Furness, Cumbria, LA14 5UY, United Kingdom',
};

// role: admin (main administrator) | inspector | viewer (staff, view-only) | customer
// customer access: [{ customerId, admin, locations: null = all | [locationIds] }]
const LP_USERS = [
  { id: 'u-rob', name: 'Robert Larkin', role: 'admin', quals: 'Authorising Engineer', initials: 'RL', email: 'rob@larkineng.com', status: 'active' },
  { id: 'u-chris', name: 'Chris Larkin', role: 'inspector', quals: 'LEEA 33361', initials: 'CL', email: 'chris@larkineng.com', status: 'active' },
  { id: 'u-jamie', name: 'Jamie Tyson', role: 'inspector', quals: 'LEEA 41207', initials: 'JT', email: 'jamie@larkineng.com', status: 'active' },
  { id: 'u-helen', name: 'Helen Grice', role: 'viewer', quals: 'Compliance reporting', initials: 'HG', email: 'helen@larkineng.com', status: 'active', customers: ['c-ors', 'c-den', 'c-leck'] },
  { id: 'u-mark', name: 'Mark Peel', role: 'customer', customerId: 'c-leck', initials: 'MP', email: 'm.peel@leckconstruction.co.uk', status: 'active', access: [{ customerId: 'c-leck', admin: true, locations: null }, { customerId: 'c-lar', admin: false, locations: null }] },
  { id: 'u-dave', name: 'Dave Fell', role: 'customer', customerId: 'c-leck', initials: 'DF', email: 'd.fell@leckconstruction.co.uk', status: 'active', access: [{ customerId: 'c-leck', admin: false, locations: ['l-leck-plant'] }], createdBy: 'Mark Peel' },
  { id: 'u-lucy', name: 'Lucy Barnes', role: 'customer', customerId: 'c-leck', initials: 'LB', email: 'l.barnes@leckconstruction.co.uk', status: 'invited', access: [{ customerId: 'c-leck', admin: false, locations: ['l-leck-stores', 'l-leck-marina'] }], createdBy: 'Mark Peel' },
  { id: 'u-sarah', name: 'Sarah Holt', role: 'customer', customerId: 'c-den', initials: 'SH', email: 'sarah.holt@dennisontrailers.co.uk', status: 'active', access: [{ customerId: 'c-den', admin: true, locations: null }] },
  { id: 'u-amy', name: 'Amy Ward', role: 'customer', customerId: 'c-ors', initials: 'AW', email: 'amwar@orsted.com', status: 'active', access: [{ customerId: 'c-ors', admin: true, locations: null }] },
  { id: 'u-tom', name: 'Tom Reid', role: 'customer', customerId: 'c-gac', initials: 'TR', email: 't.reid@gac.com', status: 'active', access: [{ customerId: 'c-gac', admin: false, locations: null }, { customerId: 'c-ors', admin: false, locations: ['l-ors-quay'] }] },
];

const LP_CUSTOMERS = [
  { id: 'c-lar', name: 'Larkin Hire', address: 'Larkin Eng Services Limited, Walney Road, Barrow In Furness, Cumbria, LA14 5UY' },
  { id: 'c-ors', name: 'Orsted', address: '1 Ramsey Way, Barrow In Furness, Cumbria, LA14 2GR' },
  { id: 'c-den', name: 'Dennison Trailers Ltd', address: 'Caton Road, Lancaster, LA1 3PE' },
  { id: 'c-gac', name: 'Gac Shipping', address: 'GAC House, Unit A, Inchyra Business Park, Bo\u2019ness Road, Grangemouth, FK3 9XF' },
  { id: 'c-leck', name: 'Leck Construction Ltd', address: 'Ironworks Rd, Barrow-in-Furness, LA14 2PQ' },
];

const LP_SITES = [
  { id: 's-lar', customerId: 'c-lar', name: 'Larkin Hire Shop', address: 'Larkin Hire, Walney Road, Barrow In Furness, Cumbria, LA14 5UY' },
  { id: 's-ors', customerId: 'c-ors', name: 'WODS', address: 'Ramsey Way, Barrow in Furness, Cumbria, LA14 2GR' },
  { id: 's-den', customerId: 'c-den', name: 'Dennison Trailers Ltd', address: 'Caton Road, Lancaster, LA1 3PE' },
  { id: 's-gac', customerId: 'c-gac', name: 'BOS PRECIOUS', address: 'GAC House, Unit A, Inchyra Business Park, Bo\u2019ness Road, Grangemouth, FK3 9XF' },
  { id: 's-leck', customerId: 'c-leck', name: 'Leck Construction Ltd', address: 'Ironworks Rd, Barrow-in-Furness, LA14 2PQ' },
];

// ── Checklists lifted from the QC-LARK forms ──────────────────
const CK_THFLT = [
  ['5.1', 'Load Handling', ['Chains', 'Mast & Fork Carriage', 'Hydraulic Couplings and Hoses', 'Fork Arms', 'Attachments', 'Operation']],
  ['5.2', 'Braking', ['Visual Check', 'Cables & Linkages', 'Pedals and Levers', 'Performance, parking & service brakes', 'Brake Fluid']],
  ['5.3', 'Steering', ['Mechanical components', 'Hydraulic Couplings and Hoses', 'Operation - mechanical systems']],
  ['5.4', 'Traction I.C.E./Electric', ['Prime mover & transmission', 'Controls, cables & linkages', 'Exhaust system & emissions', 'Battery & cables', 'Tyres', 'Wheels', 'Operation']],
  ['5.5', 'Safety Systems', ['Operation visual & audible warnings', 'Operation of interlocks', 'Electrical circuits', 'Security & mounting of capacity & data plates', 'Security & mounting of control function markings', 'Lighting, wipers & mirrors', 'Wire guidance systems & aisle interlocks']],
  ['5.6', 'Structure', ['Chassis', 'Overhead guard', 'Load backrest extension', 'Security of all fastenings', 'Seating/platform', 'Body/Paintwork Condition', 'ID Plate/Decals']],
];
const CK_MEWP = [
  ['5.1', 'Documentation', ['Current thorough examination certificate (within last six months)', 'Manufacturer\u2019s operator manual', 'Rescue plan']],
  ['5.2', 'Wheels/tyres', ['Wheel security (nuts, retainers: loose, damaged, missing)', 'Tyre pressure (pneumatic, foam filled or solid)', 'Cuts, splits, exposed braiding, damaged rims']],
  ['5.3', 'Engine/power source', ['Fluid levels (engine oil, coolant, fuel)', 'Fluid leakage on ground and around engine', 'Battery (electrolyte, security and charging plug condition)']],
  ['5.4', 'Hoses and cables', ['Hydraulic fluid level', 'Leaks (hoses, pipe connections, rams, cylinders)', 'Security and condition (cuts, chaffing, bulges)', 'Power track cable trays (free from damage and debris)']],
  ['5.5', 'Outriggers, stabilisers', ['General condition, pins/retainers, footplate', 'Spreader plates (present, condition, secure for travel)', 'Interlocks (functioning, engaged)']],
  ['5.6', 'Chassis, boom and scissor pack', ['General condition (damage, misalignment, corrosion)', 'Cracks in welds', 'Pins, retainers and chains (security, signs of wear)', 'Canopies, guards, engine covers (security and condition)']],
  ['5.7', 'Platform or cage', ['Steps for access/egress (secure, undamaged, clear)', 'Entrance gate, guard rails and retaining pins', 'Harness anchor points', 'Clear of rubbish, debris and obstructions']],
  ['5.8', 'Decals and signage', ['ID plate, safety, warning and information decals (legible)']],
  ['5.9', 'Function checks (G) & (P)', ['Security device (power isolator, keypad, smart card)', 'Function enable (ignition key, foot switch, hold to run device)', 'Emergency stops and emergency lowering system', 'All switches, function controls (move freely, do not stick)', 'Lifting functions (raise, lower, slew, tele-out, tele-in)', 'Travel functions (forward, reverse, steer, brakes)', 'Elevated drive speed (reduced or prevented)', 'Lights, beacons, warning devices', 'Alarms (tilt, descent and travel)', 'Limit switches (e.g. descent, load, outreach, rotation)', 'Pothole protection device (fully deploys and retracts)', 'Oscillating axle locks, extending axles']],
];
const CK_EXC = [
  ['5.1', 'Lifting Duty', ['Quick hitch & locking device', 'Lifting point / eye & shackle', 'Hose burst check valves', 'Overload warning device', 'Rated capacity chart displayed']],
  ['5.2', 'Boom, Dipper & Bucket', ['Boom & dipper structure', 'Pins, bushes & retainers', 'Hydraulic rams', 'Hydraulic couplings and hoses']],
  ['5.3', 'Slew & Undercarriage', ['Slew ring & bolts', 'Tracks / rollers / idlers', 'Travel & slew brakes']],
  ['5.4', 'Safety Systems', ['Operation visual & audible warnings', 'Isolation lever / interlocks', 'Lighting, mirrors & cameras', 'ROPS / FOPS structure']],
  ['5.5', 'Structure', ['Chassis & counterweight', 'Security of all fastenings', 'ID Plate/Decals']],
];
const CK_GENIE = [
  ['5.1', 'Structure', ['Base & legs', 'Mast sections & interlocks', 'Load forks / platform', 'Castors & brakes']],
  ['5.2', 'Lifting Mechanism', ['Winch & brake', 'Wire rope & terminations', 'Pulleys / sheaves', 'Load test to SWL']],
  ['5.3', 'Safety', ['Mast locks', 'ID Plate/Decals', 'Operator manual present']],
];
const CK_HIAB = [
  ['5.1', 'Crane Structure', ['Column & base mounting bolts', 'Boom sections & wear pads', 'Pins, bushes & retainers', 'Slew mechanism']],
  ['5.2', 'Hydraulics', ['Rams & holding valves', 'Hoses, couplings & pipework', 'Control valve & levers']],
  ['5.3', 'Stabilisers', ['Legs & extension beams', 'Interlocks', 'Spreader pads']],
  ['5.4', 'Safety Systems', ['Rated capacity limiter / LMI', 'Emergency stop', 'Load chart & decals', 'Hook & safety catch']],
];
const CK_GENERIC = [
  ['5.1', 'Structure', ['General condition', 'Security of all fastenings', 'ID Plate/Decals']],
  ['5.2', 'Lifting Function', ['Load bearing components', 'Controls', 'Operation']],
  ['5.3', 'Safety Systems', ['Warnings & interlocks', 'Emergency stops']],
];
const CK_MAINT_TH = [
  ['M', 'Maintenance', ['ROTE (QC-LARK-058-FRM) in-date?', 'Chassis / Body / Paintwork Condition', 'Brake Function Test', 'Hand Brake Test', 'Electric Cables', 'Grease all Points', 'Lights / Indicators / Mirrors / Wipers', 'Warning Devices / Beacon / Horn etc.', 'Security Devices / Emergency Stops', 'Ingres Egress Steps / Handles', 'Seat & Seat Belt', 'Hydraulic Cylinders', 'Hydraulic Hoses', 'Hydraulic Couplings', 'Boom Condition / Function', 'Battery and Terminals', 'Engine Oil, Coolant', 'Decals / Labels / I.D. Plate', 'Springs and Fixings', 'Tyre Condition', 'Tyre Pressure', 'Wheel Bearings', 'Wheel Nuts', 'Wheel Torque Indictors', 'Attachment \u2013 Tool (Fork etc.)', 'Start-up/Operation (no unusual sounds)']],
];

// kind: rote | maint | proof   template: leea | checksheet | proof
const LP_TYPES = [
  { id: 't-leea', code: 'LEEA ROTE', name: 'Lifting Accessories & PPE', kind: 'rote', interval: 6, template: 'leea', checklist: null, appliesTo: 'Slings, chains, shackles, harnesses, fall arrest', status: 'live' },
  { id: 't-thflt', code: 'QC-LARK-058', name: 'Telehandler & FLT', kind: 'rote', interval: 12, template: 'leea', checklist: CK_THFLT, appliesTo: 'Telehandlers, fork lift trucks', status: 'live' },
  { id: 't-mewp', code: 'QC-LARK-061', name: 'MEWP / Scissor Lift', kind: 'rote', interval: 6, template: 'leea', checklist: CK_MEWP, appliesTo: 'Booms, scissor lifts, vertical masts', status: 'live' },
  { id: 't-exc', code: 'QC-LARK-087', name: 'Excavator (lifting duty)', kind: 'rote', interval: 12, template: 'leea', checklist: CK_EXC, appliesTo: '360 & mini excavators used for lifting', status: 'live' },
  { id: 't-genie', code: 'QC-LARK-092', name: 'Genie Hoist', kind: 'rote', interval: 6, template: 'leea', checklist: CK_GENIE, appliesTo: 'Material lifts', status: 'live' },
  { id: 't-hiab', code: 'QC-LARK-120', name: 'HIAB / Lorry Loader', kind: 'rote', interval: 6, template: 'leea', checklist: CK_HIAB, appliesTo: 'Vehicle-mounted loader cranes', status: 'live' },
  { id: 't-gen', code: 'QC-LARK-100', name: 'Generic Lifting Equipment', kind: 'rote', interval: 12, template: 'leea', checklist: CK_GENERIC, appliesTo: 'Anything not covered above', status: 'live' },
  { id: 't-proof', code: 'PLT', name: 'Proof Load Test', kind: 'proof', interval: 0, template: 'proof', checklist: null, appliesTo: 'Test certificate (LOLER & PUWER 1998)', status: 'live' },
  { id: 't-m-th', code: 'QC-LARK-054', name: 'Maintenance Check \u2014 Telehandler', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Telehandlers', status: 'live' },
  { id: 't-m-exc', code: 'QC-LARK-055', name: 'Maintenance Check \u2014 Excavator', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Excavators', status: 'live' },
  { id: 't-m-gen', code: 'QC-LARK-056', name: 'Maintenance Check \u2014 Generator', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Generators', status: 'live' },
  { id: 't-m-flt', code: 'QC-LARK-060', name: 'Maintenance Check \u2014 FLT', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Fork lift trucks', status: 'live' },
  { id: 't-m-tr', code: 'QC-LARK-090', name: 'Maintenance Check \u2014 Trailer', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Trailers', status: 'live' },
  { id: 't-m-lt', code: 'QC-LARK-091', name: 'Maintenance Check \u2014 Lighting Tower', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Lighting towers', status: 'live' },
  { id: 't-m-genie', code: 'QC-LARK-098', name: 'Maintenance Check \u2014 Genie Hoist', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'Genie hoists', status: 'live' },
  { id: 't-m-mewp', code: 'QC-LARK-116', name: 'Maintenance Check \u2014 MEWP', kind: 'maint', interval: 3, template: 'checksheet', checklist: CK_MAINT_TH, appliesTo: 'MEWPs', status: 'live' },
];

// last = last issued ROTE date
const LP_ASSETS = [
  { id: 'LES-0143', tag: '04:A3:1F:22:9B:61:80', customerId: 'c-lar', siteId: 's-lar', typeId: 't-leea', description: 'PPE, Fall Arrest Block, 10Mtrs', ref: '', serial: '0043', swl: '140kg', manuf: '2021', make: '3M DBI-SALA', last: '2026-08-14' },
  { id: 'LES-0151', tag: '04:A3:1F:22:9B:61:88', customerId: 'c-lar', siteId: 's-lar', typeId: 't-leea', description: '4 Leg Chain Sling, 8mm', ref: 'CS-08', serial: 'G8-4L-2207', swl: '3150kg', manuf: '2022', make: 'Gunnebo', last: '2026-03-18' },
  { id: 'LES-0152', tag: '04:A3:1F:22:9B:61:8C', customerId: 'c-lar', siteId: 's-lar', typeId: 't-leea', description: 'LIFTING CAGE', ref: 'CAGE-2', serial: 'LC-1022', swl: '1000kg', manuf: '2019', make: 'Larkin Fabrication', last: '2026-07-02' },
  { id: 'LES-0160', tag: '04:A3:1F:22:9B:62:01', customerId: 'c-lar', siteId: 's-lar', typeId: 't-genie', description: 'Genie Hoist GL-8', ref: 'HIRE-GL8-3', serial: 'GL08-11873', swl: '454kg', manuf: '2018', make: 'Genie', model: 'GL-8', last: '2026-11-20' },
  { id: 'LES-0161', tag: '04:A3:1F:22:9B:62:05', customerId: 'c-lar', siteId: 's-lar', typeId: 't-mewp', description: 'MEWP, Scissors \u2014 Genie GS-1932', ref: 'HIRE-SC-7', serial: 'GS3016A-90812', swl: '227kg', manuf: '2016', make: 'Genie', model: 'GS-1932', last: '2026-10-01' },
  { id: 'LES-0204', tag: '04:B7:22:10:4C:11:02', customerId: 'c-ors', siteId: 's-ors', typeId: 't-leea', description: 'Roundsling, Violet, 3Mtr ewl', ref: '', serial: 'RS1-3M-0291', swl: '1000kg', manuf: '2025', make: 'SpanSet', last: '2026-11-05' },
  { id: 'LES-0207', tag: '04:B7:22:10:4C:11:0A', customerId: 'c-ors', siteId: 's-ors', typeId: 't-hiab', description: 'HIAB 166 Lorry Loader', ref: 'WODS-TRK-2', serial: 'HB166-55120', swl: '3200kg', manuf: '2017', make: 'HIAB', model: 'X-HiDuo 166', last: '2026-06-12' },
  { id: 'LES-0311', tag: '04:C1:09:7E:2A:33:10', customerId: 'c-den', siteId: 's-den', typeId: 't-leea', description: 'PPE, Lanyard, (Absorber)', ref: 'woodshop 1', serial: 'LY-2209-14', swl: '136kg', manuf: '2023', make: 'Miller', last: '2026-08-25' },
  { id: 'LES-0312', tag: '04:C1:09:7E:2A:33:14', customerId: 'c-den', siteId: 's-den', typeId: 't-mewp', description: 'MEWP, Scissors', ref: 'Steel Area', serial: 'SJ3219-2201', swl: '230 kg', manuf: '2019', make: 'Skyjack', model: 'SJIII 3219', last: '2026-08-25' },
  { id: 'LES-0315', tag: '04:C1:09:7E:2A:33:20', customerId: 'c-den', siteId: 's-den', typeId: 't-thflt', description: 'Fork Lift Truck \u2014 Toyota 8FBE18', ref: 'FLT-1', serial: '8FBE18-60719', swl: '1800kg', manuf: '2020', make: 'Toyota', model: '8FBE18', last: '2026-01-10', hours: '6,412' },
  { id: 'LES-0402', tag: '04:D4:51:0B:7F:20:01', customerId: 'c-gac', siteId: 's-gac', typeId: 't-leea', description: 'Webbing Sling, Violet', ref: '', serial: '022303147', swl: '1000kg', manuf: '2023', make: 'Lift-Tex', last: '2026-10-28' },
  { id: 'LES-0501', tag: '04:E9:3A:6D:12:44:01', customerId: 'c-leck', siteId: 's-leck', typeId: 't-leea', description: 'Wire Rope Sling', ref: '', serial: '25011370', swl: '4000kg', manuf: '2025', make: 'Bridon', last: '2026-11-13' },
  { id: 'LES-0505', tag: '04:E9:3A:6D:12:44:09', customerId: 'c-leck', siteId: 's-leck', typeId: 't-thflt', description: 'Telehandler \u2014 JCB 535-95', ref: 'TH-04', serial: 'JCB5359502788', swl: '3500kg', manuf: '2021', make: 'JCB', model: '535-95', last: '2026-09-02', hours: '3,980', oos: true },
  { id: 'LES-0508', tag: '04:E9:3A:6D:12:44:0F', customerId: 'c-leck', siteId: 's-leck', typeId: 't-exc', description: 'Excavator \u2014 Kubota KX080-4', ref: 'EX-02', serial: 'KX0804-30551', swl: '2100kg', manuf: '2020', make: 'Kubota', model: 'KX080-4', last: '2025-12-15', hours: '5,221' },
];

// ── helpers ───────────────────────────────────────────────────
const lpAddMonths = (iso, m) => { const d = new Date(iso + 'T00:00:00'); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };
const lpFmt = (iso) => { if (!iso) return '\u2014'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
const lpFmtLong = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const lpDaysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

// Build seeded inspection history
function lpSeedInspections() {
  const out = []; let n = 1388;
  LP_ASSETS.filter(a => !a.legacy).forEach((a, i) => {
    const t = LP_TYPES.find(x => x.id === a.typeId);
    const prev = lpAddMonths(a.last, -t.interval);
    const prev2 = lpAddMonths(prev, -t.interval);
    [[prev2, null], [prev, prev2], [a.last, prev]].forEach(([d, p], k) => {
      n += 7;
      out.push({
        id: `ins-${a.id}-${k}`, reportNo: `/${n}`, job: `J${d.slice(2, 4)}-${200 + i * 3 + k}`,
        assetId: a.id, typeId: a.typeId, date: d, prevDate: p,
        reason: t.interval === 6 ? '6m' : '12m', firstExam: false, installedOk: 'N/A',
        defectDanger: 'NONE', defectFuture: 'N/A', repair: 'N/A', tests: t.checklist ? 'Visual,Functional,Load' : 'Visual,Functional',
        safe: true, next: lpAddMonths(d, t.interval), inspector: k === 2 && i % 3 === 1 ? 'u-jamie' : 'u-chris', authoriser: 'u-rob',
        status: 'issued', results: {}, defects: [], declaration: 'none',
      });
    });
  });
  // Tweak a couple of historical records to carry defects
  const den = out.find(x => x.assetId === 'LES-0312' && x.date === '2026-08-25');
  Object.assign(den, { defectFuture: 'YES \u2014 by 25/09/2026', defectDanger: 'NONE', repair: 'Platform entrance gate self-closing spring weak \u2014 replace spring', declaration: 'faults', defects: [{ part: 'Platform entrance gate', desc: 'Self-closing spring weak, gate does not latch reliably', cat: 'future', timescale: 'Within 1 month' }] });
  // Pending submissions awaiting second-person review
  out.push({ id: 'ins-pend-1', reportNo: '/1520', job: 'J26-441', assetId: 'LES-0508', typeId: 't-exc', date: '2026-12-12', prevDate: '2025-12-15', reason: '12m', firstExam: false, installedOk: 'N/A', defectDanger: 'NONE', defectFuture: 'N/A', repair: 'N/A', tests: 'Visual,Functional,Load', safe: true, next: '2027-12-12', inspector: 'u-jamie', authoriser: null, status: 'pending', results: {}, defects: [], declaration: 'none', submitted: '2026-12-12 16:42' });
  out.push({ id: 'ins-pend-2', reportNo: '/1521', job: 'J26-438', assetId: 'LES-0315', typeId: 't-thflt', date: '2026-12-11', prevDate: '2026-01-10', reason: '12m', firstExam: false, installedOk: 'N/A', defectDanger: 'NONE', defectFuture: 'YES \u2014 by 11/01/2027', repair: 'Replace LH fork arm heel \u2014 wear at 8%. Re-examine on replacement.', tests: 'Visual,Functional,Load', safe: true, next: '2027-12-11', inspector: 'u-chris', authoriser: null, status: 'pending', results: { '5.1.4': 'fail' }, defects: [{ part: 'Fork arm (LH)', desc: 'Heel wear measured 8% \u2014 approaching 10% limit', cat: 'future', timescale: 'Within 1 month' }], declaration: 'faults', submitted: '2026-12-11 14:05' });
  // More pending — today's jobs, so the review queue has real batches
  const P = (id, no, job, assetId, typeId, date, prev, ivl, inspector, submitted, extra = {}) => ({ id, reportNo: no, job, assetId, typeId, date, prevDate: prev, reason: ivl === 6 ? '6m' : '12m', firstExam: false, installedOk: 'N/A', defectDanger: 'NONE', defectFuture: 'N/A', repair: 'N/A', tests: 'Visual,Functional', safe: true, next: lpAddMonths(date, ivl), inspector, authoriser: null, status: 'pending', results: {}, defects: [], declaration: 'none', submitted, ...extra });
  out.push(P('ins-pend-3', '/1516', 'J26-445', 'LES-0204', 't-leea', '2026-12-14', '2026-11-05', 6, 'u-chris', '2026-12-14 09:12'));
  out.push(P('ins-pend-4', '/1517', 'J26-445', 'LES-0207', 't-hiab', '2026-12-14', '2026-06-12', 6, 'u-chris', '2026-12-14 10:38', { tests: 'Visual,Functional,Load' }));
  out.push(P('ins-pend-5', '/1522', 'J26-446', 'LES-0151', 't-leea', '2026-12-14', '2026-03-18', 6, 'u-jamie', '2026-12-14 13:20'));
  out.push(P('ins-pend-6', '/1523', 'J26-446', 'LES-0152', 't-leea', '2026-12-14', '2026-07-02', 6, 'u-jamie', '2026-12-14 13:41', { defectFuture: 'YES \u2014 by 14/01/2027', repair: 'Gate hinge pin worn \u2014 replace', declaration: 'faults', defects: [{ part: 'Gate hinge pin', desc: 'Wear on hinge pin, gate drops 6mm', cat: 'future', timescale: 'Within 1 month' }] }));
  out.push(P('ins-pend-7', '/1524', 'J26-446', 'LES-0143', 't-leea', '2026-12-14', '2026-08-14', 6, 'u-jamie', '2026-12-14 14:02'));
  out.push(P('ins-pend-8', '/1518', 'J26-440', 'LES-0402', 't-leea', '2026-12-10', '2026-10-28', 6, 'u-jamie', '2026-12-10 15:55'));
  return out;
}

const LP_DEFECTS = [
  { id: 'D-118', assetId: 'LES-0505', raisedBy: 'u-mark', raisedAt: '2026-12-11', source: 'customer', cat: 'danger', title: 'Hydraulic hose weeping on boom lift ram', desc: 'Operator noticed oil on the boom and a wet hose near the lift ram after morning checks. Machine parked up and keys removed.', photos: 2, status: 'open', actions: [{ at: '2026-12-11 09:14', by: 'Mark Peel', text: 'Reported. Asset marked out of service.' }, { at: '2026-12-11 10:02', by: 'Robert Larkin', text: 'Acknowledged \u2014 engineer booked for 15/12/2026.' }] },
  { id: 'D-114', assetId: 'LES-0312', raisedBy: 'u-chris', raisedAt: '2026-08-25', source: 'inspection', cat: 'future', title: 'Platform entrance gate spring weak', desc: 'Self-closing spring weak, gate does not latch reliably. Rectify within 1 month.', photos: 1, status: 'remedied', actions: [{ at: '2026-08-25 13:40', by: 'Chris Larkin', text: 'Raised on ROTE /1491.' }, { at: '2026-09-09 11:20', by: 'Sarah Holt', text: 'Spring replaced by site fitter. Photo uploaded.' }], awaitingSignoff: true },
  { id: 'D-097', assetId: 'LES-0143', raisedBy: 'u-chris', raisedAt: '2026-02-18', source: 'inspection', cat: 'obs', title: 'Housing scuffed \u2014 observation only', desc: 'Cosmetic damage to housing, no effect on function.', photos: 0, status: 'closed', actions: [{ at: '2026-02-18 10:10', by: 'Chris Larkin', text: 'Observation recorded.' }, { at: '2026-08-14 09:30', by: 'Chris Larkin', text: 'Checked at next ROTE \u2014 closed.' }] },
];

const LP_DOCS = [
  { id: 'doc-1', assetId: '*leea', name: 'Safe use of lifting accessories (LEEA)', kind: 'SOI', public: true, size: '420 KB' },
  { id: 'doc-2', assetId: 'LES-0161', name: 'Genie GS-1932 Operator\u2019s Manual', kind: 'Manual', public: true, size: '6.1 MB' },
  { id: 'doc-3', assetId: 'LES-0161', name: 'Safe operating instructions \u2014 Scissor Lift', kind: 'SOI', public: true, size: '380 KB' },
  { id: 'doc-4', assetId: 'LES-0505', name: 'JCB 535-95 Operator Handbook', kind: 'Manual', public: true, size: '9.4 MB' },
  { id: 'doc-5', assetId: 'LES-0505', name: 'Maintenance Check Sheet QC-LARK-054 \u2014 Nov 2026', kind: 'Maintenance', public: false, size: '210 KB' },
  { id: 'doc-6', assetId: 'LES-0505', name: 'Client Plant Maintenance Record QC-LARK-094', kind: 'Maintenance', public: false, size: '180 KB', uploadedBy: 'Mark Peel' },
  { id: 'doc-7', assetId: 'LES-0312', name: 'Skyjack SJIII Operating Manual', kind: 'Manual', public: true, size: '5.2 MB' },
  { id: 'doc-8', assetId: 'LES-0312', name: 'Declaration of Conformity', kind: 'DoC', public: false, size: '140 KB' },
  { id: 'doc-9', assetId: 'LES-0207', name: 'HIAB X-HiDuo Operator\u2019s Manual', kind: 'Manual', public: true, size: '7.7 MB' },
  { id: 'doc-10', assetId: 'LES-0207', name: 'Load chart \u2014 X-HiDuo 166', kind: 'SOI', public: true, size: '300 KB' },
  { id: 'doc-11', assetId: 'LES-0315', name: 'Toyota 8FBE Operator\u2019s Manual', kind: 'Manual', public: true, size: '4.0 MB' },
  { id: 'doc-12', assetId: 'LES-0160', name: 'Genie GL Series Manual', kind: 'Manual', public: true, size: '3.3 MB' },
  { id: 'doc-13', assetId: 'LES-0508', name: 'Kubota KX080-4 Operator Manual', kind: 'Manual', public: true, size: '8.8 MB' },
];

const LP_JOBS = [
  { id: 'J26-445', date: '2026-12-14', siteId: 's-ors', window: '08:30 \u2013 11:00', assets: ['LES-0204', 'LES-0207'], inspector: 'u-chris', note: 'Site induction at gate house. Hi-vis & boots.' },
  { id: 'J26-446', date: '2026-12-14', siteId: 's-lar', window: '13:00 \u2013 15:30', assets: ['LES-0151', 'LES-0152', 'LES-0143'], inspector: 'u-chris', note: 'Hire shop returns bay.' },
  { id: 'J26-449', date: '2026-12-15', siteId: 's-leck', window: '08:00 \u2013 12:00', assets: ['LES-0505', 'LES-0508', 'LES-0501'], inspector: 'u-chris', note: 'Telehandler defect D-118 \u2014 assess hose before ROTE.' },
];

const LP_REQUESTS = [
  { id: 'R-031', customerId: 'c-leck', assetIds: ['LES-0505'], type: 'Defect repair & re-examination', preferred: '2026-12-15', status: 'booked', by: 'Mark Peel' },
  { id: 'R-029', customerId: 'c-den', assetIds: ['LES-0315'], type: 'Thorough examination', preferred: '2026-12-11', status: 'done', by: 'Sarah Holt' },
];

const LP_AUDIT = [
  { at: '2026-12-14 07:58', who: 'Chris Larkin', what: 'Synced 0 items \u2014 device up to date', ref: 'iPad-CL' },
  { at: '2026-12-12 16:42', who: 'Jamie Tyson', what: 'Submitted ROTE /1520 for review', ref: 'LES-0508' },
  { at: '2026-12-11 14:05', who: 'Chris Larkin', what: 'Submitted ROTE /1521 for review', ref: 'LES-0315' },
  { at: '2026-12-11 10:02', who: 'Robert Larkin', what: 'Acknowledged defect D-118', ref: 'LES-0505' },
  { at: '2026-12-11 09:14', who: 'Mark Peel', what: 'Raised defect D-118 (danger) & marked out of service', ref: 'LES-0505' },
  { at: '2026-12-10 15:31', who: 'Public', what: 'Certificate /1612 viewed via NFC tag', ref: 'LES-0204' },
];

Object.assign(window, { LP_TODAY, LP_COMPANY, LP_USERS, LP_CUSTOMERS, LP_SITES, LP_TYPES, LP_ASSETS, LP_DEFECTS, LP_DOCS, LP_JOBS, LP_REQUESTS, LP_AUDIT, lpSeedInspections, lpAddMonths, lpFmt, lpFmtLong, lpDaysBetween });
