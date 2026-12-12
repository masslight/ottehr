import { Autocomplete, ListSubheader, TextField, Typography } from '@mui/material';
import { Box } from '@mui/system';
import { ReactElement } from 'react';
import {
  FIELD_CATALOGS,
  FieldCatalogType,
  RULE_FIELD_CATALOG,
  RULE_FIELD_GROUP_LABELS,
  RuleFieldDef,
  RuleFieldGroup,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import {
  ELIGIBILITY_FIELD_GROUP,
  ELIGIBILITY_FIELD_GROUP_LABEL,
  getFieldDefWithEligibility,
  isEligibilityFieldId,
} from './rules/eligibility-prototype';

interface PropertySelectorAutocompleteProps {
  catalog: FieldCatalogType;
  fields: (typeof FIELD_CATALOGS)[FieldCatalogType]['catalog'];
  value: string;
  onChange: (field: (typeof FIELD_CATALOGS)[FieldCatalogType]['catalog'][number] | null) => void;
}

export function PropertySelectorAutocomplete(props: PropertySelectorAutocompleteProps): ReactElement {
  return (
    <Autocomplete
      options={props.fields}
      groupBy={(option) => ('group' in option ? option.group : '')}
      getOptionKey={(opt) => opt.id}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      size="small"
      openOnFocus
      // Custom input rendering to get correct label
      renderInput={(params) => (
        <TextField
          {...params}
          label="Property"
          slotProps={{
            htmlInput: {
              ...params.inputProps,
              autoComplete: 'new-password', // disable autocomplete/fill
            },
          }}
        />
      )}
      // Custom value rendering to disambiguate selected label
      renderValue={(val, getItemProps) => (
        <Typography
          {...getItemProps()}
          sx={{
            margin: '0px',
            padding: '0px 0px 0px 7px',
          }}
        >
          {fieldDisplayLabel(val.id, props.catalog)}
        </Typography>
      )}
      // Custom group styling
      renderGroup={(params) => (
        <Box key={params.key}>
          <ListSubheader color="primary" sx={{ top: '-8px' }}>
            {params.group === ELIGIBILITY_FIELD_GROUP
              ? ELIGIBILITY_FIELD_GROUP_LABEL
              : RULE_FIELD_GROUP_LABELS[params.group as RuleFieldGroup]}
          </ListSubheader>
          {params.children}
        </Box>
      )}
      // Resize and position popper box
      slotProps={{
        popper: {
          popperOptions: {
            placement: 'bottom-start',
          },
          sx: {
            width: '300px !important',
          },
        },
      }}
      value={props.fields.find((cf) => cf.id === props.value)}
      onChange={(_, val) => props.onChange(val)}
    />
  );
}

// Labels shared by fields in more than one group (e.g. "Member ID" on every coverage, "First name"
// on the patient and each policy holder). The menu's group subheaders tell them apart, but the
// closed select shows only the label, so these get their group prepended there.
const AMBIGUOUS_FIELD_LABELS = (() => {
  const groupsByLabel = new Map<string, Set<RuleFieldDef['group']>>();
  for (const field of RULE_FIELD_CATALOG) {
    groupsByLabel.set(field.label, (groupsByLabel.get(field.label) ?? new Set()).add(field.group));
  }
  return new Set([...groupsByLabel].filter(([, groups]) => groups.size > 1).map(([label]) => label));
})();

// The selected property as shown in the closed select: "Primary insurance - Member ID" rather than
// "Member ID" when the bare label could mean more than one field.
const fieldDisplayLabel = (fieldId: string, catalog: FieldCatalogType): string => {
  const def = getFieldDefWithEligibility(fieldId, catalog);
  if (!def) return fieldId;
  if (isEligibilityFieldId(fieldId)) return def.label;
  return AMBIGUOUS_FIELD_LABELS.has(def.label) && 'group' in def
    ? `${RULE_FIELD_GROUP_LABELS[def.group as RuleFieldGroup]} - ${def.label}`
    : def.label;
};
