export type ImmunizationGroupId =
  | 'hepb'
  | 'rota'
  | 'dtap'
  | 'hib'
  | 'pcv'
  | 'pneumo-adult'
  | 'ipv'
  | 'rsv'
  | 'rsv-adult'
  | 'flu'
  | 'covid'
  | 'mmr'
  | 'var'
  | 'hepa'
  | 'hpv'
  | 'menacwy'
  | 'menb'
  | 'zoster';

export type ForecastPatientSex = 'female' | 'male' | 'other' | 'unknown';

export const IMMUNIZATION_REPORT_ORIGIN = {
  NEW_RECORD: '00',
  UNSPECIFIED: '01',
  OTHER_PROVIDER: '02',
  WRITTEN_RECORD: '03',
  RECALL: '04',
  OTHER_REGISTRY: '05',
  BIRTH_CERTIFICATE: '06',
  SCHOOL_RECORD: '07',
  PUBLIC_AGENCY: '08',
} as const;

export type ImmunizationReportOrigin = (typeof IMMUNIZATION_REPORT_ORIGIN)[keyof typeof IMMUNIZATION_REPORT_ORIGIN];

export interface ForecastDoseInput {
  id: string;
  date: string | null;
  cvx: string;
  source: 'administered' | 'external';
  externalSource?: ImmunizationReportOrigin;
}

export type ForecastMarkType = 'immune' | 'contraindicated' | 'declined';

export interface ForecastMarkInput {
  type: ForecastMarkType;
  date: string;
  by: string;
  note?: string;
}

export interface ImmunizationForecastInput {
  dob: string;
  sex?: ForecastPatientSex;
  /** "U.S." as spelled in the CDSi data; omit when unknown. */
  birthCountry?: string;
  asOf: string;
  doses: ForecastDoseInput[];
  marks?: Partial<Record<ImmunizationGroupId, ForecastMarkInput>>;
  groups?: ImmunizationGroupId[];
}

export type ImmunizationGroupStatus =
  | 'notyet'
  | 'uptodate'
  | 'due'
  | 'pastdue'
  | 'complete'
  | 'agedout'
  | 'immune'
  | 'contraindicated'
  | 'declined';

export type CdsiSeriesStatus = 'Not Complete' | 'Complete' | 'Not Recommended' | 'Aged Out' | 'Immune';

export type EvaluatedDoseStatus = 'valid' | 'invalid' | 'extraneous' | 'not-counted';

export interface DoseWindow {
  earliest: string | null;
  recommended: string | null;
  pastDue: string | null;
}

export interface EvaluatedDose {
  id: string;
  date: string | null;
  cvx: string;
  doseNumber: number | null;
  status: EvaluatedDoseStatus;
  reason?: string;
  counted: boolean;
  window?: DoseWindow;
  timing?: 'early' | 'on-time' | 'late';
}

export interface NextDose {
  n: number;
  earliest: string;
  recommended: string;
  pastDue: string | null;
  latest: string | null;
  seasonEnd?: string;
  cvx: string[];
  note?: string;
}

export interface ImmunizationGroupForecast {
  group: ImmunizationGroupId;
  label: string;
  status: ImmunizationGroupStatus;
  seriesStatus: CdsiSeriesStatus;
  seriesNames: string[];
  targetDoses: number | null;
  targetText: string;
  doses: EvaluatedDose[];
  next: NextDose | null;
  notNeeded: number[];
  mark?: ForecastMarkInput;
  notes: string[];
}

export interface ImmunizationForecast {
  asOf: string;
  dataVersion: string;
  groups: ImmunizationGroupForecast[];
  unmappedDoses: ForecastDoseInput[];
}

/** A later dose on the timeline, if each dose before it is given on its recommended date (display only). */
export interface ProjectedDose {
  n: number;
  earliest: string;
  recommended: string;
  pastDue: string | null;
}

export type ProjectedDoses = Partial<Record<ImmunizationGroupId, ProjectedDose[]>>;
