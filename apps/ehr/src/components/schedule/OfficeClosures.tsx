import DeleteIcon from '@mui/icons-material/Delete';
import {
  Box,
  Button,
  FormControl,
  FormControlLabel,
  IconButton,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement } from 'react';
import {
  BlankButton,
  DateTimeBlank,
  SelectBlank,
  Sentence,
} from '../../features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { OVERRIDE_DATE_FORMAT } from '../../helpers/formatDateTime';
import { Closure, ClosureType } from '../../types/types';
import DateSearch from '../DateSearch';

interface OfficeClosuresProps {
  closures: Closure[] | undefined;
  setClosures: (closures: Closure[] | undefined) => void;
  /** Provider schedules: "Closed [on] [date]." or "Closed [from] [date] to [date]." instead of the table. */
  sentences?: boolean;
}

const CLOSURE_KINDS = [
  { value: ClosureType.OneDay, label: 'on' },
  { value: ClosureType.Period, label: 'from' },
];

const toDate = (value: string): DateTime | null => {
  const date = DateTime.fromFormat(value, OVERRIDE_DATE_FORMAT);
  return date.isValid ? date : null;
};
const fromDate = (date: DateTime | null): string => (date?.isValid ? date.toFormat(OVERRIDE_DATE_FORMAT) : '');

export default function OfficeClosures({ closures, setClosures, sentences }: OfficeClosuresProps): ReactElement {
  function handleUpdateClosures(index: number, newClosure: Closure): void {
    const newClosures: Closure[] | undefined = closures?.map((closureTemp, indexTemp) => {
      if (index === indexTemp) {
        return newClosure;
      } else {
        return closureTemp;
      }
    });
    setClosures(newClosures);
  }

  const addClosure = (): void => {
    const defaultClosure = { start: '', end: '', type: ClosureType.OneDay };
    setClosures([...(closures ?? []), defaultClosure]);
  };

  if (sentences) {
    return (
      <Box marginTop={5}>
        <Typography variant="h4" color="primary.dark">
          Closed Dates
        </Typography>
        <Typography variant="body1" color="black" marginTop={2}>
          The provider isn't booked on these dates.
        </Typography>
        <Stack spacing={0.5} sx={{ marginTop: 3 }} data-testid="provider-closures">
          {!closures?.length && (
            <Typography variant="body1" color="text.secondary">
              No closed dates.
            </Typography>
          )}
          {closures?.map((closure, index) => (
            <Box key={`closure-${index}`} sx={{ width: 'fit-content', maxWidth: '100%' }}>
              <Sentence
                onRemove={() => setClosures(closures.filter((__, i) => i !== index))}
                removeLabel="Remove this closed date"
              >
                Closed{' '}
                <SelectBlank
                  label="One day or period"
                  options={CLOSURE_KINDS}
                  value={closure.type}
                  verbatim
                  onChange={(type) =>
                    handleUpdateClosures(index, {
                      ...closure,
                      type: type as ClosureType,
                      end: type === ClosureType.OneDay ? '' : closure.end,
                    })
                  }
                  readOnly={false}
                />{' '}
                <DateTimeBlank
                  kind="date"
                  label={closure.type === ClosureType.Period ? 'Start date' : 'Date'}
                  value={toDate(closure.start)}
                  onChange={(date) => handleUpdateClosures(index, { ...closure, start: fromDate(date) })}
                  readOnly={false}
                  need
                />
                {closure.type === ClosureType.Period && (
                  <>
                    {' '}
                    to{' '}
                    <DateTimeBlank
                      kind="date"
                      label="End date"
                      value={toDate(closure.end)}
                      onChange={(date) => handleUpdateClosures(index, { ...closure, end: fromDate(date) })}
                      readOnly={false}
                      need
                    />
                  </>
                )}
                .
              </Sentence>
            </Box>
          ))}
        </Stack>
        <Typography component="div" variant="body2" marginTop={2}>
          <BlankButton ghost label="+ closed date" readOnly={false} onClick={addClosure} />
        </Typography>
      </Box>
    );
  }

  return (
    <Box marginTop={5}>
      <Typography variant="h4" color="primary.dark">
        Closed Dates
      </Typography>
      <Typography variant="body1" color="black" marginTop={2}>
        This override should be utilized when the facility is closed for the whole day and will not be opening at all.
      </Typography>
      <Table sx={{ marginTop: 3, tableLayout: 'fixed' }}>
        <TableHead>
          <TableRow key="closures-table-headers" sx={{ height: '40px' }}>
            <TableCell sx={{ fontWeight: 'bold' }}>Type</TableCell>
            <TableCell sx={{ fontWeight: 'bold' }}>Start Date</TableCell>
            <TableCell sx={{ fontWeight: 'bold' }}>End Date</TableCell>
            {/* empty header for delete icon */}
            <TableCell sx={{ width: '10%' }}></TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {closures &&
            closures
              .sort((d1: Closure, d2: Closure): number => {
                return (
                  DateTime.fromFormat(d1.start, OVERRIDE_DATE_FORMAT).toSeconds() -
                  DateTime.fromFormat(d2.start, OVERRIDE_DATE_FORMAT).toSeconds()
                );
              })
              .map((closure, index) => {
                return (
                  <TableRow key={`closure-${index}`}>
                    <TableCell>
                      <FormControl required>
                        <RadioGroup
                          value={closure.type || undefined}
                          row
                          name="closureType"
                          onChange={(e) => {
                            handleUpdateClosures(index, {
                              start: closure.start,
                              end: e.target.value === ClosureType.OneDay ? '' : closure.end,
                              type: e.target.value,
                            } as Closure);
                          }}
                        >
                          <FormControlLabel
                            value={ClosureType.OneDay}
                            control={<Radio />}
                            label="One day"
                            required
                            sx={{ '.MuiFormControlLabel-asterisk': { display: 'none' } }}
                          />
                          <FormControlLabel
                            value={ClosureType.Period}
                            control={<Radio />}
                            label="Period"
                            required
                            sx={{ '.MuiFormControlLabel-asterisk': { display: 'none' } }}
                          />
                        </RadioGroup>
                      </FormControl>
                    </TableCell>
                    <TableCell>
                      <DateSearch
                        date={DateTime.fromFormat(closure.start, OVERRIDE_DATE_FORMAT)}
                        setDate={(date) => {
                          handleUpdateClosures(index, {
                            start: date?.toFormat(OVERRIDE_DATE_FORMAT) ?? '',
                            end: closure.end,
                            type: closure.type,
                          });
                        }}
                        required
                        closeOnSelect
                        small
                      ></DateSearch>
                    </TableCell>
                    <TableCell>
                      <DateSearch
                        date={closure.end ? DateTime.fromFormat(closure.end, OVERRIDE_DATE_FORMAT) : null}
                        required={closure.type === ClosureType.Period}
                        disabled={closure.type === ClosureType.OneDay}
                        disableDates={(day: DateTime) =>
                          day <= DateTime.fromFormat(closure.start, OVERRIDE_DATE_FORMAT)
                        }
                        setDate={(date) => {
                          handleUpdateClosures(index, {
                            start: closure.start,
                            end: date?.toFormat(OVERRIDE_DATE_FORMAT) ?? '',
                            type: closure.type,
                          });
                        }}
                        closeOnSelect
                        small
                      ></DateSearch>
                    </TableCell>
                    <TableCell>
                      <IconButton
                        color="error"
                        onClick={() => {
                          const deleteIndex = closures.indexOf(closure);
                          const closuresDeepClone: Closure[] = JSON.parse(JSON.stringify(closures));
                          closuresDeepClone.splice(deleteIndex, 1);
                          setClosures(closuresDeepClone);
                        }}
                      >
                        <DeleteIcon />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}
        </TableBody>
      </Table>

      <Button
        variant="outlined"
        color="primary"
        sx={{
          borderRadius: '50px',
          textTransform: 'none',
          height: 36,
          fontWeight: 'bold',
          marginTop: 3,
        }}
        onClick={addClosure}
      >
        Add closed date
      </Button>
    </Box>
  );
}
