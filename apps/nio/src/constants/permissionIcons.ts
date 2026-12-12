import {
  ApartmentOutlined as ApartmentOutlinedIcon,
  EventAvailableOutlined as EventAvailableOutlinedIcon,
  FactCheckOutlined as FactCheckOutlinedIcon,
  GroupOutlined as GroupOutlinedIcon,
  MedicalServicesOutlined as MedicalServicesOutlinedIcon,
  RequestQuoteOutlined as RequestQuoteOutlinedIcon,
} from '@mui/icons-material';
import { PermissionKey } from '../state/users.store';

export const PERMISSION_ICONS: Record<PermissionKey, typeof ApartmentOutlinedIcon> = {
  manageOrg: ApartmentOutlinedIcon,
  manageUsers: GroupOutlinedIcon,
  manageServices: MedicalServicesOutlinedIcon,
  payInvoices: RequestQuoteOutlinedIcon,
  reviewVisits: FactCheckOutlinedIcon,
  requestVisits: EventAvailableOutlinedIcon,
};

export const PERMISSION_GRANTED_COLOR = '#43A047';
export const PERMISSION_DENIED_COLOR = '#BFC2C6';
