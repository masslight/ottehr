import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Button,
  Chip,
  Container,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PayInvoiceDialog } from '../components/PayInvoiceDialog';
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  Invoice,
  invoiceLocation,
  invoiceTotal,
  isPastDue,
  useInvoicesStore,
} from '../state/invoices.store';

type InvoiceFilter = 'unpaid' | 'paid' | 'all';

const InvoiceTable = ({
  invoices,
  onPay,
}: {
  invoices: Invoice[];
  onPay: (invoice: Invoice) => void;
}): ReactElement => {
  const navigate = useNavigate();
  return (
    <TableContainer component={Paper}>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell>Issue Date</TableCell>
            <TableCell>Due Date</TableCell>
            <TableCell>Paid Date</TableCell>
            <TableCell>Invoice Number</TableCell>
            <TableCell>Location</TableCell>
            <TableCell align="right">Amount</TableCell>
            <TableCell align="right" />
          </TableRow>
        </TableHead>
        <TableBody>
          {invoices.map((invoice) => {
            const pastDue = isPastDue(invoice);
            const paid = invoice.status === 'paid';
            return (
              <TableRow
                key={invoice.id}
                hover
                onClick={() => navigate(`/invoices/${invoice.id}`)}
                sx={{ cursor: 'pointer', ...(paid && { '& td': { color: 'text.secondary' } }) }}
              >
                <TableCell>{formatInvoiceDate(invoice.issueDate)}</TableCell>
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" color={pastDue ? 'error.main' : 'inherit'}>
                      {formatInvoiceDate(invoice.dueDate)}
                    </Typography>
                    {pastDue && <Chip label="Past Due" size="small" color="error" />}
                    {paid && <Chip label="Paid" size="small" sx={{ color: 'text.secondary' }} />}
                  </Stack>
                </TableCell>
                <TableCell>{invoice.paidDate ? formatInvoiceDate(invoice.paidDate) : '—'}</TableCell>
                <TableCell sx={{ fontWeight: 500 }}>{invoice.number}</TableCell>
                <TableCell>{invoiceLocation(invoice)?.name}</TableCell>
                <TableCell align="right">{formatInvoiceAmount(invoiceTotal(invoice))}</TableCell>
                <TableCell align="right" sx={{ width: 90 }}>
                  {!paid && (
                    <Button
                      variant="contained"
                      size="small"
                      onClick={(event) => {
                        event.stopPropagation();
                        onPay(invoice);
                      }}
                    >
                      Pay
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
          {invoices.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                No invoices
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

export default function Invoices(): ReactElement {
  const invoices = useInvoicesStore((state) => state.invoices);
  const [filter, setFilter] = useState<InvoiceFilter>('unpaid');
  const [payInvoice, setPayInvoice] = useState<Invoice | undefined>(undefined);

  const filtered = (which: InvoiceFilter): Invoice[] =>
    which === 'all' ? invoices : invoices.filter((invoice) => invoice.status === which);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Typography variant="h3" color="primary.dark" sx={{ mb: 1 }}>
        Invoices
      </Typography>
      <TabContext value={filter}>
        <TabList onChange={(_event, value: InvoiceFilter) => setFilter(value)} sx={{ mb: 2 }}>
          <Tab label="Unpaid" value="unpaid" sx={{ textTransform: 'none', fontWeight: 500 }} />
          <Tab label="Paid" value="paid" sx={{ textTransform: 'none', fontWeight: 500 }} />
          <Tab label="All" value="all" sx={{ textTransform: 'none', fontWeight: 500 }} />
        </TabList>
        {(['unpaid', 'paid', 'all'] as InvoiceFilter[]).map((which) => (
          <TabPanel key={which} value={which} sx={{ p: 0 }}>
            <InvoiceTable invoices={filtered(which)} onPay={setPayInvoice} />
          </TabPanel>
        ))}
      </TabContext>
      <PayInvoiceDialog invoice={payInvoice} onClose={() => setPayInvoice(undefined)} />
    </Container>
  );
}
