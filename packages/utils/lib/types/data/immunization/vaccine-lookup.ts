import { MVX_MANUFACTURERS } from './mvx-manufacturers.generated';
import { MvxManufacturer } from './vaccine-codes';

/** The manufacturer in the list with this MVX code. */
export const getMvxManufacturer = (mvx: string | undefined): MvxManufacturer | undefined =>
  mvx ? MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === mvx) : undefined;
