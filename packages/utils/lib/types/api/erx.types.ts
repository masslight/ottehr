import z from 'zod';
import { PRESCRIPTION_ROUTES } from '../../helpers/medications/prescription-suggestions';
import { PrescribedMedicationDTO } from './chart-data/chart-data.types';

export const GetErxOrdersInputSchema = z.object({
  encounterIds: z.array(z.string()),
});

export type GetErxOrdersInput = z.infer<typeof GetErxOrdersInputSchema>;

export interface GetErxOrdersResponse {
  orders: PrescribedMedicationDTO[];
}

const PrescriptionStepSchema = z.object({ dose: z.string(), frequency: z.string(), durationDays: z.string() });

/** The order form's blanks behind a prescription's directions, sent as the order's `metadata`: the eRx service keeps
 * it on the MedicationRequest (never sent to the pharmacy) so a later re-fill starts from the blanks, not only the sig.
 * Sent only while the directions are what the blanks wrote; read back as untrusted, so anything not of this shape
 * counts as none. */
export const PrescriptionOrderMetadataSchema = z.object({
  version: z.literal(1),
  /** The product's structured details the blanks were read with: they give the dose unit and the dispense. */
  product: z
    .object({
      rxcui: z.string().optional(),
      doseForm: z.string().optional(),
      ingredients: z
        .array(
          z.object({ name: z.string(), amount: z.number(), unit: z.string(), per: z.number(), perUnit: z.string() })
        )
        .optional(),
    })
    .optional(),
  route: z.enum(PRESCRIPTION_ROUTES).or(z.literal('')),
  dose: z.string(),
  frequency: z.string(),
  durationDays: z.string(),
  /** The "then" steps of a taper. */
  steps: z.array(PrescriptionStepSchema).optional(),
  instructions: z.string().optional(),
});

export type PrescriptionOrderMetadata = z.infer<typeof PrescriptionOrderMetadataSchema>;
