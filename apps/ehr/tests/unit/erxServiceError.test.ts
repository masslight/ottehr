import { afterEach, describe, expect, it, vi } from 'vitest';
import { enrollPractitioner } from '../../src/api/api';

/** The eRx service refusing the call, as it writes its errors. */
const refuse = (message: string, code = '4006', status = 400): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status, json: async () => ({ message, code }) }))
  );
};

const enroll = (): Promise<unknown> => enrollPractitioner('token', 'practitioner-1', 'location-1');

// Claim audit r7, flag 3: staff can't act on eRx v4's own wording.
describe('eRx service errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('puts the errors staff meet in plain words, by their code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cases: [string, string, string][] = [
      ['Practitioner must have an NPI identifier.', '4051', 'Your profile has no NPI. Ask an administrator to add it.'],
      [
        'Practitioner must have a first and last name.',
        '4052',
        'Your profile is missing a first or last name. Ask an administrator to add it.',
      ],
    ];
    for (const [message, code, plain] of cases) {
      refuse(message, code);
      await expect(enroll()).rejects.toThrow(plain);
    }
  });

  it('says a 403 is a permission problem, whatever its message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    refuse('forbidden', '4031', 403);
    await expect(enroll()).rejects.toThrow("You don't have permission to do this in e-prescribing.");
  });

  it("shows the call's usual failure for any other error, whose message goes to the console", async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    refuse('Practitioner not found');
    await expect(enroll()).rejects.toThrow(
      new Error('An error occurred while enrolling in Surescripts. Please try again.')
    );
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('Practitioner not found'));
  });
});
