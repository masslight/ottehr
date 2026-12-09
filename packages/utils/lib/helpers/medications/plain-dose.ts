import { roundNumberToDecimalPlaces } from '../../utils/convert';
import {
  PrescriptionDoseForm,
  prescriptionDoseForm,
  prescriptionDoseUnit,
  PrescriptionProduct,
} from './prescription-suggestions';

/**
 * Measuring a dose in a product: the measure it is counted in and the nearest amount that can be measured, with how
 * far that lands from the mg it was. Nothing here knows a drug: no ranges, limits or sources.
 */

/** What one measure of the product is: a mL of a liquid or one tablet or capsule. */
export type DoseMeasure = 'mL' | 'tablet' | 'capsule';

/** The forms a dose is measured in; anything else (an inhaler, a cream) is left alone. */
const MEASURE_OF: Partial<Record<PrescriptionDoseForm, DoseMeasure>> = {
  liquid: 'mL',
  tablet: 'tablet',
  capsule: 'capsule',
};

/** The measure a product's dose is counted in, when its dose form is one it measures and a dose is counted in it:
 * drops are a liquid, but counted in drops, so never read as mL (as puffs aren't). */
export const measureOf = (product: PrescriptionProduct | null | undefined): DoseMeasure | undefined => {
  const form = prescriptionDoseForm(product);
  const measure = form && MEASURE_OF[form];
  return measure && prescriptionDoseUnit(product) === measure ? measure : undefined;
};

/** The amount a dose is measured to: half a mL, a whole tablet, a whole capsule. */
const DOSE_STEP: Record<DoseMeasure, number> = { mL: 0.5, tablet: 1, capsule: 1 };

const num = (value: number): string => String(roundNumberToDecimalPlaces(value, 2));

/** The nearest amount of the product that can be measured for the mg, at least one step: a dose is never rounded
 * away to nothing. */
export const nearestMeasurable = (
  mg: number,
  mgPerMeasure: number,
  measure: DoseMeasure,
  step = DOSE_STEP[measure]
): number => {
  return Math.max(step, roundNumberToDecimalPlaces(Math.round(mg / mgPerMeasure / step) * step, 3));
};

/** How far a measured dose lands from the mg aimed at: "3 capsules = 750 mg, 47 mg (7%) over 703 mg", "(less than 1%)"
 * where the percent rounds to 0; none when it is the same to 0.1 mg. */
export const doseRoundingNote = (amountText: string, deliveredMg: number, aimedMg: number): string | undefined => {
  const difference = roundNumberToDecimalPlaces(deliveredMg - aimedMg, 1);
  if (difference === 0) return undefined;
  const percent = Math.round((Math.abs(difference) / aimedMg) * 100);
  return `${amountText} = ${num(deliveredMg)} mg, ${num(Math.abs(difference))} mg (${
    percent === 0 ? 'less than 1' : percent
  }%) ${difference > 0 ? 'over' : 'under'} ${num(aimedMg)} mg`;
};
