import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Box, List, ListItem, ListItemIcon, ListItemText, Typography, useTheme } from '@mui/material';
import { FC } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { PacketDocumentListItem } from '../model/selected-documents';

interface SelectedDocumentsListProps {
  documents: PacketDocumentListItem[];
}

/** The files a Docs-table send carries, in packet order; files that cannot be sent are greyed out with the reason. */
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
            sx={{ opacity: document.excludedReason ? 0.5 : 1 }}
          >
            <ListItemIcon sx={{ minWidth: 32 }}>
              <InsertDriveFileOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary={document.name}
              secondary={document.excludedReason}
              primaryTypographyProps={{ variant: 'body2', sx: { wordBreak: 'break-word' } }}
              secondaryTypographyProps={{ variant: 'caption' }}
            />
          </ListItem>
        ))}
      </List>
    </Box>
  );
};
