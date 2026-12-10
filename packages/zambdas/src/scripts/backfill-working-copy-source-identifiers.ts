import { Secrets } from 'utils/lib/secrets';
import { createBillingClient } from '../billing/shared';
import { getAuth0Token } from '../shared/getAuth0Token';
import { backfillWorkingCopySourceIdentifiers } from './backfill-working-copy-source-identifiers.helpers';
import { performEffectWithEnvFile } from './helpers';

async function backfill(config: Secrets): Promise<void> {
  const token = await getAuth0Token(config);
  if (!token) throw new Error('Failed to fetch auth token.');
  const oystehr = createBillingClient(token, config);
  const dryRun = process.argv.includes('--dry-run');
  const stats = await backfillWorkingCopySourceIdentifiers({ oystehr, dryRun });
  console.log(
    `Working copy source identifier backfill ${dryRun ? 'dry run ' : ''}complete: ${stats.examined} examined, ` +
      `${stats.changed} ${dryRun ? 'would change' : 'changed'}, ${stats.alreadyIndexed} already indexed, ` +
      `${stats.skippedWithoutSource} without a source, ${stats.failed} failed`
  );
  if (stats.failed) throw new Error(`Working copy source identifier backfill failed for ${stats.failed} resources`);
}

performEffectWithEnvFile(backfill).catch((error) => {
  console.error(error);
  process.exit(1);
});
