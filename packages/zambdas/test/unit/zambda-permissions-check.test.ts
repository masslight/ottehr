import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Holds every zambda in the repository to `npm run zambda-permissions -- --check`, so it is held to it wherever the
 * unit tests run, CI included.
 *
 * A zambda with an execution role is refused, once deployed, any request its role does not allow. Nothing else
 * says so before then: the local server and the integration tests use the shared M2M client, which may do anything.
 * This fails when the code of such a zambda needs a permission its role lacks, or the role allows one the code does
 * not need, and prints the permission and how to get the policy the code needs. It also fails when any zambda makes
 * a request whose permission cannot be read from the code (a type only known at runtime, a raw `fetch` to an
 * Oystehr API), because no role that is enough and no more could be written for it.
 *
 * The analysis reads the whole package as one TypeScript program, which needs more memory than a test worker is
 * allowed, so it runs as the command a person would run, in a process of its own.
 */
describe('zambda permissions', () => {
  it(
    'every zambda passes `npm run zambda-permissions -- --check`',
    () => {
      const check = spawnSync('npm', ['run', '--silent', 'zambda-permissions', '--', '--check'], {
        cwd: path.resolve(__dirname, '../..'),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      const output = `${check.stdout ?? ''}${check.stderr ?? ''}${check.error ? `\n${check.error.message}` : ''}`;

      expect(check.status, `\`npm run zambda-permissions -- --check\` failed:\n\n${output}`).toBe(0);
    },
    10 * 60 * 1000
  );
});
