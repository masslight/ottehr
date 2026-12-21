import { expect, Page } from '@playwright/test';
import { DateTime } from 'luxon';
import { dataTestIds } from '../../../src/constants/data-test-ids';

export class VisitsPage {
  #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  async verifyVisitPresent(appointmentId: string, time?: string): Promise<void> {
    let visitLocator = this.#page.getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId));
    if (time) {
      visitLocator = visitLocator.filter({ hasText: time });
    }
    await expect(visitLocator).toBeVisible({ timeout: 30000 });
  }

  async verifyVisitsStatus(appointmentId: string, visitStatus: string): Promise<void> {
    await expect(
      this.#page
        .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
        .getByTestId(dataTestIds.dashboard.appointmentStatus)
    ).toHaveText(visitStatus);
  }

  async clickIntakeButton(appointmentId: string): Promise<void> {
    const intakeButton = this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.intakeButton);
    await intakeButton.waitFor({ state: 'visible', timeout: 60000 });
    await intakeButton.click();
  }

  async clickReadyButton(appointmentId: string): Promise<void> {
    const readyButton = this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.readyButton);
    await readyButton.waitFor({ state: 'visible', timeout: 60000 });
    await readyButton.click();
  }

  async clickVisitDetailsButton(appointmentId: string): Promise<void> {
    const visitDetailsButton = this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.visitDetailsButton);
    await visitDetailsButton.waitFor({ state: 'visible', timeout: 60000 });
    await visitDetailsButton.click();
  }

  async clickProgressNoteButton(appointmentId: string): Promise<void> {
    const progressNoteButton = this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.progressNoteButton);
    await progressNoteButton.waitFor({ state: 'visible', timeout: 60000 });
    await progressNoteButton.click();
  }

  async clickArrivedButton(appointmentId: string): Promise<void> {
    const arrivedButton = this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.arrivedButton);
    // Wait for button to be visible and enabled before clicking
    await arrivedButton.waitFor({ state: 'visible', timeout: 60000 });
    await expect(arrivedButton).toBeEnabled({ timeout: 5000 });
    await arrivedButton.click();
  }

  async clickOnPatientName(appointmentId: string): Promise<void> {
    await this.#page
      .getByTestId(dataTestIds.dashboard.tableRowWrapper(appointmentId))
      .getByTestId(dataTestIds.dashboard.patientName)
      .click({ timeout: 25000 });
  }

  async clickChatButton(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.chatButton).click({ timeout: 25000 });
  }

  async clickPrebookedTab(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.prebookedTab).click();
  }

  async clickInOfficeTab(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.inOfficeTab).click();
  }

  async clickDischargedTab(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.dischargedTab).click();
  }

  async clickCancelledTab(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.cancelledTab).click();
  }

  async selectLocation(locationName: string): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.locationSelect).click();
    const escaped = locationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await this.#page
      .getByRole('option', { name: new RegExp(`^(?:[A-Z]{2} - )?${escaped}$`) })
      .first()
      .click();
    await this.#page.keyboard.press('Escape');
  }

  /**
   * Set the tracking-board date filter. Accepts MM/DD/YYYY format. The picker defaults
   * to today in the browser's timezone.
   */
  async selectDate(date: string): Promise<void> {
    const target = DateTime.fromFormat(date, 'MM/dd/yyyy');
    await this.#page.getByTestId(dataTestIds.dashboard.dateFilter).click();
    const dayButton = this.#page.getByTestId(dataTestIds.dashboard.datePickerDay(target.toISODate() ?? ''));
    // The calendar opens on the currently selected month, which is not necessarily this month —
    // step toward the target based on the month the calendar actually shows, re-read each pass.
    for (let i = 0; i < 24 && !(await dayButton.isVisible()); i++) {
      const shownMonthText = await this.#page.locator('.MuiPickersCalendarHeader-label').first().innerText();
      const shownMonth = DateTime.fromFormat(shownMonthText, 'MMMM yyyy');
      const monthArrowLabel =
        shownMonth.isValid && target < shownMonth.startOf('month') ? 'Previous month' : 'Next month';
      await this.#page.getByRole('button', { name: monthArrowLabel }).click();
    }
    // Clicking a day in single-date mode commits it as both range boundaries and closes the picker.
    await dayButton.click();
  }

  /**
   * Set the date filter to the day an appointment starting at `startISO` is listed under. The board
   * searches whole days in the browser's timezone (UTC on CI), not the location's, so an 8 PM
   * New York appointment is on the next day's board.
   */
  async selectDateOf(startISO: string): Promise<void> {
    const browserTimezone = await this.#page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    await this.selectDate(DateTime.fromISO(startISO).setZone(browserTimezone).toFormat('MM/dd/yyyy'));
  }

  async selectGroup(groupName: string): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.groupSelect).click();
    await this.#page.getByText(new RegExp(groupName, 'i')).click();
  }

  async clickAddPatientButton(): Promise<void> {
    await this.#page.getByTestId(dataTestIds.dashboard.addPatientButton).click();
  }
}

async function waitForTrackingBoardReady(page: Page): Promise<void> {
  await page.waitForURL(
    (url) =>
      url.pathname === '/visits' &&
      url.searchParams.has('tab') &&
      url.searchParams.has('visitType') &&
      url.searchParams.has('dateFrom') &&
      url.searchParams.has('dateTo'),
    { timeout: 30000 }
  );
}

export async function expectVisitsPage(page: Page): Promise<VisitsPage> {
  await waitForTrackingBoardReady(page);
  return new VisitsPage(page);
}

export async function openVisitsPage(page: Page, options?: { visitTypes?: string[] }): Promise<VisitsPage> {
  if (options?.visitTypes?.length) {
    const today = DateTime.now().toISODate();
    const params = new URLSearchParams({ visitType: options.visitTypes.join(','), dateFrom: today, dateTo: today });
    await page.goto(`/visits?${params.toString()}`);
  } else {
    await page.goto(`/visits`);
  }
  return expectVisitsPage(page);
}
