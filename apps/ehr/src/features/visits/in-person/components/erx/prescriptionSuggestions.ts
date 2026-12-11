import { measureOf, plainDose, startingMeasureStep } from 'utils/lib/helpers/medications/plain-dose';
import {
  prescriptionDirectionsText,
  prescriptionDispense,
  prescriptionFrequency,
  prescriptionQuantityUnit,
  prescriptionRoute,
} from 'utils/lib/helpers/medications/prescription-suggestions';
import { MedicationSearchResult } from 'utils/lib/types/api/erx-search.types';
import {
  PrescriptionQuickPickData,
  PrescriptionQuickPickDosing,
  PrescriptionSetQuickPickData,
} from 'utils/lib/types/api/quick-picks.types';
import {
  applyPrescriptionQuickPick,
  calculatorDoseNote,
  emptyPrescriptionLine,
  lineMaximumOf,
  mgPerMeasure,
  PrescriptionLine,
  withAdditionalInstructions,
  withSuggestion,
} from './prescriptionLines';

/** The quick pick on the line as it would be from the medication menu, keeping the line's product (and so its drug
 * and strength blanks). */
const withQuickPick = (line: PrescriptionLine, quickPick: PrescriptionQuickPickData): PrescriptionLine =>
  applyPrescriptionQuickPick(line, { ...quickPick, ndc: undefined, medicationDescription: undefined });

/** A quick pick saved from the calculator, re-dosed for this patient's weight by the same calculator, measured as the
 * calculator starts (`startingMeasureStep`), with the working behind the dose's ⓘ. Without a weight the dose waits and
 * the settings stay. A combination product's dose, and drops' and puffs', which the calculator doesn't dose, are left
 * to enter. Its maximum stays, for the warnings. */
const withQuickPickDosing = (
  line: PrescriptionLine,
  quickPick: PrescriptionQuickPickData,
  dosing: PrescriptionQuickPickDosing,
  medication: MedicationSearchResult,
  weightKg: number | undefined
): PrescriptionLine => {
  const measure = measureOf(medication);
  // No route the product's dose form doesn't give: the provider fills it.
  const route = prescriptionRoute(medication);
  const frequency = dosing.frequency && prescriptionFrequency(dosing.frequency) ? dosing.frequency : undefined;
  // An older quick pick's doses a day are left out: the frequency gives them.
  const { frequency: _frequency, durationDays, dosesPerDay: _dosesPerDay, ...calculator } = dosing;
  const input = measure && {
    ...calculator,
    weightKg,
    mgPerMeasure: mgPerMeasure(medication),
    measure,
    dosesPerDay: prescriptionFrequency(frequency)?.dosesPerDay,
  };
  const dose = input && plainDose({ ...input, step: startingMeasureStep(input) });
  const directions = {
    route: route ?? ('' as const),
    dose: dose ? String(dose.amount) : '',
    frequency: frequency ?? '',
    durationDays: durationDays === undefined ? '' : String(durationDays),
    steps: [],
    instructions: '',
  };
  const filled = withSuggestion(withQuickPick(line, quickPick), {
    ...directions,
    ...prescriptionDispense(medication, directions),
    quantityUnit: quickPick.quantityUnit ?? prescriptionQuantityUnit(medication) ?? '',
    numberOfRefills: String(quickPick.numberOfRefills ?? 0),
    patientInstructions: withAdditionalInstructions(
      prescriptionDirectionsText(medication, directions),
      quickPick.additionalInstructions
    ),
  });
  const maximum = lineMaximumOf(calculator, { quickPick: quickPick.name, source: quickPick.source });
  // The working behind the dose's ⓘ, with the quick pick it is from.
  const doseNotes = dose && [calculatorDoseNote(dose, { name: quickPick.name, source: quickPick.source })];
  return { ...filled, dosing: calculator, maximum, ...(doseNotes ? { doseNotes } : {}) };
};

/** The set's quick picks that still exist, in its order, and how many of its ids no longer do. */
export const prescriptionSetMembers = (
  set: PrescriptionSetQuickPickData,
  quickPicks: PrescriptionQuickPickData[]
): { members: PrescriptionQuickPickData[]; missing: number } => {
  const members = set.memberIds.flatMap((memberId) => quickPicks.find((quickPick) => quickPick.id === memberId) ?? []);
  return { members, missing: set.memberIds.length - members.length };
};

/** "1 prescription in this set no longer exists." */
export const missingSetMembersText = (missing: number): string =>
  missing === 1
    ? '1 prescription in this set no longer exists.'
    : `${missing} prescriptions in this set no longer exist.`;

/** The lines a set puts where `line` is. Picked from the medication menu, an empty line takes its first quick pick
 * and the rest follow on new lines; a line that holds something stays as it is, all of them following it. Each is as
 * if picked from the menu itself; a quick pick that no longer exists is left out and counted. */
export const withPrescriptionSet = (
  line: PrescriptionLine,
  set: PrescriptionSetQuickPickData,
  quickPicks: PrescriptionQuickPickData[],
  weightKg: number | undefined
): { lines: PrescriptionLine[]; missing: number } => {
  const { members, missing } = prescriptionSetMembers(set, quickPicks);
  const added = (quickPick: PrescriptionQuickPickData): PrescriptionLine =>
    withListedQuickPick(emptyPrescriptionLine(), quickPick, weightKg);
  if (isEmptyPrescriptionLine(line) && members.length) {
    const [first, ...rest] = members;
    return { lines: [withListedQuickPick(line, first, weightKg), ...rest.map(added)], missing };
  }
  return { lines: [line, ...members.map(added)], missing };
};

/** No medication or compound picked yet. */
export const isEmptyPrescriptionLine = (line: PrescriptionLine): boolean =>
  !line.drug && !line.medication && !line.compound;

/** A quick pick chosen from the medication menu: one saved from the calculator is re-dosed for this patient's
 * weight (no weight: the dose waits, the settings stay); one without, as saved. */
export const withListedQuickPick = (
  line: PrescriptionLine,
  quickPick: PrescriptionQuickPickData,
  weightKg: number | undefined
): PrescriptionLine => {
  const applied = applyPrescriptionQuickPick(line, quickPick);
  return quickPick.dosing && applied.medication
    ? withQuickPickDosing(applied, quickPick, quickPick.dosing, applied.medication, weightKg)
    : applied;
};
