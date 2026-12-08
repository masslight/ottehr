import { useEffect, useMemo, useState } from 'react';
import {
  findCvxVaccine,
  findNdcVaccineProduct,
  getMvxManufacturer,
} from 'utils/lib/types/data/immunization/vaccine-lookup';
import { ImmunizationFormValues, pickManufacturer } from '../components/immunizationForm';

/** How long typing has to pause before the NDC is looked up. */
export const TYPED_NDC_LOOKUP_DELAY_MS = 600;

interface UseTypedNdcLookupProps {
  values: ImmunizationFormValues;
  onChange: (next: ImmunizationFormValues) => void;
  readOnly: boolean;
  /** The CVX code of the ordered immunization, which the box is compared with. None: nothing to compare with. */
  orderedCvx: string | undefined;
}

interface TypedNdcLookup {
  /** The NDC blank reports what the user types here. An NDC that got into the form any other way is not looked up. */
  onNdcTyped: (ndc: string | undefined) => void;
  /** The warning for a box of another vaccine than the ordered one. It never blocks. */
  ndcMismatch: string | undefined;
}

/**
 * Looks an NDC typed on the immunization form up in the CDC NDC crosswalk once typing pauses. The box's manufacturer
 * fills the Manufacturer when it is empty or an earlier lookup filled it, never one picked by hand. A box of another
 * vaccine than the ordered one is a warning. An NDC the crosswalk does not have does nothing.
 *
 * Only an NDC typed in the blank is looked up: one that came with a saved order or a quick pick is not, and neither
 * would one filled by picking a lot from stock, since that NDC came from a received box.
 */
export const useTypedNdcLookup = ({
  values,
  onChange,
  readOnly,
  orderedCvx,
}: UseTypedNdcLookupProps): TypedNdcLookup => {
  const { details, administrationDetails } = values;
  const [typedNdc, setTypedNdc] = useState('');
  const [settledNdc, setSettledNdc] = useState('');
  const [lookupMvx, setLookupMvx] = useState<string>();

  // What was typed, while it is still the form's NDC.
  const ndc = !readOnly && typedNdc.trim() && typedNdc === administrationDetails.ndc ? typedNdc.trim() : '';
  useEffect(() => {
    if (!ndc) {
      setSettledNdc('');
      return;
    }
    const timer = setTimeout(() => setSettledNdc(ndc), TYPED_NDC_LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ndc]);

  const product = useMemo(
    () => (settledNdc && settledNdc === ndc ? findNdcVaccineProduct(settledNdc) : undefined),
    [settledNdc, ndc]
  );

  useEffect(() => {
    // A box whose manufacturer is not in the manufacturers list fills nothing.
    const manufacturer = getMvxManufacturer(product?.mvx);
    if (!manufacturer || manufacturer.mvx === administrationDetails.mvx) return;
    const picked = administrationDetails.mvx?.trim() || details.manufacturer?.trim();
    const filledByLookup = lookupMvx !== undefined && administrationDetails.mvx === lookupMvx;
    if (picked && !filledByLookup) return;
    setLookupMvx(manufacturer.mvx);
    onChange(pickManufacturer(values, manufacturer.mvx));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new lookup result fills; the form is read fresh then
  }, [product]);

  const ndcMismatch =
    product && orderedCvx && product.cvx !== orderedCvx
      ? `NDC ${product.saleNdc} is ${findCvxVaccine(product.cvx)?.name ?? product.name}, not ${
          details.medication?.name ?? 'this vaccine'
        }. Check the box.`
      : undefined;

  return { onNdcTyped: (typed) => setTypedNdc(typed ?? ''), ndcMismatch };
};
