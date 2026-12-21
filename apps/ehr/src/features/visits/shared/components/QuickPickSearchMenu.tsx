import { Box, TextField, Typography, useTheme } from '@mui/material';
import { FC, KeyboardEvent, MouseEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';

export interface QuickPickMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  searchTerms?: string[];
}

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

export const quickPickSearchMenuPaperSx = (twoColumns = true): Record<string, string> => ({
  maxHeight: 'min(440px, calc(100dvh - 32px))',
  ...(twoColumns && {
    width: 'min(680px, calc(100vw - 32px))',
    maxWidth: 'min(680px, calc(100vw - 32px))',
  }),
});

interface QuickPickSearchMenuProps {
  label: string;
  itemsHeading: string;
  items: QuickPickMenuItem[];
  itemsLoading?: boolean;
  itemsLoadingText?: string;
  noItemsText: string;
  itemsMessage?: ReactNode;
  quickPicks?: QuickPickMenuItem[];
  quickPicksLoading?: boolean;
  quickPickLimit?: number;
  onQueryChange?: (query: string) => void;
}

export const QuickPickSearchMenu: FC<QuickPickSearchMenuProps> = ({
  label,
  itemsHeading,
  items,
  itemsLoading,
  itemsLoadingText = 'Loading…',
  noItemsText,
  itemsMessage,
  quickPicks,
  quickPicksLoading,
  quickPickLimit,
  onQueryChange,
}) => {
  const id = useId();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const typed = query.trim().toLowerCase();
  const matches = (item: QuickPickMenuItem): boolean =>
    !typed || [item.label, ...(item.searchTerms ?? [])].some((text) => text.toLowerCase().includes(typed));
  const itemPicks = onQueryChange ? items : items.filter(matches);
  const quickPickMatches = (quickPicks ?? []).filter(matches);
  const quickPicksCut = !typed && quickPickLimit !== undefined && quickPickMatches.length > quickPickLimit;
  const quickPickPicks = quickPicksCut ? quickPickMatches.slice(0, quickPickLimit) : quickPickMatches;
  const columns = [quickPickPicks, itemPicks];
  const [active, setActive] = useState<{ column: number; row: number }>();
  const highlighted = active && columns[active.column][active.row] ? active : undefined;
  const optionId = (column: number, row: number): string => `${id}-option-${column}-${row}`;
  const activeId = highlighted && optionId(highlighted.column, highlighted.row);
  const keyboardMoved = useRef(false);
  useEffect(() => {
    if (!activeId || !keyboardMoved.current) return;
    keyboardMoved.current = false;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const move = (column: number, row: number): void => {
      event.preventDefault();
      keyboardMoved.current = true;
      setActive({ column, row });
    };
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const column = highlighted?.column ?? (columns[0].length || !columns[1].length ? 0 : 1);
      const count = columns[column].length;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (count) move(column, highlighted ? (highlighted.row + step + count) % count : step > 0 ? 0 : count - 1);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && highlighted) {
      const column = event.key === 'ArrowLeft' ? 0 : 1;
      const count = columns[column].length;
      if (column !== highlighted.column && count) move(column, Math.min(highlighted.row, count - 1));
    } else if (event.key === 'Enter' && highlighted) {
      event.preventDefault();
      columns[highlighted.column][highlighted.row].onSelect();
    }
  };

  const option = (item: QuickPickMenuItem, column: number, row: number): ReactNode => {
    const isActive = highlighted?.column === column && highlighted.row === row;
    return (
      <Box
        component="li"
        key={optionId(column, row)}
        id={optionId(column, row)}
        role="option"
        aria-selected={isActive}
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        onMouseMove={() => {
          keyboardMoved.current = false;
          if (!isActive) setActive({ column, row });
        }}
        onClick={item.onSelect}
        sx={{ px: 2, py: 0.75, cursor: 'pointer', bgcolor: isActive ? 'action.hover' : undefined }}
      >
        {column === 0 ? (
          <Box component="span" sx={{ fontStyle: 'italic' }}>
            {item.label}
          </Box>
        ) : (
          item.label
        )}
      </Box>
    );
  };

  // Fixed height: one following the rows resized the popup as typing emptied and refilled the columns.
  const columnSx = {
    flex: 1,
    minWidth: 0,
    height: 180,
    [theme.breakpoints.up('sm')]: { height: 300 },
    overflowY: 'auto',
  };
  return (
    <Box sx={{ pt: 0.5 }}>
      <TextField
        size="small"
        fullWidth
        label={label}
        placeholder={quickPicks ? 'Select a quick pick or type to search' : 'Type to search'}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(undefined);
          onQueryChange?.(event.target.value);
        }}
        onKeyDown={onKeyDown}
        inputProps={{
          role: 'combobox',
          autoComplete: 'off',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': quickPicks ? `${id}-quick-picks ${id}-items` : `${id}-items`,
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
              {quickPickPicks.map((item, row) => option(item, 0, row))}
            </Box>
            {quickPickPicks.length === 0 &&
              (quickPicksLoading ? (
                <MenuMessage>Loading quick picks…</MenuMessage>
              ) : (
                <MenuMessage>{quickPicks.length ? 'No quick picks match' : 'No quick picks set up'}</MenuMessage>
              ))}
            {quickPicksCut && <MenuMessage>Type to search more</MenuMessage>}
          </Box>
        )}
        <Box
          sx={{
            ...columnSx,
            ...(quickPicks && { borderLeft: { sm: 1 }, borderTop: { xs: 1, sm: 0 }, borderColor: 'divider' }),
          }}
        >
          <MenuHeading id={`${id}-items-heading`}>{itemsHeading}</MenuHeading>
          {itemsMessage && <MenuMessage>{itemsMessage}</MenuMessage>}
          <Box
            component="ul"
            id={`${id}-items`}
            role="listbox"
            aria-labelledby={`${id}-items-heading`}
            sx={MENU_LIST_SX}
          >
            {itemPicks.map((item, row) => option(item, 1, row))}
          </Box>
          {itemsMessage === undefined &&
            (itemsLoading ? (
              <MenuMessage>{itemsLoadingText}</MenuMessage>
            ) : (
              itemPicks.length === 0 && <MenuMessage>{noItemsText}</MenuMessage>
            ))}
        </Box>
      </Box>
    </Box>
  );
};
