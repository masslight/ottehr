/**
 * ════════════════════════════════════════════════════════════════════════════════════════════
 *  THE RULE BOOK — WHAT THE CODING ASSISTANT MUST SUGGEST
 *  No programming knowledge is needed to read or change this file.
 * ════════════════════════════════════════════════════════════════════════════════════════════
 *
 *  Every entry below is one visit. It says:
 *    • which procedure the provider picked in the "Procedure type" box,
 *    • what they answered on the form — written with the labels printed on the form itself,
 *    • which billing codes the system must suggest for that visit.
 *
 *  A suggested code is written the way it is billed:
 *    '12001'        — code 12001, one unit
 *    '69210-50'     — code 69210 with modifier 50 (both sides in one line)
 *    '10160 x5'     — code 10160, five units
 *    '13101 + 13102 x2' is written as two separate entries in the list.
 *
 *  When the system must NOT suggest a code, `suggests` is empty and `tells` holds the exact
 *  sentence the provider sees instead. `source` names the linked source shown under that sentence.
 *
 *  When the form cannot pick between codes, `possible` holds the "Possible codes" list the provider
 *  sees: its summary line, the codes ('+' marks an add-on code), and the source named under it.
 *  An empty code list is a range-only summary. `alsoPossible` is the "Also possible" list shown
 *  under a suggested code.
 *
 *  TO CHECK A RULE: find the visit, read the answers, read the codes. If a line is wrong,
 *  the rule is wrong — feature.test.ts runs every line here and will say so.
 *  TO ADD A RULE: copy a line, change the answers and the codes.
 *
 * ════════════════════════════════════════════════════════════════════════════════════════════
 *  WHERE THE RULES COME FROM
 *  These are the public pages the coding logic itself cites. Each section below repeats the
 *  ones that decide its codes, so a rule can be checked without opening any code.
 *
 *  • Medicare NCCI Policy Manual 2026 — the chapter PDFs, effective 1 Jan 2026:
 *    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-policy-manual
 *  • Which codes may not be billed together (NCCI PTP edits):
 *    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits
 *  • How many units a day are usually allowed (NCCI MUE table):
 *    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edits-mues
 *  • Code identities and bilateral indicators (Medicare Physician Fee Schedule, RVU26A file):
 *    https://www.cms.gov/files/zip/rvu26a.zip
 *
 *  The exact CPT descriptors and their bands come from the licensed AMA CPT 2026 codebook,
 *  which cannot be linked publicly. Everything above is free to open.
 * ════════════════════════════════════════════════════════════════════════════════════════════
 */

/** One visit: what was picked, what was answered, what must be suggested. */
export interface Visit {
  /** Plain description of the visit, as a clinician would say it. */
  visit: string;
  /** Exactly as it appears in the "Procedure type" box. */
  procedure: string;
  /** Answers keyed by the labels printed on the form. Repeating groups are lists. */
  answers: FormAnswers;
  /** Codes the system must suggest, in order. Empty when it must suggest nothing. */
  suggests: string[];
  /** The sentence shown to the provider when no code is suggested. */
  tells?: string;
  /** A sentence that must NOT be shown. */
  doesNotTell?: string;
  /** The source named under `tells`. */
  source?: string;
  /** The "Possible codes" list: summary line, codes ('+' marks an add-on) and the source named under it. */
  possible?: CodeList;
  /** The "Also possible" list under a suggested code. */
  alsoPossible?: CodeList;
}

export interface CodeList {
  summary: string;
  codes: string[];
  source?: string;
}

export type FormAnswers = Record<
  string,
  string | number | boolean | string[] | Record<string, string | number | boolean>[]
>;

// The names below are exactly what the provider sees in the procedure-type dropdown.
export const LACERATION = 'Laceration Repair (Wound Closure)';
export const CERUMEN = 'Impacted Cerumen Removal';
export const DRAINAGE = 'Incision & Drainage of Abscess';
export const FOREIGN_BODY = 'Foreign Body Removal';
export const SPLINT = 'Splinting & Strapping';
export const INJECTION = 'Therapeutic Injections & IV Infusions';
export const EKG = 'Diagnostic EKG';
export const BURN = 'Burn Treatment / Dressing';
export const LESION = 'Wart / Benign Lesion Destruction';
export const CATHETER = 'Urinary Catheterization';
export const NOSEBLEED = 'Nasal Packing (Epistaxis Control)';
export const ELBOW = "Reduction of Nursemaid's Elbow";
export const NAIL = 'Nail Trephination (Subungual Hematoma Drainage)';
export const NEBULIZER = 'Nebulizer Treatment';
export const IV_THERAPY = 'IV Therapy Or IV Catheter';
// Older names; notes saved under them open in the IV Therapy Or IV Catheter form.
export const IV_LINE = 'Intravenous (IV) Catheter Placement';
export const IV_LINE_REMOVAL = 'Intravenous (IV) Catheter Removal';

// ════════════════════════════════════════════════════════════════════════════════════════════
//  1. EAR WAX REMOVAL
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    AMA CPT Assistant, January 2016, pp. 1–4 — irrigation vs. instrumentation, and what counts
//    as impacted wax (authorized AAO-HNS republication):
//    https://www.entnet.org/wp-content/uploads/2022/01/CPT-Assistant-69209-Cerumen-Removal_website.pdf
//    Medicare RVU26A, row 69210, bilateral indicator 2 — why Medicare wants one unit and no
//    modifier where other payers want modifier 50: https://www.cms.gov/files/zip/rvu26a.zip
export const EAR_WAX: Visit[] = [
  {
    visit: 'Wax flushed out of one ear with water',
    procedure: CERUMEN,
    answers: { 'Impaction established by': 'inflammation', 'Left ear removal method': 'irrigation' },
    suggests: ['69209-LT'],
  },
  {
    visit: 'Wax flushed out of both ears with water',
    procedure: CERUMEN,
    answers: {
      'Impaction established by': 'inflammation',
      'Left ear removal method': 'irrigation',
      'Right ear removal method': 'irrigation',
    },
    suggests: ['69209-50'],
  },
  {
    visit: 'Wax removed from one ear with instruments under direct vision',
    procedure: CERUMEN,
    answers: { 'Impaction established by': 'hard symptomatic wax', 'Left ear removal method': 'instruments' },
    suggests: ['69210-LT'],
  },
  {
    visit: 'Wax removed from both ears with instruments — two ways to bill it, pick one',
    procedure: CERUMEN,
    answers: {
      'Impaction established by': 'inflammation',
      'Left ear removal method': 'instruments',
      'Right ear removal method': 'instruments',
    },
    // Most payers want one line with modifier 50; Medicare wants a single unit with no modifier.
    suggests: ['69210-50', '69210'],
  },
  {
    visit: 'Both water and instruments used on one ear — instruments decide the code',
    procedure: CERUMEN,
    answers: { 'Impaction established by': 'obstructed examination', 'Left ear removal method': 'both' },
    suggests: ['69210-LT'],
  },
  {
    visit: 'Wax was not impacted, so cleaning it is part of the visit, not a procedure',
    procedure: CERUMEN,
    answers: { 'Impaction established by': 'not impacted', 'Left ear removal method': 'irrigation' },
    suggests: [],
    tells: 'No separate cerumen-removal code for this case.',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  2. DRAINING AN ABSCESS OR OTHER COLLECTION
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    NCCI Policy Manual 2026, Chapter 3 (skin surgery, CPT 10000–19999):
//    https://www.cms.gov/files/document/03-chapter3-ncci-medicare-policy-manual-2026-final.pdf
//    MAC article A56766 — what a "complicated" drainage has to say in the note:
//    https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleId=56766
export const DRAINAGE_VISITS: Visit[] = [
  {
    visit: 'One abscess opened with a blade and drained',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'incision' },
    suggests: ['10060'],
  },
  {
    visit: 'Two separate abscesses opened and drained',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'incision', 'Distinct collections': 2 },
    suggests: ['10061'],
  },
  {
    visit: 'One abscess opened, drained and packed — packing makes it the complicated code',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'incision', Packing: true },
    suggests: ['10061'],
  },
  {
    visit: 'A blood collection under the skin opened and drained',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'hematoma/seroma', 'Drainage method': 'incision' },
    suggests: ['10140'],
  },
  {
    visit: 'An abscess drained with a needle instead of a cut',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'needle' },
    suggests: ['10160'],
  },
  {
    visit: 'A blood collection drained with a needle — the method decides, not the collection',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'hematoma/seroma', 'Drainage method': 'needle' },
    suggests: ['10160'],
  },
  {
    visit: 'A blister drained with a needle — the puncture-aspiration code names blisters',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'bulla', 'Drainage method': 'needle' },
    suggests: ['10160'],
  },
  {
    visit: 'An infected surgical wound opened with a drain placed',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'postoperative infection', 'Drainage method': 'incision', 'Drain placed': true },
    suggests: ['10180'],
  },
  {
    visit: 'An infected stitch line opened and drained, nothing complex documented — a simple abscess under the skin',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'postoperative infection', 'Drainage method': 'incision' },
    suggests: ['10060'],
  },
  {
    visit: 'A large friction blister on the heel opened with a blade — drained by incision like a hematoma',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'bulla', 'Drainage method': 'incision' },
    suggests: ['10140'],
  },
  {
    visit: 'A pilonidal cyst drained with a needle',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'pilonidal cyst', 'Drainage method': 'needle' },
    suggests: ['10160'],
  },
  {
    visit: 'A pilonidal cyst opened and drained',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'pilonidal cyst', 'Drainage method': 'incision' },
    suggests: ['10080'],
  },
  {
    visit: 'A pilonidal cyst opened and packed — packing makes it the complicated code',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'pilonidal cyst', 'Drainage method': 'incision', Packing: true },
    suggests: ['10081'],
  },
  {
    visit: 'Two pilonidal collections opened — still one unit',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'pilonidal cyst', 'Drainage method': 'incision', 'Distinct collections': 2 },
    suggests: ['10080'],
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  3. REMOVING A FOREIGN BODY
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    NCCI Policy Manual 2026, Chapter 8 §D.22 — eye removals on the same side are bundled:
//    https://www.cms.gov/files/document/08-chapter8-ncci-medicare-policy-manual-2026-final.pdf
//    Medicare RVU26A — code identities and which codes may carry a left/right modifier:
//    https://www.cms.gov/files/zip/rvu26a.zip
export const FOREIGN_BODY_VISITS: Visit[] = [
  {
    visit: 'A splinter pulled out of the skin without cutting',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'skin/subcutaneous', Side: 'left' },
    suggests: [],
    tells: 'Non-incisional skin foreign-body removal has no separate code in this family.',
  },
  {
    visit: 'A splinter cut out of the skin',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'skin/subcutaneous', 'Incision required': true, Side: 'left' },
    suggests: ['10120'],
  },
  {
    visit: 'A splinter cut out of an infected wound — infection makes it the complicated code',
    procedure: FOREIGN_BODY,
    answers: {
      'Foreign body location': 'skin/subcutaneous',
      'Incision required': true,
      'Infected wound': true,
      Side: 'left',
    },
    suggests: ['10121'],
  },
  {
    visit: 'A splinter cut out after a delayed presentation with scarring',
    procedure: FOREIGN_BODY,
    answers: {
      'Foreign body location': 'skin/subcutaneous',
      'Incision required': true,
      'Delayed presentation with scarring/dissection': true,
      Side: 'left',
    },
    suggests: ['10121'],
  },
  {
    visit: 'A bead taken out of a child’s nose',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'nose' },
    suggests: ['30300'],
  },
  {
    visit: 'Something taken out of the ear canal in the office',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'ear', Side: 'right' },
    suggests: ['69200-RT'],
  },
  {
    visit: 'Something taken out of the ear canal under general anaesthetic',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'ear', 'General anesthesia': true, Side: 'right' },
    suggests: ['69205-RT'],
  },
  {
    visit: 'A speck removed from the cornea using a slit lamp',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'cornea', 'Slit lamp used': true, Side: 'right' },
    suggests: ['65222-RT'],
  },
  {
    visit: 'A speck removed from the cornea without a slit lamp',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'cornea', Side: 'right' },
    suggests: ['65220-RT'],
  },
  {
    visit: 'A speck lying loose on the white of the eye',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'superficial conjunctiva', Side: 'left' },
    suggests: ['65205-LT'],
  },
  {
    visit: 'A speck embedded in the white of the eye',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'embedded conjunctiva', Side: 'left' },
    suggests: ['65210-LT'],
  },
  {
    visit: 'Something buried deeper than the fat under the skin — coded by body area and depth',
    procedure: FOREIGN_BODY,
    answers: { 'Foreign body location': 'deeper tissue', Side: 'left' },
    suggests: [],
    possible: {
      summary: 'Foreign bodies in deeper tissue are coded by body area and depth.',
      codes: ['20520', '20525', '23333', '24201', '25248', '27087', '27372', '28192', '28193'],
    },
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  4. SPLINTS AND STRAPPING
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    NCCI Policy Manual 2026, Chapter 4 §G — a splint applied as a dressing after another
//    procedure is not billed separately:
//    https://www.cms.gov/files/document/04-chapter4-ncci-medicare-policy-manual-2026-final.pdf
//    Noridian article A56112 — prefabricated vs. custom application:
//    https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleid=56112
export const SPLINT_VISITS: Visit[] = [
  {
    visit: 'A forearm splint moulded from plaster',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'forearm', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29125-LT'],
  },
  {
    visit: 'A long arm splint moulded from plaster',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'long arm', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29105-LT'],
  },
  {
    visit: 'A finger splint moulded from raw materials',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'finger',
      'Fabricated from raw materials': true,
      Side: 'left',
      'Fingers treated': 1,
    },
    suggests: ['29130-LT'],
  },
  {
    visit: 'A finger splint that allows movement',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'finger',
      'Splint mobility': 'dynamic',
      'Fabricated from raw materials': true,
      Side: 'left',
      'Fingers treated': 1,
    },
    suggests: ['29131-LT'],
  },
  {
    visit: 'A forearm splint that allows movement',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'forearm',
      'Splint mobility': 'dynamic',
      'Fabricated from raw materials': true,
      Side: 'left',
    },
    suggests: ['29126-LT'],
  },
  {
    visit: 'A long leg splint moulded from plaster',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'long leg', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29505-LT'],
  },
  {
    visit: 'A short leg splint moulded from plaster',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'short leg', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29515-LT'],
  },
  {
    visit: 'Chest strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'thorax' },
    suggests: ['29200'],
  },
  {
    visit: 'Shoulder strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'shoulder', Side: 'left' },
    suggests: ['29240-LT'],
  },
  {
    visit: 'Elbow or wrist strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'elbow/wrist', Side: 'left' },
    suggests: ['29260-LT'],
  },
  {
    visit: 'Hip strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'hip', Side: 'left' },
    suggests: ['29520-LT'],
  },
  {
    visit: 'Knee strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'knee', Side: 'left' },
    suggests: ['29530-LT'],
  },
  {
    visit: 'Ankle or foot strapping',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'ankle/foot', Side: 'left' },
    suggests: ['29540-LT'],
  },
  {
    visit: 'An Unna boot applied',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'Unna boot', Side: 'left' },
    suggests: ['29580-LT'],
  },
  {
    visit: 'An off-the-shelf brace simply handed to the patient',
    procedure: SPLINT,
    answers: { Device: 'prefabricated orthotic', 'Body region': 'forearm', Side: 'left' },
    suggests: [],
    tells: 'Prefabricated-device application has no separate application code.',
  },
  {
    visit: 'An off-the-shelf brace put on as a dressing after a procedure — the dressing rule comes first',
    procedure: SPLINT,
    answers: {
      Device: 'prefabricated orthotic',
      'Body region': 'forearm',
      'Care context': 'dressing after a procedure',
      Side: 'left',
    },
    suggests: [],
    tells: 'Dressing application is included in the preceding procedure.',
  },
  {
    visit: 'An off-the-shelf brace after surgery on the same area — the surgery rule comes first',
    procedure: SPLINT,
    answers: { Device: 'prefabricated orthotic', 'Body region': 'forearm', 'Same-area surgery': true, Side: 'left' },
    suggests: [],
    tells: 'Application is included in surgery or uses a prefabricated device.',
  },
  {
    visit: 'The splint was part of setting a fracture, so the fracture code covers it',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'forearm',
      'Care context': 'definitive fracture care',
      'Fabricated from raw materials': true,
      Side: 'left',
    },
    suggests: [],
    possible: {
      summary:
        'The cast or splint is included in the fracture treatment code. Use the closed fracture treatment code for the bone treated (21315–28665).',
      codes: [],
      source: 'NCCI Policy Manual, Ch. IV',
    },
  },
  {
    visit: 'A cast put on as definitive fracture care — the fracture code covers it',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'forearm', 'Care context': 'definitive fracture care', Side: 'left' },
    suggests: [],
    possible: {
      summary:
        'The cast or splint is included in the fracture treatment code. Use the closed fracture treatment code for the bone treated (21315–28665).',
      codes: [],
      source: 'NCCI Policy Manual, Ch. IV',
    },
  },
  {
    visit: 'An off-the-shelf brace as definitive fracture care — the fracture rule comes before the prefabricated one',
    procedure: SPLINT,
    answers: {
      Device: 'prefabricated orthotic',
      'Body region': 'forearm',
      'Care context': 'definitive fracture care',
      Side: 'left',
    },
    suggests: [],
    possible: {
      summary:
        'The cast or splint is included in the fracture treatment code. Use the closed fracture treatment code for the bone treated (21315–28665).',
      codes: [],
      source: 'NCCI Policy Manual, Ch. IV',
    },
  },
  {
    visit: 'A forearm cast for a buckle fracture, initial stabilization — the short arm cast, gauntlet also possible',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'forearm', 'Care context': 'initial stabilization', Side: 'left' },
    suggests: ['29075-LT'],
    alsoPossible: {
      summary: 'Also possible: 29085 if the cast covers only the hand and lower forearm.',
      codes: ['29085'],
    },
  },
  {
    visit: 'A long arm cast',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'long arm', Side: 'right' },
    suggests: ['29065-RT'],
  },
  {
    visit: 'A cast on 2 fingers of the right hand — one unit per finger',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'finger', Side: 'right', 'Fingers treated': 2 },
    suggests: ['29086-RT x2'],
    tells: 'Identify each finger treated and the applicable digit modifier.',
  },
  {
    visit: 'A long leg cast',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'long leg', Side: 'left' },
    suggests: ['29345-LT'],
  },
  {
    visit: 'A short leg cast — the walking cast is also possible',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'short leg', Side: 'left' },
    suggests: ['29405-LT'],
    alsoPossible: { summary: 'Also possible: 29425 if the cast is made to walk on.', codes: ['29425'] },
  },
  {
    visit: 'An ankle/foot cast — coded like a short leg cast',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'ankle/foot', Side: 'right' },
    suggests: ['29405-RT'],
    alsoPossible: { summary: 'Also possible: 29425 if the cast is made to walk on.', codes: ['29425'] },
  },
  {
    visit: 'A knee cast — the body region does not say which cast, so the arm and leg casts are listed',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'knee' },
    suggests: [],
    possible: {
      summary: 'Casts are coded by cast type and body part.',
      codes: ['29065', '29075', '29085', '29086', '29345', '29355', '29365', '29405', '29425'],
      source: 'NCCI Policy Manual, Ch. IV',
    },
  },
  {
    visit: 'A hip cast — the body and shoulder/hip casts are listed too',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'hip' },
    suggests: [],
    possible: {
      summary: 'Casts are coded by cast type and body part.',
      codes: [
        '29065',
        '29075',
        '29085',
        '29086',
        '29345',
        '29355',
        '29365',
        '29405',
        '29425',
        '29035',
        '29040',
        '29044',
        '29046',
        '29055',
        '29058',
        '29305',
        '29325',
      ],
      source: 'NCCI Policy Manual, Ch. IV',
    },
  },
  {
    visit: 'An Unna boot charted as a splint, not fabricated — still the Unna boot code',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'Unna boot', Side: 'left' },
    suggests: ['29580-LT'],
  },
  {
    visit: 'A plaster posterior splint on a sprained right ankle',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'ankle/foot', 'Fabricated from raw materials': true, Side: 'right' },
    suggests: ['29515-RT'],
  },
  {
    visit: 'A moulded knee splint — coded as a long leg splint',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'knee', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29505-LT'],
  },
  {
    visit: 'A moulded wrist splint — a wrist splint is a short arm splint',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'elbow/wrist', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: ['29125-LT'],
  },
  {
    visit: 'A moulded shoulder splint — no splint code for this region',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'shoulder', 'Fabricated from raw materials': true, Side: 'left' },
    suggests: [],
    tells: 'No splint code for this region.',
  },
  {
    visit: 'A dynamic splint on the left knee, moulded from raw materials — the unlisted code',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'knee',
      'Splint mobility': 'dynamic',
      'Fabricated from raw materials': true,
      Side: 'left',
    },
    suggests: ['29799-LT'],
    tells: '29799 is an unlisted code. Payers need a description of the splint and a comparable code.',
  },
  {
    visit: 'Dynamic splints on both knees — 29799 cannot take modifier 50, so one line with no modifier',
    procedure: SPLINT,
    answers: {
      Device: 'splint',
      'Body region': 'knee',
      'Splint mobility': 'dynamic',
      'Fabricated from raw materials': true,
      Side: 'both',
    },
    suggests: ['29799'],
    tells: '29799 is an unlisted code. Payers need a description of the splint and a comparable code.',
  },
  {
    visit: 'A fabricated low back splint — the unlisted code, and the low back takes no side',
    procedure: SPLINT,
    answers: { Device: 'splint', 'Body region': 'low back', 'Fabricated from raw materials': true },
    suggests: ['29799'],
    tells: '29799 is an unlisted code. Payers need a description of the splint and a comparable code.',
  },
  {
    visit: 'Low back strapping — not a covered application code',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'low back' },
    suggests: [],
    tells: 'Low-back strapping is not a covered application code.',
  },
  {
    visit: 'Forearm strapping — the elbow/wrist strapping code',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'forearm', Side: 'left' },
    suggests: ['29260-LT'],
  },
  {
    visit: 'Long arm strapping — the elbow/wrist strapping code',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'long arm', Side: 'left' },
    suggests: ['29260-LT'],
  },
  {
    visit: 'Short leg strapping — the ankle/foot strapping code',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'short leg', Side: 'left' },
    suggests: ['29540-LT'],
  },
  {
    visit: 'Long leg strapping — the knee strapping code',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'long leg', Side: 'left' },
    suggests: ['29530-LT'],
  },
  {
    visit: 'Buddy taping 2 fingers of the left hand — one unit per hand, and no finger count asked',
    procedure: SPLINT,
    answers: { Device: 'strap', 'Body region': 'finger', Side: 'left', 'Fingers treated': 2 },
    suggests: ['29280-LT'],
    doesNotTell: 'Identify each finger treated and the applicable digit modifier.',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  5. INJECTIONS, DRIPS AND FLUIDS
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    Medicare Claims Processing Manual, Chapter 12 §30.5 — the office/practitioner hierarchy:
//    which single administration is the "initial" one, and what counts as an extra hour:
//    https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c12.pdf
//    NCCI Policy Manual 2026, Chapter 11 §B — one initial code per visit, and fluid given to
//    carry a drug is not separately billable hydration:
//    https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
const LEFT_HAND = 'Hand (left)';
const RIGHT_HAND = 'Hand (right)';
const CATHETER_IN_LEFT_HAND: FormAnswers = {
  'Insertion time': '15:45',
  'IV site': 'Hand',
  Side: 'Left',
  Gauge: '22G',
  'Insertion attempts': 1,
  'Flushed, patent': true,
};
const CATHETER_OUT: FormAnswers = {
  'Removal time': '17:30',
  'Reason for removal': 'Completed',
  'Catheter tip intact': true,
  'Site condition': ['Clear, no signs of infection/phlebitis'],
};
export const INJECTION_VISITS: Visit[] = [
  {
    visit: 'One injection into the muscle',
    procedure: INJECTION,
    answers: { Administrations: [{ Route: 'IM/SC', Drug: 'ceftriaxone' }] },
    suggests: ['96372'],
  },
  {
    visit: 'One medication pushed into a vein',
    procedure: INJECTION,
    answers: { Administrations: [{ Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND }] },
    suggests: ['96374'],
  },
  {
    visit: 'A drip of medication running an hour and a half',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:30' },
      ],
    },
    suggests: ['96365'],
  },
  {
    visit: 'A drip of medication running two and a half hours plus one minute — two extra hours become billable',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '12:31' },
      ],
    },
    suggests: ['96365', '96366 x2'],
  },
  {
    visit: 'A drip that ran only ten minutes counts as a push, not an infusion',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'ondansetron', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:10' },
      ],
    },
    suggests: ['96374'],
  },
  {
    visit: 'A drip of exactly 15 minutes is still a push',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'ondansetron', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:15' },
      ],
    },
    suggests: ['96374'],
  },
  {
    visit: 'One minute more and it becomes an infusion',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'ondansetron', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:16' },
      ],
    },
    suggests: ['96365'],
  },
  {
    visit: 'A drip of one hour thirty-one minutes — the first extra hour becomes billable',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:31' },
      ],
    },
    suggests: ['96365', '96366'],
  },
  {
    visit: 'A drip of two hours thirty — still only one extra hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '12:30' },
      ],
    },
    suggests: ['96365', '96366'],
  },
  {
    visit: 'Plain fluids for dehydration, running one hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:00' },
      ],
    },
    suggests: ['96360'],
  },
  {
    visit: 'Plain fluids running two and a half hours plus one minute',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '12:31' },
      ],
    },
    suggests: ['96360', '96361 x2'],
  },
  {
    visit: 'Plain fluids for an hour and a half — still no extra hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:30' },
      ],
    },
    suggests: ['96360'],
  },
  {
    visit: 'Plain fluids for an hour and thirty-one minutes — the first extra hour becomes billable',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:31' },
      ],
    },
    suggests: ['96360', '96361'],
  },
  {
    visit: 'A litre of normal saline over one hour — the saline bag is billed too',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '11:00',
          'Normal saline volume': '1000 mL',
        },
      ],
    },
    suggests: ['96360', 'J7030'],
  },
  {
    visit: 'Half a litre of normal saline running two and a half hours plus one minute',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '12:31',
          'Normal saline volume': '500 mL',
        },
      ],
    },
    suggests: ['96360', '96361 x2', 'J7040'],
  },
  {
    visit: 'A 250 mL bag of normal saline over forty minutes',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '10:40',
          'Normal saline volume': '250 mL',
        },
      ],
    },
    suggests: ['96360', 'J7050'],
  },
  {
    visit: 'Two litre bags of normal saline in one interrupted hydration — one bag code per litre',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '11:00',
          'Same administration group (for interrupted infusions)': 'A',
          'Normal saline volume': '1000 mL',
        },
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '11:10',
          Stop: '12:10',
          'Same administration group (for interrupted infusions)': 'A',
          'Normal saline volume': '1000 mL',
        },
      ],
    },
    suggests: ['96360', '96361', 'J7030 x2'],
  },
  {
    visit: 'A saline bag hung for half an hour — no hydration service, so no saline code either',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '10:30',
          'Normal saline volume': '1000 mL',
        },
      ],
    },
    suggests: [],
    tells: 'Fluid replacement shorter than 31 minutes is not reported separately.',
  },
  {
    visit: 'Plain fluids for only half an hour — too short to bill',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:30' },
      ],
    },
    suggests: [],
    tells: 'Fluid replacement shorter than 31 minutes is not reported separately.',
  },
  {
    visit: 'Two bags of fluid at different times — one hydration of 100 minutes',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:50' },
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '12:00', Stop: '12:50' },
      ],
    },
    suggests: ['96360', '96361'],
  },
  {
    visit: 'Two litre bags running at the same time — the clock time counts once, each bag is billed',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Normal saline volume': '1000 mL',
        },
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': RIGHT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Normal saline volume': '1000 mL',
        },
      ],
    },
    suggests: ['96360', 'J7030 x2'],
  },
  {
    visit: 'A shot in the muscle and a medication pushed into a vein — the shot is a separate service',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IM/SC', Drug: 'ceftriaxone' },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
      ],
    },
    suggests: ['96374', '96372-59'],
    tells: 'Document each injection separately when billing multiple units.',
  },
  {
    visit: 'Two drips of the same drug at the same site, not grouped — joined into one 95-minute infusion',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:00', Stop: '14:45' },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '15:00', Stop: '15:50' },
      ],
    },
    suggests: ['96365', '96366'],
  },
  {
    visit: 'A push marked primary, then a 10-minute drip of another drug — a push-length drip is a push',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV infusion', Drug: 'ondansetron', 'IV access site': LEFT_HAND, Start: '14:05', Stop: '14:15' },
      ],
    },
    suggests: ['96374', '96375'],
  },
  {
    visit: 'The same drug pushed twice at the same site — the repeat has no practitioner code',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
      ],
    },
    suggests: ['96374'],
  },
  {
    visit: '"Vancomycin" and "vancomycin " are the same drug',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'Vancomycin', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV push', Drug: 'vancomycin ', 'IV access site': LEFT_HAND },
      ],
    },
    suggests: ['96374'],
  },
  {
    visit: 'The same drug pushed at a different site — not joined, a coder decides',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': RIGHT_HAND },
      ],
    },
    suggests: [],
    tells:
      "This case needs a coder's judgment — Additional intravenous administrations in this visit need a coder to assign their codes.",
  },
  {
    visit: 'A drip of the same drug as the push that leads, at the same site — a coder decides',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV infusion', Drug: 'ondansetron', 'IV access site': LEFT_HAND, Start: '14:00', Stop: '14:30' },
      ],
    },
    suggests: [],
    tells:
      "This case needs a coder's judgment — Additional intravenous administrations in this visit need a coder to assign their codes.",
  },
  {
    visit: 'A 30-minute drip marked primary, then a second drug for 100 minutes — sequential, with an extra hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV infusion',
          Drug: 'ceftriaxone',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '14:30',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '16:10' },
      ],
    },
    suggests: ['96365', '96367', '96366'],
  },
  {
    visit: 'A drip marked primary and a second drug running at the same time — concurrent',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV infusion',
          Drug: 'ceftriaxone',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '16:00' },
      ],
    },
    suggests: ['96365', '96368'],
  },
  {
    visit: 'A third drug also running at the same time — only one concurrent infusion is allowed',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV infusion',
          Drug: 'ceftriaxone',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '16:00' },
        { Route: 'IV infusion', Drug: 'metronidazole', 'IV access site': LEFT_HAND, Start: '14:45', Stop: '15:15' },
      ],
    },
    suggests: ['96365', '96368'],
    tells: 'Medicare allows 1 concurrent infusion (96368) per day.',
    source: 'Medicare MUE table',
  },
  {
    visit:
      'A push leads, then two drips overlap each other — the first is sequential, the overlap cannot be 96368 after a push',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '14:00', Stop: '15:00' },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '16:00' },
      ],
    },
    suggests: ['96374', '96367'],
    tells: 'Medicare allows 96368 only with an initial infusion or hydration code.',
    source: 'Medicare add-on code edits',
  },
  {
    visit: 'A push marked primary and an hour of fluids — the fluids become the additional hydration hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND, 'Primary reason for visit': true },
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '14:00', Stop: '15:00' },
      ],
    },
    suggests: ['96374', '96361'],
  },
  {
    visit: 'A dehydrated child: an hour of fluids marked primary and a push of medication',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Primary reason for visit': true,
        },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
      ],
    },
    suggests: ['96360', '96375'],
  },
  {
    visit: 'Twenty minutes of fluids marked primary and two pushes — the fluids are too short, so the first push leads',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '14:20',
          'Primary reason for visit': true,
        },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
        { Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND },
      ],
    },
    suggests: ['96374', '96375'],
  },
  {
    visit: 'Fluids marked primary with a drug drip running during them — the drip is concurrent',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:30',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '15:00' },
      ],
    },
    suggests: ['96360', '96368'],
  },
  {
    visit: 'Fluids marked primary, then a drug drip after they end — the drip is sequential',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '15:00',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '15:00', Stop: '15:30' },
      ],
    },
    suggests: ['96360', '96367'],
  },
  {
    visit:
      'Fluids marked primary with two drug drips overlapping each other — the first is sequential, the other concurrent',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '16:00',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '14:30', Stop: '15:00' },
        { Route: 'IV infusion', Drug: 'vancomycin', 'IV access site': LEFT_HAND, Start: '14:45', Stop: '15:45' },
      ],
    },
    suggests: ['96360', '96367', '96368'],
  },
  {
    visit:
      'Forty minutes of fluids marked primary, mostly under a drug drip — too little fluid time left, the drip leads',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '14:00',
          Stop: '14:40',
          'Primary reason for visit': true,
        },
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '14:15', Stop: '14:45' },
      ],
    },
    suggests: ['96365'],
  },
  // ── One note for the catheter and everything given through it (IV Therapy Or IV Catheter) ──
  //  Coding policy (dabrams, 2026-12-10): 36000 only when a catheter was put in and nothing was
  //  given through it; removal never adds a code. A row's IV access site defaults to the
  //  catheter insertion site.
  {
    visit: 'IV started and the patient sent out — nothing given, so the access itself is coded',
    procedure: IV_THERAPY,
    answers: {
      'Insertion time': '15:45',
      'IV site': 'Hand',
      Side: 'Left',
      Gauge: '20G',
      'Insertion attempts': 1,
      Administrations: [],
    },
    suggests: ['36000'],
  },
  {
    visit: 'Fluids for dehydration through the catheter, which is then taken out',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'Normal saline',
          Start: '15:50',
          Stop: '16:55',
          'Normal saline volume': '1000 mL',
          'Primary reason for visit': true,
        },
      ],
      ...CATHETER_OUT,
    },
    suggests: ['96360', 'J7030'],
    tells: '36000 is not suggested: the catheter insertion is included in the administration codes.',
  },
  {
    visit: 'Fluids marked primary and an ondansetron push through the same catheter',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'Normal saline',
          Start: '15:50',
          Stop: '17:20',
          'Normal saline volume': '1000 mL',
          'Primary reason for visit': true,
        },
        { Route: 'IV push', Drug: 'Ondansetron 4 mg', Start: '15:55' },
      ],
      ...CATHETER_OUT,
    },
    suggests: ['96360', '96375', 'J7030'],
  },
  {
    visit: 'Migraine: ketorolac push marked primary, a 15-minute diphenhydramine drip and an hour of fluids',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      'IV site': 'Antecubital',
      Side: 'Right',
      Administrations: [
        { Route: 'IV push', Drug: 'Ketorolac 30 mg', Start: '15:50', 'Primary reason for visit': true },
        { Route: 'IV infusion', Drug: 'Diphenhydramine 25 mg', Start: '15:55', Stop: '16:10' },
        {
          Route: 'IV hydration',
          Drug: 'Normal saline',
          Start: '16:00',
          Stop: '17:00',
          'Normal saline volume': '1000 mL',
        },
      ],
      ...CATHETER_OUT,
    },
    suggests: ['96374', '96361', '96375', 'J7030'],
  },
  {
    visit: 'An antibiotic drip marked primary, running during an hour and a half of fluids',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'Normal saline',
          Start: '14:00',
          Stop: '15:30',
          'Normal saline volume': '1000 mL',
        },
        {
          Route: 'IV infusion',
          Drug: 'Ceftriaxone 1 g',
          Start: '14:30',
          Stop: '15:00',
          'Primary reason for visit': true,
        },
      ],
      ...CATHETER_OUT,
    },
    suggests: ['96365', '96361', 'J7030'],
  },
  {
    visit: 'One push through the catheter — the push is coded, the access is not',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [{ Route: 'IV push', Drug: 'Ketorolac 30 mg', Start: '15:50' }],
    },
    suggests: ['96374'],
    tells: '36000 is not suggested: the catheter insertion is included in the administration codes.',
  },
  {
    visit: 'The line infiltrated and the fluids were restarted at a new site, not a separate line — one initial code',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [
        { Route: 'IV hydration', Drug: 'Normal saline', Start: '14:00', Stop: '14:40' },
        {
          Route: 'IV hydration',
          Drug: 'Normal saline',
          'IV access site': 'Forearm (right)',
          Start: '14:50',
          Stop: '15:40',
        },
      ],
    },
    suggests: ['96360'],
  },
  {
    visit: 'A second drug needed its own IV site, with the reason recorded — its own initial code with modifier 59',
    procedure: IV_THERAPY,
    answers: {
      ...CATHETER_IN_LEFT_HAND,
      Administrations: [
        { Route: 'IV push', Drug: 'Ketorolac 30 mg', Start: '14:00', 'Primary reason for visit': true },
        {
          Route: 'IV infusion',
          Drug: 'Ceftriaxone 1 g',
          'IV access site': 'Forearm (right)',
          Start: '14:30',
          Stop: '15:00',
          "Separate IV site required (drugs couldn't share a line)": true,
          Reason: 'Incompatible with the running line',
        },
      ],
    },
    suggests: ['96374', '96365-59'],
  },
  {
    visit: 'A note saved under the old Removal name — removal is never billed on its own',
    procedure: IV_LINE_REMOVAL,
    answers: {
      'Insertion time': '10:05',
      Gauge: '20G',
      'Insertion attempts': 2,
      'Removal time': '11:10',
      'Reason for removal': 'Completed',
      'Site condition': ['Clear, no signs of infection/phlebitis'],
    },
    suggests: [],
    tells: 'IV catheter removal is not reported separately.',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  6. HEART TRACING (EKG)
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    Medicare Claims Processing Manual, Chapter 13 §100.1 — tracing, interpretation and report:
//    https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c13.pdf
//    NCCI Policy Manual 2026, Chapter 11 §I:
//    https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
const EKG_REPORT: FormAnswers = {
  'Rate (bpm)': 72,
  'PR (ms)': 160,
  'QRS (ms)': 88,
  'QT (ms)': 380,
  Rhythm: 'sinus rhythm',
  Axis: 'normal',
  'Intervals and conduction': ['normal'],
  'ST / T': ['no acute ST-T wave changes'],
  'Comparison with prior': 'no prior EKG available',
  Impression: 'normal EKG',
};

export const EKG_VISITS: Visit[] = [
  {
    visit: 'The practice recorded the tracing and wrote a complete report',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT },
    suggests: ['93000'],
  },
  {
    visit: 'The practice only recorded the tracing; someone else reads it',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing only' },
    suggests: ['93005'],
  },
  {
    visit: 'The practice only read a tracing recorded elsewhere, and wrote a complete report',
    procedure: EKG,
    answers: { 'Component furnished': 'interpretation/report only', ...EKG_REPORT },
    suggests: ['93010'],
  },
  {
    visit: 'Two tracings the same day by the same clinician',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', 'Same-day recordings': 2, ...EKG_REPORT },
    suggests: ['93000', '93000-76'],
  },
  {
    visit: 'Two tracings the same day by different clinicians',
    procedure: EKG,
    answers: {
      'Component furnished': 'tracing and report',
      'Same-day recordings': 2,
      'Repeat clinician': 'different',
      ...EKG_REPORT,
    },
    suggests: ['93000', '93000-77'],
  },
  {
    visit: 'The tracing was part of a stress test, so it is not billed on its own',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', 'ECG integral to stress testing or monitoring': true },
    suggests: [],
    tells: 'The ECG is included in the stress test or monitoring service.',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  7. BURNS
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    NCCI MUE table — the daily unit allowance used for the burn codes:
//    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edits-mues
//    ACEP Coding and Nomenclature Committee, 2019 — how burn treatment is documented and the
//    body-surface bands (corroboration, not a CPT codebook):
//    https://www.acepnow.com/article/coding-wizard-how-to-document-burn-treatment/
export const BURN_VISITS: Visit[] = [
  {
    visit: 'A first-degree burn treated',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'first' },
    suggests: ['16000'],
  },
  {
    visit: 'A blistering burn just under 5% of the body',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness', 'Treated partial-thickness body surface (%)': 4.9 },
    suggests: ['16020'],
  },
  {
    visit: 'A blistering burn at exactly 5% — the band starts here',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness', 'Treated partial-thickness body surface (%)': 5 },
    suggests: ['16025'],
  },
  {
    visit: 'A blistering burn at exactly 10% — still the middle band',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness', 'Treated partial-thickness body surface (%)': 10 },
    suggests: ['16025'],
  },
  {
    visit: 'A blistering burn just over 10%',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness', 'Treated partial-thickness body surface (%)': 10.1 },
    suggests: ['16030'],
  },
  {
    visit: 'A full-thickness burn — the escharotomy, debridement and graft-site codes are listed',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'full thickness' },
    suggests: [],
    possible: {
      summary:
        '16020–16030 are for partial-thickness burns. Full-thickness care uses the codes below. Dressing-only care with referral has no burn code.',
      codes: ['16035', '+16036', '11042', '+11045', '15002', '15004'],
    },
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  8. THE REMAINING PROCEDURES
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules — one line per procedure in this section:
//    Warts and other benign lesions — MAC article A57482 gives the 1–14 / 15+ lesion bands:
//    https://www.cms.gov/medicare-coverage-database/view/article.aspx?articleid=57482
//    Bladder catheter — NCCI Chapter 7: catheter insertion is part of a surgical package:
//    https://www.cms.gov/files/document/07-chapter7-ncci-medicare-policy-manual-2026-final.pdf
//    Nosebleed packing — NCCI Chapter 5 §C.5: bleeding control during a scope is not separate:
//    https://www.cms.gov/files/document/05-chapter5-ncci-medicare-policy-manual-2026-final.pdf
//    Nursemaid's elbow — NCCI Chapter 4 (dislocation bundling) and RVU26A row 24640:
//    https://www.cms.gov/files/document/04-chapter4-ncci-medicare-policy-manual-2026-final.pdf
//    Nail trephination — NCCI Chapter 3 and RVU26A row 11740:
//    https://www.cms.gov/files/document/03-chapter3-ncci-medicare-policy-manual-2026-final.pdf
//    Nebulizer and IV placement — NCCI Chapter 11 §J.7–8 (one treatment per episode) and §B.4
//    (the IV line is part of the administration it serves):
//    https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
export const OTHER_VISITS: Visit[] = [
  {
    visit: 'One wart frozen off',
    procedure: LESION,
    answers: { 'Lesion category': 'benign (excluding tags/vascular)' },
    suggests: ['17110'],
  },
  {
    visit: 'Fourteen warts — still the first code',
    procedure: LESION,
    answers: { 'Lesion category': 'benign (excluding tags/vascular)', 'Lesion count': 14 },
    suggests: ['17110'],
  },
  {
    visit: 'Fifteen warts — the code changes here',
    procedure: LESION,
    answers: { 'Lesion category': 'benign (excluding tags/vascular)', 'Lesion count': 15 },
    suggests: ['17111'],
  },
  {
    visit: 'One skin tag removed',
    procedure: LESION,
    answers: { 'Lesion category': 'skin tags' },
    suggests: ['11200'],
  },
  {
    visit: 'Twenty-two skin tags — the first 15, then one more band of 10',
    procedure: LESION,
    answers: { 'Lesion category': 'skin tags', 'Lesion count': 22 },
    suggests: ['11200', '11201'],
  },
  {
    visit: 'Thirty skin tags — two extra bands, one over the daily allowance',
    procedure: LESION,
    answers: { 'Lesion category': 'skin tags', 'Lesion count': 30 },
    suggests: ['11200', '11201 x2'],
    tells:
      'Documented quantity 2 exceeds the usual daily allowance of 1. Review before billing; the quantity is unchanged.',
  },
  {
    visit: 'One precancerous spot frozen off',
    procedure: LESION,
    answers: { 'Lesion category': 'premalignant' },
    suggests: ['17000'],
  },
  {
    visit: 'Five precancerous spots — the first, then one unit for each of the rest',
    procedure: LESION,
    answers: { 'Lesion category': 'premalignant', 'Lesion count': 5 },
    suggests: ['17000', '17003 x4'],
  },
  {
    visit: 'Fifteen precancerous spots — one code for all of them',
    procedure: LESION,
    answers: { 'Lesion category': 'premalignant', 'Lesion count': 15 },
    suggests: ['17004'],
  },
  {
    visit: 'A vascular lesion — coded by the area treated',
    procedure: LESION,
    answers: { 'Lesion category': 'vascular' },
    suggests: [],
    possible: { summary: 'Vascular lesions are coded by area.', codes: ['17106', '17107', '17108'] },
  },
  {
    visit: 'A malignant lesion — coded by site and diameter',
    procedure: LESION,
    answers: { 'Lesion category': 'malignant' },
    suggests: [],
    possible: {
      summary:
        'Malignant lesions are coded by site and diameter: trunk, arms or legs 17260–17266, scalp, neck, hands, feet or genitalia 17270–17276, face, ears, eyelids, nose, lips or mucous membrane 17280–17286.',
      codes: [],
    },
  },
  {
    visit: 'An anogenital lesion — coded by site',
    procedure: LESION,
    answers: { 'Lesion category': 'anogenital' },
    suggests: [],
    possible: {
      summary:
        'Anogenital lesions are coded by site: anus 46900–46924, penis 54050–54065, vulva 56501 or 56515, vagina 57061 or 57065.',
      codes: [],
    },
  },
  {
    visit: 'A straight catheter passed and removed',
    procedure: CATHETER,
    answers: { 'Catheter type': 'straight' },
    suggests: ['51701'],
  },
  {
    visit: 'A catheter left in place',
    procedure: CATHETER,
    answers: { 'Catheter type': 'indwelling' },
    suggests: ['51702'],
  },
  {
    visit: 'A catheter left in place after a difficult insertion',
    procedure: CATHETER,
    answers: { 'Catheter type': 'indwelling', 'Complicated indwelling insertion': true },
    suggests: ['51703'],
  },
  {
    visit: 'A catheter passed only to collect a urine sample — Medicare has its own code for that',
    procedure: CATHETER,
    answers: { 'Catheter type': 'straight', Purpose: 'specimen only' },
    suggests: ['51701', 'P9612'],
  },
  {
    visit: 'The catheter was part of another procedure',
    procedure: CATHETER,
    answers: { 'Catheter type': 'straight', 'Part of another procedure': true },
    suggests: [],
    tells: 'Catheterization is included in the other procedure.',
  },
  {
    visit: 'A nosebleed on the left stopped with cautery',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'limited' },
    suggests: ['30901-LT'],
  },
  {
    visit: 'A stubborn nosebleed on the left needing repeated attempts',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'extensive' },
    suggests: ['30903-LT'],
  },
  {
    visit: 'Both nostrils treated the same way — one line, both sides',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'limited', 'Right anterior treatment': 'limited' },
    suggests: ['30901-50'],
  },
  {
    visit: 'Left nostril stubborn, right one simple — two lines, the lesser one marked as separate work',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'extensive', 'Right anterior treatment': 'limited' },
    suggests: ['30903-LT', '30901-RT-59'],
  },
  {
    visit: 'A bleed from the back of the nose treated for the first time',
    procedure: NOSEBLEED,
    answers: { 'Posterior treatment': 'first', 'Posterior side': 'left' },
    suggests: ['30905'],
  },
  {
    visit: 'A bleed from the back of the nose treated again',
    procedure: NOSEBLEED,
    answers: { 'Posterior treatment': 'repeat', 'Posterior side': 'left' },
    suggests: ['30906'],
  },
  {
    visit: 'Only a temporary pledget was used — nothing separately billable',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'temporary pledget only' },
    suggests: [],
    tells: 'No separately coded cautery or retained packing documented.',
  },
  {
    visit: 'The bleeding was caused by another nasal procedure, so it is part of that one',
    procedure: NOSEBLEED,
    answers: { 'Left anterior treatment': 'limited', 'Bleeding caused by another nasal procedure': true },
    suggests: [],
    tells: 'Bleeding control is included in the procedure that caused it.',
  },
  {
    visit: 'An endoscope was needed to control the bleeding on the left',
    procedure: NOSEBLEED,
    answers: {
      'Left anterior treatment': 'limited',
      'Bleeding control required an endoscope (not visualization alone)': true,
    },
    suggests: ['31238-LT'],
  },
  {
    visit: 'Stubborn left-sided bleeding that packing did not stop, controlled through an endoscope — no packing code',
    procedure: NOSEBLEED,
    answers: {
      'Left anterior treatment': 'extensive',
      'Bleeding control required an endoscope (not visualization alone)': true,
    },
    suggests: ['31238-LT'],
    doesNotTell:
      'Describe failed initial control, repeated cautery or layered/deeper packing; a tampon or balloon alone does not establish extensive treatment.',
  },
  {
    visit: 'Both sides treated through an endoscope — one line, both sides',
    procedure: NOSEBLEED,
    answers: {
      'Left anterior treatment': 'limited',
      'Posterior treatment': 'first',
      'Posterior side': 'right',
      'Bleeding control required an endoscope (not visualization alone)': true,
    },
    suggests: ['31238-50'],
  },
  {
    visit: 'Endoscopic control with no side treated on the form — no side modifier',
    procedure: NOSEBLEED,
    answers: { 'Bleeding control required an endoscope (not visualization alone)': true },
    suggests: ['31238'],
  },
  {
    visit: 'Endoscopic control of bleeding caused by another nasal procedure — still part of that one',
    procedure: NOSEBLEED,
    answers: {
      'Left anterior treatment': 'limited',
      'Bleeding caused by another nasal procedure': true,
      'Bleeding control required an endoscope (not visualization alone)': true,
    },
    suggests: [],
    tells: 'Bleeding control is included in the procedure that caused it.',
  },
  {
    visit: "A child's pulled elbow put back",
    procedure: ELBOW,
    answers: { Condition: 'subluxation' },
    suggests: ['24640'],
  },
  {
    visit: 'The X-ray shows a fracture above the elbow — not a pulled elbow, chart the splint instead',
    procedure: ELBOW,
    answers: { Condition: 'true dislocation/fracture' },
    suggests: [],
    tells:
      "This isn't a nursemaid's elbow. Chart the fracture or dislocation care as Splint Application / Immobilization instead.",
  },
  {
    visit: 'A toddler with arm pain, no confirmed pulled elbow and no reduction — bill the visit only',
    procedure: ELBOW,
    answers: { Condition: 'other/unconfirmed' },
    suggests: [],
    tells: 'No procedure code applies. 24640 is only for a reduced radial head subluxation. Bill the visit (E/M).',
  },
  {
    visit: 'Blood released from under one nail',
    procedure: NAIL,
    answers: {},
    suggests: ['11740'],
  },
  {
    visit: 'Blood released from under two nails',
    procedure: NAIL,
    answers: { 'Digits treated': 2 },
    suggests: ['11740 x2'],
  },
  {
    visit: 'A crushed fingertip: the nail was taken off to reach the blood — the nail codes, no drainage code',
    procedure: NAIL,
    answers: { 'Nail removed': true },
    suggests: [],
    possible: {
      summary: 'Nail removal and nail bed repair have their own codes, and they include the drainage.',
      codes: ['11730', '+11732', '11750', '11760', '11762'],
      source: 'ACEP Now, nail procedures',
    },
  },
  {
    visit: 'The nail bed was repaired — the same nail codes',
    procedure: NAIL,
    answers: { 'Nail bed repaired': true },
    suggests: [],
    possible: {
      summary: 'Nail removal and nail bed repair have their own codes, and they include the drainage.',
      codes: ['11730', '+11732', '11750', '11760', '11762'],
      source: 'ACEP Now, nail procedures',
    },
  },
  {
    visit: 'One breathing treatment given',
    procedure: NEBULIZER,
    answers: {},
    suggests: ['94640'],
  },
  {
    visit: 'Two separate breathing treatments the same day',
    procedure: NEBULIZER,
    answers: { 'Episodes of care': 2 },
    suggests: ['94640', '94640-76'],
  },
  {
    visit: 'Continuous breathing treatment lasting over an hour',
    procedure: NEBULIZER,
    answers: { 'Continuous treatment over one hour': true },
    suggests: [],
    tells:
      "This case needs a coder's judgment — Continuous inhalation treatment lasting over one hour is coded separately.",
  },
  {
    visit: 'A drip line put in and nothing else — charting it is the documentation',
    procedure: IV_LINE,
    answers: {},
    suggests: ['36000'],
  },
  {
    visit: 'A drip line taken out after the fluids finished — removal is never billed on its own',
    procedure: IV_LINE_REMOVAL,
    answers: {
      'Insertion time': '09:50',
      'Removal time': '11:10',
      Gauge: '20G',
      'Insertion attempts': 1,
      'Reason for removal': 'Completed',
      'Catheter tip intact': true,
      'Site condition': ['Clear, no signs of infection/phlebitis'],
    },
    suggests: [],
    tells: 'IV catheter removal is not reported separately.',
    doesNotTell: 'Record whether the catheter tip was intact.',
  },
  {
    visit: 'A drip line taken out, tip not yet checked — the note asks for it',
    procedure: IV_LINE_REMOVAL,
    answers: {},
    suggests: [],
    tells: 'Record whether the catheter tip was intact.',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  9. WOUND REPAIR — the code depends on where the wound is, how deep the repair was,
//     and how long the wound is. Read each table as: this site, this length → this code.
//     A length is the first length that falls into that band.
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    ACEP Wound Repair FAQ §§2–10 — simple vs. intermediate vs. complex, and when the lengths
//    of several wounds are added together:
//    https://www.acep.org/administration/reimbursement/reimbursement-faqs/wound-repair
//    NCCI Policy Manual 2026, Chapter 3 §H and §L — repair bundling:
//    https://www.cms.gov/files/document/03-chapter3-ncci-medicare-policy-manual-2026-final.pdf

/** Stitches through the skin only. */
export const SIMPLE_REPAIR: [site: string, lengthCm: number, code: string][] = [
  ['trunk', 1, '12001'],
  ['trunk', 2.6, '12002'],
  ['trunk', 7.6, '12004'],
  ['trunk', 12.6, '12005'],
  ['trunk', 20.1, '12006'],
  ['trunk', 30.1, '12007'],
  ['face', 1, '12011'],
  ['face', 2.6, '12013'],
  ['face', 5.1, '12014'],
  ['face', 7.6, '12015'],
  ['face', 12.6, '12016'],
  ['face', 20.1, '12017'],
  ['face', 30.1, '12018'],
];

/** A deeper repair: here the wound was heavily contaminated and needed extensive cleaning. */
export const INTERMEDIATE_REPAIR: [site: string, lengthCm: number, code: string][] = [
  ['trunk', 1, '12031'],
  ['trunk', 2.6, '12032'],
  ['trunk', 7.6, '12034'],
  ['trunk', 12.6, '12035'],
  ['trunk', 20.1, '12036'],
  ['trunk', 30.1, '12037'],
  ['neck', 1, '12041'],
  ['neck', 2.6, '12042'],
  ['neck', 7.6, '12044'],
  ['neck', 12.6, '12045'],
  ['neck', 20.1, '12046'],
  ['neck', 30.1, '12047'],
  ['face', 1, '12051'],
  ['face', 2.6, '12052'],
  ['face', 5.1, '12053'],
  ['face', 7.6, '12054'],
  ['face', 12.6, '12055'],
  ['face', 20.1, '12056'],
  ['face', 30.1, '12057'],
];

/** The hardest repairs: contaminated AND with bone, cartilage or tendon showing. Past 7.5 cm
 *  the extra length is billed with a second, add-on code, one unit per extra 5 cm started. */
export const COMPLEX_REPAIR: [site: string, lengthCm: number, codes: string[]][] = [
  ['trunk', 2, ['13100']],
  ['trunk', 2.6, ['13101']],
  ['trunk', 7.5, ['13101']],
  ['trunk', 7.6, ['13101', '13102']],
  ['trunk', 12.5, ['13101', '13102']],
  ['trunk', 12.6, ['13101', '13102 x2']],
  ['trunk', 17.6, ['13101', '13102 x3']],
  ['scalp', 2, ['13120']],
  ['scalp', 2.6, ['13121']],
  ['scalp', 7.6, ['13121', '13122']],
  ['neck', 2, ['13131']],
  ['neck', 2.6, ['13132']],
  ['neck', 7.6, ['13132', '13133']],
  ['eyelid', 2, ['13151']],
  ['eyelid', 2.6, ['13152']],
  ['eyelid', 7.6, ['13152', '13153']],
];

export const WOUND_REPAIR_VISITS: Visit[] = [
  {
    visit: 'One 2 cm cut on the trunk closed with a single layer of stitches',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' }] },
    suggests: ['12001'],
  },
  {
    visit: 'A cut closed with skin staples — billed like stitches through the skin only',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'staples' }] },
    suggests: ['12001'],
  },
  {
    visit: 'Two cuts of the same kind — their lengths are added together before choosing the code',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' },
        { Site: 'arm', 'Length (cm)': 3, Closure: 'single layer' },
      ],
    },
    suggests: ['12002'],
  },
  {
    visit: 'A cut glued shut — Medicare has its own code for glue-only closure',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'adhesive only' }] },
    suggests: ['12001', 'G0168'],
  },
  {
    visit: 'A cut closed with adhesive strips only — no repair code',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'strips only' }] },
    suggests: [],
    tells: 'No separate repair code for the documented closure.',
  },
  {
    visit: 'A flap was deliberately created — the tissue transfer codes are listed, not a repair code',
    procedure: LACERATION,
    answers: {
      Wounds: [
        {
          Site: 'trunk',
          'Length (cm)': 2,
          Closure: 'single layer',
          'Deliberately developed adjacent tissue transfer': true,
        },
      ],
    },
    suggests: [],
    possible: {
      summary:
        "The repair isn't coded with a tissue transfer for the same wound. Site and defect size (sq cm) pick the code.",
      codes: ['14000', '14001', '14020', '14021', '14040', '14041', '14060', '14061', '14301', '+14302'],
      source: 'NCCI Policy Manual, Ch. III',
    },
  },
  {
    visit:
      'A stitched arm cut and a trunk wound closed with a flap — the arm cut keeps its code, the flap gets the list',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'arm', 'Length (cm)': 3, Closure: 'single layer' },
        { Site: 'trunk', Closure: 'single layer', 'Deliberately developed adjacent tissue transfer': true },
      ],
    },
    suggests: ['12002'],
    possible: {
      summary:
        "The repair isn't coded with a tissue transfer for the same wound. Site and defect size (sq cm) pick the code.",
      codes: ['14000', '14001', '14020', '14021', '14040', '14041', '14060', '14061', '14301', '+14302'],
      source: 'NCCI Policy Manual, Ch. III',
    },
  },
  {
    visit:
      'A second wound has complex findings but a single-layer repair — no wound is coded until the repair type is checked',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' },
        {
          Site: 'arm',
          'Length (cm)': 2,
          Closure: 'single layer',
          'Exposed bone/cartilage/tendon/named neurovascular structure': true,
          'Wound-edge debridement': true,
        },
      ],
    },
    suggests: [],
    tells:
      'Wound 2: Complex repair needs a layered repair or a contaminated wound, plus a complex finding. You documented Exposed bone/cartilage/tendon/named neurovascular structure and Wound-edge debridement with a simple repair. Check the repair type.',
    source: 'ACEP Wound Repair FAQ',
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  10. WHEN THE FORM IS NOT FINISHED — the system must ask, never guess.
//      Each line: what is left blank → the exact sentence the provider must see.
// ════════════════════════════════════════════════════════════════════════════════════════════
//  No outside source to read here: this is the product rule that the system asks rather than
//  guesses. The wording below is what the provider must see on screen.
export const UNFINISHED_FORMS: { visit: string; procedure: string; answers: FormAnswers; asksFor: string[] }[] = [
  {
    visit: 'The form was opened and nothing filled in — one wound row is waiting',
    procedure: LACERATION,
    answers: {},
    asksFor: ['Wound 1: Site', 'Wound 1: Closure'],
  },
  {
    visit: 'A wound with a length but no site and no closure',
    procedure: LACERATION,
    answers: { Wounds: [{ 'Length (cm)': 2 }] },
    asksFor: ['Wound 1: Site', 'Wound 1: Closure'],
  },
  {
    visit: 'A first wound is complete, a second one was added and left blank',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' }, {}] },
    asksFor: ['Wound 2: Site', 'Wound 2: Closure'],
  },
  {
    visit: 'A wound with a site and closure but no length',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', Closure: 'single layer' }] },
    asksFor: ['Wound 1: Length (cm)'],
  },
  {
    visit: 'Nothing answered about the drainage',
    procedure: DRAINAGE,
    answers: {},
    asksFor: ['Collection type', 'Drainage method'],
  },
  {
    visit: 'No administration has been added yet',
    procedure: INJECTION,
    answers: { Administrations: [] },
    asksFor: ['Administrations'],
  },
  {
    visit: 'A second administration was added and left blank',
    procedure: INJECTION,
    answers: {
      Administrations: [{ Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND }, {}],
    },
    asksFor: ['Administration 2: Route', 'Administration 2: Drug'],
  },
  {
    visit: 'An infusion with no start and stop time',
    procedure: INJECTION,
    answers: { Administrations: [{ Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND }] },
    asksFor: ['Administration 1: Start', 'Administration 1: Stop'],
  },
  {
    visit: 'A second drug at its own IV site, but the reason a separate site was required is missing',
    procedure: IV_THERAPY,
    answers: {
      'IV site': 'Hand',
      Side: 'Left',
      Administrations: [
        { Route: 'IV push', Drug: 'Ketorolac 30 mg', 'Primary reason for visit': true },
        {
          Route: 'IV infusion',
          Drug: 'Ceftriaxone 1 g',
          'IV access site': 'Forearm (right)',
          Start: '14:30',
          Stop: '15:00',
          "Separate IV site required (drugs couldn't share a line)": true,
        },
      ],
    },
    asksFor: ['Administration 2: Reason'],
  },
  {
    visit: 'A push with no IV access site and no catheter insertion site to fall back on',
    procedure: IV_THERAPY,
    answers: { Administrations: [{ Route: 'IV push', Drug: 'Ketorolac 30 mg' }] },
    asksFor: ['Administration 1: IV access site'],
  },
  {
    visit: 'Two medications pushed and neither marked as the primary reason for the visit',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
        { Route: 'IV push', Drug: 'ketorolac', 'IV access site': LEFT_HAND },
      ],
    },
    asksFor: ['Primary reason for visit'],
  },
  {
    visit: 'Fluids and a medication push, neither marked as the primary reason for the visit',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '14:00', Stop: '15:00' },
        { Route: 'IV push', Drug: 'ondansetron', 'IV access site': LEFT_HAND },
      ],
    },
    asksFor: ['Primary reason for visit'],
  },
  {
    visit: 'The burn degree has not been chosen',
    procedure: BURN,
    answers: {},
    asksFor: ['Deepest burn degree treated'],
  },
  {
    visit: 'A blistering burn with no surface area given',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness' },
    asksFor: ['Treated partial-thickness body surface (%)'],
  },
  {
    visit: 'The EKG component has not been chosen',
    procedure: EKG,
    answers: {},
    asksFor: ['Component furnished'],
  },
  {
    visit: 'The tracing was recorded but nothing of the report is written yet',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report' },
    asksFor: [
      'Rate (bpm)',
      'PR, QRS and QT intervals',
      'Rhythm',
      'Axis',
      'Intervals and conduction',
      'ST / T',
      'Comparison with prior',
      'Impression',
    ],
  },
  {
    visit: 'A tracing recorded elsewhere is to be read, but the report is not written yet',
    procedure: EKG,
    answers: { 'Component furnished': 'interpretation/report only' },
    asksFor: [
      'Rate (bpm)',
      'PR, QRS and QT intervals',
      'Rhythm',
      'Axis',
      'Intervals and conduction',
      'ST / T',
      'Comparison with prior',
      'Impression',
    ],
  },
  {
    visit: 'The report has everything but the comparison with a prior tracing and the QT',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT, 'QT (ms)': '', 'Comparison with prior': '' },
    asksFor: ['PR, QRS and QT intervals', 'Comparison with prior'],
  },
  {
    visit: 'Intervals and conduction say "normal" beside a block',
    procedure: EKG,
    answers: {
      'Component furnished': 'tracing and report',
      ...EKG_REPORT,
      'Intervals and conduction': ['normal', 'first-degree AV block'],
    },
    asksFor: ['Intervals and conduction'],
  },
  {
    visit: 'The ST / T finding is not one of the choices',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT, 'ST / T': ['ST elevation, all leads'] },
    asksFor: ['ST / T'],
  },
  {
    visit: 'The axis is below -180°',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT, 'Axis (°)': -181 },
    asksFor: ['Axis (°)'],
  },
  {
    visit: 'The axis is above +180°',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT, 'Axis (°)': 181 },
    asksFor: ['Axis (°)'],
  },
  {
    visit: 'The catheter type has not been chosen',
    procedure: CATHETER,
    answers: {},
    asksFor: ['Catheter type'],
  },
  {
    visit: 'The lesion category has not been chosen',
    procedure: LESION,
    answers: {},
    asksFor: ['Lesion category'],
  },
  {
    visit: 'The elbow condition has not been chosen',
    procedure: ELBOW,
    answers: {},
    asksFor: ['Condition'],
  },
  {
    visit: 'The splint device and body region have not been chosen',
    procedure: SPLINT,
    answers: { 'Fabricated from raw materials': true },
    asksFor: ['Device', 'Body region'],
  },
  {
    visit: 'A back-of-the-nose bleed was treated but the side is missing',
    procedure: NOSEBLEED,
    answers: { 'Posterior treatment': 'first' },
    asksFor: ['Posterior side'],
  },
  {
    visit: 'The foreign body location has not been chosen',
    procedure: FOREIGN_BODY,
    answers: {},
    asksFor: ['Foreign body location'],
  },
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  11. EVERY VISIT IN ONE LIST — the tests run this list from top to bottom.
// ════════════════════════════════════════════════════════════════════════════════════════════
export const ALL_VISITS: Visit[] = [
  ...EAR_WAX,
  ...DRAINAGE_VISITS,
  ...FOREIGN_BODY_VISITS,
  ...SPLINT_VISITS,
  ...INJECTION_VISITS,
  ...EKG_VISITS,
  ...BURN_VISITS,
  ...OTHER_VISITS,
  ...WOUND_REPAIR_VISITS,
];

// ════════════════════════════════════════════════════════════════════════════════════════════
//  12. CHECKING THE CODES ALREADY ON THE BILL
//      The first table above is about what the system SUGGESTS. This one is the other direction:
//      the provider has put a code on the visit, and the system says whether the answers back it up.
//
//      verdict 'supported'    — the answers produce exactly this code
//      verdict 'not supported' — the answers produce something else; `because` is what the provider reads
//      verdict 'not checked'  — the code is outside this procedure's rules, so the system leaves it alone
// ════════════════════════════════════════════════════════════════════════════════════════════
//  Read the rules:
//    NCCI MUE table — the usual daily unit allowance per code:
//    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edits-mues
//    NCCI PTP edits — which two codes may not be billed for the same visit:
//    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits
export const CODE_CHECKS: {
  visit: string;
  procedure: string;
  answers: FormAnswers;
  billed: { code: string; units?: number; modifiers?: string[] };
  verdict: 'supported' | 'not supported' | 'not checked';
  because?: string;
}[] = [
  {
    visit: 'A 2 cm trunk cut, single layer — and 12001 is on the bill',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' }] },
    billed: { code: '12001' },
    verdict: 'supported',
  },
  {
    visit: 'The same 2 cm cut, but a longer-wound code was billed',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' }] },
    billed: { code: '12004' },
    verdict: 'not supported',
    because: 'The answers support 12001 instead.',
  },
  {
    visit: 'An office-visit code sits on the same visit — not this procedure’s business',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' }] },
    billed: { code: '99213' },
    verdict: 'not checked',
  },
  {
    visit: 'One abscess drained, and the multiple-abscess code was billed',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'incision' },
    billed: { code: '10061' },
    verdict: 'not supported',
    because: 'The answers support 10060 instead.',
  },
  {
    visit: 'One abscess drained, and the simple code was billed',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'incision' },
    billed: { code: '10060' },
    verdict: 'supported',
  },
  {
    visit: 'Five collections aspirated and five units billed',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'needle', 'Distinct collections': 5 },
    billed: { code: '10160', units: 5 },
    verdict: 'supported',
  },
  {
    visit: 'Five collections aspirated but only one unit billed',
    procedure: DRAINAGE,
    answers: { 'Collection type': 'abscess', 'Drainage method': 'needle', 'Distinct collections': 5 },
    billed: { code: '10160', units: 1 },
    verdict: 'not supported',
    because: 'The answers support 5 units of 10160; 1 unit selected.',
  },
  {
    visit: 'Both ears irrigated and billed as one bilateral line',
    procedure: CERUMEN,
    answers: {
      'Impaction established by': 'inflammation',
      'Left ear removal method': 'irrigation',
      'Right ear removal method': 'irrigation',
    },
    billed: { code: '69209', modifiers: ['50'] },
    verdict: 'supported',
  },
  {
    visit: 'Both ears irrigated but the bilateral modifier was left off',
    procedure: CERUMEN,
    answers: {
      'Impaction established by': 'inflammation',
      'Left ear removal method': 'irrigation',
      'Right ear removal method': 'irrigation',
    },
    billed: { code: '69209' },
    verdict: 'not supported',
    because: 'The answers support 69209 with modifier 50.',
  },
  {
    visit: 'The practice recorded and read the tracing, but only the tracing code was billed',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', ...EKG_REPORT },
    billed: { code: '93005' },
    verdict: 'not supported',
    // Flagged, never blocked: the provider is told the documentation supports more.
    because:
      'Documentation supports the full recording with interpretation and report; a component-only code is selected.',
  },
  {
    visit: 'A blistering burn over 3% billed as the small-area code',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'partial thickness', 'Treated partial-thickness body surface (%)': 3 },
    billed: { code: '16020' },
    verdict: 'supported',
  },
  {
    visit: 'Two recordings, and the repeat was billed with the wrong modifier',
    procedure: EKG,
    answers: { 'Component furnished': 'tracing and report', 'Same-day recordings': 2, ...EKG_REPORT },
    billed: { code: '93000', modifiers: ['59'] },
    verdict: 'not supported',
    because: 'The answers support 93000 with no modifier and with modifier 76.',
  },
  {
    visit: 'Half an hour of fluid replacement billed as the hydration hour',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV hydration', Drug: 'normal saline', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '10:30' },
      ],
    },
    billed: { code: '96360' },
    verdict: 'not supported',
    because: 'The answers support no code for this service.',
  },
  {
    visit: 'A saline bag code billed on a medication drip — the fluid only carried the drug',
    procedure: INJECTION,
    answers: {
      Administrations: [
        { Route: 'IV infusion', Drug: 'ceftriaxone', 'IV access site': LEFT_HAND, Start: '10:00', Stop: '11:00' },
      ],
    },
    billed: { code: 'J7030' },
    verdict: 'not supported',
    because: 'The answers support 96365 instead.',
  },
  {
    visit: 'A saline bag code billed without the hydration code it belongs to',
    procedure: INJECTION,
    answers: {
      Administrations: [
        {
          Route: 'IV hydration',
          Drug: 'normal saline',
          'IV access site': LEFT_HAND,
          Start: '10:00',
          Stop: '11:00',
          'Normal saline volume': '1000 mL',
        },
      ],
    },
    billed: { code: 'J7030' },
    verdict: 'not supported',
    because: 'The additional procedure code requires its corresponding base procedure code.',
  },
  {
    visit: 'A code billed while the form is still unfinished — nothing is judged yet',
    procedure: LACERATION,
    answers: { Wounds: [{ Site: 'trunk', 'Length (cm)': 2 }] },
    billed: { code: '12001' },
    verdict: 'not checked',
  },
  {
    visit:
      'A left forearm cast, and the gauntlet cast from "Also possible" is billed with the side — checked like the suggestion',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'forearm', Side: 'left' },
    billed: { code: '29085', modifiers: ['LT'] },
    verdict: 'supported',
  },
  {
    visit: 'A knee cast, and a cast code added from the "Possible codes" list — the form cannot judge it',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'knee' },
    billed: { code: '29345' },
    verdict: 'not checked',
  },
  {
    visit: 'The same cast, but the gauntlet code was billed without the side',
    procedure: SPLINT,
    answers: { Device: 'cast', 'Body region': 'forearm', Side: 'left' },
    billed: { code: '29085' },
    verdict: 'not supported',
    because: 'The answers support 29085 with modifier LT.',
  },
  {
    visit: 'A stitched arm cut beside a flap wound — the arm cut’s code is still checked and supported',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'arm', 'Length (cm)': 3, Closure: 'single layer' },
        { Site: 'trunk', Closure: 'single layer', 'Deliberately developed adjacent tissue transfer': true },
      ],
    },
    billed: { code: '12002' },
    verdict: 'supported',
  },
  {
    visit: 'A tissue transfer code added from the "Possible codes" list — the form cannot judge it',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'arm', 'Length (cm)': 3, Closure: 'single layer' },
        { Site: 'trunk', Closure: 'single layer', 'Deliberately developed adjacent tissue transfer': true },
      ],
    },
    billed: { code: '14001' },
    verdict: 'not checked',
  },
  {
    visit: 'A nail removal code added from the "Possible codes" list — the form cannot judge it',
    procedure: NAIL,
    answers: { 'Nail removed': true },
    billed: { code: '11730' },
    verdict: 'not checked',
  },
  {
    visit: 'An escharotomy code added from the "Possible codes" list — the form cannot judge it',
    procedure: BURN,
    answers: { 'Deepest burn degree treated': 'full thickness' },
    billed: { code: '16035' },
    verdict: 'not checked',
  },
  {
    visit: 'A repair code billed while a wound still has complex findings with a simple repair — nothing is judged yet',
    procedure: LACERATION,
    answers: {
      Wounds: [
        { Site: 'trunk', 'Length (cm)': 2, Closure: 'single layer' },
        { Site: 'arm', 'Length (cm)': 2, Closure: 'single layer', 'Wound-edge debridement': true },
      ],
    },
    billed: { code: '12001' },
    verdict: 'not checked',
  },
];
