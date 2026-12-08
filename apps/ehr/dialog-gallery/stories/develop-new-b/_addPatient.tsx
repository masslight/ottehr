// Shared steps for the Add Patient duplicate-check stories (not a story itself).
import { dataTestIds } from 'src/constants/data-test-ids';
import type { DuplicatePatientCandidate } from 'utils/lib/types/api/check-duplicate-patients.types';
import type { PlayContext } from '../../harness/story';

export const zambda = (output: unknown): { status: number; output: unknown } => ({ status: 200, output });

export const duplicateCandidate: DuplicatePatientCandidate = {
  patientId: 'dup-1',
  firstName: 'Morgan',
  middleName: 'Avery',
  lastName: 'Lee',
  dateOfBirth: '1990-06-15',
  sex: 'female',
  phone: { status: 'verified', phone: '+12025550143' },
};

const ids = dataTestIds.addPatientPage;

/**
 * Same steps as tests/component/AddPatientOnly.test.tsx: search by phone, choose "patient not found",
 * then fill in the new patient's name, date of birth and sex.
 */
export const enterNewPatient = async ({ user, screen }: PlayContext): Promise<void> => {
  const phone = await screen.findByTestId(ids.mobilePhoneInput, {}, { timeout: 10000 });
  await user.click(phone.querySelector('input') as HTMLElement);
  await user.paste('2025550143');
  await user.click(screen.getByTestId(ids.searchForPatientsButton));
  await user.click(await screen.findByTestId(ids.patientNotFoundButton, {}, { timeout: 5000 }));
  await user.click((await screen.findByTestId(ids.firstNameInput)).querySelector('input') as HTMLElement);
  await user.paste('Morgan');
  await user.click(screen.getByTestId(ids.lastNameInput).querySelector('input') as HTMLElement);
  await user.paste('Lee');
  await user.click(await screen.findByPlaceholderText('MM/DD/YYYY'));
  await user.paste('06/15/1990');
  await user.click(screen.getByTestId(ids.sexAtBirthDropdown).querySelector('[role="combobox"]') as HTMLElement);
  await user.click(await screen.findByRole('option', { name: 'Female' }));
};

export const submitAndWaitForDialog = async ({ user, screen }: PlayContext): Promise<void> => {
  await user.click(screen.getByTestId(ids.addButton));
  await screen.findByRole('dialog', {}, { timeout: 5000 });
};

export const enterNewPatientAndSubmit = async (ctx: PlayContext): Promise<void> => {
  await enterNewPatient(ctx);
  await submitAndWaitForDialog(ctx);
};
