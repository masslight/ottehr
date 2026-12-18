import { useEffect, useRef, useState } from 'react';
import { ImmunizationOrder, InputImmunizationOrderDetails } from 'utils/lib/types/data/immunization/types';
import type { NdcVaccineLookupResult } from 'utils/lib/types/data/immunization/vaccine-codes';
import {
  compareNdcVaccine,
  findCvxVaccine,
  getMvxManufacturer,
  identifyNdcVaccine,
  ndcVaccineName,
} from 'utils/lib/types/data/immunization/vaccine-lookup';
import { ImmunizationFormValues, pickManufacturer } from '../components/immunizationForm';

export const TYPED_NDC_LOOKUP_DELAY_MS = 600;

type TypedNdc = NonNullable<ImmunizationFormValues['typedNdc']>;

interface TypedNdcLookup {
  ndcMismatch: string | undefined;
  typeNdc: (ndc: string) => void;
  pickVaccine: (medication: InputImmunizationOrderDetails['medication']) => void;
  pickManufacturerByHand: (mvx: string | undefined) => void;
}

const expectedCvxOf = (
  values: ImmunizationFormValues,
  savedOrder: ImmunizationOrder | undefined
): string | undefined => {
  const medication = values.details.medication;
  const listed = findCvxVaccine(medication?.id)?.cvx;
  if (listed || !medication || medication.id !== savedOrder?.details.medication.id) return listed;
  return savedOrder.administrationDetails?.cvx || undefined;
};

const hasManufacturer = (values: ImmunizationFormValues): boolean =>
  Boolean(values.administrationDetails.mvx?.trim() || values.details.manufacturer?.trim());

const fillManufacturer = (
  values: ImmunizationFormValues,
  vaccine: NdcVaccineLookupResult | undefined,
  expectedCvx: string | undefined
): ImmunizationFormValues | undefined => {
  const manufacturer =
    vaccine && compareNdcVaccine(vaccine, expectedCvx) === 'match' && getMvxManufacturer(vaccine.mvx);
  const fillable =
    values.manufacturerSource === 'ndc' || (values.manufacturerSource === undefined && !hasManufacturer(values));
  if (!manufacturer || !fillable || values.administrationDetails.mvx === manufacturer.mvx) return undefined;
  return { ...pickManufacturer(values, manufacturer.mvx), manufacturerSource: 'ndc' };
};

export const useTypedNdcLookup = (
  values: ImmunizationFormValues,
  onChange: (next: ImmunizationFormValues) => void,
  readOnly: boolean,
  savedOrder: ImmunizationOrder | undefined
): TypedNdcLookup => {
  const expectedCvx = expectedCvxOf(values, savedOrder);
  const [identified, setIdentified] = useState<{ typed: TypedNdc; vaccine: NdcVaccineLookupResult | undefined }>();
  const [revoked, setRevoked] = useState<TypedNdc>();
  const typed =
    !readOnly &&
    values.typedNdc &&
    values.typedNdc !== revoked &&
    values.typedNdc.ndc === values.administrationDetails.ndc
      ? values.typedNdc
      : undefined;
  const vaccine = identified && identified.typed === typed ? identified.vaccine : undefined;
  const latest = useRef({ values, onChange, expectedCvx });
  latest.current = { values, onChange, expectedCvx };

  useEffect(() => {
    if (readOnly) setRevoked(values.typedNdc);
  }, [readOnly, values.typedNdc]);

  useEffect(() => {
    if (!typed?.ndc.trim()) return;
    const timer = setTimeout(() => {
      const identifiedVaccine = identifyNdcVaccine(typed.ndc);
      setIdentified({ typed, vaccine: identifiedVaccine });
      const now = latest.current;
      const filled = fillManufacturer(now.values, identifiedVaccine, now.expectedCvx);
      if (filled) now.onChange(filled);
    }, TYPED_NDC_LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const packageName = vaccine && ndcVaccineName(vaccine);
  const ndcMismatch =
    vaccine && compareNdcVaccine(vaccine, expectedCvx) === 'mismatch'
      ? `NDC ${vaccine.displayNdc} is ${packageName}, not ${values.details.medication?.name}. Check the box.`
      : undefined;

  const typeNdc = (ndc: string): void => {
    const next: ImmunizationFormValues = {
      ...values,
      typedNdc: { ndc },
      administrationDetails: { ...values.administrationDetails, ndc },
    };
    if (!ndc.trim() && values.manufacturerSource === 'ndc') {
      onChange({ ...pickManufacturer(next, undefined), manufacturerSource: undefined });
    } else if (values.manufacturerSource === 'hand' && !hasManufacturer(values)) {
      onChange({ ...next, manufacturerSource: undefined });
    } else {
      onChange(next);
    }
  };

  const pickVaccine = (medication: InputImmunizationOrderDetails['medication']): void => {
    const next = { ...values, details: { ...values.details, medication } };
    onChange(fillManufacturer(next, vaccine, expectedCvxOf(next, savedOrder)) ?? next);
  };

  const pickManufacturerByHand = (mvx: string | undefined): void =>
    onChange({ ...pickManufacturer(values, mvx), manufacturerSource: 'hand' });

  return { ndcMismatch, typeNdc, pickVaccine, pickManufacturerByHand };
};
