import { InfoOutlined as InfoOutlinedIcon } from '@mui/icons-material';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { FocusEvent, KeyboardEvent, ReactElement, SyntheticEvent, useRef, useState } from 'react';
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
          <IdentifiersTooltip friendlyId={friendlyId} uuid={uuid} />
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

// Hover or keyboard focus on the info button opens the identifiers. The popup renders right after the button
// (no portal), so Tab moves from the button into its copy buttons, and it stays open while keyboard focus is
// inside it; Escape closes it and returns focus to the button.
function IdentifiersTooltip({ friendlyId, uuid }: PatientIdMetaProps): ReactElement {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const keyboardFocusInside = (): boolean => {
    const active = document.activeElement;
    return !!active && !!containerRef.current?.contains(active) && active.matches(':focus-visible');
  };

  const handleClose = (event: Event | SyntheticEvent): void => {
    // The tooltip closes itself when the button loses focus, which would hide the copy buttons as Tab moves into
    // them: losing focus is left to handleBlur instead. A mouse leaving doesn't close it while keyboard focus is
    // inside; Escape always closes.
    if (event.type === 'blur') return;
    if (event.type !== 'keydown' && keyboardFocusInside()) return;
    setOpen(false);
  };

  // Closes once focus has left both the button and the popup.
  const handleBlur = (event: FocusEvent<HTMLSpanElement>): void => {
    if (!containerRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>): void => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <Box component="span" ref={containerRef} onBlur={handleBlur} onKeyDown={handleKeyDown} sx={{ display: 'flex' }}>
      <Tooltip
        open={open}
        onOpen={() => setOpen(true)}
        onClose={handleClose}
        title={
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            <IdLine label="PID" value={friendlyId} />
            {uuid && <IdLine label="UUID" value={uuid} />}
          </Box>
        }
        describeChild
        placement="bottom"
        disableInteractive={false}
        leaveDelay={200}
        slotProps={{
          popper: { disablePortal: true },
          tooltip: {
            sx: { bgcolor: 'background.paper', color: 'text.primary', boxShadow: 2, maxWidth: 'none' },
          },
        }}
      >
        <IconButton
          ref={triggerRef}
          size="small"
          aria-label="Patient identifiers"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          sx={{ p: 0.25 }}
        >
          <InfoOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
        </IconButton>
      </Tooltip>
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
