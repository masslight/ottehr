import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { Box, Typography } from '@mui/material';
import React from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { NOTE_TYPE } from 'utils/lib/types/api/chart-data/chart-data.types';
import { GenericNoteList } from '../../shared/components/generic-notes-list/GenericNoteList';
import { GenericNotesConfig } from '../../shared/components/generic-notes-list/types';

export const useInternalNotesModal = (): {
  isOpen: boolean;
  openModal: () => void;
  closeModal: () => void;
  InternalNotesModal: React.FC<InternalNotesModalProps>;
} => {
  const [isOpen, setIsOpen] = React.useState(false);

  const openModal = (): void => setIsOpen(true);
  const closeModal = (): void => setIsOpen(false);

  return {
    isOpen,
    openModal,
    closeModal,
    InternalNotesModal,
  };
};

interface InternalNotesModalProps {
  open: boolean;
  onClose: () => void;
}

const InternalNotesModal: React.FC<InternalNotesModalProps> = ({ open, onClose }) => {
  return (
    <AppDialog variant="form" size="m" open={open} onClose={onClose} title="Internal notes">
      <Box display="flex" alignItems="center">
        <VisibilityOffIcon color="primary" />
        <Typography variant="body2" color="textSecondary" sx={{ ml: 1 }}>
          Not visible to the patient
        </Typography>
      </Box>
      {/* The notes list brings its own top margin. */}
      <Box sx={{ mt: -3 }}>
        <InternalNotes />
      </Box>
    </AppDialog>
  );
};

const internalNotesConfig: GenericNotesConfig = {
  apiConfig: {
    type: NOTE_TYPE.INTERNAL,
  },
  locales: {
    entityLabel: 'internal note',
    editModalTitle: 'Edit internal note',
    editModalPlaceholder: 'Internal Note',
    getAddButtonText: (isSaving: boolean) => (isSaving ? 'Saving Internal Note...' : 'Save Internal Note'),
    getMoreButtonText: (isMoreEntitiesShown: boolean) => (isMoreEntitiesShown ? 'See less' : 'See more'),
    getDeleteModalTitle: (entityLabel: string) => `Delete ${entityLabel}`,
    getDeleteModalContent: (entityLabel: string) => `Are you sure you want to permanently delete this ${entityLabel}?`,
    getKeepButtonText: () => 'Cancel',
    getDeleteButtonText: (isDeleting: boolean) => (isDeleting ? 'Deleting...' : 'Delete Note'),
    getLeaveButtonText: () => 'Cancel',
    getSaveButtonText: (isSaving: boolean) => (isSaving ? 'Saving...' : 'Save'),
    getErrorMessage: (action: string, entityLabel: string) =>
      `Error during ${entityLabel} ${action}. Please try again.`,
    getGenericErrorMessage: () => 'An error occurred while saving the information. Please try again.',
  },
};

export const InternalNotes: React.FC = () => (
  <GenericNoteList
    separateEncounterNotes={false}
    apiConfig={internalNotesConfig.apiConfig}
    locales={internalNotesConfig.locales}
  />
);
