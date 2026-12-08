import { Close } from '@mui/icons-material';
import { Box, FormHelperText, IconButton } from '@mui/material';
import { DateTime } from 'luxon';
import { FC, useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  BlankButton,
  DateTimeBlank,
  PopoverBlank,
  SelectBlank,
  Sentence,
  TextBlank,
} from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { IMMUNIZATION_EXTERNAL_SOURCES } from 'utils/lib/fhir/immunization';
import { ImmunizationExternalSource } from 'utils/lib/types/data/immunization/types';
import { ExternalDoseValues, ExternalImmunizationLine, pickExternalDateGiven } from './externalImmunizationLine';
import { manufacturerBlank, pickManufacturer } from './immunizationForm';
import { ImmunizationMenu, immunizationMenuPaperSx } from './ImmunizationMenu';

const SOURCE_OPTIONS = IMMUNIZATION_EXTERNAL_SOURCES.map((source) => ({ value: source.value, label: source.label }));

const toDate = (value: string | undefined): DateTime | null => (value ? DateTime.fromISO(value) : null);

// As an order's sentences, with a grey bar down the left edge: nothing here is ordered or given at this visit.
const LINE_SX = {
  display: 'flex',
  flexDirection: 'column',
  borderLeft: 3,
  borderColor: 'text.disabled',
  pl: 1.5,
} as const;

/** The small "×" after a part of the sentence that takes it away. */
const RemoveButton: FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <IconButton size="small" aria-label={label} onClick={onClick} sx={{ p: '2px', ml: '2px' }}>
    <Close sx={{ fontSize: 16 }} />
  </IconButton>
);

interface ExternalImmunizationSentencesProps {
  line: ExternalImmunizationLine;
  index: number;
  onChange: (next: ExternalImmunizationLine) => void;
  onRemove: () => void;
  /** Shown once a save has been tried. */
  errors: string[];
  readOnly: boolean;
}

/** A dose administered externally: "[vaccine] administered externally on [date given] at [where], from [source]",
 * plus the lot and manufacturer when known. The vaccine is picked from the complete vaccine list: the patient may
 * have had a vaccine the practice does not stock. Saved straight into the history: no order, no stock, no billing,
 * so the lot is typed. */
export const ExternalImmunizationSentences: FC<ExternalImmunizationSentencesProps> = ({
  line,
  index,
  onChange,
  onRemove,
  errors,
  readOnly,
}) => {
  const { details, administrationDetails, external } = line;
  const updateExternal = (patch: ExternalDoseValues): void =>
    onChange({ ...line, external: { ...external, ...patch } });
  const manufacturer = manufacturerBlank(line);
  // The lot sentence is offered as a link, like the instructions, and stays once opened or filled.
  const [lotOpen, setLotOpen] = useState(false);
  const lotShown = lotOpen || !!administrationDetails.lot || !!details.manufacturer || !!administrationDetails.mvx;

  return (
    <Box sx={LINE_SX} data-testid={dataTestIds.orderVaccinePage.externalLine}>
      <Sentence onRemove={readOnly ? undefined : onRemove} removeLabel={`Remove external immunization ${index + 1}`}>
        <Box component="span" sx={{ fontSize: '1.125em' }}>
          <PopoverBlank
            label="immunization"
            title="Immunization"
            // The menu's own field says "Immunization".
            hideTitle
            paperSx={immunizationMenuPaperSx(false)}
            value={details.medication?.name || undefined}
            need
            readOnly={readOnly}
            dataTestId={dataTestIds.orderVaccinePage.externalVaccine}
          >
            {(close) => (
              <ImmunizationMenu
                // never called: without quick picks the menu lists only the vaccines
                onQuickPick={() => undefined}
                onVaccine={(medication) => {
                  onChange({ ...line, details: { ...details, medication } });
                  close();
                }}
              />
            )}
          </PopoverBlank>
        </Box>{' '}
        <Box component="strong" sx={{ fontWeight: 500 }}>
          administered externally
        </Box>{' '}
        on{' '}
        <DateTimeBlank
          kind="date"
          label="date given"
          value={line.unfinishedDateGiven ?? toDate(external.dateGiven)}
          onChange={(next) => onChange(pickExternalDateGiven(line, next))}
          readOnly={readOnly}
          dataTestId={dataTestIds.orderVaccinePage.externalDate}
        />{' '}
        at{' '}
        <TextBlank
          label="where"
          value={external.place}
          onChange={(place) => updateExternal({ place })}
          readOnly={readOnly}
          dataTestId={dataTestIds.orderVaccinePage.externalPlace}
        />
        , from{' '}
        <SelectBlank
          label="source"
          title="Source"
          options={SOURCE_OPTIONS}
          value={external.source}
          onChange={(source) =>
            updateExternal({ source: (source as ImmunizationExternalSource | undefined) ?? undefined })
          }
          readOnly={readOnly}
          clearable
          dataTestId={dataTestIds.orderVaccinePage.externalSource}
        />
        .
      </Sentence>

      {lotShown ? (
        <Sentence>
          Lot{' '}
          <TextBlank
            label="lot number"
            value={administrationDetails.lot}
            onChange={(lot) => onChange({ ...line, administrationDetails: { ...administrationDetails, lot } })}
            readOnly={readOnly}
            dataTestId={dataTestIds.orderVaccinePage.externalLot}
          />
          , made by{' '}
          <SelectBlank
            label="manufacturer"
            title="Manufacturer"
            options={manufacturer.options}
            value={manufacturer.value}
            onChange={(mvx) => onChange({ ...line, ...pickManufacturer(line, mvx) })}
            readOnly={readOnly}
            clearable
            verbatim
            dataTestId={dataTestIds.orderVaccinePage.externalManufacturer}
          />
          {/* "Merck and Co., Inc." already ends the sentence. */}
          {manufacturer.label?.endsWith('.') ? null : '.'}
          {!readOnly && (
            <RemoveButton
              label="Remove lot"
              onClick={() => {
                setLotOpen(false);
                onChange({
                  ...line,
                  details: { ...details, manufacturer: '' },
                  administrationDetails: { ...administrationDetails, lot: '', mvx: '' },
                });
              }}
            />
          )}
        </Sentence>
      ) : (
        !readOnly && (
          <Sentence>
            <BlankButton label="+ lot and manufacturer" ghost readOnly={readOnly} onClick={() => setLotOpen(true)} />
          </Sentence>
        )
      )}

      {errors.length > 0 && (
        <FormHelperText error role="alert" sx={{ mt: 0.5 }}>
          {errors.join('. ')}.
        </FormHelperText>
      )}
    </Box>
  );
};
