import Oystehr, { User } from '@oystehr/sdk';
import { HealthcareService, Location, Medication, PractitionerRole, Schedule, Slot } from 'fhir/r4b';
import { createClinicalOystehrClient } from 'ui-components/lib/utils/oystehr';
import { apiErrorToThrow, chooseJson } from 'utils/lib/helpers/oystehrApi';
import { AdHocGenerationStatus, GenerateAdHocReportInput } from 'utils/lib/types/adhoc/generation/generate.types';
import { InferAdHocLayersInput, InferAdHocLayersOutput } from 'utils/lib/types/adhoc/generation/infer.types';
import {
  AdHocReportStatus,
  StartAdHocReportInput,
  StartAdHocReportResponse,
} from 'utils/lib/types/adhoc/generation/report-task';
import {
  DeleteAdHocReportInput,
  DeleteAdHocReportOutput,
  ListAdHocReportsOutput,
  SaveAdHocReportInput,
  SaveAdHocReportOutput,
} from 'utils/lib/types/adhoc/saved/saved.types';
import {
  GetActionLogsInput,
  GetActionLogsOutput,
  RetryActionLogInput,
  RetryActionLogOutput,
  RevokeActionLogInput,
  RevokeActionLogOutput,
} from 'utils/lib/types/api/action-logs.types';
import {
  AiAssistedEncountersReportZambdaInput,
  AiAssistedEncountersReportZambdaOutput,
} from 'utils/lib/types/api/ai-assisted-encounters-report.types';
import {
  CreateResourcesFromAudioRecordingInput,
  CreateResourcesFromAudioRecordingOutput,
  CreateUploadAudioRecordingInput,
  CreateUploadAudioRecordingOutput,
} from 'utils/lib/types/api/appointment.types';
import {
  AssignPractitionerInput,
  AssignPractitionerResponse,
} from 'utils/lib/types/api/assign-practitioner/assign-practitioner.types';
import {
  BulkUpdateInsuranceStatusInput,
  BulkUpdateInsuranceStatusResponse,
} from 'utils/lib/types/api/bulk-update-insurance-status.types';
import {
  CancelAppointmentZambdaInput,
  CancelAppointmentZambdaOutput,
} from 'utils/lib/types/api/cancel-appointment.types';
import {
  CancelTelemedAppointmentZambdaInput,
  CancelTelemedAppointmentZambdaOutput,
} from 'utils/lib/types/api/cancel-telemed-appointment.types';
import {
  ChangeInPersonVisitStatusInput,
  ChangeInPersonVisitStatusResponse,
} from 'utils/lib/types/api/change-in-person-visit-status/change-in-person-visit-status.types';
import { MigrateExamDataInput, MigrateExamDataOutput } from 'utils/lib/types/api/chart-data/chart-data.types';
import { GetChatDataInput, GetChatDataResponse } from 'utils/lib/types/api/chat-data.types';
import {
  CheckDuplicatePatientsInput,
  CheckDuplicatePatientsResponse,
} from 'utils/lib/types/api/check-duplicate-patients.types';
import {
  CreateEmCodeInput,
  DeleteEmCodeInput,
  EmCodeOutput,
  UpdateEmCodeInput,
} from 'utils/lib/types/api/config/em-codes';
import {
  AdjustMedicationInventoryInput,
  AdjustMedicationInventoryResponse,
  CreateCatalogVaccineInput,
  CreateInHouseMedicationInput,
  GetMedicationInventoryInput,
  GetMedicationInventoryResponse,
  ListMedicationInventoryInput,
  ListMedicationInventoryResponse,
  LookupNdcInput,
  LookupNdcResponse,
  ReceiveMedicationShipmentInput,
  ReceiveMedicationShipmentResponse,
  UpdateInHouseMedicationInput,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  ConvertVisitToFollowUpInput,
  ConvertVisitToFollowUpResponse,
} from 'utils/lib/types/api/convert-visit-to-follow-up/convert-visit-to-follow-up.types';
import {
  CreateDischargeSummaryInput,
  CreateDischargeSummaryResponse,
} from 'utils/lib/types/api/create-discharge-summary/create-discharge-summary.types';
import { CreatePatientInput, CreatePatientResponse } from 'utils/lib/types/api/create-patient.types';
import { CreateUserOutput, CreateUserParams } from 'utils/lib/types/api/create-user.types';
import {
  DailyPaymentsReportZambdaInput,
  DailyPaymentsReportZambdaOutput,
} from 'utils/lib/types/api/daily-payments-report.types';
import { DeleteUserZambdaInput, DeleteUserZambdaOutput } from 'utils/lib/types/api/delete-user.types';
import {
  CreateDmeOrderInput,
  CreateDmeOrderResponse,
  GetDmeOrderPdfInput,
  GetDmeOrderPdfResponse,
  GetDmeOrdersInput,
  GetDmeOrdersResponse,
  SendDmeOrderFaxInput,
  SendDmeOrderFaxResponse,
  UpdateDmeOrderInput,
  UpdateDmeOrderResponse,
} from 'utils/lib/types/api/dme.types';
import {
  GetEligibilityConfigOutput,
  UpdateEligibilityConfigInput,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import {
  GetEmployeeChatsResponse,
  OpenEmployeeChatInput,
  OpenEmployeeChatResponse,
} from 'utils/lib/types/api/employee-chat.types';
import {
  ChangeResponseInput,
  CompleteErxTaskInput,
  ErxSavedFormInput,
  ErxSavedFormResponse,
  GetErxRequestInput,
  GetErxRequestResponse,
  RenewalResponseInput,
  RenewalResponseOutput,
  UpdateErxPrescriptionInput,
  UpdateErxPrescriptionResponse,
} from 'utils/lib/types/api/erx.types';
import {
  ErxDirectoryPharmacy,
  ErxDirectoryQuery,
  MedicationSearchDrug,
  MedicationSearchResponse,
} from 'utils/lib/types/api/erx-search.types';
import { ExtractCardInput, ExtractCardResponse } from 'utils/lib/types/api/extract-card.types';
import { GetFlowsheetInput, GetFlowsheetOutput } from 'utils/lib/types/api/flowsheets.types';
import {
  DeleteFreeFormEncounterInput,
  DeleteFreeFormEncounterOutput,
  SaveFreeFormEncounterInput,
  SaveFreeFormEncounterOutput,
} from 'utils/lib/types/api/free-form-encounter.types';
import { GetAppointmentsZambdaInput, GetAppointmentsZambdaOutput } from 'utils/lib/types/api/get-appointments.types';
import { GetConversationInput, GetConversationZambdaOutput } from 'utils/lib/types/api/get-conversation.types';
import { GetEmployeesResponse } from 'utils/lib/types/api/get-employees/get-employees.types';
import {
  DownloadPatientProfilePhotoInput,
  GetOrUploadPatientProfilePhotoZambdaResponse,
  UploadPatientProfilePhotoInput,
} from 'utils/lib/types/api/get-patient-profile-photo-url.types';
import {
  GetPresignedFileURLInput,
  PresignUploadUrlResponse,
} from 'utils/lib/types/api/get-presigned-file-url/get-presigned-file-url.types';
import { GetUserParams, GetUserResponse } from 'utils/lib/types/api/get-user.types';
import {
  IncompleteEncountersReportZambdaInput,
  IncompleteEncountersReportZambdaOutput,
} from 'utils/lib/types/api/incomplete-encounters-report.types';
import { UpdateInvoiceTaskZambdaInput } from 'utils/lib/types/api/invoicing.types';
import {
  CreateLocationParams,
  DeleteLocationParams,
  DeleteLocationResponse,
  GetLocationParams,
  GetLocationResponse,
  ListActiveLocationsInput,
  ListActiveLocationsOutput,
  ToggleLocationActiveParams,
  UpdateLocationParams,
} from 'utils/lib/types/api/locations';
import {
  MailedStatementsReportZambdaInput,
  MailedStatementsReportZambdaOutput,
  SyncMailedStatementStatusesOutput,
} from 'utils/lib/types/api/mailed-statements-report.types';
import {
  CancelPrescriptionInput,
  CancelPrescriptionOutput,
  OrderPrescriptionInput,
  OrderPrescriptionOutput,
} from 'utils/lib/types/api/order-prescription.types';
import {
  GetPatientLoginPhoneNumbersInput,
  GetPatientLoginPhoneNumbersOutput,
  UpdatePatientLoginPhoneNumbersInput,
} from 'utils/lib/types/api/patient-login-phone-numbers.types';
import {
  CreateNoteInput,
  DeleteNoteInput,
  GetNotesInput,
  GetNotesOutput,
  GetPatientNotesCountOutput,
  MarkTaskNotesReadInput,
  SaveNoteOutput,
  UpdateNoteInput,
} from 'utils/lib/types/api/patient-notes/patient-notes.types';
import {
  PracticeKpisReportZambdaInput,
  PracticeKpisReportZambdaOutput,
} from 'utils/lib/types/api/practice-kpis-report.types';
import { CheckPractitionerEnrollmentOutput } from 'utils/lib/types/api/practitioner-enrollment.types';
import {
  CreateAppointmentInputParams,
  CreateAppointmentResponse,
  CreateSlotParams,
} from 'utils/lib/types/api/prebook-create-appointment/prebook-create-appointment.types';
import {
  PrintablePdfZambdaInput,
  PrintablePdfZambdaOutput,
} from 'utils/lib/types/api/print-chart-data/print-chart-data.types';
import {
  GetProgressNoteConfigInput,
  GetProgressNoteConfigOutput,
  UpdateProgressNoteConfigInput,
} from 'utils/lib/types/api/progress-note-config/progress-note-config.types';
import {
  GetProviderNotificationsOutput,
  MarkProviderNotificationsReadInput,
  MarkProviderNotificationsReadOutput,
  UpdateProviderNotificationSettingsInput,
  UpdateProviderNotificationSettingsOutput,
} from 'utils/lib/types/api/provider-notifications';
import {
  AllergyQuickPickData,
  CreateAllergyQuickPickInput,
  CreateAllergyQuickPickResponse,
  CreateDmeQuickPickInput,
  CreateDmeQuickPickResponse,
  CreateImmunizationQuickPickInput,
  CreateImmunizationQuickPickResponse,
  CreateInHouseMedicationQuickPickInput,
  CreateInHouseMedicationQuickPickResponse,
  CreateInsuranceQuickPickInput,
  CreateInsuranceQuickPickResponse,
  CreateMedicalConditionQuickPickInput,
  CreateMedicalConditionQuickPickResponse,
  CreateMedicationHistoryQuickPickInput,
  CreateMedicationHistoryQuickPickResponse,
  CreatePatientInstructionQuickPickInput,
  CreatePatientInstructionQuickPickResponse,
  CreatePrescriptionQuickPickInput,
  CreatePrescriptionQuickPickResponse,
  CreatePrescriptionSetQuickPickInput,
  CreatePrescriptionSetQuickPickResponse,
  CreateProcedureQuickPickInput,
  CreateProcedureQuickPickResponse,
  CreateQuickTextQuickPickInput,
  CreateQuickTextQuickPickResponse,
  CreateRadiologyQuickPickInput,
  CreateRadiologyQuickPickResponse,
  DmeQuickPickData,
  GetAllergyQuickPicksResponse,
  GetDmeQuickPicksResponse,
  GetImmunizationQuickPicksResponse,
  GetInHouseMedicationQuickPicksResponse,
  GetInsuranceQuickPicksResponse,
  GetMedicalConditionQuickPicksResponse,
  GetMedicationHistoryQuickPicksResponse,
  GetPatientInstructionQuickPicksResponse,
  GetPrescriptionQuickPicksResponse,
  GetPrescriptionSetQuickPicksResponse,
  GetProcedureQuickPicksResponse,
  GetQuickTextQuickPicksResponse,
  GetRadiologyQuickPicksResponse,
  ImmunizationQuickPickData,
  InHouseMedicationQuickPickData,
  InsuranceQuickPickData,
  MedicalConditionQuickPickData,
  MedicationHistoryQuickPickData,
  PatientInstructionQuickPickData,
  PrescriptionQuickPickData,
  PrescriptionSetQuickPickData,
  ProcedureQuickPickData,
  QuickPickRemoveResponse,
  QuickTextQuickPickData,
  RadiologyQuickPickData,
  UpdateAllergyQuickPickResponse,
  UpdateDmeQuickPickResponse,
  UpdateImmunizationQuickPickResponse,
  UpdateInHouseMedicationQuickPickResponse,
  UpdateInsuranceQuickPickResponse,
  UpdateMedicalConditionQuickPickResponse,
  UpdateMedicationHistoryQuickPickResponse,
  UpdatePatientInstructionQuickPickResponse,
  UpdatePrescriptionQuickPickResponse,
  UpdatePrescriptionSetQuickPickResponse,
  UpdateProcedureQuickPickResponse,
  UpdateQuickTextQuickPickResponse,
  UpdateRadiologyQuickPickResponse,
} from 'utils/lib/types/api/quick-picks.types';
import {
  CancelRadiologyOrderZambdaInput,
  CancelRadiologyOrderZambdaOutput,
  CreateRadiologyZambdaOrderInput,
  CreateRadiologyZambdaOrderOutput,
  DeleteRadiologyResultZambdaInput,
  DeleteRadiologyResultZambdaOutput,
  GetRadiologyOrderListZambdaInput,
  GetRadiologyOrderListZambdaOutput,
  GetRadiologyOrderPdfZambdaInput,
  GetRadiologyOrderPdfZambdaOutput,
  ListRadiologyResultsZambdaInput,
  ListRadiologyResultsZambdaOutput,
  RadiologyLaunchViewerZambdaInput,
  RadiologyLaunchViewerZambdaOutput,
  SavePreliminaryRadiologyReportZambdaInput,
  SaveRadiologyReportZambdaInput,
  SaveRadiologyReportZambdaOutput,
  SendForFinalReadZambdaInput,
  SendForFinalReadZambdaOutput,
  SendRadiologyOrderFaxZambdaInput,
  SendRadiologyOrderFaxZambdaOutput,
  UpdateRadiologyOrderZambdaInput,
  UpdateRadiologyOrderZambdaOutput,
  UpdateRadiologyReportZambdaInput,
  UpdateRadiologyReportZambdaOutput,
  UploadRadiologyResultZambdaInput,
  UploadRadiologyResultZambdaOutput,
} from 'utils/lib/types/api/radiology';
import {
  RecentPatientsReportZambdaInput,
  RecentPatientsReportZambdaOutput,
} from 'utils/lib/types/api/recent-patients-report.types';
import {
  SaveFollowupEncounterZambdaInput,
  SaveFollowupEncounterZambdaOutput,
} from 'utils/lib/types/api/save-followup-encounter.types';
import {
  CreateProviderGroupParams,
  CreateScheduleParams,
  GetScheduleParams,
  ListProviderGroupsResponse,
  ListScheduleOwnersParams,
  ListScheduleOwnersResponse,
  ToggleGroupActiveParams,
  ToggleScheduleActiveParams,
  UpdateScheduleParams,
} from 'utils/lib/types/api/schedules';
import {
  SendReceiptByEmailZambdaInput,
  SendReceiptByEmailZambdaOutput,
} from 'utils/lib/types/api/send-receipt-by-email.types';
import {
  GetSupportChatResponse,
  MarkSupportChatReadInput,
  ReplySupportChatInput,
} from 'utils/lib/types/api/support-chat.types';
import {
  UnassignPractitionerZambdaInput,
  UnassignPractitionerZambdaOutput,
} from 'utils/lib/types/api/unassign-practitioner/unassign-practitioner.types';
import { UpdateUserParams, UpdateUserZambdaOutput } from 'utils/lib/types/api/update-user/update-user.types';
import {
  DeleteVisitFilesInput,
  DeleteVisitFormInput,
  UpdateVisitDetailsInput,
  UpdateVisitFilesInput,
  UpdateVisitFilesOutput,
  UpdateVisitFormInput,
} from 'utils/lib/types/api/update-visit-details.types';
import { UserActivationZambdaInput, UserActivationZambdaOutput } from 'utils/lib/types/api/user-activation.types';
import {
  GetVisitFaxHistoryInput,
  GetVisitFaxHistoryOutput,
} from 'utils/lib/types/api/visit-details/visit-details.types';
import {
  VisitsOverviewReportZambdaInput,
  VisitsOverviewReportZambdaOutput,
} from 'utils/lib/types/api/visits-overview-report.types';
import {
  GetVitalsAlertConfigInput,
  GetVitalsAlertConfigOutput,
  UpdateVitalsAlertConfigInput,
} from 'utils/lib/types/api/vitals-alert-config/vitals-alert-config.types';
import { GetVisitDetailsPDFInput, GetVisitLabelInput } from 'utils/lib/types/common';
import {
  AdminCreateTemplateInput,
  AdminCreateTemplateOutput,
  AdminDeleteTemplateInput,
  AdminDeleteTemplateOutput,
  AdminGetTemplateDetailInput,
  AdminGetTemplateDetailOutput,
  AdminRenameTemplateInput,
  AdminRenameTemplateOutput,
} from 'utils/lib/types/data/admin-template.types';
import { ApplyTemplateZambdaInput, ApplyTemplateZambdaOutput } from 'utils/lib/types/data/apply-template.types';
import { PendingSupervisorApprovalInput } from 'utils/lib/types/data/appointments/appointments.types';
import {
  CreateCustomFolderInput,
  CreateCustomFolderOutput,
  DeleteCustomFolderInput,
  DeleteCustomFolderOutput,
  RenameCustomFolderInput,
  RenameCustomFolderOutput,
} from 'utils/lib/types/data/custom-folder.types';
import {
  DeletePatientDocumentInput,
  DeletePatientDocumentOutput,
} from 'utils/lib/types/data/delete-patient-document.types';
import { RotateCardImageInput, RotateCardImageResponse, VisitDocuments } from 'utils/lib/types/data/documents';
import {
  GetMedicalRecordDateSpanInput,
  GetMedicalRecordExportStatusInput,
  GetPatientMedicalRecordOutput,
  MedicalRecordDateSpan,
  StartMedicalRecordExportInput,
} from 'utils/lib/types/data/get-patient-medical-record.types';
import { GetScheduleRequestParams, GetScheduleResponse } from 'utils/lib/types/data/get-schedule.types';
import {
  AdminAddInHouseLabInput,
  AdminAddInHouseLabOutput,
  AdminGetInHouseLabConfigInput,
  AdminInHouseLabConfigOutput,
  AdminListInHouseLabsOutput,
  AdminUpdateInHouseLabInput,
  CollectInHouseLabSpecimenParameters,
  CollectInHouseLabSpecimenZambdaOutput,
  CreateInHouseLabOrderParameters,
  CreateInHouseLabOrderResponse,
  DeleteInHouseLabOrderParameters,
  DeleteInHouseLabOrderZambdaOutput,
  GetInHouseOrdersParameters,
  HandleInHouseLabResultsParameters,
  HandleInHouseLabResultsZambdaOutput,
  InHouseGetOrdersResponseDTO,
} from 'utils/lib/types/data/in-house/in-house.types';
import {
  AdminAddLabSetInput,
  AdminAddLabSetOutput,
  AdminGetLabSetDetailInput,
  AdminGetLabSetDetailOutput,
  AdminGetLabSetListOutput,
  AdminUpdateLabSetInput,
  CreateLabOrderParameters,
  CreateLabOrderZambdaOutput,
  DeleteLabOrderZambdaInput,
  DeleteLabOrderZambdaOutput,
  GetLabOrdersParameters,
  PaginatedResponse,
  SubmitLabOrderInput,
  SubmitLabOrderOutput,
  UpdateLabOrderResourcesInput,
} from 'utils/lib/types/data/labs/labs.types';
import {
  SearchLegacyRecordsInput,
  SearchLegacyRecordsOutput,
} from 'utils/lib/types/data/legacy-data/legacy-data.types';
import { ListTemplatesZambdaInput, ListTemplatesZambdaOutput } from 'utils/lib/types/data/list-template.types';
import {
  CreateNursingOrderInput,
  GetNursingOrdersInput,
  UpdateNursingOrderInput,
} from 'utils/lib/types/data/orders/types';
import { PaperworkToPDFInput } from 'utils/lib/types/data/paperwork.types';
import {
  PaperworkFlowCreateInput,
  PaperworkFlowDeleteInput,
  PaperworkFlowListOutput,
  PaperworkFlowUpdateInput,
} from 'utils/lib/types/data/paperwork-flows/paperwork-flows.types';
import {
  GetPatientBalancesZambdaInput,
  GetPatientBalancesZambdaOutput,
} from 'utils/lib/types/data/payment/payment-method-types';
import {
  GetPatientFormResponsesInput,
  GetPatientFormResponsesOutput,
  PracticeManagedQuestionnaireCreateInput,
  PracticeManagedQuestionnaireCreateOutput,
  PracticeManagedQuestionnaireGetInput,
  PracticeManagedQuestionnaireGetOutput,
  PracticeManagedQuestionnaireImportJsonInput,
  PracticeManagedQuestionnaireImportJsonOutput,
  PracticeManagedQuestionnaireListOutput,
  PracticeManagedQuestionnaireUpdateInput,
  PracticeManagedQuestionnaireUpdateOutput,
} from 'utils/lib/types/data/practice-managed-questionnaires/practice-managed-questionnaire.types';
import {
  AdminUpdatePrintingConfigInput,
  GetLabelPrintingConfigInput,
  GetLabelPrintingConfigOutput,
  LabelPdf,
  OnDemandLabelXmlRequestInput,
  OnDemandLabelXmlRequestOutput,
} from 'utils/lib/types/data/printing';
import { SendPatientFormInput, SendPatientFormOutput } from 'utils/lib/types/data/send-patient-form';
import {
  AdminUpdateSupportDialogInput,
  GetLocationSupportPhonesOutput,
  GetSupportDialogOutput,
} from 'utils/lib/types/data/support-dialog';
import { InviteParticipantRequestParameters } from 'utils/lib/types/data/telemed/video-chat-invites.types';
import {
  UploadDotVisionDocumentInput,
  UploadDotVisionDocumentOutput,
} from 'utils/lib/types/data/upload-dot-vision-document.types';
import {
  UploadPatientConditionPhotoInput,
  UploadPatientConditionPhotoOutput,
} from 'utils/lib/types/data/upload-patient-condition-photo.types';
import { EHRVisitDetails } from 'utils/lib/types/data/visit-details.types';
import { ScheduleDTO } from 'utils/lib/utils/scheduleUtils';

export interface PatchOperation {
  // https://www.hl7.org/fhir/fhirpatch.html
  op: 'add' | 'insert' | 'delete' | 'replace' | 'move';
  path: string;
  value: string | object | boolean;
}

const VITE_APP_IS_LOCAL = import.meta.env.VITE_APP_IS_LOCAL;
const SUBMIT_LAB_ORDER_ZAMBDA_ID = 'submit-lab-order';
const GET_APPOINTMENTS_ZAMBDA_ID = 'get-appointments';
const ENCOUNTERS_REPORT_ZAMBDA_ID = 'incomplete-encounters-report';
const GENERATE_ADHOC_REPORT_ZAMBDA_ID = 'generate-adhoc-report';
const INFER_ADHOC_REPORT_LAYERS_ZAMBDA_ID = 'infer-adhoc-report-layers';
const ADHOC_REPORT_ZAMBDA_ID = 'adhoc-report';
export const ADHOC_BILLING_DATASET_ZAMBDA_ID = 'adhoc-billing-dataset';
const SAVE_ADHOC_REPORT_ZAMBDA_ID = 'save-adhoc-report';
const LIST_ADHOC_REPORTS_ZAMBDA_ID = 'list-adhoc-reports';
const DELETE_ADHOC_REPORT_ZAMBDA_ID = 'delete-adhoc-report';
const MAILED_STATEMENTS_REPORT_ZAMBDA_ID = 'mailed-statements-report';
const SYNC_MAILED_STATEMENT_STATUSES_ZAMBDA_ID = 'sync-mailed-statement-statuses';
const AI_ASSISTED_ENCOUNTERS_REPORT_ZAMBDA_ID = 'ai-assisted-encounters-report';
const DAILY_PAYMENTS_REPORT_ZAMBDA_ID = 'daily-payments-report';
const PRACTICE_KPIS_REPORT_ZAMBDA_ID = 'practice-kpis-report';
const VISITS_OVERVIEW_REPORT_ZAMBDA_ID = 'visits-overview-report';
const RECENT_PATIENTS_REPORT_ZAMBDA_ID = 'recent-patients-report';
const CREATE_APPOINTMENT_ZAMBDA_ID = 'create-appointment';
const CREATE_PATIENT_ZAMBDA_ID = 'create-patient';
const CHECK_DUPLICATE_PATIENTS_ZAMBDA_ID = 'check-duplicate-patients';
const CANCEL_TELEMED_APPOINTMENT_ZAMBDA_ID = 'telemed-cancel-appointment';
const INVITE_PARTICIPANT_ZAMBDA_ID = 'video-chat-invites-create';
const CREATE_USER_ZAMBDA_ID = 'create-user';
const DELETE_USER_ZAMBDA_ID = 'delete-user';
const UPDATE_USER_ZAMBDA_ID = 'update-user';
const ASSIGN_PRACTITIONER_ZAMBDA_ID = 'assign-practitioner';
const UNASSIGN_PRACTITIONER_ZAMBDA_ID = 'unassign-practitioner';
const CHANGE_IN_PERSON_VISIT_STATUS_ZAMBDA_ID = 'change-in-person-visit-status';
const GET_USER_ZAMBDA_ID = 'get-user';
const USER_ACTIVATION_ZAMBDA_ID = 'user-activation';
const GET_CONVERSATION_ZAMBDA_ID = 'get-conversation';
const GET_EMPLOYEE_CHATS_ZAMBDA_ID = 'get-employee-chats';
const OPEN_EMPLOYEE_CHAT_ZAMBDA_ID = 'open-employee-chat';
const GET_SUPPORT_CHAT_ZAMBDA_ID = 'get-support-chat';
const REPLY_SUPPORT_CHAT_ZAMBDA_ID = 'reply-support-chat';
const MARK_SUPPORT_CHAT_READ_ZAMBDA_ID = 'mark-support-chat-read';
const GET_SCHEDULE_ZAMBDA_ID = 'get-schedule';
const CANCEL_APPOINTMENT_ZAMBDA_ID = 'cancel-appointment';
const GET_EMPLOYEES_ZAMBDA_ID = 'get-employees';
const GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID = 'get-patient-profile-photo-url';
const SAVE_PATIENT_FOLLOWUP_ZAMBDA_ID = 'save-followup-encounter';
const CREATE_LAB_ORDER_ZAMBDA_ID = 'create-lab-order';
const GET_LAB_ORDERS_ZAMBDA_ID = 'get-lab-orders';
const DELETE_LAB_ORDER_ZAMBDA_ID = 'delete-lab-order';
const UPDATE_LAB_ORDER_RESOURCES_ZAMBDA_ID = 'update-lab-order-resources';
const EHR_GET_SCHEDULE_ZAMBDA_ID = 'ehr-get-schedule';
const UPDATE_SCHEDULE_ZAMBDA_ID = 'update-schedule';
const LIST_SCHEDULE_OWNERS_ZAMBDA_ID = 'list-schedule-owners';
const LIST_PROVIDER_GROUPS_ZAMBDA_ID = 'list-provider-groups';
const CREATE_SCHEDULE_ZAMBDA_ID = 'create-schedule';
const CREATE_LOCATION_ZAMBDA_ID = 'create-location';
const GET_LOCATION_ZAMBDA_ID = 'get-location';
const LIST_ACTIVE_LOCATIONS_ZAMBDA_ID = 'list-active-locations';
const GET_PROVIDER_NOTIFICATIONS_ZAMBDA_ID = 'get-provider-notifications';
const MARK_PROVIDER_NOTIFICATIONS_READ_ZAMBDA_ID = 'mark-provider-notifications-read';
const UPDATE_PROVIDER_NOTIFICATION_SETTINGS_ZAMBDA_ID = 'update-provider-notification-settings';
const UPDATE_LOCATION_ZAMBDA_ID = 'update-location';
const TOGGLE_LOCATION_ACTIVE_ZAMBDA_ID = 'toggle-location-active';
const DELETE_LOCATION_ZAMBDA_ID = 'delete-location';
const TOGGLE_GROUP_ACTIVE_ZAMBDA_ID = 'toggle-group-active';
const TOGGLE_SCHEDULE_ACTIVE_ZAMBDA_ID = 'toggle-schedule-active';
const ADMIN_CREATE_GROUP_ZAMBDA_ID = 'admin-create-group';
const CREATE_SLOT_ZAMBDA_ID = 'create-slot';
const CREATE_IN_HOUSE_LAB_ORDER_ZAMBDA_ID = 'create-in-house-lab-order';
const GET_IN_HOUSE_ORDERS_ZAMBDA_ID = 'get-in-house-orders';
const COLLECT_IN_HOUSE_LAB_SPECIMEN = 'collect-in-house-lab-specimen';
const HANDLE_IN_HOUSE_LAB_RESULTS = 'handle-in-house-lab-results';
const DELETE_IN_HOUSE_LAB_ORDER = 'delete-in-house-lab-order';
const CREATE_IN_HOUSE_MEDICATION = 'create-in-house-medication';
const UPDATE_IN_HOUSE_MEDICATION = 'update-in-house-medication';
const GET_IN_HOUSE_MEDICATIONS = 'get-in-house-medications';
const RECEIVE_MEDICATION_SHIPMENT = 'receive-medication-shipment';
const LOOKUP_NDC = 'lookup-ndc';
const GET_MEDICATION_INVENTORY = 'get-medication-inventory';
const LIST_MEDICATION_INVENTORY = 'list-medication-inventory';
const ADJUST_MEDICATION_INVENTORY = 'adjust-medication-inventory';
const GET_EM_CODES = 'get-em-codes';
const CREATE_EM_CODE = 'create-em-code';
const UPDATE_EM_CODE = 'update-em-code';
const DELETE_EM_CODE = 'delete-em-code';
const UNLOCK_APPOINTMENT_ZAMBDA_ID = 'unlock-appointment';
const GET_NURSING_ORDERS_ZAMBDA_ID = 'get-nursing-orders';
const CREATE_NURSING_ORDER_ZAMBDA_ID = 'create-nursing-order';
const UPDATE_NURSING_ORDER = 'update-nursing-order';
const CREATE_DME_ORDER_ZAMBDA_ID = 'create-dme-order';
const GET_DME_ORDERS_ZAMBDA_ID = 'get-dme-orders';
const UPDATE_DME_ORDER_ZAMBDA_ID = 'update-dme-order';
const GET_DME_ORDER_PDF_ZAMBDA_ID = 'get-dme-order-pdf';
const SEND_DME_ORDER_FAX_ZAMBDA_ID = 'send-dme-order-fax';
const UPLOAD_AUDIO_RECORDING_ZAMBDA_ID = 'upload-audio-recording';
const CREATE_RESOURCES_FROM_AUDIO_RECORDING_ZAMBDA_ID = 'create-resources-from-audio-recording';
const GET_OR_CREATE_VISIT_LABEL_PDF_ZAMBDA_ID = 'get-or-create-visit-label-pdf';
const CREATE_DISCHARGE_SUMMARY = 'create-discharge-summary';
const MAKE_PATIENT_INSTRUCTIONS_PDF = 'make-patient-instructions-pdf';
const MAKE_PROGRESS_NOTE_PDF = 'make-progress-note-pdf';
const PAPERWORK_TO_PDF_ZAMBDA_ID = 'paperwork-to-pdf';
const VISIT_DETAILS_TO_PDF_ZAMBDA_ID = 'visit-details-to-pdf';
const PENDING_SUPERVISOR_APPROVAL_ZAMBDA_ID = 'pending-supervisor-approval';
const SEND_RECEIPT_BY_EMAIL_ZAMBDA_ID = 'send-receipt-by-email';
const BULK_UPDATE_INSURANCE_STATUS_ZAMBDA_ID = 'bulk-update-insurance-status';
const ROTATE_CARD_IMAGE_ZAMBDA_ID = 'rotate-card-image';
const ADMIN_GET_QUICK_PICKS_ZAMBDA_ID = 'admin-get-quick-picks';
const ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID = 'admin-create-quick-pick';
const ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID = 'admin-update-quick-pick';
const UPDATE_INVOICE_TASK_ZAMBDA_ID = 'update-invoice-task';
const GET_PATIENT_BALANCES_ZAMBDA_ID = 'get-patient-balances';
const ADMIN_CREATE_TEMPLATE_ZAMBDA_ID = 'admin-create-template';
const ADMIN_RENAME_TEMPLATE_ZAMBDA_ID = 'admin-rename-template';
const ADMIN_DELETE_TEMPLATE_ZAMBDA_ID = 'admin-delete-template';
const ADMIN_GET_TEMPLATE_DETAIL_ZAMBDA_ID = 'admin-get-template-detail';
const ADMIN_LIST_IN_HOUSE_LABS_ZAMBDA_ID = 'admin-list-in-house-labs';
const ADMIN_ADD_IN_HOUSE_LAB_ZAMBDA_ID = 'admin-add-in-house-lab';
const ADMIN_GET_IN_HOUSE_LAB_CONFIG_ZAMBDA_ID = 'admin-get-in-house-lab-config';
const ADMIN_UPDATE_IN_HOUSE_LAB_ZAMBDA_ID = 'admin-update-in-house-lab';
const ADMIN_LIST_SERVICE_CATEGORIES_ZAMBDA_ID = 'admin-list-service-categories';
const ADMIN_CREATE_SERVICE_CATEGORY_ZAMBDA_ID = 'admin-create-service-category';
const ADMIN_UPDATE_SERVICE_CATEGORY_ZAMBDA_ID = 'admin-update-service-category';
const ADMIN_DELETE_SERVICE_CATEGORY_ZAMBDA_ID = 'admin-delete-service-category';
const ADMIN_CREATE_PRACTITIONER_ROLE_ZAMBDA_ID = 'admin-create-practitioner-role';
const ADMIN_UPDATE_PRACTITIONER_ROLE_ZAMBDA_ID = 'admin-update-practitioner-role';
const ADMIN_SET_PRACTITIONER_ROLE_ACTIVE_ZAMBDA_ID = 'admin-set-practitioner-role-active';
const ADMIN_UPDATE_GROUP_ZAMBDA_ID = 'admin-update-group';
const GET_LABEL_PRINTING_CONFIG_ZAMBDA_ID = 'get-label-printing-config';
const ADMIN_UPDATE_LABEL_PRINTING_CONFIG_ZAMBDA_ID = 'admin-update-label-printing-config';
const GENERATE_LABEL_XML_ZAMBDA_ID = 'generate-label-xml';
const GET_SUPPORT_DIALOG_ZAMBDA_ID = 'get-support-dialog';
const GET_PUBLIC_LOCATION_SUPPORT_PHONES_ZAMBDA_ID = 'get-public-location-support-phones';
const ADMIN_UPDATE_SUPPORT_DIALOG_ZAMBDA_ID = 'admin-update-support-dialog';
const ADMIN_GET_LAB_SETS = 'admin-get-lab-sets';
const ADMIN_ADD_LAB_SET = 'admin-add-lab-set';
const ADMIN_UPDATE_LAB_SET_ZAMBDA_ID = 'admin-update-lab-set';
const CREATE_CUSTOM_FOLDER_ZAMBDA_ID = 'create-custom-folder';
const RENAME_CUSTOM_FOLDER_ZAMBDA_ID = 'rename-custom-folder';
const DELETE_CUSTOM_FOLDER_ZAMBDA_ID = 'delete-custom-folder';
const MANAGED_QUESTIONNAIRE_GET_ZAMBDA_ID = 'practice-managed-questionnaire-get';
const MANAGED_QUESTIONNAIRE_LIST_ZAMBDA_ID = 'practice-managed-questionnaire-list';
const MANAGED_QUESTIONNAIRE_UPDATE_ZAMBDA_ID = 'practice-managed-questionnaire-update';
const MANAGED_QUESTIONNAIRE_CREATE_ZAMBDA_ID = 'practice-managed-questionnaire-create';
const MANAGED_QUESTIONNAIRE_IMPORT_JSON_ZAMBDA_ID = 'practice-managed-questionnaire-import-json';
const PAPERWORK_FLOW_LIST_ZAMBDA_ID = 'paperwork-flow-list';
const PAPERWORK_FLOW_CREATE_ZAMBDA_ID = 'paperwork-flow-create';
const PAPERWORK_FLOW_UPDATE_ZAMBDA_ID = 'paperwork-flow-update';
const PAPERWORK_FLOW_DELETE_ZAMBDA_ID = 'paperwork-flow-delete';
const SEND_PATIENT_FORM = 'send-patient-form';
const GET_PATIENT_FORM_RESPONSES = 'get-patient-form-responses';
const FILE_INBOUND_FAX_ZAMBDA_ID = 'file-inbound-fax';
const DELETE_INBOUND_FAX_ZAMBDA_ID = 'delete-inbound-fax';

export const getUser = async (token: string): Promise<User> => {
  const oystehr = createClinicalOystehrClient(token);
  return oystehr.user.me();
};

const ERX_API_URL = import.meta.env.VITE_APP_ERX_API_URL ?? 'https://erx-api.zapehr.com';

/** The eRx service's messages Ottehr knows, in plain words for staff. */
const ERX_SERVICE_MESSAGES: [RegExp, string][] = [
  [/is not registered with Surescripts/i, 'You are not enrolled in Surescripts e-prescribing.'],
  [/must have an NPI identifier/i, 'Your profile has no NPI. Ask an administrator to add it.'],
  [/must have a first and last name/i, 'Your profile is missing a first or last name. Ask an administrator to add it.'],
  [/must have a status of active/i, 'This prescription is no longer active.'],
  [/^forbidden$/i, "You don't have permission to do this in e-prescribing."],
  [/must have a location/i, 'This visit has no location. Add one to the visit and try again.'],
  [/^MedicationRequest not found/i, "This prescription can't be found."],
  [/is not a renewal request/i, "This task isn't a refill request."],
  [/^Location not found/i, "This visit's location can't be found."],
  [/renewal request has expired/i, 'This refill request has expired. The pharmacy needs to send a new one.'],
  [/change request has expired/i, 'This change request has expired. The pharmacy needs to send a new one.'],
];

/** A record id in a message staff can't act on. */
const RECORD_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** An eRx service error for staff: its message, in plain words where it's one Ottehr knows, else `fallback`, which also
 * stands in for any other message naming a record id. The HTTP status and the message go to the console. */
const erxServiceError = (body: { message?: unknown } | undefined, status: number, fallback: string): Error => {
  console.error(`eRx service error (${status}): ${body?.message ?? 'no message'}`);
  const message = typeof body?.message === 'string' ? body.message : undefined;
  const known = message && ERX_SERVICE_MESSAGES.find(([pattern]) => pattern.test(message));
  return new Error(known ? known[1] : message && !RECORD_ID.test(message) ? message : fallback);
};

export const orderPrescription = async (
  token: string,
  parameters: OrderPrescriptionInput
): Promise<OrderPrescriptionOutput> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${ERX_API_URL}/v4/order-prescription`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
    body: JSON.stringify(parameters),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw erxServiceError(body, response.status, "The prescription couldn't be sent. Please try again.");
  }
  return body as OrderPrescriptionOutput;
};

export const cancelPrescription = async (
  token: string,
  parameters: CancelPrescriptionInput
): Promise<CancelPrescriptionOutput> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${ERX_API_URL}/v4/cancel-prescription`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
    body: JSON.stringify(parameters),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw erxServiceError(body, response.status, "The cancellation couldn't be sent. Please try again.");
  }
  return body as CancelPrescriptionOutput;
};

export const checkPractitionerEnrollment = async (
  token: string,
  practitionerId: string
): Promise<CheckPractitionerEnrollmentOutput> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${ERX_API_URL}/v4/practitioner/${practitionerId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
  });
  const body = await response.json().catch(() => undefined);
  // eRx v4 answers 403 to a role it gives no eRx access: that user isn't an enrolled prescriber.
  if (response.status === 403) return { registered: false };
  if (!response.ok) {
    throw new Error(body?.message ?? `Failed to check Surescripts registration (${response.status})`);
  }
  return body as CheckPractitionerEnrollmentOutput;
};

export const enrollPractitioner = async (
  token: string,
  practitionerId: string,
  locationId: string
): Promise<CheckPractitionerEnrollmentOutput> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${ERX_API_URL}/v4/practitioner/${practitionerId}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
    body: JSON.stringify({ locationId }),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw erxServiceError(body, response.status, 'An error occurred while enrolling in Surescripts. Please try again.');
  }
  return body as CheckPractitionerEnrollmentOutput;
};

/** The Surescripts directory's pharmacies that take new prescriptions, by the query's filters (at most 50, by name). */
export const searchPharmacyDirectory = async (
  token: string,
  query: ErxDirectoryQuery
): Promise<ErxDirectoryPharmacy[]> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const params = new URLSearchParams(
    Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]))
  );
  const response = await fetch(`${ERX_API_URL}/v4/pharmacy?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(body?.message ?? `Failed to search pharmacies (${response.status})`);
  }
  return (body as { data: ErxDirectoryPharmacy[] }).data;
};

/** Answers a pharmacy's refill or change request: approve (with any changes), deny or pending. */
const respondToRequest = async (
  token: string,
  path: 'renewal-response' | 'change-response',
  parameters: RenewalResponseInput | ChangeResponseInput,
  kind: 'refill' | 'change'
): Promise<RenewalResponseOutput> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${ERX_API_URL}/v4/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
    body: JSON.stringify(parameters),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw erxServiceError(
      body,
      response.status,
      `The answer to the ${kind} request couldn't be sent. Please try again.`
    );
  }
  return body as RenewalResponseOutput;
};

export const respondToRenewal = (token: string, parameters: RenewalResponseInput): Promise<RenewalResponseOutput> =>
  respondToRequest(token, 'renewal-response', parameters, 'refill');

export const respondToChange = (token: string, parameters: ChangeResponseInput): Promise<RenewalResponseOutput> =>
  respondToRequest(token, 'change-response', parameters, 'change');

/** Completes an eRx task (a refill request answered in its dialog). */
export const completeErxTask = async (oystehr: Oystehr, parameters: CompleteErxTaskInput): Promise<void> => {
  await oystehr.zambda.execute({ id: 'complete-erx-task', ...parameters });
};

/** Marks a prescribed medication active or inactive and/or saves its staff note; an empty note removes it. */
export const updateErxPrescription = async (
  oystehr: Oystehr,
  parameters: UpdateErxPrescriptionInput
): Promise<UpdateErxPrescriptionResponse> => {
  const response = await oystehr.zambda.execute({ id: 'update-erx-prescription', ...parameters });
  return chooseJson(response);
};

/** Loads or saves the visit's eRx order form saved for a provider to send; saving an empty form removes it. */
export const erxSavedForm = async (oystehr: Oystehr, parameters: ErxSavedFormInput): Promise<ErxSavedFormResponse> => {
  const response = await oystehr.zambda.execute({ id: 'erx-saved-form', ...parameters });
  return chooseJson(response);
};

/** The request a refill request task is about: the pharmacy's or the patient's, with its prescription and patient. */
export const getErxRequest = async (
  oystehr: Oystehr,
  parameters: GetErxRequestInput
): Promise<GetErxRequestResponse> => {
  const response = await oystehr.zambda.execute({ id: 'get-erx-request', ...parameters });
  return chooseJson(response);
};

const TERMINOLOGY_API_URL = import.meta.env.VITE_APP_TERMINOLOGY_API_URL ?? 'https://terminology-api.zapehr.com/v1';

export const searchMedications = async (token: string, query: string): Promise<MedicationSearchDrug[]> => {
  const projectId = import.meta.env.VITE_APP_PROJECT_ID;
  const response = await fetch(`${TERMINOLOGY_API_URL}/medication/search?${new URLSearchParams({ query })}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-zapehr-project-id': projectId,
    },
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new Error(body?.message ?? `Failed to search medications (${response.status})`);
  }
  // An order needs an NDC, so a strength without one can't be picked, and a drug with no such strength is left out.
  return (body as MedicationSearchResponse).medications
    .map(({ name, strengths }) => ({ name, strengths: strengths.filter(({ ndcs }) => ndcs.length > 0) }))
    .filter(({ strengths }) => strengths.length > 0);
};

if (!VITE_APP_IS_LOCAL) {
  throw new Error('VITE_APP_IS_LOCAL is not defined');
}

export const submitLabOrder = async (
  oystehr: Oystehr,
  parameters: SubmitLabOrderInput
): Promise<SubmitLabOrderOutput> => {
  try {
    if (SUBMIT_LAB_ORDER_ZAMBDA_ID == null) {
      throw new Error('submit external lab order zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: SUBMIT_LAB_ORDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const uploadAudioRecording = async (
  oystehr: Oystehr,
  parameters: CreateUploadAudioRecordingInput
): Promise<CreateUploadAudioRecordingOutput> => {
  try {
    if (UPLOAD_AUDIO_RECORDING_ZAMBDA_ID == null) {
      throw new Error('upload audio recording zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: UPLOAD_AUDIO_RECORDING_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createResourcesFromAudioRecording = async (
  oystehr: Oystehr,
  parameters: CreateResourcesFromAudioRecordingInput
): Promise<CreateResourcesFromAudioRecordingOutput> => {
  try {
    if (CREATE_RESOURCES_FROM_AUDIO_RECORDING_ZAMBDA_ID == null) {
      throw new Error('create resources from audio recording zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: CREATE_RESOURCES_FROM_AUDIO_RECORDING_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getOrCreateVisitLabel = async (oystehr: Oystehr, parameters: GetVisitLabelInput): Promise<LabelPdf[]> => {
  try {
    if (GET_OR_CREATE_VISIT_LABEL_PDF_ZAMBDA_ID == null) {
      throw new Error('get-or-create-visit-label-pdf environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_OR_CREATE_VISIT_LABEL_PDF_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.error(error);
    throw error;
  }
};

export const getAppointments = async (
  oystehr: Oystehr,
  parameters: GetAppointmentsZambdaInput
): Promise<GetAppointmentsZambdaOutput> => {
  try {
    if (GET_APPOINTMENTS_ZAMBDA_ID == null) {
      throw new Error('get appointments environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_APPOINTMENTS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const startAdHocReportGeneration = async (
  oystehr: Oystehr,
  parameters: GenerateAdHocReportInput
): Promise<StartAdHocReportResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GENERATE_ADHOC_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getAdHocReportGenerationStatus = async (
  oystehr: Oystehr,
  taskId: string
): Promise<AdHocGenerationStatus> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GENERATE_ADHOC_REPORT_ZAMBDA_ID,
      taskId,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const inferAdHocReportLayers = async (
  oystehr: Oystehr,
  parameters: InferAdHocLayersInput
): Promise<InferAdHocLayersOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: INFER_ADHOC_REPORT_LAYERS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const startAdHocReport = async (
  oystehr: Oystehr,
  parameters: StartAdHocReportInput,
  zambdaId: string = ADHOC_REPORT_ZAMBDA_ID
): Promise<StartAdHocReportResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: zambdaId,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getAdHocReportStatus = async (
  oystehr: Oystehr,
  taskId: string,
  zambdaId: string = ADHOC_REPORT_ZAMBDA_ID
): Promise<AdHocReportStatus> => {
  try {
    const response = await oystehr.zambda.execute({
      id: zambdaId,
      taskId,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const saveAdHocReport = async (
  oystehr: Oystehr,
  parameters: SaveAdHocReportInput
): Promise<SaveAdHocReportOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: SAVE_ADHOC_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const listAdHocReports = async (oystehr: Oystehr): Promise<ListAdHocReportsOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: LIST_ADHOC_REPORTS_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteAdHocReport = async (
  oystehr: Oystehr,
  parameters: DeleteAdHocReportInput
): Promise<DeleteAdHocReportOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: DELETE_ADHOC_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getEncountersReport = async (
  oystehr: Oystehr,
  parameters: IncompleteEncountersReportZambdaInput
): Promise<IncompleteEncountersReportZambdaOutput> => {
  try {
    if (ENCOUNTERS_REPORT_ZAMBDA_ID == null) {
      throw new Error('encounters report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: ENCOUNTERS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getMailedStatementsReport = async (
  oystehr: Oystehr,
  parameters: MailedStatementsReportZambdaInput
): Promise<MailedStatementsReportZambdaOutput> => {
  try {
    if (MAILED_STATEMENTS_REPORT_ZAMBDA_ID == null) {
      throw new Error('mailed statements report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: MAILED_STATEMENTS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const syncMailedStatementStatuses = async (
  oystehr: Oystehr,
  batchSize?: number
): Promise<SyncMailedStatementStatusesOutput> => {
  try {
    if (SYNC_MAILED_STATEMENT_STATUSES_ZAMBDA_ID == null) {
      throw new Error('sync mailed statement statuses environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: SYNC_MAILED_STATEMENT_STATUSES_ZAMBDA_ID,
      ...(batchSize != null && { batchSize }),
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const getAiAssistedEncountersReport = async (
  oystehr: Oystehr,
  parameters: AiAssistedEncountersReportZambdaInput
): Promise<AiAssistedEncountersReportZambdaOutput> => {
  try {
    if (AI_ASSISTED_ENCOUNTERS_REPORT_ZAMBDA_ID == null) {
      throw new Error('ai-assisted encounters report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: AI_ASSISTED_ENCOUNTERS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getDailyPaymentsReport = async (
  oystehr: Oystehr,
  parameters: DailyPaymentsReportZambdaInput
): Promise<DailyPaymentsReportZambdaOutput> => {
  try {
    if (DAILY_PAYMENTS_REPORT_ZAMBDA_ID == null) {
      throw new Error('daily payments report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: DAILY_PAYMENTS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getVisitsOverviewReport = async (
  oystehr: Oystehr,
  parameters: VisitsOverviewReportZambdaInput
): Promise<VisitsOverviewReportZambdaOutput> => {
  try {
    if (VISITS_OVERVIEW_REPORT_ZAMBDA_ID == null) {
      throw new Error('visits overview report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: VISITS_OVERVIEW_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getPracticeKpisReport = async (
  oystehr: Oystehr,
  parameters: PracticeKpisReportZambdaInput
): Promise<PracticeKpisReportZambdaOutput> => {
  try {
    if (PRACTICE_KPIS_REPORT_ZAMBDA_ID == null) {
      throw new Error('practice kpis report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: PRACTICE_KPIS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getRecentPatientsReport = async (
  oystehr: Oystehr,
  parameters: RecentPatientsReportZambdaInput
): Promise<RecentPatientsReportZambdaOutput> => {
  try {
    if (RECENT_PATIENTS_REPORT_ZAMBDA_ID == null) {
      throw new Error('recent patients report environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: RECENT_PATIENTS_REPORT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createAppointment = async (
  oystehr: Oystehr,
  parameters: CreateAppointmentInputParams
): Promise<CreateAppointmentResponse> => {
  try {
    if (CREATE_APPOINTMENT_ZAMBDA_ID == null) {
      throw new Error('create appointment environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: CREATE_APPOINTMENT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const checkDuplicatePatients = async (
  oystehr: Oystehr,
  parameters: CheckDuplicatePatientsInput
): Promise<CheckDuplicatePatientsResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CHECK_DUPLICATE_PATIENTS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createPatient = async (
  oystehr: Oystehr,
  parameters: CreatePatientInput
): Promise<CreatePatientResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_PATIENT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const saveFollowup = async (
  oystehr: Oystehr,
  parameters: SaveFollowupEncounterZambdaInput
): Promise<SaveFollowupEncounterZambdaOutput> => {
  try {
    if (SAVE_PATIENT_FOLLOWUP_ZAMBDA_ID == null) {
      throw new Error('save followup environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: SAVE_PATIENT_FOLLOWUP_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw new Error(JSON.stringify(error));
  }
};

export const saveFreeFormEncounter = async (
  oystehr: Oystehr,
  parameters: SaveFreeFormEncounterInput
): Promise<SaveFreeFormEncounterOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'save-free-form-encounter',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteFreeFormEncounter = async (
  oystehr: Oystehr,
  parameters: DeleteFreeFormEncounterInput
): Promise<DeleteFreeFormEncounterOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'delete-free-form-encounter',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const cancelTelemedAppointment = async (
  oystehr: Oystehr,
  parameters: CancelTelemedAppointmentZambdaInput
): Promise<CancelTelemedAppointmentZambdaOutput> => {
  try {
    if (CANCEL_TELEMED_APPOINTMENT_ZAMBDA_ID == null) {
      throw new Error('cancel appointment environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: CANCEL_TELEMED_APPOINTMENT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error, 'error');
    throw new Error(JSON.stringify(error));
  }
};

export const inviteParticipant = async (
  oystehr: Oystehr,
  parameters: InviteParticipantRequestParameters
): Promise<void> => {
  try {
    if (INVITE_PARTICIPANT_ZAMBDA_ID == null) {
      throw new Error('invite participant environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: INVITE_PARTICIPANT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error, 'Error occurred trying to invite participant');
    throw new Error(JSON.stringify(error));
  }
};

export const createUser = async (oystehr: Oystehr, parameters: CreateUserParams): Promise<CreateUserOutput> => {
  try {
    if (CREATE_USER_ZAMBDA_ID == null) {
      throw new Error('create user environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: CREATE_USER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const deleteUser = async (
  oystehr: Oystehr,
  parameters: DeleteUserZambdaInput
): Promise<DeleteUserZambdaOutput> => {
  try {
    if (DELETE_USER_ZAMBDA_ID == null) {
      throw new Error('delete-user environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: DELETE_USER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const updateUser = async (oystehr: Oystehr, parameters: UpdateUserParams): Promise<UpdateUserZambdaOutput> => {
  try {
    if (UPDATE_USER_ZAMBDA_ID == null) {
      throw new Error('update user environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: UPDATE_USER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const assignPractitioner = async (
  oystehr: Oystehr,
  parameters: AssignPractitionerInput
): Promise<AssignPractitionerResponse> => {
  try {
    if (ASSIGN_PRACTITIONER_ZAMBDA_ID == null) {
      throw new Error('assign practitioner environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: ASSIGN_PRACTITIONER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: any) {
    throw new Error(error.message);
  }
};

export const unassignPractitioner = async (
  oystehr: Oystehr,
  parameters: UnassignPractitionerZambdaInput
): Promise<UnassignPractitionerZambdaOutput> => {
  try {
    if (UNASSIGN_PRACTITIONER_ZAMBDA_ID == null) {
      throw new Error('unassign practitioner environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: UNASSIGN_PRACTITIONER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const changeInPersonVisitStatus = async (
  oystehr: Oystehr,
  parameters: ChangeInPersonVisitStatusInput
): Promise<ChangeInPersonVisitStatusResponse> => {
  try {
    if (CHANGE_IN_PERSON_VISIT_STATUS_ZAMBDA_ID == null) {
      throw new Error('change in person visit status environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: CHANGE_IN_PERSON_VISIT_STATUS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const getUserDetails = async (oystehr: Oystehr, parameters: GetUserParams): Promise<GetUserResponse> => {
  try {
    if (GET_USER_ZAMBDA_ID == null) {
      throw new Error('get user details environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_USER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const userActivation = async (
  oystehr: Oystehr,
  parameters: UserActivationZambdaInput
): Promise<UserActivationZambdaOutput> => {
  try {
    if (USER_ACTIVATION_ZAMBDA_ID == null) {
      throw new Error('user-activation environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: USER_ACTIVATION_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const getChatData = async (oystehr: Oystehr, parameters: GetChatDataInput): Promise<GetChatDataResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-chat-data',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getConversation = async (
  oystehr: Oystehr,
  parameters: GetConversationInput
): Promise<GetConversationZambdaOutput> => {
  try {
    if (GET_CONVERSATION_ZAMBDA_ID == null) {
      throw new Error('GET_CONVERSATION_ZAMBDA_ID environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_CONVERSATION_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const getEmployeeChats = async (oystehr: Oystehr): Promise<GetEmployeeChatsResponse> => {
  try {
    const response = await oystehr.zambda.execute({ id: GET_EMPLOYEE_CHATS_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const openEmployeeChat = async (
  oystehr: Oystehr,
  parameters: OpenEmployeeChatInput
): Promise<OpenEmployeeChatResponse> => {
  try {
    const response = await oystehr.zambda.execute({ id: OPEN_EMPLOYEE_CHAT_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const getSupportChat = async (oystehr: Oystehr, taskId: string): Promise<GetSupportChatResponse> => {
  try {
    const response = await oystehr.zambda.execute({ id: GET_SUPPORT_CHAT_ZAMBDA_ID, taskId });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const replySupportChat = async (
  oystehr: Oystehr,
  parameters: ReplySupportChatInput
): Promise<GetSupportChatResponse> => {
  try {
    const response = await oystehr.zambda.execute({ id: REPLY_SUPPORT_CHAT_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const markSupportChatRead = async (oystehr: Oystehr, parameters: MarkSupportChatReadInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({ id: MARK_SUPPORT_CHAT_READ_ZAMBDA_ID, ...parameters });
  } catch (error: unknown) {
    throw new Error(JSON.stringify(error));
  }
};

export const getLocations = async (
  oystehr: Oystehr,
  parameters: GetScheduleRequestParams
): Promise<GetScheduleResponse> => {
  try {
    if (GET_SCHEDULE_ZAMBDA_ID == null || VITE_APP_IS_LOCAL == null) {
      throw new Error('get location environment variable could not be loaded');
    }
    console.log(import.meta.env);
    const response = await oystehr.zambda.executePublic({
      id: GET_SCHEDULE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const cancelAppointment = async (
  oystehr: Oystehr,
  parameters: CancelAppointmentZambdaInput
): Promise<CancelAppointmentZambdaOutput> => {
  try {
    if (CANCEL_APPOINTMENT_ZAMBDA_ID == null) {
      throw new Error('cancel appointment environment variable could not be loaded');
    }

    const response = await oystehr.zambda.executePublic({
      id: CANCEL_APPOINTMENT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getEmployees = async (oystehr: Oystehr): Promise<GetEmployeesResponse> => {
  try {
    if (GET_EMPLOYEES_ZAMBDA_ID == null) {
      throw new Error('get employees environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_EMPLOYEES_ZAMBDA_ID,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const listScheduleOwners = async (
  params: ListScheduleOwnersParams,
  oystehr: Oystehr
): Promise<ListScheduleOwnersResponse> => {
  try {
    if (LIST_SCHEDULE_OWNERS_ZAMBDA_ID == null) {
      throw new Error('list-schedule-owners zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: LIST_SCHEDULE_OWNERS_ZAMBDA_ID,
      ...params,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const listProviderGroups = async (oystehr: Oystehr): Promise<ListProviderGroupsResponse> => {
  const response = await oystehr.zambda.execute({ id: LIST_PROVIDER_GROUPS_ZAMBDA_ID });
  return chooseJson(response);
};

export const getSchedule = async (params: GetScheduleParams, oystehr: Oystehr): Promise<ScheduleDTO> => {
  try {
    if (EHR_GET_SCHEDULE_ZAMBDA_ID == null) {
      throw new Error('ehr-get-schedule zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: EHR_GET_SCHEDULE_ZAMBDA_ID,
      ...params,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateSchedule = async (params: UpdateScheduleParams, oystehr: Oystehr): Promise<Schedule> => {
  try {
    if (UPDATE_SCHEDULE_ZAMBDA_ID == null) {
      throw new Error('update-schedule zambda environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: UPDATE_SCHEDULE_ZAMBDA_ID,
      ...params,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createSchedule = async (params: CreateScheduleParams, oystehr: Oystehr): Promise<Schedule> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_SCHEDULE_ZAMBDA_ID,
      ...params,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Pure Location CRUD (keyed by Location id, decoupled from Schedule) ──

export const createLocation = async (params: CreateLocationParams, oystehr: Oystehr): Promise<Location> => {
  const response = await oystehr.zambda.execute({ id: CREATE_LOCATION_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const getLocation = async (params: GetLocationParams, oystehr: Oystehr): Promise<GetLocationResponse> => {
  const response = await oystehr.zambda.execute({ id: GET_LOCATION_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const listActiveLocations = async (
  oystehr: Oystehr,
  parameters: ListActiveLocationsInput = {}
): Promise<ListActiveLocationsOutput> => {
  const response = await oystehr.zambda.execute({ id: LIST_ACTIVE_LOCATIONS_ZAMBDA_ID, ...parameters });
  return chooseJson(response);
};

/**
 * The signed-in practitioner's notification bell. Takes no parameters — the recipient is the caller's
 * token, which is also what scopes the read.
 */
export const getProviderNotifications = async (oystehr: Oystehr): Promise<GetProviderNotificationsOutput> => {
  const response = await oystehr.zambda.execute({ id: GET_PROVIDER_NOTIFICATIONS_ZAMBDA_ID });
  return chooseJson(response);
};

export const markProviderNotificationsRead = async (
  params: MarkProviderNotificationsReadInput,
  oystehr: Oystehr
): Promise<MarkProviderNotificationsReadOutput> => {
  const response = await oystehr.zambda.execute({ id: MARK_PROVIDER_NOTIFICATIONS_READ_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const updateProviderNotificationSettings = async (
  params: UpdateProviderNotificationSettingsInput,
  oystehr: Oystehr
): Promise<UpdateProviderNotificationSettingsOutput> => {
  const response = await oystehr.zambda.execute({ id: UPDATE_PROVIDER_NOTIFICATION_SETTINGS_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const updateLocation = async (params: UpdateLocationParams, oystehr: Oystehr): Promise<Location> => {
  const response = await oystehr.zambda.execute({ id: UPDATE_LOCATION_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const toggleLocationActive = async (
  params: ToggleLocationActiveParams,
  oystehr: Oystehr
): Promise<{ id: string; status: string }> => {
  const response = await oystehr.zambda.execute({ id: TOGGLE_LOCATION_ACTIVE_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const deleteLocation = async (
  params: DeleteLocationParams,
  oystehr: Oystehr
): Promise<DeleteLocationResponse> => {
  const response = await oystehr.zambda.execute({ id: DELETE_LOCATION_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const toggleGroupActive = async (
  params: ToggleGroupActiveParams,
  oystehr: Oystehr
): Promise<{ id: string; active: boolean }> => {
  const response = await oystehr.zambda.execute({ id: TOGGLE_GROUP_ACTIVE_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const toggleScheduleActive = async (
  params: ToggleScheduleActiveParams,
  oystehr: Oystehr
): Promise<{ id: string; active: boolean }> => {
  const response = await oystehr.zambda.execute({ id: TOGGLE_SCHEDULE_ACTIVE_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export const createProviderGroup = async (
  params: CreateProviderGroupParams,
  oystehr: Oystehr
): Promise<HealthcareService> => {
  const response = await oystehr.zambda.execute({ id: ADMIN_CREATE_GROUP_ZAMBDA_ID, ...params });
  return chooseJson(response);
};

export type UploadPatientProfilePhotoParameters = Omit<UploadPatientProfilePhotoInput, 'action'> & {
  patientPhotoFile: File;
};

export const uploadPatientProfilePhoto = async (
  oystehr: Oystehr,
  parameters: UploadPatientProfilePhotoParameters
): Promise<GetOrUploadPatientProfilePhotoZambdaResponse> => {
  try {
    if (GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID == null) {
      throw new Error('Could not find environment variable GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID');
    }

    const { patientPhotoFile, ...zambdaInput } = parameters;

    const urlSigningResponse = await oystehr.zambda.execute({
      id: GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID,
      ...zambdaInput,
      action: 'upload',
    });

    const { presignedImageUrl } = chooseJson(urlSigningResponse);

    const uploadResponse = await fetch(presignedImageUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': patientPhotoFile.type,
      },
      body: patientPhotoFile,
    });

    if (!uploadResponse.ok) {
      throw new Error('Failed to upload file');
    }

    return chooseJson(urlSigningResponse);
  } catch (error: unknown) {
    console.error(error);
    throw error;
  }
};

export type GetPatientProfilePhotoParameters = Omit<DownloadPatientProfilePhotoInput, 'action'>;

export const getSignedPatientProfilePhotoUrl = async (
  oystehr: Oystehr,
  parameters: GetPatientProfilePhotoParameters
): Promise<GetOrUploadPatientProfilePhotoZambdaResponse> => {
  try {
    if (GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID == null) {
      throw new Error('Could not find environment variable GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID');
    }

    const urlSigningResponse = await oystehr.zambda.execute({
      id: GET_PATIENT_PROFILE_PHOTO_URL_ZAMBDA_ID,
      ...parameters,
      action: 'download',
    });

    return chooseJson(urlSigningResponse);
  } catch (error: unknown) {
    console.error(error);
    throw error;
  }
};

export const createExternalLabOrder = async (
  oystehr: Oystehr,
  parameters: CreateLabOrderParameters
): Promise<CreateLabOrderZambdaOutput> => {
  try {
    if (CREATE_LAB_ORDER_ZAMBDA_ID == null) {
      throw new Error('create external lab order environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: CREATE_LAB_ORDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getExternalLabOrders = async <RequestParameters extends GetLabOrdersParameters>(
  oystehr: Oystehr,
  parameters: RequestParameters
): Promise<PaginatedResponse<RequestParameters>> => {
  try {
    if (GET_LAB_ORDERS_ZAMBDA_ID == null) {
      throw new Error('get external lab orders zambda environment variable could not be loaded');
    }
    const { searchBy } = parameters;
    if (!searchBy) {
      throw new Error(
        `Missing one of the required parameters (serviceRequestId | encounterId | patientId): ${JSON.stringify(
          parameters
        )}`
      );
    }
    const response = await oystehr.zambda.execute({
      id: GET_LAB_ORDERS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteLabOrder = async (
  oystehr: Oystehr,
  parameters: DeleteLabOrderZambdaInput
): Promise<DeleteLabOrderZambdaOutput> => {
  try {
    if (DELETE_LAB_ORDER_ZAMBDA_ID == null) {
      throw new Error('delete lab order zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: DELETE_LAB_ORDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateLabOrderResources = async (
  oystehr: Oystehr,
  parameters: UpdateLabOrderResourcesInput
): Promise<any> => {
  try {
    if (UPDATE_LAB_ORDER_RESOURCES_ZAMBDA_ID == null) {
      throw new Error('update lab order resources zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: UPDATE_LAB_ORDER_RESOURCES_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createRadiologyOrder = async (
  oystehr: Oystehr,
  parameters: CreateRadiologyZambdaOrderInput
): Promise<CreateRadiologyZambdaOrderOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-create-order',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const cancelRadiologyOrder = async (
  oystehr: Oystehr,
  parameters: CancelRadiologyOrderZambdaInput
): Promise<CancelRadiologyOrderZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-cancel-order',
      ...parameters,
    });
    return response ? chooseJson(response) : {};
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const radiologyLaunchViewer = async (
  oystehr: Oystehr,
  parameters: RadiologyLaunchViewerZambdaInput
): Promise<RadiologyLaunchViewerZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-launch-viewer',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const savePreliminaryReport = async (
  oystehr: Oystehr,
  parameters: SavePreliminaryRadiologyReportZambdaInput
): Promise<SaveRadiologyReportZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-save-preliminary-report',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const saveFinalReport = async (
  oystehr: Oystehr,
  parameters: SaveRadiologyReportZambdaInput
): Promise<SaveRadiologyReportZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-save-final-report',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateRadiologyReport = async (
  oystehr: Oystehr,
  parameters: UpdateRadiologyReportZambdaInput
): Promise<UpdateRadiologyReportZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-update-report',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const sendForFinalRead = async (
  oystehr: Oystehr,
  parameters: SendForFinalReadZambdaInput
): Promise<SendForFinalReadZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-send-for-final-read',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateRadiologyOrder = async (
  oystehr: Oystehr,
  parameters: UpdateRadiologyOrderZambdaInput
): Promise<UpdateRadiologyOrderZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-update-order',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getRadiologyOrderPdf = async (
  oystehr: Oystehr,
  parameters: GetRadiologyOrderPdfZambdaInput
): Promise<GetRadiologyOrderPdfZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-get-order-pdf',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const sendRadiologyOrderFax = async (
  oystehr: Oystehr,
  parameters: SendRadiologyOrderFaxZambdaInput
): Promise<SendRadiologyOrderFaxZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-send-fax',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const listRadiologyResults = async (
  oystehr: Oystehr,
  parameters: ListRadiologyResultsZambdaInput
): Promise<ListRadiologyResultsZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-list-results',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteRadiologyResult = async (
  oystehr: Oystehr,
  parameters: DeleteRadiologyResultZambdaInput
): Promise<DeleteRadiologyResultZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-delete-result',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const uploadRadiologyResult = async (
  oystehr: Oystehr,
  parameters: UploadRadiologyResultZambdaInput
): Promise<UploadRadiologyResultZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'radiology-upload-result',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getRadiologyOrders = async (
  oystehr: Oystehr,
  parameters: GetRadiologyOrderListZambdaInput
): Promise<GetRadiologyOrderListZambdaOutput> => {
  try {
    const searchBy = parameters.encounterIds || parameters.patientId || parameters.serviceRequestId;
    if (!searchBy) {
      throw new Error(
        `Missing one of the required parameters (serviceRequestId | encounterId | patientId): ${JSON.stringify(
          parameters
        )}`
      );
    }
    const response = await oystehr.zambda.execute({
      id: 'radiology-order-list',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createSlot = async (input: CreateSlotParams, oystehr: Oystehr): Promise<Slot> => {
  try {
    const response = await oystehr.zambda.executePublic({ id: CREATE_SLOT_ZAMBDA_ID, ...input });
    const jsonToUse = chooseJson(response);
    return jsonToUse;
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const createInHouseLabOrder = async (
  oystehr: Oystehr,
  parameters: CreateInHouseLabOrderParameters
): Promise<CreateInHouseLabOrderResponse> => {
  try {
    if (CREATE_IN_HOUSE_LAB_ORDER_ZAMBDA_ID == null) {
      throw new Error('create in house lab order zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: CREATE_IN_HOUSE_LAB_ORDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getInHouseOrders = async <RequestParameters extends GetInHouseOrdersParameters>(
  oystehr: Oystehr,
  parameters: RequestParameters
): Promise<InHouseGetOrdersResponseDTO<RequestParameters>> => {
  try {
    if (GET_IN_HOUSE_ORDERS_ZAMBDA_ID == null) {
      throw new Error('get in house orders zambda environment variable could not be loaded');
    }
    const { searchBy } = parameters;
    if (!searchBy) {
      throw new Error(
        `Missing one of the required parameters (serviceRequestId | encounterId | patientId): ${JSON.stringify(
          parameters
        )}`
      );
    }
    const response = await oystehr.zambda.execute({
      id: GET_IN_HOUSE_ORDERS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const collectInHouseLabSpecimen = async (
  oystehr: Oystehr,
  parameters: CollectInHouseLabSpecimenParameters
): Promise<CollectInHouseLabSpecimenZambdaOutput> => {
  try {
    if (COLLECT_IN_HOUSE_LAB_SPECIMEN == null) {
      throw new Error('collect in house lab specimen zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: COLLECT_IN_HOUSE_LAB_SPECIMEN,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const handleInHouseLabResults = async (
  oystehr: Oystehr,
  parameters: HandleInHouseLabResultsParameters
): Promise<HandleInHouseLabResultsZambdaOutput> => {
  try {
    if (HANDLE_IN_HOUSE_LAB_RESULTS == null) {
      throw new Error('handle in house lab results zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: HANDLE_IN_HOUSE_LAB_RESULTS,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteInHouseLabOrder = async (
  oystehr: Oystehr,
  parameters: DeleteInHouseLabOrderParameters
): Promise<DeleteInHouseLabOrderZambdaOutput> => {
  try {
    if (DELETE_IN_HOUSE_LAB_ORDER == null) {
      throw new Error('delete in house lab order zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: DELETE_IN_HOUSE_LAB_ORDER,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createInHouseMedication = async (
  oystehr: Oystehr,
  parameters: CreateInHouseMedicationInput | CreateCatalogVaccineInput
): Promise<Medication> => {
  try {
    if (CREATE_IN_HOUSE_MEDICATION == null) {
      throw new Error('create in house medication zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: CREATE_IN_HOUSE_MEDICATION,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updateInHouseMedication = async (
  oystehr: Oystehr,
  parameters: UpdateInHouseMedicationInput
): Promise<Medication> => {
  try {
    if (UPDATE_IN_HOUSE_MEDICATION == null) {
      throw new Error('update in house medication zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: UPDATE_IN_HOUSE_MEDICATION,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getInHouseMedications = async (oystehr: Oystehr): Promise<Medication[]> => {
  try {
    if (GET_IN_HOUSE_MEDICATIONS == null) {
      throw new Error('get in house medications zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: GET_IN_HOUSE_MEDICATIONS,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const receiveMedicationShipment = async (
  oystehr: Oystehr,
  parameters: ReceiveMedicationShipmentInput
): Promise<ReceiveMedicationShipmentResponse> => {
  const response = await oystehr.zambda.execute({ id: RECEIVE_MEDICATION_SHIPMENT, ...parameters });
  return chooseJson(response);
};

export const lookupNdc = async (oystehr: Oystehr, parameters: LookupNdcInput): Promise<LookupNdcResponse> => {
  const response = await oystehr.zambda.execute({ id: LOOKUP_NDC, ...parameters });
  return chooseJson(response);
};

export const getMedicationInventory = async (
  oystehr: Oystehr,
  parameters: GetMedicationInventoryInput
): Promise<GetMedicationInventoryResponse> => {
  const response = await oystehr.zambda.execute({ id: GET_MEDICATION_INVENTORY, ...parameters });
  return chooseJson(response);
};

export const listMedicationInventory = async (
  oystehr: Oystehr,
  parameters: ListMedicationInventoryInput
): Promise<ListMedicationInventoryResponse> => {
  const response = await oystehr.zambda.execute({ id: LIST_MEDICATION_INVENTORY, ...parameters });
  return chooseJson(response);
};

export const adjustMedicationInventory = async (
  oystehr: Oystehr,
  parameters: AdjustMedicationInventoryInput
): Promise<AdjustMedicationInventoryResponse> => {
  const response = await oystehr.zambda.execute({ id: ADJUST_MEDICATION_INVENTORY, ...parameters });
  return chooseJson(response);
};

export const getEmCodes = async (oystehr: Oystehr): Promise<EmCodeOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: GET_EM_CODES });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createEmCode = async (oystehr: Oystehr, parameters: CreateEmCodeInput): Promise<EmCodeOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_EM_CODE,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateEmCode = async (oystehr: Oystehr, parameters: UpdateEmCodeInput): Promise<EmCodeOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: UPDATE_EM_CODE,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteEmCode = async (oystehr: Oystehr, parameters: DeleteEmCodeInput): Promise<EmCodeOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: DELETE_EM_CODE,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getNursingOrders = async (oystehr: Oystehr, parameters: GetNursingOrdersInput): Promise<any> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GET_NURSING_ORDERS_ZAMBDA_ID,
      ...parameters,
    });

    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createNursingOrder = async (oystehr: Oystehr, parameters: CreateNursingOrderInput): Promise<any> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_NURSING_ORDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateNursingOrder = async (oystehr: Oystehr, parameters: UpdateNursingOrderInput): Promise<any> => {
  try {
    const response = await oystehr.zambda.execute({
      id: UPDATE_NURSING_ORDER,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

const executeDmeZambda = async <T>(oystehr: Oystehr, id: string, parameters: object): Promise<T> => {
  try {
    const response = await oystehr.zambda.execute({ id, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createDmeOrder = (oystehr: Oystehr, parameters: CreateDmeOrderInput): Promise<CreateDmeOrderResponse> =>
  executeDmeZambda(oystehr, CREATE_DME_ORDER_ZAMBDA_ID, parameters);

export const getDmeOrders = (oystehr: Oystehr, parameters: GetDmeOrdersInput): Promise<GetDmeOrdersResponse> =>
  executeDmeZambda(oystehr, GET_DME_ORDERS_ZAMBDA_ID, parameters);

export const updateDmeOrder = (oystehr: Oystehr, parameters: UpdateDmeOrderInput): Promise<UpdateDmeOrderResponse> =>
  executeDmeZambda(oystehr, UPDATE_DME_ORDER_ZAMBDA_ID, parameters);

export const getDmeOrderPdf = (oystehr: Oystehr, parameters: GetDmeOrderPdfInput): Promise<GetDmeOrderPdfResponse> =>
  executeDmeZambda(oystehr, GET_DME_ORDER_PDF_ZAMBDA_ID, parameters);

export const sendDmeOrderFax = (oystehr: Oystehr, parameters: SendDmeOrderFaxInput): Promise<SendDmeOrderFaxResponse> =>
  executeDmeZambda(oystehr, SEND_DME_ORDER_FAX_ZAMBDA_ID, parameters);

export const createDischargeSummary = async (
  oystehr: Oystehr,
  parameters: CreateDischargeSummaryInput
): Promise<CreateDischargeSummaryResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_DISCHARGE_SUMMARY,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const makePatientInstructionsPdf = async (
  oystehr: Oystehr,
  parameters: PrintablePdfZambdaInput
): Promise<PrintablePdfZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MAKE_PATIENT_INSTRUCTIONS_PDF,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const makeProgressNotePdf = async (
  oystehr: Oystehr,
  parameters: PrintablePdfZambdaInput
): Promise<PrintablePdfZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MAKE_PROGRESS_NOTE_PDF,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const generatePaperworkPdf = async (
  oystehr: Oystehr,
  parameters: PaperworkToPDFInput
): Promise<{ documentReference: string }> => {
  try {
    const response = await oystehr.zambda.execute({
      id: PAPERWORK_TO_PDF_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getOrCreateVisitDetailsPdf = async (
  oystehr: Oystehr,
  parameters: GetVisitDetailsPDFInput
): Promise<{ documentReference: string }> => {
  try {
    const response = await oystehr.zambda.execute({
      id: VISIT_DETAILS_TO_PDF_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const listTemplates = async (
  oystehr: Oystehr,
  parameters: ListTemplatesZambdaInput
): Promise<ListTemplatesZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'list-templates',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const applyTemplate = async (
  oystehr: Oystehr,
  parameters: ApplyTemplateZambdaInput
): Promise<ApplyTemplateZambdaOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'apply-template',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deletePatientDocument = async (
  oystehr: Oystehr,
  parameters: DeletePatientDocumentInput
): Promise<DeletePatientDocumentOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'delete-patient-document',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

const GET_PATIENT_MEDICAL_RECORD_ZAMBDA_ID = 'get-patient-medical-record';

export const startMedicalRecordExport = async (
  oystehr: Oystehr,
  parameters: StartMedicalRecordExportInput
): Promise<GetPatientMedicalRecordOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GET_PATIENT_MEDICAL_RECORD_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getMedicalRecordExportStatus = async (
  oystehr: Oystehr,
  parameters: GetMedicalRecordExportStatusInput
): Promise<GetPatientMedicalRecordOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GET_PATIENT_MEDICAL_RECORD_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getMedicalRecordDateSpan = async (
  oystehr: Oystehr,
  parameters: Omit<GetMedicalRecordDateSpanInput, 'dateSpan'>
): Promise<MedicalRecordDateSpan> => {
  try {
    const response = await oystehr.zambda.execute({
      id: GET_PATIENT_MEDICAL_RECORD_ZAMBDA_ID,
      ...parameters,
      dateSpan: true,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const uploadPatientConditionPhoto = async (
  oystehr: Oystehr,
  parameters: UploadPatientConditionPhotoInput
): Promise<UploadPatientConditionPhotoOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'upload-patient-condition-photo',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const uploadDotVisionDocument = async (
  oystehr: Oystehr,
  parameters: UploadDotVisionDocumentInput
): Promise<UploadDotVisionDocumentOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'upload-dot-vision-document',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const pendingSupervisorApproval = async (
  oystehr: Oystehr,
  parameters: PendingSupervisorApprovalInput
): Promise<any> => {
  try {
    const response = await oystehr.zambda.execute({
      id: PENDING_SUPERVISOR_APPROVAL_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const unlockAppointment = async (
  oystehr: Oystehr,
  parameters: { appointmentId?: string; encounterId?: string }
): Promise<{ message: string }> => {
  try {
    if (UNLOCK_APPOINTMENT_ZAMBDA_ID == null) {
      throw new Error('unlock appointment zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: UNLOCK_APPOINTMENT_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const sendReceiptByEmail = async (
  oystehr: Oystehr,
  parameters: SendReceiptByEmailZambdaInput
): Promise<SendReceiptByEmailZambdaOutput> => {
  try {
    if (SEND_RECEIPT_BY_EMAIL_ZAMBDA_ID == null) {
      throw new Error('send receipt by email zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: SEND_RECEIPT_BY_EMAIL_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getPatientVisitFiles = async (
  oystehr: Oystehr,
  parameters: { appointmentId: string }
): Promise<VisitDocuments> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-visit-files',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getPatientVisitDetails = async (
  oystehr: Oystehr,
  parameters: { appointmentId: string }
): Promise<EHRVisitDetails> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'ehr-get-visit-details',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getVisitFaxHistory = async (
  oystehr: Oystehr,
  parameters: GetVisitFaxHistoryInput
): Promise<GetVisitFaxHistoryOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-visit-fax-history',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getActionLogs = async (oystehr: Oystehr, parameters: GetActionLogsInput): Promise<GetActionLogsOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-action-logs',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const retryActionLog = async (
  oystehr: Oystehr,
  parameters: RetryActionLogInput
): Promise<RetryActionLogOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'retry-action-log', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const revokeActionLog = async (
  oystehr: Oystehr,
  parameters: RevokeActionLogInput
): Promise<RevokeActionLogOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'revoke-action-log', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const updatePatientVisitDetails = async (
  oystehr: Oystehr,
  parameters: UpdateVisitDetailsInput
): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'ehr-update-visit-details',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const convertVisitToFollowUp = async (
  oystehr: Oystehr,
  parameters: ConvertVisitToFollowUpInput
): Promise<ConvertVisitToFollowUpResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'convert-visit-to-follow-up',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const updateVisitFiles = async (
  oystehr: Oystehr,
  parameters: UpdateVisitFilesInput
): Promise<UpdateVisitFilesOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'update-visit-files',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const extractInsuranceCard = async (
  oystehr: Oystehr,
  parameters: ExtractCardInput
): Promise<ExtractCardResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'extract-insurance-card',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const extractPhotoId = async (oystehr: Oystehr, parameters: ExtractCardInput): Promise<ExtractCardResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'extract-photo-id',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteVisitFiles = async (oystehr: Oystehr, parameters: DeleteVisitFilesInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'delete-visit-files',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateVisitForm = async (oystehr: Oystehr, parameters: UpdateVisitFormInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'update-visit-form',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const deleteVisitForm = async (oystehr: Oystehr, parameters: DeleteVisitFormInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'delete-visit-form',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const bulkUpdateInsuranceStatus = async (
  oystehr: Oystehr,
  parameters: BulkUpdateInsuranceStatusInput
): Promise<BulkUpdateInsuranceStatusResponse> => {
  try {
    if (BULK_UPDATE_INSURANCE_STATUS_ZAMBDA_ID == null) {
      throw new Error('bulk update insurance status zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: BULK_UPDATE_INSURANCE_STATUS_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const rotateCardImage = async (
  oystehr: Oystehr,
  parameters: RotateCardImageInput
): Promise<RotateCardImageResponse> => {
  try {
    if (ROTATE_CARD_IMAGE_ZAMBDA_ID == null) {
      throw new Error('rotate insurance card image zambda environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ROTATE_CARD_IMAGE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

const getPresignedFileURL = async (
  params: GetPresignedFileURLInput,
  oystehr: Oystehr
): Promise<PresignUploadUrlResponse> => {
  try {
    const { appointmentID, fileType, fileFormat } = params;

    const response = await oystehr.zambda.executePublic({
      id: 'get-presigned-file-url',
      appointmentID,
      fileType,
      fileFormat,
    });
    const jsonToUse = chooseJson(response);
    return jsonToUse;
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

interface CreateZ3ObjectParams {
  appointmentID: string;
  fileType: GetPresignedFileURLInput['fileType'];
  fileFormat: GetPresignedFileURLInput['fileFormat'];
  file: File;
}

export const createZ3Object = async (input: CreateZ3ObjectParams, oystehr: Oystehr): Promise<string> => {
  const { appointmentID, fileType, fileFormat, file } = input;
  try {
    const presignedURLRequest = await getPresignedFileURL(
      {
        appointmentID,
        fileType,
        fileFormat,
      },
      oystehr
    );

    const uploadResponse = await fetch(presignedURLRequest.presignedURL, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type,
      },
      body: file,
    });

    if (!uploadResponse.ok) {
      throw new Error('Failed to upload file');
    }

    return presignedURLRequest.z3URL;
  } catch (error: unknown) {
    throw apiErrorToThrow(error);
  }
};

export const updateInvoiceTask = async (oystehr: Oystehr, parameters: UpdateInvoiceTaskZambdaInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: UPDATE_INVOICE_TASK_ZAMBDA_ID,
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getPatientBalances = async (
  oystehr: Oystehr,
  parameters: GetPatientBalancesZambdaInput
): Promise<GetPatientBalancesZambdaOutput> => {
  try {
    if (GET_PATIENT_BALANCES_ZAMBDA_ID == null) {
      throw new Error('get patient balances environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: GET_PATIENT_BALANCES_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getPatientLoginPhoneNumbers = async (
  oystehr: Oystehr,
  parameters: GetPatientLoginPhoneNumbersInput
): Promise<GetPatientLoginPhoneNumbersOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-login-phone-numbers',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updatePatientLoginPhoneNumbers = async (
  oystehr: Oystehr,
  parameters: UpdatePatientLoginPhoneNumbersInput
): Promise<void> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'update-login-phone-numbers',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminListInHouseLabs = async (oystehr: Oystehr): Promise<AdminListInHouseLabsOutput> => {
  try {
    if (ADMIN_LIST_IN_HOUSE_LABS_ZAMBDA_ID == null) {
      throw new Error('admin list in house labs environment variable could not be loaded');
    }

    const response = await oystehr.zambda.execute({
      id: ADMIN_LIST_IN_HOUSE_LABS_ZAMBDA_ID,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminAddInHouseLab = async (
  oystehr: Oystehr,
  parameters: AdminAddInHouseLabInput
): Promise<AdminAddInHouseLabOutput> => {
  try {
    if (ADMIN_ADD_IN_HOUSE_LAB_ZAMBDA_ID == null) {
      throw new Error('admin add in house labs environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_ADD_IN_HOUSE_LAB_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminGetInHouseLabConfig = async (
  oystehr: Oystehr,
  parameters: AdminGetInHouseLabConfigInput
): Promise<AdminInHouseLabConfigOutput> => {
  try {
    if (ADMIN_GET_IN_HOUSE_LAB_CONFIG_ZAMBDA_ID == null) {
      throw new Error('admin get in house lab config environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_IN_HOUSE_LAB_CONFIG_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateInHouseLab = async (
  oystehr: Oystehr,
  parameters: AdminUpdateInHouseLabInput
): Promise<AdminInHouseLabConfigOutput> => {
  try {
    if (ADMIN_UPDATE_IN_HOUSE_LAB_ZAMBDA_ID == null) {
      throw new Error('admin update in house labs environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_IN_HOUSE_LAB_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export function adminGetLabSets(oystehr: Oystehr): Promise<AdminGetLabSetListOutput>;

export function adminGetLabSets(
  oystehr: Oystehr,
  parameters: AdminGetLabSetDetailInput
): Promise<AdminGetLabSetDetailOutput>;

export async function adminGetLabSets(
  oystehr: Oystehr,
  parameters?: AdminGetLabSetDetailInput
): Promise<AdminGetLabSetListOutput | AdminGetLabSetDetailOutput> {
  try {
    if (ADMIN_GET_LAB_SETS == null) {
      throw new Error('admin get lab sets environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_LAB_SETS,
      ...(parameters ?? {}),
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
}

export const adminAddLabSet = async (
  oystehr: Oystehr,
  parameters: AdminAddLabSetInput
): Promise<AdminAddLabSetOutput> => {
  try {
    if (ADMIN_ADD_LAB_SET == null) {
      throw new Error('admin add lab set environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_ADD_LAB_SET,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateLabSet = async (oystehr: Oystehr, parameters: AdminUpdateLabSetInput): Promise<void> => {
  try {
    if (ADMIN_UPDATE_LAB_SET_ZAMBDA_ID == null) {
      throw new Error('admin update lab set environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_LAB_SET_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getLabelPrintingConfig = async (
  oystehr: Oystehr,
  parameters: GetLabelPrintingConfigInput
): Promise<GetLabelPrintingConfigOutput> => {
  try {
    if (GET_LABEL_PRINTING_CONFIG_ZAMBDA_ID == null) {
      throw new Error('get label printing config environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: GET_LABEL_PRINTING_CONFIG_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateLabelPrintingConfig = async (
  oystehr: Oystehr,
  parameters: AdminUpdatePrintingConfigInput
): Promise<void> => {
  try {
    if (ADMIN_UPDATE_LABEL_PRINTING_CONFIG_ZAMBDA_ID == null) {
      throw new Error('admin update label printing config environment variable could not be loaded');
    }
    await oystehr.zambda.execute({
      id: ADMIN_UPDATE_LABEL_PRINTING_CONFIG_ZAMBDA_ID,
      ...parameters,
    });
    return;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getSupportDialog = async (oystehr: Oystehr): Promise<GetSupportDialogOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: GET_SUPPORT_DIALOG_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getProgressNoteConfig = async (
  oystehr: Oystehr,
  parameters?: GetProgressNoteConfigInput
): Promise<GetProgressNoteConfigOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-progress-note-config',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateProgressNoteConfig = async (
  oystehr: Oystehr,
  parameters: UpdateProgressNoteConfigInput
): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'admin-update-progress-note-config',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getEligibilityConfig = async (oystehr: Oystehr): Promise<GetEligibilityConfigOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'get-eligibility-config' });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateEligibilityConfig = async (
  oystehr: Oystehr,
  parameters: UpdateEligibilityConfigInput
): Promise<void> => {
  try {
    await oystehr.zambda.execute({ id: 'admin-update-eligibility-config', ...parameters });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getVitalsAlertConfig = async (
  oystehr: Oystehr,
  parameters?: GetVitalsAlertConfigInput
): Promise<GetVitalsAlertConfigOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'get-vitals-alert-config',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateVitalsAlertConfig = async (
  oystehr: Oystehr,
  parameters: UpdateVitalsAlertConfigInput
): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: 'admin-update-vitals-alert-config',
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getPublicLocationSupportPhones = async (oystehr: Oystehr): Promise<GetLocationSupportPhonesOutput> => {
  try {
    const response = await oystehr.zambda.executePublic({ id: GET_PUBLIC_LOCATION_SUPPORT_PHONES_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const adminUpdateSupportDialog = async (
  oystehr: Oystehr,
  parameters: AdminUpdateSupportDialogInput
): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: ADMIN_UPDATE_SUPPORT_DIALOG_ZAMBDA_ID,
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const generateLabelXml = async (
  oystehr: Oystehr,
  parameters: OnDemandLabelXmlRequestInput
): Promise<OnDemandLabelXmlRequestOutput> => {
  try {
    if (GENERATE_LABEL_XML_ZAMBDA_ID == null) {
      throw new Error('generate label xml environment variable could not be loaded');
    }
    const response = await oystehr.zambda.execute({
      id: GENERATE_LABEL_XML_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// ── Legacy Records ─────────────────────────────────────────────────────────────

export const searchLegacyRecords = async (
  oystehr: Oystehr,
  parameters: SearchLegacyRecordsInput
): Promise<SearchLegacyRecordsOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'ehr-search-legacy-records',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const createTemplate = async (
  oystehr: Oystehr,
  parameters: AdminCreateTemplateInput
): Promise<AdminCreateTemplateOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_TEMPLATE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as AdminCreateTemplateOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getDmeQuickPicks = async (oystehr: Oystehr): Promise<GetDmeQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({ id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID, category: 'dme-quick-pick' });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createDmeQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateDmeQuickPickInput
): Promise<CreateDmeQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'dme-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateDmeQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<DmeQuickPickData, 'id'>
): Promise<UpdateDmeQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'dme-quick-pick',
      quickPickId,
      quickPick,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getProcedureQuickPicks = async (oystehr: Oystehr): Promise<GetProcedureQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'procedure-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createProcedureQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateProcedureQuickPickInput
): Promise<CreateProcedureQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'procedure-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export interface FileInboundFaxInput {
  taskId: string;
  communicationId: string;
  patientId: string;
  /**
   * A real folder `List` id, or the `synthetic:${internalName}` sentinel for a folder the patient
   * has no List for yet. The zambda resolves (and lazily creates) the latter.
   */
  folderId: string;
  internalName?: string;
  documentName: string;
  referralId?: string;
  encounterId?: string;
  reviewTaskAssignee?: { id: string; name: string };
  // Note: the fax PDF url is intentionally not sent; the zambda reads the authoritative
  // url from the verified inbound-fax Task's stored input.
}

export interface FileInboundFaxOutput {
  documentRefId: string;
  folderId: string;
}

export const fileInboundFax = async (
  oystehr: Oystehr,
  parameters: FileInboundFaxInput
): Promise<FileInboundFaxOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: FILE_INBOUND_FAX_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updateProcedureQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<ProcedureQuickPickData, 'id'>
): Promise<UpdateProcedureQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'procedure-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Radiology Quick Picks ──

export const getRadiologyQuickPicks = async (oystehr: Oystehr): Promise<GetRadiologyQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'radiology-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const renameTemplate = async (
  oystehr: Oystehr,
  parameters: AdminRenameTemplateInput
): Promise<AdminRenameTemplateOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_RENAME_TEMPLATE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as AdminRenameTemplateOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const createRadiologyQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateRadiologyQuickPickInput
): Promise<CreateRadiologyQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'radiology-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const deleteTemplate = async (
  oystehr: Oystehr,
  parameters: AdminDeleteTemplateInput
): Promise<AdminDeleteTemplateOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_DELETE_TEMPLATE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as AdminDeleteTemplateOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updateRadiologyQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<RadiologyQuickPickData, 'id'>
): Promise<UpdateRadiologyQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'radiology-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Prescription (eRx) Quick Picks ──

export const getPrescriptionQuickPicks = async (oystehr: Oystehr): Promise<GetPrescriptionQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'prescription-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createPrescriptionQuickPick = async (
  oystehr: Oystehr,
  parameters: CreatePrescriptionQuickPickInput
): Promise<CreatePrescriptionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'prescription-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updatePrescriptionQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<PrescriptionQuickPickData, 'id'>
): Promise<UpdatePrescriptionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'prescription-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Prescription Sets ──

export const getPrescriptionSetQuickPicks = async (oystehr: Oystehr): Promise<GetPrescriptionSetQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'prescription-set-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createPrescriptionSetQuickPick = async (
  oystehr: Oystehr,
  parameters: CreatePrescriptionSetQuickPickInput
): Promise<CreatePrescriptionSetQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'prescription-set-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updatePrescriptionSetQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<PrescriptionSetQuickPickData, 'id'>
): Promise<UpdatePrescriptionSetQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'prescription-set-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const getTemplateDetail = async (
  oystehr: Oystehr,
  parameters: AdminGetTemplateDetailInput
): Promise<AdminGetTemplateDetailOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_TEMPLATE_DETAIL_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson<AdminGetTemplateDetailOutput>(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// ── Allergy Quick Picks ──

export const getAllergyQuickPicks = async (oystehr: Oystehr): Promise<GetAllergyQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'allergy-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createAllergyQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateAllergyQuickPickInput
): Promise<CreateAllergyQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'allergy-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateAllergyQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<AllergyQuickPickData, 'id'>
): Promise<UpdateAllergyQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'allergy-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Medical Condition Quick Picks ──

export const getMedicalConditionQuickPicks = async (
  oystehr: Oystehr
): Promise<GetMedicalConditionQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'medical-condition-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createMedicalConditionQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateMedicalConditionQuickPickInput
): Promise<CreateMedicalConditionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'medical-condition-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateMedicalConditionQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<MedicalConditionQuickPickData, 'id'>
): Promise<UpdateMedicalConditionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'medical-condition-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Medication History Quick Picks ──

export const getMedicationHistoryQuickPicks = async (
  oystehr: Oystehr
): Promise<GetMedicationHistoryQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'medication-history-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createMedicationHistoryQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateMedicationHistoryQuickPickInput
): Promise<CreateMedicationHistoryQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'medication-history-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateMedicationHistoryQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<MedicationHistoryQuickPickData, 'id'>
): Promise<UpdateMedicationHistoryQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'medication-history-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Insurance Quick Picks ──

export const getInsuranceQuickPicks = async (oystehr: Oystehr): Promise<GetInsuranceQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'insurance-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createInsuranceQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateInsuranceQuickPickInput
): Promise<CreateInsuranceQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'insurance-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateInsuranceQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<InsuranceQuickPickData, 'id'>
): Promise<UpdateInsuranceQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'insurance-quick-pick',
      quickPickId,
      quickPick,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Immunization Quick Picks ──

export const getImmunizationQuickPicks = async (oystehr: Oystehr): Promise<GetImmunizationQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'immunization-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createImmunizationQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateImmunizationQuickPickInput
): Promise<CreateImmunizationQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'immunization-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateImmunizationQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<ImmunizationQuickPickData, 'id'>
): Promise<UpdateImmunizationQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'immunization-quick-pick',
      quickPickId,
      quickPick,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── In-House Medication Quick Picks ──

export const getInHouseMedicationQuickPicks = async (
  oystehr: Oystehr
): Promise<GetInHouseMedicationQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'in-house-medication-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createInHouseMedicationQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateInHouseMedicationQuickPickInput
): Promise<CreateInHouseMedicationQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'in-house-medication-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateInHouseMedicationQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<InHouseMedicationQuickPickData, 'id'>
): Promise<UpdateInHouseMedicationQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'in-house-medication-quick-pick',
      quickPickId,
      quickPick,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

// ── Patient Instruction Quick Picks (Practice Quick Picks) ──

export const getPatientInstructionQuickPicks = async (
  oystehr: Oystehr
): Promise<GetPatientInstructionQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'patient-instruction-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createPatientInstructionQuickPick = async (
  oystehr: Oystehr,
  parameters: CreatePatientInstructionQuickPickInput
): Promise<CreatePatientInstructionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'patient-instruction-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updatePatientInstructionQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<PatientInstructionQuickPickData, 'id'>
): Promise<UpdatePatientInstructionQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'patient-instruction-quick-pick',
      quickPickId,
      quickPick,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createCustomFolder = async (
  oystehr: Oystehr,
  parameters: CreateCustomFolderInput
): Promise<CreateCustomFolderOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: CREATE_CUSTOM_FOLDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as CreateCustomFolderOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const renameCustomFolder = async (
  oystehr: Oystehr,
  parameters: RenameCustomFolderInput
): Promise<RenameCustomFolderOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: RENAME_CUSTOM_FOLDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as RenameCustomFolderOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const deleteCustomFolder = async (
  oystehr: Oystehr,
  parameters: DeleteCustomFolderInput
): Promise<DeleteCustomFolderOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: DELETE_CUSTOM_FOLDER_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response) as DeleteCustomFolderOutput;
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// ── Quick Text Quick Picks ──

export const getQuickTextQuickPicks = async (oystehr: Oystehr): Promise<GetQuickTextQuickPicksResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_GET_QUICK_PICKS_ZAMBDA_ID,
      category: 'quick-text-quick-pick',
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const createQuickTextQuickPick = async (
  oystehr: Oystehr,
  parameters: CreateQuickTextQuickPickInput
): Promise<CreateQuickTextQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_CREATE_QUICK_PICK_ZAMBDA_ID,
      category: 'quick-text-quick-pick',
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export const updateQuickTextQuickPick = async (
  oystehr: Oystehr,
  quickPickId: string,
  quickPick: Omit<QuickTextQuickPickData, 'id'>
): Promise<UpdateQuickTextQuickPickResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: ADMIN_UPDATE_QUICK_PICK_ZAMBDA_ID,
      category: 'quick-text-quick-pick',
      quickPickId,
      quickPick,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

const MIGRATE_EXAM_DATA_ZAMBDA_ID = 'migrate-exam-data';

export const migrateExamData = async (
  oystehr: Oystehr,
  parameters: MigrateExamDataInput
): Promise<MigrateExamDataOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MIGRATE_EXAM_DATA_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// ── Practice Managed Questionnaires ──
export async function practiceManagedQuestionnaireGet(
  oystehr: Oystehr,
  parameters: PracticeManagedQuestionnaireGetInput
): Promise<PracticeManagedQuestionnaireGetOutput> {
  try {
    const response = await oystehr.zambda.execute({ id: MANAGED_QUESTIONNAIRE_GET_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
}

export async function practiceManagedQuestionnaireList(
  oystehr: Oystehr
): Promise<PracticeManagedQuestionnaireListOutput> {
  try {
    const response = await oystehr.zambda.execute({ id: MANAGED_QUESTIONNAIRE_LIST_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
}

export const practiceManagedQuestionnaireUpdate = async (
  oystehr: Oystehr,
  parameters: PracticeManagedQuestionnaireUpdateInput
): Promise<PracticeManagedQuestionnaireUpdateOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MANAGED_QUESTIONNAIRE_UPDATE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const practiceManagedQuestionnaireCreate = async (
  oystehr: Oystehr,
  parameters: PracticeManagedQuestionnaireCreateInput
): Promise<PracticeManagedQuestionnaireCreateOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MANAGED_QUESTIONNAIRE_CREATE_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const practiceManagedQuestionnaireImportJson = async (
  oystehr: Oystehr,
  parameters: PracticeManagedQuestionnaireImportJsonInput
): Promise<PracticeManagedQuestionnaireImportJsonOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: MANAGED_QUESTIONNAIRE_IMPORT_JSON_ZAMBDA_ID,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export async function listPaperworkFlows(oystehr: Oystehr): Promise<PaperworkFlowListOutput> {
  try {
    const response = await oystehr.zambda.execute({ id: PAPERWORK_FLOW_LIST_ZAMBDA_ID });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
}

export const createPaperworkFlow = async (oystehr: Oystehr, parameters: PaperworkFlowCreateInput): Promise<void> => {
  try {
    const response = await oystehr.zambda.execute({ id: PAPERWORK_FLOW_CREATE_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updatePaperworkFlow = async (oystehr: Oystehr, parameters: PaperworkFlowUpdateInput): Promise<void> => {
  try {
    const response = await oystehr.zambda.execute({ id: PAPERWORK_FLOW_UPDATE_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const deletePaperworkFlow = async (oystehr: Oystehr, parameters: PaperworkFlowDeleteInput): Promise<void> => {
  try {
    const response = await oystehr.zambda.execute({ id: PAPERWORK_FLOW_DELETE_ZAMBDA_ID, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const sendPatientForm = async (
  oystehr: Oystehr,
  parameters: SendPatientFormInput
): Promise<SendPatientFormOutput> => {
  try {
    const response = await oystehr.zambda.execute({
      id: SEND_PATIENT_FORM,
      ...parameters,
    });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getPatientFormResponses = async (
  oystehr: Oystehr,
  parameters: GetPatientFormResponsesInput
): Promise<GetPatientFormResponsesOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: GET_PATIENT_FORM_RESPONSES, ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// ── Service Categories (FHIR-backed bookable appointment categories) ──

export interface ServiceCategoryRuntimeConfig {
  durationMinutes: number;
  /**
   * Interval between offered slot start times, in minutes. Independent of durationMinutes (a
   * 60-min service may be offered every 30 min). Omitted → generator default (typically 15).
   */
  cadenceMinutes?: number;
  serviceModes: Array<'in-person' | 'virtual'>;
  /** Booking flows for this category — 'prebook' vs 'walk-in'. */
  visitTypes: Array<'prebook' | 'walk-in'>;
  reasonsForVisit?: Array<{ label: string; value: string }>;
}

export interface ServiceCategory {
  id?: string;
  name: string;
  code: string;
  /** Short abbreviation (2-3 chars) shown on the Tracking Board and patient visit lists — e.g. 'UC', 'WC'. */
  abbreviation?: string;
  active: boolean;
  config: ServiceCategoryRuntimeConfig;
}

export const listServiceCategories = async (oystehr: Oystehr): Promise<{ serviceCategories: ServiceCategory[] }> => {
  const response = await oystehr.zambda.execute({ id: ADMIN_LIST_SERVICE_CATEGORIES_ZAMBDA_ID });
  return chooseJson(response);
};

export const createServiceCategory = async (
  oystehr: Oystehr,
  serviceCategory: ServiceCategory
): Promise<{ serviceCategory: ServiceCategory }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_CREATE_SERVICE_CATEGORY_ZAMBDA_ID,
    serviceCategory,
  } as any);
  return chooseJson(response);
};

export const updateServiceCategory = async (
  oystehr: Oystehr,
  serviceCategory: ServiceCategory
): Promise<{ serviceCategory: ServiceCategory }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_UPDATE_SERVICE_CATEGORY_ZAMBDA_ID,
    serviceCategory,
  } as any);
  return chooseJson(response);
};

export const deleteServiceCategory = async (
  oystehr: Oystehr,
  serviceCategoryId: string
): Promise<{ message: string }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_DELETE_SERVICE_CATEGORY_ZAMBDA_ID,
    serviceCategoryId,
  } as any);
  return chooseJson(response);
};

export const createPractitionerRole = async (
  oystehr: Oystehr,
  input: {
    practitionerId: string;
    locationId: string;
    categoryHealthcareServiceIds: string[];
    timezone: string;
    /** Optional admin-set display name for the new schedule. */
    displayName?: string;
    /** Whether the role offers every service category in the system. Defaults to false. */
    allCategories?: boolean;
  }
): Promise<{ role: PractitionerRole; schedule: Schedule }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_CREATE_PRACTITIONER_ROLE_ZAMBDA_ID,
    ...input,
  } as any);
  return chooseJson(response);
};

export const updatePractitionerRole = async (
  oystehr: Oystehr,
  input: {
    roleId: string;
    categoryHealthcareServiceIds?: string[];
    locationId?: string;
    /** Optional admin-set display name. Empty string clears the override. */
    displayName?: string;
    /** Whether the role offers every service category. Omit to leave untouched. */
    allCategories?: boolean;
  }
): Promise<{ role: PractitionerRole }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_UPDATE_PRACTITIONER_ROLE_ZAMBDA_ID,
    ...input,
  } as any);
  return chooseJson(response);
};

export const setPractitionerRoleActive = async (
  oystehr: Oystehr,
  input: { roleId: string; active: boolean }
): Promise<{ active: boolean }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_SET_PRACTITIONER_ROLE_ACTIVE_ZAMBDA_ID,
    ...input,
  } as any);
  return chooseJson(response);
};

export const updateGroup = async (
  oystehr: Oystehr,
  input: {
    groupId: string;
    name?: string;
    /** Empty string clears the slug identifier entirely. */
    slug?: string;
    locationIds?: string[];
    supportedCategoryHsIds?: string[];
    assignmentMode?: 'anonymous' | 'provider';
    allLocations?: boolean;
  }
): Promise<{ group: HealthcareService }> => {
  const response = await oystehr.zambda.execute({
    id: ADMIN_UPDATE_GROUP_ZAMBDA_ID,
    ...input,
  } as any);
  return chooseJson(response);
};

export const removeQuickPick = async (oystehr: Oystehr, quickPickId: string): Promise<QuickPickRemoveResponse> => {
  try {
    const response = await oystehr.zambda.execute({
      id: 'admin-remove-quick-pick',
      quickPickId,
    } as any);
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw error;
  }
};

export interface DeleteInboundFaxInput {
  taskId: string;
  communicationId: string;
  // Note: the fax PDF url is intentionally not sent; the zambda reads the authoritative
  // url from the verified inbound-fax Task's stored input.
}

export const deleteInboundFax = async (oystehr: Oystehr, parameters: DeleteInboundFaxInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({
      id: DELETE_INBOUND_FAX_ZAMBDA_ID,
      ...parameters,
    });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getNotes = async (oystehr: Oystehr, parameters: GetNotesInput): Promise<GetNotesOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'get-patient-notes', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getPatientNotesCount = async (
  oystehr: Oystehr,
  parameters: { patientId: string }
): Promise<GetPatientNotesCountOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'get-patient-notes-count', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const createNote = async (oystehr: Oystehr, parameters: CreateNoteInput): Promise<SaveNoteOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'create-patient-note', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const updateNote = async (oystehr: Oystehr, parameters: UpdateNoteInput): Promise<SaveNoteOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'update-patient-note', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const deleteNote = async (oystehr: Oystehr, parameters: DeleteNoteInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({ id: 'delete-patient-note', ...parameters });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const markTaskNotesRead = async (oystehr: Oystehr, parameters: MarkTaskNotesReadInput): Promise<void> => {
  try {
    await oystehr.zambda.execute({ id: 'mark-task-notes-read', ...parameters });
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

export const getFlowsheet = async (oystehr: Oystehr, parameters: GetFlowsheetInput): Promise<GetFlowsheetOutput> => {
  try {
    const response = await oystehr.zambda.execute({ id: 'get-flowsheet', ...parameters });
    return chooseJson(response);
  } catch (error: unknown) {
    console.log(error);
    throw apiErrorToThrow(error);
  }
};

// Re-export for convenience in callers that import from this module
