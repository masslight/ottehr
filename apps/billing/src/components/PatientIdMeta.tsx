import { InfoOutlined as InfoOutlinedIcon } from '@mui/icons-material';
import { Box, Tooltip, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { CopyButton } from './CopyButton';

interface PatientIdMetaProps {
  friendlyId: string;
  uuid: string;
}

export function PatientIdMeta({ friendlyId, uuid }: PatientIdMetaProps): ReactElement {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        Patient ID
      </Typography>
      {friendlyId ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography variant="body2" fontWeight={500}>
            {friendlyId}
          </Typography>
          <Tooltip
            title={
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                <IdLine label="PID" value={friendlyId} />
                {uuid && <IdLine label="UUID" value={uuid} />}
              </Box>
            }
            placement="bottom"
            disableInteractive={false}
            leaveDelay={200}
            slotProps={{
              tooltip: {
                sx: { bgcolor: 'background.paper', color: 'text.primary', boxShadow: 2, maxWidth: 'none' },
              },
            }}
          >
            <InfoOutlinedIcon
              aria-label="Patient identifiers"
              sx={{ fontSize: 16, color: 'text.secondary', cursor: 'pointer' }}
            />
          </Tooltip>
        </Box>
      ) : uuid ? (
        <CopyButton value={uuid} label="Patient UUID">
          <Typography variant="body2" fontWeight={500}>
            {uuid}
          </Typography>
        </CopyButton>
      ) : (
        <Typography variant="body2" fontWeight={500}>
          -
        </Typography>
      )}
    </Box>
  );
}

function IdLine({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <CopyButton value={value} label={`Patient ${label}`}>
      <Typography variant="body2" sx={{ color: 'inherit', whiteSpace: 'nowrap' }}>
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>
          {label}:
        </Box>{' '}
        {value}
      </Typography>
    </CopyButton>
  );
}
