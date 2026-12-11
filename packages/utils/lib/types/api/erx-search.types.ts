/** One pharmacy in the Surescripts directory, as the eRx service's pharmacy search returns it: only pharmacies
 * that take new prescriptions. */
export interface ErxDirectoryPharmacy {
  ncpdpId: string;
  npi?: string;
  name: string;
  storeNumber?: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  zipCode: string;
  phone?: string;
  fax?: string;
  specialties: string[];
}

/** A directory pharmacy a prescription can be sent to: it has an NPI and a phone. */
export type ErxPharmacy = ErxDirectoryPharmacy & { npi: string; phone: string };

/** The directory search. */
export interface ErxDirectoryQuery {
  /** Free text: every word must be in the pharmacy's name, street, city, state or zip, or nearly (a typo) */
  query?: string;
  /** Five digits. Not a filter: the pharmacies nearest the zip come first */
  nearZipCode?: string;
  ncpdpId?: string;
}
