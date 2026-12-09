import { afterEach, describe, expect, it, vi } from 'vitest';
import { enrollPractitioner } from '../../src/api/api';

const ID = '3f2c9a1e-7b4d-4c8e-9f0a-1b2c3d4e5f60';

/** The eRx service refusing the call, as it writes its errors. */
const refuse = (message: string): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ message, code: 4000 }) }))
  );
};

const enroll = (): Promise<unknown> => enrollPractitioner('token', 'practitioner-1', 'location-1');

// Claim audit r7, flag 3: staff can't act on eRx v4's own wording or a record id.
describe('eRx service errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('puts the messages staff meet in plain words, with no record id', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cases: [string, string][] = [
      [`Practitioner ${ID} must have an NPI identifier`, 'Your profile has no NPI. Ask an administrator to add it.'],
      [
        `Practitioner ${ID} must have a first and last name`,
        'Your profile is missing a first or last name. Ask an administrator to add it.',
      ],
      ['forbidden', "You don't have permission to do this in e-prescribing."],
      [`Location not found: ${ID}`, "This visit's location can't be found."],
    ];
    for (const [message, plain] of cases) {
      refuse(message);
      await expect(enroll()).rejects.toThrow(plain);
    }
  });

  it('shows the call’s usual failure for any other message with a record id, which goes to the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    refuse(`Location ${ID} is not active`);
    await expect(enroll()).rejects.toThrow(
      new Error('An error occurred while enrolling in Surescripts. Please try again.')
    );
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('is not active'));
    // One with no id still shows as written.
    refuse('Surescripts is unavailable');
    await expect(enroll()).rejects.toThrow(new Error('Surescripts is unavailable'));
  });
});
