import {
  Box,
  Button,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormHelperText,
  GridLegacy as Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import Oystehr from '@oystehr/sdk';
import { useQuery } from '@tanstack/react-query';
import type { ServiceCategoryConfig } from 'config-types/config/booking';
import { VisitType } from 'config-types/config/booking';
import { Location, Patient, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { lengthRefusalWarning } from 'src/features/provider-schedule/addVisit/lengthRefusalWarning';
import {
  CheckBeforeBooking,
  ScheduleBookingSummary,
} from 'src/features/provider-schedule/addVisit/ScheduleBookingSummary';
import { useScheduleBooking } from 'src/features/provider-schedule/addVisit/useScheduleBooking';
import { LengthStepper } from 'src/features/provider-schedule/components/LengthStepper';
import type { FollowupPrefill } from 'src/features/visits/shared/components/patient/followupPrefill';
import { useCopyChartDataToFollowup } from 'src/features/visits/shared/components/patient/useCopyChartDataToFollowup';
import { AddVisitPatientInformationCard } from 'src/features/visits/shared/components/staff-add-visit/AddVisitPatientInformationCard';
import { fhirPatientToAddVisitInfo } from 'src/features/visits/shared/components/staff-add-visit/fhirPatientToAddVisitInfo';
import { OpenPatientProfileButton } from 'src/features/visits/shared/components/staff-add-visit/OpenPatientProfileButton';
import { PatientCandidateRadioGroup } from 'src/features/visits/shared/components/staff-add-visit/PatientCandidateRadioGroup';
import { useReasonForVisitOptions } from 'src/features/visits/shared/hooks/useReasonForVisitOptions';
import { serviceCategorySupportsContext } from 'utils/lib/config-helpers/booking';
import { DEFAULT_APPOINTMENT_LENGTH_MINUTES, SERVICE_CATEGORY_SYSTEM, SLUG_SYSTEM } from 'utils/lib/fhir/constants';
import { SCHEDULED_FOLLOWUP_OTHER_REASON, SCHEDULED_FOLLOWUP_REASONS } from 'utils/lib/fhir/encounter';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getPhoneNumberDigits } from 'utils/lib/helpers/helpers';
import { BOOKING_CONFIG } from 'utils/lib/ottehr-config/booking';
import { DuplicatePatientCandidate } from 'utils/lib/types/api/check-duplicate-patients.types';
import {
  CopyableFollowupField,
  CreateAppointmentInputParams,
  CreateSlotParams,
  FollowUpOptions,
} from 'utils/lib/types/api/prebook-create-appointment/prebook-create-appointment.types';
import { ScheduleType, ServiceMode, ServiceVisitType } from 'utils/lib/types/common';
import { GetScheduleRequestParams, GetScheduleResponse } from 'utils/lib/types/data/get-schedule.types';
import { PatientInfo } from 'utils/lib/types/data/telemed/appointments/create-appointment.types';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { getAppointmentDurationFromSlot, getSlotAtLocationId, getTimezone } from 'utils/lib/utils/scheduleUtils';
import {
  checkDuplicatePatients,
  createAppointment,
  createPatient,
  createSlot,
  getLocations,
  listServiceCategories,
} from '../api/api';
import BookableSelect, { BookableMode, BookableTarget } from '../components/BookableSelect';
import CustomBreadcrumbs from '../components/CustomBreadcrumbs';
import { AppDialog } from '../components/dialogs/AppDialog';
import SlotPicker from '../components/SlotPicker';
import { MAXIMUM_CHARACTER_LIMIT } from '../constants';
import { dataTestIds } from '../constants/data-test-ids';
import { useApiClients } from '../hooks/useAppClients';
import PageContainer from '../layout/PageContainer';
import { getCandidateBlockedReason } from './duplicatePatientCandidates';

type SlotLoadingState =
  | { status: 'initial'; input: undefined }
  | { status: 'loading'; input: undefined }
  | { status: 'loaded'; input: string };

export type AddVisitFormState =
  | 'existingPatientSelected'
  | 'manuallyEnterPatientDetails'
  | 'initialPatientSearch'
  | 'displayPatientSearch';

export interface AddVisitErrorState {
  submit?: boolean;
  visitType?: boolean;
  serviceCategory?: boolean;
  location?: boolean;
  firstName?: boolean;
  lastName?: boolean;
  phone?: boolean;
  dateOfBirth?: boolean;
  sexAtBirth?: boolean;
  reasonForVisit?: boolean;
  otherReason?: boolean;
  search?: boolean;
  searchEntry?: boolean;
}

export type AddVisitPatientInfo = Pick<
  PatientInfo,
  'id' | 'newPatient' | 'firstName' | 'middleName' | 'lastName' | 'dateOfBirth' | 'sex' | 'phoneNumber'
>;
export interface LocationWithWalkinSchedule extends Location {
  walkinSchedule: Schedule | undefined;
}

const defaultServiceCategory =
  BOOKING_CONFIG.serviceCategories.length === 1 ? BOOKING_CONFIG.serviceCategories[0]?.category.code : '';

// Maps each visit type to the (mode, visit-context) pair we use to filter the
// service-category dropdown via serviceCategorySupportsContext. The patient-
// side picker uses the same helper, so a category that shows on patient flows
// for (in-person, prebook) will show in the EHR Add Visit form for the same
// visit type, keeping staff and patient views in sync.
//
// PostTelemed deliberately leaves `visitCtx` undefined. It's an in-person
// follow-up to a virtual visit — neither 'prebook' nor 'walk-in' cleanly
// applies, and a strict prebook filter would silently exclude walk-in-only
// categories that staff still need to reach in this back-conversion flow.
// Mode is still enforced (always in-person).
const visitTypeContext: Record<VisitType, { mode: ServiceMode; visitCtx: ServiceVisitType | undefined }> = {
  [VisitType.InPersonWalkIn]: { mode: ServiceMode['in-person'], visitCtx: ServiceVisitType['walk-in'] },
  [VisitType.InPersonPreBook]: { mode: ServiceMode['in-person'], visitCtx: ServiceVisitType.prebook },
  [VisitType.InPersonPostTelemed]: { mode: ServiceMode['in-person'], visitCtx: undefined },
  [VisitType.VirtualOnDemand]: { mode: ServiceMode.virtual, visitCtx: ServiceVisitType['walk-in'] },
  [VisitType.VirtualScheduled]: { mode: ServiceMode.virtual, visitCtx: ServiceVisitType.prebook },
};

export const getPostAppointmentSnackbar = ({
  hasClientCopyFailures,
  isScheduledFollowUp,
  copyAttempted,
}: {
  hasClientCopyFailures: boolean;
  isScheduledFollowUp: boolean;
  copyAttempted: boolean;
}): { message: string; variant: 'warning' | 'success' } => {
  if (hasClientCopyFailures) {
    return {
      message: "Visit created, but some fields couldn't be copied from the previous visit.",
      variant: 'warning',
    };
  }
  if (isScheduledFollowUp && copyAttempted) {
    return { message: 'Visit added; notes copied from the previous visit.', variant: 'success' };
  }
  return { message: 'Visit added successfully', variant: 'success' };
};

interface AddPatientProps {
  // creates only the patient, without visit fields
  patientOnly?: boolean;
}

export default function AddPatient({ patientOnly = false }: AddPatientProps): JSX.Element {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const patientIdFromUrl = searchParams.get('patientId') ?? undefined;
  const followUpState = location.state as
    | {
        followUpOptions?: FollowUpOptions;
        parentLocation?: LocationWithWalkinSchedule;
        patientId?: string;
        patientInfo?: AddVisitPatientInfo;
        clientCopyFields?: CopyableFollowupField[];
        prefill?: FollowupPrefill;
      }
    | undefined;
  const followUpOptions = followUpState?.followUpOptions;
  const isScheduledFollowUp = !!followUpOptions?.parentEncounterId;
  // A time picked on the Schedule page: kept even when it isn't an open time (req 41).
  const scheduleBooking = useScheduleBooking();
  const [scheduleConfirm, setScheduleConfirm] = useState<string[] | undefined>();

  // selectedBookable is the canonical "what was picked" state — Location,
  // Group, or PR-direct Schedule. For follow-ups we seed it from the parent
  // location so existing flows behave unchanged.
  const [selectedBookable, setSelectedBookable] = useState<BookableTarget | undefined>(() => {
    const parent = followUpState?.parentLocation;
    const parentSlug = parent?.identifier?.find((i) => i.system === SLUG_SYSTEM)?.value;
    if (!parent || !parent.id || !parentSlug) return undefined;
    return {
      resourceType: 'Location',
      id: parent.id,
      slug: parentSlug,
      name: parent.name ?? 'Location',
      walkinSchedule: parent.walkinSchedule,
      rawLocation: parent,
    };
  });
  const [birthDate, setBirthDate] = useState<DateTime | null>(
    followUpState?.patientInfo?.dateOfBirth ? DateTime.fromISO(followUpState.patientInfo.dateOfBirth) : null
  );
  const [patientInfo, setPatientInfo] = useState<AddVisitPatientInfo | undefined>(
    followUpState?.patientInfo || undefined
  );
  const [reasonForVisit, setReasonForVisit] = useState<string>('');
  // Scheduled follow-ups pick a reason from SCHEDULED_FOLLOWUP_REASONS; "Other" reveals this free text.
  const [otherReason, setOtherReason] = useState<string>('');
  const [reasonForVisitAdditional, setReasonForVisitAdditional] = useState<string>('');
  // Follow-ups open with the parent visit's type and service already selected; both
  // controls stay enabled so the provider can change either before submitting.
  const [visitType, setVisitType] = useState<VisitType | undefined>(
    followUpState?.prefill?.visitType ?? (scheduleBooking ? VisitType.InPersonPreBook : undefined)
  );
  const [serviceCategory, setServiceCategory] = useState<string>(
    followUpState?.prefill?.serviceCategoryCode ?? defaultServiceCategory
  );
  const [slot, setSlot] = useState<Slot | undefined>();
  const [showPastSlots, setShowPastSlots] = useState(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [errors, setErrors] = useState<AddVisitErrorState>({
    submit: false,
    visitType: false,
    serviceCategory: false,
    location: false,
    firstName: false,
    lastName: false,
    phone: false,
    dateOfBirth: false,
    sexAtBirth: false,
    reasonForVisit: false,
    search: false,
    searchEntry: false,
  });
  const [loadingSlotState, setLoadingSlotState] = useState<SlotLoadingState>({ status: 'initial', input: undefined });
  const [locationWithSlotData, setLocationWithSlotData] = useState<GetScheduleResponse | undefined>(undefined);
  const [validDate, setValidDate] = useState<boolean>(true);
  const [selectSlotDialogOpen, setSelectSlotDialogOpen] = useState<boolean>(false);
  const [validReasonForVisit, setValidReasonForVisit] = useState<boolean>(true);
  const [duplicatePatients, setDuplicatePatients] = useState<DuplicatePatientCandidate[]>([]);
  const [selectedDuplicateId, setSelectedDuplicateId] = useState<string>('');
  const selectedDuplicate = duplicatePatients.find((c) => c.patientId === selectedDuplicateId);
  // Set by the first "Use Existing Patient" click; the missing-selection error shows only from then on.
  const [useExistingAttempted, setUseExistingAttempted] = useState(false);
  const getCandidateBlock = (candidate: DuplicatePatientCandidate): string | undefined =>
    patientOnly ? undefined : getCandidateBlockedReason(candidate);
  const candidateToPatientInfo = (candidate: DuplicatePatientCandidate): AddVisitPatientInfo => ({
    id: candidate.patientId,
    newPatient: false,
    firstName: candidate.firstName,
    middleName: candidate.middleName,
    lastName: candidate.lastName,
    dateOfBirth: candidate.dateOfBirth,
    sex: candidate.sex as AddVisitPatientInfo['sex'],
    phoneNumber: candidate.phone?.status === 'verified' ? getPhoneNumberDigits(candidate.phone.phone) : undefined,
  });
  const [showFields, setShowFields] = useState<AddVisitFormState>(
    isScheduledFollowUp || !!patientIdFromUrl ? 'existingPatientSelected' : 'initialPatientSearch'
  );

  useEffect(() => {
    setReasonForVisit('');
    setOtherReason('');
    setReasonForVisitAdditional('');
  }, [serviceCategory]);
  // Staff can change the visit's length (L2). Picking a service goes back to its Duration, unless the length
  // came from the Schedule page's booking card.
  const cardLength = scheduleBooking?.lengthMinutes;
  const [lengthOverride, setLengthOverride] = useState<number | undefined>(cardLength);
  useEffect(() => setLengthOverride(cardLength), [serviceCategory, cardLength]);

  // Scheduled follow-ups use a fixed follow-up-reason list instead of the service-category reasons.
  // The per-service path goes through the shared hook so admin-managed FHIR categories surface their
  // configured RFV options. The hook is called unconditionally (rules of hooks); it short-circuits
  // internally when the code is in BOOKING_CONFIG or absent.
  const serviceCategoryRfvOptions = useReasonForVisitOptions(serviceCategory ?? '');
  const reasonForVisitOptions = isScheduledFollowUp
    ? SCHEDULED_FOLLOWUP_REASONS.map((reason) => ({ value: reason, label: reason }))
    : serviceCategoryRfvOptions;
  const isOtherFollowUpReason = isScheduledFollowUp && reasonForVisit === SCHEDULED_FOLLOWUP_OTHER_REASON;
  const shouldShowReasonForVisitFields = useMemo(() => {
    return showFields !== 'initialPatientSearch' && reasonForVisitOptions.length > 0;
  }, [showFields, reasonForVisitOptions.length]);
  // general variables
  const navigate = useNavigate();
  const { oystehr, oystehrZambda } = useApiClients();

  const { data: patientFromUrl } = useQuery({
    queryKey: ['add-visit-patient-prefill', patientIdFromUrl],
    queryFn: () => oystehr!.fhir.get<Patient>({ resourceType: 'Patient', id: patientIdFromUrl! }),
    enabled: !!oystehr && !!patientIdFromUrl,
  });

  useEffect(() => {
    if (!patientFromUrl) return;
    setPatientInfo(fhirPatientToAddVisitInfo(patientFromUrl));
    setBirthDate(patientFromUrl.birthDate ? DateTime.fromISO(patientFromUrl.birthDate) : null);
    setShowFields('existingPatientSelected');
  }, [patientFromUrl]);

  const copyChartDataToFollowupMutation = useCopyChartDataToFollowup();
  const reasonForVisitErrorMessage = `Input cannot be more than ${MAXIMUM_CHARACTER_LIMIT} characters`;

  // The Service category dropdown was historically hardcoded to BOOKING_CONFIG
  // (urgent-care / workers-comp / occupational-medicine). Now: merge with
  // FHIR-managed admin-created services so categories created in Admin →
  // Services (e.g., massage30/45/90) appear here too. BOOKING_CONFIG wins on
  // code collisions, matching the patient-side useServiceCategories merge.
  const { data: fhirServiceCategories, isFetched: isCatalogLoaded } = useQuery({
    queryKey: ['add-patient-service-categories'],
    queryFn: async () => {
      if (!oystehrZambda) return { serviceCategories: [] };
      try {
        return await listServiceCategories(oystehrZambda);
      } catch {
        return { serviceCategories: [] };
      }
    },
    enabled: !!oystehrZambda,
  });
  // Merge the compiled-in BOOKING_CONFIG entries with admin-managed FHIR
  // records, keeping the full ServiceCategoryConfig shape (plus `source`) so
  // the dropdown can filter via serviceCategorySupportsContext below. Same
  // BOOKING_CONFIG-wins-on-code-collision rule as the patient-side merge.
  const mergedSourcedCategories = useMemo<
    Array<ServiceCategoryConfig & { source: 'booking-config' | 'fhir'; fhirId?: string }>
  >(() => {
    const fhirRecords = fhirServiceCategories?.serviceCategories ?? [];
    const bookingCodes = new Set(
      BOOKING_CONFIG.serviceCategories.map((sc) => sc.category.code).filter((c): c is string => !!c)
    );
    const bookingEntries = BOOKING_CONFIG.serviceCategories.map((sc) => ({ ...sc, source: 'booking-config' as const }));
    const fhirOnly = fhirRecords
      .filter((r) => r.active !== false && r.code && !bookingCodes.has(r.code))
      .map((r) => ({
        // StrongCoding requires a non-empty system. SERVICE_CATEGORY_SYSTEM
        // is what BOOKING_CONFIG entries use and what the Slot/Schedule
        // category readers look for downstream — keep FHIR-sourced entries
        // on the same system so any future consumer that filters codings by
        // system (the BookableSelect schedule filter does exactly this) sees
        // both sources uniformly.
        category: { code: r.code as string, display: r.name, system: SERVICE_CATEGORY_SYSTEM },
        serviceModes: r.config.serviceModes,
        visitTypes: r.config.visitTypes,
        reasonsForVisit: { default: r.config.reasonsForVisit ?? [] },
        source: 'fhir' as const,
        // Preserve the FHIR HealthcareService id. The BookableSelect
        // resolver hands it to `practitionerRoleOffersCategory` so Group
        // and PR-direct tiers can answer "does this PR offer the picked
        // FHIR category" via the authoritative per-PR opt-in
        // (`role.healthcareService[]`). Without it, FHIR categories can
        // only admit Locations via the Location-Schedule tier — Locations
        // whose only relevant availability is provider-direct or Group-
        // routed would silently disappear from the picker.
        fhirId: r.id,
      }));
    return [...bookingEntries, ...fhirOnly];
  }, [fhirServiceCategories]);

  // Resolved descriptor for the picked category — code + FHIR id (if
  // FHIR-sourced) — passed to BookableSelect so the resolver can branch
  // BOOKING_CONFIG (Location-Schedule with empty-supports-all back-compat)
  // vs FHIR (strict per-tier opt-in via Schedule tagging or
  // practitionerRoleOffersCategory).
  const pickedCategoryFhirId = useMemo<string | undefined>(() => {
    if (!serviceCategory) return undefined;
    return mergedSourcedCategories.find((sc) => sc.source === 'fhir' && sc.category.code === serviceCategory)?.fhirId;
  }, [mergedSourcedCategories, serviceCategory]);
  // Filter the category dropdown by the selected visit type's (mode,
  // visit-context) pair so staff can't pick a category that the chosen visit
  // type doesn't support. Shares the helper with the patient-side picker, so
  // both sides admit the same set for the same (mode, visit-context). With
  // no visit type selected we show the full merged catalog.
  const filteredServiceCategories = useMemo(() => {
    const source = visitType ? visitTypeContext[visitType] : undefined;
    const matches = (
      source
        ? mergedSourcedCategories.filter((sc) => serviceCategorySupportsContext(sc, source.mode, source.visitCtx))
        : mergedSourcedCategories
    ).filter((sc) => !scheduleBooking || scheduleBooking.loading || scheduleBooking.offers(sc.fhirId));
    return matches
      .map((sc) => ({
        code: sc.category.code as string,
        display: sc.category.display ?? sc.category.code ?? '',
      }))
      .sort((a, b) => a.display.localeCompare(b.display));
  }, [mergedSourcedCategories, visitType, scheduleBooking]);

  // The visit's length is the picked service's "Duration (minutes)" (req 42), unless staff changed it (L2).
  const serviceLengthMinutes =
    fhirServiceCategories?.serviceCategories.find((c) => c.code === serviceCategory)?.config?.durationMinutes ||
    DEFAULT_APPOINTMENT_LENGTH_MINUTES;
  const visitLengthMinutes = lengthOverride ?? serviceLengthMinutes;
  const lengthNote =
    serviceCategory && lengthOverride !== undefined && lengthOverride !== serviceLengthMinutes
      ? `${
          filteredServiceCategories.find((sc) => sc.code === serviceCategory)?.display ?? 'This service'
        } is usually ${serviceLengthMinutes} min`
      : undefined;
  // Before a service or length is picked, only the time-based warnings apply (the 10-minute row picked).
  const scheduleWarnings = scheduleBooking
    ? scheduleBooking.warnings(
        serviceCategory || lengthOverride !== undefined ? visitLengthMinutes : 10,
        pickedCategoryFhirId
      )
    : [];

  const slotListKey = visitType === VisitType.InPersonPostTelemed ? 'telemedAvailable' : 'available';

  const isSlotPickerShown =
    !scheduleBooking &&
    (visitType === VisitType.InPersonPreBook ||
      visitType === VisitType.InPersonPostTelemed ||
      visitType === VisitType.VirtualScheduled);

  const handleShowPastSlotsChange = (checked: boolean): void => {
    setShowPastSlots(checked);
    if (!checked && slot && DateTime.fromISO(slot.start) < DateTime.now()) {
      setSlot(undefined);
    }
  };

  // Symmetric filter on the visit-type dropdown: when a service category is
  // picked first, only offer visit types the category actually supports. This
  // is what makes the "pick service first, then modality" flow discoverable,
  // and — combined with the invalidation effects below — prevents the form
  // from silently swapping the user's service pick when they later change
  // visit type. With no service category picked (or one we can't find in the
  // merged catalog) we fall back to the full option list.
  const filteredVisitTypes = useMemo(() => {
    const picked = serviceCategory
      ? mergedSourcedCategories.find((sc) => sc.category.code === serviceCategory)
      : undefined;
    // A Schedule booking is an in-person pre-booked visit at the provider's schedule.
    const options = scheduleBooking
      ? BOOKING_CONFIG.ehrBookingOptions.filter((opt) => opt.id === VisitType.InPersonPreBook)
      : BOOKING_CONFIG.ehrBookingOptions;
    if (!picked) return options;
    return options.filter((opt) => {
      const ctx = visitTypeContext[opt.id as VisitType];
      if (!ctx) return true;
      return serviceCategorySupportsContext(picked, ctx.mode, ctx.visitCtx);
    });
  }, [mergedSourcedCategories, serviceCategory, scheduleBooking]);

  // The picker is locked when the merged catalog has exactly one entry —
  // there's nothing to choose between, so we disable the Select and let the
  // auto-select effect below pin the pick to that entry. Merged, not
  // BOOKING_CONFIG-only: a project with one compiled-in category plus
  // admin-created FHIR services must let staff pick between them.
  //
  // Deliberately NOT locking when the merged catalog is empty. A disabled
  // empty picker paired with a required serviceCategory would strand the
  // form in an unrecoverable state (nothing to select, nothing to submit).
  // Leaving it enabled surfaces the empty-state helper below and the
  // standard required-field validation on submit, which at least
  // communicates that something is wrong. In practice merged.length===0
  // means both BOOKING_CONFIG is empty AND the FHIR query returned nothing
  // or failed — a config/environment bug rather than normal operation.
  const isPickerLocked = mergedSourcedCategories.length === 1;
  // The merged catalog only speaks for itself once the FHIR half has settled. Before
  // that, an absent code means "not loaded yet", not "not offered" — which is why both
  // the empty-state message and the stale-selection cleanup below wait on it.
  const isPickerEmpty = mergedSourcedCategories.length === 0 && isCatalogLoaded;

  // When the merged catalog resolves to exactly one entry, force the pick to
  // that entry's code. Covers two shapes that would otherwise strand the
  // form: (a) BOOKING_CONFIG is empty and the sole option arrives via FHIR —
  // without this the form renders with no selection; (b) the current pick is
  // no longer in the merged catalog (e.g., an admin deleted the FHIR service
  // after the user selected it), and the picker is now locked so the cleanup
  // effect below skips — nothing else can rescue the stale selection.
  //
  // Waits on isCatalogLoaded for the same reason the cleanup effect below does: while
  // the FHIR half is pending, a project with a single BOOKING_CONFIG service reports
  // length === 1 and this effect would overwrite a follow-up's seeded admin-created
  // code with that lone entry — and nothing restores it once the real catalog lands.
  useEffect(() => {
    if (!isCatalogLoaded || mergedSourcedCategories.length !== 1) return;
    const only = mergedSourcedCategories[0]?.category.code;
    if (only && serviceCategory !== only) setServiceCategory(only);
  }, [mergedSourcedCategories, serviceCategory, isCatalogLoaded]);

  // When visit type changes, drop a stale category that's no longer offered.
  // Keep the selection if it's still valid (avoid yanking the user's choice
  // when they switch between two visit types that share a category). When
  // the selection becomes invalid, CLEAR it rather than substituting the
  // first remaining option — silently swapping the user's service pick was
  // the confusing behavior reported in OTR-2721 (pick "Crystal Therapy",
  // pick In-person walk-in → service jumps to "Acne Facial"). Clearing
  // forces a re-pick and makes the constraint visible.
  //
  // Skip when the picker is locked: the single available entry is the pick
  // and the dropdown is disabled — clearing would strand the form in an
  // invalid state the user can't recover from. That single entry gets the
  // empty-arrays-supports-all pass anyway when it's a BOOKING_CONFIG entry,
  // so it won't be filtered out in practice.
  // Skip while the catalog is still loading, too: a follow-up seeds the parent visit's
  // category up front, and an admin-created (FHIR-sourced) code isn't in the merged list
  // until that query resolves — clearing it here would silently discard the prefill.
  useEffect(() => {
    if (!serviceCategory || isPickerLocked || !isCatalogLoaded) return;
    if (!filteredServiceCategories.some((sc) => sc.code === serviceCategory)) {
      setServiceCategory('');
    }
  }, [filteredServiceCategories, serviceCategory, isPickerLocked, isCatalogLoaded]);

  // Mirror of the effect above: when the service-category pick makes the
  // current visit type unsupported, clear the visit type (and any slot tied
  // to it). Together these guarantee the form never silently swaps one of
  // the two anchor selections in response to a change in the other — the
  // invalidated selection is cleared, and the user re-picks.
  useEffect(() => {
    if (!visitType) return;
    if (!filteredVisitTypes.some((opt) => opt.id === visitType)) {
      setVisitType(undefined);
      setSlot(undefined);
    }
  }, [filteredVisitTypes, visitType]);

  const handleAdditionalReasonForVisitChange = (newValue: string): void => {
    setValidReasonForVisit(newValue.length <= MAXIMUM_CHARACTER_LIMIT);
    setReasonForVisitAdditional(newValue);
  };

  useEffect(() => {
    const fetchSlotData = async (params: GetScheduleRequestParams, client: Oystehr): Promise<void> => {
      setLoadingSlotState({ status: 'loading', input: undefined });
      try {
        const response = await getLocations(client, params);
        setLocationWithSlotData(response);
      } catch (e) {
        console.error('error loading slot data', e);
      } finally {
        setLoadingSlotState({
          status: 'loaded',
          input: `${params.slug}|${params.scheduleType}|${params.serviceCategoryCode ?? ''}|${
            params.atLocationSlug ?? ''
          }`,
        });
      }
    };
    if (!selectedBookable || !oystehrZambda) return;

    const scheduleType =
      selectedBookable.resourceType === 'HealthcareService'
        ? ScheduleType.group
        : selectedBookable.resourceType === 'PractitionerRole'
        ? ScheduleType.provider
        : ScheduleType.location;

    // For groups, the picked service category is required so the slot grid
    // reflects the right service's duration/cadence. For locations and
    // PR-direct (typically single-service), it's optional.
    //
    // atLocationSlug is set on Group / PR sub-options surfaced under a
    // Location by BookableSelect's per-Location resolver. Passing it here
    // narrows get-schedule to slots at that Location — without it, a
    // Group whose members span multiple Locations returns the empty-
    // slots + pickableLocations envelope (interpreted downstream as "no
    // slots available"). For Location-tier targets it's undefined; the
    // scheduleType=location flow already narrows by the Location slug.
    const params: GetScheduleRequestParams = {
      slug: selectedBookable.slug,
      scheduleType,
      ...(serviceCategory ? { serviceCategoryCode: serviceCategory as any } : {}),
      ...(selectedBookable.atLocationSlug ? { atLocationSlug: selectedBookable.atLocationSlug } : {}),
    };
    const key = `${params.slug}|${params.scheduleType}|${params.serviceCategoryCode ?? ''}|${
      params.atLocationSlug ?? ''
    }`;

    if (
      loadingSlotState.status === 'loading' ||
      (loadingSlotState.status === 'loaded' && loadingSlotState.input === key)
    ) {
      return;
    }
    void fetchSlotData(params, oystehrZambda);
  }, [selectedBookable, serviceCategory, loadingSlotState, oystehrZambda]);

  // Cancel and the breadcrumb bring Find room back as it was; a saved visit turns it off.
  const scheduleReturnUrl = scheduleBooking?.returnUrl ?? '/schedule';

  // handle functions

  const getIdentityKey = (info: AddVisitPatientInfo | undefined, dob: DateTime | null): string =>
    JSON.stringify([
      info?.id ?? null,
      info?.newPatient ?? null,
      info?.firstName ?? null,
      info?.middleName ?? null,
      info?.lastName ?? null,
      info?.dateOfBirth || dob?.toISODate() || null,
      info?.sex ?? null,
      info?.phoneNumber ?? null,
      patientOnly
        ? null
        : [
            visitType ?? null,
            serviceCategory,
            selectedBookable
              ? [selectedBookable.resourceType, selectedBookable.id, selectedBookable.atLocationSlug ?? null]
              : null,
            slot ? [slot.id ?? null, slot.start, slot.schedule?.reference ?? null] : null,
            reasonForVisit,
            otherReason,
            reasonForVisitAdditional,
          ],
    ]);
  const latestIdentityKeyRef = useRef('');
  latestIdentityKeyRef.current = getIdentityKey(patientInfo, birthDate);
  const [duplicateCheckedKey, setDuplicateCheckedKey] = useState('');
  const [duplicateLookupFailed, setDuplicateLookupFailed] = useState(false);
  const lookupInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const confirmNoDuplicate = async (): Promise<boolean> => {
    const dateOfBirth = patientInfo?.dateOfBirth || birthDate?.toISODate() || undefined;
    if (!patientInfo?.newPatient || !oystehrZambda || !patientInfo.firstName || !patientInfo.lastName || !dateOfBirth) {
      return true;
    }
    const checkedKey = getIdentityKey(patientInfo, birthDate);
    if (lookupInFlightRef.current) return false;
    lookupInFlightRef.current = true;
    setLoading(true);
    let matches: DuplicatePatientCandidate[] = [];
    let lookupFailed = false;
    try {
      ({ candidates: matches } = await checkDuplicatePatients(oystehrZambda, {
        firstName: patientInfo.firstName,
        lastName: patientInfo.lastName,
        dateOfBirth,
        includeAccountPhone: !patientOnly,
      }));
    } catch (error) {
      console.error('Failed to check for duplicate patients', error);
      lookupFailed = true;
    } finally {
      lookupInFlightRef.current = false;
      setLoading(false);
    }
    if (!isMountedRef.current) return false;
    if (latestIdentityKeyRef.current !== checkedKey) {
      enqueueSnackbar('Details changed while checking for duplicates. Please review and submit again.', {
        variant: 'warning',
      });
      return false;
    }
    if (lookupFailed) {
      setDuplicateCheckedKey(checkedKey);
      setDuplicateLookupFailed(true);
      return false;
    }
    if (matches.length > 0) {
      setDuplicateCheckedKey(checkedKey);
      setDuplicatePatients(matches);
      setUseExistingAttempted(false);
      setSelectedDuplicateId(matches.length === 1 && !getCandidateBlock(matches[0]) ? matches[0].patientId : '');
      return false;
    }
    return true;
  };

  const handleUseExistingDuplicate = (candidate: DuplicatePatientCandidate): void => {
    if (getCandidateBlock(candidate)) return;
    setDuplicatePatients([]);
    if (patientOnly) {
      navigate(`/patient/${candidate.patientId}`);
      return;
    }
    setPatientInfo(candidateToPatientInfo(candidate));
    setBirthDate(candidate.dateOfBirth ? DateTime.fromISO(candidate.dateOfBirth) : null);
    setShowFields('existingPatientSelected');
  };

  const handleFormSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    await submitForm(false);
  };

  const submitForm = async (skipDuplicateCheck: boolean, scheduleWarningsConfirmed = false): Promise<void> => {
    if (!patientInfo) {
      setErrors({ search: true });
      return;
    }

    if (patientOnly && patientInfo.id) {
      navigate(`/patient/${patientInfo.id}`);
      return;
    }

    const validations: Array<{ invalid: boolean; field: keyof AddVisitErrorState }> = [
      // first name, last name, and phone are empty strings when untouched
      { field: 'firstName', invalid: patientInfo.firstName != null && patientInfo.firstName.trim().length === 0 },
      { field: 'lastName', invalid: patientInfo.lastName != null && patientInfo.lastName.trim().length === 0 },
      {
        field: 'phone',
        invalid: patientInfo.phoneNumber != null && getPhoneNumberDigits(patientInfo.phoneNumber) == null,
      },
      {
        field: 'dateOfBirth',
        invalid: patientInfo.newPatient ? !birthDate : !patientInfo.dateOfBirth,
      },
      { field: 'sexAtBirth', invalid: !patientInfo.sex },
      { field: 'visitType', invalid: !patientOnly && !visitType },
      { field: 'serviceCategory', invalid: !patientOnly && !serviceCategory },
      { field: 'location', invalid: !patientOnly && !!visitType && !selectedBookable && !scheduleBooking },
      { field: 'reasonForVisit', invalid: !patientOnly && shouldShowReasonForVisitFields && !reasonForVisit },
      { field: 'otherReason', invalid: !patientOnly && isOtherFollowUpReason && !otherReason.trim() },
    ];
    const fieldErrors = Object.fromEntries(validations.map((v) => [v.field, v.invalid]));
    setErrors((prev) => ({ ...prev, ...fieldErrors }));
    if (validations.some((v) => v.invalid)) {
      return;
    }

    if (patientOnly) {
      if (showFields.includes('PatientSearch')) {
        setErrors({ search: true });
        return;
      }
      if (!validDate) return;
      if (!oystehrZambda) throw new Error('Zambda client not found');
      if (!skipDuplicateCheck && !(await confirmNoDuplicate())) return;
      setLoading(true);
      try {
        const { patientId } = await createPatient(oystehrZambda, {
          patient: {
            firstName: patientInfo.firstName,
            middleName: patientInfo.middleName,
            lastName: patientInfo.lastName,
            dateOfBirth: patientInfo.dateOfBirth || birthDate?.toISODate() || undefined,
            sex: patientInfo.sex,
            phoneNumber: patientInfo.phoneNumber,
          },
        });
        enqueueSnackbar('Patient added', { variant: 'success' });
        navigate(`/patient/${patientId}/info`);
      } catch (error) {
        console.error(`Failed to add patient: ${error}`);
        const errorMessage = isApiError(error)
          ? (error as APIError).message
          : 'An unexpected error occurred, please try again.';
        enqueueSnackbar(errorMessage, { variant: 'error' });
        setErrors({ submit: true });
      } finally {
        setLoading(false);
      }
      return;
    }

    const isSelectedSlotInPast = !!slot && DateTime.fromISO(slot.start) < DateTime.now();
    const isSelectedSlotHidden = isSelectedSlotInPast && !showPastSlots;

    if (isSlotPickerShown && (!slot || isSelectedSlotHidden)) {
      setSelectSlotDialogOpen(true);
      return;
    }
    if (showFields.includes('PatientSearch')) {
      setErrors({ search: true });
      return;
    } else {
      setErrors({ ...errors, search: false });
    }

    if (validDate && validReasonForVisit) {
      if (!skipDuplicateCheck && !(await confirmNoDuplicate())) return;
      setLoading(true);

      // Repeat the Schedule's warnings from fresh hours and visits; save only once staff confirm (req 41).
      if (scheduleBooking && !scheduleWarningsConfirmed) {
        const fresh = await scheduleBooking.freshWarnings(visitLengthMinutes, pickedCategoryFhirId);
        if (fresh.length) {
          setLoading(false);
          setScheduleConfirm(fresh);
          return;
        }
      }

      if (!oystehrZambda) throw new Error('Zambda client not found');
      let createSlotInput: CreateSlotParams;
      if (visitType === VisitType.InPersonWalkIn || visitType === VisitType.VirtualOnDemand) {
        if (!selectedBookable) {
          enqueueSnackbar('Please select where to book', { variant: 'error' });
          setLoading(false);
          return;
        }
        // Walk-in scheduleId:
        //   - Location: the Location's walk-in Schedule resource (existing)
        //   - Group / PR-direct: derived from the first candidate slot's
        //     scheduleId, same approach used by the patient WalkinGroup page.
        let walkinScheduleId: string | undefined;
        let timezone: string;
        if (selectedBookable.resourceType === 'Location' && selectedBookable.rawLocation) {
          walkinScheduleId = selectedBookable.walkinSchedule?.id;
          timezone = getTimezone(selectedBookable.walkinSchedule ?? selectedBookable.rawLocation);
        } else {
          const candidate = locationWithSlotData?.available?.[0] ?? locationWithSlotData?.telemedAvailable?.[0];
          walkinScheduleId = getIdFromReference(candidate?.slot.schedule?.reference);
          timezone = locationWithSlotData?.location?.timezone ?? 'UTC';
        }
        if (!walkinScheduleId) {
          enqueueSnackbar('No walk-in availability for this target right now.', { variant: 'error' });
          setLoading(false);
          return;
        }
        createSlotInput = {
          scheduleId: walkinScheduleId,
          startISO: DateTime.now().setZone(timezone).toISO() ?? '',
          lengthInMinutes: 15,
          serviceModality: visitType === VisitType.InPersonWalkIn ? ServiceMode['in-person'] : ServiceMode['virtual'],
          walkin: true,
          serviceCategoryCode: serviceCategory,
        };
      } else if (scheduleBooking) {
        // Always the provider's own schedule, never a group (A11).
        const target = scheduleBooking.scheduleFor(visitLengthMinutes, pickedCategoryFhirId);
        if (!target) {
          enqueueSnackbar("This provider's schedules here don't offer this service.", { variant: 'error' });
          setLoading(false);
          return;
        }
        createSlotInput = {
          scheduleId: target.scheduleId,
          startISO: scheduleBooking.startISO,
          lengthInMinutes: visitLengthMinutes,
          serviceModality: ServiceMode['in-person'],
          walkin: false,
          serviceCategoryCode: serviceCategory,
          // The office the visit is at, so it shows on that office's Tracking Board (create-slot checks it).
          atLocationId: target.locationId,
        };
      } else {
        if (!slot) {
          enqueueSnackbar('Please select a time slot', { variant: 'error' });
          setLoading(false);
          return;
        }
        const scheduleId = slot?.schedule?.reference?.split('/')?.[1] ?? '';
        createSlotInput = {
          scheduleId: scheduleId,
          startISO: slot?.start ?? '',
          lengthInMinutes: lengthOverride ?? getAppointmentDurationFromSlot(slot),
          serviceModality:
            visitType === VisitType.InPersonPreBook || visitType === VisitType.InPersonPostTelemed
              ? ServiceMode['in-person']
              : ServiceMode['virtual'],
          walkin: false,
          postTelemedLabOnly: visitType === VisitType.InPersonPostTelemed,
          serviceCategoryCode: serviceCategory,
          atLocationId: getSlotAtLocationId(slot),
        };
      }
      console.log('slot input: ', createSlotInput);
      let persistedSlot: Slot;
      try {
        persistedSlot = await createSlot(createSlotInput, oystehrZambda);
      } catch (error) {
        console.error(`Failed to create slot: ${error}`);
        let errorMessage = 'An unexpected error occurred creating the slot, please try again.';
        if (isApiError(error)) {
          errorMessage = (error as APIError).message;
        }
        enqueueSnackbar(errorMessage, { variant: 'error' });
        setLoading(false);
        return;
      }
      const zambdaParams: CreateAppointmentInputParams = {
        patient: {
          ...patientInfo,
          dateOfBirth: patientInfo?.dateOfBirth || birthDate?.toISODate() || undefined,
          reasonForVisit: isOtherFollowUpReason ? otherReason.trim() : reasonForVisit,
          reasonAdditional: reasonForVisitAdditional !== '' ? reasonForVisitAdditional : undefined,
        },
        slotId: persistedSlot.id!,
        ...(followUpOptions && { followUpOptions }),
        // Only after staff confirmed "Check before booking"; other bookings get the server's
        // availability check. The server honours this for staff only (req 14).
        ...(scheduleWarningsConfirmed && { overrideAvailability: true }),
      };

      let response;
      let apiErr = false;
      try {
        response = await createAppointment(oystehrZambda, zambdaParams);
      } catch (error) {
        console.error(`Failed to add patient: ${error}`);
        // A picked open time made longer than its service runs into taken time: warn, and let staff book anyway.
        const longer = lengthOverride !== undefined && !scheduleBooking && !scheduleWarningsConfirmed && slot;
        const warning = longer
          ? lengthRefusalWarning(error, lengthOverride, getAppointmentDurationFromSlot(slot))
          : undefined;
        if (warning) {
          setLoading(false);
          setScheduleConfirm([warning]);
          return;
        }
        enqueueSnackbar('An unexpected error occurred, please try again.', { variant: 'error' });
        apiErr = true;
      }

      // Best-effort copy: failure here must not block navigation since the visit is already created.
      const clientCopyFields = followUpState?.clientCopyFields;
      const parentEncounterIdForCopy = followUpOptions?.parentEncounterId;
      let clientFailedFields: CopyableFollowupField[] = [];
      if (response && !apiErr && parentEncounterIdForCopy && clientCopyFields && clientCopyFields.length > 0) {
        try {
          await copyChartDataToFollowupMutation.mutateAsync({
            sourceEncounterId: parentEncounterIdForCopy,
            targetEncounterId: response.encounterId,
            fields: clientCopyFields,
          });
        } catch (e) {
          console.error('Failed to copy chart data to follow-up visit:', e);
          // save-chart-data is transactional — treat the whole batch as failed.
          clientFailedFields = clientCopyFields;
        }
      }

      setLoading(false);

      if (response && !apiErr) {
        const { message, variant } = getPostAppointmentSnackbar({
          hasClientCopyFailures: clientFailedFields.length > 0,
          isScheduledFollowUp,
          copyAttempted: (clientCopyFields?.length ?? 0) > 0,
        });
        enqueueSnackbar(message, { variant });
        navigate(scheduleBooking ? scheduleBooking.doneUrl : '/visits');
      } else {
        setErrors({ submit: true });
      }
    }
  };

  return (
    <PageContainer>
      <Grid container direction="row">
        <Grid item xs={3.5} />
        <Grid item xs={5}>
          <CustomBreadcrumbs
            chain={
              patientOnly
                ? [
                    { link: '/patients', children: 'Patients' },
                    { link: '#', children: 'Add Patient' },
                  ]
                : [
                    scheduleBooking
                      ? { link: scheduleReturnUrl, children: 'Schedule' }
                      : { link: '/visits', children: 'Tracking Board' },
                    { link: '#', children: isScheduledFollowUp ? 'Add Scheduled Follow-up' : 'Add Visit' },
                  ]
            }
          />

          {/* page title */}

          <Typography
            variant="h3"
            marginTop={1}
            color={'primary.dark'}
            data-testid={dataTestIds.addPatientPage.pageTitle}
          >
            {patientOnly ? 'Add Patient' : isScheduledFollowUp ? 'Add Scheduled Follow-up Visit' : 'Add Visit'}
          </Typography>

          {/* form content */}
          <Paper>
            <form noValidate onSubmit={(e) => handleFormSubmit(e)}>
              <Stack spacing={2} padding={4}>
                {!patientOnly && (
                  <>
                    <FormControl fullWidth error={!!errors.visitType}>
                      <InputLabel id="visit-type-label">Visit type *</InputLabel>
                      <Select
                        data-testid={dataTestIds.addPatientPage.visitTypeDropdown}
                        labelId="visit-type-label"
                        id="visit-type-select"
                        value={visitType || ''}
                        label="Visit type *"
                        required
                        onChange={(event) => {
                          setSlot(undefined);
                          setVisitType(event.target.value as VisitType);
                        }}
                      >
                        {filteredVisitTypes.map((option) => (
                          <MenuItem value={option.id} key={option.id}>
                            {option.label}
                          </MenuItem>
                        ))}
                      </Select>
                      {errors.visitType && <FormHelperText>Visit type is required</FormHelperText>}
                    </FormControl>

                    <FormControl fullWidth error={!!errors.serviceCategory || isPickerEmpty}>
                      <InputLabel id="service-category-label">Service *</InputLabel>
                      <Select
                        data-testid={dataTestIds.addPatientPage.serviceCategoryDropdown}
                        labelId="service-category-label"
                        id="service-category-select"
                        value={serviceCategory || ''}
                        label="Service *"
                        required
                        disabled={isPickerLocked}
                        onChange={(event) => {
                          setServiceCategory(event.target.value);
                          setSlot(undefined);
                        }}
                      >
                        {filteredServiceCategories.map((sc) => (
                          <MenuItem value={sc.code} key={sc.code}>
                            {sc.display}
                          </MenuItem>
                        ))}
                      </Select>
                      {isPickerEmpty ? (
                        <FormHelperText>No services available — contact an administrator.</FormHelperText>
                      ) : (
                        errors.serviceCategory && <FormHelperText>Service is required</FormHelperText>
                      )}
                    </FormControl>

                    {visitType && visitType !== VisitType.InPersonWalkIn && visitType !== VisitType.VirtualOnDemand && (
                      <LengthStepper value={visitLengthMinutes} onChange={setLengthOverride} note={lengthNote} />
                    )}

                    {scheduleBooking ? (
                      <ScheduleBookingSummary booking={scheduleBooking} warnings={scheduleWarnings} />
                    ) : (
                      <BookableSelect
                        dataTestId={dataTestIds.addPatientPage.bookableSelect}
                        selected={selectedBookable}
                        setSelected={(target) => {
                          setSelectedBookable(target);
                          // Reset slot when the target changes so we don't try to
                          // book a slot belonging to a previously-picked target.
                          setSlot(undefined);
                          setLoadingSlotState({ status: 'initial', input: undefined });
                        }}
                        required
                        disabled={!visitType}
                        mode={
                          visitType === VisitType.InPersonWalkIn ||
                          visitType === VisitType.InPersonPreBook ||
                          visitType === VisitType.InPersonPostTelemed
                            ? [BookableMode.IN_PERSON]
                            : [BookableMode.VIRTUAL]
                        }
                        // Location-rooted resolver mode: every option is anchored
                        // to a Location (staff pick "the physical place"), but the
                        // resolved target may be the Location itself OR a
                        // Group/PR-direct surface at that Location that fulfills
                        // the picked FHIR service. When a Location's own Schedule
                        // covers the category, it's returned as-is; otherwise the
                        // picker surfaces sub-options for the Group(s) / PR(s) at
                        // the Location that offer the service. `selected.resourceType`
                        // therefore isn't always 'Location' — the create-slot /
                        // slot-loader downstream key off `resourceType` +
                        // `atLocationSlug` to route to the right bookable surface.
                        // See BookableSelect's `resourceTypes` prop docblock for
                        // the full contract.
                        resourceTypes={['Location']}
                        serviceCategoryCode={serviceCategory || undefined}
                        serviceCategoryFhirId={pickedCategoryFhirId}
                        // Until the merged catalog resolves, an admin-created (FHIR) code has
                        // no `pickedCategoryFhirId`, and without that id the resolver can't
                        // admit the Group/PR tiers — a parent-seeded location would look
                        // unsupported and be dropped before the id ever arrives.
                        categoryFiltersReady={isCatalogLoaded}
                        onLocationsLoaded={() => {
                          // Side-load not strictly required by the new flow but kept
                          // so existing callers that consumed setLocations stay
                          // unaffected if they're added later.
                        }}
                        error={!!errors.location}
                        helperText="Location is required"
                      />
                    )}
                  </>
                )}

                {!isScheduledFollowUp && (
                  <AddVisitPatientInformationCard
                    patientInfo={patientInfo}
                    setPatientInfo={setPatientInfo}
                    showFields={showFields}
                    setShowFields={setShowFields}
                    setValidDate={setValidDate}
                    errors={errors}
                    setErrors={setErrors}
                    birthDate={birthDate}
                    setBirthDate={setBirthDate}
                  />
                )}
                {isScheduledFollowUp && patientInfo && (
                  <Typography variant="body1" color="text.secondary">
                    Patient: {patientInfo.firstName} {patientInfo.lastName}
                  </Typography>
                )}

                {/* Visit Information */}
                {shouldShowReasonForVisitFields && !patientOnly && (
                  <Box marginTop={4}>
                    <Typography variant="h4" color="primary.dark">
                      Visit information
                    </Typography>
                    <Box marginTop={2}>
                      <FormControl fullWidth error={!!errors.reasonForVisit}>
                        <InputLabel id="reason-for-visit-label">Reason for today's visit *</InputLabel>
                        <Select
                          data-testid={dataTestIds.addPatientPage.reasonForVisitDropdown}
                          labelId="reason-for-visit-label"
                          id="reason-for-visit-select"
                          value={reasonForVisit || ''}
                          label="Reason for today's visit *"
                          required
                          onChange={(event) => {
                            setReasonForVisit(event.target.value);
                            if (event.target.value !== SCHEDULED_FOLLOWUP_OTHER_REASON) {
                              setOtherReason('');
                            }
                          }}
                        >
                          {reasonForVisitOptions.map((reason) => (
                            <MenuItem key={reason.value} value={reason.value}>
                              {reason.label}
                            </MenuItem>
                          ))}
                        </Select>
                        {errors.reasonForVisit && <FormHelperText>Reason for today's visit is required</FormHelperText>}
                      </FormControl>
                    </Box>
                    {isOtherFollowUpReason && (
                      <Box marginTop={2}>
                        <FormControl fullWidth error={!!errors.otherReason}>
                          <TextField
                            label="Other reason"
                            id="follow-up-other-reason-text"
                            value={otherReason}
                            required
                            onChange={(e) => {
                              setOtherReason(e.target.value);
                              if (errors.otherReason) setErrors((prev) => ({ ...prev, otherReason: false }));
                            }}
                            error={!!errors.otherReason}
                            helperText={errors.otherReason ? 'Please specify the follow-up reason' : undefined}
                          />
                        </FormControl>
                      </Box>
                    )}
                    <Box marginTop={2}>
                      <FormControl fullWidth>
                        <TextField
                          label="Tell us more (optional)"
                          id="reason-additional-text"
                          value={reasonForVisitAdditional}
                          aria-describedby="reason-additional-helper-text"
                          onChange={(e) => handleAdditionalReasonForVisitChange(e.target.value?.trimStart())}
                          maxRows={2}
                          multiline={true}
                          error={!validReasonForVisit}
                        />
                        {reasonForVisitAdditional.length > 100 && (
                          <Typography
                            variant="caption"
                            color={validReasonForVisit ? 'text.secondary' : 'error'}
                            sx={{ marginTop: 1 }}
                          >
                            {`${reasonForVisitAdditional.length} / ${MAXIMUM_CHARACTER_LIMIT}${
                              !validReasonForVisit ? ` - ${reasonForVisitErrorMessage}` : ''
                            }`}
                          </Typography>
                        )}
                      </FormControl>
                    </Box>
                    {isSlotPickerShown && (
                      <SlotPicker
                        key={`${selectedBookable?.slug}|${selectedBookable?.atLocationSlug ?? ''}|${
                          serviceCategory ?? ''
                        }|${slotListKey}`}
                        slotData={locationWithSlotData?.[slotListKey]?.map((si) => si.slot)}
                        slotsLoading={loadingSlotState.status === 'loading'}
                        bookableSlug={selectedBookable?.slug}
                        bookableScheduleType={
                          selectedBookable?.resourceType === 'HealthcareService'
                            ? ScheduleType.group
                            : selectedBookable?.resourceType === 'PractitionerRole'
                            ? ScheduleType.provider
                            : ScheduleType.location
                        }
                        atLocationSlug={selectedBookable?.atLocationSlug}
                        serviceCategoryCode={serviceCategory as any}
                        slotListKey={slotListKey}
                        showPastSlots={showPastSlots}
                        timezone={locationWithSlotData?.location?.timezone || 'Undefined'}
                        selectedSlot={slot}
                        setSelectedSlot={setSlot}
                      />
                    )}
                  </Box>
                )}

                {/* form buttons */}
                <Box marginTop={4}>
                  {errors.submit && (
                    <Typography color="error" variant="body2" mb={2}>
                      Failed to add patient. Please try again.
                    </Typography>
                  )}
                  {errors.search && (
                    <Typography color="error" variant="body2" mb={2}>
                      Please search for patients before adding
                    </Typography>
                  )}
                  <Box
                    sx={{
                      display: 'flex',
                      flexWrap: 'wrap-reverse',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <Box>
                      <Button
                        data-testid={dataTestIds.addPatientPage.addButton}
                        variant="contained"
                        type="submit"
                        loading={loading}
                        sx={{
                          borderRadius: 100,
                          textTransform: 'none',
                          fontWeight: 600,
                          marginRight: 1,
                        }}
                      >
                        {patientOnly ? patientInfo?.id ? 'Open patient record' : 'Add patient' : <>Add {visitType}</>}
                      </Button>
                      <Button
                        data-testid={dataTestIds.addPatientPage.cancelButton}
                        sx={{
                          borderRadius: 100,
                          textTransform: 'none',
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          navigate(patientOnly ? '/patients' : scheduleBooking ? scheduleReturnUrl : '/visits');
                        }}
                      >
                        Cancel
                      </Button>
                    </Box>
                    {isSlotPickerShown && (
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={showPastSlots}
                            onChange={(_, checked) => handleShowPastSlotsChange(checked)}
                          />
                        }
                        label="Show past slots"
                        sx={{ mr: 0 }}
                      />
                    )}
                  </Box>
                </Box>
              </Stack>
            </form>
            <AppDialog
              variant="alert"
              open={!!scheduleConfirm}
              onClose={() => setScheduleConfirm(undefined)}
              title="Check before booking"
              primary={{
                label: 'Book Anyway',
                onClick: () => {
                  setScheduleConfirm(undefined);
                  void submitForm(latestIdentityKeyRef.current === duplicateCheckedKey, true);
                },
              }}
              dismiss={{ label: 'Cancel' }}
            >
              <CheckBeforeBooking warnings={scheduleConfirm ?? []} heading={false} />
            </AppDialog>
            <AppDialog
              variant="form"
              size="s"
              open={duplicatePatients.length > 0}
              onClose={() => setDuplicatePatients([])}
              title="Patient may already exist"
              actions={[
                {
                  label: 'Continue as New Patient',
                  onClick: () => {
                    setDuplicatePatients([]);
                    void submitForm(latestIdentityKeyRef.current === duplicateCheckedKey);
                  },
                },
              ]}
              primary={{
                label: 'Use Existing Patient',
                onClick: () => {
                  setUseExistingAttempted(true);
                  if (selectedDuplicate) handleUseExistingDuplicate(selectedDuplicate);
                },
              }}
            >
              <Typography variant="body2">
                {duplicatePatients.length === 1
                  ? 'A patient with the same name and date of birth already exists:'
                  : 'Patients with the same name and date of birth already exist:'}
              </Typography>
              <Box marginTop={1}>
                <PatientCandidateRadioGroup
                  patients={duplicatePatients.map(candidateToPatientInfo)}
                  renderAction={(info) => <OpenPatientProfileButton patientId={info.id} />}
                  getOptionState={(info) => {
                    const candidate = duplicatePatients.find((c) => c.patientId === info.id);
                    const note = candidate ? getCandidateBlock(candidate) : undefined;
                    return { disabled: !!note, note };
                  }}
                  value={selectedDuplicateId}
                  onChange={setSelectedDuplicateId}
                />
              </Box>
              {useExistingAttempted && !selectedDuplicate && (
                <Typography color="error" variant="body2" marginTop={1}>
                  Select the existing patient to use
                </Typography>
              )}
              <Typography variant="body2" marginTop={2}>
                Select the existing patient to use, or confirm this is a different person to continue.
              </Typography>
            </AppDialog>
            <AppDialog
              variant="form"
              size="s"
              open={duplicateLookupFailed}
              onClose={() => setDuplicateLookupFailed(false)}
              title="Couldn't check for existing patients"
              actions={[
                {
                  label: 'Continue Without Checking',
                  onClick: () => {
                    setDuplicateLookupFailed(false);
                    void submitForm(latestIdentityKeyRef.current === duplicateCheckedKey);
                  },
                },
              ]}
              primary={{
                label: 'Try Again',
                onClick: () => {
                  setDuplicateLookupFailed(false);
                  void submitForm(false);
                },
              }}
            >
              The check for a patient with the same name and date of birth failed. Try again, or continue without
              checking if you are sure this patient is new.
            </AppDialog>
            <AppDialog
              variant="alert"
              open={selectSlotDialogOpen}
              onClose={() => setSelectSlotDialogOpen(false)}
              title="Select date and time"
            >
              <span data-testid={dataTestIds.dialog.message}>To continue, please select an available appointment.</span>
            </AppDialog>
          </Paper>
        </Grid>

        <Grid item xs={3.5} />
      </Grid>
    </PageContainer>
  );
}
