import { MedicationProductDetails } from 'utils/lib/types/api/erx-search.types';
import { QUANTITY_UNITS, QuantityUnit } from 'utils/lib/types/api/order-prescription.types';
import { PrescriptionQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { z } from 'zod';
import {
  compoundErrors,
  CompoundLine,
  compoundLineOf,
  compoundToOrder,
  nameTaken,
  numberOrUndefined,
  PRODUCT_NAME_TOO_LONG_MESSAGE,
  PRODUCT_NDC_MESSAGE,
  productDetailsOf,
} from '../../../in-person/components/erx/prescriptionLines';

/** The admin dialog's fields; numbers stay strings while typed. */
export interface PrescriptionQuickPickFormValues {
  name: string;
  ndc: string;
  medicationDescription: string;
  /** The picked product's RxCUI, dose form and ingredients, saved with it; none on a quick pick saved before them
   * until its product is picked again. */
  productDetails: MedicationProductDetails;
  /** A compound in place of the product, as the order form's compound rows hold it. */
  compound: CompoundLine | null;
  patientInstructions: string;
  quantityValue: string;
  quantityUnit: QuantityUnit | '';
  daysSupply: string;
  numberOfRefills: string;
  substitutionAllowed: boolean;
  noteToPharmacy: string;
  diagnosis: { code: string; display: string } | null;
  sourceLabel: string;
  sourceUrl: string;
}

export type PrescriptionQuickPickFormErrors = Partial<Record<keyof PrescriptionQuickPickFormValues, string>>;

const text = (value: number | undefined): string => (value === undefined ? '' : String(value));

export const emptyPrescriptionQuickPickForm = (): PrescriptionQuickPickFormValues => ({
  name: '',
  ndc: '',
  medicationDescription: '',
  productDetails: {},
  compound: null,
  patientInstructions: '',
  quantityValue: '',
  quantityUnit: '',
  daysSupply: '',
  numberOfRefills: '0',
  substitutionAllowed: true,
  noteToPharmacy: '',
  diagnosis: null,
  sourceLabel: '',
  sourceUrl: '',
});

export const prescriptionQuickPickFormValues = (
  quickPick: PrescriptionQuickPickData
): PrescriptionQuickPickFormValues => {
  const { source } = quickPick;
  return {
    ...emptyPrescriptionQuickPickForm(),
    name: quickPick.name,
    ndc: quickPick.ndc ?? '',
    medicationDescription: quickPick.medicationDescription ?? '',
    productDetails: productDetailsOf(quickPick),
    compound: quickPick.compound ? compoundLineOf(quickPick.compound) : null,
    patientInstructions: quickPick.patientInstructions ?? '',
    quantityValue: text(quickPick.quantityValue),
    quantityUnit: quickPick.quantityUnit ?? '',
    daysSupply: text(quickPick.daysSupply),
    numberOfRefills: text(quickPick.numberOfRefills ?? 0),
    substitutionAllowed: quickPick.substitutionAllowed ?? true,
    noteToPharmacy: quickPick.noteToPharmacy ?? '',
    diagnosis: quickPick.diagnosis ?? null,
    sourceLabel: source?.label ?? '',
    sourceUrl: source?.url ?? '',
  };
};

// The backend's limits (admin-create-quick-pick), checked on the typed strings with messages for the dialog.
const blank = (value: string): boolean => value.trim() === '';
const optionalNumber = (check: (n: number) => boolean, message: string): z.ZodType<string> =>
  z.string().refine((value) => blank(value) || (Number.isFinite(Number(value)) && check(Number(value))), message);
const positive = (label: string): z.ZodType<string> => optionalNumber((n) => n > 0, `${label} must be greater than 0`);
const wholeNumber = (label: string, min: number, max: number): z.ZodType<string> =>
  optionalNumber(
    (n) => Number.isInteger(n) && n >= min && n <= max,
    `${label} must be a whole number from ${min} to ${max}`
  );

const isHttpsUrl = (value: string): boolean => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

const FormSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required'),
    medicationDescription: z.string().max(105, PRODUCT_NAME_TOO_LONG_MESSAGE),
    ndc: z.string().refine((value) => blank(value) || /^\d{11}$/.test(value), PRODUCT_NDC_MESSAGE),
    compound: z.custom<CompoundLine | null>(),
    productDetails: z.custom<MedicationProductDetails>(),
    patientInstructions: z.string().trim().max(1000, 'Directions must be up to 1000 characters'),
    quantityValue: positive('Quantity'),
    quantityUnit: z.union([z.enum(QUANTITY_UNITS), z.literal('')]),
    daysSupply: wholeNumber('Days supply', 1, 999),
    numberOfRefills: z
      .string()
      .refine(
        (value) => !blank(value) && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 99,
        'Refills must be a whole number from 0 to 99'
      ),
    substitutionAllowed: z.boolean(),
    noteToPharmacy: z.string().trim().max(210, 'Note to pharmacy must be up to 210 characters'),
    sourceLabel: z.string().trim().max(200, 'Info must be up to 200 characters'),
    sourceUrl: z.string().refine((value) => blank(value) || isHttpsUrl(value.trim()), 'Link must be an https link'),
  })
  .superRefine((values, ctx) => {
    const issue = (path: keyof PrescriptionQuickPickFormValues, message: string): void =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (!blank(values.sourceUrl) && blank(values.sourceLabel)) issue('sourceLabel', 'Info is required with a link');
    // Every quick pick orders a product (one saved before this gets one when next edited), or a compound that could be
    // sent, as the order form checks it.
    const compoundError = values.compound && compoundErrors(values.compound)[0];
    if (compoundError) issue('compound', compoundError);
    if (!values.compound && blank(values.ndc)) issue('ndc', 'Pick a medication and strength');
  });

/** The quick pick the dialog saves, or the problems with each field. */
export const prescriptionQuickPickFromForm = (
  values: PrescriptionQuickPickFormValues,
  // The quick picks already saved, and the one being edited, for a name no other one has.
  saved: Pick<PrescriptionQuickPickData, 'id' | 'name'>[] = [],
  editingId?: string
):
  | { quickPick: Omit<PrescriptionQuickPickData, 'id'>; errors?: undefined }
  | { errors: PrescriptionQuickPickFormErrors } => {
  const result = FormSchema.safeParse(values);
  const nameError = nameTaken(values.name, saved, editingId)
    ? `A quick pick named "${values.name.trim()}" already exists`
    : undefined;
  if (!result.success || nameError) {
    const errors: PrescriptionQuickPickFormErrors = nameError ? { name: nameError } : {};
    for (const issue of result.success ? [] : result.error.issues) {
      const key = issue.path[0] as keyof PrescriptionQuickPickFormValues;
      errors[key] ??= issue.message;
    }
    return { errors };
  }
  const v = values;
  const quantityValue = numberOrUndefined(v.quantityValue);
  const daysSupply = numberOrUndefined(v.daysSupply);
  return {
    quickPick: {
      name: v.name.trim(),
      ...(v.compound
        ? { compound: compoundToOrder(v.compound) }
        : {
            ndc: v.ndc,
            medicationDescription: v.medicationDescription.trim(),
            ...productDetailsOf(v.productDetails),
          }),
      ...(v.patientInstructions.trim() ? { patientInstructions: v.patientInstructions.trim() } : {}),
      ...(quantityValue !== undefined ? { quantityValue } : {}),
      ...(v.quantityUnit ? { quantityUnit: v.quantityUnit } : {}),
      ...(daysSupply !== undefined ? { daysSupply } : {}),
      numberOfRefills: Number(v.numberOfRefills),
      // A compound has no substitution.
      ...(v.compound ? {} : { substitutionAllowed: v.substitutionAllowed }),
      ...(v.noteToPharmacy.trim() ? { noteToPharmacy: v.noteToPharmacy.trim() } : {}),
      ...(v.diagnosis ? { diagnosis: { code: v.diagnosis.code, display: v.diagnosis.display } } : {}),
      ...(v.sourceLabel.trim()
        ? { source: { label: v.sourceLabel.trim(), ...(v.sourceUrl.trim() ? { url: v.sourceUrl.trim() } : {}) } }
        : {}),
    },
  };
};
