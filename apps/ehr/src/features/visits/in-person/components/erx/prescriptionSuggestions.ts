import { PrescriptionQuickPickData, PrescriptionSetQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { applyPrescriptionQuickPick, emptyPrescriptionLine, PrescriptionLine } from './prescriptionLines';

/** The set's quick picks that still exist, in its order, and how many of its ids no longer do. */
export const prescriptionSetMembers = (
  set: PrescriptionSetQuickPickData,
  quickPicks: PrescriptionQuickPickData[]
): { members: PrescriptionQuickPickData[]; missing: number } => {
  const members = set.memberIds.flatMap((memberId) => quickPicks.find((quickPick) => quickPick.id === memberId) ?? []);
  return { members, missing: set.memberIds.length - members.length };
};

/** "1 prescription in this set no longer exists." */
export const missingSetMembersText = (missing: number): string =>
  missing === 1
    ? '1 prescription in this set no longer exists.'
    : `${missing} prescriptions in this set no longer exist.`;

/** The lines a set puts where `line` is. Picked from the medication menu, an empty line takes its first quick pick
 * and the rest follow on new lines; a line that holds something stays as it is, all of them following it. Each is as
 * if picked from the menu itself; a quick pick that no longer exists is left out and counted. */
export const withPrescriptionSet = (
  line: PrescriptionLine,
  set: PrescriptionSetQuickPickData,
  quickPicks: PrescriptionQuickPickData[]
): { lines: PrescriptionLine[]; missing: number } => {
  const { members, missing } = prescriptionSetMembers(set, quickPicks);
  const added = (quickPick: PrescriptionQuickPickData): PrescriptionLine =>
    withListedQuickPick(emptyPrescriptionLine(), quickPick);
  if (isEmptyPrescriptionLine(line) && members.length) {
    const [first, ...rest] = members;
    return { lines: [withListedQuickPick(line, first), ...rest.map(added)], missing };
  }
  return { lines: [line, ...members.map(added)], missing };
};

/** No medication or compound picked yet. */
export const isEmptyPrescriptionLine = (line: PrescriptionLine): boolean =>
  !line.drug && !line.medication && !line.compound;

/** A quick pick chosen from the medication menu, as saved. */
export const withListedQuickPick = (line: PrescriptionLine, quickPick: PrescriptionQuickPickData): PrescriptionLine =>
  applyPrescriptionQuickPick(line, quickPick);
