export type CdsiDuration = string;

export type IsoDate = string;

export interface RulesManifest {
  version: string;
  generatedAt: string;
  sources: {
    name: string;
    version: string;
    url: string;
    file: string;
    downloadedFrom?: string;
    sha256?: string;
    antigens: string[];
  }[];
  notes: string[];
}

export interface CvxAntigenAssociation {
  antigen: string;
  beginAge?: CdsiDuration;
  endAge?: CdsiDuration;
}

export interface CvxMapEntry {
  cvx: string;
  shortDescription: string;
  associations: CvxAntigenAssociation[];
}

export interface LiveVirusConflictRule {
  previousCvx: string;
  currentCvx: string;
  conflictBeginInterval: CdsiDuration;
  minConflictEndInterval: CdsiDuration;
  conflictEndInterval: CdsiDuration;
}

export interface VaccineGroupRule {
  name: string;
  antigens: string[];
  administerFullVaccineGroup?: boolean;
}

export interface ScheduleRules {
  cvxToAntigen: CvxMapEntry[];
  liveVirusConflicts: LiveVirusConflictRule[];
  vaccineGroups: VaccineGroupRule[];
}

export interface SeriesAgeRule {
  absMinAge?: CdsiDuration;
  minAge?: CdsiDuration;
  earliestRecAge?: CdsiDuration;
  latestRecAge?: CdsiDuration;
  maxAge?: CdsiDuration;
  effectiveDate?: IsoDate;
  cessationDate?: IsoDate;
}

export interface SeriesIntervalRule {
  fromPrevious: boolean;
  fromTargetDose?: number;
  fromMostRecent?: string[];
  fromRelevantObs?: string;
  absMinInt?: CdsiDuration;
  minInt?: CdsiDuration;
  earliestRecInt?: CdsiDuration;
  latestRecInt?: CdsiDuration;
  priority?: 'override';
  effectiveDate?: IsoDate;
  cessationDate?: IsoDate;
}

export interface AllowableIntervalRule {
  fromPrevious: boolean;
  fromTargetDose?: number;
  absMinInt?: CdsiDuration;
  effectiveDate?: IsoDate;
  cessationDate?: IsoDate;
}

export interface PreferableVaccineRule {
  vaccineType: string;
  cvx: string;
  beginAge?: CdsiDuration;
  endAge?: CdsiDuration;
  tradeName?: string;
  mvx?: string;
  volume?: string;
  forecastVaccineType: boolean;
}

export interface AllowableVaccineRule {
  vaccineType: string;
  cvx: string;
  beginAge?: CdsiDuration;
  endAge?: CdsiDuration;
}

export type SkipConditionType =
  | 'Age'
  | 'Interval'
  | 'Vaccine Count by Age'
  | 'Vaccine Count by Date'
  | 'Vaccine Count by Date and Age'
  | 'Completed Series';

export interface SkipCondition {
  id: number;
  type: SkipConditionType;
  startDate?: IsoDate;
  endDate?: IsoDate;
  beginAge?: CdsiDuration;
  endAge?: CdsiDuration;
  interval?: CdsiDuration;
  doseCount?: number;
  doseType?: 'Valid' | 'Total';
  doseCountLogic?: 'greater than' | 'equal to' | 'less than';
  vaccineTypes?: string[];
  seriesGroups?: number[];
}

export interface SkipSet {
  id: number;
  description?: string;
  effectiveDate?: IsoDate;
  cessationDate?: IsoDate;
  conditionLogic?: 'AND' | 'OR';
  conditions: SkipCondition[];
}

export interface ConditionalSkipRule {
  context: 'Evaluation' | 'Forecast' | 'Both';
  setLogic?: 'AND' | 'OR';
  sets: SkipSet[];
}

export interface SeriesDoseRule {
  doseNumber: string;
  ages: SeriesAgeRule[];
  intervals: SeriesIntervalRule[];
  allowableIntervals: AllowableIntervalRule[];
  preferableVaccines: PreferableVaccineRule[];
  allowableVaccines: AllowableVaccineRule[];
  inadvertentVaccines: string[];
  conditionalSkips: ConditionalSkipRule[];
  recurringDose: boolean;
  seasonalRecommendation?: { startDate?: IsoDate; endDate?: IsoDate };
  childAges?: SeriesAgeRule[];
}

export interface SeriesSelectRule {
  defaultSeries: boolean;
  productPath: boolean;
  seriesGroupName?: string;
  seriesGroup: number;
  seriesPriority?: string;
  seriesPreference: number;
  minAgeToStart?: CdsiDuration;
  maxAgeToStart?: CdsiDuration;
}

export interface SeriesRule {
  seriesName: string;
  targetDisease: string;
  vaccineGroup: string;
  seriesType: 'Standard' | 'Risk' | 'Evaluation Only';
  equivalentSeriesGroups?: number[];
  requiredGender?: ('Female' | 'Male' | 'Unknown')[];
  select: SeriesSelectRule;
  requiresIndication: boolean;
  seriesAdminGuidance: string[];
  childAdminGuidance?: string[];
  doses: SeriesDoseRule[];
}

export interface AntigenRules {
  antigen: string;
  source: string;
  immunity?: {
    birthDate: IsoDate;
    birthCountry?: string;
  };
  series: SeriesRule[];
}
