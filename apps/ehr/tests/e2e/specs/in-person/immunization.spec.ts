import { Browser, BrowserContext, Page, test } from '@playwright/test';
import { DateTime } from 'luxon';
import { waitForSaveChartDataResponse } from 'test-utils/lib/e2e/response-utils';
import {
  expectEditVaccineOrderPage,
  openCreateVaccineOrderPage,
} from 'tests/e2e/page/in-person/Immunization/EditVaccineOrderPage';
import { openImmunizationPage } from 'tests/e2e/page/in-person/Immunization/ImmunizationPage';
import { expectMarTab } from 'tests/e2e/page/in-person/Immunization/MarTab';
import { OrderSentencesSection } from 'tests/e2e/page/in-person/Immunization/OrderSentencesSection';
import { VaccineDetailsTab } from 'tests/e2e/page/in-person/Immunization/VaccineDetailsTab';
import { openInPersonProgressNotePage } from 'tests/e2e/page/in-person/InPersonProgressNotePage';
import { InPersonHeader } from 'tests/e2e/page/InPersonHeader';
import { SideMenu } from 'tests/e2e/page/SideMenu';
import { ResourceHandler } from 'tests/e2e-utils/resource-handler';
import { getFirstName, getLastName } from 'utils/lib/fhir/patient';
import { medicationApplianceRoutes, vaccineSiteLocations } from 'utils/lib/types/api/medication-administration.types';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';

interface VaccineInfo {
  vaccine: string;
  dose: string;
  units: string;
  route: string;
  location: string;
  instructions: string;
  manufacturer: string;
  associatedDx: string;
}

interface AdministrationDetails {
  lotNumber: string;
  expiredDate: string;
  ndcCode: string;
  cptCode: string;
  administeredDate: string;
  administeredTime: string;
  visGivenDate: string;
}

const vaccineName = (cvx: string): string => {
  const vaccine = findCvxVaccine(cvx);
  if (!vaccine) throw new Error(`CVX ${cvx} is not in the vaccine list`);
  return vaccine.name;
};

// The vaccines these tests order. The order form's picker lists the practice's vaccine catalog, so each is added to
// the catalog before the tests run.
const ORDERED_CVX = ['115', '21', '52'];

// MAR rows are matched by a substring of the vaccine name, so none of these names may contain another
const [TDAP, VARICELLA, HEP_A_ADULT] = ORDERED_CVX.map(vaccineName);

const vaccine = TDAP;

// Two manufacturers from the MVX list (Merck, Pfizer), picked by name: the MVX code is saved with the pick.
const manufacturerNameFor = (mvx: string): string => {
  const manufacturer = MVX_MANUFACTURERS.find((candidate) => candidate.mvx === mvx);
  if (!manufacturer) throw new Error(`MVX ${mvx} is not in the manufacturer list`);
  return manufacturer.name;
};

const DIAGNOSIS_CODE_ONE = 'J45.901';
const DIAGNOSIS_CODE_TWO = 'J45.991';

const VACCINE: VaccineInfo = {
  vaccine,
  dose: '0.5',
  units: 'mg',
  route: medicationApplianceRoutes.BODY_CAVITY.display!,
  location: vaccineSiteLocations[0].name!,
  instructions: 'test vaccine instructions',
  manufacturer: manufacturerNameFor('MSD'),
  associatedDx: DIAGNOSIS_CODE_ONE,
};

const EDITED_VACCINE: VaccineInfo = {
  vaccine,
  dose: '1',
  units: 'mL',
  route: medicationApplianceRoutes.CAUDAL.display!,
  location: vaccineSiteLocations[1].name!,
  instructions: 'test vaccine instructions edited',
  manufacturer: manufacturerNameFor('PFR'),
  associatedDx: DIAGNOSIS_CODE_TWO,
};

// The administration tests share one appointment, so the orders they leave behind accumulate on the
// MAR and the progress note. Each uses a distinct vaccine, which keeps the list entries unique.
const ADMINISTERED_VACCINE: VaccineInfo = { ...VACCINE, vaccine: TDAP };
const PARTLY_ADMINISTERED_VACCINE: VaccineInfo = { ...VACCINE, vaccine: VARICELLA };
const NOT_ADMINISTERED_VACCINE: VaccineInfo = { ...VACCINE, vaccine: HEP_A_ADULT };

const ADMINISTRATION_DETAILS: AdministrationDetails = {
  lotNumber: '1234567',
  expiredDate: '01/01/2030',
  cptCode: '11900',
  ndcCode: '555555ftf',
  administeredDate: '02/10/2025',
  administeredTime: '10:50 AM',
  visGivenDate: '03/10/2025',
};

const PENDING = 'PENDING';
const ADMINISTERED = 'ADMINISTERED';
const PARTLY_ADMINISTERED = 'PARTLY-ADMINISTERED';
const NOT_ADMINISTERED = 'NOT-ADMINISTERED';
const CANCELLED = 'CANCELLED';
const PATIENT_REFUSED = 'Patient refused';

/**
 * Both describes below need the same appointment-level state — an appointment, its practitioners,
 * and two diagnoses to associate orders with — none of which is what they assert on. Setting that up
 * costs an appointment creation plus two page loads and a handful of saves, so it is paid once per
 * describe rather than once per test.
 */
async function setUpAppointment(
  resourceHandler: ResourceHandler,
  browser: Browser
): Promise<{ context: BrowserContext; page: Page }> {
  // Immunizations are ordered and administered in the chart; no paperwork answer is read.
  await resourceHandler.setResources({ skipPaperwork: true });
  await resourceHandler.waitTillAppointmentPreprocessed(resourceHandler.appointment.id!);

  // Adding a vaccine the catalog already has changes nothing, so this is safe to repeat. The entries are left in
  // place: the catalog holds one entry per vaccine and other runs on the project order the same ones.
  const apiClient = await resourceHandler.apiClient;
  for (const cvx of ORDERED_CVX) {
    await apiClient.zambda.execute({ id: 'create-in-house-medication', vaccine: { cvx } });
  }

  const context = await browser.newContext();
  const page = await context.newPage();

  const inPersonHeader = new InPersonHeader(page);
  await page.goto(`in-person/${resourceHandler.appointment.id}/review-and-sign`);
  await inPersonHeader.verifyStatus('pending');
  await inPersonHeader.selectIntakePractitioner();
  await inPersonHeader.selectProviderPractitioner();
  const sideMenu = new SideMenu(page);
  await sideMenu.clickCcAndIntakeNotes();

  const assessmentPage = await sideMenu.clickAssessment();
  await assessmentPage.expectDiagnosisDropdown();
  for (const code of [DIAGNOSIS_CODE_ONE, DIAGNOSIS_CODE_TWO]) {
    const saved = waitForSaveChartDataResponse(
      page,
      (json) => json.chartData.diagnosis?.some((dx) => dx.code.toLowerCase().includes(code.toLowerCase())) ?? false
    );
    await assessmentPage.selectDiagnosis({ diagnosisCode: code });
    await saved;
  }

  return { context, page };
}

async function tearDownAppointment(
  resourceHandler: ResourceHandler,
  context: BrowserContext | undefined
): Promise<void> {
  await context?.close();
  await resourceHandler.cleanupResources();
}

async function enterVaccineInfo(vaccineInfo: VaccineInfo, orderDetailsSection: OrderSentencesSection): Promise<void> {
  await orderDetailsSection.selectVaccine(vaccineInfo.vaccine);
  await orderDetailsSection.enterDose(vaccineInfo.dose);
  await orderDetailsSection.selectUnits(vaccineInfo.units);
  await orderDetailsSection.selectRoute(vaccineInfo.route);
  await orderDetailsSection.selectLocation(vaccineInfo.location);
  await orderDetailsSection.enterInstructions(vaccineInfo.instructions);
  await orderDetailsSection.selectManufacturer(vaccineInfo.manufacturer);
  await orderDetailsSection.selectAssociatedDx(vaccineInfo.associatedDx);
}

async function verifyVaccineInfo(vaccineInfo: VaccineInfo, orderDetailsSection: OrderSentencesSection): Promise<void> {
  await orderDetailsSection.verifyVaccine(vaccineInfo.vaccine);
  await orderDetailsSection.verifyDose(vaccineInfo.dose);
  await orderDetailsSection.verifyUnits(vaccineInfo.units);
  await orderDetailsSection.verifyRoute(vaccineInfo.route);
  await orderDetailsSection.verifyLocation(vaccineInfo.location);
  await orderDetailsSection.verifyInstructions(vaccineInfo.instructions);
  await orderDetailsSection.verifyManufacturer(vaccineInfo.manufacturer);
  await orderDetailsSection.verifyAssociatedDx(vaccineInfo.associatedDx);
}

async function enterAdministrationDetails(
  administrationDetails: AdministrationDetails,
  vaccineDetailsPage: VaccineDetailsTab
): Promise<void> {
  await vaccineDetailsPage.enterLotNumber(administrationDetails.lotNumber);
  await vaccineDetailsPage.enterExpiredDate(administrationDetails.expiredDate);
  await vaccineDetailsPage.selectCptCode(administrationDetails.cptCode);
  await vaccineDetailsPage.enterNdcCode(administrationDetails.ndcCode);
  await vaccineDetailsPage.enterAdministeredDate(administrationDetails.administeredDate);
  await vaccineDetailsPage.enterAdministeredTime(administrationDetails.administeredTime);
  await vaccineDetailsPage.enterVisGivenDate(administrationDetails.visGivenDate);
}

async function getCurrentPractitionerName(resourceHandler: ResourceHandler): Promise<string> {
  const testUserPractitioner = (await resourceHandler.getTestsUserAndPractitioner()).practitioner;
  return getFirstName(testUserPractitioner) + ' ' + getLastName(testUserPractitioner);
}

/**
 * The order lifecycle keeps its own appointment: it edits and then deletes its order, and the MAR
 * edit/delete buttons are addressed by vaccine name alone, so it needs to be the only order present.
 * Keeping it in its own describe also lets it run in parallel with the administration tests.
 */
test.describe('Immunization order lifecycle', () => {
  const resourceHandler = new ResourceHandler(`immunization-lifecycle-${DateTime.now().toMillis()}`);
  let context: BrowserContext | undefined;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    ({ context, page } = await setUpAppointment(resourceHandler, browser));
  });

  test.afterAll(async () => {
    await tearDownAppointment(resourceHandler, context);
  });

  test('Immunization create, edit and delete order happy path', async () => {
    await test.step('Create a vaccine order and verify', async () => {
      const createOrderPage = await openCreateVaccineOrderPage(resourceHandler.appointment.id!, page);
      await enterVaccineInfo(VACCINE, createOrderPage.orderDetailsSection);
      await createOrderPage.orderDetailsSection.verifyOrderedBy(await getCurrentPractitionerName(resourceHandler));
      await createOrderPage.clickConfirmationButton();
      await openImmunizationPage(resourceHandler.appointment.id!, page);
      const marTab = await expectMarTab(page);
      await marTab.verifyVaccinePresent({
        ...VACCINE,
        orderedPerson: await getCurrentPractitionerName(resourceHandler),
        status: PENDING,
      });
      const editOrderPage = await marTab.clickEditOrderButton(VACCINE.vaccine);
      await verifyVaccineInfo(VACCINE, editOrderPage.orderDetailsSection);
    });

    await test.step('Edit vaccine order and verify', async () => {
      let editOrderPage = await expectEditVaccineOrderPage(page);
      await enterVaccineInfo(EDITED_VACCINE, editOrderPage.orderDetailsSection);
      await editOrderPage.clickConfirmationButton();
      await openImmunizationPage(resourceHandler.appointment.id!, page);
      const marTab = await expectMarTab(page);
      await marTab.verifyVaccinePresent({
        ...EDITED_VACCINE,
        status: PENDING,
      });
      editOrderPage = await marTab.clickEditOrderButton(EDITED_VACCINE.vaccine);
      await verifyVaccineInfo(EDITED_VACCINE, editOrderPage.orderDetailsSection);
    });

    await test.step('Delete the order and verify', async () => {
      await openImmunizationPage(resourceHandler.appointment.id!, page);
      const marTab = await expectMarTab(page);
      const deleteDialog = await marTab.clickDeleteButton(EDITED_VACCINE.vaccine);
      await deleteDialog.verifyTitle('Delete immunization order');
      await deleteDialog.verifyMessage('Are you sure you want to delete the immunization order?');
      await deleteDialog.clickProceedButton();
      await marTab.verifyVaccinePresent({
        ...EDITED_VACCINE,
        status: CANCELLED,
      });
    });
  });
});

/**
 * The three administration outcomes are terminal states of an order, not of an appointment, so they
 * only need a fresh order each — not a fresh appointment. They run serially against one appointment
 * and each creates its own order, identified on the MAR by vaccine plus status.
 */
test.describe('Immunization administration outcomes', () => {
  test.describe.configure({ mode: 'serial' });

  const resourceHandler = new ResourceHandler(`immunization-administration-${DateTime.now().toMillis()}`);
  let context: BrowserContext | undefined;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    ({ context, page } = await setUpAppointment(resourceHandler, browser));
  });

  test.afterAll(async () => {
    await tearDownAppointment(resourceHandler, context);
  });

  async function createOrderForAdministration(vaccineInfo: VaccineInfo): Promise<VaccineDetailsTab> {
    const createOrderPage = await openCreateVaccineOrderPage(resourceHandler.appointment.id!, page);
    await enterVaccineInfo(vaccineInfo, createOrderPage.orderDetailsSection);
    await createOrderPage.clickConfirmationButton();
    const immunizationPage = await openImmunizationPage(resourceHandler.appointment.id!, page);
    const vaccineDetailsTab = await immunizationPage.clickVaccineDetailsTab();
    await verifyVaccineInfo(vaccineInfo, vaccineDetailsTab.orderDetailsSection);
    await enterAdministrationDetails(ADMINISTRATION_DETAILS, vaccineDetailsTab);
    return vaccineDetailsTab;
  }

  test('Administering immunization order happy path', async () => {
    await test.step('Verify vaccine order on vaccine details page, Administer order and verify', async () => {
      const vaccineDetailsTab = await createOrderForAdministration(ADMINISTERED_VACCINE);
      const administrationConfirmationDialog = await vaccineDetailsTab.clickAdministeredButton();
      await administrationConfirmationDialog.verifyTitle('Order Administered');
      await administrationConfirmationDialog.verifyPatientName(resourceHandler.patient);
      await administrationConfirmationDialog.verifyVaccine(ADMINISTERED_VACCINE);
      await administrationConfirmationDialog.verifyMessage(
        'Please confirm that you want to mark this immunization order as Administered.'
      );
      await administrationConfirmationDialog.clickMarkAsAdministeredButton();
      const marTab = await vaccineDetailsTab.clickMarTab();
      await marTab.verifyVaccinePresent({
        ...ADMINISTERED_VACCINE,
        givenPerson: await getCurrentPractitionerName(resourceHandler),
        status: ADMINISTERED,
      });
    });

    await test.step('Verify immunization details on progress note', async () => {
      const progressNotePage = await openInPersonProgressNotePage(resourceHandler.appointment.id!, page);
      await progressNotePage.verifyVaccine(ADMINISTERED_VACCINE);
    });
  });

  test('Partly Administering immunization order happy path', async () => {
    await test.step('Verify vaccine order on vaccine details page, Partly Administer order and verify', async () => {
      const vaccineDetailsTab = await createOrderForAdministration(PARTLY_ADMINISTERED_VACCINE);
      const administrationConfirmationDialog = await vaccineDetailsTab.clickPartlyAdministeredButton();
      await administrationConfirmationDialog.verifyTitle('Order Partly Administered');
      await administrationConfirmationDialog.verifyPatientName(resourceHandler.patient);
      await administrationConfirmationDialog.verifyVaccine(PARTLY_ADMINISTERED_VACCINE);
      await administrationConfirmationDialog.verifyMessage(
        'Please confirm that you want to mark this immunization order as Partly Administered and select the reason.'
      );
      await administrationConfirmationDialog.selectReason(PATIENT_REFUSED);
      await administrationConfirmationDialog.clickMarkAsAdministeredButton();
      const marTab = await vaccineDetailsTab.clickMarTab();
      await marTab.verifyVaccinePresent({
        ...PARTLY_ADMINISTERED_VACCINE,
        givenPerson: await getCurrentPractitionerName(resourceHandler),
        status: PARTLY_ADMINISTERED,
        reason: PATIENT_REFUSED,
      });
    });

    await test.step('Verify immunization details on progress note', async () => {
      const progressNotePage = await openInPersonProgressNotePage(resourceHandler.appointment.id!, page);
      await progressNotePage.verifyVaccine(PARTLY_ADMINISTERED_VACCINE);
    });
  });

  test('Immunization happy path for making order not administered', async () => {
    const vaccineDetailsTab = await createOrderForAdministration(NOT_ADMINISTERED_VACCINE);
    const administrationConfirmationDialog = await vaccineDetailsTab.clickNotAdministeredButton();
    await administrationConfirmationDialog.verifyTitle('Order Not Administered');
    await administrationConfirmationDialog.verifyPatientName(resourceHandler.patient);
    await administrationConfirmationDialog.verifyVaccine(NOT_ADMINISTERED_VACCINE);
    await administrationConfirmationDialog.verifyMessage(
      'Please confirm that you want to mark this immunization order as Not Administered and select the reason.'
    );
    await administrationConfirmationDialog.selectReason(PATIENT_REFUSED);
    await administrationConfirmationDialog.clickMarkAsAdministeredButton();
    const marTab = await vaccineDetailsTab.clickMarTab();
    await marTab.verifyVaccinePresent({
      ...NOT_ADMINISTERED_VACCINE,
      status: NOT_ADMINISTERED,
      reason: PATIENT_REFUSED,
    });
  });
});
