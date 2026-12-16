export type VaccineScheduleLevel = 'Routine' | 'Shared decision' | 'Risk-based';

export type VaccineScheduleTab = 'children' | 'adults' | 'seasonal';

export interface VaccineScheduleClassification {
  who?: string;
  level: VaccineScheduleLevel;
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
const ADULT_NOTES = 'Clinical decision of 2026-12-14, from the CDC adult schedule notes';
const CHILD_NOTES = 'Clinical decision of 2026-12-14, from the CDC child and adolescent schedule notes';
const COVID_CHILD_SHARED =
  `${CHILD_NOTES}: shared clinical decision-making from 6 months to 17 years, when not moderately or severely ` +
  'immunocompromised.';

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
        who: '60 years and older',
        level: 'Risk-based',
        basis:
          'CDC data: "Anyone age 60 years or older who does not meet risk-based recommendations may still receive ' +
          `Hepatitis B vaccination." ${ADULT_NOTES}: any adult 60 or older who asks for it should receive the series.`,
      },
    ],
    dtap: routine,
    ipv: [
      {
        level: 'Routine',
        basis:
          'CDC data: "Adults (aged > 18 years) who are known or suspected to be unvaccinated or incompletely vaccinated ' +
          'against polio should complete a primary vaccination series with IPV." Clinical decision of 2026-12-14.',
      },
    ],
    mmr: routine,
    var: routine,
    hepa: [
      {
        level: 'Risk-based',
        basis: `${ADULT_NOTES}: for adults at increased risk, and anyone not fully vaccinated who asks for it.`,
      },
    ],
    hpv: [
      {
        who: '19–26 years',
        level: 'Routine',
        basis: `${ADULT_NOTES}: everyone through age 26 completes the 2- or 3-dose series.`,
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
        level: 'Risk-based',
        basis:
          `${ADULT_NOTES}, which recommend MenACWY for adults only in special situations, such as first-year ` +
          'college students in residential housing and military recruits.',
      },
    ],
    menb: [{ who: '19–23 years', level: 'Shared decision', basis: MENB_SHARED }],
    zoster: routine,
    'pneumo-adult': routine,
    'rsv-adult': [
      { who: '60–74 years, without a high-risk condition', level: 'Shared decision', basis: RSV_ADULT_GUIDANCE },
      { who: '60–74 years, with a high-risk condition', level: 'Risk-based', basis: RSV_ADULT_GUIDANCE },
      { who: '75 years and older', level: 'Routine', basis: `${ADULT_NOTES}: everyone aged 75 years or older.` },
    ],
  },
  seasonal: {
    'Influenza standard series': [
      {
        level: 'Routine',
        basis: 'Clinical decision of 2026-12-14, from the CDC child and adult schedule notes: a dose every season.',
      },
    ],
    'COVID-19 start at 6mo-23mo series': [{ level: 'Shared decision', basis: COVID_CHILD_SHARED }],
    'COVID-19 start at 2 years+ series': [
      {
        who: '2–18 years, in the AAP risk groups',
        level: 'Risk-based',
        basis:
          'AIRA data: "The AAP recommends a single dose of age-appropriate 2026-2027 COVID-19 vaccine for persons 2 ' +
          'through 18 years and in the following risk groups".',
      },
      { who: '2–17 years, not at increased risk', level: 'Shared decision', basis: COVID_CHILD_SHARED },
      {
        who: '18 years, not at increased risk',
        level: 'Routine',
        basis: `${CHILD_NOTES}: routine at 18, when not moderately or severely immunocompromised.`,
      },
      { who: '19 years and older', level: 'Routine', basis: `${ADULT_NOTES}: for every adult.` },
    ],
    'RSV 1-dose series': [
      {
        level: 'Routine',
        basis: `${CHILD_NOTES}: for infants born October to March in most of the continental United States.`,
      },
    ],
  },
};
