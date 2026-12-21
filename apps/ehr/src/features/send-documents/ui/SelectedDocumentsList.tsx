import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Box, List, ListItem, ListItemIcon, ListItemText, Typography, useTheme } from '@mui/material';
import { FC } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { PacketDocumentListItem } from '../model/selected-documents';

interface SelectedDocumentsListProps {
  documents: PacketDocumentListItem[];
}

/**
 * The files a Docs-table send carries, in packet order. A document that cannot be sent is marked with a muted
 * icon and the reason; a sent document names any of its files that are left out. The text itself keeps the
 * theme's readable colours.
 */
export const SelectedDocumentsList: FC<SelectedDocumentsListProps> = ({ documents }) => {
  const theme = useTheme();
  const sentCount = documents.filter((document) => !document.excludedReason).length;

  return (
    <Box sx={{ mb: 2 }} data-testid={dataTestIds.sendDocumentsDialog.documentList}>
      <Typography variant="subtitle1" sx={{ color: theme.palette.primary.dark, fontWeight: 600 }}>
        {`Selected Documents (${sentCount})`}
      </Typography>
      <List dense disablePadding sx={{ maxHeight: 200, overflowY: 'auto' }}>
        {documents.map((document) => (
          <ListItem
            key={document.id}
            disableGutters
            data-testid={`${dataTestIds.sendDocumentsDialog.documentListItem}-${document.id}`}
            data-excluded={document.excludedReason ? 'true' : undefined}
          >
            <ListItemIcon sx={{ minWidth: 32 }}>
              <InsertDriveFileOutlinedIcon
                fontSize="small"
                sx={{ color: document.excludedReason ? theme.palette.action.disabled : undefined }}
              />
            </ListItemIcon>
            <ListItemText
              primary={document.name}
              secondary={
                document.excludedReason ??
                (document.omittedFileNames?.length
                  ? `Not sent (file type not supported): ${document.omittedFileNames.join(', ')}`
                  : undefined)
              }
              primaryTypographyProps={{
                variant: 'body2',
                sx: {
                  wordBreak: 'break-word',
                  color: document.excludedReason ? theme.palette.text.secondary : theme.palette.text.primary,
                },
              }}
              secondaryTypographyProps={{
                variant: 'caption',
                sx: { color: theme.palette.text.secondary, wordBreak: 'break-word' },
              }}
            />
          </ListItem>
        ))}
      </List>
    </Box>
  );
};
