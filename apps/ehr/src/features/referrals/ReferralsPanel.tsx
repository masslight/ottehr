import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Chip, Skeleton, Typography, useTheme } from '@mui/material';
import { FC, ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { AccordionCard } from 'src/components/AccordionCard';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useReferralDraftStore } from 'src/state/draft-data.store';
import { ReferralDiagnosis, ReferralDTO } from 'utils/lib/types/api/referrals/referrals.types';
import { ReferralForm } from './ReferralForm';
import { REFERRAL_ID_PARAM, referralElementId } from './referralPaths';
import { ReferralFaxDialog, useReferralFax } from './useReferralFax';

export interface ReferralListState {
  expandedId?: string;
  toggle: (referralId: string) => void;
  sendFax: (referralId: string) => void;
}

interface ReferralsPanelProps {
  dataTestId: string;
  referrals: ReferralDTO[];
  isLoading: boolean;
  emptyText: string;
  patientId?: string;
  encounterId?: string;
  appointmentId?: string;
  diagnosisQuickPicks?: ReferralDiagnosis[];
  onDiagnosesAdded?: (diagnoses: ReferralDiagnosis[]) => void;
  newReferralHeader?: ReactNode;
  children: (list: ReferralListState) => ReactNode;
}

export const ReferralsPanel: FC<ReferralsPanelProps> = ({
  dataTestId,
  referrals,
  isLoading,
  emptyText,
  patientId,
  encounterId,
  appointmentId,
  diagnosisQuickPicks,
  onDiagnosesAdded,
  newReferralHeader,
  children,
}) => {
  const theme = useTheme();
  const [searchParams] = useSearchParams();
  const { key: navigationKey } = useLocation();
  const linkedId = searchParams.get(REFERRAL_ID_PARAM) ?? undefined;
  const [adding, setAdding] = useState(() => !!encounterId && useReferralDraftStore.getState().hasDraft(encounterId));
  const [expandedId, setExpandedId] = useState(linkedId);
  const revealedNavigation = useRef<string | undefined>(undefined);
  const { controller, sendFax } = useReferralFax();
  const toggle = (referralId: string): void =>
    setExpandedId((current) => (current === referralId ? undefined : referralId));

  useEffect(() => {
    if (
      !linkedId ||
      revealedNavigation.current === navigationKey ||
      !referrals.some((referral) => referral.id === linkedId)
    ) {
      return;
    }
    revealedNavigation.current = navigationKey;
    setExpandedId(linkedId);
    document.getElementById(referralElementId(linkedId))?.scrollIntoView({ block: 'center' });
  }, [linkedId, navigationKey, referrals]);

  return (
    <AccordionCard
      dataTestId={dataTestId}
      label={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="h6" color={theme.palette.primary.dark}>
            Referrals
          </Typography>
          {referrals.length > 0 && <Chip size="small" label={referrals.length} />}
        </Box>
      }
      headerItem={
        patientId ? (
          <Button
            size="small"
            variant="text"
            startIcon={<AddIcon fontSize="small" />}
            disabled={adding}
            onClick={() => setAdding(true)}
            sx={{ textTransform: 'none' }}
            data-testid={dataTestIds.referrals.addButton}
          >
            Add referral
          </Button>
        ) : undefined
      }
    >
      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {isLoading && <Skeleton variant="rounded" height={36} />}
        {adding && patientId && (
          <Box sx={{ border: 1, borderColor: 'primary.main', borderRadius: 1 }}>
            {newReferralHeader}
            <ReferralForm
              patientId={patientId}
              encounterId={encounterId}
              appointmentId={appointmentId}
              diagnosisQuickPicks={diagnosisQuickPicks}
              onDiagnosesAdded={onDiagnosesAdded}
              onSaved={(saved) => {
                setAdding(false);
                setExpandedId(saved.id);
              }}
              onDiscard={() => setAdding(false)}
              onSendFax={sendFax}
            />
          </Box>
        )}
        {referrals.length > 0 && children({ expandedId, toggle, sendFax })}
        {!isLoading && referrals.length === 0 && !adding && <Typography color="text.secondary">{emptyText}</Typography>}
      </Box>
      <ReferralFaxDialog controller={controller} />
    </AccordionCard>
  );
};
