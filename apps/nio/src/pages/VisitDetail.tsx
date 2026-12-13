import {
  Archive as ArchiveIcon,
  ArrowBack as ArrowBackIcon,
  InsertDriveFileOutlined as FileIcon,
  Unarchive as UnarchiveIcon,
} from '@mui/icons-material';
import {
  Box,
  Button,
  Chip,
  Container,
  Link as MuiLink,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { FC, ReactElement, ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { CLINIC_LOCATIONS } from '../state/invoices.store';
import { useRequestsStore, VISIT_TYPE_LABELS } from '../state/requests.store';
import { formatVisitDate, useVisitsStore, VisitDocument } from '../state/visits.store';

const SectionCard: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <Paper sx={{ p: 3 }}>
    <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
      {title}
    </Typography>
    {children}
  </Paper>
);

const InfoItem = ({ label, value }: { label: string; value: string }): ReactElement => (
  <Box>
    <Typography variant="caption" color="text.secondary">
      {label}
    </Typography>
    <Typography variant="body1">{value || '—'}</Typography>
  </Box>
);

const DocumentList = ({ documents }: { documents: VisitDocument[] }): ReactElement =>
  documents.length === 0 ? (
    <Typography variant="body2" color="text.secondary">
      No documents
    </Typography>
  ) : (
    <List dense disablePadding>
      {documents.map((document) => (
        <ListItem key={document.id} disableGutters sx={{ py: 0.25 }}>
          <ListItemIcon sx={{ minWidth: 28 }}>
            <FileIcon fontSize="small" sx={{ color: 'action.disabled' }} />
          </ListItemIcon>
          <ListItemText
            primary={
              // Prototype-only: documents are not actually stored.
              <MuiLink href="#" underline="hover" onClick={(event) => event.preventDefault()}>
                {document.name}
              </MuiLink>
            }
            primaryTypographyProps={{ fontSize: 14 }}
          />
        </ListItem>
      ))}
    </List>
  );

export default function VisitDetail(): ReactElement {
  const { id } = useParams<{ id: string }>();
  const visit = useVisitsStore((state) => state.visits.find((candidate) => candidate.id === id));
  const setArchived = useVisitsStore((state) => state.setArchived);
  const request = useRequestsStore((state) => state.requests.find((candidate) => candidate.id === visit?.requestId));

  if (!visit) {
    return <Navigate to="/visits" replace />;
  }

  const location = CLINIC_LOCATIONS[visit.locationId];

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Button component={Link} to="/visits" startIcon={<ArrowBackIcon />} sx={{ mb: 2 }}>
        Back to Visits
      </Button>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="h3" color="primary.dark">
          {visit.employeeName}
        </Typography>
        <Chip label={VISIT_TYPE_LABELS[visit.visitType]} size="small" variant="outlined" />
        {visit.archived && <Chip label="Archived" size="small" sx={{ color: 'text.secondary' }} />}
        <Box sx={{ flexGrow: 1 }} />
        <Button
          variant="outlined"
          startIcon={visit.archived ? <UnarchiveIcon /> : <ArchiveIcon />}
          onClick={() => setArchived(visit.id, !visit.archived)}
        >
          {visit.archived ? 'Unarchive' : 'Archive'}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Visit date: {formatVisitDate(visit.visitDate)}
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
        <SectionCard title={visit.visitType === 'pre-employment' ? 'Prospective Employee' : 'Employee'}>
          <Stack spacing={2}>
            <InfoItem label="Name" value={visit.employeeName} />
            <Stack direction="row" spacing={6}>
              <InfoItem label="Birthday" value={formatVisitDate(visit.employeeDob)} />
              <InfoItem label="Employee Number" value={visit.employeeNumber} />
            </Stack>
            <Stack direction="row" spacing={6}>
              <InfoItem label="Mobile Phone" value={visit.phone} />
              <InfoItem label="Email" value={visit.email} />
            </Stack>
          </Stack>
        </SectionCard>

        <SectionCard title="Location">
          <Stack spacing={2}>
            <InfoItem label="Name" value={location?.name ?? '—'} />
            <InfoItem label="Address" value={location?.address ?? '—'} />
            <Stack direction="row" spacing={6}>
              <InfoItem label="Phone" value={location?.phone ?? '—'} />
              <InfoItem label="Email" value={location?.email ?? '—'} />
            </Stack>
          </Stack>
        </SectionCard>

        <SectionCard title="Provider Notes">
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
            {visit.providerNotes || '—'}
          </Typography>
        </SectionCard>

        <Stack spacing={3}>
          <SectionCard title="Post-Visit Documents">
            <DocumentList documents={visit.postVisitDocuments} />
          </SectionCard>
          <SectionCard title="Original Request Documents">
            {request ? (
              <>
                <DocumentList documents={request.documents} />
                <Button component={Link} to={`/requests/${request.id}`} size="small" sx={{ mt: 1 }}>
                  View Original Request
                </Button>
              </>
            ) : (
              <Typography variant="body2" color="text.secondary">
                This visit is not linked to a request
              </Typography>
            )}
          </SectionCard>
        </Stack>
      </Box>
    </Container>
  );
}
