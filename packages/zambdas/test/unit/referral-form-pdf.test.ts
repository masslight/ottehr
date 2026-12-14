import Oystehr from '@oystehr/sdk';
import { Practitioner, ServiceRequest } from 'fhir/r4b';
import { join } from 'path';
import { PDFPage } from 'pdf-lib';
import { makeReferralServiceRequest } from 'utils/lib/fhir/referral';
import { SaveReferralInput } from 'utils/lib/types/api/referrals/referrals.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPdf } from '../../src/shared/pdf/pdf-common';
import { PDF_CLIENT_STYLES } from '../../src/shared/pdf/pdf-consts';
import {
  composeReferralFormData,
  ReferralFormData,
  ReferralFormInput,
  referralFormRenderConfig,
} from '../../src/shared/pdf/referral-form-pdf';

const oystehr = new Oystehr({});

const FRACTURE = { code: 'S52.501A', display: 'Unspecified fracture of the lower end of right radius' };

const referral: SaveReferralInput = {
  patientId: 'pat-1',
  encounterId: 'enc-1',
  specialty: 'Orthopedics',
  reason: 'Distal radius fracture',
  urgency: 'urgent',
  whatIsAsked: 'evaluate-and-treat',
  whoSchedules: 'patient',
  responseRequested: false,
  includeDocuments: [],
};

const serviceRequest = (overrides: Partial<SaveReferralInput> = {}): ServiceRequest =>
  makeReferralServiceRequest(
    { ...referral, ...overrides },
    {
      patientId: 'pat-1',
      encounterId: 'enc-1',
      requester: { reference: 'Practitioner/prac-1', display: 'Jordan Rivera, MD' },
      now: '2026-10-23T15:00:00.000Z',
    }
  );

const practitionerWith = (suffix?: string[], family = 'Rivera'): Practitioner => ({
  resourceType: 'Practitioner',
  id: 'prac-1',
  name: [{ given: ['Jordan'], family, suffix }],
});

const input = (overrides: Partial<ReferralFormInput> = {}): ReferralFormInput => ({
  serviceRequest: serviceRequest(),
  patient: { resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Maya'], family: 'Example' }] },
  practitioner: practitionerWith(['MD']),
  timezone: 'America/New_York',
  oystehr,
  ...overrides,
});

describe('composeReferralFormData', () => {
  it('carries each diagnosis as its code and name, the prior authorization answer and the provider credentials', () => {
    const data = composeReferralFormData(
      input({
        serviceRequest: serviceRequest({
          diagnoses: [FRACTURE, { code: 'W19.XXXA', display: '' }],
          priorAuthorizationNeeded: false,
        }),
        practitioner: practitionerWith(['MD', 'FAAOS']),
      })
    );

    expect(data.referral.diagnoses).toEqual([`${FRACTURE.code} - ${FRACTURE.display}`, 'W19.XXXA']);
    expect(data.referral.priorAuthorizationNeeded).toBe(false);
    expect(data.provider).toMatchObject({ signatureName: 'Jordan Rivera', credentials: 'MD, FAAOS' });
  });

  it('has no diagnoses, prior authorization answer or credentials when the referral and the provider have none', () => {
    const data = composeReferralFormData(input({ practitioner: practitionerWith() }));

    expect(data.referral.diagnoses).toEqual([]);
    expect(data.referral.priorAuthorizationNeeded).toBeUndefined();
    expect(data.provider.credentials).toBeUndefined();
  });
});

describe('referral form PDF', () => {
  const fromPackageRoot = (paths: Record<string, string> | undefined): Record<string, string> | undefined =>
    paths && Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, join(__dirname, '..', '..', path)]));

  const { initialPage } = PDF_CLIENT_STYLES;
  const PAGE_RIGHT_BOUND = initialPage.width - (initialPage.pageMargins.right ?? 0);

  type DrawnText = { text: string; x: number; y: number };

  const render = async (data: ReferralFormData): Promise<DrawnText[]> => {
    const drawText = vi.spyOn(PDFPage.prototype, 'drawText');
    drawText.mockClear();
    await renderPdf(
      data,
      {
        ...referralFormRenderConfig,
        assetPaths: { fonts: fromPackageRoot(referralFormRenderConfig.assetPaths.fonts) },
      },
      ''
    );
    return drawText.mock.calls.map(([text, options]) => {
      const x = options?.x ?? 0;
      const width = options?.font?.widthOfTextAtSize(text, options.size ?? 0) ?? 0;
      expect(x + width, `"${text}" runs past the right margin`).toBeLessThanOrEqual(PAGE_RIGHT_BOUND + 0.5);
      return { text: text.trimEnd(), x, y: options?.y ?? 0 };
    });
  };

  const find = (drawn: DrawnText[], text: string): DrawnText => {
    const match = drawn.find((line) => line.text === text);
    expect(match, `"${text}" was not drawn`).toBeDefined();
    return match!;
  };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws the diagnosis after the reason and the prior authorization answer after who schedules', async () => {
    const drawn = await render(
      composeReferralFormData(
        input({ serviceRequest: serviceRequest({ diagnoses: [FRACTURE], priorAuthorizationNeeded: true }) })
      )
    );
    const texts = drawn.map((line) => line.text);

    const reason = find(drawn, 'Reason for referral:');
    const diagnosis = find(drawn, 'Diagnosis:');
    const urgency = find(drawn, 'Urgency:');
    const whoSchedules = find(drawn, 'Who schedules:');
    const priorAuthorization = find(drawn, 'Prior authorization needed:');
    const documents = find(drawn, 'Documents included:');
    expect(diagnosis.y).toBeLessThan(reason.y);
    expect(urgency.y).toBeLessThan(diagnosis.y);
    expect(priorAuthorization.y).toBeLessThan(whoSchedules.y);
    expect(documents.y).toBeLessThan(priorAuthorization.y);
    expect(texts[texts.indexOf('Diagnosis:') + 1]).toBe(`${FRACTURE.code} - ${FRACTURE.display}`);
    expect(texts[texts.indexOf('Prior authorization needed:') + 1]).toBe('Yes');
  });

  it('draws neither line for a referral without a diagnosis or a prior authorization answer', async () => {
    const texts = (await render(composeReferralFormData(input()))).map((line) => line.text);

    expect(texts).not.toContain('Diagnosis:');
    expect(texts).not.toContain('Prior authorization needed:');
  });

  it('prints a "No" for prior authorization, which is an answer', async () => {
    const texts = (
      await render(
        composeReferralFormData(input({ serviceRequest: serviceRequest({ priorAuthorizationNeeded: false }) }))
      )
    ).map((line) => line.text);

    expect(texts[texts.indexOf('Prior authorization needed:') + 1]).toBe('No');
  });

  it('signs with the credentials beside the name, above the printed name', async () => {
    const drawn = await render(composeReferralFormData(input()));

    const signature = find(drawn, 'Jordan Rivera');
    const credentials = find(drawn, ', MD');
    const printedName = find(drawn, 'Jordan Rivera, MD');
    expect(credentials.y).toBe(signature.y);
    expect(credentials.x).toBeGreaterThan(signature.x);
    expect(printedName.y).toBeLessThan(signature.y);
  });

  it('leaves the same room between the signature and the printed name whether or not it carries credentials', async () => {
    const roomUnderSignature = async (suffix?: string[]): Promise<number> => {
      const drawn = await render(composeReferralFormData(input({ practitioner: practitionerWith(suffix) })));
      const printedName = suffix ? `Jordan Rivera, ${suffix.join(', ')}` : 'Jordan Rivera';
      return (
        drawn.find((line) => line.text === 'Jordan Rivera')!.y - drawn.findLast((line) => line.text === printedName)!.y
      );
    };

    expect(await roomUnderSignature(['MD'])).toBe(await roomUnderSignature());
  });

  it('keeps the credentials of a signature that wraps, after its last line', async () => {
    const family = 'Featherstonehaugh Montgomery Wellington Smythe Ashworth Blackwood Carrington Davenport Ellsworth';
    const drawn = await render(composeReferralFormData(input({ practitioner: practitionerWith(['MD'], family) })));

    const credentialsIndex = drawn.findIndex((line) => line.text === ', MD');
    expect(credentialsIndex).toBeGreaterThan(0);
    const lastSignatureLine = drawn[credentialsIndex - 1];
    expect(lastSignatureLine.text).not.toBe(`Jordan ${family}`);
    expect(drawn[credentialsIndex].y).toBe(lastSignatureLine.y);
    expect(drawn[credentialsIndex].x).toBeGreaterThan(lastSignatureLine.x);
  });
});
