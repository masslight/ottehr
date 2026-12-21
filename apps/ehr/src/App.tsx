import { TabContext } from '@mui/lab';
import { Box, CssBaseline, Typography } from '@mui/material';
import { SnackbarProvider } from 'notistack';
import { FC, lazy, PropsWithChildren, ReactElement, Suspense, useEffect, useState } from 'react';
import { useIdleTimer } from 'react-idle-timer';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import AdHocReport from 'src/features/report-builder/page/ReportBuilderPage';
import AiAssistedEncounters from 'src/pages/reports/AiAssistedEncounters';
import CompleteEncounters from 'src/pages/reports/CompleteEncounters';
import DailyPayments from 'src/pages/reports/DailyPayments';
import DataExports from 'src/pages/reports/DataExports';
import IncompleteEncounters from 'src/pages/reports/IncompleteEncounters';
import InvoiceablePatientsReportPage from 'src/pages/reports/InvoiceablePatientsReportPage';
import MailedStatements from 'src/pages/reports/MailedStatements';
import PracticeKpis from 'src/pages/reports/PracticeKpis';
import RecentPatients from 'src/pages/reports/RecentPatients';
import VisitsOverview from 'src/pages/reports/VisitsOverview';
import { setupSentry } from 'utils/lib/frontend/configurations/sentry';
import { parseCommaSeparatedTags } from 'utils/lib/helpers/parseCommaSeparatedTags';
import { RoleType } from 'utils/lib/types/api/user.types';
import Banner from './components/Banner';
import { CommandPalette } from './components/CommandPalette';
import { CommandPaletteCreateTask } from './components/CommandPaletteCreateTask';
import { CommandPalettePhraseDialog } from './components/CommandPalettePhraseDialog';
import { CommandPaletteRegistrations } from './components/CommandPaletteRegistrations';
import { CommandPaletteUploadDocument } from './components/CommandPaletteUploadDocument';
import { ConfirmDialogHost } from './components/dialogs/ConfirmDialogHost';
import LogoutWarning from './components/dialogs/LogoutWarning';
import { LoadingScreen } from './components/LoadingScreen';
import Navbar from './components/navigation/Navbar';
import { ProtectedRoute } from './components/routing/ProtectedRoute';
import { TestErrorPage } from './components/TestErrorPage';
import { FEATURE_FLAGS } from './constants/feature-flags';
import { CustomThemeProvider } from './CustomThemeProvider';
import { DEFAULT_BILLING_PATH, resolveAccessibleAdminNavGroups } from './features/admin/adminNav';
import {
  BILLING_URL,
  CHARGE_MASTERS_URL,
  FEE_SCHEDULES_URL,
  GLOBAL_TEMPLATES_URL,
  INSURANCES_URL,
  OUTREACH_URL,
} from './features/admin/adminRoutes';
import { AdminLayout } from './features/admin/AdminSidebar';
import { EmployeeChatDrawer } from './features/employee-chat/EmployeeChatDrawer';
import { EmployeeChatManager } from './features/employee-chat/EmployeeChatManager';
import { UnsolicitedResultsInbox } from './features/external-labs/pages/UnsolicitedResultsInbox';
import { UnsolicitedResultsMatch } from './features/external-labs/pages/UnsolicitedResultsMatch';
import { UnsolicitedResultsReview } from './features/external-labs/pages/UnsolicitedResultsReview';
import { FormTemplateDetailPage } from './features/form-templates/FormTemplateDetailPage';
import { InboundFaxMatch } from './features/inbound-fax/pages/InboundFaxMatch';
import LocationConfigPage from './features/locations/LocationConfigPage';
import { MedicalRecordExportSnackbar } from './features/medical-record-export/components/MedicalRecordExportSnackbar';
import { MedicalRecordExportWatcher } from './features/medical-record-export/components/MedicalRecordExportWatcher';
import { Tasks } from './features/tasks/pages/Tasks';
import AddPatientFollowup from './features/visits/shared/components/patient/AddPatientFollowup';
import PatientFollowup from './features/visits/shared/components/patient/PatientFollowup';
import DmeQuickPickDetailPage from './features/visits/telemed/components/admin/DmeQuickPickDetailPage';
import EditChargeItem from './features/visits/telemed/components/admin/EditChargeItem';
import EditInsurance from './features/visits/telemed/components/admin/EditInsurance';
import GlobalTemplateDetailPage from './features/visits/telemed/components/admin/GlobalTemplateDetailPage';
import ImmunizationQuickPickDetailPage from './features/visits/telemed/components/admin/ImmunizationQuickPickDetailPage';
import AdminAddInHouseLab from './features/visits/telemed/components/admin/in-house-labs/AdminAddInHouseLab';
import AdminInHouseLabDetails from './features/visits/telemed/components/admin/in-house-labs/AdminInHouseLabDetails';
import InHouseMedicationQuickPickDetailPage from './features/visits/telemed/components/admin/InHouseMedicationQuickPickDetailPage';
import AdminAddLabSet from './features/visits/telemed/components/admin/lab-sets/AdminAddLabSet';
import AdminLabSetDetails from './features/visits/telemed/components/admin/lab-sets/AdminLabSetDetails';
import ProcedureQuickPickDetailPage from './features/visits/telemed/components/admin/ProcedureQuickPickDetailPage';
import { QuestionnaireDetail } from './features/visits/telemed/components/admin/questionnaires/QuestionnaireDetail';
import { QuestionnaireNew } from './features/visits/telemed/components/admin/questionnaires/QuestionnaireNew';
import RadiologyQuickPickDetailPage from './features/visits/telemed/components/admin/RadiologyQuickPickDetailPage';
import { useApiClients } from './hooks/useAppClients';
import {
  clearEmbedSessionEnd,
  EmbedSessionEnd,
  readEmbedSessionEnd,
  useEndEmbedSession,
} from './hooks/useEndEmbedSession';
import useEvolveUser from './hooks/useEvolveUser';
import { isEmbedPath, useIsEmbedRoute } from './hooks/useIsEmbedRoute';
import { PRIMARY_EHR_STAFF_ROLES } from './hooks/useNavigationQuickPicks';
import AddEmployeePage from './pages/AddEmployeePage';
import AddPatient from './pages/AddPatient';
import { AdminPage } from './pages/AdminPage';
import AppointmentsPage from './pages/Appointments';
import AddMedicationPage from './pages/configuration/AddMedicationPage';
import UpdateMedicationPage from './pages/configuration/UpdateMedicationPage';
import CreateProviderGroupPage from './pages/CreateProviderGroupPage';
import CreateSchedulePage from './pages/CreateSchedulePage';
import EditEmployeePage from './pages/EditEmployee';
import EmployeeProfilePage from './pages/EmployeeProfilePage';
import GroupPage from './pages/GroupPage';
import LegacyDataPage from './pages/LegacyDataPage';
import Logout from './pages/Logout';
import PatientActionLogsPage from './pages/PatientActionLogsPage';
import PatientDocumentsExplorerPage from './pages/PatientDocumentsExplorerPage';
import PatientInformationPage from './pages/PatientInformationPage';
import PatientPage from './pages/PatientPage';
import PatientsPage from './pages/Patients';
import ProviderDetailPage from './pages/ProviderDetailPage';
import Reports from './pages/Reports';
import SchedulePage from './pages/SchedulePage';
import TaskAdmin from './pages/TaskAdmin';
import VisitDetailsPage from './pages/VisitDetailsPage';
import { useOttehrBillingInvoicingInEhr } from './rcm/state/invoice-config/invoice-config.queries';
import { useNavStore } from './state/nav.store';

const { VITE_APP_SENTRY_DSN, VITE_APP_SENTRY_ENV, VITE_APP_SENTRY_TAGS } = import.meta.env;

setupSentry({
  dsn: VITE_APP_SENTRY_DSN,
  environment: VITE_APP_SENTRY_ENV,
  tags: parseCommaSeparatedTags(VITE_APP_SENTRY_TAGS),
});

const InPersonRoutingLazy = lazy(() => import('./features/visits/in-person/routing/InPersonRouting'));
const EmbedRoutingLazy = lazy(() => import('./features/external-labs/embed/EmbedRouting'));

const HiddenOnEmbedRoutes: FC<PropsWithChildren> = ({ children }) => (useIsEmbedRoute() ? null : <>{children}</>);

const EMBED_SESSION_MESSAGES: Record<EmbedSessionEnd, string> = {
  idle: 'Your session has ended. Close this page and relaunch it to continue.',
  signedOut: "You've signed out of Ottehr. You can close this page.",
} as const;

const EmbedSessionMessage: FC<{ text: string }> = ({ text }) => (
  <Box sx={{ display: 'flex', justifyContent: 'center', pt: 8 }}>
    <Typography variant="body1" color="text.secondary">
      {text}
    </Typography>
  </Box>
);

export const showEnvironmentBanner = import.meta.env.VITE_APP_ENV !== 'production';

function App(): ReactElement {
  useApiClients();
  const currentUser = useEvolveUser();
  const ottehrBillingInvoicingInEhr = useOttehrBillingInvoicingInEhr();
  const currentTab = useNavStore((state) => state.currentTab) || 'Tracking Board';
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [timeLeft, setTimeLeft] = useState(60);
  // After an embed session ends (idle timeout or "Sign out of Ottehr"), show a closing message
  // instead of the app. Otherwise the app would see a signed-out user and jump to the sign-in page.
  const [embedSessionEnd] = useState(readEmbedSessionEnd);
  const endEmbedSession = useEndEmbedSession();

  useEffect(() => {
    // Shown once: a reload of this tab starts over with a normal sign-in.
    clearEmbedSessionEnd();
  }, []);

  const handleOnIdle = (): void => {
    if (isEmbedPath(window.location.pathname)) {
      // A full Oystehr logout, like the rest of Ottehr, so the next launch in this browser asks for a sign-in.
      // It returns to a closing message rather than /logout's sign-in page.
      endEmbedSession('idle');
      return;
    }
    window.location.href = '/logout';
  };

  const handleOnPrompt = (): void => {
    setIsModalOpen(true);
    setTimeLeft(Math.ceil(getRemainingTime() / 1000));
  };

  const handleContinue = (): void => {
    setIsModalOpen(false);
    reset();
  };

  const handleEndSession = (): void => {
    setIsModalOpen(false);
    handleOnIdle();
  };

  const { reset, getRemainingTime } = useIdleTimer({
    timeout: 60 * 60 * 1000, // 60 minutes
    onIdle: handleOnIdle,
    onPrompt: handleOnPrompt,
    promptBeforeIdle: 1 * 60 * 1000, // 60 second warning
    debounce: 500,
  });

  const roleUnknown = !currentUser || !currentUser.hasRole(PRIMARY_EHR_STAFF_ROLES);

  if (embedSessionEnd) {
    return (
      <CustomThemeProvider>
        <CssBaseline />
        <EmbedSessionMessage text={EMBED_SESSION_MESSAGES[embedSessionEnd]} />
      </CustomThemeProvider>
    );
  }

  return (
    <CustomThemeProvider>
      <CssBaseline />
      <LogoutWarning
        modalOpen={isModalOpen}
        onEnd={handleEndSession}
        onContinue={handleContinue}
        timeoutInSeconds={timeLeft}
      />
      <ConfirmDialogHost />
      <BrowserRouter>
        {showEnvironmentBanner && (
          <HiddenOnEmbedRoutes>
            <Banner
              text={`${import.meta.env.VITE_APP_ENV?.toUpperCase()} environment`}
              icon="warning"
              iconSize="medium"
              bgcolor="info.main"
              color="info.contrast"
            />
          </HiddenOnEmbedRoutes>
        )}
        <Routes>
          <Route
            path="/embed/:id/*"
            element={
              <ProtectedRoute
                showWhenAuthenticated={
                  <Suspense fallback={<LoadingScreen />}>
                    <EmbedRoutingLazy />
                  </Suspense>
                }
              />
            }
          />
          <Route
            path="/in-person/:id/*"
            element={
              <ProtectedRoute
                showWhenAuthenticated={
                  <Suspense fallback={<LoadingScreen />}>
                    <InPersonRoutingLazy />
                  </Suspense>
                }
              />
            }
          />
          <Route
            element={
              <TabContext value={currentTab}>
                <Navbar />
                <ProtectedRoute
                  showWhenAuthenticated={
                    <>
                      <Outlet />
                    </>
                  }
                />
              </TabContext>
            }
          >
            {roleUnknown && (
              <>
                <Route path="/logout" element={<Logout />} />
                <Route path="*" element={<LoadingScreen />} />
              </>
            )}
            {currentUser?.hasRole(PRIMARY_EHR_STAFF_ROLES) && (
              <>
                <Route path="/reports" element={<Reports />} />
                <Route path="/reports/ad-hoc" element={<AdHocReport />} />
                <Route path="/reports/incomplete-encounters" element={<IncompleteEncounters />} />
                <Route path="/reports/complete-encounters" element={<CompleteEncounters />} />
                <Route path="/reports/daily-payments" element={<DailyPayments />} />
                <Route path="/reports/visits-overview" element={<VisitsOverview />} />
                <Route path="/reports/recent-patients" element={<RecentPatients />} />
              </>
            )}
            {currentUser?.hasRole([RoleType.Administrator, RoleType.CustomerSupport]) && (
              <Route path="/tasks-observability" element={<TaskAdmin />} />
            )}
            {currentUser?.hasRole([RoleType.Administrator]) && (
              <>
                <Route path="/reports/ai-assisted-encounters" element={<AiAssistedEncounters />} />
                <Route path="/reports/practice-kpis" element={<PracticeKpis />} />
                <Route path="/reports/data-exports" element={<DataExports />} />
                {FEATURE_FLAGS.CANDID_INVOICING_ENABLED && (
                  <Route
                    path="/reports/invoiceable-patients"
                    element={<InvoiceablePatientsReportPage source="candid" />}
                  />
                )}
                {ottehrBillingInvoicingInEhr && (
                  <Route
                    path="/reports/invoiceable-patients-billing"
                    element={<InvoiceablePatientsReportPage source="ottehr-billing" />}
                  />
                )}
                <Route path="/reports/mailed-statements" element={<MailedStatements />} />
              </>
            )}
            {currentUser?.hasRole([RoleType.Administrator, RoleType.Manager, RoleType.CustomerSupport]) && (
              <>
                <Route path="/" element={<Navigate to="/visits" />} />
                <Route path="/logout" element={<Logout />} />
                <Route path="/visits" element={<AppointmentsPage />} />
                <Route path="/visits/add" element={<AddPatient />} />
                <Route path="/visit/:id" element={<VisitDetailsPage />} />
                <Route path="/profile" element={<EmployeeProfilePage />} />
                <Route path="/patients" element={<PatientsPage />} />
                <Route path="/patients/add" element={<AddPatient key="patient-only" patientOnly />} />
                <Route path="/patient/:id" element={<PatientPage />} />
                <Route path="/patient/:id/info" element={<PatientInformationPage />} />
                <Route path="/patient/:id/docs" element={<PatientDocumentsExplorerPage />} />
                <Route path="/patient/:id/action-logs" element={<PatientActionLogsPage />} />
                <Route path="/patient/:id/followup/add" element={<AddPatientFollowup />} />
                {FEATURE_FLAGS.LEGACY_PATIENT_FOLLOWUPS_ENABLED && (
                  <Route path="/patient/:id/followup/:encounterId" element={<PatientFollowup />} />
                )}
                <Route element={<AdminLayout />}>
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path={BILLING_URL} element={<Navigate to={DEFAULT_BILLING_PATH} replace />} />
                  <Route path={`${BILLING_URL}/:billingTab`} element={<AdminPage />} />
                  <Route path={`${BILLING_URL}/:billingTab/:insuranceTab`} element={<AdminPage />} />
                  <Route path={`${OUTREACH_URL}/:outreachSubTab`} element={<AdminPage />} />
                  <Route path={`${OUTREACH_URL}/:outreachSubTab/:outreachDetailTab`} element={<AdminPage />} />
                  <Route path="/admin/:adminTab" element={<AdminPage />} />
                  <Route path="/admin/:adminTab/:subTab" element={<AdminPage />} />
                  <Route path="/admin/form-templates/:templateId" element={<FormTemplateDetailPage />} />
                  <Route path="/admin/quick-picks/procedure/:quickPickId" element={<ProcedureQuickPickDetailPage />} />
                  <Route path="/admin/quick-picks/radiology/:quickPickId" element={<RadiologyQuickPickDetailPage />} />
                  {FEATURE_FLAGS.DME_ORDERS_ENABLED && (
                    <Route path="/admin/quick-picks/dme/:quickPickId" element={<DmeQuickPickDetailPage />} />
                  )}
                  <Route
                    path="/admin/quick-picks/immunization/:quickPickId"
                    element={<ImmunizationQuickPickDetailPage />}
                  />
                  <Route
                    path="/admin/quick-picks/in-house-medication/:quickPickId"
                    element={<InHouseMedicationQuickPickDetailPage />}
                  />
                  <Route path="/admin/employees/add" element={<AddEmployeePage />} />
                  <Route path="/admin/employee/:id" element={<EditEmployeePage />} />
                  <Route path="/admin/provider/:practitionerId" element={<ProviderDetailPage />} />
                  <Route path="/admin/schedule/add" element={<CreateSchedulePage />} />
                  <Route path="/admin/provider-groups/add" element={<CreateProviderGroupPage />} />
                  <Route path="/admin/group/id/:group-id" element={<GroupPage />} />
                  <Route path="/admin/schedule/id/:schedule-id" element={<SchedulePage />} />
                  <Route path="/admin/locations/:location-id" element={<LocationConfigPage />} />
                  <Route path="/admin/medications/add" element={<AddMedicationPage />} />
                  <Route path="/admin/medication/:medication-id" element={<UpdateMedicationPage />} />
                  <Route path={`${INSURANCES_URL}/:insuranceTab/:insurance`} element={<EditInsurance />} />
                  <Route path={`${BILLING_URL}/:billingTab/:insuranceTab/:insurance`} element={<EditInsurance />} />
                  <Route path={`${FEE_SCHEDULES_URL}/:id`} element={<EditChargeItem />} />
                  <Route path={`${CHARGE_MASTERS_URL}/:id`} element={<EditChargeItem mode="charge-master" />} />
                  <Route path={`${GLOBAL_TEMPLATES_URL}/:templateId`} element={<GlobalTemplateDetailPage />} />
                  <Route path="/admin/in-house-labs/add" element={<AdminAddInHouseLab />} />
                  <Route path="/admin/in-house-labs/:activityDefinitionId" element={<AdminInHouseLabDetails />} />
                  <Route path="/admin/lab-sets/add" element={<AdminAddLabSet />} />
                  <Route path="/admin/lab-sets/:listId" element={<AdminLabSetDetails />} />
                  <Route path="/admin/questionnaires/new" element={<QuestionnaireNew />} />
                  <Route path="/admin/questionnaires/:questionnaireId" element={<QuestionnaireDetail />} />
                </Route>
                {FEATURE_FLAGS.LEGACY_DATA_ENABLED && <Route path="/legacy-data" element={<LegacyDataPage />} />}
                <Route path="/tasks" element={<Tasks />} />
                <Route path="*" element={<Navigate to={'/'} />} />
              </>
            )}
            {currentUser?.hasRole([
              RoleType.Staff,
              RoleType.Provider,
              RoleType.Clinician,
              RoleType.CustomerSupport,
            ]) && (
              <>
                <Route path="/" element={<Navigate to="/visits" />} />
                <Route path="/logout" element={<Logout />} />
                <Route path="/visits" element={<AppointmentsPage />} />
                <Route path="/visits/add" element={<AddPatient />} />
                <Route path="/visit/:id" element={<VisitDetailsPage />} />
                <Route path="/profile" element={<EmployeeProfilePage />} />
                <Route path="/patient/:id" element={<PatientPage />} />
                <Route path="/patient/:id/info" element={<PatientInformationPage />} />
                <Route path="/patient/:id/docs" element={<PatientDocumentsExplorerPage />} />
                <Route path="/patient/:id/action-logs" element={<PatientActionLogsPage />} />
                <Route path="/patient/:id/followup/add" element={<AddPatientFollowup />} />
                {FEATURE_FLAGS.LEGACY_PATIENT_FOLLOWUPS_ENABLED && (
                  <Route path="/patient/:id/followup/:encounterId" element={<PatientFollowup />} />
                )}
                <Route path="/patients" element={<PatientsPage />} />
                <Route path="/patients/add" element={<AddPatient key="patient-only" patientOnly />} />

                {resolveAccessibleAdminNavGroups(currentUser.hasRole, ottehrBillingInvoicingInEhr).length > 0 && (
                  <Route element={<AdminLayout />}>
                    <Route path="/admin" element={<AdminPage />} />
                    <Route path="/admin/:adminTab" element={<AdminPage />} />
                    <Route path="/admin/medication/:medication-id" element={<UpdateMedicationPage />} />
                  </Route>
                )}

                <Route path="/inbound-fax/:communicationId/match" element={<InboundFaxMatch />} />

                {FEATURE_FLAGS.UNSOLICITED_RESULTS_INBOX_ENABLED && (
                  <Route path="/unsolicited-results" element={<UnsolicitedResultsInbox />} />
                )}
                <Route path="/unsolicited-results/:diagnosticReportId/match" element={<UnsolicitedResultsMatch />} />
                <Route path="/unsolicited-results/:diagnosticReportId/review" element={<UnsolicitedResultsReview />} />

                {FEATURE_FLAGS.LEGACY_DATA_ENABLED && <Route path="/legacy-data" element={<LegacyDataPage />} />}
                <Route path="/tasks" element={<Tasks />} />
                <Route path="*" element={<Navigate to={'/'} />} />
              </>
            )}
          </Route>
          <Route path="/test-error" element={<TestErrorPage />} />
        </Routes>
        <HiddenOnEmbedRoutes>
          <CommandPaletteRegistrations />
          <CommandPalette />
          <CommandPaletteCreateTask />
          <CommandPaletteUploadDocument />
          <CommandPalettePhraseDialog />
        </HiddenOnEmbedRoutes>
        <SnackbarProvider
          maxSnack={5}
          autoHideDuration={6000}
          Components={{ medicalRecordExport: MedicalRecordExportSnackbar }}
        />
        <HiddenOnEmbedRoutes>
          {!roleUnknown && <MedicalRecordExportWatcher />}
          {FEATURE_FLAGS.EMPLOYEE_CHAT_ENABLED && (
            <>
              <EmployeeChatManager />
              <EmployeeChatDrawer />
            </>
          )}
        </HiddenOnEmbedRoutes>
      </BrowserRouter>
    </CustomThemeProvider>
  );
}

export default App;
