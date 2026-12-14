import { CVX_VACCINES } from './cvx-vaccines.generated';
import { MVX_MANUFACTURERS } from './mvx-manufacturers.generated';
import type { CvxVaccine, MvxManufacturer } from './vaccine-codes';

export const findCvxVaccine = (cvx: string | undefined): CvxVaccine | undefined =>
  cvx ? CVX_VACCINES.find((vaccine) => vaccine.cvx === cvx) : undefined;

export const getMvxManufacturer = (mvx: string | undefined): MvxManufacturer | undefined =>
  mvx ? MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === mvx) : undefined;
