import { Box, Button, Card, CardContent, Checkbox, FormControlLabel, FormGroup, Typography } from '@mui/material';
import { ReactElement, useState } from 'react';
import { NIO_REQUEST_TYPE_LABELS, NIO_REQUEST_TYPES, NioRequestType } from '../../constants/nioPortal';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';

export function NioPermissionsTab({ nioId }: { nioId: string }): ReactElement {
  const { requestTypes } = useNioPortalSettings(nioId);
  const updateSettings = useNioPortalStore((state) => state.update);
  const [draft, setDraft] = useState<NioRequestType[]>(requestTypes);

  const isDirty = NIO_REQUEST_TYPES.some((type) => draft.includes(type) !== requestTypes.includes(type));
  const allSelected = draft.length === NIO_REQUEST_TYPES.length;

  const toggle = (type: NioRequestType): void =>
    setDraft((prev) => (prev.includes(type) ? prev.filter((other) => other !== type) : [...prev, type]));

  return (
    <Card variant="outlined" sx={{ maxWidth: 640 }}>
      <CardContent>
        <Typography variant="h6" color="primary.dark" fontWeight={600} fontSize={16}>
          Allow organization to request
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          The organization&apos;s users can only make requests for the types selected here.
        </Typography>
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={allSelected}
              indeterminate={draft.length > 0 && !allSelected}
              onChange={() => setDraft(allSelected ? [] : NIO_REQUEST_TYPES)}
            />
          }
          label="All request types"
        />
        <FormGroup sx={{ pl: 3 }}>
          {NIO_REQUEST_TYPES.map((type) => (
            <FormControlLabel
              key={type}
              control={<Checkbox size="small" checked={draft.includes(type)} onChange={() => toggle(type)} />}
              label={NIO_REQUEST_TYPE_LABELS[type]}
            />
          ))}
        </FormGroup>
        <Box sx={{ mt: 2 }}>
          <Button
            variant="contained"
            disabled={!isDirty}
            onClick={() => updateSettings(nioId, { requestTypes: draft })}
          >
            Save Permissions
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
