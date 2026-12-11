import { DataTableColumn, DataTableDensity } from './types';

export const CHECKBOX_COLUMN_WIDTH = 50;
export const DETAIL_TOGGLE_COLUMN_WIDTH = 50;
const DEFAULT_WIDTH = 100;
const DEFAULT_MIN_WIDTH = 50;

const DENSITY_FACTOR: Record<DataTableDensity, number> = { compact: 0.7, standard: 1, comfortable: 1.3 };

export const scaleForDensity = (height: number, density: DataTableDensity): number =>
  Math.floor(height * DENSITY_FACTOR[density]);

export interface ColumnTrack {
  // the column's entry in `grid-template-columns`
  template: string;
  // the narrowest the column gets
  minWidth: number;
  // set when the column does not flex
  width?: number;
}

// How wide a column is: a width the user dragged it to, its share of the leftover space, or its
// fixed width, in that order.
export function trackFor(column: DataTableColumn, resizedTo?: number): ColumnTrack {
  const min = column.minWidth ?? DEFAULT_MIN_WIDTH;
  const max = column.maxWidth ?? Infinity;
  const clamp = (width: number): number => Math.round(Math.min(Math.max(width, min), max));

  if (resizedTo !== undefined) {
    const width = clamp(resizedTo);
    return { template: `${width}px`, minWidth: width, width };
  }
  if (column.flex && column.flex > 0) {
    const grow = Number.isFinite(max) ? `${max}px` : `${column.flex}fr`;
    return { template: `minmax(${min}px, ${grow})`, minWidth: min };
  }
  const width = clamp(column.width ?? DEFAULT_WIDTH);
  return { template: `${width}px`, minWidth: width, width };
}
