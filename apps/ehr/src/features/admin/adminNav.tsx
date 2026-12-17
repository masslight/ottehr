import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import AltRouteOutlinedIcon from '@mui/icons-material/AltRouteOutlined';
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import BookmarkBorderOutlinedIcon from '@mui/icons-material/BookmarkBorderOutlined';
import BusinessCenterOutlinedIcon from '@mui/icons-material/BusinessCenterOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import FaxOutlinedIcon from '@mui/icons-material/FaxOutlined';
import FolderCopyOutlinedIcon from '@mui/icons-material/FolderCopyOutlined';
import Groups2OutlinedIcon from '@mui/icons-material/Groups2Outlined';
import HistoryEduOutlinedIcon from '@mui/icons-material/HistoryEduOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import ListAltIcon from '@mui/icons-material/ListAlt';
import ListOutlinedIcon from '@mui/icons-material/ListOutlined';
import MedicalInformationOutlinedIcon from '@mui/icons-material/MedicalInformationOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import PaidOutlinedIcon from '@mui/icons-material/PaidOutlined';
import PinOutlinedIcon from '@mui/icons-material/PinOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import VaccinesOutlinedIcon from '@mui/icons-material/VaccinesOutlined';
import { lazy, ReactElement, ReactNode, Suspense } from 'react';
import { LoadingScreen } from 'src/components/LoadingScreen';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { ActionLogsTabs } from 'src/features/action-logs/ActionLogsTabs';
import EligibilityConfigAdminPage from 'src/features/admin/eligibility-config/EligibilityConfigAdminPage';
import { FeeSchedulesIcon } from 'src/features/admin/icons/FeeSchedulesIcon';
import { InHouseLabsIcon } from 'src/features/admin/icons/InHouseLabsIcon';
import { InsuranceIcon } from 'src/features/admin/icons/InsuranceIcon';
import { ProgressNoteIcon } from 'src/features/admin/icons/ProgressNoteIcon';
import InventoryAdminPage from 'src/features/admin/inventory/InventoryAdminPage';
import { PatientEducationAdminPage } from 'src/features/admin/patient-education/PatientEducationAdminPage';
import ProgressNoteAdminPage from 'src/features/admin/ProgressNoteAdminPage';
import RequestsMappingsPage from 'src/features/admin/RequestsMappingsPage';
import { FormTemplatesAdminPage } from 'src/features/form-templates/FormTemplatesAdminPage';
import LocationsListPage from 'src/features/locations/LocationsListPage';
import ChargeItemList from 'src/features/visits/telemed/components/admin/ChargeItemList';
import EMCodesAdminPage from 'src/features/visits/telemed/components/admin/EMCodesAdminPage';
import EmployersTab from 'src/features/visits/telemed/components/admin/employers/EmployersTab';
import GlobalTemplatesAdminPage from 'src/features/visits/telemed/components/admin/GlobalTemplatesAdminPage';
import InHouseLabAdminPage from 'src/features/visits/telemed/components/admin/in-house-labs/InHouseLabAdminPage';
import InsuranceConfiguration from 'src/features/visits/telemed/components/admin/InsuranceConfiguration';
import LabSetsAdminPage from 'src/features/visits/telemed/components/admin/lab-sets/LabSetsAdminPage';
import AdminPrintingConfig from 'src/features/visits/telemed/components/admin/label-printing-config/AdminLabelPrintingConfigPage';
import QuickPicksAdminPage from 'src/features/visits/telemed/components/admin/QuickPicksAdminPage';
import SupportDialogAdminPage from 'src/features/visits/telemed/components/admin/support-dialog/SupportDialogAdminPage';
import AdminCustomFoldersPage from 'src/pages/AdminCustomFoldersPage';
import MedicationsConfigurationPage from 'src/pages/configuration/MedicationsConfiguration';
import EmployeesPage from 'src/pages/Employees';
import ProviderGroupsPage from 'src/pages/ProviderGroupsPage';
import InvoiceablePatients from 'src/pages/reports/InvoiceablePatients';
import SchedulesPage from 'src/pages/Schedules';
import ServiceCategoriesAdminPage from 'src/pages/ServiceCategoriesAdminPage';
import Invoicing from 'src/rcm/features/invoicing/Invoicing';
import ScheduledPatientOutreach from 'src/rcm/features/scheduled-patient-outreach/ScheduledPatientOutreach';
import { GLOBAL_ACTION_LOG_VIEWER_ROLES } from 'utils/lib/types/api/action-logs.types';
import { ADMIN_TIER_ROLES, INVENTORY_STAFF_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import PaperworkFlowsAdminPage from '../visits/telemed/components/admin/paperwork-flows/PaperworkFlowsAdminPage';
import QuestionnaireAdminPage from '../visits/telemed/components/admin/questionnaires/QuestionnaireAdminPage';

const VaccineScheduleAdminPage = lazy(() => import('src/features/admin/vaccine-schedule/VaccineScheduleAdminPage'));

/** Context derived from the URL that the deeper-nested admin pages still rely on. */
export interface AdminNavContext {
  insuranceTab?: string;
  outreachDetailTab?: string;
}

export interface AdminNavItem {
  /** Sidebar label; also the default page title shown in the shared header. */
  label: string;
  /** Overrides the title shown in the shared header (defaults to {@link label}). */
  title?: string;
  path: string;
  icon: ReactElement;
  /** Render the content as a centered, narrower column — used for form/config pages. */
  centered?: boolean;
  /** Show a "Beta" chip next to the page title in the shared header. */
  beta?: boolean;
  /** Explicit access policy; items without one stay admin-tier only. */
  allowedRoles?: RoleType[];
  /** Hidden once Ottehr billing invoicing moves to the billing app, which a secret can do without a deploy. */
  ottehrBillingInvoicing?: boolean;
  render: (ctx: AdminNavContext) => ReactNode;
}

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

export const adminNavGroups: AdminNavGroup[] = [
  {
    label: 'Practice',
    items: [
      {
        label: 'Locations',
        path: '/admin/locations',
        icon: <ApartmentOutlinedIcon />,
        render: () => <LocationsListPage />,
      },
      {
        label: 'Services',
        path: '/admin/services',
        icon: <MedicalInformationOutlinedIcon />,
        render: () => <ServiceCategoriesAdminPage />,
      },
      {
        label: 'Schedules',
        path: '/admin/schedules',
        icon: <CalendarMonthOutlinedIcon />,
        render: () => <SchedulesPage />,
      },
      {
        label: 'Provider groups',
        path: '/admin/provider-groups',
        icon: <Groups2OutlinedIcon />,
        render: () => <ProviderGroupsPage />,
      },
    ],
  },
  {
    label: 'People',
    items: [
      {
        label: 'Employees',
        path: '/admin/employees',
        icon: <AccountCircleOutlinedIcon />,
        render: () => <EmployeesPage />,
      },
    ],
  },
  {
    label: 'Clinical',
    items: [
      {
        label: 'Global Templates',
        path: '/admin/global-templates',
        icon: <HistoryEduOutlinedIcon />,
        render: () => <GlobalTemplatesAdminPage />,
      },
      {
        label: 'Form Templates',
        path: '/admin/form-templates',
        icon: <DescriptionOutlinedIcon />,
        render: () => <FormTemplatesAdminPage />,
      },
      {
        label: 'Quick Picks',
        path: '/admin/quick-picks',
        icon: <BookmarkBorderOutlinedIcon />,
        render: () => <QuickPicksAdminPage />,
      },
      {
        label: 'In-House Labs',
        path: '/admin/in-house-labs',
        icon: <InHouseLabsIcon />,
        render: () => <InHouseLabAdminPage />,
      },
      {
        label: 'Lab Sets',
        path: '/admin/lab-sets',
        icon: <ListOutlinedIcon />,
        render: () => <LabSetsAdminPage />,
      },
      {
        label: 'In-House Medications',
        path: '/admin/medications',
        icon: <MedicationOutlinedIcon />,
        render: () => <MedicationsConfigurationPage />,
      },
      {
        label: 'Vaccine Schedule',
        path: '/admin/vaccine-schedule',
        icon: <VaccinesOutlinedIcon />,
        render: () => (
          <Suspense fallback={<LoadingScreen />}>
            <VaccineScheduleAdminPage />
          </Suspense>
        ),
      },
      {
        label: 'Inventory',
        path: '/admin/inventory',
        icon: <Inventory2OutlinedIcon />,
        allowedRoles: INVENTORY_STAFF_ROLES,
        render: () => <InventoryAdminPage />,
      },
    ],
  },
  {
    label: 'Billing',
    items: [
      {
        label: 'Insurance',
        path: '/admin/billing/insurance',
        icon: <InsuranceIcon />,
        render: (ctx) => <InsuranceConfiguration insuranceTab={ctx.insuranceTab} />,
      },
      {
        label: 'Fee Schedules',
        path: '/admin/billing/fee-schedules',
        icon: <FeeSchedulesIcon />,
        render: () => <ChargeItemList />,
      },
      {
        label: 'Charge Masters',
        path: '/admin/billing/charge-masters',
        icon: <PaidOutlinedIcon />,
        render: () => <ChargeItemList mode="charge-master" />,
      },
      // In custom-organizations mode employers are managed in the billing app; the legacy tab
      // hides so nothing new can be created or edited here (existing orgs stay for historical
      // visits).
      ...(FEATURE_FLAGS.CUSTOM_ORGANIZATIONS_ENABLED
        ? []
        : [
            {
              label: 'Employers',
              path: '/admin/billing/employers',
              icon: <BusinessCenterOutlinedIcon />,
              render: () => <EmployersTab />,
            },
          ]),
      {
        label: 'Invoicing',
        path: '/admin/billing/invoicing',
        icon: <ReceiptLongOutlinedIcon />,
        render: () => <Invoicing />,
      },
      {
        label: 'Eligibility Config',
        path: '/admin/billing/eligibility-config',
        icon: <FactCheckOutlinedIcon />,
        render: () => <EligibilityConfigAdminPage />,
      },
      {
        label: 'E&M Codes',
        path: '/admin/billing/em-codes',
        icon: <PinOutlinedIcon />,
        render: () => <EMCodesAdminPage />,
      },
      {
        label: 'Requests Mappings',
        path: '/admin/billing/requests-mappings',
        icon: <AltRouteOutlinedIcon />,
        render: () => <RequestsMappingsPage />,
      },
    ],
  },
  {
    label: 'Patient',
    items: [
      {
        label: 'Patient Instructions',
        path: '/admin/patient-education',
        icon: <ArticleOutlinedIcon />,
        render: () => <PatientEducationAdminPage />,
      },
      {
        label: 'Label Printing',
        title: 'Configure Print Settings',
        path: '/admin/label-printing-config',
        icon: <PrintOutlinedIcon />,
        centered: true,
        render: () => <AdminPrintingConfig />,
      },
      {
        label: 'Docs Folders',
        path: '/admin/docs-folders',
        icon: <FolderCopyOutlinedIcon />,
        render: () => <AdminCustomFoldersPage />,
      },
    ],
  },
  {
    label: 'Communications',
    items: [
      ...(FEATURE_FLAGS.CANDID_INVOICING_ENABLED
        ? [
            {
              label: FEATURE_FLAGS.OTTEHR_BILLING_INVOICING_ENABLED
                ? 'Patient Invoicing — Candid'
                : 'Patient Invoicing',
              path: '/admin/outreach/patient-invoices',
              icon: <EmailOutlinedIcon />,
              render: () => <InvoiceablePatients source="candid" />,
            },
          ]
        : []),
      ...(FEATURE_FLAGS.OTTEHR_BILLING_INVOICING_ENABLED
        ? [
            {
              label: FEATURE_FLAGS.CANDID_INVOICING_ENABLED
                ? 'Patient Invoicing — Ottehr Billing'
                : 'Patient Invoicing',
              path: '/admin/outreach/patient-invoices-billing',
              icon: <EmailOutlinedIcon />,
              ottehrBillingInvoicing: true,
              render: () => <InvoiceablePatients source="ottehr-billing" />,
            },
          ]
        : []),
      {
        label: 'Automated Outreach',
        title: 'Patient Outreach, Collections and Automation',
        beta: true,
        path: '/admin/outreach/patient-outreach',
        icon: <SendOutlinedIcon />,
        render: (ctx) => <ScheduledPatientOutreach outreachTab={ctx.outreachDetailTab} />,
      },
      {
        label: 'Action Logs',
        path: '/admin/action-logs',
        icon: <FaxOutlinedIcon />,
        allowedRoles: GLOBAL_ACTION_LOG_VIEWER_ROLES,
        render: () => <ActionLogsTabs />,
      },
    ],
  },
  {
    label: 'General',
    items: [
      {
        label: 'Support Dialog',
        path: '/admin/support-dialog',
        icon: <SupportAgentOutlinedIcon />,
        centered: true,
        render: () => <SupportDialogAdminPage />,
      },
      {
        label: 'Progress Note',
        path: '/admin/progress-note',
        icon: <ProgressNoteIcon />,
        render: () => <ProgressNoteAdminPage />,
      },
      {
        label: 'Questionnaires',
        path: '/admin/questionnaires',
        icon: <ListAltIcon />,
        render: () => <QuestionnaireAdminPage />,
      },
      {
        label: 'Paperwork Flows',
        path: '/admin/paperwork-flows',
        icon: <AccountTreeOutlinedIcon />,
        render: () => <PaperworkFlowsAdminPage />,
      },
    ],
  },
];

export const allAdminNavItems: AdminNavItem[] = adminNavGroups.flatMap((group) => group.items);

export const DEFAULT_ADMIN_PATH = allAdminNavItems[0].path;

/** Roles with access to every admin page unless an item supplies a narrower explicit policy. */

/** Nav groups the given user may see, dropping groups left with no accessible items. */
export function resolveAccessibleAdminNavGroups(
  hasRole: (roles: RoleType[]) => boolean,
  ottehrBillingInvoicingInEhr: boolean
): AdminNavGroup[] {
  return adminNavGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          hasRole(item.allowedRoles ?? ADMIN_TIER_ROLES) &&
          (!item.ottehrBillingInvoicing || ottehrBillingInvoicingInEhr)
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/** Landing target for bare /admin/billing — the first billing item, tracking nav order. */
export const DEFAULT_BILLING_PATH =
  allAdminNavItems.find((item) => item.path.startsWith('/admin/billing/'))?.path ?? DEFAULT_ADMIN_PATH;

/** Resolve the active nav item from the URL params parsed by the router. */
export function resolveActiveAdminItem(params: {
  adminTab?: string;
  billingTab?: string;
  outreachSubTab?: string;
}): AdminNavItem | undefined {
  const { adminTab, billingTab, outreachSubTab } = params;
  if (!adminTab && !billingTab && !outreachSubTab) {
    return undefined;
  }
  const path = billingTab
    ? `/admin/billing/${billingTab}`
    : outreachSubTab
    ? `/admin/outreach/${outreachSubTab}`
    : `/admin/${adminTab}`;

  return allAdminNavItems.find((item) => item.path === path);
}
