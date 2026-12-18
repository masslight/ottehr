import type { VaccineFundingSource } from './vaccine-funding-source';

export interface ImmunizationOrderDetails {
  /** `id` is the vaccine's CVX code; an order placed before the CVX list keeps its Medication resource id. */
  medication: {
    id: string;
    name: string;
    catalogId?: string;
  };
  dose: string;
  units: string;
  orderedProvider: {
    id: string;
    name: string;
  };
  orderedDateTime: string;
  route?: string;
  location?: {
    name: string;
    code: string;
  };
  instructions?: string;
  associatedDx?: {
    resourceId: string;
    display: string;
  };
  manufacturer?: string;
}

export interface ImmunizationEmergencyContact {
  relationship: string;
  fullName: string;
  mobile: string;
}

export interface ImmunizationOrderAdministrationDetails {
  lot: string;
  expDate: string;
  /** The manufacturer's MVX code; its name is the order's `details.manufacturer`. */
  mvx: string;
  /** The vaccine's CVX code. The server records it from the order's vaccine, so no request carries it. */
  cvx: string;
  cptCodes?: { code: string; display: string }[];
  ndc: string;
  administeredProvider: {
    id: string;
    name: string;
  };
  administeredDateTime: string;
  visGiven?: boolean;
  visGivenDate?: string;
  emergencyContact?: ImmunizationEmergencyContact;
}

export interface ImmunizationOrder {
  id: string;
  status: string;
  reason?: string;
  details: ImmunizationOrderDetails;
  administrationDetails?: ImmunizationOrderAdministrationDetails;
  encounterId: string;
}

export type InputImmunizationOrderDetails = Omit<ImmunizationOrderDetails, 'orderedDateTime'>;

// Administration fields that can be entered at order time, before administration
export type InputImmunizationOrderAdministrationDetails = Partial<
  Omit<ImmunizationOrderAdministrationDetails, 'administeredProvider' | 'emergencyContact' | 'cvx'>
>;

export interface CreateUpdateImmunizationOrderRequest {
  orderId?: string;
  encounterId: string;
  details: InputImmunizationOrderDetails;
  administrationDetails?: InputImmunizationOrderAdministrationDetails;
}

export interface CreateUpdateImmunizationOrderResponse {
  orderId: string;
}

export interface GetImmunizationOrdersRequest {
  orderId?: string;
  patientId?: string;
  encounterIds?: string[];
}

export interface GetImmunizationOrdersResponse {
  orders: ImmunizationOrder[];
}

export interface AdministerImmunizationOrderRequest {
  orderId: string;
  type: 'administered' | 'administered-partly' | 'administered-not';
  reason?: string;
  details: InputImmunizationOrderDetails;
  administrationDetails: Omit<ImmunizationOrderAdministrationDetails, 'administeredProvider' | 'cvx'>;
}

export type VaccineFundingSourceWarning =
  | { type: 'relabelled-lot'; lotNumber: string; takenAs: VaccineFundingSource; returnedAs: VaccineFundingSource }
  | {
      type: 'mixed-stock';
      lotNumber: string;
      returnedTo: VaccineFundingSource;
      heldAs: VaccineFundingSource;
      heldOnHand: number;
    };

export interface VaccineStockWarnings {
  fundingSourceWarnings?: VaccineFundingSourceWarning[];
  stockUpdateFailed?: true;
}

export interface AdministerImmunizationOrderResponse extends VaccineStockWarnings {
  orderId: string;
}

export interface CancelImmunizationOrderRequest {
  orderId: string;
}

export interface CancelImmunizationOrderResponse extends VaccineStockWarnings {
  retainedCptCodes: string[];
  billingReviewRequired: boolean;
}
