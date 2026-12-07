import {
  AttachMoney as AmountIcon,
  CalendarToday as DateIcon,
  Checklist as SelectionIcon,
  Numbers as QuantityIcon,
} from '@mui/icons-material';
import { SvgIconProps } from '@mui/material';
import { ReactElement } from 'react';
import { FilterKind } from './filterCatalog';

const ICONS: Record<FilterKind, typeof SelectionIcon> = {
  selection: SelectionIcon,
  amount: AmountIcon,
  quantity: QuantityIcon,
  date: DateIcon,
};

// Which kind of filter a catalog entry is, at a glance: a list to pick from, dollars, a count, a
// date. Decorative: the filter's name already says as much, so it stays out of the accessible name.
export function FilterKindIcon({ kind, ...props }: { kind: FilterKind } & SvgIconProps): ReactElement {
  const Icon = ICONS[kind];
  return <Icon aria-hidden {...props} />;
}
