export interface ImmunizationOrderDetails {
  /** `id` is the vaccine's CVX code; an order placed before the CVX list keeps its Medication resource id. */
  medication: {
    id: string;
    name: string;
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

/** A CPT code billed with the administration; `billableUnits` is the claim quantity (90461 ×5), 1 when absent. */
export interface ImmunizationCptCode {
  code: string;
  display: string;
  billableUnits?: number;
}

export interface ImmunizationOrderAdministrationDetails {
  lot: string;
  expDate: string;
  /** The manufacturer's MVX code; its name is the order's `details.manufacturer`. */
  mvx: string;
  /** The vaccine's CVX code. The server records it from the order's vaccine, so no request carries it. */
  cvx: string;
  cptCodes?: ImmunizationCptCode[];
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

export interface CancelImmunizationOrderRequest {
  orderId: string;
}

export interface CancelImmunizationOrderResponse {
  retainedCptCodes: string[];
  billingReviewRequired: boolean;
}
