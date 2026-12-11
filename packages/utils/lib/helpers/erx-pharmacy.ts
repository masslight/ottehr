import { ErxDirectoryPharmacy, ErxPharmacy } from '../types/api/erx-search.types';

/** Whether a prescription can be sent to a directory pharmacy: the order needs its NPI and phone. */
export const canBePrescribedTo = (row: ErxDirectoryPharmacy): row is ErxPharmacy => Boolean(row.npi && row.phone);

/** A directory pharmacy's address on one line, with a 5-digit zip. */
export const formatPharmacyAddress = (row: ErxDirectoryPharmacy): string =>
  `${[row.address1, row.address2].filter(Boolean).join(' ')}, ${row.city}, ${row.state} ${row.zipCode.substring(0, 5)}`;
