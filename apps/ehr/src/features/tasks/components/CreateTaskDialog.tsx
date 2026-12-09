import { Stack, Tooltip } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import { FieldValues, FormProvider, useForm } from 'react-hook-form';
import { useMatch, useParams } from 'react-router-dom';
import { CheckboxInput } from 'src/components/input/CheckboxInput';
import { EmployeeSelectInput } from 'src/components/input/EmployeeSelectInput';
import { LocationSelectInput } from 'src/components/input/LocationSelectInput';
import { PatientSelectInput } from 'src/components/input/PatientSelectInput';
import { SelectInput } from 'src/components/input/SelectInput';
import { TextInput } from 'src/components/input/TextInput';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { InPersonModal } from 'src/features/visits/in-person/components/InPersonModal';
import { useCreateManualTask } from 'src/features/visits/in-person/hooks/useTasks';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { formatISOStringToDateAndTime } from 'src/helpers/formatDateTime';
import { getVisitTypeLabelForTypeAndServiceMode } from 'src/shared/utils/formatLabelValue';
import { getEncounterVisitType } from 'utils/lib/fhir/encounter';
import { getLocationLabel } from 'utils/lib/fhir/location';
import {
  isTaskProgressNoteSection,
  TASK_FOLLOW_UP_PROGRESS_NOTE_SECTIONS,
  TASK_MAIN_PROGRESS_NOTE_SECTIONS,
  TASK_PROGRESS_NOTE_SECTIONS,
} from 'utils/lib/types/data/tasks/progress-note-sections';
import { MANUAL_TASK } from 'utils/lib/types/data/tasks/types';
import { useGetPatientVisitHistory } from '../../../hooks/useGetPatientVisitHistory';
import {
  getPatientLabel,
  TASK_CATEGORY_LABEL,
  useDmeOrdersOptions,
  useExternalLabOrdersOptions,
  useImmunizationOrdersOptions,
  useInHouseLabOrdersOptions,
  useInHouseMedicationsOptions,
  useNursingOrdersOptions,
  usePrescriptionsOptions,
  useProceduresOptions,
  useRadiologyOrdersOptions,
} from '../common';

const noPrefillApplied = (): { appointment: boolean; patient: boolean } => ({
  appointment: false,
  patient: false,
});

interface Props {
  open: boolean;
  handleClose: () => void;
  /** Appointment to prefill; falls back to the `:id` url param when omitted. */
  appointmentId?: string;
  /** Patient to prefill when no appointment supplies one (appointment prefill wins). */
  initialPatient?: { id: string; name: string };
}

export const CreateTaskDialog: React.FC<Props> = ({
  open,
  handleClose,
  appointmentId: appointmentIdProp,
  initialPatient,
}) => {
  // Checkboxes start unchecked rather than without a value, so they are controlled from the start.
  const methods = useForm<FieldValues>({ defaultValues: { refillRequest: false, changeRequest: false } });
  const formValue = methods.watch();

  const [refreshKey, setRefreshKey] = useState(0);

  // Context prefills apply at most once per dialog open, so a field the user
  // deliberately cleared isn't re-filled when a dep changes identity mid-open.
  const prefillApplied = useRef(noPrefillApplied());

  // StrictMode double-invokes mount effects but refs survive the simulated remount;
  // reset on cleanup so each mount's prefill pass starts fresh.
  useEffect(() => {
    return () => {
      prefillApplied.current = noPrefillApplied();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      methods.reset();
      prefillApplied.current = noPrefillApplied();
    }
    setRefreshKey(Date.now());
  }, [open, methods]);

  // An eRx task is a patient's refill or change request, on a prescription, only when chosen as one.
  const isErx = formValue.category === MANUAL_TASK.category.erx;
  const refillRequest = isErx && !!formValue.refillRequest;
  const changeRequest = isErx && !!formValue.changeRequest;
  // A plain eRx task has no order field, so any order picked for a request is dropped.
  const taskOrderId = isErx && !refillRequest && !changeRequest ? undefined : formValue.order;
  const canLinkSection = !!formValue.appointment && !taskOrderId;

  const { mutateAsync: createManualTask } = useCreateManualTask();
  const handleConfirm = async (): Promise<void> => {
    await createManualTask({
      category: formValue.category,
      appointmentId: formValue.appointment,
      orderId: taskOrderId,
      refillRequest,
      changeRequest,
      progressNoteSection: formValue.progressNoteSection,
      encounterId: encounterId || undefined,
      taskTitle: formValue.taskTitle,
      taskDetails: formValue.taskDetails,
      assignee: formValue.assignee,
      location: formValue.location,
      patient: formValue.patient,
    });
  };

  const { data: visitHistory, isLoading: appointmentsLoading } = useGetPatientVisitHistory(formValue.patient?.id);
  const appointments = visitHistory?.visits ?? [];

  const appointmentOptions = (appointments ?? []).map((appointment) => {
    return {
      id: appointment.appointmentId ?? '',
      label: `${getVisitTypeLabelForTypeAndServiceMode({
        type: appointment.type,
        serviceMode: appointment.serviceMode,
      })} ${appointment.dateTime ? formatISOStringToDateAndTime(appointment.dateTime) : ''}`,
    };
  });

  const selectedVisit = useAppointmentData(formValue.appointment || undefined);
  const encounter = formValue.appointment ? selectedVisit.encounter : undefined;
  const encounterId = encounter?.id ?? '';
  const sectionOptions =
    getEncounterVisitType(encounter) === 'follow-up'
      ? TASK_FOLLOW_UP_PROGRESS_NOTE_SECTIONS
      : TASK_MAIN_PROGRESS_NOTE_SECTIONS;

  const { inHouseLabOrdersLoading, inHouseLabOrdersOptions } = useInHouseLabOrdersOptions(encounterId, refreshKey);
  const { externalLabOrdersLoading, externalLabOrdersOptions } = useExternalLabOrdersOptions(encounterId, refreshKey);
  const { nursingOrdersLoading, nursingOrdersOptions } = useNursingOrdersOptions(encounterId, refreshKey);
  const { radiologyOrdersLoading, radiologyOrdersOptions } = useRadiologyOrdersOptions(encounterId, refreshKey);
  const { proceduresLoading, proceduresOptions } = useProceduresOptions(encounterId);
  const { inHouseMedicationsLoading, inHouseMedicationsOptions } = useInHouseMedicationsOptions(encounterId);
  const { prescriptionsLoading, prescriptionsOptions } = usePrescriptionsOptions(encounterId);
  const { immunizationOrdersLoading, immunizationOrdersOptions } = useImmunizationOrdersOptions(
    formValue.category === MANUAL_TASK.category.immunization ? encounterId : ''
  );
  const { dmeOrdersLoading, dmeOrdersOptions } = useDmeOrdersOptions(
    formValue.category === MANUAL_TASK.category.dme ? encounterId : ''
  );

  const ordersLoading =
    formValue.category === MANUAL_TASK.category.inHouseLab
      ? inHouseLabOrdersLoading
      : formValue.category === MANUAL_TASK.category.externalLab
      ? externalLabOrdersLoading
      : formValue.category === MANUAL_TASK.category.nursingOrders
      ? nursingOrdersLoading
      : formValue.category === MANUAL_TASK.category.radiology
      ? radiologyOrdersLoading
      : formValue.category === MANUAL_TASK.category.procedures
      ? proceduresLoading
      : formValue.category === MANUAL_TASK.category.inHouseMedications
      ? inHouseMedicationsLoading
      : formValue.category === MANUAL_TASK.category.erx
      ? prescriptionsLoading
      : formValue.category === MANUAL_TASK.category.immunization
      ? immunizationOrdersLoading
      : formValue.category === MANUAL_TASK.category.dme
      ? dmeOrdersLoading
      : false;

  const orderOptions =
    formValue.category === MANUAL_TASK.category.inHouseLab
      ? inHouseLabOrdersOptions
      : formValue.category === MANUAL_TASK.category.externalLab
      ? externalLabOrdersOptions
      : formValue.category === MANUAL_TASK.category.nursingOrders
      ? nursingOrdersOptions
      : formValue.category === MANUAL_TASK.category.radiology
      ? radiologyOrdersOptions
      : formValue.category === MANUAL_TASK.category.procedures
      ? proceduresOptions
      : formValue.category === MANUAL_TASK.category.inHouseMedications
      ? inHouseMedicationsOptions
      : formValue.category === MANUAL_TASK.category.erx
      ? prescriptionsOptions
      : formValue.category === MANUAL_TASK.category.immunization
      ? immunizationOrdersOptions
      : formValue.category === MANUAL_TASK.category.dme
      ? dmeOrdersOptions
      : [];

  const previousPatientId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const patientId: string | undefined = formValue.patient?.id;
    if (!patientId || (previousPatientId.current && previousPatientId.current !== patientId)) {
      methods.setValue('appointment', null);
    }
    previousPatientId.current = patientId;
  }, [formValue.patient?.id, methods]);

  useEffect(() => {
    const section = formValue.progressNoteSection;
    if (!canLinkSection || (encounterId && section && !sectionOptions.includes(section))) {
      methods.setValue('progressNoteSection', null);
    }
  }, [canLinkSection, encounterId, sectionOptions, formValue.progressNoteSection, methods]);

  useEffect(() => {
    if (!formValue.appointment || !formValue.category) {
      methods.setValue('order', null);
    }
  }, [formValue.appointment, formValue.category, methods]);

  const urlParams = useParams();
  const appointmentId = appointmentIdProp ?? urlParams['id'];
  const appointment = useAppointmentData(appointmentId);
  const visitRoute = useMatch('/in-person/:id/*');
  const visitSection = visitRoute?.params.id === appointmentId ? visitRoute?.params['*'] : undefined;
  useEffect(() => {
    if (appointment.patient && open && !prefillApplied.current.appointment) {
      previousPatientId.current = appointment.patient.id;
      methods.setValue('patient', {
        id: appointment.patient.id,
        name: getPatientLabel(appointment.patient),
      });
      methods.setValue('appointment', appointmentId);
      if (isTaskProgressNoteSection(visitSection)) {
        methods.setValue('progressNoteSection', visitSection);
      }
      prefillApplied.current.appointment = true;
    }
  }, [appointmentId, appointment.patient, methods, open, visitSection]);

  useEffect(() => {
    if (
      open &&
      initialPatient &&
      !prefillApplied.current.patient &&
      !appointment.patient &&
      !methods.getValues('patient')
    ) {
      methods.setValue('patient', initialPatient);
      prefillApplied.current.patient = true;
    }
  }, [open, initialPatient, appointment.patient, methods]);

  // useParams() returns an unstable {} outside a matched Route, so the effect deps must be the primitive params, not the object.
  const orderFullUrl = urlParams['*'];
  const serviceRequestId = urlParams['serviceRequestID'];
  const procedureId = urlParams['procedureId'];
  const dmeOrderId = urlParams['dmeOrderId'];
  const orderId = urlParams['orderId'];
  useEffect(() => {
    if (!open) {
      return;
    }
    if (orderFullUrl?.startsWith('in-house-lab-orders') && serviceRequestId) {
      methods.setValue('category', MANUAL_TASK.category.inHouseLab);
      methods.setValue('order', serviceRequestId);
    } else if (orderFullUrl?.startsWith('external-lab-orders') && serviceRequestId) {
      methods.setValue('category', MANUAL_TASK.category.externalLab);
      methods.setValue('order', serviceRequestId);
    } else if (orderFullUrl?.startsWith('nursing-orders') && serviceRequestId) {
      methods.setValue('category', MANUAL_TASK.category.nursingOrders);
      methods.setValue('order', serviceRequestId);
    } else if (orderFullUrl?.startsWith('radiology') && serviceRequestId) {
      methods.setValue('category', MANUAL_TASK.category.radiology);
      methods.setValue('order', serviceRequestId);
    } else if (procedureId) {
      methods.setValue('category', MANUAL_TASK.category.procedures);
      methods.setValue('order', procedureId);
    } else if (orderFullUrl?.startsWith('immunization/order') && orderId) {
      methods.setValue('category', MANUAL_TASK.category.immunization);
      methods.setValue('order', orderId);
    } else if (FEATURE_FLAGS.DME_ORDERS_ENABLED && orderFullUrl?.startsWith('dme') && dmeOrderId) {
      methods.setValue('category', MANUAL_TASK.category.dme);
      methods.setValue('order', dmeOrderId);
    } else {
      methods.setValue('category', null);
      methods.setValue('order', null);
    }
    methods.setValue('taskTitle', null);
    methods.setValue('taskDetails', null);
    methods.setValue('assignee', null);
    methods.setValue('location', null);
  }, [orderFullUrl, serviceRequestId, procedureId, orderId, dmeOrderId, methods, open]);

  const selectedVisitId: string | undefined = formValue.appointment || undefined;
  const [locationVisitId, setLocationVisitId] = useState<string | undefined>(undefined);
  const [previousSelectedVisitId, setPreviousSelectedVisitId] = useState(selectedVisitId);
  if (previousSelectedVisitId !== selectedVisitId) {
    setPreviousSelectedVisitId(selectedVisitId);
    setLocationVisitId(undefined);
  }
  const selectedVisitLocation = selectedVisit.location;
  const selectedVisitPending = selectedVisit.isPending;
  const selectedVisitFound = !!selectedVisit.appointment;
  useEffect(() => {
    if (!open || !selectedVisitId || selectedVisitPending || locationVisitId === selectedVisitId) {
      return;
    }
    if (selectedVisitFound) {
      methods.setValue(
        'location',
        selectedVisitLocation?.id
          ? { id: selectedVisitLocation.id, name: getLocationLabel(selectedVisitLocation) }
          : null
      );
    }
    setLocationVisitId(selectedVisitId);
  }, [
    open,
    selectedVisitId,
    selectedVisitPending,
    selectedVisitFound,
    selectedVisitLocation,
    locationVisitId,
    methods,
  ]);
  const selectedVisitLocationLoading = !!selectedVisitId && locationVisitId !== selectedVisitId;

  return (
    <InPersonModal
      color="primary.main"
      icon={null}
      showEntityPreview={false}
      open={open}
      handleClose={handleClose}
      handleConfirm={handleConfirm}
      disabled={
        !formValue.category ||
        !formValue.taskTitle?.trim() ||
        selectedVisitLocationLoading ||
        // A refill or change request is on a prescription.
        ((refillRequest || changeRequest) && !formValue.order)
      }
      disabledReason={(refillRequest || changeRequest) && !formValue.order ? 'Pick a prescription' : undefined}
      description={''}
      title={'New Task'}
      confirmText={'Create new task'}
      closeButtonText="Cancel"
      ContentComponent={
        <FormProvider {...methods}>
          <Stack minWidth="500px" spacing={1} paddingTop="8px">
            <PatientSelectInput name="patient" label="Patient" />
            <SelectInput
              name="appointment"
              label="Visit"
              options={appointmentsLoading ? [] : appointmentOptions.map((appointment) => appointment.id)}
              getOptionLabel={(option) => appointmentOptions.find((opt) => opt.id === option)?.label ?? option}
              loading={appointmentsLoading}
              disabled={!formValue.patient}
            />
            <SelectInput
              name="category"
              label="Category"
              options={Object.values(MANUAL_TASK.category).filter(
                (category) => category !== MANUAL_TASK.category.dme || FEATURE_FLAGS.DME_ORDERS_ENABLED
              )}
              getOptionLabel={(option) => TASK_CATEGORY_LABEL[option]}
              onOptionSelected={() => methods.setValue('order', null)}
              required
            />
            {isErx && FEATURE_FLAGS.SURESCRIPTS_ERX_ENABLED && (
              <Stack direction="row">
                <Tooltip title={changeRequest ? 'Uncheck Change request first' : ''}>
                  <Stack>
                    <CheckboxInput name="refillRequest" label="Refill request" disabled={changeRequest} />
                  </Stack>
                </Tooltip>
                <Tooltip title={refillRequest ? 'Uncheck Refill request first' : ''}>
                  <Stack>
                    <CheckboxInput name="changeRequest" label="Change request" disabled={refillRequest} />
                  </Stack>
                </Tooltip>
              </Stack>
            )}
            {(!isErx || refillRequest || changeRequest) && (
              <SelectInput
                name="order"
                label={isErx ? 'Prescription' : 'Order'}
                options={orderOptions.map((order) => order.id)}
                getOptionLabel={(option) => orderOptions.find((opt) => opt.id === option)?.label ?? ''}
                loading={ordersLoading}
                disabled={!formValue.appointment || !formValue.category}
                required={refillRequest || changeRequest}
              />
            )}
            <SelectInput
              name="progressNoteSection"
              label="Progress Note section"
              options={sectionOptions}
              getOptionLabel={(option) => TASK_PROGRESS_NOTE_SECTIONS[option]}
              disabled={!canLinkSection}
            />
            <TextInput name="taskTitle" label="Title" required />
            <TextInput name="taskDetails" label="Task details" />
            <Stack direction="row" spacing={1}>
              <EmployeeSelectInput name="assignee" label="Assign task to" />
              <LocationSelectInput
                name="location"
                label="Location"
                type="in-person"
                disabled={selectedVisitLocationLoading}
              />
            </Stack>
          </Stack>
        </FormProvider>
      }
    />
  );
};
