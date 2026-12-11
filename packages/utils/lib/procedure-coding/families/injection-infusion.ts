/** CMS Claims Processing Manual, Ch.12 §30.5; NCCI 2026 Ch.XI §B.
 * https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c12.pdf
 * https://www.cms.gov/files/document/11-chapter11a-ncci-medicare-policy-manual-2026-final.pdf
 * The code implements the practitioner/office path, not the facility hierarchy.
 * Vaccines and chemotherapy need other codes.
 *
 * Hydration (96360/96361) is handled here too, because the catalog routes hydration procedures into this
 * family and the two services interact. Sources, with their vintage:
 *  - NCCI 2026 Ch.XI (Revision Date 1/1/2026) §B.2: "CPT codes 96360, 96365, 96374, 96409, and 96413 describe
 *    'initial' service codes. For a patient encounter, only one 'initial' service code may be reported unless it
 *    is medically reasonable and necessary that the drug or substance administrations occur at separate
 *    intravenous access sites."
 *  - NCCI 2026 Ch.XI §B.6: "Hydration concurrent with other drug administration services is not separately
 *    reportable." §B.5: "the fluid used to administer drug(s)/substance(s) is incidental hydration and shall not
 *    be reported separately." §B.16: additional-hour codes "shall not be reported for 'keep open' infusions".
 *  - Claims Processing Manual Ch.12 §30.5.E (Rev. 13012, eff. 2025-01-01): "The physician may report the
 *    infusion code for 'each additional hour' only if the infusion interval is greater than 30 minutes beyond
 *    the 1 hour increment." Stated generically for every "each additional hour" code; §30.5.A names Hydration
 *    as one of the three categories the section governs. The same section gives the initial code to the
 *    "key or primary reason for the encounter", whatever order the administrations came in.
 *  - Noridian JE A54635, Billing and Coding: Hydration Services (current version effective 2025-09-25):
 *    "a minimum time duration of 31 minutes of hydration infusion is required to report the service."
 *  - Medicare NCCI add-on code edits (practitioner): the base codes each add-on may be billed with.
 *    https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-add-code-edits
 * Hydration with a drug administration: the administration marked "Primary reason for visit" takes the initial
 * code (Ch.12 §30.5.E). Hydration minutes concurrent with a drug infusion are dropped (§B.6); the rest take
 * 96361 when a medication is primary, or 96360 (+96361) when the hydration is primary and 31 minutes remain.
 * Coding policy (dabrams, 2026-12-05): with fewer than 31 minutes left the hydration isn't billable, so the
 * first push (row order) or the first drug infusion (start order) is the only initial service left.
 * Coding policy (dabrams, 2026-12-10, OTR-4061): 36000 only when a catheter was inserted and nothing was given
 * through it (NCCI XI §B.4 bundles access into administration; MPFS status B). Removal never adds a code.
 */
import { buildEvaluation, coder, CPT_MODIFIERS, missing, MueAdjudication, noCode } from '../cpt';
import { INJECTION_INFUSION_PTP_EDITS, IV_CATHETER_PLACEMENT_PTP_EDITS } from '../medicare-ptp';
import {
  CodeSuggestion,
  ENTRY_SCOPE,
  Finding,
  LegacyProcedureFields,
  NOTHING_TO_CITE,
  ProcedureFamilyModel,
} from '../model.types';
import { PROCEDURE_NAMES } from '../procedure-names';
import { CODING_SOURCES } from '../sources';
import {
  CodingField,
  readRows,
  readStrings,
  ScalarCodingField,
  StructuredFacts,
  StructuredRow,
} from '../structured-fields';

const INJECTION_INFUSION_CODES = {
  InitialHydration: '96360',
  AdditionalHydrationHour: '96361',
  InitialIvInfusion: '96365',
  AdditionalInfusionHour: '96366',
  SequentialInfusionNewDrug: '96367',
  ConcurrentInfusion: '96368',
  IntramuscularOrSubcutaneousInjection: '96372',
  InitialIvPush: '96374',
  SequentialPushNewDrug: '96375',
  NormalSaline1000: 'J7030',
  NormalSaline500: 'J7040',
  NormalSaline250: 'J7050',
  VenousAccess: '36000',
} as const;
type InjectionInfusionCode = (typeof INJECTION_INFUSION_CODES)[keyof typeof INJECTION_INFUSION_CODES];

/** Medicare add-on code edits (practitioner): an add-on is backed by any one of these base codes. */
const ADD_ON_BASE_CODES = {
  [INJECTION_INFUSION_CODES.AdditionalHydrationHour]: [
    INJECTION_INFUSION_CODES.InitialHydration,
    INJECTION_INFUSION_CODES.InitialIvInfusion,
    INJECTION_INFUSION_CODES.InitialIvPush,
  ],
  [INJECTION_INFUSION_CODES.AdditionalInfusionHour]: [
    INJECTION_INFUSION_CODES.InitialHydration,
    INJECTION_INFUSION_CODES.InitialIvInfusion,
    INJECTION_INFUSION_CODES.SequentialInfusionNewDrug,
  ],
  [INJECTION_INFUSION_CODES.SequentialInfusionNewDrug]: [
    INJECTION_INFUSION_CODES.InitialHydration,
    INJECTION_INFUSION_CODES.InitialIvInfusion,
    INJECTION_INFUSION_CODES.InitialIvPush,
  ],
  [INJECTION_INFUSION_CODES.ConcurrentInfusion]: [
    INJECTION_INFUSION_CODES.InitialHydration,
    INJECTION_INFUSION_CODES.InitialIvInfusion,
    INJECTION_INFUSION_CODES.AdditionalInfusionHour,
  ],
  [INJECTION_INFUSION_CODES.SequentialPushNewDrug]: [
    INJECTION_INFUSION_CODES.InitialHydration,
    INJECTION_INFUSION_CODES.InitialIvInfusion,
    INJECTION_INFUSION_CODES.InitialIvPush,
  ],
} as const;

/** A saline bag is billed with the hydration service it belongs to. */
const HYDRATION_CODES = [INJECTION_INFUSION_CODES.InitialHydration, INJECTION_INFUSION_CODES.AdditionalHydrationHour];

const SALINE_CODE_BY_VOLUME: Record<string, InjectionInfusionCode> = {
  '250 mL': INJECTION_INFUSION_CODES.NormalSaline250,
  '500 mL': INJECTION_INFUSION_CODES.NormalSaline500,
  '1000 mL': INJECTION_INFUSION_CODES.NormalSaline1000,
};

const ADMINISTRATION_ROUTE = {
  IntramuscularOrSubcutaneous: 'IM/SC',
  IvPush: 'IV push',
  IvInfusion: 'IV infusion',
  /** Pre-packaged fluid with or without electrolytes, given for volume repletion, not to carry a drug. */
  IvHydration: 'IV hydration',
} as const;

const TIP_REMINDER = 'Record whether the catheter tip was intact.';
const CLEAR_SITE = 'Clear, no signs of infection/phlebitis';
const isIvRoute = (route: unknown): boolean => route === ADMINISTRATION_ROUTE.IvPush || isTimedInfusion(route);

const INSERTION_SITES = ['Antecubital', 'Hand', 'Wrist', 'Forearm'];
const INSERTION_SIDES = ['Left', 'Right'];
const accessSite = (site: unknown, side: unknown): string =>
  side ? `${site} (${String(side).toLowerCase()})` : `${site}`;
/** A row left without an access site was given through the catheter at its insertion site. */
const rowSite = (row: StructuredFacts, facts: StructuredFacts): string =>
  String(row.site ?? (facts.insertionSite ? accessSite(facts.insertionSite, facts.insertionSide) : ''));

/** No rows while every row is still blank: the form opens with one. */
const administrationRows = (facts: StructuredFacts): StructuredRow[] => {
  const rows = readRows(facts, 'administrations');
  return rows.some((row) => ['route', 'drug', 'site', 'start', 'stop'].some((key) => row[key])) ? rows : [];
};

/** One administration: all hydration rows together, and infusion rows of the same drug at the same site. */
const serviceKey = (row: StructuredFacts, index: number, facts: StructuredFacts): string =>
  row.route === ADMINISTRATION_ROUTE.IvHydration
    ? HYDRATION_KEY
    : row.route === ADMINISTRATION_ROUTE.IvInfusion
    ? `infusion:${drugKey(row.drug)}|${rowSite(row, facts)}`
    : `row:${index}`;

const ivServiceCount = (facts: StructuredFacts): number =>
  new Set(administrationRows(facts).flatMap((row, i) => (isIvRoute(row.route) ? [serviceKey(row, i, facts)] : [])))
    .size;

/** Asked on a drug row away from the initial service's site: the only IV service, or the one marked primary. */
const separateSiteAsked = (row: StructuredFacts, parent: StructuredFacts = {}): boolean => {
  if (row.route !== ADMINISTRATION_ROUTE.IvPush && row.route !== ADMINISTRATION_ROUTE.IvInfusion) return false;
  const ivRows = administrationRows(parent).filter((other) => isIvRoute(other.route));
  const lead = ivServiceCount(parent) === 1 ? ivRows[0] : ivRows.find((other) => other.primary === true);
  const leadSite = rowSite(lead ?? {}, parent);
  // Nothing to compare with yet: no row marked primary and no catheter site.
  return Boolean(leadSite) && rowSite(row, parent) !== leadSite;
};

const removalDocumented = (facts: StructuredFacts): boolean =>
  Boolean(facts.removalTime || facts.removalReason || readStrings(facts, 'siteCondition').length);
const catheterInserted = (facts: StructuredFacts): boolean =>
  ['insertionTime', 'insertionSite', 'insertionSide', 'gauge', 'attempts', 'flushedPatent'].some(
    (key) => facts[key] !== undefined
  );

const administrationFields: ScalarCodingField[] = [
  {
    key: 'route',
    label: 'Route',
    kind: 'select',
    options: Object.values(ADMINISTRATION_ROUTE),
  },
  { key: 'drug', label: 'Drug', kind: 'text' },
  {
    key: 'site',
    label: 'IV access site',
    kind: 'select',
    options: INSERTION_SITES.flatMap((site) => INSERTION_SIDES.map((side) => accessSite(site, side))),
    // Before this was a pick list, the site was typed ("L hand"). Those notes still code as they did.
    keepsSavedText: true,
  },
  {
    key: 'start',
    label: 'Start',
    labelFor: (row) => (row.route === ADMINISTRATION_ROUTE.IvPush ? 'Time given' : 'Start'),
    kind: 'time',
  },
  { key: 'stop', label: 'Stop', kind: 'time' },
  { key: 'salineVolume', label: 'Normal saline volume', kind: 'select', options: Object.keys(SALINE_CODE_BY_VOLUME) },
  { key: 'event', label: 'Same administration group (for interrupted infusions)', kind: 'text' },
  // Asked only when more than one service could take the initial code.
  {
    key: 'primary',
    label: 'Primary reason for visit',
    kind: 'checkbox',
    visible: (row, parent = {}) => isIvRoute(row.route) && ivServiceCount(parent) > 1,
    neededForCoding: (_row, parent = {}) => !readRows(parent, 'administrations').some((row) => row.primary === true),
  },
  {
    key: 'separateInitial',
    label: "Separate IV site required (drugs couldn't share a line)",
    kind: 'checkbox',
    defaultValue: false,
    visible: separateSiteAsked,
  },
  {
    key: 'separateReason',
    label: 'Reason',
    kind: 'text',
    visible: (row, parent) => separateSiteAsked(row, parent) && row.separateInitial === true,
  },
];
for (const field of administrationFields) {
  if (['stop', 'event'].includes(field.key)) field.visible = (facts) => isTimedInfusion(facts.route);
  if (['site', 'start'].includes(field.key)) field.visible = (facts) => isIvRoute(facts.route);
  if (field.key === 'salineVolume') field.visible = (facts) => facts.route === ADMINISTRATION_ROUTE.IvHydration;
  if (['event', 'separateInitial', 'separateReason'].includes(field.key)) field.details = true;
  field.neededForCoding ??= ['route', 'drug', 'start', 'stop', 'separateReason'].includes(field.key);
}
const administrations: CodingField = {
  key: 'administrations',
  label: 'Administrations',
  rowLabel: 'Administration',
  kind: 'rows',
  fields: administrationFields,
};
const siteFromCatheter = (facts: StructuredFacts): boolean =>
  administrationRows(facts).some((row) => isIvRoute(row.route) && !row.site);
const fields: CodingField[] = [
  { key: 'insertionTime', label: 'Insertion time', kind: 'time', section: 'Catheter insertion' },
  {
    key: 'insertionSite',
    label: 'IV site',
    kind: 'select',
    options: INSERTION_SITES,
    neededForCoding: siteFromCatheter,
  },
  // A row given through the catheter takes its side too, so a missing side would read as a different site.
  { key: 'insertionSide', label: 'Side', kind: 'select', options: INSERTION_SIDES, neededForCoding: siteFromCatheter },
  { key: 'gauge', label: 'Gauge', kind: 'select', options: ['14G', '16G', '18G', '20G', '22G', '24G'] },
  { key: 'attempts', label: 'Insertion attempts', kind: 'number', min: 1, step: 1 },
  { key: 'flushedPatent', label: 'Flushed, patent', kind: 'checkbox' },
  { ...administrations, section: 'Injection/infusion' },
  { key: 'removalTime', label: 'Removal time', kind: 'time', section: 'Catheter removal' },
  {
    key: 'removalReason',
    label: 'Reason for removal',
    kind: 'select',
    options: ['Completed', 'Infiltration', 'Phlebitis', 'Occlusion', 'Dislodgement', 'Patient request', 'Other'],
  },
  // A reminder, not a save block.
  { key: 'tipIntact', label: 'Catheter tip intact', kind: 'checkbox', neededForCoding: removalDocumented },
  {
    key: 'siteCondition',
    label: 'Site condition',
    kind: 'multi',
    options: [CLEAR_SITE, 'Redness', 'Swelling', 'Tenderness', 'Drainage', 'Bruising'],
    exclusive: CLEAR_SITE,
  },
];
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = HOURS_PER_DAY * MINUTES_PER_HOUR;
// Product input-validity ceiling; this is not a CMS unit limit.
const MAX_INFUSION_MINUTES = 12 * MINUTES_PER_HOUR;
// CMS Ch.12 §30.5 timing thresholds, as documented beside the calculation below.
const MAX_IV_PUSH_MINUTES = 15;
const ADDITIONAL_HOUR_MIN_MINUTES = 31;
/** A54635: 31 minutes is the floor below which hydration is not reported at all. */
const MIN_HYDRATION_MINUTES = 31;
const FIRST_ADDITIONAL_HOUR_MINUTES = MINUTES_PER_HOUR + ADDITIONAL_HOUR_MIN_MINUTES;

const HYDRATION_KEY = 'hydration';

interface InfusionInterval {
  startMinutes: number;
  endMinutes: number;
}

interface AdministrationEvent {
  route: string;
  drug: string;
  site: string;
  minutes: number;
  primary: boolean;
  separate: boolean;
  separateReason?: string;
  intervals: InfusionInterval[];
  salineVolumes: string[];
  /** Saved before this release with "Separate IM/SC service from IV administration" left unchecked. */
  savedNotSeparate?: boolean;
  /** Index of the first form row, so pushes (which have no times) keep the order they were listed in. */
  order: number;
}

/** Hydration is timed exactly like a therapeutic infusion: elapsed clock time from start to stop. */
const isTimedInfusion = (route: unknown): boolean =>
  route === ADMINISTRATION_ROUTE.IvInfusion || route === ADMINISTRATION_ROUTE.IvHydration;

/** Ch.12 §30.5: an infusion of 15 minutes or less is a push, tested on the administration after joining. */
const isPush = (event: AdministrationEvent): boolean =>
  event.route === ADMINISTRATION_ROUTE.IvPush || event.minutes <= MAX_IV_PUSH_MINUTES;

/** "Same drug" ignores capital letters and spaces at the start or end. */
const drugKey = (drug: unknown): string => String(drug).trim().toLowerCase();

export function clockMinutes(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return undefined;
  const [hours, minutes] = value.split(':').map(Number);
  return hours < HOURS_PER_DAY && minutes < MINUTES_PER_HOUR ? hours * MINUTES_PER_HOUR + minutes : undefined;
}

/** Only parses clock syntax; does not extract times or clinical facts from narrative. */
export function infusionMinutes(start: unknown, stop: unknown): number | undefined {
  const startMinutes = clockMinutes(start);
  const stopMinutes = clockMinutes(stop);

  if (startMinutes === undefined || stopMinutes === undefined || startMinutes === stopMinutes) return undefined;

  // A stop before the start represents crossing midnight.
  return stopMinutes > startMinutes ? stopMinutes - startMinutes : stopMinutes + MINUTES_PER_DAY - startMinutes;
}

/** Compare adjacent dates as well, because an interval may cross midnight. */
function overlaps(a: readonly InfusionInterval[], b: readonly InfusionInterval[]): boolean {
  return a.some((x) =>
    b.some((y) =>
      [-MINUTES_PER_DAY, 0, MINUTES_PER_DAY].some(
        (dayOffset) => x.startMinutes + dayOffset < y.endMinutes && x.endMinutes + dayOffset > y.startMinutes
      )
    )
  );
}

/** The clock minutes the intervals cover, so bags running at the same time count once. */
function coveredMinutes(intervals: readonly InfusionInterval[]): Set<number> {
  const covered = new Set<number>();
  for (const { startMinutes, endMinutes } of intervals)
    for (let minute = startMinutes; minute < endMinutes; minute++) covered.add(minute % MINUTES_PER_DAY);
  return covered;
}

const startOf = (event: AdministrationEvent): number =>
  Math.min(...event.intervals.map((interval) => interval.startMinutes));

/** Start order; ties go to the row listed first. */
const byStart = (events: AdministrationEvent[]): AdministrationEvent[] =>
  [...events].sort((a, b) => startOf(a) - startOf(b) || a.order - b.order);

/** Ch.12 §30.5: each additional hour needs more than 30 minutes beyond the prior hour. */
const additionalHours = (minutes: number): number =>
  minutes >= FIRST_ADDITIONAL_HOUR_MINUTES ? Math.floor((minutes - ADDITIONAL_HOUR_MIN_MINUTES) / MINUTES_PER_HOUR) : 0;

export const injectionInfusionFamily: ProcedureFamilyModel<InjectionInfusionCode> = {
  codePairEdits: [...INJECTION_INFUSION_PTP_EDITS, ...IV_CATHETER_PLACEMENT_PTP_EDITS],
  // The catheter insertion and each administration row ask for the site and side.
  capturesSite: true,
  capturesSide: true,
  id: 'injection-infusion',
  procedureNames: PROCEDURE_NAMES['injection-infusion'].filter((name) => !name.includes('Intramuscular')),
  displayName: 'Injection/infusion',
  fields,
  codes: Object.values(INJECTION_INFUSION_CODES),
  quickPickExcludes: ['insertionTime', 'removalTime'],
  suggest: (facts, input) => {
    const rows = administrationRows(facts);
    // Notes saved under the old names keep their suggestion: removal none, placement 36000.
    const savedAs = (suffix: string): boolean => Boolean(input.procedureType?.endsWith(suffix));
    const inserted = catheterInserted(facts) || savedAs('Catheter Placement');

    if (savedAs('Catheter Removal') || (!rows.length && !inserted && removalDocumented(facts))) {
      const evaluation = noCode('IV catheter removal is not reported separately.');
      if (facts.tipIntact === undefined)
        evaluation.findings.push({
          level: 'bestPractice',
          scope: ENTRY_SCOPE,
          evidence: NOTHING_TO_CITE,
          message: TIP_REMINDER,
        });
      return evaluation;
    }
    if (!rows.length && !inserted) return missing('Administrations');

    const events = new Map<string, AdministrationEvent>();
    const groupKeys = new Map<string, string>();

    for (const [i, row] of rows.entries()) {
      // Name the row as the form numbers it, and name only what is actually unanswered: several
      // administrations can be on screen at once and a bare "Route" does not say which one is incomplete.
      const inRow = (label: string): string => `Administration ${i + 1}: ${label}`;
      const unanswered = [
        ...(Object.values(ADMINISTRATION_ROUTE).some((route) => route === row.route) ? [] : ['Route']),
        ...(row.drug ? [] : ['Drug']),
      ];

      if (unanswered.length) return missing(...unanswered.map(inRow));

      const site = rowSite(row, facts);

      if (row.route !== ADMINISTRATION_ROUTE.IntramuscularOrSubcutaneous && !site)
        return missing(inRow('IV access site'));

      // A hidden separate-site answer (row back at the initial site) no longer applies.
      const separate = row.separateInitial === true && separateSiteAsked(row, facts);
      // Notes saved before the Reason blank existed (their rows carry the old distinctService answer) were
      // justified by the checkbox alone, and still code as they did.
      if (separate && !row.separateReason && row.distinctService === undefined) return missing(inRow('Reason'));

      const minutes = isTimedInfusion(row.route) ? infusionMinutes(row.start, row.stop) : 0;

      if (minutes === undefined || minutes > MAX_INFUSION_MINUTES)
        return missing(
          ...[...(row.start ? [] : ['Start']), ...(row.stop ? [] : ['Stop'])]
            .map(inRow)
            .concat(row.start && row.stop ? [inRow('Start'), inRow('Stop')] : [])
        );

      const key = serviceKey(row, i, facts);

      // Rows the provider puts in one group are joined too, so they must describe one administration.
      if (isTimedInfusion(row.route) && row.event) {
        const group = String(row.event);
        if (groupKeys.has(group) && groupKeys.get(group) !== key)
          return missing('Consistent drug, route and site within one infusion group');
        groupKeys.set(group, key);
      }

      const event = events.get(key) ?? {
        route: String(row.route),
        drug: drugKey(row.drug),
        site,
        minutes: 0,
        primary: false,
        separate: false,
        intervals: [],
        salineVolumes: [],
        order: i,
      };

      if (isTimedInfusion(row.route)) {
        const startMinutes = clockMinutes(row.start)!;
        const interval = { startMinutes, endMinutes: startMinutes + minutes };

        // Bags of fluid may run at the same time; one drug's segments may not.
        if (row.route === ADMINISTRATION_ROUTE.IvInfusion && overlaps([interval], event.intervals))
          return missing('Non-overlapping intervals within an administration');
        event.intervals.push(interval);
      }

      event.minutes += minutes;
      event.primary ||= row.primary === true;
      event.separate ||= separate;
      event.savedNotSeparate ||= row.distinctService === false;
      if (separate && row.separateReason) event.separateReason ??= String(row.separateReason);
      if (row.salineVolume) event.salineVolumes.push(String(row.salineVolume));
      events.set(key, event);
    }

    const hydration = events.get(HYDRATION_KEY);

    if (hydration) hydration.minutes = coveredMinutes(hydration.intervals).size;
    if ([...events.values()].some((event) => event.minutes > MAX_INFUSION_MINUTES)) return missing('Start', 'Stop');

    const everyEvent = [...events.values()];
    const injections = everyEvent.filter((event) => event.route === ADMINISTRATION_ROUTE.IntramuscularOrSubcutaneous);
    const meds = everyEvent.filter(
      (event) => event.route === ADMINISTRATION_ROUTE.IvPush || event.route === ADMINISTRATION_ROUTE.IvInfusion
    );
    const ivAdministrations = [...meds, ...(hydration ? [hydration] : [])];
    const drugInfusions = meds.filter((event) => !isPush(event));

    // NCCI XI §B.6: hydration minutes concurrent with a drug infusion are not reportable; §B.5 makes the fluid
    // carrying a drug incidental, so only hydration rows count at all.
    const drugMinutes = coveredMinutes(drugInfusions.flatMap((event) => event.intervals));
    const hydrationMinutes = hydration
      ? [...coveredMinutes(hydration.intervals)].filter((minute) => !drugMinutes.has(minute)).length
      : 0;
    const hydrationBillable = hydrationMinutes >= MIN_HYDRATION_MINUTES;

    if (hydration && !meds.length && !hydrationBillable)
      return noCode('Fluid replacement shorter than 31 minutes is not reported separately.');

    // Ch.12 §30.5.E: the initial code goes to the primary reason for the visit, whatever order the rows came in.
    const markedPrimary = ivAdministrations.filter((event) => event.primary);
    let primary: AdministrationEvent | undefined;

    if (ivAdministrations.length === 1) primary = ivAdministrations[0];
    else if (markedPrimary.length === 1) primary = markedPrimary[0];

    if (ivAdministrations.length > 1 && !primary) return missing('Primary reason for visit');

    // Coding policy (dabrams, 2026-12-05): hydration under 31 minutes isn't billable, so the first drug
    // infusion (start order) or else the first push (row order) is the only initial service left.
    const initial =
      primary === hydration && hydration && !hydrationBillable
        ? drugInfusions.length
          ? byStart(drugInfusions)[0]
          : meds[0]
        : primary;

    const lines: CodeSuggestion[] = [];
    const findings: Finding[] = [];

    const addInitial = (event: AdministrationEvent, modifiers: string[]): void => {
      const why = modifiers.length
        ? ` Separate IV site required${event.separateReason ? `: ${event.separateReason}` : ''}.`
        : '';
      if (isPush(event)) {
        lines.push({
          code: INJECTION_INFUSION_CODES.InitialIvPush,
          display: 'Initial therapeutic IV push',
          justification: `IV push or infusion lasting at most 15 minutes.${why}`,
          units: 1,
          modifiers,
        });
        return;
      }

      lines.push({
        code: INJECTION_INFUSION_CODES.InitialIvInfusion,
        display: 'Initial therapeutic IV infusion',
        justification: `Infusion: ${event.minutes} minutes.${why}`,
        units: 1,
        modifiers,
      });

      if (additionalHours(event.minutes))
        lines.push({
          requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.AdditionalInfusionHour],
          code: INJECTION_INFUSION_CODES.AdditionalInfusionHour,
          display: 'Additional therapeutic infusion hour',
          justification: 'Additional elapsed infusion time.',
          units: additionalHours(event.minutes),
          modifiers: [],
        });
    };

    if (initial && initial !== hydration) addInitial(initial, []);

    if (hydration && initial === hydration) {
      lines.push({
        code: INJECTION_INFUSION_CODES.InitialHydration,
        display: 'Initial hydration infusion',
        justification: `Hydration: ${hydrationMinutes} minutes.`,
        units: 1,
        modifiers: [],
      });

      if (additionalHours(hydrationMinutes))
        lines.push({
          requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.AdditionalHydrationHour],
          code: INJECTION_INFUSION_CODES.AdditionalHydrationHour,
          display: 'Additional hydration hour',
          justification: 'Additional elapsed hydration time.',
          units: additionalHours(hydrationMinutes),
          modifiers: [],
        });
    } else if (hydration && hydrationBillable) {
      // Hydration as an additional service: 31 to 90 minutes is 1 unit, then 1 more for each hour past 30.
      lines.push({
        requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.AdditionalHydrationHour],
        code: INJECTION_INFUSION_CODES.AdditionalHydrationHour,
        display: 'Additional hydration hour',
        justification: `Hydration: ${hydrationMinutes} minutes not concurrent with a medication.`,
        units: Math.floor((hydrationMinutes - ADDITIONAL_HOUR_MIN_MINUTES) / MINUTES_PER_HOUR) + 1,
        modifiers: [],
      });
    }

    // NCCI XI §B.2: a second initial needs medically justified separate access. Same-drug rows that aren't
    // joined (a different site, or an infusion beside the initial push of that drug) stay with a coder.
    const sameDrugUnjoined = (event: AdministrationEvent): boolean =>
      meds.some(
        (other) =>
          other !== event &&
          other.drug === event.drug &&
          (other.site !== event.site || (isPush(other) && !isPush(event)))
      );

    for (const event of meds.filter((candidate) => candidate !== initial && isPush(candidate))) {
      if (event.separate) {
        addInitial(event, [CPT_MODIFIERS.DistinctService]);
        continue;
      }

      if (sameDrugUnjoined(event))
        return coder('Additional intravenous administrations in this visit need a coder to assign their codes.');

      // A repeat push of the same drug at the same site has no practitioner code (96376 is facility only), also
      // after an initial infusion of that drug.
      const repeat = meds.some(
        (other) =>
          other !== event &&
          other.drug === event.drug &&
          other.site === event.site &&
          (other === initial || (isPush(other) && other.order < event.order))
      );

      if (repeat) continue;

      lines.push({
        requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.SequentialPushNewDrug],
        code: INJECTION_INFUSION_CODES.SequentialPushNewDrug,
        display: 'Additional sequential IV push, new drug',
        justification: 'IV push of a different drug after the initial service.',
        units: 1,
        modifiers: [],
      });
    }

    // Drug infusions in start order. An infusion overlapping the initial infusion or an earlier drug infusion is
    // concurrent (96368, once per procedure, not time based); otherwise it is sequential (96367 + 96366).
    const earlierInfusions: AdministrationEvent[] =
      initial && initial !== hydration && !isPush(initial) ? [initial] : [];
    const others = byStart(drugInfusions.filter((candidate) => candidate !== initial));
    let concurrentUsed = false;

    for (const [index, event] of others.entries()) {
      if (event.separate) {
        addInitial(event, [CPT_MODIFIERS.DistinctService]);
        earlierInfusions.push(event);
        continue;
      }

      if (sameDrugUnjoined(event))
        return coder('Additional intravenous administrations in this visit need a coder to assign their codes.');

      // With hydration primary, the first drug infusion is concurrent when it overlaps the hydration, unless two
      // drug infusions overlap each other: then the one that started first is sequential and the other concurrent.
      const concurrent =
        initial === hydration && index === 0
          ? overlaps(event.intervals, hydration!.intervals) &&
            !others.slice(1).some((later) => overlaps(event.intervals, later.intervals))
          : earlierInfusions.some((earlier) => overlaps(event.intervals, earlier.intervals));

      earlierInfusions.push(event);

      if (!concurrent) {
        lines.push({
          requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.SequentialInfusionNewDrug],
          code: INJECTION_INFUSION_CODES.SequentialInfusionNewDrug,
          display: 'Additional sequential IV infusion, new drug',
          justification: `Infusion of a different drug: ${event.minutes} minutes.`,
          units: 1,
          modifiers: [],
        });

        if (additionalHours(event.minutes))
          lines.push({
            requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.AdditionalInfusionHour],
            code: INJECTION_INFUSION_CODES.AdditionalInfusionHour,
            display: 'Additional therapeutic infusion hour',
            justification: 'Additional elapsed infusion time.',
            units: additionalHours(event.minutes),
            modifiers: [],
          });
        continue;
      }

      if (concurrentUsed) {
        findings.push({
          level: 'bestPractice',
          scope: ENTRY_SCOPE,
          evidence: NOTHING_TO_CITE,
          message: 'Medicare allows 1 concurrent infusion (96368) per day.',
          source: CODING_SOURCES.MedicareMueTable,
        });
        continue;
      }

      const concurrentBases: readonly string[] = ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.ConcurrentInfusion];

      if (!lines.some((line) => concurrentBases.includes(line.code))) {
        findings.push({
          level: 'bestPractice',
          scope: ENTRY_SCOPE,
          evidence: NOTHING_TO_CITE,
          message: 'Medicare allows 96368 only with an initial infusion or hydration code.',
          source: CODING_SOURCES.MedicareAddOnCodeEdits,
        });
        continue;
      }

      concurrentUsed = true;
      lines.push({
        requiresCode: ADD_ON_BASE_CODES[INJECTION_INFUSION_CODES.ConcurrentInfusion],
        code: INJECTION_INFUSION_CODES.ConcurrentInfusion,
        display: 'Concurrent IV infusion',
        justification: 'Infusion of a different drug running at the same time as another.',
        units: 1,
        modifiers: [],
      });
    }

    // Coding policy (dabrams, 2026-12-05): an IM/SC shot is always a separate stick at a separate site from the
    // IV line, and Medicare allows 96372 with 96360, 96365 or 96374 when a modifier is used.
    // A note saved before this policy, with the separate-service box left unchecked, keeps that answer.
    const notSeparate = ivAdministrations.length ? injections.filter((event) => event.savedNotSeparate) : [];
    if (notSeparate.length)
      findings.push({
        level: 'bestPractice',
        scope: ENTRY_SCOPE,
        evidence: NOTHING_TO_CITE,
        message:
          '96372 is not suggested because this note was saved with "Separate IM/SC service from IV administration" unchecked.',
      });
    injections
      .filter((event) => !notSeparate.includes(event))
      .forEach(() =>
        lines.push({
          code: INJECTION_INFUSION_CODES.IntramuscularOrSubcutaneousInjection,
          display: 'Therapeutic injection',
          justification: 'One IM/SC administration.',
          units: 1,
          modifiers: ivAdministrations.length ? [CPT_MODIFIERS.DistinctService] : [],
        })
      );

    // Each bag adds its saline code; the line needs a hydration code in the procedure.
    if (hydration && lines.some((line) => HYDRATION_CODES.some((code) => code === line.code)))
      for (const volume of hydration.salineVolumes)
        lines.push({
          requiresCode: HYDRATION_CODES,
          code: SALINE_CODE_BY_VOLUME[volume],
          display: `Normal saline infusion, ${volume}`,
          justification: 'Normal saline given as hydration.',
          units: 1,
          modifiers: [],
        });

    if (inserted && !ivAdministrations.length)
      lines.push({
        code: INJECTION_INFUSION_CODES.VenousAccess,
        display: 'Introduction of needle or intracatheter',
        justification: 'IV catheter inserted; nothing was given through it.',
        units: 1,
        modifiers: [],
      });
    else if (inserted)
      findings.push({
        level: 'bestPractice',
        scope: ENTRY_SCOPE,
        evidence: NOTHING_TO_CITE,
        message: 'IV catheter insertion is included in the administration codes.',
      });

    return buildEvaluation({
      suggestions: lines,
      findings,
      payerNotes: [
        ...(hydration
          ? ['Fluid given only to keep a line open, or as the carrier for a medication, is not reported separately.']
          : []),
        ...(inserted && !ivAdministrations.length
          ? ['Medicare does not separately pay 36000. Access used for an infusion is included in that service.']
          : []),
      ],
    });
  },
  dailyLimits: {
    // 96360 and 96361 are deliberately absent. CMS distributes the practitioner MUE table only as a ZIP,
    // its own page states that some MUE values are confidential and not releasable, and no MAC, payer or
    // CMS page reachable here publishes a value or an adjudication indicator for these two codes. The
    // figures circulating on coding sites disagree (8 vs 24) and none is dated to a current quarter.
    // Add both rows once they are read from medicare-ncci-<quarter>-practitioner-services-mue-table.zip.
    [INJECTION_INFUSION_CODES.InitialIvInfusion]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.AdditionalInfusionHour]: {
      maxUnits: 8,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.SequentialInfusionNewDrug]: {
      maxUnits: 4,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.ConcurrentInfusion]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServicePolicy,
    },
    [INJECTION_INFUSION_CODES.IntramuscularOrSubcutaneousInjection]: {
      maxUnits: 4,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.InitialIvPush]: {
      maxUnits: 1,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.SequentialPushNewDrug]: {
      maxUnits: 6,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
    [INJECTION_INFUSION_CODES.VenousAccess]: {
      maxUnits: 4,
      adjudicationIndicator: MueAdjudication.DateOfServiceClinical,
    },
  },
  // CMS Claims Manual Ch.12 §30.5: order/plan, administration route, timing and separate initial-service justification.
  // https://www.cms.gov/regulations-and-guidance/guidance/manuals/downloads/clm104c12.pdf
  documentationChecklist: (facts) => {
    const administrations = readRows(facts, 'administrations');
    const tip = removalDocumented(facts) && facts.tipIntact === undefined ? [TIP_REMINDER] : [];
    if (!administrationRows(facts).length)
      return [
        'Record access indication, site/vein, catheter gauge and disposition.',
        'Standalone access coding requires that no infusion, injection or other procedure followed using that access.',
        ...tip,
      ];
    const checklist = [
      'Record the order and treatment indication; drug, dose, route and anatomic site for each administration.',
      'Identify the administering clinician and applicable supervision in the signed, dated record.',
    ];
    if (administrations.some((row) => row.route === ADMINISTRATION_ROUTE.IvInfusion))
      checklist.push(
        'Record infusion start/stop times, interruptions and medical necessity for each additional hour; keep-open time is excluded.',
        'For more than one initial IV service, document the separate access protocol or encounter and its reason.'
      );
    if (administrations.some((row) => row.route === ADMINISTRATION_ROUTE.IvPush))
      checklist.push(
        'Document the IV push and continuous clinician presence, or the timed infusion lasting no more than 15 minutes.'
      );
    if (administrations.some((row) => row.route === ADMINISTRATION_ROUTE.IntramuscularOrSubcutaneous))
      checklist.push('Document each injection separately when billing multiple units.');
    checklist.push('Record the patient response and any complications.', ...tip);
    return checklist;
  },

  // The form opens with one row. Only an old Fluid note's own times carry its drug: the page's anesthesia answer alone is not one.
  // On a catheter note the page's medication answer is the anesthetic, not a drug given through the IV. On the
  // older push, fluid and injection notes it was the drug.
  readLegacyFacts: (input: LegacyProcedureFields) => ({
    administrations: [
      {
        start: input.infusionStartTime,
        stop: input.infusionStopTime,
        drug:
          input.infusionStartTime || input.infusionStopTime || !input.procedureType?.includes('Catheter')
            ? input.medicationUsed
            : undefined,
      },
    ],
  }),
};

/** The IM note keeps its 4049 form: administrations only, with the shared Side of body. */
export const imInjectionFamily: ProcedureFamilyModel<InjectionInfusionCode> = {
  ...injectionInfusionFamily,
  capturesSide: false,
  procedureNames: PROCEDURE_NAMES['injection-infusion'].filter((name) => name.includes('Intramuscular')),
  // No catheter on this form to fall back on, so an IV row needs its own access site.
  fields: [
    {
      ...administrations,
      fields: administrationFields.map((field) => (field.key === 'site' ? { ...field, neededForCoding: true } : field)),
    },
  ],
  codes: injectionInfusionFamily.codes.filter((code) => code !== INJECTION_INFUSION_CODES.VenousAccess),
  // Catheter answers left from another procedure type are not this note's.
  suggest: (facts, input) => injectionInfusionFamily.suggest({ administrations: facts.administrations }, input),
  documentationChecklist: (facts) =>
    injectionInfusionFamily.documentationChecklist?.({ administrations: facts.administrations }) ?? [],
};
