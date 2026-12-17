import { Box, Divider, MenuItem } from '@mui/material';
import { ReactElement } from 'react';
import { EMPTY_NIO_PROFILE, NioProfile } from '../../constants/nioPortal';
import {
  emptyNonInsuranceOrgForm,
  NIO_ORGANIZATION_TYPE_LABELS,
  NonInsuranceOrgForm,
} from '../../constants/nonInsuranceOrg';
import { EmailInput } from '../input/EmailInput';
import { PhoneInput } from '../input/PhoneInput';
import { BrandingImageField } from './BrandingImageField';
import { ContactsPanel } from './ContactsPanel';
import { NioAddressFields } from './NioAddressFields';
import { NioBox, NioBoxGrid } from './NioBox';
import { NioTextField } from './NioTextField';

export interface NioProfileForm {
  // What the organization record holds.
  organization: NonInsuranceOrgForm;
  // What only the prototype store holds so far.
  profile: NioProfile;
}

export const emptyNioProfileForm = (): NioProfileForm => ({
  organization: emptyNonInsuranceOrgForm(),
  profile: EMPTY_NIO_PROFILE,
});

const fieldsSx = { display: 'flex', flexDirection: 'column', gap: 2 } as const;

// The organization's four boxes in edit mode, shared by the create dialog and the detail page. Must
// render inside a FormProvider whose values are a NioProfileForm.
export function NioProfileFields(): ReactElement {
  return (
    <NioBoxGrid>
      <NioBox title="Details">
        <Box sx={fieldsSx}>
          <NioTextField name="organization.name" label="Organization Name" required />
          <NioAddressFields prefix="organization.address" />
          <NioTextField name="organization.organizationType" label="Organization Type" select>
            <MenuItem value="">
              <em>None</em>
            </MenuItem>
            {Object.entries(NIO_ORGANIZATION_TYPE_LABELS).map(([type, label]) => (
              <MenuItem key={type} value={type}>
                {label}
              </MenuItem>
            ))}
          </NioTextField>
          <NioTextField name="organization.notes" label="Internal Notes" multiline minRows={3} />
        </Box>
      </NioBox>
      <NioBox title="Branding">
        <Box sx={{ ...fieldsSx, gap: 3 }}>
          <BrandingImageField name="profile.logoUrl" label="Logo" />
          <BrandingImageField name="profile.iconUrl" label="Icon" circular />
        </Box>
      </NioBox>
      <NioBox title="Communications">
        <Box sx={fieldsSx}>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <PhoneInput name="profile.phone" label="Main Phone" />
            <PhoneInput name="profile.fax" label="Main Fax" fieldLabel="Fax number" />
          </Box>
          <EmailInput name="profile.email" label="Main Email" />
          <NioTextField name="profile.website" label="Website" />
          <Divider />
          <ContactsPanel name="organization.contacts" />
        </Box>
      </NioBox>
      <NioBox title="Organization Profile">
        <Box sx={fieldsSx}>
          <NioTextField name="profile.industry" label="Industry" />
          <NioTextField name="profile.employeeCount" label="Number of Employees" />
        </Box>
      </NioBox>
    </NioBoxGrid>
  );
}
