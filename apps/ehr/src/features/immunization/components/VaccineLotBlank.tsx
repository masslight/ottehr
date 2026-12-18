import { Box, Chip, List, ListItemButton, ListItemText, TextField } from '@mui/material';
import { DateTime } from 'luxon';
import { FC, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { formatQuantity, FundingSourceChip } from 'src/features/admin/inventory/inventory.helpers';
import { PopoverBlank } from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { sortInventoryLotsForPicking } from 'utils/lib/fhir/medication-inventory';
import { INVENTORY_MARKER_LABELS, InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';

interface VaccineLotBlankProps {
  lots: InventoryLot[];
  value: string | undefined;
  isPicked: (lot: InventoryLot) => boolean;
  need?: boolean;
  onPick: (lot: InventoryLot) => void;
  onType: (lot: string) => void;
  dataTestId?: string;
}

export const VaccineLotBlank: FC<VaccineLotBlankProps> = ({
  lots,
  value,
  isPicked,
  need,
  onPick,
  onType,
  dataTestId,
}) => {
  const [expiredLot, setExpiredLot] = useState<InventoryLot | undefined>();
  const options = sortInventoryLotsForPicking(lots, DateTime.now().toISODate());
  const typedLot = lots.some(isPicked) ? '' : value ?? '';

  return (
    <>
      <PopoverBlank
        label="lot number"
        title="Lots on hand"
        value={value || undefined}
        need={need}
        readOnly={false}
        dataTestId={dataTestId}
      >
        {(close) => (
          <>
            <List dense disablePadding role="listbox" aria-label="Lots on hand">
              {options.map(({ lot, expired }) => (
                <ListItemButton
                  key={lot.id}
                  role="option"
                  selected={isPicked(lot)}
                  aria-selected={isPicked(lot)}
                  onClick={() => {
                    close();
                    if (expired) setExpiredLot(lot);
                    else onPick(lot);
                  }}
                >
                  <ListItemText
                    primary={
                      <Box component="span" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                        Lot {lot.lotNumber}
                        <FundingSourceChip fundingSource={lot.fundingSource} />
                        {expired && (
                          <Chip
                            label={INVENTORY_MARKER_LABELS.expired}
                            size="small"
                            color="error"
                            variant="outlined"
                            sx={{ ml: 1 }}
                          />
                        )}
                      </Box>
                    }
                    secondary={[
                      formatQuantity(lot.onHand, lot.unit),
                      `exp ${formatDateForDisplay(lot.expirationDate) || '—'}`,
                      lot.manufacturer,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </ListItemButton>
              ))}
            </List>
            <TextField
              size="small"
              fullWidth
              label="Or type a lot that isn't listed"
              defaultValue={typedLot}
              onChange={(event) => onType(event.target.value.trim())}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  close();
                }
              }}
              inputProps={{ autoComplete: 'off' }}
              sx={{ mt: 1 }}
            />
          </>
        )}
      </PopoverBlank>
      <AppDialog
        variant="confirm"
        open={Boolean(expiredLot)}
        onClose={() => setExpiredLot(undefined)}
        title="Use an expired lot?"
        primary={{
          label: 'Use This Lot',
          onClick: () => {
            if (expiredLot) onPick(expiredLot);
            setExpiredLot(undefined);
          },
        }}
        dismiss={{ label: 'Pick Another Lot' }}
      >
        Lot {expiredLot?.lotNumber} expired on {formatDateForDisplay(expiredLot?.expirationDate)}.
      </AppDialog>
    </>
  );
};
