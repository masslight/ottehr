import { Add } from '@mui/icons-material';
import { Box, Button } from '@mui/material';
import { FC, Fragment, ReactNode } from 'react';
import { LACERATION_CLOSURE, lacerationFamily } from 'utils/lib/procedure-coding/families/laceration';
import { ProcedureFamilyModel } from 'utils/lib/procedure-coding/model.types';
import {
  CodingField,
  FlatCodingField,
  getStructuredFieldsData,
  MultiCodingField,
  readRows,
  RowsCodingField,
  StructuredFacts,
  StructuredRow,
  StructuredValue,
} from 'utils/lib/procedure-coding/structured-fields';
import { ClockTimeBlank, MultiBlank, SectionLabel, SelectBlank, Sentence, TextBlank } from './InlineBlanks';

const YES_NO = ['yes', 'no'];

/** One coding field as an inline blank. Checkboxes become a yes/no pick so the sentence stays readable.
 * Needed cues come from display metadata, independently of whether the answer is a detail. */
interface FieldBlankOptions {
  /** Flag a details field as required when the sentence treats it as part of the main answer. */
  need?: boolean;
  /** Shorter placeholder for an input blank; the field label stays its accessible name. */
  placeholder?: string;
  /** Wording for the blank and its popover when the field's own label reads wrong in the sentence. */
  label?: string;
  ordered?: boolean;
}

function fieldBlank(
  field: FlatCodingField,
  current: StructuredValue | string[],
  change: (next: StructuredValue | string[]) => void,
  readOnly: boolean,
  options: FieldBlankOptions = {}
): ReactNode {
  const need = options.need ?? field.neededForCoding === true;
  const label = options.label ?? field.label;
  if (field.kind === 'multi') {
    const values = Array.isArray(current) ? current : [];
    return (
      <MultiBlank
        label={label.toLowerCase()}
        title={label}
        options={field.options}
        values={values}
        onChange={(next) => change(withExclusiveOption(field, values, next))}
        readOnly={readOnly}
        need={need}
      />
    );
  }
  if (field.kind === 'checkbox')
    return (
      <SelectBlank
        label={label.toLowerCase()}
        title={label}
        options={YES_NO}
        value={current === true ? 'yes' : current === false ? 'no' : undefined}
        onChange={(value) => change(value === undefined ? undefined : value === 'yes')}
        readOnly={readOnly}
        helperText={field.helperText}
        need={need}
      />
    );
  if (field.kind === 'select')
    return (
      <SelectBlank
        label={label.toLowerCase()}
        title={label}
        options={
          options.ordered
            ? field.options
            : [...field.options].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        }
        value={typeof current === 'string' ? current : undefined}
        onChange={change}
        readOnly={readOnly}
        need={need}
        clearable
        helperText={field.helperText}
      />
    );
  if (field.kind === 'time')
    return (
      <ClockTimeBlank
        label={label.toLowerCase()}
        value={typeof current === 'string' ? current : undefined}
        onChange={change}
        readOnly={readOnly}
        need={need}
      />
    );
  return (
    <TextBlank
      label={label.toLowerCase()}
      placeholder={options.placeholder}
      kind={field.kind}
      value={typeof current === 'string' || typeof current === 'number' ? current : undefined}
      onChange={(raw) => change(raw === '' ? undefined : field.kind === 'number' ? Number(raw) : raw)}
      readOnly={readOnly}
      need={need}
      min={field.kind === 'number' ? field.min : undefined}
      max={field.kind === 'number' ? field.max : undefined}
      step={field.kind === 'number' ? field.step : undefined}
    />
  );
}

const withExclusiveOption = (field: MultiCodingField, previous: readonly string[], next: string[]): string[] => {
  const added = next.find((value) => !previous.includes(value));
  if (field.exclusive === undefined || added === undefined) return next;
  return added === field.exclusive ? [added] : next.filter((value) => value !== field.exclusive);
};

const codingNeed = (
  field: FlatCodingField,
  answers: StructuredFacts | StructuredRow,
  parent?: StructuredFacts
): boolean =>
  typeof field.neededForCoding === 'function' ? field.neededForCoding(answers, parent) : field.neededForCoding === true;

interface RowRenderArgs {
  row: StructuredRow;
  readOnly: boolean;
  /** Blank for one of the row's fields, or null when its `visible` condition hides it. */
  blank: (key: string, options?: FieldBlankOptions) => ReactNode;
  /** The row's `details: true` fields: checkboxes behind a "+ details" popover, the rest as label/blank pieces.
   * Keys the sentence already places with `blank` are left out. */
  details: (placedKeys?: readonly string[]) => ReactNode;
}

interface MainRenderArgs {
  answers: StructuredFacts;
  readOnly: boolean;
  pieces: (keys: readonly string[], options?: FieldBlankOptions) => ReactNode;
  details: (placedKeys?: readonly string[]) => ReactNode;
  update: (next: StructuredFacts) => void;
}

interface Props {
  family: ProcedureFamilyModel;
  value: StructuredFacts;
  onChange: (value: StructuredFacts) => void;
  readOnly: boolean;
  medicationUsed?: string;
  renderMain?: (args: MainRenderArgs) => ReactNode;
  /** Hand-written sentence for a repeating group; the generic "label: [blank]" wording is the default. */
  renderRow?: (args: RowRenderArgs) => ReactNode;
  /** Laceration details use a compact optional picker; other families spell out each answer. */
  compactDetails?: boolean;
}

/** Turns a coding family's field definitions into sentences with inline blanks. The visibility, defaults and
 * answer normalisation are the same calls the old structured form made, so the engine sees identical facts. */
export const CodingFieldSentences: FC<Props> = ({
  family,
  value,
  onChange,
  readOnly,
  medicationUsed,
  renderMain,
  renderRow,
  compactDetails = false,
}) => {
  const pieces = (
    fields: readonly FlatCodingField[],
    answers: StructuredFacts | StructuredRow,
    update: (next: StructuredFacts | StructuredRow) => void,
    options?: FieldBlankOptions,
    parent?: StructuredFacts
  ): ReactNode =>
    fields.map((field, index) => (
      <Fragment key={field.key}>
        {index > 0 && '; '}
        {field.labelFor?.(answers) ?? field.label}:{' '}
        {fieldBlank(
          field,
          answers[field.key] as StructuredValue | string[],
          (next) => update({ ...answers, [field.key]: next }),
          readOnly,
          { need: codingNeed(field, answers, parent), label: field.labelFor?.(answers) ?? field.label, ...options }
        )}
      </Fragment>
    ));

  const detailsPieces = (
    fields: readonly FlatCodingField[],
    answers: StructuredFacts | StructuredRow,
    update: (next: StructuredFacts | StructuredRow) => void,
    parent?: StructuredFacts
  ): ReactNode => {
    if (!fields.length) return null;
    if (!compactDetails) return <>{pieces(fields, answers, update, undefined, parent)}.</>;
    const checkboxes = fields.filter((field) => field.kind === 'checkbox');
    const others = fields.filter((field) => field.kind !== 'checkbox');
    const chosen = checkboxes.filter((field) => answers[field.key] === true).map((field) => field.key);
    if (readOnly && !chosen.length && !others.some((field) => answers[field.key] !== undefined)) return null;
    return (
      <>
        {checkboxes.length > 0 && (
          <>
            {chosen.length > 0 && 'Details: '}
            <MultiBlank
              label="details"
              title="Details (optional)"
              ghost
              options={checkboxes.map((field) => ({ value: field.key, label: field.label }))}
              values={chosen}
              onChange={(keys) =>
                update({
                  ...answers,
                  ...Object.fromEntries(checkboxes.map((field) => [field.key, keys.includes(field.key)])),
                })
              }
              readOnly={readOnly}
            />
            {chosen.length > 0 && '.'}
          </>
        )}
        {others.length > 0 && <> {pieces(others, answers, update)}.</>}
      </>
    );
  };

  const render = (
    fields: readonly CodingField[],
    answers: StructuredFacts,
    update: (next: StructuredFacts) => void
  ): ReactNode => {
    const displayed = getStructuredFieldsData({ structuredFacts: answers }, fields);
    const visible = fields.filter((field) => !field.visible || field.visible(displayed));
    const flat = visible.filter((field): field is FlatCodingField => field.kind !== 'rows');
    const rows = visible.filter((field): field is RowsCodingField => field.kind === 'rows');
    const main = flat.filter((field) => !field.details);
    const details = flat.filter((field) => field.details);
    const scalarUpdate = (next: StructuredFacts | StructuredRow): void => update(next as StructuredFacts);
    const byKey = (keys: readonly string[]): FlatCodingField[] =>
      keys.flatMap((key) => flat.filter((field) => field.key === key));
    return (
      <>
        {renderMain
          ? renderMain({
              answers: displayed,
              readOnly,
              pieces: (keys, options) => pieces(byKey(keys), displayed, scalarUpdate, options),
              details: (placedKeys = []) =>
                detailsPieces(
                  details.filter((field) => !placedKeys.includes(field.key)),
                  displayed,
                  scalarUpdate
                ),
              update,
            })
          : (main.length > 0 || details.length > 0) && (
              <Sentence>
                {pieces(main, displayed, scalarUpdate)}
                {main.length > 0 && '. '}
                {detailsPieces(details, displayed, scalarUpdate)}
              </Sentence>
            )}
        {rows.map((field) => renderRows(field, displayed, update))}
      </>
    );
  };

  const renderRows = (
    field: RowsCodingField,
    answers: StructuredFacts,
    update: (next: StructuredFacts) => void
  ): ReactNode => {
    // The page feeds this component through resolveFamilyFacts, and every family that has a
    // repeating group opens with one row ready to fill, so the ordinary visit needs no "Add" click.
    // This fallback is only for a value that arrives without rows.
    const rows = readRows(answers, field.key);
    const change = (next: StructuredRow[]): void => update({ ...answers, [field.key]: next });
    return (
      <Box key={field.key} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        {rows.map((row, index) => {
          const displayed = getStructuredFieldsData({ structuredFacts: row }, field.fields, answers) as StructuredRow;
          const visible = field.fields.filter((child) => !child.visible || child.visible(displayed, answers));
          const rowUpdate = (next: StructuredFacts | StructuredRow): void =>
            change(rows.map((r, i) => (i === index ? (next as StructuredRow) : r)));
          const blank = (key: string, options?: FieldBlankOptions): ReactNode => {
            const child = visible.find((item) => item.key === key);
            return child
              ? fieldBlank(child, displayed[key], (next) => rowUpdate({ ...displayed, [key]: next }), readOnly, {
                  need: codingNeed(child, displayed, answers),
                  label: child.labelFor?.(displayed) ?? child.label,
                  ...options,
                })
              : null;
          };
          const details = (placedKeys: readonly string[] = []): ReactNode =>
            detailsPieces(
              visible.filter((child) => child.details && !placedKeys.includes(child.key)),
              displayed,
              rowUpdate,
              answers
            );
          return (
            <Sentence
              key={index}
              onRemove={readOnly ? undefined : () => change(rows.filter((_, i) => i !== index))}
              removeLabel={`Remove ${field.rowLabel} ${index + 1}`}
            >
              {renderRow ? (
                renderRow({ row: displayed, readOnly, blank, details })
              ) : (
                <>
                  {field.rowLabel} {index + 1}:{' '}
                  {pieces(
                    visible.filter((child) => !child.details),
                    displayed,
                    rowUpdate,
                    undefined,
                    answers
                  )}
                  . {details()}
                </>
              )}
            </Sentence>
          );
        })}
        {!readOnly && (
          <Button
            size="small"
            startIcon={<Add />}
            sx={{ alignSelf: 'flex-start', textTransform: 'none' }}
            onClick={() =>
              change([
                ...rows,
                {
                  ...Object.fromEntries(
                    field.fields.filter((f) => f.defaultValue !== undefined).map((f) => [f.key, f.defaultValue])
                  ),
                  ...(field.key === 'administrations' && medicationUsed ? { drug: medicationUsed } : {}),
                },
              ])
            }
          >
            Add {rows.length ? 'another ' : ''}
            {field.rowLabel.toLowerCase()}
          </Button>
        )}
      </Box>
    );
  };

  // A field with a section starts a headed group; the fields after it join that group.
  const groups: CodingField[][] = [];
  for (const field of family.fields)
    if (field.section || !groups.length) groups.push([field]);
    else groups[groups.length - 1].push(field);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {groups.map((group) => (
        <Fragment key={group[0].key}>
          {group[0].section && <SectionLabel>{group[0].section}</SectionLabel>}
          {render(group, value, (next) => onChange(getStructuredFieldsData({ structuredFacts: next }, family.fields)))}
        </Fragment>
      ))}
    </Box>
  );
};

/** Wounds use family field keys; closure material and count remain optional. */
const LacerationSentences: FC<Omit<Props, 'renderRow'>> = (props) => (
  <CodingFieldSentences
    {...props}
    compactDetails
    renderRow={({ row, readOnly, blank, details }) => {
      const open = row.closure === LACERATION_CLOSURE.Open;
      const count = blank('sutureCount');
      return (
        <>
          {/* The family calls this "Closure"; in the sentence that read as the closure material. */}
          {open && 'Wound left '}
          {blank('closure', { label: 'Repair type' })}
          {open ? ': a ' : ' repair of a '}
          {blank('length')} cm laceration of the {blank('site')} ({blank('side')})
          {!open && <>, closed with {blank('material', { placeholder: 'material' })}</>}
          {count && !(readOnly && row.sutureCount === undefined) && <> ({count} sutures/staples)</>}.{' '}
          {details(open ? [] : ['sutureCount', 'material'])}
        </>
      );
    }}
  />
);

export const ProcedureFamilySentences: FC<Omit<Props, 'renderRow' | 'compactDetails'>> = (props) =>
  props.family.id === lacerationFamily.id ? <LacerationSentences {...props} /> : <CodingFieldSentences {...props} />;
