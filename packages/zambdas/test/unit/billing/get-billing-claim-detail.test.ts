import Oystehr, { SearchParam } from '@oystehr/sdk';
import { Claim, Organization, Patient, PaymentNotice, PaymentReconciliation } from 'fhir/r4b';
import {
  buildBillingInvoice,
  invoicePaymentExtension,
  NIO_INVOICE_PAYMENT_ID_SYSTEM,
  PAYMENT_REFERENCE_IDENTIFIER_SYSTEM,
} from 'utils/lib/fhir/billing-invoice';
import { PAYMENT_METHOD_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { ottehrIdentifierSystem } from 'utils/lib/fhir/systemUrls';
import {
  CUSTOM_INSURANCE_ORG_ID_SYSTEM,
  CUSTOM_INSURANCE_ORG_KIND_CODE,
} from 'utils/lib/types/data/billing/custom-insurance-org.types';
import {
  CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
  NIO_ORGANIZATION_KIND_SYSTEM,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import { beforeEach, describe, expect, it, Mock, vi } from 'vitest';
import { fetchClaimFirstSubmittedDate } from '../../../src/billing/claim-amounts';
import { performEffect } from '../../../src/billing/get-billing-claim-detail';
import {
  CLAIM_PAYER_CLAIM_CONTROL_NUMBER_IDENTIFIER_SYSTEM,
  copyBillingPatient,
  ERA_CHECK_SYSTEM,
  ERA_ICN_EXTENSION,
  fetchClaimGraph,
  fetchErasForClaim,
  resolvePayersByRef,
  SOURCE_FRIENDLY_PATIENT_ID_EXTENSION,
} from '../../../src/billing/shared';
import { WRITE_OFF_SYSTEM } from '../../../src/billing/write-offs';
import { adjudication, casAdjustment, claimResponse, eraItem } from './era-fixtures';

vi.mock('../../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchClaimGraph: vi.fn(),
  fetchErasForClaim: vi.fn(),
  resolvePayersByRef: vi.fn(),
}));

vi.mock('../../../src/billing/claim-amounts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchClaimFirstSubmittedDate: vi.fn(),
}));

const CLAIM_ENC_SYSTEM = ottehrIdentifierSystem('claim-encounter-id');

const claim = {
  resourceType: 'Claim',
  id: 'claim-1',
  status: 'active',
  created: '2026-07-01',
  type: {
    coding: [],
  },
  identifier: [
    {
      system: CLAIM_ENC_SYSTEM,
      value: 'enc-1',
    },
  ],
  total: {
    value: 200,
    currency: 'USD',
  },
  insurance: [],
  diagnosis: [],
  item: [],
  meta: {
    tag: [],
  },
} as unknown as Claim;

const patient = {
  resourceType: 'Patient',
  id: 'pat-1',
  name: [
    {
      family: 'Doe',
      given: ['Jane'],
    },
  ],
  birthDate: '1990-01-01',
  address: [],
} as unknown as Patient;

const paymentNotice = (opts: {
  id: string;
  amount: number;
  paymentDate: string;
  method?: string;
  status?: PaymentNotice['status'];
}): PaymentNotice => {
  const { id, amount, paymentDate, method = 'cash', status = 'active' } = opts;
  return {
    resourceType: 'PaymentNotice',
    id,
    status,
    created: `${paymentDate}T12:00:00Z`,
    paymentDate,
    amount: {
      value: amount,
      currency: 'USD',
    },
    request: {
      type: 'Claim',
      identifier: {
        system: CLAIM_ENC_SYSTEM,
        value: 'enc-1',
      },
    },
    extension: [
      {
        url: PAYMENT_METHOD_EXTENSION_URL,
        valueString: method,
      },
    ],
    contained: [
      {
        resourceType: 'PaymentReconciliation',
        id: 'contained-reconciliation',
        status: 'active',
        created: `${paymentDate}T12:00:00Z`,
        paymentDate,
        paymentAmount: {
          value: amount,
          currency: 'USD',
        },
        disposition: `${method} collected from patient`,
      },
    ],
  } as PaymentNotice;
};

const makeBillingClient = (
  notices: PaymentNotice[],
  nioNotices: PaymentNotice[] = [],
  patients: Patient[] = []
): Oystehr => {
  const search = vi
    .fn()
    .mockImplementation(({ resourceType, params }: { resourceType: string; params: SearchParam[] }) => {
      const searchesSystem = (system: string): boolean =>
        params.some((p) => p.name === 'identifier' && String(p.value).startsWith(system));
      const results = (): (PaymentNotice | Patient)[] => {
        if (resourceType === 'Patient') {
          const id = params.find((p) => p.name === '_id')?.value;
          return patients.filter((p) => p.id === id);
        }
        if (resourceType !== 'PaymentNotice' || searchesSystem(WRITE_OFF_SYSTEM)) return [];
        return searchesSystem(NIO_INVOICE_PAYMENT_ID_SYSTEM) ? nioNotices : notices;
      };
      return Promise.resolve({
        unbundle: results,
        link: [],
      });
    });
  const batch = vi.fn().mockResolvedValue({
    resourceType: 'Bundle',
    entry: [],
  });
  return {
    fhir: {
      search,
      batch,
    },
  } as unknown as Oystehr;
};

describe('get-billing-claim-detail performEffect: patient payments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (fetchClaimGraph as Mock<typeof fetchClaimGraph>).mockResolvedValue({
      claim,
      patient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [],
      subscribers: [],
      documentReferences: [],
    });
    (resolvePayersByRef as Mock<typeof resolvePayersByRef>).mockResolvedValue(new Map());
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [],
      paymentReconciliationIdByClaimResponseId: new Map(),
      paymentReconciliationById: new Map(),
    });
    (fetchClaimFirstSubmittedDate as Mock<typeof fetchClaimFirstSubmittedDate>).mockResolvedValue('');
  });

  it('sums patient payments into patientPaid, nets the balance, and lists them newest-first', async () => {
    const notices = [
      paymentNotice({
        id: 'pn-old',
        amount: 30,
        paymentDate: '2026-07-01',
      }),
      paymentNotice({
        id: 'pn-new',
        amount: 60,
        paymentDate: '2026-07-10',
        method: 'check',
      }),
    ];
    const oystehr = makeBillingClient(notices);

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.patientPaid).toBe(90);
    // no ERA yet, so the claim is un-adjudicated
    expect(response.adjudicated).toBe(false);
    expect(response.balance).toBe(110);
    expect(response.patientPayments.map((p) => p.paymentNoticeId)).toEqual(['pn-new', 'pn-old']);
    expect(response.patientPayments[0]).toMatchObject({
      amount: 60,
      method: 'check',
      paymentDate: '2026-07-10',
    });
  });

  it('returns an empty list and zero patientPaid when no payments are linked', async () => {
    const oystehr = makeBillingClient([]);

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.patientPaid).toBe(0);
    expect(response.balance).toBe(200);
    expect(response.patientPayments).toEqual([]);
  });

  it('skips the invoice lookup while invoicing is not in the billing app', async () => {
    const oystehr = makeBillingClient([]);

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      { claimId: 'claim-1', secrets: {} } as never
    );

    expect(response.invoices).toEqual([]);
    expect(oystehr.fhir.search).not.toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Invoice' }));
  });

  it("shows the claim's own amount on an overdue NIO invoice that covers several claims", async () => {
    const nioInvoice = {
      ...buildBillingInvoice({
        status: 'issued',
        date: '2026-01-10T15:00:00.000Z',
        dueDate: '2026-01-17',
        recipient: {
          reference: 'Organization/nio-1',
        },
        claims: [
          {
            claimId: 'claim-1',
            amountCents: 15000,
          },
          {
            claimId: 'claim-2',
            amountCents: 15000,
          },
        ],
      }),
      id: 'invoice-1',
    };
    const oystehr = makeBillingClient([]);
    (oystehr.fhir.search as Mock).mockImplementation(({ resourceType }: { resourceType: string }) =>
      Promise.resolve({
        unbundle: () => (resourceType === 'Invoice' ? [nioInvoice] : []),
        link: [],
      })
    );

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {
          BILLING_INTEGRATION: 'ottehr',
          INVOICING_IN_BILLING_APP: 'true',
        },
      } as never
    );

    expect(response.invoices).toEqual([
      {
        id: 'invoice-1',
        status: 'issued',
        issueDate: '2026-01-10T15:00:00.000Z',
        dueDate: '2026-01-17',
        amount: 150,
        hostedInvoiceUrl: undefined,
        kind: 'nio',
        pastDue: true,
      },
    ]);
  });

  it('lists a cancelled refund for the audit trail but keeps it out of patientPaid and the balance', async () => {
    const notices = [
      paymentNotice({
        id: 'pn-charge',
        amount: 100,
        paymentDate: '2026-07-01',
        method: 'card',
      }),
      paymentNotice({
        id: 'pn-refund-failed',
        amount: -40,
        paymentDate: '2026-07-12',
        method: 'card',
        status: 'cancelled',
      }),
    ];
    const oystehr = makeBillingClient(notices);

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.patientPaid).toBe(100);
    expect(response.balance).toBe(100);
    expect(response.patientPayments.map((p) => p.paymentNoticeId)).toEqual(['pn-refund-failed', 'pn-charge']);
    expect(response.patientPayments[0].status).toBe('cancelled');
  });

  it("settles the balance with the claim's NIO invoice payments, listed apart from patient payments", async () => {
    const nioPayment: PaymentNotice = {
      ...paymentNotice({
        id: 'pn-nio',
        amount: 150,
        paymentDate: '2026-07-20',
        method: 'wire',
      }),
      identifier: [
        {
          system: NIO_INVOICE_PAYMENT_ID_SYSTEM,
          value: 'payment-1',
        },
      ],
      request: {
        reference: 'Claim/claim-1',
      },
      extension: [
        {
          url: PAYMENT_METHOD_EXTENSION_URL,
          valueString: 'wire',
        },
        invoicePaymentExtension('invoice-1'),
      ],
      contained: [
        {
          resourceType: 'PaymentReconciliation',
          id: 'contained-reconciliation',
          status: 'active',
          created: '2026-07-20T12:00:00Z',
          paymentDate: '2026-07-20',
          paymentAmount: {
            value: 150,
            currency: 'USD',
          },
          identifier: [
            {
              system: PAYMENT_REFERENCE_IDENTIFIER_SYSTEM,
              value: 'WIRE-88',
            },
          ],
        },
      ],
    };
    const oystehr = makeBillingClient(
      [
        paymentNotice({
          id: 'pn-patient',
          amount: 50,
          paymentDate: '2026-07-01',
        }),
      ],
      [nioPayment]
    );

    const response = await performEffect(
      oystehr,
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.patientPaid).toBe(50);
    expect(response.nioPaid).toBe(150);
    expect(response.balance).toBe(0);
    expect(response.patientPayments.map((p) => p.paymentNoticeId)).toEqual(['pn-patient']);
    expect(response.nioPayments).toEqual([
      {
        paymentNoticeId: 'pn-nio',
        invoiceId: 'invoice-1',
        paymentDate: '2026-07-20',
        amount: 150,
        method: 'wire',
        reference: 'WIRE-88',
        status: 'active',
      },
    ]);
  });
});

describe('get-billing-claim-detail performEffect: remits and insurance payments', () => {
  const PAYER_REF = 'https://rcm-api.zapehr.com/v1/payer/acme';

  const claimWithItems: Claim = {
    ...claim,
    item: [
      {
        sequence: 1,
        productOrService: {
          coding: [{ code: '99213' }],
        },
        servicedDate: '2026-07-01',
        net: { value: 150, currency: 'USD' },
      },
      {
        sequence: 2,
        productOrService: {
          coding: [{ code: '81002' }],
        },
        servicedDate: '2026-07-01',
        net: { value: 50, currency: 'USD' },
      },
    ],
    identifier: [
      ...(claim.identifier ?? []),
      {
        system: CLAIM_PAYER_CLAIM_CONTROL_NUMBER_IDENTIFIER_SYSTEM,
        value: 'PCCN-12345',
      },
    ],
  };

  // the ERA the first remit arrived on; process-era PaymentReconciliations carry no paymentIssuer
  const era: PaymentReconciliation = {
    resourceType: 'PaymentReconciliation',
    id: 'payment-reconciliation-1',
    status: 'active',
    created: '2026-07-14T10:00:00Z',
    paymentDate: '2026-07-16',
    identifier: [{ system: ERA_CHECK_SYSTEM, value: 'CHK-1' }],
    paymentAmount: { value: 500, currency: 'USD' },
  };

  const linkedRemit = claimResponse({
    id: 'cr-linked',
    created: '2026-07-15',
    request: { reference: 'Claim/claim-1' },
    insurer: { reference: PAYER_REF },
    item: [
      eraItem({
        sequence: 1,
        procedureCode: '99213',
        adjudication: [
          adjudication('charge', 150),
          adjudication('allowed', 100),
          adjudication('paid', 80),
          casAdjustment('CO', 50, '45'),
          casAdjustment('PR', 20, '3'),
        ],
      }),
    ],
    // the process-era converter's bucket for claim-level CAS adjustments
    addItem: [
      {
        productOrService: { coding: [{ code: 'unknown' }] },
        adjudication: [casAdjustment('OA', 5, '23')],
      },
    ],
    extension: [
      {
        url: ERA_ICN_EXTENSION,
        valueString: 'PCCN-12345',
      },
    ],
  });

  const unlinkedRemit = claimResponse({
    id: 'cr-unlinked',
    created: '2026-07-20',
    request: { reference: 'Claim/claim-1' },
    item: [
      eraItem({
        sequence: 2,
        procedureCode: '81002',
        adjudication: [adjudication('paid', 40)],
      }),
    ],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    (fetchClaimGraph as Mock<typeof fetchClaimGraph>).mockResolvedValue({
      claim: claimWithItems,
      patient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [],
      subscribers: [],
      documentReferences: [],
    });
    (resolvePayersByRef as Mock<typeof resolvePayersByRef>).mockResolvedValue(
      new Map([[PAYER_REF, { resourceType: 'Organization', id: 'org-acme', name: 'Acme Health' } as Organization]])
    );
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [unlinkedRemit, linkedRemit],
      paymentReconciliationIdByClaimResponseId: new Map([['cr-linked', 'payment-reconciliation-1']]),
      paymentReconciliationById: new Map([['payment-reconciliation-1', era]]),
    });
    (fetchClaimFirstSubmittedDate as Mock<typeof fetchClaimFirstSubmittedDate>).mockResolvedValue(
      '2026-07-02T12:00:00Z'
    );
  });

  const run = (): ReturnType<typeof performEffect> =>
    performEffect(
      makeBillingClient([]),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

  it('carries the ERA and check behind each remit, newest remit first', async () => {
    const response = await run();

    expect(response.remits.map((remit) => remit.claimResponseId)).toEqual(
      expect.arrayContaining(['cr-unlinked', 'cr-linked'])
    );
    expect(response.remits[0]).toMatchObject({
      paymentReconciliationId: 'payment-reconciliation-1',
      checkNumber: 'CHK-1',
      checkDate: '2026-07-16',
      payerName: 'Acme Health',
    });
    // no era-processing Provenance links this one to an ERA
    expect(response.remits[1]).toMatchObject({
      paymentReconciliationId: '',
      checkNumber: '',
      checkDate: '',
    });
  });

  it("joins each remit's adjudicated lines to the claim's service lines", async () => {
    const response = await run();

    const [line, claimLevel] = response.remits[0].serviceLines;
    expect(line).toMatchObject({
      claimItemSequence: 1,
      isClaimLevel: false,
      cptCode: '99213',
      billed: 150,
      allowed: 100,
      paid: 80,
      copay: 20,
      adjustments: [
        { groupCode: 'CO', reasonCode: '45', amount: 50 },
        { groupCode: 'PR', reasonCode: '3', amount: 20 },
      ],
    });
    expect(claimLevel).toMatchObject({
      claimItemSequence: null,
      isClaimLevel: true,
      adjustments: [{ groupCode: 'OA', reasonCode: '23', amount: 5 }],
    });
    expect(response.remits[1].serviceLines).toEqual([expect.objectContaining({ claimItemSequence: 2, paid: 40 })]);
  });

  it('dates each insurance payment by remit and check, naming the payer from its remit', async () => {
    const response = await run();

    expect(response.insurancePayments).toEqual([
      {
        paymentReconciliationId: 'payment-reconciliation-1',
        checkNumber: 'CHK-1',
        remitDate: '2026-07-14T10:00:00Z',
        checkDate: '2026-07-16',
        paymentAmount: 500,
        payerName: 'Acme Health',
        payerClaimControlNumber: 'PCCN-12345',
      },
    ]);
  });

  it("resolves the payer from the linked remit when the ERA's paymentIssuer is an unresolvable EDI sender", async () => {
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [unlinkedRemit, linkedRemit],
      paymentReconciliationIdByClaimResponseId: new Map([['cr-linked', 'payment-reconciliation-1']]),
      paymentReconciliationById: new Map([
        [
          'payment-reconciliation-1',
          { ...era, paymentIssuer: { reference: 'Organization/edi-sender', display: 'EDI 123456789' } },
        ],
      ]),
    });

    const response = await run();

    expect(response.insurancePayments[0].payerName).toBe('Acme Health');
  });

  it("names a remit's payer from its ERA's paymentIssuer over the ClaimResponse insurer a match stamped", async () => {
    const CIGNA_REF = 'https://rcm-api.zapehr.com/v1/payer/cigna';
    (resolvePayersByRef as Mock<typeof resolvePayersByRef>).mockResolvedValue(
      new Map([
        [PAYER_REF, { resourceType: 'Organization', id: 'org-acme', name: 'Acme Health' } as Organization],
        [CIGNA_REF, { resourceType: 'Organization', id: 'org-cigna', name: 'Cigna' } as Organization],
      ])
    );
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [unlinkedRemit, linkedRemit],
      paymentReconciliationIdByClaimResponseId: new Map([['cr-linked', 'payment-reconciliation-1']]),
      paymentReconciliationById: new Map([
        ['payment-reconciliation-1', { ...era, paymentIssuer: { reference: CIGNA_REF } }],
      ]),
    });

    const response = await run();

    // cr-linked still carries the primary payer stamped by match-claim-response
    expect(response.remits[0].payerName).toBe('Cigna');
    expect(response.insurancePayments[0].payerName).toBe('Cigna');
  });

  it("prefers the linked remit's insurer display over the EDI sender's when neither payer resolves", async () => {
    (resolvePayersByRef as Mock<typeof resolvePayersByRef>).mockResolvedValue(new Map());
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [unlinkedRemit, { ...linkedRemit, insurer: { reference: PAYER_REF, display: 'Acme (ERA)' } }],
      paymentReconciliationIdByClaimResponseId: new Map([['cr-linked', 'payment-reconciliation-1']]),
      paymentReconciliationById: new Map([
        [
          'payment-reconciliation-1',
          { ...era, paymentIssuer: { reference: 'Organization/edi-sender', display: 'EDI 123456789' } },
        ],
      ]),
    });

    const response = await run();

    expect(response.insurancePayments[0].payerName).toBe('Acme (ERA)');
  });

  it('reports when the claim was first submitted', async () => {
    const response = await run();

    expect(response.firstSubmittedDate).toBe('2026-07-02T12:00:00Z');
    expect(fetchClaimFirstSubmittedDate).toHaveBeenCalledWith(expect.anything(), 'claim-1');
  });

  it('reads the ERA remits through the billing client and only the untagged submissions without it', async () => {
    const billingClient = makeBillingClient([]);
    const untaggedClient = {} as unknown as Oystehr;

    await performEffect(billingClient, untaggedClient, { claimId: 'claim-1', secrets: {} } as never);

    expect(fetchErasForClaim).toHaveBeenCalledWith(billingClient, 'claim-1');
    expect(fetchClaimFirstSubmittedDate).toHaveBeenCalledWith(untaggedClient, 'claim-1');
  });

  it('has a payer claim control number', async () => {
    const response = await run();

    expect(response.payerClaimControlNumber).toBe('PCCN-12345');
  });
});

describe('get-billing-claim-detail performEffect: non-insurance payer', () => {
  const NIO_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
  const claimWithNioPayer = {
    ...claim,
    extension: [
      {
        url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
        valueReference: { reference: `Organization/${NIO_ID}`, display: 'FedEx' },
      },
    ],
  } as Claim;

  const graphFor = (graphClaim: Claim): void => {
    (fetchClaimGraph as Mock).mockResolvedValue({
      claim: graphClaim,
      patient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [],
      subscribers: [],
      documentReferences: [],
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    graphFor(claimWithNioPayer);
    (resolvePayersByRef as Mock).mockResolvedValue(new Map());
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [],
      paymentReconciliationIdByClaimResponseId: new Map(),
      paymentReconciliationById: new Map(),
    });
  });

  const withGet = (get: Mock): Oystehr => {
    const base = makeBillingClient([]);
    (base.fhir as unknown as { get: Mock }).get = get;
    return base;
  };

  it('resolves the payer name from the live NIO Organization', async () => {
    const get = vi.fn().mockResolvedValue({ resourceType: 'Organization', id: NIO_ID, name: 'FedEx Corporation' });

    const response = await performEffect(
      withGet(get),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(get).toHaveBeenCalledWith({ resourceType: 'Organization', id: NIO_ID });
    expect(response.nonInsurancePayerFhirId).toBe(NIO_ID);
    expect(response.nonInsurancePayerName).toBe('FedEx Corporation');
  });

  it('falls back to the display stamped on the claim when the NIO cannot be resolved', async () => {
    const get = vi.fn().mockRejectedValue(new Error('gone'));

    const response = await performEffect(
      withGet(get),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.nonInsurancePayerFhirId).toBe(NIO_ID);
    expect(response.nonInsurancePayerName).toBe('FedEx');
  });

  it('leaves the payer fields empty for claims without one', async () => {
    graphFor(claim);
    const get = vi.fn();

    const response = await performEffect(
      withGet(get),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(get).not.toHaveBeenCalled();
    expect(response.nonInsurancePayerFhirId).toBe('');
    expect(response.nonInsurancePayerName).toBe('');
  });
});

describe('get-billing-claim-detail performEffect: custom insurance organization payer', () => {
  const PAYER_ORG_ID = '9c1b2a3d-1111-4111-8111-abcdefabcdef';
  const customPayerOrg = {
    resourceType: 'Organization',
    id: PAYER_ORG_ID,
    name: 'Acme Custom Insurance',
    type: [{ coding: [{ system: NIO_ORGANIZATION_KIND_SYSTEM, code: CUSTOM_INSURANCE_ORG_KIND_CODE }] }],
    identifier: [{ system: CUSTOM_INSURANCE_ORG_ID_SYSTEM, value: 'OTR-ACME' }],
  } as unknown as Organization;

  const claimWithCustomInsurer = {
    ...claim,
    insurer: { reference: `Organization/${PAYER_ORG_ID}` },
  } as Claim;

  beforeEach(() => {
    vi.clearAllMocks();
    (fetchClaimGraph as Mock).mockResolvedValue({
      claim: claimWithCustomInsurer,
      patient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [],
      subscribers: [],
      documentReferences: [],
    });
    (resolvePayersByRef as Mock).mockResolvedValue(new Map([[`Organization/${PAYER_ORG_ID}`, customPayerOrg]]));
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [],
      paymentReconciliationIdByClaimResponseId: new Map(),
      paymentReconciliationById: new Map(),
    });
  });

  it('shows the custom insurance organization name and business id as the payer', async () => {
    const response = await performEffect(
      makeBillingClient([]),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.payorFhirId).toBe(PAYER_ORG_ID);
    expect(response.payerName).toBe('Acme Custom Insurance');
    expect(response.payerId).toBe('OTR-ACME');
  });

  it("names the primary payer from the claim's focal coverage, not a stale Claim.insurer", async () => {
    const coveragePayerOrg = {
      ...customPayerOrg,
      id: 'coverage-payer',
      name: 'Claim Coverage Insurance',
      identifier: [{ system: CUSTOM_INSURANCE_ORG_ID_SYSTEM, value: 'OTR-COV' }],
    } as Organization;
    (fetchClaimGraph as Mock).mockResolvedValue({
      claim: claimWithCustomInsurer,
      patient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [
        {
          resourceType: 'Coverage',
          id: 'cov-1',
          status: 'active',
          payor: [{ reference: 'Organization/coverage-payer' }],
        },
      ],
      subscribers: [],
      documentReferences: [],
    });
    (resolvePayersByRef as Mock).mockResolvedValue(
      new Map([
        [`Organization/${PAYER_ORG_ID}`, customPayerOrg],
        ['Organization/coverage-payer', coveragePayerOrg],
      ])
    );

    const response = await performEffect(
      makeBillingClient([]),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );

    expect(response.coverageFhirId).toBe('cov-1');
    expect(response.payerName).toBe('Claim Coverage Insurance');
    expect(response.payerId).toBe('OTR-COV');
  });
});

describe('get-billing-claim-detail performEffect: patient identifiers', () => {
  const clinicalPatient = { ...patient, id: 'clinical-pat-1' } as Patient;
  const mainPatient = {
    ...copyBillingPatient({ patient: clinicalPatient, clinicalId: 'clinical-pat-1', clinicalFriendlyId: 'PID-77' }),
    id: 'billing-main-1',
  } as Patient;
  const workingCopy = {
    ...copyBillingPatient({
      patient: mainPatient,
      workingCopy: true,
      clinicalId: 'clinical-pat-1',
      clinicalFriendlyId: 'PID-77',
    }),
    id: 'billing-copy-1',
  } as Patient;

  const detailFor = (claimPatient: Patient): ReturnType<typeof performEffect> => {
    (fetchClaimGraph as Mock<typeof fetchClaimGraph>).mockResolvedValue({
      claim,
      patient: claimPatient,
      billingProvider: undefined,
      serviceFacility: undefined,
      renderingProvider: undefined,
      orderingProviders: [],
      coverages: [],
      subscribers: [],
      documentReferences: [],
    });
    return performEffect(
      makeBillingClient([], [], [mainPatient]),
      {} as unknown as Oystehr,
      {
        claimId: 'claim-1',
        secrets: {},
      } as never
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (resolvePayersByRef as Mock<typeof resolvePayersByRef>).mockResolvedValue(new Map());
    (fetchErasForClaim as Mock<typeof fetchErasForClaim>).mockResolvedValue({
      claimResponses: [],
      paymentReconciliationIdByClaimResponseId: new Map(),
      paymentReconciliationById: new Map(),
    });
    (fetchClaimFirstSubmittedDate as Mock<typeof fetchClaimFirstSubmittedDate>).mockResolvedValue('');
  });

  it("returns the clinical patient's id and PID, apart from the billing parent the working copy came from", async () => {
    const response = await detailFor(workingCopy);

    expect(response.patientId).toBe('billing-copy-1');
    expect(response.patientOriginalId).toBe('billing-main-1');
    expect(response.patientClinicalId).toBe('clinical-pat-1');
    expect(response.patientFriendlyId).toBe('PID-77');
  });

  it("reads the PID from the billing parent when the working copy doesn't carry it", async () => {
    const copyWithoutPid = {
      ...workingCopy,
      extension: workingCopy.extension?.filter((e) => e.url !== SOURCE_FRIENDLY_PATIENT_ID_EXTENSION),
    } as Patient;

    const response = await detailFor(copyWithoutPid);

    expect(response.patientFriendlyId).toBe('PID-77');
  });
});
