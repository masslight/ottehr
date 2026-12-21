import { expect, Locator, Page } from '@playwright/test';
import { dataTestIds } from '../../../../src/constants/data-test-ids';

const DEFAULT_TIMEOUT = { timeout: 15000 };

export abstract class BaseAssessmentPage {
  #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  async emCodeDropdown(): Promise<Locator> {
    return await this.#page.getByTestId(dataTestIds.assessmentCard.emCodeDropdown);
  }

  async expectDiagnosisDropdown(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.diagnosisContainer.diagnosisDropdown).locator('input').waitFor({
      state: 'visible',
    });
    const diagnosisAutocomplete = this.#page.getByTestId(dataTestIds.diagnosisContainer.diagnosisDropdown);
    await expect(await diagnosisAutocomplete.locator('input')).toBeVisible(DEFAULT_TIMEOUT);
  }

  // `containsText` is for callers asserting on MDM that a template contributed: apply-template's
  // append action concatenates the template's summary onto whatever MDM the chart already has, so
  // those callers can only claim the template's text is present, not that it is the whole field.
  async expectMdmField(options?: { text?: string; containsText?: string }): Promise<void> {
    const { text, containsText } = options ?? {};
    const mdmField = this.#page.getByTestId(dataTestIds.assessmentCard.medicalDecisionField);
    await expect(mdmField.locator('textarea:visible')).toBeVisible(DEFAULT_TIMEOUT);
    if (text) {
      await expect(mdmField.locator('textarea:visible')).toHaveText(text);
    }
    if (containsText) {
      await expect(mdmField.locator('textarea:visible')).toContainText(containsText);
    }
  }

  async fillMdmField(text: string): Promise<void> {
    const mdmField = await this.#page.getByTestId(dataTestIds.assessmentCard.medicalDecisionField);
    await mdmField.locator('textarea:visible').fill(text);
  }

  async selectDiagnosis({
    diagnosisNamePart,
    diagnosisCode,
  }: {
    diagnosisNamePart?: string;
    diagnosisCode?: string;
  }): Promise<void> {
    if (!diagnosisCode && !diagnosisNamePart) {
      throw new Error('Either diagnosisCode or diagnosisNamePart must be provided');
    }

    const diagnosisAutocomplete = await this.#page.getByTestId(dataTestIds.diagnosisContainer.diagnosisDropdown);

    const searchText = diagnosisCode ?? diagnosisNamePart ?? '';

    await diagnosisAutocomplete.click();
    await diagnosisAutocomplete.locator('input').fill(searchText);
    const option = this.#page.getByRole('option', { name: new RegExp(searchText, 'i') }).first();
    await option.waitFor();
    const selectedCode = (await option.textContent())?.trim().split(/\s+/)[0];
    if (!selectedCode) throw new Error(`The diagnosis option found for "${searchText}" shows no ICD code`);
    await option.click();
    await this.waitForDiagnosisSaved(selectedCode);
  }

  async waitForDiagnosisSaved(code: string): Promise<void> {
    const { primaryDiagnosis, secondaryDiagnosis, primaryDiagnosisDeleteButton, secondaryDiagnosisDeleteButton } =
      dataTestIds.diagnosisContainer;
    const diagnoses = this.#page.getByTestId(primaryDiagnosis).or(this.#page.getByTestId(secondaryDiagnosis));
    const exactCode = new RegExp(`(^|\\s)${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
    const addedDiagnosis = diagnoses.filter({ hasText: exactCode }).first();
    await expect(addedDiagnosis).toBeVisible(DEFAULT_TIMEOUT);
    await expect(
      this.#page.locator(
        `[data-testid="${primaryDiagnosisDeleteButton}"]:disabled, [data-testid="${secondaryDiagnosisDeleteButton}"]:disabled`
      )
    ).toHaveCount(0, DEFAULT_TIMEOUT);
    await expect(addedDiagnosis, 'the diagnosis was removed again, so saving it failed').toBeVisible();
  }

  async expectEmCodeDropdown(): Promise<void> {
    await expect(await this.emCodeDropdown()).toBeVisible();
  }

  async selectEmCode(code: string): Promise<void> {
    const emCodeDropdown = await this.emCodeDropdown();
    await emCodeDropdown.click();
    await emCodeDropdown.locator('input').fill(code);
    await this.#page.getByRole('option').first().waitFor();
    await this.#page.getByRole('option').first().click();
  }
}
