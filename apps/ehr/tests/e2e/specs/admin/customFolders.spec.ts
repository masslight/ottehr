import { expect, test } from '@playwright/test';
import { List } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { navigateToDocsFoldersAdmin } from 'tests/e2e/page/DocsFoldersAdminPage';
import { ResourceHandler } from 'tests/e2e-utils/resource-handler';
import { FOLDERS_CONFIG } from 'utils/lib/fhir/constants';
import { CUSTOM_FOLDERS_CATALOG_IDENTIFIER, deriveInternalFolderName } from 'utils/lib/fhir/list';

const DEFAULT_TIMEOUT = { timeout: 30_000 };
const TIMESTAMP = DateTime.now().toMillis();

const FOLDER_NAME = `E2E Folder ${TIMESTAMP}`;
const RENAMED_FOLDER_NAME = `E2E Folder Renamed ${TIMESTAMP}`;
const PROTECTED_FOLDER_NAME = FOLDERS_CONFIG[0].display;
const CATALOG_WRITE_ATTEMPTS = 5;

const removeFolderFromCatalog = async (internalName: string): Promise<void> => {
  const oystehr = await ResourceHandler.getOystehr();
  const catalogId = (
    await oystehr.fhir.search<List>({
      resourceType: 'List',
      params: [{ name: 'identifier', value: CUSTOM_FOLDERS_CATALOG_IDENTIFIER }],
    })
  ).unbundle()[0]?.id;
  if (!catalogId) return;
  for (let attempt = 1; attempt <= CATALOG_WRITE_ATTEMPTS; attempt++) {
    const catalog = await oystehr.fhir.get<List>({ resourceType: 'List', id: catalogId });
    const entry = (catalog.entry ?? []).filter((e) => e.item?.identifier?.value !== internalName);
    if (entry.length === (catalog.entry ?? []).length) return;
    try {
      await oystehr.fhir.update<List>({ ...catalog, entry }, { optimisticLockingVersionId: catalog.meta?.versionId });
      return;
    } catch (error) {
      if ((error as { code?: unknown }).code !== 412) throw error;
    }
  }
  throw new Error(`"${internalName}" is still in the custom folders catalog after ${CATALOG_WRITE_ATTEMPTS} attempts`);
};

test.describe('Custom Folders Admin E2E', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterAll(async () => {
    await removeFolderFromCatalog(deriveInternalFolderName(FOLDER_NAME)).catch((error) =>
      console.warn('Failed to remove the E2E folder from the custom folders catalog:', error)
    );
  });

  test('Admin can navigate to the Docs Folders tab and see protected folders', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await test.step('Protected folder rows are present', async () => {
      await admin.expectFolderVisible(PROTECTED_FOLDER_NAME);
    });
  });

  test('Admin creates a new custom folder and sees it in the table', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await test.step('Create the folder', async () => {
      await admin.createFolder(FOLDER_NAME);
    });

    await test.step('New folder appears in the table', async () => {
      await admin.expectFolderVisible(FOLDER_NAME);
    });
  });

  test('Validation: duplicate name is rejected client-side', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);
    await admin.expectFolderVisible(FOLDER_NAME);

    await admin.openCreateDialog();
    await admin.fillFolderName(FOLDER_NAME);
    // Inline validation surfaces the duplicate; Create stays enabled but does not submit it.
    await expect(admin.validationMessage(/already exists/i)).toBeVisible(DEFAULT_TIMEOUT);
    await admin.createButton().click();
    await expect(admin.validationMessage(/already exists/i)).toBeVisible(DEFAULT_TIMEOUT);

    await admin.cancelDialog();
  });

  test('Validation: protected folder display name is rejected', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await admin.openCreateDialog();
    await admin.fillFolderName(PROTECTED_FOLDER_NAME);
    await expect(admin.validationMessage(/already exists/i)).toBeVisible(DEFAULT_TIMEOUT);

    await admin.cancelDialog();
  });

  test('Validation: disallowed characters are rejected', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await admin.openCreateDialog();
    await admin.fillFolderName('Bad/Name');
    await expect(admin.validationMessage(/Only letters, numbers, spaces/i)).toBeVisible(DEFAULT_TIMEOUT);

    await admin.cancelDialog();
  });

  test('Admin renames the custom folder', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await admin.renameFolder(FOLDER_NAME, RENAMED_FOLDER_NAME);

    await admin.expectFolderVisible(RENAMED_FOLDER_NAME);
    // Original name no longer in the table (deduped — same internalName, new display).
    await admin.expectFolderNotPresent(FOLDER_NAME);
  });

  test('Admin opens the soft-delete confirmation dialog and confirms deletion', async ({ page }) => {
    const admin = await navigateToDocsFoldersAdmin(page);

    await admin.openDeleteDialog(RENAMED_FOLDER_NAME);

    await test.step('Soft-delete dialog explains the semantics', async () => {
      await expect(
        admin.deleteDialog().getByText(/folder will remain for the patients who have docs in it/i)
      ).toBeVisible(DEFAULT_TIMEOUT);
    });

    await test.step('Confirm deletion', async () => {
      await admin.confirmDelete();
    });

    await test.step('Folder no longer present in the table', async () => {
      await admin.expectFolderNotPresent(RENAMED_FOLDER_NAME);
    });
  });
});
