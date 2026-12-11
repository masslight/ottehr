import { DateTime } from 'luxon';
import { DoseMeasure, doseRoundingNote, measureOf, nearestMeasurable } from 'utils/lib/helpers/medications/plain-dose';
import {
  doseAmountText,
  halfInWords,
  PrescriptionDirections,
  prescriptionDirectionsText,
  prescriptionDispense,
  prescriptionDoseUnit,
  PrescriptionProduct,
  prescriptionQuantityUnit,
  prescriptionRoute,
  PrescriptionStep,
  sentenceSteps,
  SuggestedPrescriptionFields,
} from 'utils/lib/helpers/medications/prescription-suggestions';
import { AllergyDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { PrescriptionOrderMetadata } from 'utils/lib/types/api/erx.types';
import {
  MedicationIngredient,
  MedicationProductDetails,
  MedicationSearchDrug,
  MedicationSearchResult,
  MedicationStrength,
  PharmacySearchResult,
} from 'utils/lib/types/api/erx-search.types';
import {
  COMPOUND_STRENGTH_UNITS,
  CompoundDosageForm,
  CompoundIngredientInput,
  CompoundInput,
  CompoundOrderIngredient,
  CompoundStrengthUnit,
  OrderPrescriptionInput,
  PrescriptionAllergy,
  PrescriptionVitals,
  PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE,
  ProductCode,
  QUANTITY_UNITS,
  QuantityUnit,
} from 'utils/lib/types/api/order-prescription.types';
import { PrescriptionQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { roundNumberToDecimalPlaces } from 'utils/lib/utils/convert';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { z } from 'zod';

/** What the dose, route, frequency and duration blanks last wrote, so only their own text is ever overwritten. */
interface GeneratedFields {
  patientInstructions: string;
  quantityValue: string;
  daysSupply: string;
}

/** One numbered prescription on the eRx page, as the sentences hold it: numbers stay strings while typed. */
export interface PrescriptionLine extends PrescriptionDirections {
  /** Stable React key; lines are added and removed in any order. */
  key: number;
  /** The search hit the medication was picked from; its strengths fill the strength blank. A quick pick has none. */
  drug: MedicationSearchDrug | null;
  medication: MedicationSearchResult | null;
  /** Shown on the line only: the order service has no urgent flag yet. */
  urgent: boolean;
  steps: PrescriptionStep[];
  instructions: string;
  quantityValue: string;
  quantityUnit: QuantityUnit | '';
  daysSupply: string;
  numberOfRefills: string;
  substitutionAllowed: boolean;
  patientInstructions: string;
  noteToPharmacy: string;
  diagnosis: { code: string; display: string } | null;
  generated: GeneratedFields;
  /** What the quick pick in use set beyond the directions, which a new product clears where still unchanged. */
  quickPicked: QuickPickedFields | null;
  /** The notes on the doses the last strength change re-measured: the first step's, then each "then" step's. */
  doseNotes?: (DoseNote | undefined)[];
  /** Set on a compound: its name and ingredients stand in for the medication, and it has no substitution. */
  compound?: CompoundLine;
}

/** An ingredient's unit: an amount, a strength in the finished product, or the base that fills it up. */
export type CompoundIngredientUnit = QuantityUnit | CompoundStrengthUnit | 'base';

/** One ingredient row of a compound, as the sentences hold it. */
export interface CompoundIngredientLine {
  key: number;
  /** The search hit picked, whose strengths the product is picked from. */
  drug: MedicationSearchDrug | null;
  product: MedicationSearchResult | null;
  /** An ingredient typed in when the search has no match; it needs `notControlled` to be sent. */
  typed?: string;
  notControlled: boolean;
  /** What the ingredient's search starts with: the text typed before "+ compound". */
  search: string;
  value: string;
  unit: CompoundIngredientUnit | '';
  /** The strength a pharmacy sent, while the ingredient is as it sent it. */
  sentStrength?: CompoundIngredientInput['sentStrength'];
}

export interface CompoundLine {
  name: string;
  dosageForm: CompoundDosageForm | '';
  ingredients: CompoundIngredientLine[];
}

/** Surescripts' limit on a compound's name (R.306). */
export const COMPOUND_NAME_MAX = 105;

export const emptyCompoundIngredient = (
  start: { drug?: MedicationSearchDrug; search?: string } = {}
): CompoundIngredientLine => ({
  key: nextKey++,
  drug: start.drug ?? null,
  product: null,
  notControlled: false,
  search: start.search ?? '',
  value: '',
  unit: '',
});

const isStrengthUnit = (unit: string): unit is CompoundStrengthUnit =>
  (COMPOUND_STRENGTH_UNITS as readonly string[]).includes(unit);

/** Units that read the same for any amount ("20 each", not "20 eachs"). */
const UNCOUNTED_UNITS: readonly QuantityUnit[] = ['Each', 'Gum', 'Unspecified'];

/** "Capsule" → "Capsules" unless the quantity is exactly 1. Display only: the order sends the NCPDP term as is. */
export const unitLabel = (unit: QuantityUnit, quantity: string): string =>
  Number(quantity) === 1 || UNCOUNTED_UNITS.includes(unit)
    ? unit
    : /(s|x|ch|sh)$/.test(unit)
    ? `${unit}es`
    : `${unit}s`;

export const isQuantityUnit = (unit: string | undefined): unit is QuantityUnit =>
  QUANTITY_UNITS.includes(unit as QuantityUnit);

/** "30 tablets", "0.27 milliliters"; a unit that isn't an NCPDP term as it came. */
export const quantityText = (value: number | undefined, unit: string | undefined): string | undefined =>
  value === undefined
    ? undefined
    : `${value} ${isQuantityUnit(unit) ? unitLabel(unit, String(value)).toLowerCase() : unit ?? ''}`.trim();

/** A dose with no unit to write it in (a product whose dose form the search didn't give, a cream): the directions
 * the blanks write read "Take 5 by mouth…". Not once the provider has typed directions of their own. */
export const lineMissingDoseUnit = (line: PrescriptionLine): boolean =>
  !line.compound &&
  line.medication !== null &&
  [line.dose, ...line.steps.map((step) => step.dose)].some((dose) => numberOrUndefined(dose) !== undefined) &&
  prescriptionDoseUnit(line.medication) === undefined &&
  line.patientInstructions === line.generated.patientInstructions;

/** An ingredient as the line reads it: "Ketoprofen Powder 10%", "Gabapentin Powder 6 grams", "Cream base". */
export const compoundIngredientText = ({ description, amount, strength, base }: CompoundIngredientInput): string =>
  [
    description,
    base
      ? 'base'
      : strength
      ? `${strength.value}${strength.unit === '%' ? '' : ' '}${strength.unit}`
      : amount
      ? `${amount.value} ${unitLabel(amount.unit, String(amount.value)).toLowerCase()}`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

/** A sent compound's dosage form and each ingredient's amount: "Cream · Ketoprofen Powder 6 grams · Lidocaine 600
 * milligrams". */
export const compoundDetailsText = ({
  dosageForm,
  ingredients,
}: {
  dosageForm?: string;
  ingredients: CompoundIngredientInput[];
}): string => [dosageForm, ...ingredients.map(compoundIngredientText)].filter(Boolean).join(' · ');

/** The compound's rows for one sent or saved: a product ingredient as picked (without its search hit), a typed one
 * as typed. */
export const compoundLineOf = ({ description, dosageForm, ingredients }: CompoundInput): CompoundLine => ({
  name: description,
  dosageForm: dosageForm ?? '',
  ingredients: ingredients.map((ingredient) => ({
    ...emptyCompoundIngredient(),
    ...(ingredient.ndc
      ? {
          product: {
            ndc: ingredient.ndc,
            description: ingredient.description,
            ...(ingredient.rxcui ? { rxcui: ingredient.rxcui } : {}),
            ...(ingredient.tty ? { tty: ingredient.tty } : {}),
            ...(ingredient.schedule !== undefined ? { schedule: ingredient.schedule } : {}),
          },
        }
      : { typed: ingredient.description, notControlled: ingredient.typedNotControlled === true }),
    value: String(ingredient.strength?.value ?? ingredient.amount?.value ?? ''),
    unit: ingredient.base ? 'base' : ingredient.strength?.unit ?? ingredient.amount?.unit ?? '',
    ...(ingredient.sentStrength ? { sentStrength: ingredient.sentStrength } : {}),
  })),
});

/** How far a dose a strength change re-measured lands from the mg it was. */
export interface DoseNote {
  dose: string;
  text: string;
}

let nextKey = 0;

/** What a quick pick set beyond the directions, as it set it. */
type QuickPickedFields = Pick<PrescriptionLine, 'quantityValue' | 'daysSupply' | 'numberOfRefills' | 'noteToPharmacy'>;

const NOTHING_GENERATED: GeneratedFields = { patientInstructions: '', quantityValue: '', daysSupply: '' };

/** The blanks of a "then" step before anything is picked. */
export const emptyPrescriptionStep = (): PrescriptionStep => ({ dose: '', frequency: '', durationDays: '' });

/** The directions blanks as they start, and as they go back to when the drug changes. */
const NO_DIRECTIONS: Pick<PrescriptionLine, keyof PrescriptionStep | 'steps' | 'instructions'> = {
  ...emptyPrescriptionStep(),
  steps: [],
  instructions: '',
};

export const emptyPrescriptionLine = (): PrescriptionLine => ({
  key: nextKey++,
  drug: null,
  medication: null,
  route: '',
  dose: '',
  frequency: '',
  durationDays: '',
  steps: [],
  instructions: '',
  urgent: false,
  quantityValue: '',
  quantityUnit: '',
  daysSupply: '',
  numberOfRefills: '0',
  substitutionAllowed: true,
  patientInstructions: '',
  noteToPharmacy: '',
  diagnosis: null,
  generated: NOTHING_GENERATED,
  quickPicked: null,
});

/** A line from a saved form, with keys of this page's, so it never shares one with a line added after it. */
export const withNewKeys = (line: PrescriptionLine): PrescriptionLine => ({
  ...line,
  key: nextKey++,
  compound: line.compound && {
    ...line.compound,
    ingredients: line.compound.ingredients.map((ingredient) => ({ ...ingredient, key: nextKey++ })),
  },
});

/** The strength the line's medication is, among its drug's. */
export const pickedStrength = (line: Pick<PrescriptionLine, 'drug' | 'medication'>): MedicationStrength | undefined =>
  line.drug?.strengths.find((strength) => strength.ndcs[0] === line.medication?.ndc);

const SCHEDULE_NUMERALS = ['I', 'II', 'III', 'IV', 'V'];

/** "C-II" for a strength the search says is a controlled drug (Schedules I to V); none for 0 or no schedule. */
export const scheduleLabel = (product: MedicationProductDetails | null | undefined): string | undefined => {
  const numeral = product?.schedule ? SCHEDULE_NUMERALS[product.schedule - 1] : undefined;
  return numeral && `C-${numeral}`;
};

export const CONTROLLED_DRUG_ERROR =
  'Controlled drug: prescribe it on the eRX page until this page supports controlled drugs';

/** Federal rules (21 CFR 1311) let a controlled drug be e-prescribed only with EPCS, which this page doesn't have
 * yet: the line's product, or a compound ingredient's, at a schedule from 1 to 5 from the search. A quick pick keeps
 * its product's schedule (one saved before it has none); a reorder's product has none, and counts as not controlled. */
export const controlledDrugErrors = (line: PrescriptionLine): string[] => {
  const products = line.compound
    ? line.compound.ingredients.map((ingredient) => ingredient.product)
    : [line.medication];
  return products.some((product) => scheduleLabel(product)) ? [CONTROLLED_DRUG_ERROR] : [];
};

/** A value the provider left alone: empty, or exactly what the blanks last wrote. */
const follows = (current: string, generated: string): boolean => current.trim() === '' || current === generated;

/** The line with a dose, route, frequency or duration changed: the directions, quantity and days supply follow,
 * except where the provider typed something of their own, which stays. */
export const withDirections = (line: PrescriptionLine, patch: Partial<PrescriptionDirections>): PrescriptionLine => {
  const next = { ...line, ...patch };
  const patientInstructions = prescriptionDirectionsText(next.medication, next);
  const { quantityValue, daysSupply } = prescriptionDispense(next.medication, next);
  return {
    ...next,
    patientInstructions: follows(line.patientInstructions, line.generated.patientInstructions)
      ? patientInstructions
      : line.patientInstructions,
    quantityValue: follows(line.quantityValue, line.generated.quantityValue) ? quantityValue : line.quantityValue,
    daysSupply: follows(line.daysSupply, line.generated.daysSupply) ? daysSupply : line.daysSupply,
    generated: { patientInstructions, quantityValue, daysSupply },
  };
};

/** A number as the blanks hold it, or nothing for an empty or unreadable one. */
export const numberOrUndefined = (value: string): number | undefined =>
  value.trim() === '' || !Number.isFinite(Number(value)) ? undefined : Number(value);

/** What an ingredient amount is per, for each measure: a mL of a liquid, one tablet or capsule. */
const PER_UNIT_OF: Record<DoseMeasure, string> = { mL: 'ML', tablet: 'EACH', capsule: 'EACH' };

/** mg in one of RxNorm's strength units. */
const MG_PER_UNIT: Record<string, number> = { MG: 1, MCG: 0.001, GM: 1000 };

/** The product's one ingredient; none for a combination, whose ingredient to dose by is the provider's pick. */
const soleIngredient = (product: PrescriptionProduct | null | undefined): MedicationIngredient | undefined =>
  product?.ingredients?.length === 1 ? product.ingredients[0] : undefined;

/** mg of the product's one ingredient in one measure of it (a mL of a liquid, a tablet or capsule), when its amount
 * is in mg, mcg or g per that measure. */
const mgPerMeasure = (product: PrescriptionProduct | null | undefined): number | undefined => {
  const ingredient = soleIngredient(product);
  const measure = measureOf(product);
  const factor = ingredient && MG_PER_UNIT[ingredient.unit];
  if (!measure || !ingredient || !factor || ingredient.perUnit !== PER_UNIT_OF[measure] || !(ingredient.per > 0)) {
    return undefined;
  }
  return roundNumberToDecimalPlaces((ingredient.amount * factor) / ingredient.per, 6);
};

/** The dose as the same mg measured in another product, to the nearest amount it can measure (half a mL, a whole
 * tablet or capsule, at least one), with a note on how far that is from the mg: the provider decides whether it will
 * do. Blank when either strength can't be read, so a dose is never carried over in the wrong measure. A form that
 * isn't measured in mg (puffs, drops) keeps its dose as it was: drops are a liquid, but counted in drops. Blank too for
 * a product with no dose unit to count it in: drops become an ointment (decision 222), and for a kept dose in another
 * unit or in packets of another mg: 3 packets of 100 mg aren't 3 of 500 mg (decision 243). Suppositories, lozenges
 * and inserts are counted the same way: 2 of 120 mg aren't 2 of 325 mg (decision 258). */
const remeasured = (
  dose: string,
  from: MedicationSearchResult,
  to: PrescriptionLine
): { dose: string; note?: DoseNote } => {
  const amount = numberOrUndefined(dose);
  if (amount === undefined || amount <= 0) return { dose };
  const unit = prescriptionDoseUnit(to.medication);
  if (unit === undefined) return { dose: '' };
  const measure = measureOf(to.medication);
  if (measure === undefined) {
    const samePacket =
      !['packet', 'suppository', 'lozenge', 'insert'].includes(unit) ||
      from.ingredients?.[0]?.amount === to.medication?.ingredients?.[0]?.amount;
    return unit === prescriptionDoseUnit(from) && samePacket ? { dose } : { dose: '' };
  }
  const fromMg = mgPerMeasure(from);
  const toMg = mgPerMeasure(to.medication);
  if (fromMg === undefined || toMg === undefined) return { dose: '' };
  const mg = roundNumberToDecimalPlaces(amount * fromMg, 2);
  const measures = nearestMeasurable(mg, toMg, measure);
  const text = doseRoundingNote(doseAmountText(measures, measure), roundNumberToDecimalPlaces(measures * toMg, 2), mg);
  return { dose: String(measures), note: text ? { dose: String(measures), text } : undefined };
};

/** The quick pick's values a new product clears: those still as the quick pick set them. */
const withoutQuickPick = (line: PrescriptionLine): Partial<PrescriptionLine> => {
  const picked = line.quickPicked;
  if (!picked) return {};
  const empty = emptyPrescriptionLine();
  const keys = ['quantityValue', 'daysSupply', 'numberOfRefills', 'noteToPharmacy'] as const;
  return {
    ...Object.fromEntries(keys.filter((key) => line[key] === picked[key]).map((key) => [key, empty[key]])),
    quickPicked: null,
  };
};

/** The line on a drug picked from the search, before its strength: the strength is the provider's to pick (none is
 * chosen for them), and nothing written for the product before carries over: the directions, quantity, unit, days
 * supply and route go (the strength picked next sets what its product implies). The refills, substitution and note
 * to pharmacy aren't the product's and stay, unless still as a quick pick set them. */
export const withDrug = (line: PrescriptionLine, drug: MedicationSearchDrug): PrescriptionLine =>
  withDirections(
    {
      ...line,
      drug,
      medication: null,
      // A line orders a product or a compound, never both.
      compound: undefined,
      ...NO_DIRECTIONS,
      route: '',
      quantityValue: '',
      quantityUnit: '',
      daysSupply: '',
      patientInstructions: '',
      ...withoutQuickPick(line),
      doseNotes: undefined,
    },
    {}
  );

/** The line as a compound whose first ingredient starts with the drug picked, or a search for the text typed. Like a
 * new drug, nothing written for the product before carries over; the refills, note and diagnosis stay. */
export const withCompound = (
  line: PrescriptionLine,
  start: { drug?: MedicationSearchDrug; search?: string }
): PrescriptionLine => ({
  ...line,
  drug: null,
  medication: null,
  ...NO_DIRECTIONS,
  route: '',
  quantityValue: '',
  quantityUnit: '',
  daysSupply: '',
  patientInstructions: '',
  generated: NOTHING_GENERATED,
  ...withoutQuickPick(line),
  doseNotes: undefined,
  compound: { name: '', dosageForm: '', ingredients: [emptyCompoundIngredient(start)] },
});

/** The compound line back as an empty prescription; as with a new compound, the refills, note, diagnosis and urgent
 * flag stay. */
export const withoutCompound = (line: PrescriptionLine): PrescriptionLine => ({
  ...emptyPrescriptionLine(),
  key: line.key,
  urgent: line.urgent,
  numberOfRefills: line.numberOfRefills,
  noteToPharmacy: line.noteToPharmacy,
  diagnosis: line.diagnosis,
});

/** The product one strength of a drug is, as the order sends it: its first NDC and "Amoxicillin 250 mg Cap", with
 * the strength's RxCUI, dose form and ingredients when the search has them. */
export const productOf = (drug: MedicationSearchDrug, strength: MedicationStrength): MedicationSearchResult => ({
  ndc: strength.ndcs[0],
  description: `${drug.name} ${strength.strength}`,
  ...productDetailsOf(strength),
});

/** A product's structured details, those it has. */
export const productDetailsOf = ({
  rxcui,
  tty,
  doseForm,
  ingredients,
  schedule,
}: MedicationProductDetails): MedicationProductDetails => ({
  ...(rxcui !== undefined ? { rxcui } : {}),
  ...(tty !== undefined ? { tty } : {}),
  ...(doseForm !== undefined ? { doseForm } : {}),
  ...(ingredients !== undefined ? { ingredients } : {}),
  ...(schedule !== undefined ? { schedule } : {}),
});

/** The line on one strength of a drug: the unit and route follow the product when its dose form makes them obvious.
 * Directions written for another drug don't carry over; a strength change keeps the picks, with the doses
 * re-measured for the new strength (each with a note on how far it lands from the mg it was), and rewrites the
 * directions. */
export const withProduct = (
  line: PrescriptionLine,
  drug: MedicationSearchDrug,
  strength: MedicationStrength
): PrescriptionLine => {
  const medication = productOf(drug, strength);
  const otherDrug = drug.name !== line.drug?.name;
  const changed = medication.ndc !== line.medication?.ndc;
  const from = line.medication;
  const next: PrescriptionLine = {
    ...line,
    drug,
    medication,
    compound: undefined,
    quantityUnit: prescriptionQuantityUnit(medication) ?? line.quantityUnit,
    route: prescriptionRoute(medication) ?? line.route,
    ...(otherDrug ? NO_DIRECTIONS : {}),
    ...(changed ? { patientInstructions: '', ...withoutQuickPick(line) } : {}),
  };
  if (!changed || otherDrug || from === null) return withDirections({ ...next, doseNotes: undefined }, {});
  const first = remeasured(line.dose, from, next);
  const steps = line.steps.map((step) => remeasured(step.dose, from, next));
  return withDirections(
    {
      ...next,
      dose: first.dose,
      steps: line.steps.map((step, i) => ({ ...step, dose: steps[i].dose })),
      doseNotes: [first, ...steps].map((result) => result.note),
    },
    {}
  );
};

/** A suggestion fills the line as the blanks would have, so changing a blank afterwards rewrites it: its steps
 * and instructions replace any there were. The line keeps its diagnosis. */
export const withSuggestion = (line: PrescriptionLine, fields: SuggestedPrescriptionFields): PrescriptionLine => ({
  ...line,
  ...NO_DIRECTIONS,
  ...fields,
  quantityUnit: fields.quantityUnit || line.quantityUnit,
  // Refills are the provider's: a suggestion has none of its own.
  numberOfRefills: line.numberOfRefills,
  generated: {
    patientInstructions: fields.patientInstructions,
    quantityValue: fields.quantityValue,
    daysSupply: fields.daysSupply,
  },
});

/** Whether the blanks wrote the directions and they're still as written, not typed over. */
export const directionsFromBlanks = (line: PrescriptionLine): boolean =>
  line.generated.patientInstructions !== '' && line.patientInstructions === line.generated.patientInstructions;

/** Whether the blanks were filled in, whether or not the directions were typed over afterwards. */
export const hasDirectionsBlanks = (line: PrescriptionLine): boolean => line.generated.patientInstructions !== '';

/** The blanks behind the line's directions, as the order keeps them on the prescription for a re-fill
 * (`withPrescriptionMetadata` is the way back). The caller sends them while `hasDirectionsBlanks`. */
export const prescriptionLineMetadata = (line: PrescriptionLine): PrescriptionOrderMetadata => ({
  version: 1,
  // The schedule only blocks the line here; the prescription doesn't keep it.
  ...(line.medication ? { product: productDetailsOf({ ...line.medication, schedule: undefined }) } : {}),
  route: line.route,
  dose: line.dose,
  frequency: line.frequency,
  durationDays: line.durationDays,
  ...(line.steps.length ? { steps: line.steps } : {}),
  ...(line.instructions ? { instructions: line.instructions } : {}),
});

/** The line with the blanks a sent prescription was written from (`prescriptionLineMetadata`), filled as a suggestion
 * fills them. The Directions box keeps the line's directions as sent: when the blanks write them, it follows the blanks
 * from here; when they were typed over, it stays typed over. The quantity, unit, days supply and refills stay the
 * line's. */
export const withPrescriptionMetadata = (
  line: PrescriptionLine,
  metadata: PrescriptionOrderMetadata
): PrescriptionLine => {
  const directions: Required<PrescriptionDirections> = {
    route: metadata.route,
    dose: metadata.dose,
    frequency: metadata.frequency,
    durationDays: metadata.durationDays,
    steps: metadata.steps ?? [],
    instructions: metadata.instructions ?? '',
  };
  const written = prescriptionDirectionsText(line.medication, directions);
  const sent = line.patientInstructions.trim();
  return {
    ...withSuggestion(line, {
      ...directions,
      quantityValue: line.quantityValue,
      quantityUnit: line.quantityUnit,
      daysSupply: line.daysSupply,
      numberOfRefills: line.numberOfRefills,
      patientInstructions: written,
    }),
    // Sent with a half in words (or "1/2" before that), as the blanks write it on screen too.
    patientInstructions: !sent || asciiFractions(written).trim() === sentSigInWords(sent) ? written : sent,
  };
};

/** An amount in the instructions: a number, or a number word one to ten or "half", then a dose word ("10 mL daily",
 * "one teaspoon"). A time, a volume of water or a number of days isn't one ("every 6 hours", "mix in 8 oz of water",
 * "for 10 days"). The dose words are the refill reader's (`sigAmount`) with mg, g, tsp, teaspoon, packet and capful
 * (decisions 219, 223), lozenge, troche, patch, insert, suppository, tablespoon and scoop (decision 244), and "mls",
 * "teaspoonful", "tablespoonful" and the fractions ½, ¼ and ¾ (decision 260). A maximum isn't one either, an amount
 * after "exceed", "max", "maximum" or "more than" ("do not exceed 3000 mg per day"), nor a rate by weight ("40 mg/kg");
 * "up to 3 patches" is (decision 245). The limit word can have a colon or up to 3 words before the amount: "max: 40
 * mg", "maximum daily dose 3000 mg", "daily max: 3,000 mg" (decision 253). After "more than", a dose verb ends the
 * limit as a comma does: "more than a day give 7.5 mL" or "chew 1 tablet" is a dose (decision 259, review D15-3),
 * "max use 12 puffs" isn't (review D15-1). "(?=\w)", or a fraction character, keeps V8 from trying the look back at
 * every space, which takes quadratic time on a long run of them. */
const INSTRUCTIONS_AMOUNT =
  /(?:\b(?=\w)|(?=[½¼¾]))(?<!\d[.,]|\b(?:(?:exceed|max|maximum)(?:\s+[a-z]+){0,3}|more\s+than(?:\s+(?!(?:give|take|use|inhale|apply|insert|put|instill|chew|dissolve|swallow|place)\b)[a-z]+){0,3})(?:\s*:)?\s+)(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|[½¼¾])\s*(?:mls?|milliliters?|tab(?:let)?s?|cap(?:sule)?s?|puffs?|drops?|sprays?|mg|g|tsp|teaspoon(?:ful)?s?|packets?|capfuls?|lozenges?|troches?|patch(?:es)?|inserts?|suppositor(?:y|ies)|tablespoon(?:ful)?s?|tbsp|scoops?)\b(?!\s*(?:\/|per)\s*kg\b)/i;

const isWholeNumberInRange = (value: string, min: number, max: number): boolean => {
  const number = Number(value);
  return value.trim() !== '' && Number.isInteger(number) && number >= min && number <= max;
};

// The order endpoint's limits, checked per line before anything is sent. In screen order (the diagnosis and the
// directions sit above the dispense line), so the errors list as the line reads.
const PrescriptionDetailsSchema = z.object({
  diagnosis: z.object({ code: z.string().min(1), display: z.string() }).nullable(),
  patientInstructions: z
    .string()
    .trim()
    .min(1, 'Enter the directions')
    .max(1000, 'Directions must be up to 1000 characters')
    .refine((value) => value.length !== 1, 'Directions must be at least 2 characters'),
  quantityValue: z.string().refine((value) => Number(value) > 0, 'Quantity must be greater than 0'),
  quantityUnit: z.enum(QUANTITY_UNITS, { errorMap: () => ({ message: 'Pick a unit' }) }),
  daysSupply: z
    .string()
    .refine(
      (value) => value === '' || isWholeNumberInRange(value, 1, 999),
      'Days supply must be a whole number from 1 to 999'
    ),
  numberOfRefills: z
    .string()
    .refine((value) => isWholeNumberInRange(value, 0, 99), 'Refills must be a whole number from 0 to 99'),
  noteToPharmacy: z.string().trim().max(210, 'Note to pharmacy must be up to 210 characters'),
});

// Surescripts' limits on the product; staff can't edit either, so each says what to do. The admin quick
// pick form says the same.
export const PRODUCT_NDC_MESSAGE =
  'This product has no 11-digit NDC, which Surescripts needs. Pick the medication again or write it as a compound.';
export const PRODUCT_NAME_TOO_LONG_MESSAGE =
  "This product's name is too long for Surescripts. Pick another strength or write it as a compound.";

// The medication first, as the line reads.
const PrescriptionLineSchema = z
  .object({
    medication: z.object(
      {
        ndc: z.string().regex(/^\d{11}$/, PRODUCT_NDC_MESSAGE),
        description: z.string().trim().min(1).max(105, PRODUCT_NAME_TOO_LONG_MESSAGE),
      },
      { invalid_type_error: 'Pick a medication' }
    ),
  })
  .merge(PrescriptionDetailsSchema);

/** Every problem with one compound ingredient, numbered as the line shows it. */
const compoundIngredientErrors = (ingredient: CompoundIngredientLine, n: number): string[] => {
  const typed = ingredient.typed?.trim();
  return [
    ...(ingredient.drug && !ingredient.product
      ? [`Pick a strength for ingredient ${n}`]
      : !ingredient.product && !typed
      ? [`Pick ingredient ${n}`]
      : []),
    ...(typed && typed.length > 105 ? [`Ingredient ${n} name must be up to 105 characters`] : []),
    ...(typed && !ingredient.notControlled ? [`Confirm ingredient ${n} is not a controlled substance`] : []),
    ...(!ingredient.unit
      ? [`Pick a unit for ingredient ${n}`]
      : ingredient.unit !== 'base' && !(Number(ingredient.value) > 0)
      ? [`Ingredient ${n} amount must be greater than 0`]
      : []),
  ];
};

/** Every problem with the compound's name and ingredients. */
export const compoundErrors = (compound: CompoundLine): string[] => {
  const name = compound.name.trim();
  return [
    ...(!name ? ['Enter the compound name'] : []),
    ...(name.length > COMPOUND_NAME_MAX ? [`Compound name must be up to ${COMPOUND_NAME_MAX} characters`] : []),
    ...(!compound.dosageForm ? ['Pick the dosage form'] : []),
    ...(compound.ingredients.length === 0 ? ['Add an ingredient'] : []),
    ...compound.ingredients.flatMap((ingredient, i) => compoundIngredientErrors(ingredient, i + 1)),
    ...(compound.ingredients.filter((ingredient) => ingredient.unit === 'base').length > 1
      ? ['Only one ingredient can be the base']
      : []),
  ];
};

/** The medication's and diagnosis's problems: above the rest, as the line reads. */
const shownOnTop = (path: (string | number)[]): boolean => ['medication', 'diagnosis'].includes(String(path[0]));

/** Every problem with the line, in sentence order; empty when it can be sent. */
export const prescriptionLineErrors = (line: PrescriptionLine): string[] => {
  if (line.compound) {
    const details = PrescriptionDetailsSchema.safeParse(line);
    const errors = compoundErrors(line.compound);
    // Each ingredient goes as an amount worked out from the total, once the compound and the total are complete.
    const total = Number(line.quantityValue);
    const conversion =
      errors.length === 0 && line.quantityUnit && total > 0
        ? compoundOrderIngredients(compoundToOrder(line.compound), { value: total, unit: line.quantityUnit })
        : undefined;
    return [
      ...controlledDrugErrors(line),
      ...errors,
      ...(conversion && 'errors' in conversion ? conversion.errors : []),
      ...(details.success ? [] : new Set(details.error.issues.map((issue) => issue.message))),
    ];
  }
  const result = PrescriptionLineSchema.safeParse(line);
  // A drug with no strength yet is asked for its strength.
  const noStrength = line.drug !== null && line.medication === null;
  const issues = (result.success ? [] : result.error.issues).filter(
    (issue) => !(noStrength && issue.message === 'Pick a medication')
  );
  const messages = issues.map((issue) => issue.message);
  // Directions the blanks write need an amount in every step they say, where the product has a unit to count it in (a
  // cream's needn't); "as directed" needs none once the instructions say how much, with an amount (decisions 205, 219).
  // It goes after the medication's and diagnosis's problems, as the line reads.
  const writtenOut = INSTRUCTIONS_AMOUNT.test(line.instructions);
  if (
    directionsFromBlanks(line) &&
    sentenceSteps(line).some((step) => !step.dose.trim() && !(step.frequency === 'as directed' && writtenOut)) &&
    prescriptionDoseUnit(line.medication) !== undefined
  ) {
    const at = issues.findIndex((issue) => !shownOnTop(issue.path));
    messages.splice(at === -1 ? messages.length : at, 0, 'Enter the dose');
  }
  return [...controlledDrugErrors(line), ...(noStrength ? ['Pick a strength'] : []), ...new Set(messages)];
};

interface OrderContext {
  patientId: string;
  practitionerId: string;
  encounterId: string;
  pharmacy: PharmacySearchResult;
  vitals?: PrescriptionVitals;
  allergies?: PrescriptionAllergy[];
}

/** The height and weight an order sends, each with the day it was measured; one with no time is today's. */
export const prescriptionVitals = (
  height: { cm: number; takenAt?: string } | undefined,
  weight: { kg: number; takenAt?: string } | undefined
): PrescriptionVitals | undefined => {
  const measuredDate = (takenAt?: string): string =>
    (takenAt && DateTime.fromISO(takenAt).toLocal().toISODate()) || (DateTime.local().toISODate() ?? '');
  if (!height && !weight) return undefined;
  return {
    ...(height ? { height: { value: height.cm, unit: 'cm', measuredDate: measuredDate(height.takenAt) } } : {}),
    ...(weight ? { weight: { value: weight.kg, unit: 'kg', measuredDate: measuredDate(weight.takenAt) } } : {}),
  };
};

/** A height or weight as it's sent, for the provider to review before sending (Surescripts R.302): metric, with the
 * date it was measured, or "none in the vitals" only once the vitals have loaded, as the Allergies list says none. */
export const sentVitalText = (
  vital: { value: number; unit: string; measuredDate: string } | undefined,
  load?: 'loading' | 'failed'
): string =>
  vital
    ? `${roundNumberToDecimalPlaces(vital.value, 2)} ${vital.unit} (${formatDateForDisplay(vital.measuredDate)})`
    : load === 'loading'
    ? 'Loading…'
    : load === 'failed'
    ? "Couldn't load vitals"
    : 'none in the vitals';

/** The patient's active allergies an order, an answer to a request or a cancel sends, by name only (the allergen id is
 * the eRx vendor's, with no SCRIPT qualifier); none when there are none, since an empty list would say "no known
 * allergies", which Ottehr doesn't record. Ottehr charts no category or type, so each is an allergy to a substance. */
export const prescriptionAllergies = (allergies: AllergyDTO[] | undefined): PrescriptionAllergy[] | undefined => {
  const active = (allergies ?? []).flatMap((allergy) => {
    const name = allergy.name?.trim().slice(0, 105);
    return allergy.current === true && name
      ? [{ name, adverseEvent: 'Allergy to substance' as const, source: 'Clinician' as const }]
      : [];
  });
  return active.length ? active : undefined;
};

const ASCII_FRACTIONS: Record<string, string> = { '¼': '1/4', '¾': '3/4' };

/** "Take 1½ tablets, then ¼ tablet" → "Take 1 and a half tablets, then 1/4 tablet", for the text sent: a half in words
 * (`halfInWords`), the other parts in ASCII. */
export const asciiFractions = (text: string): string =>
  text.replace(/(\d?)([¼½¾])/g, (_, digit: string, fraction: string) =>
    fraction === '½' ? halfInWords(digit) : `${digit ? `${digit} ` : ''}${ASCII_FRACTIONS[fraction]}`
  );

/** A sent sig in today's words, for comparing: a half as an older prescription went, in any case ("1/2 tablet",
 * "1 1/2 tablets", "1-1/2 tablets", "1/2 tab", "1/2 to 1 tablet", "1/2-1 tablet", "1/2 or 1 1/2 tablets") reads as
 * "half tablet", "1 and a half tablets", "half tab", "half to 1 tablet", "half or 1 and a half tablets". A number that
 * follows a day or week word, alone or ending a range ("days 6-10 1/2 tablet", "days 6 to 10", "wk 2 1/2 tab"), isn't
 * the whole; a dose range keeps it ("1-1 1/2 tablets" is "1-1 and a half tablets"), and so does the next step after
 * a duration, a day or week word after a number ("for 3 days 1 1/2 tablets"). "1/2tab", "1/2-tablet" and "1/2 of a
 * tablet" are halves too (decision 78). */
export const sentSigInWords = (text: string): string =>
  asciiFractions(text).replace(
    /(?:(?<!(?<!\d\s*)\b(?:days?|d|weeks?|wks?)\s*(?:\d+\s*(?:-|–|to|through|thru)\s*)?)\b(\d+)[ -])?\b1\/2(?:\s*(-|to|or)\s*(\d+(?:\.\d+)?)([ -]1\/2)?)?[ -]?((?:of an? )?tab(?:let)?s?)\b/gi,
    (
      _,
      whole: string | undefined,
      joint: string | undefined,
      upTo: string | undefined,
      upToHalf: string | undefined,
      unit: string
    ) =>
      `${halfInWords(whole ?? '')}${
        upTo ? ` ${joint === '-' ? 'to' : joint} ${upToHalf ? halfInWords(upTo) : upTo}` : ''
      } ${unit}`
  );

/** The order input for a line that passed `prescriptionLineErrors`. The route, dose, frequency, duration and
 * urgent flag stay on the line: the order service has no fields for them yet, and the directions carry them. */
export const prescriptionLineToOrder = (line: PrescriptionLine, context: OrderContext): OrderPrescriptionInput => {
  const { medication, compound } = line;
  if (!line.quantityUnit) throw new Error('Prescription line is incomplete');
  const fromBlanks = directionsFromBlanks(line);
  const common = {
    patientId: context.patientId,
    practitionerId: context.practitionerId,
    encounterId: context.encounterId,
    quantityValue: Number(line.quantityValue),
    quantityUnit: line.quantityUnit,
    ...(line.daysSupply ? { daysSupply: Number(line.daysSupply) } : {}),
    numberOfRefills: Number(line.numberOfRefills),
    // Directions go with a half in words ("half tablet", "½" or "1/2" alike) and other parts in ASCII ("1/4 tablet"):
    // the blanks' written so, typed ones converted. A compound's are typed.
    patientInstructions: sentSigInWords(
      medication && fromBlanks
        ? prescriptionDirectionsText(medication, line, { ascii: true })
        : line.patientInstructions
    ).trim(),
    ...(line.noteToPharmacy.trim() ? { noteToPharmacy: line.noteToPharmacy.trim() } : {}),
    pharmacyId: context.pharmacy.ncpdpId,
    ...(line.diagnosis
      ? { diagnosisCode: line.diagnosis.code.trim(), diagnosisDescription: line.diagnosis.display.trim() }
      : {}),
    ...(context.vitals ? { vitals: context.vitals } : {}),
    ...(context.allergies ? { allergies: context.allergies } : {}),
  };
  if (compound) {
    const entered = compoundToOrder(compound);
    const converted = compoundOrderIngredients(entered, { value: common.quantityValue, unit: common.quantityUnit });
    if (!entered.dosageForm || 'errors' in converted) throw new Error('Prescription line is incomplete');
    return {
      ...common,
      medicationDescription: entered.description,
      substitutionAllowed: false,
      compound: { dosageForm: entered.dosageForm, ingredients: converted.ingredients },
    };
  }
  if (!medication) throw new Error('Prescription line is incomplete');
  return {
    ...common,
    ndc: medication.ndc,
    ...productCodesOf(medication),
    medicationDescription: medication.description.trim(),
    substitutionAllowed: line.substitutionAllowed,
    // The blanks, kept on the prescription for a re-fill, also when the directions were typed over them.
    ...(hasDirectionsBlanks(line) ? { metadata: prescriptionLineMetadata(line) } : {}),
  };
};

const productCodesOf = ({ rxcui, tty }: { rxcui?: string; tty?: string }): { productCodes?: ProductCode[] } => {
  const qualifier =
    tty && PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE[tty as keyof typeof PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE];
  return rxcui && qualifier ? { productCodes: [{ code: rxcui, qualifier }] } : {};
};

/** The compound as entered (as the order converts it), for one that passed
 * `compoundErrors`. */
export const compoundToOrder = (compound: CompoundLine): CompoundInput => ({
  description: compound.name.trim(),
  ...(compound.dosageForm ? { dosageForm: compound.dosageForm } : {}),
  ingredients: compound.ingredients.map(compoundIngredientToOrder),
});

/** The strength units the order endpoint takes (NCPDP terms); a strength in mg/g goes as its amount only. */
const ORDER_STRENGTH_UNITS: Record<CompoundStrengthUnit, string | undefined> = {
  '%': 'Percentage',
  'mg/mL': 'mg/ml',
  'mg/g': undefined,
  'mg each': 'Milligram',
};

/** The totals an ingredient's "mg each" multiplies by: a count of units. */
const COUNT_UNITS: readonly QuantityUnit[] = ['Capsule', 'Tablet', 'Troche', 'Suppository', 'Lozenge', 'Each'];

/** Rounds to the 3 decimal places the pharmacy takes, which also rounds away float noise: 0.1 × 30 is 3, not
 * 3.0000000000000004. */
const roundAmount = (value: number): number => Math.round(value * 1e3) / 1e3;

/** "mL", "g", or the unit as the line reads it ("capsules"), for the errors. */
const totalUnitText = (unit: QuantityUnit): string =>
  unit === 'Milliliter' ? 'mL' : unit === 'Gram' ? 'g' : unitLabel(unit, '2').toLowerCase();

/** A strength's amount in the finished compound: % of a total in g, mg/mL of one in mL, mg/g of one in g, or mg each
 * of a count. Undefined when the total's unit doesn't fit the strength. */
const strengthAmount = (
  strength: NonNullable<CompoundIngredientInput['strength']>,
  total: { value: number; unit: QuantityUnit }
): { value: number; unit: QuantityUnit } | undefined => {
  const { value, unit } = strength;
  if (unit === '%' && total.unit === 'Gram') return { value: (value / 100) * total.value, unit: 'Gram' };
  if (unit === 'mg/mL' && total.unit === 'Milliliter') return { value: value * total.value, unit: 'Milligram' };
  if (unit === 'mg/g' && total.unit === 'Gram') return { value: value * total.value, unit: 'Milligram' };
  if (unit === 'mg each' && COUNT_UNITS.includes(total.unit)) return { value: value * total.value, unit: 'Milligram' };
  return undefined;
};

/** An amount in the total's unit, for working out the base: mg and g convert by 1000; mL only from mL. */
const inTotalUnit = (amount: { value: number; unit: QuantityUnit }, totalUnit: QuantityUnit): number | undefined => {
  if (amount.unit === totalUnit) return amount.value;
  if (totalUnit === 'Gram' && amount.unit === 'Milligram') return amount.value / 1000;
  return undefined;
};

/**
 * The ingredients as the order endpoint takes them: each as the amount that goes into the finished compound (the
 * order's total quantity), with its strength when one was entered. An amount goes as is; a strength is worked out from
 * the total (% and mg/g of grams, mg/mL of mL, mg each of a count); the base is the total less the others, when the
 * total is in g or mL and every other ingredient comes to that unit. Anything else is an error on that ingredient.
 */
export const compoundOrderIngredients = (
  compound: CompoundInput,
  total: { value: number; unit: QuantityUnit }
): { ingredients: CompoundOrderIngredient[] } | { errors: string[] } => {
  const totalText = totalUnitText(total.unit);
  const errors: string[] = [];
  const amounts = compound.ingredients.map((ingredient, i) => {
    if (ingredient.amount) return ingredient.amount;
    if (!ingredient.strength) {
      if (!ingredient.base) errors.push(`Enter an amount for ingredient ${i + 1}`);
      return undefined;
    }
    const amount = strengthAmount(ingredient.strength, total);
    if (!amount) {
      const what = ingredient.strength.unit === '%' ? 'a %' : ingredient.strength.unit;
      errors.push(`Enter an amount for ingredient ${i + 1} — ${what} can't be worked out from a total in ${totalText}`);
    }
    return amount;
  });
  const baseAt = compound.ingredients.findIndex((ingredient) => ingredient.base);
  if (baseAt >= 0) {
    const n = baseAt + 1;
    const others = amounts.filter((_, i) => i !== baseAt);
    const inUnit = others.map((amount) => amount && inTotalUnit(amount, total.unit));
    if (total.unit !== 'Gram' && total.unit !== 'Milliliter') {
      errors.push(`Enter an amount for ingredient ${n} — the base can't be worked out from a total in ${totalText}`);
    } else if (others.every((amount) => amount !== undefined) && inUnit.some((value) => value === undefined)) {
      // An ingredient that couldn't be worked out has its own error already.
      errors.push(
        `Enter an amount for ingredient ${n} — the base can't be worked out when another ingredient isn't in ${totalText}`
      );
    } else if (inUnit.every((value) => value !== undefined)) {
      const value = roundAmount(total.value - inUnit.reduce((sum: number, other) => sum + (other ?? 0), 0));
      if (value > 0) amounts[baseAt] = { value, unit: total.unit };
      else errors.push(`Ingredient ${n} is the base, but the other ingredients already make up the total`);
    }
  }
  if (errors.length) return { errors };
  // Under 1 g goes in mg, so a small amount keeps its 3 decimals; one that still rounds to 0 can't be sent.
  const sent = amounts.map((amount) => {
    const { value, unit } = amount!;
    return unit === 'Gram' && value < 1
      ? { value: roundAmount(value * 1000), unit: 'Milligram' as const }
      : { value: roundAmount(value), unit };
  });
  sent.forEach((amount, i) => {
    if (amount.value <= 0) errors.push(`Ingredient ${i + 1}'s amount is too small to send — enter a larger amount`);
  });
  if (errors.length) return { errors };
  return {
    ingredients: compound.ingredients.map((ingredient, i) => {
      const strengthUnit = ingredient.strength && ORDER_STRENGTH_UNITS[ingredient.strength.unit];
      // A pharmacy's strength goes back as it sent it.
      const strength =
        ingredient.sentStrength ??
        (ingredient.strength && strengthUnit
          ? { value: String(ingredient.strength.value), unit: strengthUnit }
          : undefined);
      return {
        description: ingredient.description,
        ...(ingredient.ndc ? { ndc: ingredient.ndc } : {}),
        ...(ingredient.ndc ? productCodesOf(ingredient) : {}),
        ...(strength ? { strength } : {}),
        quantityValue: sent[i].value,
        quantityUnit: sent[i].unit,
      };
    }),
  };
};

/** An ingredient as entered, for one that passed `prescriptionLineErrors`. */
const compoundIngredientToOrder = (ingredient: CompoundIngredientLine): CompoundIngredientInput => {
  const { product, unit } = ingredient;
  const value = Number(ingredient.value);
  return {
    ...(product
      ? {
          description: product.description.trim(),
          ndc: product.ndc,
          ...(product.rxcui ? { rxcui: product.rxcui } : {}),
          ...(product.tty ? { tty: product.tty } : {}),
          ...(product.schedule !== undefined ? { schedule: product.schedule } : {}),
        }
      : { description: ingredient.typed?.trim() ?? '', typedNotControlled: true as const }),
    ...(unit === 'base'
      ? { base: true as const }
      : isStrengthUnit(unit)
      ? { strength: { value, unit } }
      : { amount: { value, unit: unit as QuantityUnit } }),
    ...(ingredient.sentStrength ? { sentStrength: ingredient.sentStrength } : {}),
  };
};

/** The product a quick pick orders, with the details it was saved with (none on one saved before them). */
export const quickPickProduct = (quickPick: PrescriptionQuickPickData): MedicationSearchResult | null =>
  quickPick.ndc && quickPick.medicationDescription
    ? { ndc: quickPick.ndc, description: quickPick.medicationDescription, ...productDetailsOf(quickPick) }
    : null;

/** A quick pick sets the whole prescription; its diagnosis, when it has one, replaces the line's, else the line keeps
 * its own. Its directions were written out, so the blanks start empty (the route from the product's dose form) and
 * never overwrite them. */
export const applyPrescriptionQuickPick = (
  line: PrescriptionLine,
  quickPick: PrescriptionQuickPickData
): PrescriptionLine => {
  // A compound quick pick sets the whole compound; a product's ends one.
  const compound = quickPick.compound && compoundLineOf(quickPick.compound);
  const medication = compound ? null : quickPickProduct(quickPick) ?? line.medication;
  const applied: PrescriptionLine = {
    ...line,
    // A compound ends any drug the line had, even one still waiting for its strength.
    drug: !compound && medication === line.medication ? line.drug : null,
    medication,
    compound,
    route: prescriptionRoute(medication) ?? '',
    ...NO_DIRECTIONS,
    quantityValue: quickPick.quantityValue === undefined ? '' : String(quickPick.quantityValue),
    quantityUnit: quickPick.quantityUnit ?? '',
    daysSupply: quickPick.daysSupply === undefined ? '' : String(quickPick.daysSupply),
    numberOfRefills: String(quickPick.numberOfRefills ?? 0),
    substitutionAllowed: quickPick.substitutionAllowed ?? true,
    patientInstructions: quickPick.patientInstructions ?? '',
    noteToPharmacy: quickPick.noteToPharmacy ?? '',
    diagnosis: quickPick.diagnosis ?? line.diagnosis,
    generated: NOTHING_GENERATED,
    doseNotes: undefined,
  };
  return {
    ...applied,
    quickPicked: {
      quantityValue: applied.quantityValue,
      daysSupply: applied.daysSupply,
      numberOfRefills: applied.numberOfRefills,
      noteToPharmacy: applied.noteToPharmacy,
    },
  };
};

/** A compound's quick pick: it has no product or substitution to save. */
const compoundLineToQuickPick = (
  line: PrescriptionLine,
  compound: CompoundLine,
  name: string
): Omit<PrescriptionQuickPickData, 'id'> => ({
  name: name.trim(),
  compound: compoundToOrder(compound),
  quantityValue: numberOrUndefined(line.quantityValue),
  quantityUnit: line.quantityUnit || undefined,
  daysSupply: numberOrUndefined(line.daysSupply),
  numberOfRefills: numberOrUndefined(line.numberOfRefills),
  patientInstructions: line.patientInstructions.trim() || undefined,
  noteToPharmacy: line.noteToPharmacy.trim() || undefined,
  ...(line.diagnosis ? { diagnosis: line.diagnosis } : {}),
});

const productLineToQuickPick = (line: PrescriptionLine, name: string): Omit<PrescriptionQuickPickData, 'id'> => ({
  name: name.trim(),
  ndc: line.medication?.ndc,
  medicationDescription: line.medication?.description,
  // The product's details, so the quick pick's product doses as the picked one did.
  ...(line.medication ? productDetailsOf(line.medication) : {}),
  quantityValue: numberOrUndefined(line.quantityValue),
  quantityUnit: line.quantityUnit || undefined,
  daysSupply: numberOrUndefined(line.daysSupply),
  numberOfRefills: numberOrUndefined(line.numberOfRefills),
  substitutionAllowed: line.substitutionAllowed,
  patientInstructions: line.patientInstructions.trim() || undefined,
  noteToPharmacy: line.noteToPharmacy.trim() || undefined,
  ...(line.diagnosis ? { diagnosis: line.diagnosis } : {}),
});

export const prescriptionLineToQuickPick = (
  line: PrescriptionLine,
  name: string
): Omit<PrescriptionQuickPickData, 'id'> =>
  line.compound ? compoundLineToQuickPick(line, line.compound, name) : productLineToQuickPick(line, name);

const daysText = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

/** The name the order form's "Save as quick pick" suggests, its parts joined as the other quick-pick screens join
 * theirs: "Amoxicillin 400 mg/5ml Susp | 6 mL | twice daily | 10 days". Empty parts are left out. */
export const suggestedQuickPickName = (line: PrescriptionLine): string => {
  const amount = numberOrUndefined(line.dose);
  const doseUnit = prescriptionDoseUnit(line.medication);
  const durationDays = numberOrUndefined(line.durationDays);
  const name = [
    line.medication?.description ?? line.compound?.name.trim(),
    amount !== undefined ? (doseUnit ? doseAmountText(amount, doseUnit) : String(amount)) : undefined,
    line.frequency || undefined,
    durationDays !== undefined ? daysText(durationDays) : undefined,
  ]
    .filter((part): part is string => !!part)
    .join(' | ');
  // A course's later steps aren't in the name, only that there are some.
  return line.steps.length > 0 ? `${name} +taper` : name;
};

/** Whether another quick pick or set already has this name (trimmed, in any case); the one being edited keeps its
 * own. The server checks the same when it saves. */
export const nameTaken = (name: string, items: { id?: string; name: string }[], editingId?: string): boolean => {
  const trimmed = name.trim().toLowerCase();
  return items.some(
    (item) => item.name.trim().toLowerCase() === trimmed && (editingId === undefined || item.id !== editingId)
  );
};

/** Why the order form's "Save as Quick Pick", which only adds, can't save this name: a quick pick already has it
 * (trimmed, in any case). */
export const quickPickNameInUse = (
  name: string,
  quickPicks: Pick<PrescriptionQuickPickData, 'id' | 'name'>[]
): string | undefined =>
  nameTaken(name, quickPicks)
    ? `A quick pick named "${name.trim()}" already exists. Edit it in Admin → Quick Picks, or choose another name.`
    : undefined;

/** Why the order form's "Save as Quick Pick" can't save the line: every quick pick orders a product, or a compound
 * that could be sent. */
export const quickPickProductMissing = (line: Pick<PrescriptionLine, 'medication' | 'compound'>): string | undefined =>
  line.compound
    ? compoundErrors(line.compound)[0]
    : line.medication
    ? undefined
    : 'Pick a medication and strength before saving a quick pick';
