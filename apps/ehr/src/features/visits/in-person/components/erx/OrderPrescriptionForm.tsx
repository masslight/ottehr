import { Add } from '@mui/icons-material';
import { Box, Button, Divider, FormHelperText, Stack, Tooltip, Typography, useTheme } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { FC, useState } from 'react';
import { AccordionCard } from 'src/components/AccordionCard';
import { RoundedButton } from 'src/components/RoundedButton';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { getFirstName } from 'utils/lib/fhir/patient';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { PharmacySearchResult } from 'utils/lib/types/api/erx-search.types';
import { SectionHeading } from '../../../shared/components/NoteSectionHeading';
import { AllergiesContainer } from '../../../shared/components/review-tab/components/AllergiesContainer';
import { MedicationsContainer } from '../../../shared/components/review-tab/components/MedicationsContainer';
import { useChartData } from '../../../shared/hooks/useChartData';
import { useChartSection } from '../../../shared/hooks/useChartSection';
import { usePreferredPharmacy } from '../../../shared/hooks/useErxPharmacies';
import { useGetAppointmentAccessibility } from '../../../shared/hooks/useGetAppointmentAccessibility';
import { useOrderPrescription } from '../../../shared/hooks/useOrderPrescription';
import { useAppointmentData, useSaveChartData } from '../../../shared/stores/appointment/appointment.store';
import { PopoverBlank, Sentence } from '../procedures/narrative/InlineBlanks';
import { PharmacySearch } from './PharmacySearch';
import { patientAddressAndPhone } from './prescriptionDialogs';
import {
  controlledDrugErrors,
  emptyPrescriptionLine,
  PrescriptionLine,
  prescriptionLineErrors,
  prescriptionLineToOrder,
  prescriptionVitals,
  sentVitalText,
} from './prescriptionLines';
import { PrescriptionSentences } from './PrescriptionSentences';
import {
  useErxSendDataFailed,
  useErxSendDataLoading,
  useVisitAllergies,
  useVisitHeight,
  useVisitVitalsLoad,
  useVisitWeight,
} from './useVisitWeight';

// Layout from the procedure page: the side column sits beside the form once the page is wide enough.
const SIDE_COLUMN_WIDTH = 340;
const SIDE_COLUMN_MIN_WIDTH = 280;
const FORM_COLUMN_MIN_WIDTH = 420;
const COLUMN_GAP_PX = 16;
const SIDE_COLUMN_QUERY = `@container (min-width: ${FORM_COLUMN_MIN_WIDTH + COLUMN_GAP_PX + SIDE_COLUMN_MIN_WIDTH}px)`;

/** Why the form's buttons are off on a signed visit. */
const SIGNED = 'The visit is signed';

/** The eRx order form: the pharmacy, then the prescriptions sent to it, beside what's sent about the patient. */
export const OrderPrescriptionForm: FC = () => {
  const theme = useTheme();
  const { patient, encounter } = useAppointmentData();
  const encounterId = encounter?.id;
  const patientContact = patientAddressAndPhone(patient);
  const weight = useVisitWeight();
  const height = useVisitHeight();
  const vitals = prescriptionVitals(height, weight);
  const vitalsLoad = useVisitVitalsLoad();
  const allergies = useVisitAllergies();
  // Sending waits for what goes with it, so a prescription never goes out as if the patient had no allergies.
  const sendDataLoading = useErxSendDataLoading();
  const sendDataFailed = useErxSendDataFailed();
  const user = useEvolveUser();
  const { isAppointmentReadOnly: readOnly } = useGetAppointmentAccessibility();
  const { mutateAsync: orderPrescription } = useOrderPrescription();
  const { data: plan, refetch: refetchPrescriptions } = useChartSection('plan', {});
  const { chartData, setPartialChartData } = useChartData({});
  const { mutateAsync: saveChartData } = useSaveChartData();
  const visitDiagnoses = chartData?.diagnosis ?? [];

  const [lines, setLines] = useState<PrescriptionLine[]>(() => [emptyPrescriptionLine()]);
  const [sendAttempted, setSendAttempted] = useState(false);
  const [sending, setSending] = useState(false);

  // Until a pharmacy is picked (or after Clear Form), the line reads the saved one, when it matches the directory.
  const savedPharmacy = plan?.preferredPharmacies?.find((item) => item.primary) ?? plan?.preferredPharmacies?.[0];
  const { data: preferred } = usePreferredPharmacy(patient?.id, savedPharmacy);
  const several = preferred && 'several' in preferred ? preferred : undefined;
  const preferredPharmacy = preferred && 'several' in preferred ? null : preferred;
  const [pickedPharmacy, setPickedPharmacy] = useState<PharmacySearchResult | null>(null);
  const pharmacy = pickedPharmacy ?? preferredPharmacy ?? null;
  // The pharmacies this visit's prescriptions went to, once each.
  const sentBefore = (plan?.prescribedMedications ?? []).flatMap((item, i, all) =>
    item.pharmacyId && all.findIndex((other) => other.pharmacyId === item.pharmacyId) === i
      ? [{ ncpdpId: item.pharmacyId }]
      : []
  );

  const updateLine = (key: number, next: PrescriptionLine): void =>
    setLines((current) => current.map((line) => (line.key === key ? next : line)));

  const clearForm = (): void => {
    setLines([emptyPrescriptionLine()]);
    setPickedPharmacy(null);
    setSendAttempted(false);
  };

  /** One chart save for every new diagnosis: the visit's first diagnosis becomes its primary one. */
  const addDiagnosesToVisit = async (diagnoses: { code: string; display: string }[]): Promise<void> => {
    const existing = chartData?.diagnosis ?? [];
    const fresh = diagnoses.filter(
      (diagnosis, i) =>
        diagnoses.findIndex((other) => other.code === diagnosis.code) === i &&
        !existing.some((item) => item.code === diagnosis.code)
    );
    if (!fresh.length) return;
    const hasPrimary = existing.some((item) => item.isPrimary);
    const prepared = fresh.map((diagnosis, i) => ({ ...diagnosis, isPrimary: !hasPrimary && i === 0 }));
    try {
      const saved = await saveChartData({ diagnosis: prepared });
      setPartialChartData({ diagnosis: [...existing, ...(saved.chartData.diagnosis ?? [])] });
    } catch (error) {
      console.error(`Error adding prescription diagnoses to the visit: ${error}`);
      enqueueSnackbar('The prescription diagnosis could not be added to the visit. Please add it on the Assessment.', {
        variant: 'warning',
      });
    }
  };

  // The order endpoint takes one prescription, so each line is sent in turn; a sent line leaves the form, so a
  // failure part-way leaves exactly the unsent ones to try again.
  const send = async (): Promise<void> => {
    setSendAttempted(true);
    if (!pharmacy || lines.some((line) => prescriptionLineErrors(line).length > 0)) return;
    const practitionerId = user?.profileResource?.id;
    if (!patient?.id || !encounterId || !practitionerId) {
      enqueueSnackbar('The patient, encounter or provider could not be determined. Please reload and try again.', {
        variant: 'error',
      });
      return;
    }
    const context = {
      patientId: patient.id,
      practitionerId,
      encounterId,
      pharmacy,
      vitals,
      allergies,
    };
    setSending(true);
    const sent: PrescriptionLine[] = [];
    try {
      for (const line of lines) {
        await orderPrescription(prescriptionLineToOrder(line, context));
        sent.push(line);
        setLines((current) => current.filter((item) => item.key !== line.key));
      }
      enqueueSnackbar(sent.length === 1 ? 'Prescription sent' : `${sent.length} prescriptions sent`, {
        variant: 'success',
      });
      setLines([emptyPrescriptionLine()]);
      setSendAttempted(false);
    } catch (error) {
      console.error(`Error ordering prescription: ${error}`);
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'An error occurred while sending the prescription. Please try again.';
      enqueueSnackbar(sent.length ? `${sent.length} of ${lines.length} prescriptions sent. ${message}` : message, {
        variant: 'error',
      });
    } finally {
      setSending(false);
      await addDiagnosesToVisit(sent.flatMap((line) => (line.diagnosis ? [line.diagnosis] : [])));
      if (sent.length) await refetchPrescriptions();
    }
  };

  const isPreferred = pharmacy != null && preferredPharmacy?.ncpdpId === pharmacy.ncpdpId;

  return (
    <Box sx={{ containerType: 'inline-size' }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          gap: `${COLUMN_GAP_PX}px`,
          alignItems: 'start',
          [SIDE_COLUMN_QUERY]: {
            gridTemplateColumns: `minmax(${FORM_COLUMN_MIN_WIDTH}px, 1fr) minmax(${SIDE_COLUMN_MIN_WIDTH}px, ${SIDE_COLUMN_WIDTH}px)`,
          },
        }}
      >
        <AccordionCard>
          <Stack spacing={1.5} style={{ padding: '24px' }}>
            <Typography
              component="h3"
              sx={{
                fontSize: '12px',
                fontWeight: 500,
                textTransform: 'uppercase',
                color: theme.palette.primary.dark,
              }}
            >
              Pharmacy
            </Typography>
            <Sentence>
              Send to{' '}
              <PopoverBlank
                label="pharmacy"
                title="Pharmacy"
                // The search's own field says "Pharmacy".
                hideTitle
                value={pharmacy?.name}
                need
                readOnly={readOnly}
              >
                {(close) => (
                  <PharmacySearch
                    onPick={(next) => {
                      setPickedPharmacy(next);
                      close();
                    }}
                    onFile={
                      savedPharmacy && {
                        firstName: patient && getFirstName(patient),
                        saved: savedPharmacy,
                        pharmacy: preferredPharmacy,
                        several,
                      }
                    }
                    sentBefore={sentBefore}
                  />
                )}
              </PopoverBlank>
              {pharmacy && (
                <>
                  {isPreferred && ' (preferred)'},{' '}
                  <Box component="span" sx={{ color: 'text.secondary' }}>
                    {[pharmacy.address, formatPhoneNumberDisplay(pharmacy.phone)].filter(Boolean).join(' · ')}
                  </Box>
                </>
              )}
              .
            </Sentence>
            {sendAttempted && !pharmacy && (
              <FormHelperText error sx={{ mt: '-8px' }}>
                Pick a pharmacy.
              </FormHelperText>
            )}

            <Typography
              component="h3"
              sx={{
                fontSize: '12px',
                fontWeight: 500,
                textTransform: 'uppercase',
                color: theme.palette.primary.dark,
              }}
            >
              Prescriptions
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {lines.map((line, index) => (
                <PrescriptionSentences
                  key={line.key}
                  line={line}
                  index={index}
                  onChange={(next) => updateLine(line.key, next)}
                  onRemove={
                    lines.length > 1
                      ? () => setLines((current) => current.filter((item) => item.key !== line.key))
                      : undefined
                  }
                  visitDiagnoses={visitDiagnoses}
                  // A controlled drug's error shows as soon as it's picked; the rest once Send is tried.
                  errors={sendAttempted ? prescriptionLineErrors(line) : controlledDrugErrors(line)}
                  readOnly={readOnly}
                />
              ))}
            </Box>
            {!readOnly && (
              <Button
                size="small"
                startIcon={<Add />}
                sx={{ alignSelf: 'flex-start', textTransform: 'none' }}
                onClick={() => setLines((current) => [...current, emptyPrescriptionLine()])}
              >
                Add another prescription
              </Button>
            )}

            <Divider orientation="horizontal" />

            {!readOnly && sendDataFailed && (
              <Typography variant="body2" color="warning.dark">
                {sendDataFailed}
              </Typography>
            )}
            <Box
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <Tooltip title={readOnly ? SIGNED : sending ? 'Sending…' : ''}>
                <span>
                  <RoundedButton color="primary" onClick={clearForm} disabled={readOnly || sending}>
                    Clear Form
                  </RoundedButton>
                </span>
              </Tooltip>
              <Tooltip title={readOnly ? SIGNED : sendDataLoading ? 'Loading allergies and vitals' : ''}>
                <span>
                  <RoundedButton
                    color="primary"
                    variant="contained"
                    disabled={readOnly || sendDataLoading}
                    loading={sending}
                    onClick={() => void send()}
                  >
                    {lines.length === 1 ? 'Send Prescription' : `Send ${lines.length} Prescriptions`}
                  </RoundedButton>
                </span>
              </Tooltip>
            </Box>
          </Stack>
        </AccordionCard>

        <Box sx={{ [SIDE_COLUMN_QUERY]: { position: 'sticky', top: 16 } }}>
          <AccordionCard>
            <Stack spacing={1.5} style={{ padding: '24px' }}>
              {/* Read-only: what's sent about the patient that the visit header doesn't show, or shows unlike sent
                  (the header's weight has no date and may be in lbs). */}
              <Box>
                <SectionHeading>Patient Info</SectionHeading>
                {patientContact.address && (
                  <Typography>
                    <Box component="span" color="text.secondary">
                      Address:
                    </Box>{' '}
                    {patientContact.address}
                  </Typography>
                )}
                {patientContact.phone && (
                  <Typography>
                    <Box component="span" color="text.secondary">
                      Phone:
                    </Box>{' '}
                    {patientContact.phone}
                  </Typography>
                )}
                <Typography>
                  <Box component="span" color="text.secondary">
                    Height:
                  </Box>{' '}
                  {sentVitalText(vitals?.height, vitalsLoad)}
                </Typography>
                <Typography>
                  <Box component="span" color="text.secondary">
                    Weight:
                  </Box>{' '}
                  {sentVitalText(vitals?.weight, vitalsLoad)}
                </Typography>
              </Box>
              <AllergiesContainer />
              <MedicationsContainer />
            </Stack>
          </AccordionCard>
        </Box>
      </Box>
    </Box>
  );
};
