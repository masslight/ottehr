import { Box } from '@mui/material';
import { FC, useCallback, useMemo, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { PatientDocumentsExplorer } from 'src/features/visits/shared/components/patient/docs/PatientDocumentsExplorer';
import {
  isDocumentSendable,
  resolveDocumentVisit,
} from 'src/features/visits/shared/components/patient/docs/PatientDocumentsExplorerTable';
import { PatientDocumentInfo } from 'src/hooks/useGetPatientDocs';
import { usePatientVisitOptions } from 'src/hooks/usePatientVisitOptions';
import { isReferralDocumentFolderAllowed, REFERRAL_DOCUMENT_FOLDERS } from 'utils/lib/fhir/referral';
import { REFERRAL_MAX_EARLIER_DOCUMENTS, ReferralEarlierDocument } from 'utils/lib/types/api/referrals/referrals.types';

const isDocumentAllowed = (folderName: string, document: PatientDocumentInfo): boolean =>
  isReferralDocumentFolderAllowed(folderName, !!document.isLabResult) && isDocumentSendable(document);

interface ReferralDocumentsPickerDialogProps {
  patientId: string;
  encounterId?: string;
  selected: ReferralEarlierDocument[];
  onClose: () => void;
  onAdd: (documents: ReferralEarlierDocument[]) => void;
}

export const ReferralDocumentsPickerDialog: FC<ReferralDocumentsPickerDialogProps> = ({
  patientId,
  encounterId,
  selected,
  onClose,
  onAdd,
}) => {
  const { visitsByEncounterId, visitsByAppointmentId } = usePatientVisitOptions(patientId);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => selected.map((document) => document.id));
  const [documentsById, setDocumentsById] = useState<ReadonlyMap<string, PatientDocumentInfo>>(new Map());

  const onSelectionChange = useCallback((ids: string[], documents: ReadonlyMap<string, PatientDocumentInfo>): void => {
    setSelectedIds(ids);
    setDocumentsById(documents);
  }, []);

  // Read once: the explorer takes its initial selection and preset when it mounts.
  const picker = useMemo(
    () => ({
      folderNames: REFERRAL_DOCUMENT_FOLDERS,
      isDocumentAllowed,
      excludeEncounterId: encounterId,
      initialSelectedIds: selected.map((document) => document.id),
      preselectLatestVisit: !encounterId && selected.length === 0,
      onSelectionChange,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const tooMany = selectedIds.length > REFERRAL_MAX_EARLIER_DOCUMENTS;

  const handleAdd = (): void => {
    // Over the limit the footer already says why; Add stays clickable and does nothing until it is fixed.
    if (tooMany) return;
    const toChip = (id: string): ReferralEarlierDocument | undefined => {
      const document = documentsById.get(id);
      if (!document) return selected.find((chip) => chip.id === id);
      const visit = resolveDocumentVisit(document, visitsByEncounterId, visitsByAppointmentId);
      return { id, title: document.docName, date: document.whenAddedDate, visitDate: visit?.dateTime };
    };
    const kept = selected.map((chip) => chip.id).filter((id) => selectedIds.includes(id));
    const added = selectedIds.filter((id) => !kept.includes(id));
    onAdd([...kept, ...added].map(toChip).filter((chip): chip is ReferralEarlierDocument => !!chip));
  };

  return (
    <AppDialog
      variant="form"
      size="l"
      open
      onClose={onClose}
      title="Add documents to referral"
      data-testid={dataTestIds.referrals.documentsPicker}
      footerNote={
        <Box component="span" sx={{ color: tooMany ? 'error.main' : undefined }}>
          {selectedIds.length} {selectedIds.length === 1 ? 'document' : 'documents'} selected
          {tooMany && `. A referral can include at most ${REFERRAL_MAX_EARLIER_DOCUMENTS} documents.`}
        </Box>
      }
      primary={{
        label: 'Add Documents',
        onClick: handleAdd,
        'data-testid': dataTestIds.referrals.documentsPickerAddButton,
      }}
    >
      <Box sx={{ pt: 1 }}>
        <PatientDocumentsExplorer patientId={patientId} picker={picker} />
      </Box>
    </AppDialog>
  );
};
