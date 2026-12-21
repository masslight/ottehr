import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  GetDocumentPacketPreviewOutput,
  PacketDocumentAvailability,
  RECIPIENT_CREDENTIAL_NEEDS_NAME_MESSAGE,
} from 'utils/lib/types/api/document-packet.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { UseSendDocumentsResult } from '../../src/features/send-documents/hooks/useSendDocuments';
import { SendDocumentsFormValues } from '../../src/features/send-documents/model/types';
import { SendDocumentsDialog } from '../../src/features/send-documents/ui/SendDocumentsDialog';

const flags = vi.hoisted(() => ({ sendgridEnabled: true }));

vi.mock('src/constants/feature-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/constants/feature-flags')>();
  return {
    ...actual,
    FEATURE_FLAGS: {
      ...actual.FEATURE_FLAGS,
      get SENDGRID_ENABLED() {
        return flags.sendgridEnabled;
      },
    },
  };
});

beforeEach(() => {
  flags.sendgridEnabled = true;
});

// The organization picker reads the address book; keep it small and offline here.
vi.mock('src/features/address-book/addressBook.api', () => ({
  searchAddressBook: vi.fn().mockResolvedValue({
    contacts: [
      {
        id: 'c1',
        firstName: 'Jane',
        lastName: 'Doe',
        credential: 'MD',
        organizationName: 'Springfield Cardiology',
        tags: [],
      },
      { id: 'c2', organizationName: 'Acme Imaging', fax: '+12125550000', tags: [] },
      { id: 'c3', firstName: 'John', lastName: 'Roe', fax: '+12125557777', tags: [] },
    ],
  }),
}));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));

const documents: PacketDocumentAvailability[] = [
  { kind: 'progress-note', available: true },
  { kind: 'discharge-summary', available: false },
  { kind: 'lab-results', available: false },
  { kind: 'radiology-results', available: false },
  { kind: 'patient-education', available: false },
];

// The Send Documents button belongs to the dialog's footer, so the form is rendered inside its dialog.
const renderForm = (
  preview?: { documents: PacketDocumentAvailability[]; hasSavedPcp: boolean },
  senderFaxNumber?: string,
  onSubmit: (values: SendDocumentsFormValues) => void = vi.fn(),
  isSending = false
): void => {
  const controller: UseSendDocumentsResult = {
    isOpen: true,
    open: vi.fn(),
    close: vi.fn(),
    isLoadingPreview: false,
    previewError: false,
    preview: preview as GetDocumentPacketPreviewOutput | undefined,
    senderFaxNumber,
    isSending,
    send: async (values) => onSubmit(values),
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SendDocumentsDialog controller={controller} />
    </QueryClientProvider>
  );
};

describe('SendDocumentsForm PCP control', () => {
  it('omits PCP management from patient-level fax dialogs', () => {
    renderForm();

    expect(screen.queryByRole('checkbox', { name: "Save as patient's PCP" })).toBeNull();
  });

  it('preserves PCP management for the original single-visit dialog', () => {
    renderForm({ documents, hasSavedPcp: false });

    expect(screen.getByRole('checkbox', { name: "Save as patient's PCP" })).toBeChecked();
  });
});

describe('SendDocumentsForm sender', () => {
  it('names the number the fax is sent from, formatted for reading', () => {
    renderForm(undefined, '+12125550000');

    expect(screen.getByText('Sender fax number: (212) 555-0000')).toBeVisible();
  });

  it('leaves the sender out when the sending number cannot be resolved', () => {
    renderForm({ documents, hasSavedPcp: false });

    expect(screen.queryByText(/Sender fax number/)).toBeNull();
  });

  it("labels the recipient's own number so the two cannot be confused", () => {
    renderForm(undefined, '+12125550000');

    expect(screen.getByLabelText(/Recipient Fax/)).toBeVisible();
  });
});

describe('SendDocumentsForm credential', () => {
  it('does not send a credential without a recipient name', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(undefined, undefined, onSubmit);

    await user.type(screen.getByLabelText(/Recipient Fax/), '2125550000');
    await user.type(screen.getByLabelText('Credential'), 'MD');
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(await screen.findByText(RECIPIENT_CREDENTIAL_NEEDS_NAME_MESSAGE)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('SendDocumentsForm recipient picker', () => {
  it('puts each part of a contact into its own field', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByLabelText('Organization'));
    await user.click(await screen.findByRole('option', { name: /Jane Doe/ }));

    // The credential goes to its own field, so the name stays a plain name.
    expect(screen.getByLabelText('Organization')).toHaveValue('Springfield Cardiology');
    expect(screen.getByLabelText("Recipient's name")).toHaveValue('Jane Doe');
    expect(screen.getByLabelText('Credential')).toHaveValue('MD');
  });

  it('keeps an organization-only contact in the organization field, leaving the name empty', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByLabelText('Organization'));
    await user.click(await screen.findByRole('option', { name: /Acme Imaging/ }));

    expect(screen.getByLabelText('Organization')).toHaveValue('Acme Imaging');
    expect(screen.getByLabelText("Recipient's name")).toHaveValue('');
    expect(screen.getByLabelText(/Recipient Fax/)).toHaveValue('(212) 555-0000');
  });

  it('finds a person-only contact by name, and still offers to edit it with the organization empty', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText('Organization'), 'roe');
    await user.click(await screen.findByRole('option', { name: /John Roe/ }));

    expect(screen.getByLabelText('Organization')).toHaveValue('');
    expect(screen.getByLabelText("Recipient's name")).toHaveValue('John Roe');
    expect(screen.getByRole('button', { name: 'Edit contact' })).toBeInTheDocument();
  });
});

describe('SendDocumentsForm delivery channel', () => {
  it('disables Email when SendGrid is off, since an emailed link could never be sent, and says why on hover', async () => {
    flags.sendgridEnabled = false;
    const user = userEvent.setup();
    renderForm();

    expect(screen.getByRole('radio', { name: 'Email' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Fax' })).toBeChecked();
    expect(screen.getByLabelText(/Recipient Fax/)).toBeVisible();

    // The disabled radio itself takes no pointer events, so the hover lands on its label.
    await user.hover(screen.getByText('Email'));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Email sending feature is not enabled');
  });

  it('shows no hint on Email when SendGrid is on', async () => {
    const user = userEvent.setup();
    renderForm();

    expect(screen.getByRole('radio', { name: 'Email' })).toBeEnabled();
    await user.hover(screen.getByText('Email'));

    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('starts on fax and swaps in an email field when Email is chosen', async () => {
    const user = userEvent.setup();
    renderForm();

    expect(screen.getByLabelText(/Recipient Fax/)).toBeVisible();
    expect(screen.queryByLabelText(/Recipient Email/)).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Email' }));

    expect(screen.getByLabelText(/Recipient Email/)).toBeVisible();
    expect(screen.queryByLabelText(/Recipient Fax/)).toBeNull();
  });

  it('keeps the typed fax number and email while switching channels', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText(/Recipient Fax/), '2125550000');
    const typedFax = (screen.getByLabelText(/Recipient Fax/) as HTMLInputElement).value;

    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await user.type(screen.getByLabelText(/Recipient Email/), 'olivia@example.com');
    await user.click(screen.getByRole('radio', { name: 'Fax' }));
    expect(screen.getByLabelText(/Recipient Fax/)).toHaveValue(typedFax);

    await user.click(screen.getByRole('radio', { name: 'Email' }));
    expect(screen.getByLabelText(/Recipient Email/)).toHaveValue('olivia@example.com');
  });

  it('submits an email recipient with its address and no fax number', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(undefined, undefined, onSubmit);

    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await user.type(screen.getByLabelText(/Recipient Email/), 'Olivia@Example.com');
    await user.click(screen.getByRole('button', { name: 'Send Documents' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].recipients[0]).toMatchObject({
      channel: 'email',
      email: 'Olivia@Example.com',
      faxNumber: '',
    });
  });

  it('leaves Send Documents enabled and asks for a valid email address instead of sending', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(undefined, undefined, onSubmit);

    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await user.type(screen.getByLabelText(/Recipient Email/), 'not-an-email');
    const send = screen.getByRole('button', { name: 'Send Documents' });
    expect(send).toBeEnabled();

    await user.click(send);
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Recipient Email/));
    await user.type(screen.getByLabelText(/Recipient Email/), 'olivia@example.com');
    await user.click(send);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });
});

describe('SendDocumentsDialog validation', () => {
  it('leaves Send Documents enabled and asks for the fax number instead of sending without one', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(undefined, undefined, onSubmit);

    const send = screen.getByRole('button', { name: 'Send Documents' });
    expect(send).toBeEnabled();
    expect(screen.queryByText('This field is required')).toBeNull();

    await user.click(send);

    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Recipient Fax/), '2125550000');
    await user.click(send);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it('keeps Send Documents disabled while the documents are being sent, but the dialog closable', () => {
    renderForm(undefined, undefined, vi.fn(), true);

    expect(screen.getByRole('button', { name: 'Send Documents' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });
});

describe('SendDocumentsForm for documents chosen in the Docs table', () => {
  const renderDocumentsForm = (sourceType: UseSendDocumentsResult['sourceType'] = 'documents'): void => {
    const controller: UseSendDocumentsResult = {
      isOpen: true,
      open: vi.fn(),
      close: vi.fn(),
      sourceType,
      isLoadingPreview: false,
      previewError: false,
      isSending: false,
      send: vi.fn(),
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SendDocumentsDialog
          controller={controller}
          title="Send documents"
          documents={[
            { id: 'doc-1', name: 'PhotoID.png' },
            { id: 'doc-2', name: 'Medical Record.zip', excludedReason: 'This file type cannot be faxed or emailed' },
            { id: 'doc-3', name: 'Visit Note.pdf & data.xml', omittedFileNames: ['data.xml'] },
          ]}
        />
      </QueryClientProvider>
    );
  };

  it('lists the files being sent, greying out the one that cannot be sent and saying why', () => {
    renderDocumentsForm();

    const list = screen.getByTestId(dataTestIds.sendDocumentsDialog.documentList);
    expect(list).toHaveTextContent('Selected Documents (2)');
    expect(
      screen
        .getAllByTestId(new RegExp(`^${dataTestIds.sendDocumentsDialog.documentListItem}-doc-`))
        .map((item) => item.textContent)
    ).toEqual([
      'PhotoID.png',
      'Medical Record.zipThis file type cannot be faxed or emailed',
      'Visit Note.pdf & data.xmlNot sent (file type not supported): data.xml',
    ]);
    expect(screen.getByTestId(`${dataTestIds.sendDocumentsDialog.documentListItem}-doc-2`)).toHaveAttribute(
      'data-excluded',
      'true'
    );
  });

  it('tells the user an emailed recipient gets the files as a zip', async () => {
    const user = userEvent.setup();
    renderDocumentsForm();

    expect(screen.queryByTestId(`${dataTestIds.sendDocumentsDialog.emailNote}-0`)).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Email' }));

    expect(screen.getByTestId(`${dataTestIds.sendDocumentsDialog.emailNote}-0`)).toHaveTextContent(/\.zip/);
  });

  it('keeps the text of a greyed-out file at full opacity, so its reason stays readable', () => {
    renderDocumentsForm();

    const excluded = screen.getByTestId(`${dataTestIds.sendDocumentsDialog.documentListItem}-doc-2`);
    for (let element: HTMLElement | null = excluded; element; element = element.parentElement) {
      expect(getComputedStyle(element).opacity).not.toBe('0.5');
    }
    expect(getComputedStyle(within(excluded).getByText('This file type cannot be faxed or emailed')).opacity).not.toBe(
      '0.5'
    );
  });

  it('says nothing about a zip for a single-document request, which is still emailed as a PDF', async () => {
    const user = userEvent.setup();
    renderDocumentsForm('document');

    await user.click(screen.getByRole('radio', { name: 'Email' }));

    expect(screen.queryByTestId(`${dataTestIds.sendDocumentsDialog.emailNote}-0`)).toBeNull();
  });

  it('says nothing about a zip when a visit is emailed as a PDF', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole('radio', { name: 'Email' }));

    expect(screen.queryByTestId(`${dataTestIds.sendDocumentsDialog.emailNote}-0`)).toBeNull();
  });
});
