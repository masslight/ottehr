import {
  ArrowDownward as SortDescendingIcon,
  ArrowUpward as SortAscendingIcon,
  FilterAlt as FilterIcon,
  SwapVert as UnsortIcon,
  ViewColumnOutlined as ManageColumnsIcon,
  VisibilityOffOutlined as HideIcon,
} from '@mui/icons-material';
import { Divider, ListItemIcon, ListItemText, Menu, MenuItem } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { DataTableSortDirection } from './types';

interface DataTableColumnMenuProps {
  // the header button the menu hangs from; `null` while closed
  anchor: HTMLElement | null;
  sorted: DataTableSortDirection | false;
  canSort: boolean;
  canFilter: boolean;
  canHide: boolean;
  onClose: () => void;
  // `null` removes the column's sort
  onSort: (direction: DataTableSortDirection | null) => void;
  onFilter: () => void;
  onHide: () => void;
  onManageColumns: () => void;
}

// What a column's "⋮" button offers: sort it, filter on it, hide it, or pick which columns show.
export function DataTableColumnMenu({
  anchor,
  sorted,
  canSort,
  canFilter,
  canHide,
  onClose,
  onSort,
  onFilter,
  onHide,
  onManageColumns,
}: DataTableColumnMenuProps): ReactElement {
  const item = (key: string, icon: ReactNode, label: string, action: () => void, disabled = false): ReactElement => (
    <MenuItem
      key={key}
      disabled={disabled}
      onClick={() => {
        onClose();
        action();
      }}
    >
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText>{label}</ListItemText>
    </MenuItem>
  );

  // groups of items, with a divider between the groups that have any
  const groups: ReactElement[][] = [
    canSort
      ? [
          ...(sorted === 'asc'
            ? []
            : [item('asc', <SortAscendingIcon fontSize="small" />, 'Sort ascending', () => onSort('asc'))]),
          ...(sorted === 'desc'
            ? []
            : [item('desc', <SortDescendingIcon fontSize="small" />, 'Sort descending', () => onSort('desc'))]),
          ...(sorted ? [item('unsort', <UnsortIcon fontSize="small" />, 'Unsort', () => onSort(null))] : []),
        ]
      : [],
    canFilter ? [item('filter', <FilterIcon fontSize="small" />, 'Filter', onFilter)] : [],
    [
      item('hide', <HideIcon fontSize="small" />, 'Hide column', onHide, !canHide),
      item('manage', <ManageColumnsIcon fontSize="small" />, 'Manage columns', onManageColumns),
    ],
  ].filter((group) => group.length > 0);

  return (
    <Menu open={anchor !== null} anchorEl={anchor} onClose={onClose}>
      {groups.flatMap((group, index) => (index === 0 ? group : [<Divider key={`divider-${index}`} />, ...group]))}
    </Menu>
  );
}
