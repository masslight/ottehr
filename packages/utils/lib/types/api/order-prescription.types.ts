import type { PrescriptionOrderMetadata } from './erx.types';

// NCPDP QuantityUnitOfMeasure preferred terms accepted by the order prescription endpoint
export const QUANTITY_UNITS = [
  'Applicator',
  'Blister',
  'Caplet',
  'Capsule',
  'Each',
  'Film',
  'Gram',
  'Gum',
  'Implant',
  'Inhaler',
  'Insert',
  'International Unit',
  'Kit',
  'Lancet',
  'Lozenge',
  'Microgram',
  'Milligram',
  'Milliliter',
  'Nebule',
  'Packet',
  'Pad',
  'Patch',
  'Pen Needle',
  'Pre-filled Pen Syringe',
  'Ring',
  'Sponge',
  'Stick',
  'Strip',
  'Suppository',
  'Swab',
  'Syringe',
  'Tablet',
  'Troche',
  'Unspecified',
  'Vial',
  'Wafer',
] as const;

export type QuantityUnit = (typeof QUANTITY_UNITS)[number];

// NCPDP Compound Dosage Form preferred terms the order prescription endpoint accepts (it maps them to codes)
export const COMPOUND_DOSAGE_FORMS = [
  'Capsule',
  'Chewable Tablet',
  'Cream',
  'Disintegrating Tablet',
  'Elixir',
  'Emulsion',
  'Enema',
  'Film',
  'Foam',
  'Gel',
  'Implantable Pellet',
  'Injectable',
  'Injectable Solution',
  'Intravenous Solution',
  'Irrigant',
  'Liposomal Injection',
  'Lipstick',
  'Liquid',
  'Lollipop',
  'Lotion',
  'Lozenge',
  'Lyophilized Powder for Injectable Solution',
  'Mouthwash',
  'Nasal Spray',
  'Oil',
  'Ointment',
  'Ophthalmic Solution',
  'Ophthalmic Suspension',
  'Otic Suspension',
  'Pad',
  'Paste',
  'Pellet',
  'Plaster',
  'Powder',
  'Shampoo',
  'Solution',
  'Spray',
  'Strip',
  'Suppository',
  'Suspension',
  'Sustained Release Capsule',
  'Syrup',
  'Tablet',
  'Tablet Triturate',
  'Tincture',
  'Troche',
  'Unspecified',
  'Urethral Gel',
  'Wash',
] as const;

export type CompoundDosageForm = (typeof COMPOUND_DOSAGE_FORMS)[number];

// The strengths a compound ingredient can have in the finished product
export const COMPOUND_STRENGTH_UNITS = ['%', 'mg/mL', 'mg/g', 'mg each'] as const;

export type CompoundStrengthUnit = (typeof COMPOUND_STRENGTH_UNITS)[number];

/** One ingredient of a compound as the provider enters it (and a quick pick saves it): a product picked from the
 * medication search (with its NDC), or one typed in. Exactly one of amount, strength and base. The order converts it
 * to an amount (`CompoundOrderIngredient`). */
export interface CompoundIngredientInput {
  description: string;
  ndc?: string;
  rxcui?: string;
  /** RxNorm's term type of the RxCUI (`MedicationProductDetails`), for sending it as the ingredient's RxNorm code. */
  tty?: string;
  /** The picked product's DEA schedule (`MedicationProductDetails`), so a quick pick's controlled ingredient stays so. */
  schedule?: number;
  /** Set on a typed-in ingredient (no NDC): the prescriber confirmed it is not a controlled substance. */
  typedNotControlled?: true;
  /** How much of it goes in: 6 Gram. */
  amount?: { value: number; unit: QuantityUnit };
  /** Its strength in the finished product: 10 %, 2 mg/mL, 75 mg each. */
  strength?: { value: number; unit: CompoundStrengthUnit };
  /** The base that fills the compound up to the dispensed quantity; at most one per compound. */
  base?: true;
  /** The strength a pharmacy sent with it (in a refill or change request), sent back as is. */
  sentStrength?: CompoundOrderIngredient['strength'];
}

/** A compound the pharmacy mixes, as entered: its name (up to 105 characters), dosage form and ingredients. The
 * dosage form is absent only on a quick pick saved before it was asked for. */
export interface CompoundInput {
  description: string;
  dosageForm?: CompoundDosageForm;
  ingredients: CompoundIngredientInput[];
}

/** One ingredient as the order prescription endpoint takes it: how much of it goes in, plus its strength when the
 * provider entered one. Strength names are NCPDP terms ("Percentage", "mg/ml", "Milligram"). */
export interface CompoundOrderIngredient {
  description: string;
  ndc?: string;
  /** The ingredient's product codes, sent with its NDC (at most 5). */
  productCodes?: ProductCode[];
  strength?: { value?: string; form?: string; unit?: string };
  quantityValue: number;
  quantityUnit: QuantityUnit;
}

/** A compound as the order prescription endpoint takes it; its name goes in `medicationDescription`. */
export interface CompoundOrder {
  dosageForm: CompoundDosageForm;
  ingredients: CompoundOrderIngredient[];
}

/** The patient's height and weight sent with an order or an approval, each with the date measured (YYYY-MM-DD). */
export interface PrescriptionVitals {
  height?: { value: number; unit: 'cm'; measuredDate: string };
  weight?: { value: number; unit: 'kg'; measuredDate: string };
}

/** One of the patient's allergies sent with an order, an answer to a request or a cancel; an empty list would say
 * NoKnownAllergies. A code goes with its qualifier: Ottehr sends neither. */
export interface PrescriptionAllergy {
  name: string;
  adverseEvent: 'Allergy to substance' | 'Drug allergy' | 'Food allergy' | 'Drug intolerance' | 'Food intolerance';
  source: 'Patient' | 'Clinician' | 'Other';
}

interface OrderPrescriptionCommonInput {
  medicationDescription: string;
  substitutionAllowed: boolean;
  patientId: string;
  practitionerId: string;
  encounterId: string;
  quantityValue: number;
  quantityUnit: QuantityUnit;
  daysSupply?: number;
  numberOfRefills: number;
  patientInstructions: string;
  noteToPharmacy?: string;
  /** The pharmacy's NCPDP ID: the eRx service sends its name, address and phone as the Surescripts directory has them. */
  pharmacyId: string;
  diagnosisCode?: string;
  diagnosisDescription?: string;
  vitals?: PrescriptionVitals;
  allergies?: PrescriptionAllergy[];
}

/** A prescription for one product. */
export const PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE = { SCD: 'SCD', SBD: 'SBD', GPCK: 'GPK', BPCK: 'BPK' } as const;

export interface ProductCode {
  code: string;
  qualifier: (typeof PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE)[keyof typeof PRODUCT_QUALIFIER_BY_RXNORM_TERM_TYPE];
}

export interface OrderProductPrescriptionInput extends OrderPrescriptionCommonInput {
  ndc: string;
  productCodes?: ProductCode[];
  compound?: never;
  /** The blanks the directions were written from, kept on the prescription for a re-fill (at most 10000 characters as
   * JSON); none when the directions were typed. A compound's are always typed. */
  metadata?: PrescriptionOrderMetadata;
}

/** A prescription for a compound, named by `medicationDescription`: the quantity is the finished compound's, and
 * there is no substitution. */
export interface OrderCompoundPrescriptionInput extends OrderPrescriptionCommonInput {
  ndc?: never;
  substitutionAllowed: false;
  compound: CompoundOrder;
  metadata?: never;
}

export type OrderPrescriptionInput = OrderProductPrescriptionInput | OrderCompoundPrescriptionInput;

export interface OrderPrescriptionOutput {
  medicationRequestId: string;
  messageId: string;
  status: { code?: string; description?: string };
}

// The cancellation reasons the cancel prescription endpoint accepts
export const CANCEL_PRESCRIPTION_REASONS = [
  'Allergic reaction',
  'Prescription/Therapy change',
  'Prescription/Therapy completed',
  'Duplicate order (different pharmacy)',
  'Duplicate order (same pharmacy)',
  'Sent in error',
  'Interaction, intolerance, or contraindication',
  'Patient request',
  'Transition of care has occurred',
] as const;

export type CancelPrescriptionReason = (typeof CANCEL_PRESCRIPTION_REASONS)[number];

export interface CancelPrescriptionInput {
  medicationRequestId: string;
  practitionerId: string;
  reason: CancelPrescriptionReason;
  allergies?: PrescriptionAllergy[];
}

export interface CancelPrescriptionOutput {
  medicationRequestId: string;
  messageId: string;
  status: { code?: string; description?: string };
}
