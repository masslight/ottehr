import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
  formatInvoiceAddressLines,
  NioInvoicePdfData,
  NioInvoicePdfLine,
  renderNioInvoicePdf,
} from '../../../src/shared/pdf/nio-invoice-pdf';

const { drawnText } = vi.hoisted(() => ({ drawnText: [] as string[] }));
const PAGE_BREAK = '--page-break--';

vi.mock('../../../src/shared/pdf/pdf-utils', async (importActual) => {
  const actual = await importActual<typeof import('../../../src/shared/pdf/pdf-utils')>();
  return {
    ...actual,
    createPdfClient: async (...args: Parameters<typeof actual.createPdfClient>) => {
      const client = await actual.createPdfClient(...args);
      return {
        ...client,
        drawStartXPosSpecifiedText: (...call: Parameters<typeof client.drawStartXPosSpecifiedText>) => {
          drawnText.push(call[0]);
          return client.drawStartXPosSpecifiedText(...call);
        },
        addNewPage: (...call: Parameters<typeof client.addNewPage>) => {
          drawnText.push(PAGE_BREAK);
          return client.addNewPage(...call);
        },
      };
    },
  };
});

const line = (overrides: Partial<NioInvoicePdfLine> = {}): NioInvoicePdfLine => ({
  claimId: 'claim-1',
  patientName: 'Jordan Pruitt',
  patientFriendlyId: 'PT-1001',
  serviceDate: '2026-09-14',
  facilityName: 'Main Clinic',
  serviceLines: [{ description: 'Office Visit', unitPriceCents: 18000, quantity: 1, totalCents: 18000 }],
  billedCents: 18000,
  amountCents: 18000,
  ...overrides,
});

const data = (overrides: Partial<NioInvoicePdfData> = {}): NioInvoicePdfData => ({
  invoiceNumber: 'INV-00042',
  issueDate: '2026-10-03',
  dueDate: '2026-11-02',
  issuer: {
    name: 'Sunrise Pediatrics',
    address: {
      line: ['2500 Medical Plaza Drive', 'Suite 400'],
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
    },
  },
  billTo: {
    name: 'Acme Health Services',
    address: {
      line: ['4820 Commerce Parkway'],
      city: 'Austin',
      state: 'TX',
      postalCode: '78744',
    },
  },
  lines: [
    line(),
    line({
      claimId: 'claim-2',
      patientName: 'Maya Collins',
      serviceDate: '2026-09-18',
      serviceLines: [
        { description: 'Sports Physical', unitPriceCents: 6000, quantity: 1, totalCents: 6000 },
        { description: 'Vision Screening', unitPriceCents: 3550, quantity: 1, totalCents: 3550 },
      ],
      billedCents: 9550,
      amountCents: 9550,
    }),
  ],
  ...overrides,
});

const render = async (input: NioInvoicePdfData): Promise<{ document: PDFDocument; text: string[] }> => {
  drawnText.length = 0;
  const bytes = await renderNioInvoicePdf(input);
  return {
    document: await PDFDocument.load(bytes),
    text: drawnText.map((text) => text.trim()),
  };
};

describe('formatInvoiceAddressLines', () => {
  it('puts the street on one line and the city, state and ZIP on the next', () => {
    expect(formatInvoiceAddressLines(data().issuer.address)).toEqual([
      '2500 Medical Plaza Drive, Suite 400',
      'Austin, TX 78701',
    ]);
  });

  it('drops the parts an address is missing', () => {
    expect(
      formatInvoiceAddressLines({
        city: 'Austin',
        postalCode: '78701',
      })
    ).toEqual(['Austin, 78701']);
    expect(formatInvoiceAddressLines(undefined)).toEqual([]);
  });
});

describe('renderNioInvoicePdf', () => {
  it('prints the issuer, recipient, invoice identity, every claim and the total on one page', async () => {
    const { document, text } = await render(data());

    expect(document.getPageCount()).toBe(1);
    expect(text).toEqual(
      expect.arrayContaining([
        'Sunrise Pediatrics',
        '2500 Medical Plaza Drive, Suite 400',
        'Austin, TX 78701',
        'Invoice #: INV-00042',
        'Issued on 10/03/2026',
        'Due 11/02/2026',
        'BILL TO',
        'Acme Health Services',
        '4820 Commerce Parkway',
        'Austin, TX 78744',
        'Visit',
        'Service',
        'Price',
        'Qty',
        'Total',
        'Jordan Pruitt',
        '09/14/2026',
        'Main Clinic',
        'Patient ID: PT-1001',
        'Office Visit',
        '$180.00',
        '$180.00',
        'Vision Screening',
        '$35.50',
        '$35.50',
        'Visit total:',
        '$95.50',
        'Claims (2)',
        'Total due',
      ])
    );
    expect(text.filter((value) => value === '$275.50')).toHaveLength(2);
  });

  it('shows the adjustments between the claim total and the amount due when they differ', async () => {
    const { text } = await render(
      data({
        lines: [
          line({
            billedCents: 20000,
            amountCents: 15000,
            serviceLines: [{ description: 'Office Visit', unitPriceCents: 20000, quantity: 1, totalCents: 20000 }],
          }),
        ],
      })
    );

    expect(text).toEqual(
      expect.arrayContaining(['Claims (1)', '$200.00', 'Less payments and adjustments', '-$50.00', 'Total due'])
    );
    expect(text.filter((value) => value === '$150.00')).toHaveLength(1);
  });

  it('omits the adjustments row when nothing was paid or adjusted', async () => {
    const { text } = await render(data());
    expect(text).not.toContain('Less payments and adjustments');
  });

  it('renders a recipient with no address on file', async () => {
    const { text } = await render(data({ billTo: { name: 'Acme Health Services' } }));
    expect(text).toContain('Acme Health Services');
  });

  it('repeats the column header on every page of a long invoice', async () => {
    const { document, text } = await render(
      data({
        lines: Array.from({ length: 60 }, (_, index) => line({ claimId: `claim-${index}` })),
      })
    );

    expect(document.getPageCount()).toBeGreaterThan(1);
    expect(text.filter((value) => value === 'Total')).toHaveLength(document.getPageCount());
    expect(text).toContain('Jordan Pruitt');
    expect(text.filter((value) => value === 'Visit total:')).toHaveLength(60);
    expect(text).toContain('Patient ID: PT-1001');
  });

  it('keeps the visit details on the same page as the first service row when the row is taller', async () => {
    const filler = Array.from(
      { length: 2 },
      () => 'comprehensive preventive evaluation with extended counseling and coordination of care'
    ).join(' ');
    const { document, text } = await render(
      data({
        lines: Array.from({ length: 20 }, (_, index) =>
          line({
            claimId: `claim-${index}`,
            patientName: `Patient ${index}`,
            serviceLines: [
              { description: `Visit-${index} ${filler}`, unitPriceCents: 18000, quantity: 1, totalCents: 18000 },
            ],
          })
        ),
      })
    );

    expect(document.getPageCount()).toBeGreaterThan(1);
    for (let index = 0; index < 20; index++) {
      const details = text.indexOf(`Patient ${index}`);
      const firstServiceLine = text.findIndex(
        (value) => value === `Visit-${index}` || value.startsWith(`Visit-${index} `)
      );
      expect(details).toBeGreaterThanOrEqual(0);
      expect(firstServiceLine).toBeGreaterThanOrEqual(0);
      expect(text.slice(Math.min(details, firstServiceLine), Math.max(details, firstServiceLine))).not.toContain(
        PAGE_BREAK
      );
    }
  });

  it('never splits a visit from its first service row, wherever the page boundary falls', async () => {
    // Varying the row height moves each page boundary through every part of a visit, including the
    // gap and rule between visits.
    const words = 'extended counseling and coordination of care for a chronic condition'.split(' ');
    for (let wordCount = 0; wordCount <= words.length; wordCount++) {
      const description = ['Visit', ...words.slice(0, wordCount)].join(' ');
      const { text } = await render(
        data({
          lines: Array.from({ length: 24 }, (_, index) =>
            line({
              claimId: `claim-${index}`,
              patientName: `Patient ${index}`,
              serviceLines: [
                { description: `${index}-${description}`, unitPriceCents: 100, quantity: 1, totalCents: 100 },
              ],
            })
          ),
        })
      );
      for (let index = 0; index < 24; index++) {
        const details = text.indexOf(`Patient ${index}`);
        const firstServiceLine = text.findIndex((value) => value.startsWith(`${index}-Visit`));
        expect(details).toBeGreaterThanOrEqual(0);
        expect(firstServiceLine).toBeGreaterThanOrEqual(0);
        expect(
          text.slice(Math.min(details, firstServiceLine), Math.max(details, firstServiceLine)),
          `visit ${index} with ${wordCount} extra words`
        ).not.toContain(PAGE_BREAK);
      }
    }
  });

  it('labels adjustments that raise the balance as an addition', async () => {
    const { text } = await render(data({ lines: [line({ billedCents: 18000, amountCents: 20000 })] }));

    expect(text).toEqual(expect.arrayContaining(['Plus adjustments', '$20.00']));
    expect(text).not.toContain('Less payments and adjustments');
  });

  it('wraps a wide issuer name and address into the right-hand column instead of across Bill To', async () => {
    const name = 'Comprehensive Multispecialty Ambulatory Care Partners of Greater Central Texas and Hill Country';
    const { text } = await render(data({ issuer: { name, address: data().issuer.address } }));

    // The name is too wide for the branding column, so it must be drawn as several wrapped lines.
    expect(text).not.toContain(name);
    expect(text.join(' ')).toContain(name);
  });

  it('keeps patient details out of the logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await render(data());

    const logged = log.mock.calls.flat().map(String).join('\n');
    log.mockRestore();
    expect(logged).not.toContain('Jordan Pruitt');
    expect(logged).not.toContain('Office Visit');
  });

  it('refuses to render an invoice with no claims', async () => {
    await expect(renderNioInvoicePdf(data({ lines: [] }))).rejects.toThrow('at least one claim line');
  });
});
