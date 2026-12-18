import { Box, TextField, Typography, useTheme } from '@mui/material';
import { FC, KeyboardEvent, MouseEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { ImmunizationOrderDetails } from 'utils/lib/types/data/immunization/types';

type OrderVaccine = ImmunizationOrderDetails['medication'];

export const EMPTY_VACCINE_CATALOG_MESSAGE =
  'The vaccine catalog is empty. An Administrator or Customer Support user can add vaccines in Admin → Clinical → In-House Medications.';
export const VACCINE_CATALOG_FAILED_MESSAGE = "Couldn't load the vaccine catalog.";
export const QUICK_PICKS_UNAVAILABLE_MESSAGE =
  "Quick picks are unavailable because the vaccine catalog couldn't be loaded.";

type ImmunizationMenuPick =
  | { kind: 'quickPick'; quickPick: ImmunizationQuickPickData }
  | { kind: 'vaccine'; vaccine: OrderVaccine };

const MENU_HEADING_SX = { display: 'block', px: 2, pt: 1, pb: 0.5, fontWeight: 700, color: 'text.secondary' };
const MENU_LIST_SX = { listStyle: 'none', m: 0, p: 0 };

const MenuHeading: FC<{ id: string; children: ReactNode }> = ({ id, children }) => (
  <Typography id={id} variant="caption" sx={MENU_HEADING_SX}>
    {children}
  </Typography>
);

const MenuMessage: FC<{ children: ReactNode }> = ({ children }) => (
  <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
    {children}
  </Typography>
);

export const immunizationMenuPaperSx = (twoColumns: boolean): Record<string, string> => ({
  maxHeight: 'min(440px, calc(100dvh - 32px))',
  ...(twoColumns && {
    width: 'min(680px, calc(100vw - 32px))',
    maxWidth: 'min(680px, calc(100vw - 32px))',
  }),
});

export const ImmunizationMenu: FC<{
  quickPicks?: ImmunizationQuickPickData[];
  quickPicksLoading?: boolean;
  quickPicksUnavailable?: boolean;
  vaccines: OrderVaccine[] | undefined;
  vaccinesFailed: boolean;
  onQuickPick: (quickPick: ImmunizationQuickPickData) => void;
  onVaccine: (vaccine: OrderVaccine) => void;
}> = ({ quickPicks, quickPicksLoading, quickPicksUnavailable, vaccines, vaccinesFailed, onQuickPick, onVaccine }) => {
  const id = useId();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const typed = query.trim().toLowerCase();
  const quickPickPicks: ImmunizationMenuPick[] = (quickPicks ?? [])
    .filter((quickPick) =>
      [quickPick.name, quickPick.vaccine?.name].some((text) => text?.toLowerCase().includes(typed))
    )
    .map((quickPick) => ({ kind: 'quickPick', quickPick }));
  const vaccinePicks: ImmunizationMenuPick[] = (vaccines ?? [])
    .filter((vaccine) => vaccine.name.toLowerCase().includes(typed))
    .map((vaccine) => ({ kind: 'vaccine', vaccine }));
  const noVaccinesMessage = !vaccines
    ? vaccinesFailed
      ? VACCINE_CATALOG_FAILED_MESSAGE
      : 'Loading vaccines…'
    : vaccines.length
    ? 'No vaccines match'
    : EMPTY_VACCINE_CATALOG_MESSAGE;
  const noQuickPicksMessage = quickPicksUnavailable
    ? QUICK_PICKS_UNAVAILABLE_MESSAGE
    : quickPicks?.length
    ? 'No quick picks match'
    : 'No quick picks yet';
  const columns = [quickPickPicks, vaccinePicks];
  const [active, setActive] = useState<{ column: number; row: number }>();
  const highlighted = active && columns[active.column][active.row] ? active : undefined;
  const optionId = (column: number, row: number): string => `${id}-option-${column}-${row}`;
  const activeId = highlighted && optionId(highlighted.column, highlighted.row);
  // Keyboard moves only: scrolling on hover moved the rows under the pointer.
  const keyboardMoved = useRef(false);
  useEffect(() => {
    if (!activeId || !keyboardMoved.current) return;
    keyboardMoved.current = false;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const choose = (pick: ImmunizationMenuPick): void => {
    if (pick.kind === 'quickPick') onQuickPick(pick.quickPick);
    else onVaccine(pick.vaccine);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const move = (column: number, row: number): void => {
      event.preventDefault();
      keyboardMoved.current = true;
      setActive({ column, row });
    };
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      // The quick picks first; without any, the vaccines.
      const column = highlighted?.column ?? (quickPickPicks.length || !vaccinePicks.length ? 0 : 1);
      const count = columns[column].length;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (count) move(column, highlighted ? (highlighted.row + step + count) % count : step > 0 ? 0 : count - 1);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && highlighted) {
      // Until a row is highlighted, Left/Right move in the text.
      const column = event.key === 'ArrowLeft' ? 0 : 1;
      const count = columns[column].length;
      if (column !== highlighted.column && count) move(column, Math.min(highlighted.row, count - 1));
    } else if (event.key === 'Enter' && highlighted) {
      event.preventDefault();
      choose(columns[highlighted.column][highlighted.row]);
    }
  };

  const option = (pick: ImmunizationMenuPick, column: number, row: number): ReactNode => {
    const isActive = highlighted?.column === column && highlighted.row === row;
    return (
      <Box
        component="li"
        key={optionId(column, row)}
        id={optionId(column, row)}
        role="option"
        aria-selected={isActive}
        // The field keeps focus.
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        onMouseMove={() => {
          keyboardMoved.current = false;
          if (!isActive) setActive({ column, row });
        }}
        onClick={() => choose(pick)}
        sx={{ px: 2, py: 0.75, cursor: 'pointer', bgcolor: isActive ? 'action.hover' : undefined }}
      >
        {pick.kind === 'vaccine' ? (
          pick.vaccine.name
        ) : (
          <Box component="span" sx={{ fontStyle: 'italic' }}>
            {pick.quickPick.name}
          </Box>
        )}
      </Box>
    );
  };

  const columnSx = {
    flex: 1,
    minWidth: 0,
    height: 180, // fixed: a height following the rows resized the popup while typing
    [theme.breakpoints.up('sm')]: { height: 300 },
    overflowY: 'auto',
  };
  return (
    <Box sx={{ pt: 0.5 }}>
      <TextField
        size="small"
        fullWidth
        label="Immunization"
        placeholder={quickPicks ? 'Select a quick pick or type to search' : 'Type to search'}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(undefined);
        }}
        onKeyDown={onKeyDown}
        inputProps={{
          role: 'combobox',
          autoComplete: 'off',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': quickPicks ? `${id}-quick-picks ${id}-vaccines` : `${id}-vaccines`,
          'aria-activedescendant': activeId,
        }}
      />
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1, mt: 1 }}>
        {quickPicks && (
          <Box sx={columnSx}>
            <MenuHeading id={`${id}-quick-picks-heading`}>Quick picks</MenuHeading>
            <Box
              component="ul"
              id={`${id}-quick-picks`}
              role="listbox"
              aria-labelledby={`${id}-quick-picks-heading`}
              sx={MENU_LIST_SX}
            >
              {quickPickPicks.map((pick, row) => option(pick, 0, row))}
            </Box>
            {quickPicksLoading ? (
              <MenuMessage>Loading quick picks…</MenuMessage>
            ) : (
              quickPickPicks.length === 0 && <MenuMessage>{noQuickPicksMessage}</MenuMessage>
            )}
          </Box>
        )}
        <Box
          sx={{
            ...columnSx,
            ...(quickPicks && { borderLeft: { sm: 1 }, borderTop: { xs: 1, sm: 0 }, borderColor: 'divider' }),
          }}
        >
          <MenuHeading id={`${id}-vaccines-heading`}>Vaccines</MenuHeading>
          <Box
            component="ul"
            id={`${id}-vaccines`}
            role="listbox"
            aria-labelledby={`${id}-vaccines-heading`}
            sx={MENU_LIST_SX}
          >
            {vaccinePicks.map((pick, row) => option(pick, 1, row))}
          </Box>
          {vaccinePicks.length === 0 && <MenuMessage>{noVaccinesMessage}</MenuMessage>}
        </Box>
      </Box>
    </Box>
  );
};
