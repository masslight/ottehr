/**
 * The Routine / Shared decision / Risk-based tag of every vaccine on the Vaccine Schedule page, per tab and, where the
 * tag changes with age or risk, per group of patients. The supporting data has no tag field, so every entry records
 * what it rests on: wording in the shipped data, a confirmed clinical decision, or the CDSi Standard series rule.
 * An entry without a `level` is awaiting clinical review and shows as such; nothing falls back to Routine.
 *
 * The Standard series rule applies to the CDC CDSi data only (the ticket's "routine schedule"). The AIRA seasonal and
 * adult RSV data is tagged from its wording alone.
 */
export type VaccineScheduleLevel = 'Routine' | 'Shared decision' | 'Risk-based';

export type VaccineScheduleTab = 'children' | 'adults' | 'seasonal';

export interface VaccineScheduleClassification {
  /** The patients the entry covers when the tag differs within a vaccine, e.g. "27–45 years". */
  who?: string;
  /** Omitted while the tag awaits clinical review. */
  level?: VaccineScheduleLevel;
  /** What the tag rests on; for a tag awaiting review, what is unresolved. */
  basis: string;
}

const CDSI_STANDARD =
  'CDC CDSi Standard series: given without any patient indication, and the data has no shared-decision, risk-based ' +
  'or catch-up wording for these patients.';
const routine: VaccineScheduleClassification[] = [{ level: 'Routine', basis: CDSI_STANDARD }];
const MENB_SHARED =
  'CDC data: "ACIP recommends a MenB vaccine series for persons aged 16-23 years on the basis of shared clinical ' +
  'decision-making".';
const RSV_ADULT_GUIDANCE =
  'AIRA data: "For adults 60-74 years without any high-risk condition, vaccination is within the FDA-approved ' +
  'indication (60 years and older) but below the AAFP\'s risk-based threshold; shared decision-making is appropriate".';
const NO_AIRA_WORDING = 'Awaiting clinical review: the AIRA data has no Routine, shared-decision or risk wording';

/** Children and adult lanes by lane id; seasonal lanes by CDSi series name. */
export const SCHEDULE_CLASSIFICATIONS: Record<VaccineScheduleTab, Record<string, VaccineScheduleClassification[]>> = {
  children: {
    hepb: routine,
    rota: routine,
    dtap: routine,
    hib: routine,
    pcv: routine,
    ipv: routine,
    mmr: routine,
    var: routine,
    hepa: routine,
    hpv: [
      {
        level: 'Routine',
        basis: `${CDSI_STANDARD} AAP schedule: "The AAP recommends starting the HPV series between the ages of 9 and 12 years".`,
      },
    ],
    menacwy: routine,
    menb: [{ level: 'Shared decision', basis: MENB_SHARED }],
  },
  adults: {
    hepb: [
      { who: '19–59 years', level: 'Routine', basis: CDSI_STANDARD },
      {
        who: '60 years and older, meeting risk-based recommendations',
        level: 'Risk-based',
        basis:
          'CDC data: "Anyone age 60 years or older who does not meet risk-based recommendations may still receive ' +
          'Hepatitis B vaccination."',
      },
      {
        who: '60 years and older, not meeting risk-based recommendations',
        basis: 'Awaiting clinical review: the CDC data says these patients "may still receive" the vaccine.',
      },
    ],
    dtap: routine,
    ipv: [
      {
        basis:
          'Awaiting clinical review: the forecast only continues a polio series already started, while the CDC data ' +
          'says "Adults (aged > 18 years) who are known or suspected to be unvaccinated or incompletely vaccinated ' +
          'against polio should complete a primary vaccination series with IPV."',
      },
    ],
    mmr: routine,
    var: routine,
    hepa: [
      {
        basis:
          'Awaiting clinical review: the forecast only continues a Hep A series started before 19, and the CDC data ' +
          'has no adult wording.',
      },
    ],
    hpv: [
      {
        who: '19–26 years',
        basis: 'Awaiting clinical review: catch-up (clinical decision of 2026-12-03), which is none of the three tags.',
      },
      {
        who: '27–45 years',
        level: 'Shared decision',
        basis:
          'CDC data: "Shared clinical decision-making (SCDM) is recommended regarding Human papillomavirus (HPV) ' +
          'vaccination for persons 27-45 years of age." Clinical decision of 2026-12-03.',
      },
    ],
    menacwy: [
      {
        who: '19–21 years',
        basis:
          'Awaiting clinical review: the CDC data calls it catch-up: "Persons aged 19-21 years who have not received ' +
          'a dose after their 16th birthday can receive a single MenACWY dose as part of catch-up vaccination."',
      },
    ],
    menb: [{ who: '19–23 years', level: 'Shared decision', basis: MENB_SHARED }],
    zoster: routine,
    'pneumo-adult': routine,
    'rsv-adult': [
      { who: '60–74 years, without a high-risk condition', level: 'Shared decision', basis: RSV_ADULT_GUIDANCE },
      { who: '60–74 years, with a high-risk condition', level: 'Risk-based', basis: RSV_ADULT_GUIDANCE },
      { who: '75 years and older', basis: `${NO_AIRA_WORDING}; 75 years is the data's recommended age.` },
    ],
  },
  seasonal: {
    'Influenza standard series': [{ basis: `${NO_AIRA_WORDING} for influenza.` }],
    'COVID-19 start at 6mo-23mo series': [{ basis: `${NO_AIRA_WORDING}; the series has no guidance.` }],
    'COVID-19 start at 2 years+ series': [
      {
        who: '2–18 years, in the AAP risk groups',
        level: 'Risk-based',
        basis:
          'AIRA data: "The AAP recommends a single dose of age-appropriate 2026-2027 COVID-19 vaccine for persons 2 ' +
          'through 18 years and in the following risk groups".',
      },
      {
        who: '2–18 years, not at increased risk',
        basis:
          'Awaiting clinical review: the AIRA data says they "should be offered a single dose" when a parent or ' +
          'guardian desires their protection.',
      },
      { who: '19 years and older', basis: `${NO_AIRA_WORDING} for adults.` },
    ],
    'RSV 1-dose series': [{ basis: `${NO_AIRA_WORDING} for the infant antibody.` }],
  },
};
