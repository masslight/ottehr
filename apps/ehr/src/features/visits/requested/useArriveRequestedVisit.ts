import { Appointment, Location, Schedule } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { useState } from 'react';
import { createAppointment, createSlot, getProcedureQuickPicks } from 'src/api/api';
import { useApiClients } from 'src/hooks/useAppClients';
import { ServiceMode } from 'utils/lib/types/common';
import { getTimezone } from 'utils/lib/utils/scheduleUtils';
import { useOystehrAPIClient } from '../shared/hooks/useOystehrAPIClient';
import {
  EXAMPLE_CHARGE_MASTER,
  getRequestedServices,
  getRequestOfAppointment,
  RequestedItem,
  RequestedServiceKind,
  RequestedVisit,
  useRequestedVisitsStore,
} from './requestedVisits';
import { RequestMappings, resolveServiceItems, useRequestMappingsStore } from './requestMappings';

// The sample requests are all priced from the example charge master, so its mappings apply.
const getExampleMappings = (): RequestMappings =>
  useRequestMappingsStore.getState().mappingsByChargeMaster[EXAMPLE_CHARGE_MASTER.id] ?? {};

/** Adds what was requested to a visit whose patient has arrived. */
const useFillRequestedVisit = (): ((request: RequestedVisit, encounterId: string) => Promise<void>) => {
  const { oystehrZambda } = useApiClients();
  const apiClient = useOystehrAPIClient();
  const addArrival = useRequestedVisitsStore((state) => state.addArrival);

  const fillChart = async (request: RequestedVisit, encounterId: string): Promise<void> => {
    if (!apiClient || !oystehrZambda) throw new Error('API clients are not ready');
    const services = getRequestedServices(request);
    // Only the charge master's code is billed; codes carried by the mapped quick picks are not added on top.
    const saved = await apiClient.saveChartData({
      encounterId,
      cptCodes: services.map(({ code, display }) => ({ code, display })),
    });
    const savedCodes = saved.chartData.cptCodes ?? [];

    const mappings = getExampleMappings();
    const hasMappedProcedures = services.some(({ id }) => mappings[id]?.procedures.length);
    const quickPicks = hasMappedProcedures ? (await getProcedureQuickPicks(oystehrZambda)).quickPicks : [];

    const procedures = services.flatMap((service) =>
      resolveServiceItems(service, 'procedure', mappings).map(({ id, name }, index) => {
        const quickPick = quickPicks.find((pick) => pick.id === id);
        return {
          // Nothing has been performed yet, so a quick pick's outcome fields (complications, patient
          // response, consent) are left for the provider to document.
          procedureType: quickPick?.procedureType ?? name,
          bodySite: quickPick?.bodySite,
          bodySide: quickPick?.bodySide,
          technique: quickPick?.technique,
          cptCodes: index === 0 ? savedCodes.filter((savedCode) => savedCode.code === service.code) : [],
          procedureDetails: `${name}. Requested by ${request.organizationName}; not performed yet.`,
        };
      })
    );
    if (procedures.length > 0) await apiClient.saveChartData({ encounterId, procedures });
  };

  return async (request, encounterId) => {
    const mappings = getExampleMappings();
    const itemsOf = (kind: RequestedServiceKind): RequestedItem[] =>
      getRequestedServices(request).flatMap((service) =>
        resolveServiceItems(service, kind, mappings).map(({ name }) => ({ name, serviceId: service.id }))
      );
    addArrival({ requestId: request.id, encounterId, tests: itemsOf('test'), medications: itemsOf('medication') });
    try {
      await fillChart(request, encounterId);
      enqueueSnackbar('Patient arrived. Requested services were added to the visit.', { variant: 'success' });
    } catch (error) {
      console.error('error adding requested services to the visit', error);
      enqueueSnackbar('Patient arrived, but some requested services could not be added to the chart.', {
        variant: 'warning',
      });
    }
  };
};

/** For an arrived pre-booked visit: adds what was requested, if it was booked from a request. */
export const useFillBookedRequest = (): ((appointmentId: string, encounterId: string) => Promise<void>) => {
  const { oystehr } = useApiClients();
  const fillRequestedVisit = useFillRequestedVisit();

  return async (appointmentId, encounterId) => {
    if (!oystehr) throw new Error('API clients are not ready');
    const { arrivals } = useRequestedVisitsStore.getState();
    if (arrivals.some((arrival) => arrival.encounterId === encounterId)) return;
    try {
      const appointment = await oystehr.fhir.get<Appointment>({ resourceType: 'Appointment', id: appointmentId });
      const request = getRequestOfAppointment(appointment);
      if (request) await fillRequestedVisit(request, encounterId);
    } catch (error) {
      // The patient is checked in already, so this must not look like a failed arrival.
      console.error('error looking up the request of the visit', error);
    }
  };
};

/**
 * Turns a requested visit into an arrived one: creates a walk-in visit at the location, then fills
 * the chart with the requested procedures and the charge master's billing codes.
 */
export const useArriveRequestedVisit = (
  onArrived: () => void
): { arrive: (request: RequestedVisit, locationId: string | undefined) => Promise<void>; arrivingId?: string } => {
  const { oystehr, oystehrZambda } = useApiClients();
  const fillRequestedVisit = useFillRequestedVisit();
  const [arrivingId, setArrivingId] = useState<string>();

  const createVisit = async (request: RequestedVisit, locationId: string): Promise<string> => {
    if (!oystehr || !oystehrZambda) throw new Error('API clients are not ready');
    const resources = (
      await oystehr.fhir.search<Location | Schedule>({
        resourceType: 'Location',
        params: [
          { name: '_id', value: locationId },
          { name: '_revinclude', value: 'Schedule:actor:Location' },
        ],
      })
    ).unbundle();
    const schedule = resources.find((resource): resource is Schedule => resource.resourceType === 'Schedule');
    if (!schedule?.id) throw new Error(`Location ${locationId} has no schedule`);

    const slot = await createSlot(
      {
        scheduleId: schedule.id,
        startISO: DateTime.now().setZone(getTimezone(schedule)).toISO() ?? '',
        lengthInMinutes: 15,
        serviceModality: ServiceMode['in-person'],
        walkin: true,
        serviceCategoryCode: request.serviceCategory,
      },
      oystehrZambda
    );
    const { encounterId } = await createAppointment(oystehrZambda, {
      patient: {
        ...request.patient,
        newPatient: true,
        reasonForVisit: request.reason,
        reasonAdditional: request.reasonAdditional,
      },
      slotId: slot.id!,
    });
    return encounterId;
  };

  const arrive = async (request: RequestedVisit, locationId: string | undefined): Promise<void> => {
    if (!locationId) {
      enqueueSnackbar('Please select a location for the visit', { variant: 'error' });
      return;
    }
    setArrivingId(request.id);
    try {
      const encounterId = await createVisit(request, locationId);
      // The visit exists from here on, so the request is done even when filling the chart fails.
      await fillRequestedVisit(request, encounterId);
      onArrived();
    } catch (error) {
      console.error('error creating a visit from the request', error);
      enqueueSnackbar('The visit could not be created. Please try again.', { variant: 'error' });
    } finally {
      setArrivingId(undefined);
    }
  };

  return { arrive, arrivingId };
};
