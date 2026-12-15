import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { FC, useRef } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { readLegacyChartData } from 'src/features/visits/shared/hooks/legacyChartData';
import { useChartData } from 'src/features/visits/shared/hooks/useChartData';
import { useGetAppointmentAccessibility } from 'src/features/visits/shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData, useSaveChartData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { ReferralDiagnosis } from 'utils/lib/types/api/referrals/referrals.types';
import { CHART_DIAGNOSES_ERROR } from './referralForm.helpers';
import { ReferralRow } from './ReferralRow';
import { useReferralsQuery } from './referrals.queries';
import { ReferralsPanel } from './ReferralsPanel';

export const ReferralsCard: FC = () => {
  const queryClient = useQueryClient();
  const { appointment, encounter, resources } = useAppointmentData();
  const { chartData, chartDataSetState } = useChartData();
  const { isAppointmentReadOnly } = useGetAppointmentAccessibility();
  const { mutateAsync: saveChartData } = useSaveChartData();
  const addingToChart = useRef(new Set<string>());
  const encounterId = encounter?.id;
  const { data, isLoading } = useReferralsQuery(encounterId ? { encounterId } : undefined);
  const referrals = data?.referrals ?? [];
  const diagnosisQuickPicks = chartData?.diagnosis;

  const addDiagnosesToChart = (diagnoses: ReferralDiagnosis[]): void => {
    if (isAppointmentReadOnly) return;
    const latest = encounterId ? readLegacyChartData(queryClient, encounterId) : undefined;
    const charted = (latest ?? chartData)?.diagnosis ?? [];
    const missing = diagnoses.filter(
      ({ code }) => !charted.some((diagnosis) => diagnosis.code === code) && !addingToChart.current.has(code)
    );
    if (!missing.length) return;
    missing.forEach(({ code }) => addingToChart.current.add(code));
    saveChartData({ diagnosis: missing.map(({ code, display }) => ({ code, display, isPrimary: false })) })
      .then(({ chartData: saved }) =>
        chartDataSetState(({ chartData: current }) => {
          const currentDiagnoses = current?.diagnosis ?? [];
          const added = (saved.diagnosis ?? []).filter(
            ({ code }) => !currentDiagnoses.some((diagnosis) => diagnosis.code === code)
          );
          return { chartData: current && { ...current, diagnosis: [...currentDiagnoses, ...added] } };
        })
      )
      .catch((error) => {
        console.error(error);
        enqueueSnackbar(CHART_DIAGNOSES_ERROR, { variant: 'error' });
      })
      .finally(() => missing.forEach(({ code }) => addingToChart.current.delete(code)));
  };

  return (
    <ReferralsPanel
      key={encounterId}
      dataTestId={dataTestIds.referrals.card}
      referrals={referrals}
      isLoading={isLoading}
      emptyText="No referrals for this visit."
      patientId={resources?.patient?.id}
      encounterId={encounterId}
      appointmentId={appointment?.id}
      diagnosisQuickPicks={diagnosisQuickPicks}
      onDiagnosesAdded={addDiagnosesToChart}
    >
      {({ expandedId, toggle, sendFax }) =>
        referrals.map((referral) => (
          <ReferralRow
            key={referral.id}
            referral={referral}
            expanded={expandedId === referral.id}
            onToggle={() => toggle(referral.id)}
            onSendFax={sendFax}
            diagnosisQuickPicks={diagnosisQuickPicks}
            onDiagnosesAdded={addDiagnosesToChart}
          />
        ))
      }
    </ReferralsPanel>
  );
};
