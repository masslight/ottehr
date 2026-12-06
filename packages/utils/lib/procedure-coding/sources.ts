import type { CodingSource } from './model.types';

/**
 * The public pages a panel message or Possible codes list can link to. Fixed addresses only: a source
 * is never built from form input and never fetched by the server; the panel renders it as a plain link.
 */
export const CODING_SOURCES = {
  NcciChapter3: {
    name: 'NCCI Policy Manual, Ch. III',
    url: 'https://www.cms.gov/files/document/03-chapter3-ncci-medicare-policy-manual-2026-final.pdf',
  },
  NcciChapter4: {
    name: 'NCCI Policy Manual, Ch. IV',
    url: 'https://www.cms.gov/files/document/04-chapter4-ncci-medicare-policy-manual-2026-final.pdf',
  },
  MedicareMueTable: {
    name: 'Medicare MUE table',
    url: 'https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edits-mues',
  },
  MedicareAddOnCodeEdits: {
    name: 'Medicare add-on code edits',
    url: 'https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-add-code-edits',
  },
  AcepNowNailProcedures: {
    name: 'ACEP Now, nail procedures',
    url: 'https://www.acepnow.com/article/how-to-code-nail-procedures/',
  },
  AcepWoundRepairFaq: {
    name: 'ACEP Wound Repair FAQ',
    url: 'https://www.acep.org/administration/reimbursement/reimbursement-faqs/wound-repair',
  },
} as const satisfies Record<string, CodingSource>;
