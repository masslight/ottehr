import { otherColors } from '@ehrTheme/colors';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  TextField,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { FC, useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { formatQuantity, FundingSourceChip } from 'src/features/admin/inventory/inventory.helpers';
import { PopoverBlank } from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { sortInventoryLotsForPicking } from 'utils/lib/fhir/medication-inventory';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';

interface VaccineLotBlankProps {
  /** The vaccine's lots on hand at the visit's location. */
  lots: InventoryLot[];
  value: string | undefined;
  readOnly: boolean;
  need?: boolean;
  /** A lot picked from stock. */
  onPick: (lot: InventoryLot) => void;
  /** A lot typed by hand: saved as typed. */
  onType: (lotNumber: string) => void;
  dataTestId?: string;
}

/**
 * The Lot blank when the vaccine has lots on hand: the lot that expires first on top, each with its funding
 * source. An expired lot lists last and asks before it is used; it is never blocked. A lot not listed can still be
 * typed.
 */
export const VaccineLotBlank: FC<VaccineLotBlankProps> = ({
  lots,
  value,
  readOnly,
  need,
  onPick,
  onType,
  dataTestId,
}) => {
  const [expiredPending, setExpiredPending] = useState<InventoryLot | undefined>(undefined);
  const options = sortInventoryLotsForPicking(lots, DateTime.now().toISODate());

  const choose = (lot: InventoryLot, expired: boolean, close: () => void): void => {
    if (expired) {
      setExpiredPending(lot);
      return;
    }
    onPick(lot);
    close();
  };

  return (
    <>
      <PopoverBlank
        label="lot number"
        title="Lot"
        hideTitle
        paperSx={{ width: 'min(520px, calc(100vw - 32px))', maxWidth: 'min(520px, calc(100vw - 32px))' }}
        value={value || undefined}
        readOnly={readOnly}
        need={need}
        dataTestId={dataTestId}
      >
        {(close) => (
          <Box sx={{ pt: 0.5 }}>
            <Typography variant="body2" color="text.secondary" sx={{ px: 1 }}>
              Lots on hand at this location, the one that expires first on top.
            </Typography>
            <List dense role="listbox" aria-label="Lots on hand" sx={{ py: 0.5 }}>
              {options.map(({ lot, expired }) => (
                <ListItemButton
                  key={lot.id}
                  role="option"
                  aria-selected={lot.lotNumber === value}
                  selected={lot.lotNumber === value}
                  onClick={() => choose(lot, expired, close)}
                  data-testid={dataTestIds.vaccineLotBlank.option(lot.id)}
                >
                  <ListItemText
                    primary={
                      <Box component="span" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                        <b>Lot {lot.lotNumber}</b>
                        <FundingSourceChip fundingSource={lot.fundingSource} />
                        {expired && (
                          <Chip
                            size="small"
                            label="Expired"
                            sx={{
                              ml: 1,
                              height: 20,
                              fontSize: 12,
                              bgcolor: otherColors.lightErrorBg,
                              color: otherColors.lightErrorText,
                            }}
                          />
                        )}
                      </Box>
                    }
                    secondary={[
                      formatQuantity(lot.onHand, lot.unit),
                      `exp ${formatDateForDisplay(lot.expirationDate)}`,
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
              helperText="Saved as typed."
              defaultValue={value && !lots.some((lot) => lot.lotNumber === value) ? value : ''}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onType((event.target as HTMLInputElement).value.trim());
                  close();
                }
              }}
              onBlur={(event) => {
                const typed = event.target.value.trim();
                if (typed && typed !== value) onType(typed);
              }}
              inputProps={{ 'data-testid': dataTestIds.vaccineLotBlank.typedLot }}
              sx={{ mt: 1 }}
            />
          </Box>
        )}
      </PopoverBlank>

      <Dialog open={!!expiredPending} onClose={() => setExpiredPending(undefined)} maxWidth="xs" fullWidth>
        <DialogTitle>Use an expired lot?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Lot {expiredPending?.lotNumber} expired on {formatDateForDisplay(expiredPending?.expirationDate)}.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExpiredPending(undefined)} sx={{ textTransform: 'none' }}>
            Pick another lot
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              const lot = expiredPending;
              setExpiredPending(undefined);
              if (lot) onPick(lot);
            }}
            sx={{ textTransform: 'none' }}
            data-testid={dataTestIds.vaccineLotBlank.useExpiredLot}
          >
            Use this lot
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
