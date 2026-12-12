import { ArrowBack as ArrowBackIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Chip,
  Container,
  Divider,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { PayInvoiceDialog } from '../components/PayInvoiceDialog';
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  invoiceLocation,
  invoiceTotal,
  InvoiceVisit,
  isPastDue,
  useInvoicesStore,
  visitServices,
  visitTotal,
} from '../state/invoices.store';

const SummaryItem = ({ label, value }: { label: string; value: string }): ReactElement => (
  <Box>
    <Typography variant="caption" color="text.secondary">
      {label}
    </Typography>
    <Typography variant="body1">{value}</Typography>
  </Box>
);

const VisitCard = ({ visit }: { visit: InvoiceVisit }): ReactElement => (
  <Paper sx={{ p: 3 }}>
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
      <Typography variant="h6" color="primary.dark">
        {visit.patient}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Date of Service: {formatInvoiceDate(visit.dateOfService)}
      </Typography>
    </Stack>
    <Table size="small">
      <TableHead>
        <TableRow>
          <TableCell>Service</TableCell>
          <TableCell align="right">Price</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {visitServices(visit).map((service) => (
          <TableRow key={service.id}>
            <TableCell>{service.description}</TableCell>
            <TableCell align="right">{formatInvoiceAmount(service.amount)}</TableCell>
          </TableRow>
        ))}
        <TableRow>
          <TableCell sx={{ fontWeight: 600, borderBottom: 'none' }}>Visit Total</TableCell>
          <TableCell align="right" sx={{ fontWeight: 600, borderBottom: 'none' }}>
            {formatInvoiceAmount(visitTotal(visit))}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </Paper>
);

export default function InvoiceDetail(): ReactElement {
  const { id } = useParams<{ id: string }>();
  const invoice = useInvoicesStore((state) => state.invoices.find((candidate) => candidate.id === id));
  const [payOpen, setPayOpen] = useState(false);

  if (!invoice) {
    return <Navigate to="/invoices" replace />;
  }

  const location = invoiceLocation(invoice);
  const pastDue = isPastDue(invoice);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Button component={Link} to="/invoices" startIcon={<ArrowBackIcon />} sx={{ mb: 2 }}>
        Back to Invoices
      </Button>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3 }}>
        <Typography variant="h3" color="primary.dark">
          {invoice.number}
        </Typography>
        {invoice.status === 'paid' ? (
          <Chip label="Paid" size="small" sx={{ color: 'text.secondary' }} />
        ) : pastDue ? (
          <Chip label="Past Due" color="error" size="small" />
        ) : (
          <Chip label="Unpaid" color="warning" size="small" />
        )}
        <Box sx={{ flexGrow: 1 }} />
        {invoice.status === 'unpaid' && (
          <Button variant="contained" onClick={() => setPayOpen(true)}>
            Pay {formatInvoiceAmount(invoiceTotal(invoice))}
          </Button>
        )}
      </Stack>
      <Box sx={{ maxWidth: 860 }}>
        <Paper sx={{ p: 3, mb: 3 }}>
          <Stack
            direction="row"
            spacing={4}
            divider={<Divider orientation="vertical" flexItem />}
            flexWrap="wrap"
            useFlexGap
          >
            <SummaryItem label="Issue Date" value={formatInvoiceDate(invoice.issueDate)} />
            <SummaryItem label="Due Date" value={formatInvoiceDate(invoice.dueDate)} />
            {invoice.paidDate && <SummaryItem label="Paid Date" value={formatInvoiceDate(invoice.paidDate)} />}
            <SummaryItem label="Location" value={location ? `${location.name} · ${location.address}` : '—'} />
            <SummaryItem label="Total" value={formatInvoiceAmount(invoiceTotal(invoice))} />
          </Stack>
        </Paper>
        <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
          Visits
        </Typography>
        <Stack spacing={2}>
          {invoice.visits.map((visit) => (
            <VisitCard key={visit.id} visit={visit} />
          ))}
        </Stack>
        <Paper sx={{ p: 2.5, mt: 3, display: 'flex', justifyContent: 'space-between' }}>
          <Typography variant="h6" color="primary.dark">
            Invoice Total
          </Typography>
          <Typography variant="h6" color="primary.dark">
            {formatInvoiceAmount(invoiceTotal(invoice))}
          </Typography>
        </Paper>
      </Box>
      <PayInvoiceDialog invoice={payOpen ? invoice : undefined} onClose={() => setPayOpen(false)} />
    </Container>
  );
}
