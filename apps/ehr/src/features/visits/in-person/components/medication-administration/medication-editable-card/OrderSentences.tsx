import { Close } from '@mui/icons-material';
import MedicationIcon from '@mui/icons-material/Medication';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { Box, Button, FormHelperText, IconButton, Tooltip } from '@mui/material';
import { FC, Fragment, useId, useMemo } from 'react';
import {
  addCptCode,
  CptCodeEntry,
  CptCodeSearch,
  designateMedicationCptCode,
  removeCptCode,
} from 'src/components/input/CptCodesInput';
import { IN_HOUSE_CONTAINED_MEDICATION_ID } from 'utils/lib/types/api/medication-administration.constants';
import { ExtendedMedicationDataForResponse, MedicationData } from 'utils/lib/types/api/medication-administration.types';
import { dataTestIds } from '../../../../../../constants/data-test-ids';
import {
  QuickPickMenuItem,
  QuickPickSearchMenu,
  quickPickSearchMenuPaperSx,
} from '../../../../shared/components/QuickPickSearchMenu';
import { OrderFieldsSelectsOptions } from '../../../hooks/useGetFieldOptions';
import { BlankOption, PopoverBlank, SelectBlank, Sentence, TextBlank } from '../../procedures/narrative/InlineBlanks';
import { MedicationFieldType } from './fieldsConfig';
import { OTHER_SEPARATOR, POPULAR_SEPARATOR } from './MedicationCardField';

type ScalarField = Exclude<MedicationFieldType, 'location' | 'effectiveDateTime' | 'expDate' | 'lotNumber' | 'dose'>;

interface OrderSentencesProps {
  medication?: ExtendedMedicationDataForResponse;
  isEditable: boolean;
  isRequired: (field: MedicationFieldType) => boolean;
  getFieldValue: <Field extends keyof MedicationData>(
    field: Field,
    type?: string
  ) => MedicationData[Field] | '' | undefined;
  onFieldValueChange: <Field extends keyof MedicationData>(field: Field, value: MedicationData[Field]) => void;
  ndcError?: string;
  selectsOptions: OrderFieldsSelectsOptions;
  quickPicks: QuickPickMenuItem[];
  quickPicksLoading: boolean;
  onSaveAsQuickPick?: () => void;
}

export const OrderSentences: FC<OrderSentencesProps> = ({
  medication,
  isEditable,
  isRequired,
  getFieldValue,
  onFieldValueChange,
  ndcError,
  selectsOptions,
  quickPicks,
  quickPicksLoading,
  onSaveAsQuickPick,
}) => {
  const readOnly = !isEditable;
  const ndcErrorId = useId();
  const testId = dataTestIds.orderMedicationPage.inputField;
  const text = (field: ScalarField): string | undefined => {
    const value = getFieldValue(field);
    return value ? String(value) : undefined;
  };
  const change = (field: MedicationFieldType, value: string | number | undefined): void =>
    onFieldValueChange(field, value);

  const medicationId = text('medicationId');
  const medicationLabel =
    medicationId === IN_HOUSE_CONTAINED_MEDICATION_ID && medication?.medicationName
      ? medication.medicationName
      : selectsOptions.medicationId.options.find((option) => option.value === medicationId)?.label;

  const routeOptions = useMemo((): BlankOption[] => {
    let group: string | undefined;
    const options: BlankOption[] = [];
    for (const option of selectsOptions.route.options) {
      if (option.value === POPULAR_SEPARATOR || option.value === OTHER_SEPARATOR) {
        group = option.label;
        continue;
      }
      options.push({ value: option.value, label: option.label.replace(/\s+route$/i, ''), group });
    }
    return options;
  }, [selectsOptions.route.options]);

  const associatedDx = text('associatedDx');
  const diagnosisLabel = selectsOptions.associatedDx.options.find((option) => option.value === associatedDx)?.label;
  const doseValue = getFieldValue('dose');

  return (
    <>
      <Sentence>
        Give{' '}
        <PopoverBlank
          label="medication"
          title="Medication"
          hideTitle
          paperSx={quickPickSearchMenuPaperSx()}
          value={medicationLabel}
          need={isRequired('medicationId')}
          readOnly={readOnly}
          dataTestId={testId('medicationId')}
        >
          {(close) => (
            <QuickPickSearchMenu
              label="Medication"
              itemsHeading="Medications"
              items={selectsOptions.medicationId.options.map((option) => ({
                key: option.value,
                label: option.label,
                onSelect: () => {
                  change('medicationId', option.value);
                  close();
                },
              }))}
              itemsLoading={selectsOptions.medicationId.status !== 'loaded'}
              itemsLoadingText="Loading medications…"
              noItemsText="No medications match"
              quickPicks={quickPicks.map((quickPick) => ({
                ...quickPick,
                onSelect: () => {
                  quickPick.onSelect();
                  close();
                },
              }))}
              quickPicksLoading={quickPicksLoading}
            />
          )}
        </PopoverBlank>
        ,{' '}
        <TextBlank
          label="dose"
          kind="number"
          min={0}
          value={doseValue === '' ? undefined : doseValue}
          onChange={(raw) => change('dose', raw)}
          readOnly={readOnly}
          need={isRequired('dose')}
          dataTestId={testId('dose')}
        />{' '}
        <SelectBlank
          label="units"
          title="Units"
          options={selectsOptions.units.options}
          value={text('units')}
          onChange={(value) => change('units', value ?? '')}
          readOnly={readOnly}
          need={isRequired('units')}
          verbatim
          clearable
          dataTestId={testId('units')}
        />
        , by the{' '}
        <SelectBlank
          label="route"
          title="Route"
          options={routeOptions}
          value={text('route')}
          onChange={(value) => change('route', value ?? '')}
          readOnly={readOnly}
          need={isRequired('route')}
          verbatim
          clearable
          dataTestId={testId('route')}
        />{' '}
        route.
      </Sentence>
      <Sentence>
        Diagnosis:{' '}
        {associatedDx && diagnosisLabel ? (
          <Box component="span" data-testid={testId('associatedDx')}>
            <Box component="span" sx={{ color: 'primary.main', fontWeight: 500 }}>
              {diagnosisLabel}
            </Box>
            {isEditable && (
              <IconButton
                size="small"
                aria-label={`Remove ${diagnosisLabel}`}
                onClick={() => change('associatedDx', '')}
                sx={{ p: '2px', ml: '2px' }}
              >
                <Close sx={{ fontSize: 16 }} />
              </IconButton>
            )}
          </Box>
        ) : (
          <SelectBlank
            label="add diagnosis"
            title="Diagnosis"
            options={selectsOptions.associatedDx.options}
            value={undefined}
            onChange={(value) => change('associatedDx', value ?? '')}
            readOnly={readOnly}
            need={isRequired('associatedDx')}
            verbatim
            emptyText="No diagnoses on this visit"
            dataTestId={testId('associatedDx')}
          />
        )}
      </Sentence>
      <Sentence>
        Product: NDC{' '}
        <TextBlank
          label="NDC"
          value={text('ndc')}
          onChange={(raw) => change('ndc', raw)}
          readOnly={readOnly}
          need={isRequired('ndc')}
          dataTestId={testId('ndc')}
          invalid={Boolean(ndcError)}
          describedBy={ndcError ? ndcErrorId : undefined}
        />
        , made by{' '}
        <TextBlank
          label="manufacturer"
          value={text('manufacturer')}
          onChange={(raw) => change('manufacturer', raw)}
          readOnly={readOnly}
          need={isRequired('manufacturer')}
          dataTestId={testId('manufacturer')}
        />
        .
      </Sentence>
      {ndcError && (
        <FormHelperText id={ndcErrorId} error>
          {ndcError}
        </FormHelperText>
      )}
      <Sentence>
        Ordered by{' '}
        <SelectBlank
          label="ordered by"
          title="Ordered by"
          options={selectsOptions.providerId.options}
          value={text('providerId')}
          onChange={(value) => change('providerId', value ?? '')}
          readOnly={readOnly}
          need={isRequired('providerId')}
          verbatim
          clearable
          emptyText={selectsOptions.providerId.status === 'loaded' ? 'No providers' : 'Loading…'}
          dataTestId={testId('providerId')}
        />
        .
      </Sentence>
      {onSaveAsQuickPick && (
        <Button
          size="small"
          startIcon={<SaveOutlinedIcon />}
          onClick={onSaveAsQuickPick}
          sx={{ alignSelf: 'flex-start', textTransform: 'none' }}
        >
          Save as quick pick
        </Button>
      )}
    </>
  );
};

interface BillingSentencesProps {
  cptCodes: CptCodeEntry[];
  onCptCodesChange: (codes: CptCodeEntry[]) => void;
  isEditable: boolean;
  billableUnitSizeInput: string;
  onBillableUnitSizeChange: (value: string) => void;
  doseUnitsLabel: string;
  billableUnits: number;
}

export const BillingSentences: FC<BillingSentencesProps> = ({
  cptCodes,
  onCptCodesChange,
  isEditable,
  billableUnitSizeInput,
  onBillableUnitSizeChange,
  doseUnitsLabel,
  billableUnits,
}) => (
  <>
    <Sentence>
      CPT / HCPCS codes:{' '}
      {cptCodes.map((code, index) => (
        <Fragment key={code.code}>
          {index > 0 && '; '}
          <Box component="span">
            {code.isMedication ? (
              <Tooltip title="This code is the medication">
                <MedicationIcon color="primary" sx={{ fontSize: 18, verticalAlign: '-3px' }} />
              </Tooltip>
            ) : (
              isEditable && (
                <Tooltip title="Mark as medication">
                  <IconButton
                    size="small"
                    aria-label={`Mark ${code.code} as the medication`}
                    onClick={() => onCptCodesChange(designateMedicationCptCode(cptCodes, code.code))}
                    sx={{ p: '2px' }}
                  >
                    <MedicationOutlinedIcon color="disabled" sx={{ fontSize: 18 }} />
                  </IconButton>
                </Tooltip>
              )
            )}{' '}
            <Box component="span" sx={{ color: 'primary.main', fontWeight: 500 }}>
              {code.code} {code.display}
            </Box>
            {isEditable && (
              <IconButton
                size="small"
                aria-label={`Remove ${code.code}`}
                onClick={() => onCptCodesChange(removeCptCode(cptCodes, code.code, true))}
                sx={{ p: '2px', ml: '2px' }}
              >
                <Close sx={{ fontSize: 16 }} />
              </IconButton>
            )}
          </Box>
        </Fragment>
      ))}{' '}
      {isEditable ? (
        <PopoverBlank
          label={cptCodes.length ? '+ another' : 'add CPT / HCPCS code'}
          title="CPT / HCPCS code"
          ghost={cptCodes.length > 0}
          readOnly={false}
        >
          {(close) => (
            <Box sx={{ width: 360, maxWidth: '100%', pt: 1 }}>
              <CptCodeSearch
                autoFocus
                onPick={(code) => {
                  onCptCodesChange(addCptCode(cptCodes, code, true));
                  close();
                }}
              />
            </Box>
          )}
        </PopoverBlank>
      ) : (
        cptCodes.length === 0 && (
          <Box component="span" sx={{ color: 'text.secondary' }}>
            none
          </Box>
        )
      )}
    </Sentence>
    <Sentence>
      Billed in units of{' '}
      <TextBlank
        label="Billable unit size"
        placeholder="size"
        value={billableUnitSizeInput}
        onChange={onBillableUnitSizeChange}
        readOnly={!isEditable}
      />{' '}
      {doseUnitsLabel || (
        <Box component="span" sx={{ color: 'text.secondary' }}>
          (units)
        </Box>
      )}
      :{' '}
      <Box component="span" sx={{ fontWeight: 500 }}>
        {billableUnits}
      </Box>{' '}
      billable units.
    </Sentence>
  </>
);
