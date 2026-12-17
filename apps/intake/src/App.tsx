import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Helmet, HelmetProvider } from 'react-helmet-async';
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import BookingHome from 'src/pages/BookingHome';
import GetReadyForVisit from 'src/pages/GetReadyForVisit';
import NewUser from 'src/pages/NewUser';
import OpenDocumentLink, { moveDocumentLinkTokenOutOfUrl, OPEN_DOCUMENT_LINK_PATH } from 'src/pages/OpenDocumentLink';
import Reschedule from 'src/pages/Reschedule';
import Version from 'src/pages/Version';
import { ProtectedRoute } from 'src/telemed/features/auth/ProtectedRoute';
import { ErrorFallbackScreen } from 'src/telemed/features/common/ErrorFallbackScreen';
import { LoadingScreen } from 'src/telemed/features/common/LoadingScreen';
import { setupSentry } from 'utils/lib/frontend/configurations/sentry';
import { parseCommaSeparatedTags } from 'utils/lib/helpers/parseCommaSeparatedTags';
import { ScrollToTop } from './components/ScrollToTop';
import { TestErrorPage } from './components/TestErrorPage';
import { IntakeThemeProvider } from './IntakeThemeProvider';
import AIInterview from './pages/AIInterview';
import AIInterviewStartPage from './pages/AIInterviewStartPage';
import Appointments from './pages/Appointments';
import CancellationConfirmation from './pages/CancellationConfirmation';
import CancellationReason from './pages/CancellationReason';
import CheckIn from './pages/CheckIn';
import WelcomeBack from './pages/ChoosePatient';
import Homepage from './pages/Homepage';
import MyPatients from './pages/MyPatients';
import { PaperworkHome, PaperworkPage } from './pages/PaperworkPage';
import PastVisits from './pages/PastVisits';
import PatientInformation, { PatientInfoCollection } from './pages/PatientInformation';
import PrebookVisit from './pages/PrebookVisit';
import RequestBooking, { REQUEST_BOOKING_PATH } from './pages/RequestBooking';
import Review from './pages/Review';
import ReviewPaperwork from './pages/ReviewPaperwork';
import SelectServiceCategoryPage from './pages/SelectServiceCategory';
import StandaloneFormPage from './pages/StandaloneFormPage';
import StartVirtualVisit from './pages/StartVirtualVisit';
import ThankYou from './pages/ThankYou';
import VisitDetails from './pages/VisitDetails';
import { WalkinLanding } from './pages/WalkinLanding';
import { IntakeClientsProvider } from './providers/intakeOysterClientProvider';
import { ErrorAlert } from './telemed/components/ErrorAlert';
import { IOSMessagesHandler } from './telemed/components/IOSMessagesHandler';
import { useIOSAppSync } from './telemed/features/ios-communication/useIOSAppSync';
import AuthPage from './telemed/pages/AuthPage';
import CallEndedPage from './telemed/pages/CallEndedPage';
import { IOSCallEndedPage } from './telemed/pages/IOS/IOSCallEndedPage';
import { IOSPatientManageParticipantsPage } from './telemed/pages/IOS/IOSManageParticipantsPage';
import { IOSPatientPhotosEditPage } from './telemed/pages/IOS/IOSPatientPhotosEditPage';
import { IOSVideoCallMenu } from './telemed/pages/IOS/IOSVideoCallMenu';
import VideoChatPage from './telemed/pages/VideoChatPage';
import WaitingRoom from './telemed/pages/WaitingRoom';
import Welcome from './telemed/pages/Welcome';
const { VITE_APP_SENTRY_ENV, VITE_APP_SENTRY_DSN, VITE_APP_SENTRY_TAGS } = import.meta.env;

moveDocumentLinkTokenOutOfUrl();
setupSentry({
  dsn: VITE_APP_SENTRY_DSN,
  environment: VITE_APP_SENTRY_ENV,
  tags: parseCommaSeparatedTags(VITE_APP_SENTRY_TAGS),
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

export const BOOKING_SLOT_ID_PARAM = 'slotId';
export const BOOKING_SERVICE_MODE_PARAM = 'service_mode';
export const BOOKING_SCHEDULE_TYPE_QUERY_PARAM = 'scheduleType';
export const BOOKING_SCHEDULE_ON_QUERY_PARAM = 'bookingOn';
export const BOOKING_SCHEDULE_SELECTED_SLOT = 'slot';
export const BOOKING_SERVICE_CATEGORY_PARAM = 'serviceCategory';

export const bookingBasePath = `/book/:${BOOKING_SLOT_ID_PARAM}`;
export const paperworkBasePath = '/paperwork/:id';
export const telemedPaperworkBasePath = `/telemed${paperworkBasePath}`;
export const visitBasePath = '/visit/:id';
export const intakeFlowPageRoute = {
  Homepage: {
    path: '/home',
    getPage: () => <Homepage />,
  },
  AuthPage: {
    path: '/redirect',
    getPage: () => <AuthPage />,
  },
  Welcome: {
    path: '/welcome',
    getPage: () => <Welcome />,
  },
  WalkinLanding: {
    path: '/walkin/schedule/:id',
    getPage: () => <WalkinLanding />,
  },
  WalkinLandingByLocationName: {
    path: '/walkin/location/:name',
    getPage: () => <WalkinLanding />,
  },
  Appointments: {
    path: '/visits',
    getPage: () => <Appointments />,
  },
  MyPatients: {
    path: '/my-patients',
    getPage: () => <MyPatients />,
  },
  PastVisits: {
    path: '/my-patients/:patientId/past-visits',
    getPage: () => <PastVisits />,
  },
  VisitDetails: {
    path: '/my-patients/:patientId/past-visits/:visitId',
    getPage: () => <VisitDetails />,
  },

  // paperwork routers
  PaperworkHomeRoute: {
    path: paperworkBasePath,
    getPage: () => <PaperworkHome />,
  },
  PaperworkInformation: {
    path: `${paperworkBasePath}/:slug`,
    getPage: () => <PaperworkPage />,
  },
  StandaloneForm: {
    path: '/forms/:questionnaireResponseId',
    getPage: () => <StandaloneFormPage />,
  },
  ReviewPaperwork: {
    path: `${paperworkBasePath}/review`,
    getPage: () => <ReviewPaperwork />,
  },

  // visit routes
  ThankYou: {
    path: visitBasePath,
    getPage: () => <ThankYou />,
  },
  CheckIn: {
    path: `${visitBasePath}/check-in`,
    getPage: () => <CheckIn />,
  },
  Reschedule: {
    path: `${visitBasePath}/reschedule`,
    getPage: () => <Reschedule />,
  },
  CancellationReason: {
    path: `${visitBasePath}/cancel`,
    getPage: () => <CancellationReason />,
  },
  CancellationConfirmation: {
    path: `${visitBasePath}/cancellation-confirmation`,
    getPage: () => <CancellationConfirmation />,
  },
  AIInterview: {
    path: `${visitBasePath}/ai-interview`,
    getPage: () => <AIInterview />,
  },
  AIInterviewStartPage: {
    path: `${visitBasePath}/ai-interview-start`,
    getPage: () => <AIInterviewStartPage />,
  },
  TelemedGetReadyForVisit: {
    path: '/paperwork/get-ready-for-the-visit',
    getPage: () => <GetReadyForVisit />,
  },
  WaitingRoom: {
    path: '/waiting-room',
    getPage: () => <WaitingRoom />,
  },
  InvitedWaitingRoom: {
    path: '/invited-waiting-room',
    getPage: () => <WaitingRoom />,
  },
  VideoCall: {
    path: '/video-call',
    getPage: () => <VideoChatPage />,
  },
  InvitedVideoCall: {
    path: '/invited-video-call',
    getPage: () => <VideoChatPage />,
  },
  CallEnded: {
    path: '/call-ended',
    getPage: () => <CallEndedPage />,
  },
  InvitedCallEnded: {
    path: '/invited-call-ended',
    getPage: () => <CallEndedPage />,
  },
  OpenDocumentLink: {
    path: OPEN_DOCUMENT_LINK_PATH,
    getPage: () => <OpenDocumentLink />,
  },

  RequestBooking: {
    path: REQUEST_BOOKING_PATH,
    getPage: () => <RequestBooking />,
  },

  IOSPatientPhotosEdit: {
    path: '/ios-patient-photos',
    getPage: () => <IOSPatientPhotosEditPage />,
  },
  IOSPatientManageParticipants: {
    path: '/ios-manage-participants',
    getPage: () => <IOSPatientManageParticipantsPage />,
  },
  IOSVideoCallMenu: {
    path: '/ios-video-call-menu',
    getPage: () => <IOSVideoCallMenu />,
  },
  IOSCallEnded: {
    path: '/ios-call-ended',
    getPage: () => <IOSCallEndedPage />,
  },

  // booking routes
  PrebookVisit: {
    path: '/prebook',
    getPage: () => <PrebookVisit />,
  },
  PrebookVisitDynamic: {
    path: `/prebook/:${BOOKING_SERVICE_MODE_PARAM}`,
    getPage: () => <PrebookVisit />,
  },
  SelectServiceCategory: {
    path: `/prebook/:${BOOKING_SERVICE_MODE_PARAM}/select-service-category`,
    getPage: () => <SelectServiceCategoryPage />,
  },
  SelectServiceCategoryStartVirtual: {
    path: '/start-virtual/select-service-category',
    getPage: () => <SelectServiceCategoryPage />,
  },
  SelectServiceCategoryWalkin: {
    path: '/walkin/location/:name/select-service-category',
    getPage: () => <SelectServiceCategoryPage />,
  },
  SelectServiceCategoryWalkinBySchedule: {
    path: '/walkin/schedule/:id/select-service-category',
    getPage: () => <SelectServiceCategoryPage />,
  },
  StartVirtualVisit: {
    path: '/start-virtual',
    getPage: () => <StartVirtualVisit />,
  },
  BookingHome: {
    path: bookingBasePath,
    getPage: () => <BookingHome />,
  },
  ChoosePatient: {
    path: `${bookingBasePath}/patients`,
    getPage: () => <WelcomeBack />,
  },
  GetReadyForVisit: {
    path: `${bookingBasePath}/get-ready`,
    getPage: () => <GetReadyForVisit />,
  },
  PatientInfoCollection: {
    path: `${bookingBasePath}/patient-information`,
    getPage: () => <PatientInfoCollection />,
  },
  PatientInformation: {
    path: `${bookingBasePath}/patient-information/form`,
    getPage: () => <PatientInformation />,
  },
  Review: {
    path: `${bookingBasePath}/review`,
    getPage: () => <Review />,
  },
  NewUser: {
    path: `${bookingBasePath}/new-user`,
    getPage: () => <NewUser />,
  },
  TestErrorPage: {
    path: '/test-error',
    getPage: () => <TestErrorPage />,
  },
} as const;

function App(): JSX.Element {
  useIOSAppSync();

  return (
    <QueryClientProvider client={queryClient}>
      <HelmetProvider>
        <Helmet>
          {/* initialize google tag manager */}
          <script>
            {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
          new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
          j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
          'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
          })(window,document,'script','dataLayer','${import.meta.env.VITE_APP_GTM_ID}');`}
          </script>
          {/* define a dummy gtag function so it'll stop complaining. possibly caused by race condition when triggering events? */}
          <script>{`function gtag(){};`}</script>
        </Helmet>
        <IntakeThemeProvider>
          <Router>
            <IntakeClientsProvider>
              <ScrollToTop />
              <ErrorAlert />
              <IOSMessagesHandler />
              <Routes>
                {/*<Route path="/" element={<UserFlowRoot />} />*/}
                <Route path={intakeFlowPageRoute.Homepage.path} element={intakeFlowPageRoute.Homepage.getPage()} />
                <Route path={'/version'} element={<Version />} />;
                <Route path={intakeFlowPageRoute.AuthPage.path} element={intakeFlowPageRoute.AuthPage.getPage()} />;
                <Route path={intakeFlowPageRoute.Welcome.path} element={intakeFlowPageRoute.Welcome.getPage()} />
                <Route
                  path={intakeFlowPageRoute.InvitedVideoCall.path}
                  element={intakeFlowPageRoute.InvitedVideoCall.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.InvitedCallEnded.path}
                  element={intakeFlowPageRoute.InvitedCallEnded.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.InvitedWaitingRoom.path}
                  element={intakeFlowPageRoute.InvitedWaitingRoom.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.OpenDocumentLink.path}
                  element={intakeFlowPageRoute.OpenDocumentLink.getPage()}
                />
                {/* Prototype: its backend only exists on the local zambda server. */}
                {import.meta.env.VITE_APP_IS_LOCAL === 'true' && (
                  <Route
                    path={intakeFlowPageRoute.RequestBooking.path}
                    element={intakeFlowPageRoute.RequestBooking.getPage()}
                  />
                )}
                <Route
                  path={intakeFlowPageRoute.PrebookVisit.path}
                  element={intakeFlowPageRoute.PrebookVisit.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.WalkinLanding.path}
                  element={intakeFlowPageRoute.WalkinLanding.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.WalkinLandingByLocationName.path}
                  element={intakeFlowPageRoute.WalkinLandingByLocationName.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.PrebookVisitDynamic.path}
                  element={intakeFlowPageRoute.PrebookVisitDynamic.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.SelectServiceCategory.path}
                  element={intakeFlowPageRoute.SelectServiceCategory.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.SelectServiceCategoryStartVirtual.path}
                  element={intakeFlowPageRoute.SelectServiceCategoryStartVirtual.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.SelectServiceCategoryWalkin.path}
                  element={intakeFlowPageRoute.SelectServiceCategoryWalkin.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.SelectServiceCategoryWalkinBySchedule.path}
                  element={intakeFlowPageRoute.SelectServiceCategoryWalkinBySchedule.getPage()}
                />
                <Route
                  path={intakeFlowPageRoute.StartVirtualVisit.path}
                  element={intakeFlowPageRoute.StartVirtualVisit.getPage()}
                />
                <Route
                  element={
                    <ProtectedRoute loadingFallback={<LoadingScreen />} errorFallback={<ErrorFallbackScreen />} />
                  }
                >
                  <Route path={intakeFlowPageRoute.MyPatients.path} element={intakeFlowPageRoute.MyPatients.getPage()}>
                    <Route
                      path={intakeFlowPageRoute.PastVisits.path}
                      element={intakeFlowPageRoute.PastVisits.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.VisitDetails.path}
                      element={intakeFlowPageRoute.VisitDetails.getPage()}
                    />
                  </Route>
                  <Route
                    path={intakeFlowPageRoute.WaitingRoom.path}
                    element={intakeFlowPageRoute.WaitingRoom.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.TelemedGetReadyForVisit.path}
                    element={intakeFlowPageRoute.TelemedGetReadyForVisit.getPage()}
                  />
                  <Route path={intakeFlowPageRoute.VideoCall.path} element={intakeFlowPageRoute.VideoCall.getPage()} />
                  <Route path={intakeFlowPageRoute.CallEnded.path} element={intakeFlowPageRoute.CallEnded.getPage()} />
                  <Route
                    path={intakeFlowPageRoute.BookingHome.path}
                    element={intakeFlowPageRoute.BookingHome.getPage()}
                  >
                    <Route
                      path={intakeFlowPageRoute.ChoosePatient.path}
                      element={intakeFlowPageRoute.ChoosePatient.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.GetReadyForVisit.path}
                      element={intakeFlowPageRoute.GetReadyForVisit.getPage()}
                    />
                    <Route path={intakeFlowPageRoute.NewUser.path} element={intakeFlowPageRoute.NewUser.getPage()} />
                    <Route
                      path={intakeFlowPageRoute.PatientInfoCollection.path}
                      element={intakeFlowPageRoute.PatientInfoCollection.getPage()}
                    >
                      <Route
                        path={intakeFlowPageRoute.PatientInformation.path}
                        element={intakeFlowPageRoute.PatientInformation.getPage()}
                      />
                    </Route>
                    <Route path={intakeFlowPageRoute.Review.path} element={intakeFlowPageRoute.Review.getPage()} />
                  </Route>
                  <Route
                    path={intakeFlowPageRoute.Appointments.path}
                    element={intakeFlowPageRoute.Appointments.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.StandaloneForm.path}
                    element={intakeFlowPageRoute.StandaloneForm.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.PaperworkHomeRoute.path}
                    element={intakeFlowPageRoute.PaperworkHomeRoute.getPage()}
                  >
                    {/* IMPORTANT: Specific path routes must come before the :slug catch-all.
                        The PaperworkInformation route uses :slug which matches any path segment,
                        so more specific routes (review) must be listed first. */}
                    <Route
                      path={intakeFlowPageRoute.ReviewPaperwork.path}
                      element={intakeFlowPageRoute.ReviewPaperwork.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.PaperworkInformation.path}
                      element={intakeFlowPageRoute.PaperworkInformation.getPage()}
                    />
                  </Route>
                  <Route path={intakeFlowPageRoute.ThankYou.path} element={intakeFlowPageRoute.ThankYou.getPage()}>
                    <Route path={intakeFlowPageRoute.CheckIn.path} element={intakeFlowPageRoute.CheckIn.getPage()} />
                    <Route
                      path={intakeFlowPageRoute.Reschedule.path}
                      element={intakeFlowPageRoute.Reschedule.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.CancellationReason.path}
                      element={intakeFlowPageRoute.CancellationReason.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.CancellationConfirmation.path}
                      element={intakeFlowPageRoute.CancellationConfirmation.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.AIInterview.path}
                      element={intakeFlowPageRoute.AIInterview.getPage()}
                    />
                    <Route
                      path={intakeFlowPageRoute.AIInterviewStartPage.path}
                      element={intakeFlowPageRoute.AIInterviewStartPage.getPage()}
                    />
                  </Route>
                  {/* TODO: make IOS routes be under protected route but without custom container */}
                  <Route
                    path={intakeFlowPageRoute.IOSPatientPhotosEdit.path}
                    element={intakeFlowPageRoute.IOSPatientPhotosEdit.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.IOSPatientManageParticipants.path}
                    element={intakeFlowPageRoute.IOSPatientManageParticipants.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.IOSVideoCallMenu.path}
                    element={intakeFlowPageRoute.IOSVideoCallMenu.getPage()}
                  />
                  <Route
                    path={intakeFlowPageRoute.IOSCallEnded.path}
                    element={intakeFlowPageRoute.IOSCallEnded.getPage()}
                  />
                </Route>
                <Route
                  path={intakeFlowPageRoute.TestErrorPage.path}
                  element={intakeFlowPageRoute.TestErrorPage.getPage()}
                />
                <Route path="*" element={<Navigate to={intakeFlowPageRoute.Welcome.path} />} />
              </Routes>
            </IntakeClientsProvider>
          </Router>
        </IntakeThemeProvider>
      </HelmetProvider>
    </QueryClientProvider>
  );
}

export default App;
