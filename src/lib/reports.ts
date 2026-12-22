/**
 * THE REPORT TYPES.
 *
 * Asked for by Larkin, 22 Dec 2026, with four Word forms attached:
 *
 *   "New examination types - select report type. We current only have LOLER
 *    report type. New ones to be added I.E. FLT, Genie Hoist, TH (Telehandler)
 *    Excavator, MEWP : Samples attached to copy - all to be input or tickable
 *    during examination. Some maybe 6 months or 12 months."
 *
 * WHAT THIS FILE IS
 *
 *   The catalogue of report layouts the portal can print. Each one is the form
 *   Larkin actually fills in on site — the four Word documents they sent are
 *   the source, and the wording below is theirs, copied across as typed,
 *   including the typos in their own forms (refs "5,7", "5..1") because an
 *   examiner checking a printed report against the master form is looking for
 *   the same reference, not a corrected one.
 *
 * WHY IT IS DATA AND NOT FIVE RENDERERS
 *
 *   The five forms share a shape: a header block, an equipment block whose
 *   field labels differ per machine, a DEFECTS box, a DECLARATION with three
 *   tickable statements, a SIGNATURE block and a long checklist. Only the
 *   equipment labels and the checklist rows differ. So the layout is one
 *   renderer with the differences as data — which is also what makes "add a
 *   sixth form" a row in this file rather than a new drawing routine.
 *
 * THE STATUTORY LOLER FORM IS NOT IN HERE
 *
 *   `LOLER` is the Sitecert statutory "Report of Thorough Examination" that the
 *   portal has printed since the first certificate — the bordered grid with the
 *   four statutory questions on it. It is deliberately left as code in
 *   src/lib/certificate.ts: that form is prescribed by the regulations and does
 *   not vary by machine. This file covers the four additional report types plus
 *   a pointer for LOLER so a dropdown can offer all five.
 *
 * `source` is the Larkin document control reference printed on the form.
 */

export type ChecklistRow = {
  /** Group reference, e.g. "5.1" — exactly as on the form. */
  ref: string;
  /** Group name, e.g. "Load Handling". */
  section: string;
  /** The inspection point. */
  point: string;
  /** The row reference, e.g. "5.1.4". */
  itemRef: string;
};

export type EquipmentField = {
  /** Stable key stored against the examination. */
  key: string;
  /** Label as printed on the form. */
  label: string;
  /** Placeholder/example for the capture screen. */
  hint?: string;
};

export type ReportTypeId = 'LOLER' | 'TH_FLT' | 'MEWP' | 'EXCAVATOR' | 'GENIE_HOIST';

export type ReportType = {
  id: ReportTypeId;
  /** Name shown in the dropdown on the Examination types screen. */
  name: string;
  /** The document control reference of the master form. */
  source: string;
  /** The heading printed at the top of page one. */
  heading: string;
  /** What the equipment block calls its fields, in the order they print. */
  equipment: EquipmentField[];
  /** The inspection points to tick through, in the order they print. */
  checklist: ChecklistRow[];
  /** Does this form print the forks/tyre wear measurement block? */
  wearBlock: 'forks' | 'overall' | null;
};

/* ------------------------------------------------------------------ LOLER -- */

/**
 * The statutory Sitecert report.
 *
 * `equipment` and `checklist` are empty because src/lib/certificate.ts draws
 * this form itself, cell by cell, from the measured geometry of the printed
 * form. The entry exists so the dropdown can offer it and so a caller always
 * gets an object back from reportType().
 */
const LOLER: ReportType = {
  id: 'LOLER',
  name: 'LOLER statutory report (Report of Thorough Examination)',
  source: 'Sitecert statutory form',
  heading:
    'Report of Thorough Examination — in accordance with the Lifting Operations and Lifting Equipment Regulations 1998',
  equipment: [],
  checklist: [],
  wearBlock: null,
};

/* --------------------------------------------------- TH / FLT (forklift) -- */

const TH_FLT: ReportType = {
  id: 'TH_FLT',
  name: 'TH & FLT — Telehandler / Forklift truck',
  source: 'QC-LARK-058-FRM-R1',
  heading: 'Report in accordance with LOLER regs. 98 & GN28',
  equipment: [
    { key: 'make', label: 'Make' },
    { key: 'model', label: 'Model' },
    { key: 'serial', label: 'Serial Number:' },
    { key: 'manuf_date', label: 'Manuf. Date:' },
    { key: 'attachments', label: 'Attachments:' },
    { key: 'hours', label: 'Hours:' },
    { key: 'description', label: 'Description:' },
    { key: 'mast_config', label: 'Mast configuration:', hint: 'e.g. 2-stage, duplex' },
    { key: 'swl', label: 'SWL:', hint: 'kg' },
    { key: 'reach', label: 'Reach:', hint: 'mm' },
  ],
  wearBlock: 'forks',
  checklist: [
    { ref: '5.1', section: 'Load Handling', point: 'Chains', itemRef: '5.1.1' },
    { ref: '5.1', section: 'Load Handling', point: 'Mast & Fork Carriage', itemRef: '5.1.2' },
    {
      ref: '5.1',
      section: 'Load Handling',
      point: 'Hydraulic Couplings and Hoses',
      itemRef: '5.1.3',
    },
    { ref: '5.1', section: 'Load Handling', point: 'Fork Arms', itemRef: '5.1.4' },
    { ref: '5.1', section: 'Load Handling', point: 'Attachments', itemRef: '5.1.5' },
    { ref: '5.1', section: 'Load Handling', point: 'Operation', itemRef: '5.1.6' },
    { ref: '5.2', section: 'Braking', point: 'Visual Check', itemRef: '5.2.1' },
    { ref: '5.2', section: 'Braking', point: 'Cables & Linkages', itemRef: '5.2.2' },
    { ref: '5.2', section: 'Braking', point: 'Pedals and Levers', itemRef: '5.2.3' },
    {
      ref: '5.2',
      section: 'Braking',
      point: 'Performance, parking & service brakes',
      itemRef: '5.2.4',
    },
    { ref: '5.2', section: 'Braking', point: 'Brake Fluid', itemRef: '5.2.5' },
    { ref: '5.3', section: 'Steering', point: 'Mechanical components', itemRef: '5.3.1' },
    {
      ref: '5.3',
      section: 'Steering',
      point: 'Hydraulic Couplings and Hoses',
      itemRef: '5.3.2',
    },
    {
      ref: '5.3',
      section: 'Steering',
      point: 'Operation - mechanical systems',
      itemRef: '5.3.3',
    },
    {
      ref: '5.4',
      section: 'Traction I.C.E./Electric',
      point: 'Prime mover & transmission',
      itemRef: '5.4.1',
    },
    {
      ref: '5.4',
      section: 'Traction I.C.E./Electric',
      point: 'Controls, cables & linkages',
      itemRef: '5.4.2',
    },
    {
      ref: '5.4',
      section: 'Traction I.C.E./Electric',
      point: 'Exhaust system & emissions',
      itemRef: '5.4.3',
    },
    { ref: '5.4', section: 'Traction I.C.E./Electric', point: 'Battery & cables', itemRef: '5.4.4' },
    { ref: '5.4', section: 'Traction I.C.E./Electric', point: 'Tyres', itemRef: '5.4.5' },
    { ref: '5.4', section: 'Traction I.C.E./Electric', point: 'Wheels', itemRef: '5.4.6' },
    { ref: '5.4', section: 'Traction I.C.E./Electric', point: 'Operation', itemRef: '5.4.7' },
    {
      ref: '5.5',
      section: 'Safety Systems',
      point: 'Operation visual & audible warnings',
      itemRef: '5.5.1',
    },
    { ref: '5.5', section: 'Safety Systems', point: 'Operation of interlocks', itemRef: '5.5.2' },
    { ref: '5.5', section: 'Safety Systems', point: 'Electrical circuits', itemRef: '5.5.3' },
    {
      ref: '5.5',
      section: 'Safety Systems',
      point: 'Security & mounting of capacity & data plates',
      itemRef: '5.5.4',
    },
    {
      ref: '5.5',
      section: 'Safety Systems',
      point: 'Security & mounting of control function markings',
      itemRef: '5.5.5',
    },
    {
      ref: '5.5',
      section: 'Safety Systems',
      point: 'Lighting, wipers & mirrors',
      itemRef: '5.5.6',
    },
    {
      ref: '5.5',
      section: 'Safety Systems',
      point: 'Wire guidance systems & aisle interlocks',
      itemRef: '5.5.7',
    },
    { ref: '5.6', section: 'Structure', point: 'Chassis', itemRef: '5.6.1' },
    { ref: '5.6', section: 'Structure', point: 'Overhead guard', itemRef: '5.6.2' },
    { ref: '5.6', section: 'Structure', point: 'Load backrest extension', itemRef: '5.6.3' },
    { ref: '5.6', section: 'Structure', point: 'Security of all fastenings', itemRef: '5.6.4' },
    { ref: '5.6', section: 'Structure', point: 'Seating/platform', itemRef: '5.6.5' },
    { ref: '5.6', section: 'Structure', point: 'Body/Paintwork Condition', itemRef: '5.6.6' },
    { ref: '5.6', section: 'Structure', point: 'ID Plate/Decals', itemRef: '-' },
  ],
};

/* ------------------------------------------------------------------- MEWP -- */

const MEWP: ReportType = {
  id: 'MEWP',
  name: 'MEWP — Mobile elevating work platform',
  source: 'QC-LARK-061-FRM-R1',
  heading: 'Report in accordance with LOLER regs.',
  equipment: [
    { key: 'make', label: 'Make' },
    { key: 'model', label: 'Model' },
    { key: 'serial', label: 'Serial Number:' },
    { key: 'manuf_date', label: 'Manuf. Date:' },
    { key: 'attachments', label: 'Attachments:' },
    { key: 'swl', label: 'SWL:', hint: 'kg' },
    { key: 'description', label: 'Description:' },
    { key: 'drive_unit', label: 'Drive Unit:' },
    { key: 'platform_ht', label: 'Platform Ht:', hint: 'm' },
    { key: 'working_ht', label: 'Working Ht:', hint: 'm' },
  ],
  wearBlock: 'forks',
  checklist: [
    {
      ref: '5.1',
      section: 'Documentation',
      point: 'Current thorough examination certificate (within last six months)',
      itemRef: '5.1.1',
    },
    {
      ref: '5.1',
      section: 'Documentation',
      point: "Manufacturer's operator manual",
      itemRef: '5.1.2',
    },
    { ref: '5.2', section: 'Wheels/tyres', point: 'Rescue plan', itemRef: '5.2.1' },
    {
      ref: '5.2',
      section: 'Wheels/tyres',
      point: 'Wheel security (nuts, retainers: loose, damaged, missing)',
      itemRef: '5.2.2',
    },
    {
      ref: '5.2',
      section: 'Wheels/tyres',
      point: 'Tyre pressure (pneumatic, foam filled or solid)',
      itemRef: '5.2.3',
    },
    {
      ref: '5.3',
      section: 'Engine/power source',
      point: 'Cuts, splits, exposed braiding, damaged rims',
      itemRef: '5.3.1',
    },
    {
      ref: '5.3',
      section: 'Engine/power source',
      point: 'Fluid levels (engine oil, coolant, fuel)',
      itemRef: '5.3.2',
    },
    {
      ref: '5.3',
      section: 'Engine/power source',
      point: 'Fluid leakage on ground and around engine',
      itemRef: '5.3.3',
    },
    {
      ref: '5.4',
      section: 'Hoses and cables',
      point: 'Battery (electrolyte, security and charging plug condition)',
      itemRef: '5.4.1',
    },
    { ref: '5.4', section: 'Hoses and cables', point: 'Hydraulic fluid level', itemRef: '5.4.2' },
    {
      ref: '5.5',
      section: 'Outriggers, stabilisers',
      point: 'Leaks (hoses, pipe connections, rams, cylinders)',
      itemRef: '5.5.1',
    },
    {
      ref: '5.5',
      section: 'Outriggers, stabilisers',
      point: 'Security and condition (cuts, chaffing, bulges)',
      itemRef: '5.5.2',
    },
    {
      ref: '5.5',
      section: 'Outriggers, stabilisers',
      point: 'Power track cable trays (free from damage and debris)',
      itemRef: '5.5.3',
    },
    {
      ref: '5.6',
      section: 'Chassis, boom and scissor pack',
      point: 'General condition, pins/retainers, footplate',
      itemRef: '5.6.1',
    },
    {
      ref: '5.6',
      section: 'Chassis, boom and scissor pack',
      point: 'Spreader plates (present, condition, secure for travel)',
      itemRef: '5.6.2',
    },
    {
      ref: '5.6',
      section: 'Chassis, boom and scissor pack',
      point: 'Interlocks (functioning, engaged)',
      itemRef: '5.6.3',
    },
    {
      ref: '5.6',
      section: 'Chassis, boom and scissor pack',
      point: 'General condition (damage, misalignment, corrosion)',
      itemRef: '5.6.4',
    },
    {
      ref: '5,7',
      section: 'Platform or cage',
      point: 'Cracks in weld 19Pins, retainers and chains (security, signs of wear)',
      itemRef: '5.7.1',
    },
    {
      ref: '5,7',
      section: 'Platform or cage',
      point: 'Canopies, guards, engine covers (security and condition)',
      itemRef: '5.7.2',
    },
    {
      ref: '5,7',
      section: 'Platform or cage',
      point: 'Steps for access/egress (secure, undamaged, clear)',
      itemRef: '5.7.3',
    },
    {
      ref: '5,7',
      section: 'Platform or cage',
      point: 'Entrance gate, guard rails and retaining pins',
      itemRef: '5.7.4',
    },
    { ref: '5.8', section: 'Decals and signage', point: 'Harness anchor points', itemRef: '5.8.1' },
    {
      ref: '5.8',
      section: 'Decals and signage',
      point: 'Clear of rubbish, debris and obstructions',
      itemRef: '5.8.2',
    },
    {
      ref: '5.8',
      section: 'Decals and signage',
      point: 'ID plate, safety, warning and information decals (legible)',
      itemRef: '5.8.3',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Security device (power isolator, keypad, smart card)',
      itemRef: '5.9.1',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Function enable (ignition key, foot switch, hold to run device)',
      itemRef: '5.9.2',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Emergency stops and emergency lowering system',
      itemRef: '5.9.3',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'All switches, function controls (move freely, do not stick)',
      itemRef: '5.9.4',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Lifting functions (raise, lower, slew, tele-out, tele-in)',
      itemRef: '5.9.5',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Travel functions (forward, reverse, steer, brakes)',
      itemRef: '5.9.6',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Elevated drive speed (reduced or prevented)',
      itemRef: '5.9.7',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Lights, beacons, warning devices',
      itemRef: '5.9.8',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Alarms (tilt, descent and travel)',
      itemRef: '5.9.9',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Limit switches (e.g. descent, load, outreach, rotation',
      itemRef: '5.9.10',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Pothole protection device (fully deploys and retracts)',
      itemRef: '5.9.11',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Oscillating axle locks, extending axles',
      itemRef: '5.9.12',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Accessories, power to platform, extending decks',
      itemRef: '5.9.13',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS  Using Ground (G) and Platform(P) controls',
      point: 'Jacks-legs, stabilisers, outriggers, levelling devices',
      itemRef: '5.9.14',
    },
  ],
};

/* -------------------------------------------------------------- EXCAVATOR -- */

const EXCAVATOR: ReportType = {
  id: 'EXCAVATOR',
  name: 'Excavator',
  source: 'QC-LARK-087-FRM-R1',
  heading: 'Report in accordance with LOLER regs.',
  equipment: [
    { key: 'make', label: 'Make' },
    { key: 'model', label: 'Model' },
    { key: 'serial', label: 'Serial Number:' },
    { key: 'manuf_date', label: 'Manuf. Date:' },
    { key: 'attachments', label: 'Attachments:' },
    { key: 'boom_length', label: 'Boom Length:', hint: 'mm' },
    { key: 'hour_reading', label: 'Hour Reading:' },
    { key: 'swl', label: 'SWL:', hint: 'kg' },
  ],
  wearBlock: 'overall',
  checklist: [
    {
      ref: '5.0',
      section: 'Documentation',
      point: 'Current thorough examination certificate (within last six months)',
      itemRef: '5.0.1',
    },
    {
      ref: '5.0',
      section: 'Documentation',
      point: "Manufacturer's operator manual",
      itemRef: '5.0.2',
    },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Rescue plan', itemRef: '5..1' },
    {
      ref: '5.1',
      section: 'Wheels/Tyres/Tracks',
      point: 'Wheel/Track security (nuts, retainers: loose, damaged, missing)',
      itemRef: '5.1.2',
    },
    {
      ref: '5.1',
      section: 'Wheels/Tyres/Tracks',
      point: 'Tyre pressure (pneumatic, foam filled or solid)',
      itemRef: '5.1.3',
    },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Bushings', itemRef: '5.1.4' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Shoes', itemRef: '5.1.5' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Idlers', itemRef: '5.1.8' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Carrier Rollers', itemRef: '5.1.9' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Track Links', itemRef: '5.1.10' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Sprockets', itemRef: '5.1.11' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Rollers', itemRef: '5.1.12' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Shoe width in mm', itemRef: '5.1.13' },
    { ref: '5.1', section: 'Wheels/Tyres/Tracks', point: 'Tensioner', itemRef: '5.1.14' },
    {
      ref: '5.2',
      section: 'Engine/power source',
      point: 'Cuts, splits, exposed braiding, damaged rims',
      itemRef: '5.2.1',
    },
    {
      ref: '5.2',
      section: 'Engine/power source',
      point: 'Fluid levels (engine oil, coolant, fuel)',
      itemRef: '5.2.2',
    },
    { ref: '5.2', section: 'Engine/power source', point: 'Fluid leaks', itemRef: '5.2.3' },
    { ref: '5.2', section: 'Engine/power source', point: 'Oil Condition', itemRef: '5.2.4' },
    { ref: '5.2', section: 'Engine/power source', point: 'Exhaust', itemRef: '5.2.5' },
    { ref: '5.2', section: 'Engine/power source', point: 'Smoke', itemRef: '5.2.6' },
    { ref: '5.2', section: 'Engine/power source', point: 'Noises', itemRef: '5.2.7' },
    { ref: '5.2', section: 'Engine/power source', point: 'Blow by', itemRef: '5.2.8' },
    { ref: '5.2', section: 'Engine/power source', point: 'Belts', itemRef: '5.2.9' },
    { ref: '5.2', section: 'Engine/power source', point: 'Cooling System', itemRef: '5.2.10' },
    {
      ref: '5.3',
      section: 'Hoses and cables',
      point: 'Battery (electrolyte, security and charging plug condition)',
      itemRef: '5.3.1',
    },
    { ref: '5.3', section: 'Hoses and cables', point: 'Hydraulic fluid level', itemRef: '5.3.2' },
    { ref: '5.3', section: 'Hoses and cables', point: 'Hydraulic Lines', itemRef: '5.3.3' },
    { ref: '5.3', section: 'Hoses and cables', point: 'Pump & valve block', itemRef: '5.3.4' },
    { ref: '5.3', section: 'Hoses and cables', point: 'Boom Cylinder(s)', itemRef: '5.3.5' },
    { ref: '5.3', section: 'Hoses and cables', point: 'Stick Cylinder', itemRef: '5.3.6' },
    { ref: '5.3', section: 'Hoses and cables', point: 'Bucket Cylinder', itemRef: '5.3.7' },
    { ref: '5.4', section: 'Cab', point: 'Seat', itemRef: '5.4.1' },
    { ref: '5.4', section: 'Cab', point: 'Switches', itemRef: '5.4.2' },
    { ref: '5.4', section: 'Cab', point: 'Gauges', itemRef: '5.4.3' },
    { ref: '5.4', section: 'Cab', point: 'Aircon / Heat', itemRef: '5.4.4' },
    { ref: '5.4', section: 'Cab', point: 'Doors', itemRef: '5.4.5' },
    { ref: '5.4', section: 'Cab', point: 'Windows', itemRef: '5.4.6' },
    { ref: '5.4', section: 'Cab', point: 'Wipers', itemRef: '5.4.7' },
    { ref: '5.4', section: 'Cab', point: 'Floor mats', itemRef: '5.4.8' },
    { ref: '5.4', section: 'Cab', point: 'Dashboard', itemRef: '5.4.9' },
    { ref: '5.4', section: 'Cab', point: 'Horn', itemRef: '5.4.10' },
    { ref: '5.4', section: 'Cab', point: 'Mirrors', itemRef: '5.4.11' },
    { ref: '5.5', section: 'Chassis & Boom (Visual)', point: 'Chassis', itemRef: '5.5.1' },
    { ref: '5.5', section: 'Chassis & Boom (Visual)', point: 'Boom / Stick', itemRef: '5.5.2' },
    {
      ref: '5.5',
      section: 'Chassis & Boom (Visual)',
      point: 'Pins/retainers, footplate',
      itemRef: '5.5.3',
    },
    { ref: '5.5', section: 'Chassis & Boom (Visual)', point: 'Bumpers / Catwalk', itemRef: '5.5.4' },
    {
      ref: '5.5',
      section: 'Chassis & Boom (Visual)',
      point: 'Interlocks (functioning, engaged)',
      itemRef: '5.5.5',
    },
    {
      ref: '5.5',
      section: 'Chassis & Boom (Visual)',
      point: 'General condition (damage, misalignment, corrosion)',
      itemRef: '5.5.6',
    },
    { ref: '5.5', section: 'Chassis & Boom (Visual)', point: 'Paintwork', itemRef: '5.5.7' },
    {
      ref: '5.6',
      section: 'Platform or cage (Visual)',
      point: 'Cracks in welds, retainers and chains (security, signs of wear)',
      itemRef: '5.6.1',
    },
    {
      ref: '5.6',
      section: 'Platform or cage (Visual)',
      point: 'Canopies, guards, engine covers (security and condition)',
      itemRef: '5.6.2',
    },
    {
      ref: '5.6',
      section: 'Platform or cage (Visual)',
      point: 'Steps / Handrails for access/egress (secure, undamaged, clear)',
      itemRef: '5.6.3',
    },
    {
      ref: '5.6',
      section: 'Platform or cage (Visual)',
      point: 'Entrance doors, guard rails and retaining pins',
      itemRef: '5.6.4',
    },
    {
      ref: '5.6',
      section: 'Platform or cage (Visual)',
      point: 'General condition (damage, misalignment, corrosion)',
      itemRef: '5.6.5',
    },
    { ref: '5.6', section: 'Platform or cage (Visual)', point: 'Paintwork', itemRef: '5.6.6' },
    { ref: '5.7', section: 'Decals and signage', point: 'Harness anchor points', itemRef: '5.7.1' },
    {
      ref: '5.7',
      section: 'Decals and signage',
      point: 'Clear of rubbish, debris and obstructions',
      itemRef: '5.7.2',
    },
    {
      ref: '5.7',
      section: 'Decals and signage',
      point: 'ID plate, safety, warning and information decals (legible)',
      itemRef: '5.7.3',
    },
    { ref: '5.8', section: 'Tools', point: 'Coupler', itemRef: '5.8.1' },
    { ref: '5.8', section: 'Tools', point: 'Bucket', itemRef: '5.8.2' },
    { ref: '5.8', section: 'Tools', point: 'Other:', itemRef: '5.8.3' },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Security device (power isolator, keypad, smart card)',
      itemRef: '5.9.1',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Function enable (ignition key, foot switch, hold to run device)',
      itemRef: '5.9.2',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Emergency stops and emergency lowering system',
      itemRef: '5.9.3',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'All switches, function controls (move freely, do not stick)',
      itemRef: '5.9.4',
    },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Boom/Stick', itemRef: '5.9.5' },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Bucket/Link', itemRef: '5.9.6' },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Swing drive/brake', itemRef: '5.9.7' },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Slew', itemRef: '5.9.8' },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Drive Train', itemRef: '5.9.9' },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Travel functions (forward, reverse, steer, brakes)',
      itemRef: '5.9.10',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Elevated drive speed (reduced or prevented)',
      itemRef: '5.9.11',
    },
    { ref: '5.9', section: 'FUNCTION CHECKS', point: 'Noises', itemRef: '5.9.12' },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Lights, beacons, warning devices',
      itemRef: '5.9.13',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Alarms (tilt, descent and travel)',
      itemRef: '5.9.14',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Limit switches (e.g. descent, load, outreach, rotation',
      itemRef: '5.9.15',
    },
    {
      ref: '5.9',
      section: 'FUNCTION CHECKS',
      point: 'Accessories, power to platform,',
      itemRef: '5.9.16',
    },
  ],
};

/* ----------------------------------------------------------- GENIE HOIST -- */

const GENIE_HOIST: ReportType = {
  id: 'GENIE_HOIST',
  name: 'Genie Hoist',
  source: 'QC-LARK-092-FRM-R1',
  heading: 'Report in accordance with LOLER regs.',
  equipment: [
    { key: 'make', label: 'Make' },
    { key: 'model', label: 'Model' },
    { key: 'serial', label: 'Serial Number:' },
    { key: 'manuf_date', label: 'Manuf. Date:' },
    { key: 'attachments', label: 'Attachments:' },
    { key: 'swl', label: 'SWL:', hint: 'kg' },
    { key: 'description', label: 'Description:' },
    { key: 'drive_unit', label: 'Drive Unit:' },
    { key: 'platform_ht', label: 'Platform Ht:', hint: 'm' },
    { key: 'working_ht', label: 'Working Ht:', hint: 'm' },
  ],
  wearBlock: 'forks',
  checklist: [
    {
      ref: '5.1',
      section: 'Documentation',
      point: 'Current thorough examination certificate (within last six months)',
      itemRef: '5.1.1',
    },
    {
      ref: '5.1',
      section: 'Documentation',
      point: "Manufacturer's operator manual",
      itemRef: '5.1.2',
    },
    { ref: '5.2', section: 'Wheels/tyres', point: 'Rescue plan', itemRef: '5.2.1' },
    {
      ref: '5.2',
      section: 'Wheels/tyres',
      point: 'Wheel security (nuts, retainers: loose, damaged, missing)',
      itemRef: '5.2.2',
    },
    {
      ref: '5.2',
      section: 'Wheels/tyres',
      point: 'Tyre pressure (pneumatic, foam filled or solid)',
      itemRef: '5.2.3',
    },
    { ref: '5.3', section: 'Cables', point: 'Wire Rope Taut', itemRef: '5.3.1' },
    { ref: '5.3', section: 'Cables', point: 'Tears, frays in cable', itemRef: '5.3.2' },
    {
      ref: '5.4',
      section: 'Outriggers, stabilisers',
      point: 'Leaks (hoses, pipe connections, rams, cylinders)',
      itemRef: '5.4.1',
    },
    {
      ref: '5.4',
      section: 'Outriggers, stabilisers',
      point: 'Security and condition (cuts, chaffing, bulges)',
      itemRef: '5.4.2',
    },
    {
      ref: '5.4',
      section: 'Outriggers, stabilisers',
      point: 'Power track cable trays (free from damage and debris)',
      itemRef: '5.4.3',
    },
    {
      ref: '5.5',
      section: 'Chassis and Boom',
      point: 'General condition, pins/retainers, brakes',
      itemRef: '5.5.1',
    },
    { ref: '5.5', section: 'Chassis and Boom', point: 'Forks', itemRef: '5.5.2' },
    { ref: '5.5', section: 'Chassis and Boom', point: 'Interlocks (functioning, engaged)', itemRef: '5.5.3' },
    {
      ref: '5.5',
      section: 'Chassis and Boom',
      point: 'General condition (damage, misalignment, corrosion)',
      itemRef: '5.5.4',
    },
    { ref: '5.6', section: 'Decals and signage', point: 'Harness anchor points', itemRef: '5.6.1' },
    {
      ref: '5.6',
      section: 'Decals and signage',
      point: 'Clear of rubbish, debris and obstructions',
      itemRef: '5.6.2',
    },
    {
      ref: '5.6',
      section: 'Decals and signage',
      point: 'ID plate, safety, warning and information decals (legible)',
      itemRef: '5.6.3',
    },
  ],
};

/**
 * Every report type, in the order the dropdown offers them.
 *
 * LOLER first because it is the statutory default and the one every existing
 * examination type points at.
 */
export const REPORT_TYPES: ReportType[] = [LOLER, TH_FLT, MEWP, EXCAVATOR, GENIE_HOIST];

const BY_ID = new Map<string, ReportType>(REPORT_TYPES.map((r) => [r.id, r]));

/**
 * Look a report type up, never returning undefined.
 *
 * An examination type whose `report_type` is missing or names something this
 * build has never heard of renders the statutory form. That is the safe
 * default: a certificate that prints *something* correct beats a page that
 * throws, and every report type before today was LOLER.
 */
export function reportType(id: string | null | undefined): ReportType {
  if (id) {
    const hit = BY_ID.get(id);
    if (hit) return hit;
  }
  return LOLER;
}

/** Is this id one we can print? Used to validate a form post. */
export function isReportTypeId(id: unknown): id is ReportTypeId {
  return typeof id === 'string' && BY_ID.has(id);
}

/**
 * The three DECLARATION statements printed on all four Larkin forms.
 *
 * They are identical on QC-LARK-058, 061, 087 and 092, so they live here once
 * rather than four times in the table above.
 */
export const DECLARATION_STATEMENTS = [
  'No faults have been detected.',
  'Faults have been detected and the above actions are required within the time limits specified.',
  'The equipment must not be used until the above recommendations are carried out.',
] as const;

export type DeclarationIndex = 0 | 1 | 2;

/** Which declaration statement goes with which examination result. */
export function declarationFor(result: string): DeclarationIndex {
  if (result === 'fail') return 2;
  if (result === 'pass_defects') return 1;
  return 0;
}
