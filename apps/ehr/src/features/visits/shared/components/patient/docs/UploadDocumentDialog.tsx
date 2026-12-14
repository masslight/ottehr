import UploadFileIcon from '@mui/icons-material/UploadFile';
import { Button, MenuItem, Stack, styled, TextField, Typography } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ChangeEvent, FC, useEffect, useMemo, useRef, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { ScannerModal } from 'src/components/ScannerModal';
import {
  parsePatientDocsFolders,
  PatientDocumentsFolder,
  useGetPatientDocsFolders,
  usePatientDocsActions,
} from 'src/hooks/useGetPatientDocs';
import { useCommandPaletteStore } from 'src/state/command-palette.store';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import { parseSyntheticFolderId } from 'utils/lib/types/data/custom-folder.types';

const FileAttachmentHiddenInput = styled('input')({
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  height: 1,
  overflow: 'hidden',
  position: 'absolute',
  bottom: 0,
  left: 0,
  whiteSpace: 'nowrap',
  width: 1,
});

const VALID_FILE_NAME_PATTERN = /^[a-zA-Z0-9+!\-_'().@$ ]+$/;
const INVALID_FILE_NAME_MESSAGE =
  "Invalid file name. Only letters, numbers, spaces, and these characters are allowed: + ! - _ ' ( ) . @ $";

const validateFileName = (fileName: string): string | undefined =>
  VALID_FILE_NAME_PATTERN.test(fileName) ? undefined : INVALID_FILE_NAME_MESSAGE;

export type UploadDocumentMode = 'upload' | 'scan';

interface UploadDocumentDialogProps {
  open: boolean;
  mode: UploadDocumentMode;
  onClose: () => void;
  patientId: string;
  encounterId?: string;
  defaultFolderId?: string;
  onUploaded?: (folder: PatientDocumentsFolder) => void;
}

export const UploadDocumentDialog: FC<UploadDocumentDialogProps> = ({
  open,
  mode,
  onClose,
  patientId,
  encounterId,
  defaultFolderId,
  onUploaded,
}) => {
  const { data, isLoading: isLoadingFolders, isError: foldersFailed } = useGetPatientDocsFolders({ patientId });
  const folders = useMemo(
    () =>
      (data ? parsePatientDocsFolders(data, patientId) : []).sort((a, b) => a.folderName.localeCompare(b.folderName)),
    [data, patientId]
  );
  const { uploadDocumentAction, isUploading } = usePatientDocsActions({ patientId, encounterId });
  const setUploadDialogOpen = useCommandPaletteStore((state) => state.setUploadDialogOpen);
  const [folderId, setFolderId] = useState(defaultFolderId ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  // Set by a primary click with something missing; cleared whenever the dialog opens.
  const [showErrors, setShowErrors] = useState(false);

  // Reset only on opening, so a later defaultFolderId change doesn't wipe the form.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setFolderId(defaultFolderId ?? '');
      setFile(null);
      setShowErrors(false);
    }
    wasOpen.current = open;
  }, [open, defaultFolderId]);

  useEffect(() => {
    if (!open) return;
    setUploadDialogOpen(true);
    return () => setUploadDialogOpen(false);
  }, [open, setUploadDialogOpen]);

  // An upload finishing after this dialog unmounted must not close whatever is open now.
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  // A catalog-only folder's synthetic id gives way to its real List once one exists (e.g. after a refetch).
  const syntheticInternalName = parseSyntheticFolderId(folderId);
  const folder =
    folders.find((f) => f.id === folderId) ??
    (syntheticInternalName ? folders.find((f) => f.internalName === syntheticInternalName) : undefined);
  const fileNameError = file ? validateFileName(file.name) : undefined;
  const folderMissing = showErrors && !folder;
  const fileMissing = showErrors && mode === 'upload' && !file;

  const handlePrimary = (): Promise<void> | void => {
    if (!folder || (mode === 'upload' && (!file || fileNameError))) {
      setShowErrors(true);
      return;
    }
    if (mode === 'scan') {
      setIsScannerOpen(true);
      return;
    }
    if (file) return upload(file);
  };

  const upload = async (docFile: File): Promise<void> => {
    if (!folder) return;
    try {
      await uploadDocumentAction({
        docFile,
        fileName: docFile.name,
        fileFolderId: folder.id,
        internalName: folder.internalName,
      });
      enqueueSnackbar(`Uploaded to ${folder.folderName}`, { variant: 'success' });
      if (!isMounted.current) return;
      onUploaded?.(folder);
      onClose();
    } catch (error) {
      console.error('Error uploading document:', error);
      safelyCaptureException(error);
      enqueueSnackbar('Failed to upload document', { variant: 'error' });
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setFile(event.target.files?.[0] ?? null);
    // Clear the input, or choosing the same file again fires no change event.
    event.target.value = '';
  };

  const handleScanComplete = (fileBlob: Blob | Blob[], fileName: string): void => {
    // The scanner's default PDF output is a single Blob.
    if (Array.isArray(fileBlob)) {
      enqueueSnackbar('Failed to upload scanned document', { variant: 'error' });
      return;
    }
    const pdfName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    void upload(new File([fileBlob], pdfName, { type: 'application/pdf' }));
  };

  return (
    <>
      <AppDialog
        variant="form"
        size="xs"
        open={open && !isScannerOpen}
        onClose={onClose}
        title={mode === 'scan' ? 'Scan document' : 'Upload document'}
        busy={isUploading}
        primary={{
          label: mode === 'scan' ? 'Scan' : 'Upload',
          onClick: handlePrimary,
          loading: isUploading,
          // Folders that are still loading or failed to load are nothing the user can fix here.
          disabled: isLoadingFolders || foldersFailed,
        }}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            size="small"
            label="Folder"
            value={folder?.id ?? ''}
            onChange={(e) => setFolderId(e.target.value)}
            disabled={isUploading || isLoadingFolders}
            error={foldersFailed || folderMissing}
            helperText={
              isLoadingFolders
                ? 'Loading folders…'
                : foldersFailed
                ? 'Could not load folders'
                : folderMissing
                ? 'Folder is required'
                : undefined
            }
          >
            {folders.map((f) => (
              <MenuItem key={f.id} value={f.id}>
                {f.folderName}
              </MenuItem>
            ))}
          </TextField>
          {mode === 'upload' && (
            <Stack spacing={0.5}>
              <Button
                component="label"
                variant="outlined"
                startIcon={<UploadFileIcon fontSize="small" />}
                disabled={isUploading}
                sx={{ alignSelf: 'flex-start' }}
              >
                Choose file
                <FileAttachmentHiddenInput type="file" capture="environment" onChange={handleFileChange} />
              </Button>
              {file && <Typography variant="body2">{file.name}</Typography>}
              {fileMissing && (
                <Typography variant="body2" color="error">
                  Choose a file to upload
                </Typography>
              )}
              {fileNameError && (
                <Typography variant="body2" color="error">
                  {fileNameError}
                </Typography>
              )}
            </Stack>
          )}
        </Stack>
      </AppDialog>
      <ScannerModal
        open={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        validateFileName={validateFileName}
        onScanComplete={(fileBlob, fileName) => {
          setIsScannerOpen(false);
          handleScanComplete(fileBlob, fileName);
        }}
      />
    </>
  );
};
