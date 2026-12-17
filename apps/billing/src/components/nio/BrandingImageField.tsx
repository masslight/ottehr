import { UploadFileOutlined as UploadFileIcon } from '@mui/icons-material';
import { Avatar, Box, Button, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { otherColors } from 'utils/lib/theme/billing-palette';

/** The organization's logo, or its icon when `circular`. */
export function BrandingImage({ url, alt, circular }: { url: string; alt: string; circular?: boolean }): ReactElement {
  return circular ? (
    <Avatar src={url} alt={alt} sx={{ width: 72, height: 72 }} />
  ) : (
    <Box
      component="img"
      src={url}
      alt={alt}
      sx={{
        height: 72,
        maxWidth: 260,
        objectFit: 'contain',
        border: `1px solid ${otherColors.lightDivider}`,
        borderRadius: 1,
        p: 1,
      }}
    />
  );
}

export function BrandingImageField({
  name,
  label,
  circular,
}: {
  name: string;
  label: string;
  circular?: boolean;
}): ReactElement {
  const { control } = useFormContext();
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Box>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>
            {label}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {field.value && <BrandingImage url={field.value} alt={label} circular={circular} />}
            <Button variant="outlined" size="small" component="label" startIcon={<UploadFileIcon />}>
              {field.value ? 'Replace' : `Upload ${label}`}
              <input
                type="file"
                accept="image/*"
                hidden
                aria-label={`${label} file`}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Reset so re-selecting the same file fires change again.
                  e.target.value = '';
                  if (file) field.onChange(URL.createObjectURL(file));
                }}
              />
            </Button>
            {field.value && (
              <Button size="small" color="error" onClick={() => field.onChange('')}>
                Remove
              </Button>
            )}
          </Box>
        </Box>
      )}
    />
  );
}
