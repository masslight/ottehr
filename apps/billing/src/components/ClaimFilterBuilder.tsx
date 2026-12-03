import { Add as AddIcon, Search as SearchIcon } from '@mui/icons-material';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  ListSubheader,
  MenuItem,
  Popover,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useRef, useState } from 'react';

// UI prototype: lets the user compose filter expressions over any claim attribute, tag, service
// line field, or balance. The chips are display-only for now — they are not sent to the claim
// search until the backend supports them.

export type ClaimFilterKind = 'multi' | 'amount' | 'date';

export type ClaimFilterGroup = 'Claim' | 'Service Line' | 'Balances';

export interface ClaimFilterTypeDef {
  key: string;
  label: string;
  group: ClaimFilterGroup;
  kind: ClaimFilterKind;
  // Static choices. Options the page loads (payers, tags, providers, ...) come via optionsByKey.
  options?: string[];
  // Whether values outside the options can be typed in (codes, names not yet loaded, ...).
  freeSolo?: boolean;
  // Whether an 'amount' filter is a dollar amount (balances) rather than a plain quantity.
  currency?: boolean;
}

// Common CPT/HCPCS modifiers, offered as suggestions; any modifier can be typed in.
const COMMON_MODIFIERS = ['24', '25', '26', '50', '59', '76', '77', '91', '95', 'GT', 'LT', 'RT', 'TC', 'XE', 'XS'];

export const CLAIM_FILTER_TYPES: ClaimFilterTypeDef[] = [
  { key: 'payer', label: 'Payer', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'tags', label: 'Tags', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'arStage', label: 'AR Stage', group: 'Claim', kind: 'multi' },
  { key: 'status', label: 'Status', group: 'Claim', kind: 'multi' },
  { key: 'claimType', label: 'Claim Type', group: 'Claim', kind: 'multi', options: ['Professional', 'Institutional'] },
  { key: 'insuranceType', label: 'Insurance Type', group: 'Claim', kind: 'multi' },
  { key: 'service', label: 'Service', group: 'Claim', kind: 'multi' },
  { key: 'serviceDate', label: 'Service Date', group: 'Claim', kind: 'date' },
  { key: 'patient', label: 'Patient', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'nonInsuranceOrg', label: 'Non-insurance Organization', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'renderingProvider', label: 'Rendering Provider', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'billingProvider', label: 'Billing Provider', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'facility', label: 'Facility', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'responsibleParty', label: 'Responsible Party', group: 'Claim', kind: 'multi', freeSolo: true },
  { key: 'createdDate', label: 'Claim Creation Date', group: 'Claim', kind: 'date' },
  { key: 'cptCode', label: 'CPT/HCPCS Code', group: 'Service Line', kind: 'multi', freeSolo: true },
  { key: 'diagnosisCode', label: 'Diagnosis Code', group: 'Service Line', kind: 'multi', freeSolo: true },
  {
    key: 'modifier',
    label: 'Modifier',
    group: 'Service Line',
    kind: 'multi',
    options: COMMON_MODIFIERS,
    freeSolo: true,
  },
  { key: 'orderingProvider', label: 'Ordering Provider', group: 'Service Line', kind: 'multi', freeSolo: true },
  { key: 'ndcCode', label: 'NDC Code', group: 'Service Line', kind: 'multi', freeSolo: true },
  { key: 'drugQuantity', label: 'Drug Quantity', group: 'Service Line', kind: 'amount' },
  { key: 'billed', label: 'Billed', group: 'Balances', kind: 'amount', currency: true },
  { key: 'allowed', label: 'Allowed', group: 'Balances', kind: 'amount', currency: true },
  { key: 'insurancePaid', label: 'Paid by Insurance', group: 'Balances', kind: 'amount', currency: true },
  { key: 'patientPaid', label: 'Paid by Patient', group: 'Balances', kind: 'amount', currency: true },
  { key: 'patientResp', label: 'Patient Responsibility', group: 'Balances', kind: 'amount', currency: true },
  { key: 'claimBalance', label: 'Claim Balance', group: 'Balances', kind: 'amount', currency: true },
];

const FILTER_TYPES_BY_KEY = new Map(CLAIM_FILTER_TYPES.map((def) => [def.key, def]));

const MULTI_OPERATORS = [
  { value: 'includesAny', label: 'includes any of' },
  { value: 'includesAll', label: 'includes all of' },
  { value: 'excludes', label: 'does not include' },
] as const;

const AMOUNT_OPERATORS = [
  { value: 'eq', label: '=' },
  { value: 'ne', label: '≠' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '≤' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '≥' },
] as const;

const DATE_OPERATORS = [
  { value: 'on', label: 'on' },
  { value: 'before', label: 'before' },
  { value: 'after', label: 'after' },
  { value: 'between', label: 'between' },
] as const;

const OPERATORS_BY_KIND: Record<ClaimFilterKind, readonly { value: string; label: string }[]> = {
  multi: MULTI_OPERATORS,
  amount: AMOUNT_OPERATORS,
  date: DATE_OPERATORS,
};

export interface AddedClaimFilter {
  id: string;
  typeKey: string;
  operator: string;
  // Chosen values for 'multi' filters.
  values: string[];
  // The dollar amount for 'amount' filters.
  amount: string;
  // The date, or the range for 'between', for 'date' filters.
  dateFrom: string;
  dateTo: string;
}

let nextFilterId = 0;

function newFilter(def: ClaimFilterTypeDef): AddedClaimFilter {
  nextFilterId += 1;
  return {
    id: `claim-filter-${nextFilterId}`,
    typeKey: def.key,
    operator: OPERATORS_BY_KIND[def.kind][0].value,
    values: [],
    amount: '',
    dateFrom: '',
    dateTo: '',
  };
}

// The filters a fresh claims list starts with. They work like any added filter — removable, with
// conditions — they're just present by default.
export const DEFAULT_CLAIM_FILTER_KEYS = ['arStage', 'status', 'service', 'serviceDate', 'payer'] as const;

export function defaultClaimFilters(): AddedClaimFilter[] {
  return DEFAULT_CLAIM_FILTER_KEYS.map((key) => {
    const def = FILTER_TYPES_BY_KEY.get(key);
    if (!def) throw new Error(`Unknown default claim filter type: ${key}`);
    return newFilter(def);
  });
}

function operatorLabel(kind: ClaimFilterKind, operator: string): string {
  return OPERATORS_BY_KIND[kind].find((op) => op.value === operator)?.label ?? operator;
}

export function isCompleteClaimFilter(filter: AddedClaimFilter): boolean {
  const def = FILTER_TYPES_BY_KEY.get(filter.typeKey);
  if (!def) return false;
  if (def.kind === 'multi') return filter.values.length > 0;
  if (def.kind === 'amount') return filter.amount.trim() !== '';
  return filter.operator === 'between' ? !!filter.dateFrom && !!filter.dateTo : !!filter.dateFrom;
}

export function summarizeClaimFilter(filter: AddedClaimFilter): string {
  const def = FILTER_TYPES_BY_KEY.get(filter.typeKey);
  if (!def) return '';
  // An unset filter doesn't narrow anything, like the old always-visible filters' empty selection.
  if (!isCompleteClaimFilter(filter)) return `${def.label}: All`;
  const op = operatorLabel(def.kind, filter.operator);
  if (def.kind === 'multi') {
    const shown = filter.values.slice(0, 3).join(', ');
    const more = filter.values.length > 3 ? ` +${filter.values.length - 3}` : '';
    return `${def.label} ${op} ${shown}${more}`;
  }
  if (def.kind === 'amount') {
    return `${def.label} ${op} ${def.currency ? '$' : ''}${filter.amount}`;
  }
  if (filter.operator === 'between') {
    return `${def.label} between ${filter.dateFrom} and ${filter.dateTo}`;
  }
  return `${def.label} ${op} ${filter.dateFrom}`;
}

interface FilterEditorProps {
  def: ClaimFilterTypeDef;
  filter: AddedClaimFilter;
  options: string[];
  onChange: (filter: AddedClaimFilter) => void;
  onRemove: () => void;
  onClose: () => void;
}

function FilterEditor({ def, filter, options, onChange, onRemove, onClose }: FilterEditorProps): ReactElement {
  return (
    <Stack spacing={1.5} sx={{ p: 2, width: 340 }}>
      <Typography variant="subtitle2">{def.label}</Typography>
      <TextField
        select
        size="small"
        label="Condition"
        value={filter.operator}
        onChange={(e) => onChange({ ...filter, operator: e.target.value })}
      >
        {OPERATORS_BY_KIND[def.kind].map((op) => (
          <MenuItem key={op.value} value={op.value}>
            {op.label}
          </MenuItem>
        ))}
      </TextField>
      {def.kind === 'multi' && (
        <Autocomplete
          multiple
          freeSolo={def.freeSolo}
          disableCloseOnSelect
          size="small"
          options={options}
          value={filter.values}
          onChange={(_, values) => onChange({ ...filter, values })}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Values"
              placeholder={def.freeSolo ? 'Pick or type, then press Enter' : 'Pick values'}
              autoFocus
            />
          )}
          ChipProps={{ variant: 'outlined', color: filter.operator === 'excludes' ? 'error' : 'primary' }}
        />
      )}
      {def.kind === 'amount' && (
        <TextField
          size="small"
          label="Amount"
          type="number"
          value={filter.amount}
          onChange={(e) => onChange({ ...filter, amount: e.target.value })}
          InputProps={
            def.currency ? { startAdornment: <InputAdornment position="start">$</InputAdornment> } : undefined
          }
          autoFocus
        />
      )}
      {def.kind === 'date' &&
        (filter.operator === 'between' ? (
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              label="From"
              type="date"
              value={filter.dateFrom}
              onChange={(e) => onChange({ ...filter, dateFrom: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
              autoFocus
            />
            <TextField
              size="small"
              label="To"
              type="date"
              value={filter.dateTo}
              onChange={(e) => onChange({ ...filter, dateTo: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
          </Stack>
        ) : (
          <TextField
            size="small"
            label="Date"
            type="date"
            value={filter.dateFrom}
            onChange={(e) => onChange({ ...filter, dateFrom: e.target.value })}
            InputLabelProps={{ shrink: true }}
            autoFocus
          />
        ))}
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
        <Button size="small" color="error" onClick={onRemove}>
          Remove
        </Button>
        <Button size="small" variant="contained" onClick={onClose}>
          Done
        </Button>
      </Box>
    </Stack>
  );
}

interface ClaimFilterBuilderProps {
  filters: AddedClaimFilter[];
  onChange: (filters: AddedClaimFilter[]) => void;
  // Choices the page has loaded for a filter type (payer names, tags, providers, ...).
  optionsByKey?: Partial<Record<string, string[]>>;
  // Called when a filter type's editor opens, so the page can load that type's options.
  onOpenOptions?: (typeKey: string) => void;
}

// "Add filter" plus one editable chip per added filter. The same filter type can be added any
// number of times with different conditions (e.g. tags include A, B and tags exclude C).
export function ClaimFilterBuilder({
  filters,
  onChange,
  optionsByKey,
  onOpenOptions,
}: ClaimFilterBuilderProps): ReactElement {
  const [addAnchorEl, setAddAnchorEl] = useState<HTMLElement | null>(null);
  const [typeQuery, setTypeQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const chipRefs = useRef(new Map<string, HTMLElement>());
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const editing = filters.find((f) => f.id === editingId);
  const editingDef = editing ? FILTER_TYPES_BY_KEY.get(editing.typeKey) : undefined;

  const matchingTypes = CLAIM_FILTER_TYPES.filter((def) =>
    def.label.toLowerCase().includes(typeQuery.trim().toLowerCase())
  );
  const groups = (['Claim', 'Service Line', 'Balances'] as const)
    .map((group) => ({ group, defs: matchingTypes.filter((def) => def.group === group) }))
    .filter(({ defs }) => defs.length > 0);

  const addFilter = (def: ClaimFilterTypeDef): void => {
    const filter = newFilter(def);
    onChange([...filters, filter]);
    setAddAnchorEl(null);
    setTypeQuery('');
    onOpenOptions?.(def.key);
    setEditingId(filter.id);
  };

  const removeFilter = (id: string): void => {
    if (editingId === id) setEditingId(null);
    chipRefs.current.delete(id);
    onChange(filters.filter((f) => f.id !== id));
  };

  const updateFilter = (updated: AddedClaimFilter): void => {
    onChange(filters.map((f) => (f.id === updated.id ? updated : f)));
  };

  return (
    <>
      {filters.map((filter) => {
        const complete = isCompleteClaimFilter(filter);
        return (
          <Chip
            key={filter.id}
            ref={(el: HTMLDivElement | null) => {
              if (el) chipRefs.current.set(filter.id, el);
              else chipRefs.current.delete(filter.id);
            }}
            label={summarizeClaimFilter(filter)}
            variant="outlined"
            color={complete ? 'primary' : 'default'}
            onClick={() => {
              onOpenOptions?.(filter.typeKey);
              setEditingId(filter.id);
            }}
            onDelete={() => removeFilter(filter.id)}
            sx={{ maxWidth: 320 }}
          />
        );
      })}

      <Button
        ref={addButtonRef}
        size="small"
        startIcon={<AddIcon />}
        onClick={(event) => setAddAnchorEl(event.currentTarget)}
      >
        Add filter
      </Button>

      <Popover
        open={!!addAnchorEl}
        anchorEl={addAnchorEl}
        onClose={() => {
          setAddAnchorEl(null);
          setTypeQuery('');
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 1, width: 300 }}>
          <TextField
            autoFocus
            fullWidth
            size="small"
            placeholder="Search filter types..."
            value={typeQuery}
            onChange={(e) => setTypeQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matchingTypes.length === 1) addFilter(matchingTypes[0]);
            }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            }}
          />
          <List dense disablePadding sx={{ maxHeight: 340, overflow: 'auto', mt: 0.5 }}>
            {groups.map(({ group, defs }) => (
              <Box key={group}>
                <ListSubheader disableSticky sx={{ lineHeight: '32px', color: 'primary.dark', fontWeight: 600 }}>
                  {group}
                </ListSubheader>
                {defs.map((def) => (
                  <ListItemButton key={def.key} onClick={() => addFilter(def)}>
                    <ListItemText primary={def.label} />
                  </ListItemButton>
                ))}
              </Box>
            ))}
            {groups.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
                No filters match "{typeQuery}"
              </Typography>
            )}
          </List>
        </Box>
      </Popover>

      <Popover
        open={!!editing && !!editingDef}
        anchorEl={(editingId ? chipRefs.current.get(editingId) : null) ?? addButtonRef.current}
        onClose={() => setEditingId(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        {editing && editingDef && (
          <FilterEditor
            def={editingDef}
            filter={editing}
            options={[...new Set([...(editingDef.options ?? []), ...(optionsByKey?.[editingDef.key] ?? [])])]}
            onChange={updateFilter}
            onRemove={() => removeFilter(editing.id)}
            onClose={() => setEditingId(null)}
          />
        )}
      </Popover>
    </>
  );
}
