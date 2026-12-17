import { Close as CloseIcon, UploadFileOutlined as UploadFileIcon } from '@mui/icons-material';
import {
  Avatar,
  Box,
  Button,
  ButtonBase,
  Container,
  IconButton,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChangeEvent, FC, ReactElement, ReactNode, useState } from 'react';
import { OrganizationDetails, useOrganizationStore } from '../state/organization.store';
import { otherColors } from '../themes/ottehr/colors';

const readFileAsUrl = (event: ChangeEvent<HTMLInputElement>): string | undefined => {
  const file = event.target.files?.[0];
  // Reset so re-selecting the same file fires change again.
  event.target.value = '';
  return file ? URL.createObjectURL(file) : undefined;
};

const UploadArea: FC<{ label: string; circular?: boolean; onUpload: (url: string) => void }> = ({
  label,
  circular,
  onUpload,
}) => (
  <Tooltip title={label}>
    <ButtonBase
      component="label"
      sx={{
        width: circular ? 72 : 220,
        height: 72,
        borderRadius: circular ? '50%' : 1,
        border: `1px dashed ${otherColors.dottedLine}`,
        color: 'text.secondary',
        display: 'flex',
        flexDirection: circular ? 'column' : 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: circular ? 0.25 : 0.75,
        '&:hover': { bgcolor: otherColors.apptHover },
      }}
    >
      <UploadFileIcon fontSize="small" />
      <Typography variant="caption" sx={circular ? { fontSize: 10, lineHeight: 1 } : undefined}>
        {circular ? 'Upload' : label}
      </Typography>
      <input
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const url = readFileAsUrl(event);
          if (url) {
            onUpload(url);
          }
        }}
      />
    </ButtonBase>
  </Tooltip>
);

const RemovableImage: FC<{ children: ReactNode; onRemove: () => void }> = ({ children, onRemove }) => (
  <Box sx={{ position: 'relative', display: 'inline-flex' }}>
    {children}
    <Tooltip title="Remove">
      <IconButton
        size="small"
        aria-label="Remove"
        onClick={onRemove}
        sx={{
          position: 'absolute',
          top: -8,
          right: -8,
          p: 0.25,
          bgcolor: 'background.paper',
          border: `1px solid ${otherColors.lightDivider}`,
          boxShadow: 1,
          '&:hover': { bgcolor: otherColors.lightErrorBg, color: 'error.main' },
        }}
      >
        <CloseIcon sx={{ fontSize: 14 }} />
      </IconButton>
    </Tooltip>
  </Box>
);

const SectionCard: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <Paper sx={{ p: 3 }}>
    <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
      {title}
    </Typography>
    {children}
  </Paper>
);

export default function Organization(): ReactElement {
  const organization = useOrganizationStore();

  const [details, setDetails] = useState<OrganizationDetails>({
    name: organization.name,
    street: organization.street,
    street2: organization.street2,
    city: organization.city,
    state: organization.state,
    zip: organization.zip,
    phone: organization.phone,
    fax: organization.fax,
    email: organization.email,
    website: organization.website,
    industry: organization.industry,
    employeeCount: organization.employeeCount,
  });

  const isDirty = (Object.keys(details) as (keyof OrganizationDetails)[]).some(
    (key) => details[key] !== organization[key]
  );

  const setField =
    (field: keyof OrganizationDetails) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setDetails((prev) => ({ ...prev, [field]: event.target.value }));

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Typography variant="h3" color="primary.dark" sx={{ mb: 3 }}>
        Organization
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: 3,
          alignItems: 'start',
          maxWidth: 1100,
        }}
      >
        <SectionCard title="Details">
          <Stack spacing={2}>
            <TextField label="Organization Name" value={details.name} onChange={setField('name')} fullWidth />
            <TextField label="Street Address" value={details.street} onChange={setField('street')} fullWidth />
            <TextField label="Address Line 2" value={details.street2} onChange={setField('street2')} fullWidth />
            <Stack direction="row" spacing={2}>
              <TextField label="City" value={details.city} onChange={setField('city')} sx={{ flex: 2 }} />
              <TextField label="State" value={details.state} onChange={setField('state')} sx={{ flex: 1 }} />
              <TextField label="ZIP" value={details.zip} onChange={setField('zip')} sx={{ flex: 1 }} />
            </Stack>
          </Stack>
        </SectionCard>

        <SectionCard title="Branding">
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>
            Logo
          </Typography>
          {organization.logoUrl ? (
            <RemovableImage onRemove={() => organization.setLogoUrl(null)}>
              <Box
                component="img"
                src={organization.logoUrl}
                alt={`${organization.name} logo`}
                sx={{
                  height: 72,
                  maxWidth: 260,
                  objectFit: 'contain',
                  border: `1px solid ${otherColors.lightDivider}`,
                  borderRadius: 1,
                  p: 1,
                }}
              />
            </RemovableImage>
          ) : (
            <UploadArea label="Upload logo" onUpload={organization.setLogoUrl} />
          )}
          <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 3, mb: 1 }}>
            Icon
          </Typography>
          {organization.iconUrl ? (
            <RemovableImage onRemove={() => organization.setIconUrl(null)}>
              <Avatar
                src={organization.iconUrl}
                alt={`${organization.name} icon`}
                sx={{ width: 72, height: 72, bgcolor: 'primary.main' }}
              />
            </RemovableImage>
          ) : (
            <UploadArea label="Upload icon" circular onUpload={organization.setIconUrl} />
          )}
        </SectionCard>

        <SectionCard title="Communications">
          <Stack spacing={2}>
            <Stack direction="row" spacing={2}>
              <TextField label="Phone Number" value={details.phone} onChange={setField('phone')} sx={{ flex: 1 }} />
              <TextField label="Fax Number" value={details.fax} onChange={setField('fax')} sx={{ flex: 1 }} />
            </Stack>
            <TextField label="Email" type="email" value={details.email} onChange={setField('email')} fullWidth />
            <TextField label="Corporate Website" value={details.website} onChange={setField('website')} fullWidth />
          </Stack>
        </SectionCard>

        <SectionCard title="Organization Profile">
          <Stack spacing={2}>
            <TextField label="Industry" value={details.industry} onChange={setField('industry')} fullWidth />
            <TextField
              label="Number of Employees"
              value={details.employeeCount}
              onChange={setField('employeeCount')}
              fullWidth
            />
          </Stack>
        </SectionCard>
      </Box>
      <Box sx={{ mt: 3 }}>
        <Button variant="contained" disabled={!isDirty} onClick={() => organization.updateDetails(details)}>
          Save Changes
        </Button>
      </Box>
    </Container>
  );
}
