import {
  ArrowBack as ArrowBackIcon,
  Close as CloseIcon,
  EventAvailable as EventAvailableIcon,
  UploadFileOutlined as UploadFileIcon,
} from '@mui/icons-material';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Container,
  FormControlLabel,
  FormGroup,
  IconButton,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { ChangeEvent, FC, ReactElement, ReactNode, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { RequestStatusChip } from '../components/RequestStatusChip';
import { useBillingStore } from '../state/billing.store';
import { CLINIC_LOCATIONS } from '../state/invoices.store';
import {
  formatRequestDate,
  RequestDocument,
  useRequestsStore,
  VISIT_TYPE_COVERAGE,
  VISIT_TYPE_LABELS,
  VisitRequest,
  VisitType,
} from '../state/requests.store';
import {
  ChargeMasterService,
  formatServiceAmount,
  getServiceById,
  NON_INSURANCE_CHARGE_MASTER,
  useServicesStore,
} from '../state/services.store';

type RequestForm = Omit<VisitRequest, 'id'>;

const emptyDraft = (): RequestForm => ({
  employeeName: '',
  employeeDob: '',
  employeeNumber: '',
  phone: '',
  email: '',
  visitType: '',
  locationId: '',
  requestDate: DateTime.now().toISODate(),
  dueDate: DateTime.now().plus({ days: 30 }).toISODate(),
  status: 'draft',
  protocolIds: [],
  serviceIds: [],
  notes: '',
  documents: [],
});

const SectionCard: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <Paper sx={{ p: 3 }}>
    <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
      {title}
    </Typography>
    {children}
  </Paper>
);

export default function RequestDetail(): ReactElement {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === undefined;
  const { requests, addRequest, updateRequest } = useRequestsStore();
  const protocols = useServicesStore((state) => state.protocols);
  const enabledServiceIds = useServicesStore((state) => state.enabledServiceIds);
  const billing = useBillingStore();

  const existing = isNew ? undefined : requests.find((candidate) => candidate.id === id);
  const [form, setForm] = useState<RequestForm>(() => (existing ? { ...existing } : emptyDraft()));

  if (!isNew && !existing) {
    return <Navigate to="/requests" replace />;
  }

  const status = existing?.status ?? 'draft';
  const editable = status === 'draft';
  const isPreEmployment = form.visitType === 'pre-employment';

  const isOffered = (type: VisitType): boolean => billing[VISIT_TYPE_COVERAGE[type]].offered;
  // A draft can outlive its category: keep showing its visit type, but don't let it publish.
  const visitTypeUnavailable = editable && form.visitType !== '' && !isOffered(form.visitType);
  const visitTypeOptions = (Object.keys(VISIT_TYPE_LABELS) as VisitType[]).filter(
    (type) => isOffered(type) || type === form.visitType
  );

  const filled = (value: string): boolean => value.trim() !== '';
  const canPublish =
    filled(form.employeeName) &&
    filled(form.phone) &&
    filled(form.email) &&
    filled(form.employeeDob) &&
    form.visitType !== '' &&
    !visitTypeUnavailable &&
    filled(form.dueDate) &&
    form.protocolIds.length + form.serviceIds.length > 0;

  const setField =
    (field: 'employeeName' | 'employeeNumber' | 'phone' | 'email' | 'employeeDob' | 'dueDate' | 'notes') =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const toggleId = (field: 'protocolIds' | 'serviceIds', value: string) => (): void =>
    setForm((prev) => ({
      ...prev,
      [field]: prev[field].includes(value)
        ? prev[field].filter((existingId) => existingId !== value)
        : [...prev[field], value],
    }));

  const toggleProtocol = (protocolId: string) => (): void =>
    setForm((prev) => {
      const selecting = !prev.protocolIds.includes(protocolId);
      const protocol = protocols.find((candidate) => candidate.id === protocolId);
      return {
        ...prev,
        protocolIds: selecting
          ? [...prev.protocolIds, protocolId]
          : prev.protocolIds.filter((existingId) => existingId !== protocolId),
        // A newly selected protocol covers its services; drop them from the individual selection.
        serviceIds:
          selecting && protocol
            ? prev.serviceIds.filter((serviceId) => !protocol.serviceIds.includes(serviceId))
            : prev.serviceIds,
      };
    });

  // Services already covered by a selected protocol are not individually selectable.
  const coveredServiceIds = new Set(
    form.protocolIds.flatMap(
      (protocolId) => protocols.find((candidate) => candidate.id === protocolId)?.serviceIds ?? []
    )
  );

  // When selected protocols overlap, the first one keeps the service; the others show it
  // crossed out — each service is only performed once.
  const crossedOutByProtocol = new Map<string, Set<string>>();
  {
    const claimed = new Set<string>();
    for (const protocol of protocols) {
      if (!form.protocolIds.includes(protocol.id)) {
        continue;
      }
      crossedOutByProtocol.set(protocol.id, new Set(protocol.serviceIds.filter((serviceId) => claimed.has(serviceId))));
      protocol.serviceIds.forEach((serviceId) => claimed.add(serviceId));
    }
  }

  const addDocuments = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) {
      const documents: RequestDocument[] = files.map((file) => ({ id: crypto.randomUUID(), name: file.name }));
      setForm((prev) => ({ ...prev, documents: [...prev.documents, ...documents] }));
    }
  };

  const removeDocument = (documentId: string): void =>
    setForm((prev) => ({ ...prev, documents: prev.documents.filter((document) => document.id !== documentId) }));

  const saveDraft = (): void => {
    if (isNew) {
      addRequest({ ...form, status: 'draft' });
    } else {
      updateRequest(existing!.id, form);
    }
    navigate('/requests');
  };

  // Publishing sends the employee a scheduling link (not part of the prototype).
  const publish = (): void => {
    const published: RequestForm = { ...form, status: 'requested', requestDate: DateTime.now().toISODate() };
    if (isNew) {
      addRequest(published);
    } else {
      updateRequest(existing!.id, published);
    }
    navigate('/requests');
  };

  const availableServices = NON_INSURANCE_CHARGE_MASTER.filter(
    (service) => enabledServiceIds[service.id] || form.serviceIds.includes(service.id)
  );

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Button component={Link} to="/requests" startIcon={<ArrowBackIcon />} sx={{ mb: 2 }}>
        Back to Requests
      </Button>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="h3" color="primary.dark">
          {isNew ? 'New Request' : form.employeeName || 'Request'}
        </Typography>
        <RequestStatusChip status={status} />
        <Box sx={{ flexGrow: 1 }} />
        {editable && (
          <>
            <Button variant="outlined" onClick={saveDraft}>
              Save Draft
            </Button>
            <Button variant="contained" disabled={!canPublish} onClick={publish}>
              Publish
            </Button>
          </>
        )}
        {status === 'requested' && (
          <Button
            variant="outlined"
            color="error"
            onClick={() => {
              updateRequest(existing!.id, { status: 'cancelled' });
              navigate('/requests');
            }}
          >
            Cancel Request
          </Button>
        )}
      </Stack>
      <Stack direction="row" spacing={3} sx={{ mb: 3 }}>
        {editable ? (
          <Typography variant="body2" color="text.secondary">
            Publishing sends the employee a link to schedule their visit. Drafts can be saved with missing fields;
            publishing requires all required fields.
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Created {formatRequestDate(form.requestDate)}
            {form.statusDate &&
              status === 'scheduled' &&
              ` · Visit scheduled for ${formatRequestDate(form.statusDate)}`}
            {form.statusDate && status === 'completed' && ` · Visit completed on ${formatRequestDate(form.statusDate)}`}
          </Typography>
        )}
      </Stack>
      {status === 'completed' && (
        <Paper sx={{ p: 2, px: 3, mb: 3, maxWidth: 1100, display: 'flex', alignItems: 'center', gap: 2 }}>
          <EventAvailableIcon color="success" />
          <Typography variant="body1" sx={{ flexGrow: 1 }}>
            This visit was completed on {form.statusDate ? formatRequestDate(form.statusDate) : '—'}.
          </Typography>
          <Button variant="outlined" component={Link} to={form.visitId ? `/visits/${form.visitId}` : '/visits'}>
            View Visit
          </Button>
        </Paper>
      )}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: 3,
          alignItems: 'start',
          maxWidth: 1100,
        }}
      >
        <SectionCard title={isPreEmployment ? 'Prospective Employee' : 'Employee'}>
          <Stack spacing={2}>
            <TextField
              label={isPreEmployment ? 'Prospective Employee Name' : 'Employee Name'}
              value={form.employeeName}
              onChange={setField('employeeName')}
              required
              disabled={!editable}
              fullWidth
            />
            <Stack direction="row" spacing={2}>
              <TextField
                label="Mobile Phone (textable)"
                value={form.phone}
                onChange={setField('phone')}
                required
                disabled={!editable}
                sx={{ flex: 1 }}
              />
              <TextField
                label="Birthday"
                type="date"
                value={form.employeeDob}
                onChange={setField('employeeDob')}
                required
                disabled={!editable}
                InputLabelProps={{ shrink: true }}
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField
              label="Email"
              type="email"
              value={form.email}
              onChange={setField('email')}
              required
              disabled={!editable}
              fullWidth
            />
            <TextField
              label="Employee Number (optional)"
              value={form.employeeNumber}
              onChange={setField('employeeNumber')}
              disabled={!editable}
              fullWidth
            />
          </Stack>
        </SectionCard>

        <SectionCard title="Visit">
          <Stack spacing={2}>
            <TextField
              select
              label="Visit Type"
              value={form.visitType}
              onChange={(event) => setForm((prev) => ({ ...prev, visitType: event.target.value as VisitType }))}
              required
              error={visitTypeUnavailable}
              helperText={visitTypeUnavailable ? 'Your organization no longer provides this type of visit' : undefined}
              disabled={!editable}
              fullWidth
            >
              {visitTypeOptions.map((type) => (
                <MenuItem key={type} value={type}>
                  {VISIT_TYPE_LABELS[type]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Location (optional)"
              value={form.locationId}
              onChange={(event) => setForm((prev) => ({ ...prev, locationId: event.target.value }))}
              disabled={!editable}
              fullWidth
            >
              <MenuItem value="">Employee&apos;s choice</MenuItem>
              {Object.values(CLINIC_LOCATIONS).map((location) => (
                <MenuItem key={location.id} value={location.id}>
                  {location.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Due Date"
              type="date"
              value={form.dueDate}
              onChange={setField('dueDate')}
              required
              disabled={!editable}
              InputLabelProps={{ shrink: true }}
              helperText={editable ? 'Defaults to 30 days from today' : undefined}
              fullWidth
            />
          </Stack>
        </SectionCard>

        <SectionCard title="Protocols & Services">
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 0.5 }}>
            Protocols
          </Typography>
          <FormGroup>
            {protocols.map((protocol) => {
              const selected = form.protocolIds.includes(protocol.id);
              return (
                <Box key={protocol.id}>
                  <FormControlLabel
                    control={
                      <Checkbox checked={selected} onChange={toggleProtocol(protocol.id)} disabled={!editable} />
                    }
                    label={protocol.name}
                  />
                  {selected && (
                    <Box sx={{ pl: 4, pb: 1 }}>
                      {protocol.serviceIds
                        .map(getServiceById)
                        .filter((service): service is ChargeMasterService => service !== undefined)
                        .sort((a, b) => a.description.localeCompare(b.description))
                        .map((service) => {
                          const crossedOut = crossedOutByProtocol.get(protocol.id)?.has(service.id) ?? false;
                          return (
                            <Typography
                              key={service.id}
                              variant="caption"
                              color="text.secondary"
                              display="block"
                              sx={crossedOut ? { textDecoration: 'line-through' } : undefined}
                            >
                              • {service.description} ({formatServiceAmount(service.amount)})
                              {crossedOut && ' — covered by another protocol'}
                            </Typography>
                          );
                        })}
                    </Box>
                  )}
                </Box>
              );
            })}
          </FormGroup>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 2, mb: 0.5 }}>
            Individual Services
          </Typography>
          <FormGroup>
            {availableServices.map((service) => {
              const covered = coveredServiceIds.has(service.id);
              return (
                <FormControlLabel
                  key={service.id}
                  control={
                    <Checkbox
                      checked={covered || form.serviceIds.includes(service.id)}
                      onChange={toggleId('serviceIds', service.id)}
                      disabled={!editable || covered}
                    />
                  }
                  label={
                    <Stack direction="row" spacing={1} alignItems="baseline">
                      <span>{`${service.description} (${formatServiceAmount(service.amount)})`}</span>
                      {covered && (
                        <Typography variant="caption" color="text.secondary">
                          included in protocol
                        </Typography>
                      )}
                    </Stack>
                  }
                />
              );
            })}
          </FormGroup>
        </SectionCard>

        <Stack spacing={3}>
          <SectionCard title="Notes">
            <TextField
              placeholder="Notes for the clinic"
              value={form.notes}
              onChange={setField('notes')}
              multiline
              minRows={4}
              disabled={!editable}
              fullWidth
            />
          </SectionCard>
          <SectionCard title="Documents">
            {form.documents.length > 0 && (
              <List dense disablePadding sx={{ mb: 1 }}>
                {form.documents.map((document) => (
                  <ListItem
                    key={document.id}
                    disableGutters
                    secondaryAction={
                      editable && (
                        <IconButton
                          size="small"
                          aria-label="Remove document"
                          onClick={() => removeDocument(document.id)}
                        >
                          <CloseIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      )
                    }
                  >
                    <ListItemText primary={document.name} primaryTypographyProps={{ fontSize: 14 }} />
                  </ListItem>
                ))}
              </List>
            )}
            {form.documents.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                No documents attached
              </Typography>
            )}
            {editable && (
              <Button variant="outlined" size="small" component="label" startIcon={<UploadFileIcon />}>
                Upload Documents
                <input type="file" multiple hidden onChange={addDocuments} />
              </Button>
            )}
          </SectionCard>
        </Stack>
      </Box>
      {editable && !canPublish && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2 }}>
          <Chip label="Draft" size="small" variant="outlined" />
          <Typography variant="caption" color="text.secondary">
            To publish: employee name, textable phone, email, birthday, visit type, due date, and at least one protocol
            or service are required.
          </Typography>
        </Stack>
      )}
    </Container>
  );
}
