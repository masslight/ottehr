import {
  InputImmunizationOrderAdministrationDetails,
  InputImmunizationOrderDetails,
} from 'utils/lib/types/data/immunization/types';
import { draftAdministrationDetails, EMPTY_ADMINISTRATION_DETAILS, ImmunizationFormValues } from './immunizationForm';

/** One immunization on the order page. */
export interface ImmunizationLine extends ImmunizationFormValues {
  key: number;
}

let nextLineKey = 0;

export const emptyImmunizationLine = (
  orderedProvider?: InputImmunizationOrderDetails['orderedProvider']
): ImmunizationLine => ({
  key: ++nextLineKey,
  details: { orderedProvider },
  administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS },
});

/** A line from saved values: a draft's, or the order being edited. */
export const immunizationLineFrom = (
  values: Pick<ImmunizationFormValues, 'details'> & Partial<Pick<ImmunizationFormValues, 'administrationDetails'>>
): ImmunizationLine => ({
  key: ++nextLineKey,
  details: { ...values.details },
  administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS, ...values.administrationDetails },
});

/** The order page's save button: the orders it will save, e.g. "Order 2 Immunizations". */
export const orderButtonLabel = (lines: ImmunizationFormValues[]): string =>
  lines.length > 1 ? `Order ${lines.length} Immunizations` : 'Order Immunization';

/** What the draft keeps of a line: its values, less a date still being typed. */
export type ImmunizationDraftLine = Pick<ImmunizationFormValues, 'details' | 'administrationDetails'>;

/**
 * The order page's draft: every line, in `lines`. A draft saved before the page took several immunizations holds
 * its one order's details at the top level instead, with `administrationDetails` beside them.
 */
export type ImmunizationOrderDraftData = { lines: ImmunizationDraftLine[] } & InputImmunizationOrderDetails & {
    administrationDetails: InputImmunizationOrderAdministrationDetails;
  };

type SavedImmunizationOrderDraft = Partial<ImmunizationOrderDraftData & { hasNavigatedAway: boolean }>;

/** The lines a draft holds, in either shape; none for a draft with nothing entered. */
export const linesFromDraft = (draft: SavedImmunizationOrderDraft): ImmunizationLine[] => {
  const { lines, administrationDetails, hasNavigatedAway: _hasNavigatedAway, ...details } = draft;
  if (lines) return lines.map(immunizationLineFrom);
  const entered = administrationDetails !== undefined || Object.values(details).some((value) => value !== undefined);
  return entered ? [immunizationLineFrom({ details, administrationDetails })] : [];
};

/**
 * The draft of the lines as they stand. The top-level details of a draft saved in the one-order shape are cleared,
 * so the draft holds each value once.
 */
export const draftFromLines = (
  lines: ImmunizationFormValues[],
  previous: SavedImmunizationOrderDraft
): Partial<ImmunizationOrderDraftData> => ({
  ...Object.fromEntries(
    Object.keys(previous)
      .filter((key) => key !== 'hasNavigatedAway')
      .map((key) => [key, undefined])
  ),
  lines: lines.map((line) => ({ details: line.details, administrationDetails: draftAdministrationDetails(line) })),
});
