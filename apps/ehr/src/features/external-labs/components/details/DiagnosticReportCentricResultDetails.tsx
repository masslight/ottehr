import { FC, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { updateLabOrderResources } from 'src/api/api';
import DetailPageContainer from 'src/features/common/DetailPageContainer';
import { withEncounterIdParam } from 'src/features/visits/in-person/routing/helpers';
import { useApiClients } from 'src/hooks/useAppClients';
import { ReflexLabDTO, TaskReviewedParameters } from 'utils/lib/types/data/labs/labs.types';
import { useExternalLabsUrls } from '../../embed/externalLabsUrls';
import { LabBreadcrumbs } from '../labs-orders/LabBreadcrumbs';
import { DetailsWithResults } from './DetailsWithResults';

interface DiagnosticReportCentricResultDetailsProps {
  results: ReflexLabDTO;
  loadingOrders: boolean;
  appointmentId: string;
}

export const DiagnosticReportCentricResultDetails: FC<DiagnosticReportCentricResultDetailsProps> = ({
  results,
  loadingOrders,
  appointmentId,
}) => {
  const [markingAsReviewed, setMarkingAsReviewed] = useState<boolean>(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const encounterIdParam = searchParams.get('encounterId');
  const { oystehrZambda } = useApiClients();
  const { isEmbed, listUrl } = useExternalLabsUrls();
  const labListUrl = withEncounterIdParam(listUrl(appointmentId), encounterIdParam);

  const markAsReviewed = async (input: TaskReviewedParameters): Promise<void> => {
    if (oystehrZambda) {
      const { taskId, diagnosticReportId } = input;
      try {
        setMarkingAsReviewed(true);
        await updateLabOrderResources(oystehrZambda, {
          taskId,
          serviceRequestId: undefined,
          diagnosticReportId,
          event: 'reviewed',
        });
        navigate(labListUrl);
      } catch (e) {
        console.log('error: ', e);
      } finally {
        setMarkingAsReviewed(false);
      }
    } else {
      console.log('error making as reviewed');
    }
  };

  return (
    <DetailPageContainer>
      <LabBreadcrumbs sectionName={results.testItem}>
        <DetailsWithResults
          labOrder={results}
          markTaskAsReviewed={markAsReviewed}
          loading={loadingOrders || markingAsReviewed}
          // An embed link can open this page first, so back goes to the lab list rather than browser history.
          onBack={() => (isEmbed ? navigate(labListUrl) : navigate(-1))}
        />
      </LabBreadcrumbs>
    </DetailPageContainer>
  );
};
