import {
  ArrowDropDown as ArrowDropDownIcon,
  ExpandLess as ExpandLessIcon,
  ExpandMore as ExpandMoreIcon,
} from '@mui/icons-material';
import {
  Box,
  Button,
  Chip,
  FormControl,
  FormHelperText,
  IconButton,
  InputLabel,
  Menu,
  MenuItem,
  Select,
  Tooltip,
  Typography,
} from '@mui/material';
import { ReactElement, useRef, useState } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';
import {
  CLAIM_STATUS_FIELDS,
  CLAIM_STATUS_GROUPS,
  ClaimStatusFieldDef,
  ClaimStatusFieldKey,
  ClaimStatusGroupDef,
  ClaimStatusValues,
  formatClaimStatusValue,
  getActiveStatusGroup,
} from 'utils/lib/types/data/billing/claim-status';
import { claimStatusValueColor } from '../../constants/claimStatus';

interface ClaimStatusFieldsProps {
  // Current value per status field (use empty string for None).
  values: ClaimStatusValues;
  // Called when a field changes; the parent decides whether to persist or hold in form state.
  onChange: (field: ClaimStatusFieldKey, value: string) => void;
  // Optional heading shown on the left of the toggle row.
  title?: string;
  // When set, AR Stage is marked required (asterisk + error styling until chosen).
  requireArStage?: boolean;
  // Single-line layout: no header row, the expand toggle sits inline with the fields.
  compact?: boolean;
}

// Colored value chip shared by the compact pickers and the Select menus.
function statusValueChip(field: ClaimStatusFieldDef, code: string): ReactElement {
  return (
    <Chip
      label={formatClaimStatusValue(field, code)}
      color={claimStatusValueColor(code)}
      variant="outlined"
      size="small"
      sx={{ borderRadius: '4px', pointerEvents: 'none' }}
    />
  );
}

/**
 * Boxless status picker for the compact layout: a caption label over a colored chip that opens a
 * menu of the field's options, instead of a full outlined Select.
 */
function CompactStatusField({
  field,
  value,
  onChange,
  showError,
}: {
  field: ClaimStatusFieldDef;
  value: string;
  onChange: (field: ClaimStatusFieldKey, value: string) => void;
  showError: boolean;
}): ReactElement {
  const chipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const pick = (code: string): void => {
    setOpen(false);
    if (code !== value) onChange(field.key, code);
  };

  return (
    <Box>
      <Typography variant="caption" color={showError ? 'error.main' : 'text.secondary'} sx={{ display: 'block' }}>
        {field.shortLabel ?? field.label}
      </Typography>
      <Chip
        ref={chipRef}
        label={value ? formatClaimStatusValue(field, value) : showError ? 'Required' : 'None'}
        color={showError ? 'error' : value ? claimStatusValueColor(value) : 'default'}
        variant="outlined"
        size="small"
        onClick={() => setOpen(true)}
        onDelete={() => setOpen(true)}
        deleteIcon={<ArrowDropDownIcon />}
        sx={{ borderRadius: '4px', mt: 0.25 }}
      />
      <Menu anchorEl={chipRef.current} open={open} onClose={() => setOpen(false)}>
        {field.defaultCode === null && (
          <MenuItem selected={!value} onClick={() => pick('')}>
            <em>None</em>
          </MenuItem>
        )}
        {field.options.map((o) => (
          <MenuItem key={o.code} selected={o.code === value} onClick={() => pick(o.code)}>
            {statusValueChip(field, o.code)}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}

/**
 * Controlled editor for the claim status indicators. AR Stage is the top-level field and selects
 * which group's statuses are "active"; those sit inline with the AR Stage picker. The other groups
 * are hidden until expanded. Used by both the claim detail (persists each change) and the create
 * form (holds values in local state).
 */
export function ClaimStatusFields({
  values,
  onChange,
  title,
  requireArStage,
  compact,
}: ClaimStatusFieldsProps): ReactElement {
  const [expanded, setExpanded] = useState(false);

  const renderField = (field: ClaimStatusFieldDef): ReactElement => {
    const value = values[field.key] ?? '';
    const showError = !!requireArStage && field.key === 'arStage' && !value;
    const isArStage = field.key === 'arStage';
    const label = `${field.label}${isArStage ? ' *' : ''}`;
    return (
      <FormControl size="small" fullWidth>
        <InputLabel id={`${field.key}-label`} error={showError}>
          {label}
        </InputLabel>
        <Select
          size="small"
          fullWidth
          error={showError}
          value={value}
          label={label}
          labelId={`${field.key}-label`}
          aria-describedby={`${field.key}-helper-text`}
          onChange={(e) => onChange(field.key, e.target.value)}
          renderValue={
            value
              ? () => (isArStage ? statusValueChip(field, value) : formatClaimStatusValue(field, value))
              : () => (
                  <Box component="span" sx={{ color: showError ? 'error.main' : 'text.disabled' }}>
                    {showError ? 'Required' : 'None'}
                  </Box>
                )
          }
        >
          {/* Nullable fields can be cleared back to their null/default state. */}
          {field.defaultCode === null && (
            <MenuItem value="">
              <em>None</em>
            </MenuItem>
          )}
          {field.options.map((o) => (
            <MenuItem key={o.code} value={o.code}>
              {isArStage ? statusValueChip(field, o.code) : o.label}
            </MenuItem>
          ))}
        </Select>
        {showError ? (
          <FormHelperText id={`${field.key}-helper-text`} error={true}>
            This field is required
          </FormHelperText>
        ) : (
          <></>
        )}
      </FormControl>
    );
  };

  const fieldBox = (field: ClaimStatusFieldDef, width = 240): ReactElement =>
    compact ? (
      <CompactStatusField
        key={field.key}
        field={field}
        value={values[field.key] ?? ''}
        onChange={onChange}
        showError={!!requireArStage && field.key === 'arStage' && !values[field.key]}
      />
    ) : (
      <Box key={field.key} sx={{ width: { xs: '100%', sm: width } }}>
        {renderField(field)}
      </Box>
    );

  // Inactive groups (revealed when expanded) get a labelled, de-emphasized panel.
  const renderGroupPanel = (group: ClaimStatusGroupDef): ReactElement => (
    <Box
      key={group.key}
      sx={{ border: '1px solid', borderColor: otherColors.lightDivider, borderRadius: 1, p: 2, pt: 1.5, mb: 1.5 }}
    >
      <Typography
        variant="subtitle2"
        sx={{
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          color: 'text.secondary',
          fontSize: 12,
          fontWeight: 700,
          mb: 1.5,
        }}
      >
        {group.label}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        {CLAIM_STATUS_FIELDS.filter((f) => f.group === group.key).map((field) => fieldBox(field))}
      </Box>
    </Box>
  );

  const arStageField = CLAIM_STATUS_FIELDS.find((f) => !f.group);
  const activeGroup = getActiveStatusGroup(values.arStage);
  const activeFields = activeGroup ? CLAIM_STATUS_FIELDS.filter((f) => f.group === activeGroup.key) : [];
  const otherGroups = CLAIM_STATUS_GROUPS.filter((g) => g.key !== activeGroup?.key);

  return (
    <Box>
      {!compact && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, minHeight: 32 }}>
          {title ? <Typography variant="h6">{title}</Typography> : <span />}
          <Button
            size="small"
            onClick={() => setExpanded((prev) => !prev)}
            endIcon={expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            sx={{ textTransform: 'none' }}
          >
            {expanded ? 'Show active only' : 'Show all statuses'}
          </Button>
        </Box>
      )}

      {/* AR Stage + the active group's statuses share one row to keep things compact. */}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'flex-start' }}>
        {arStageField && fieldBox(arStageField, 260)}
        {activeFields.map((field) => fieldBox(field))}
        {compact && (
          <Tooltip title={expanded ? 'Show fewer statuses' : 'Show more statuses'}>
            <IconButton
              size="small"
              onClick={() => setExpanded((prev) => !prev)}
              sx={{ ml: 'auto', alignSelf: 'center' }}
            >
              {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {!activeGroup && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Select an AR Stage above to see its related statuses{expanded ? '.' : ', or expand to set any status.'}
        </Typography>
      )}

      {expanded && otherGroups.length > 0 && <Box sx={{ mt: 2.5 }}>{otherGroups.map(renderGroupPanel)}</Box>}
    </Box>
  );
}
