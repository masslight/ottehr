import { alpha, darken, lighten, styled } from '@mui/material';
import { dataTableClasses as classes } from './classes';

// The table's whole look, as one rule set on the root. Cells are plain elements styled by class,
// which keeps a page of a hundred rows from creating a styled component per cell.
//
// Rows are CSS grids that share one column template, so a column can be a fixed width or take a
// share of the leftover space, and the table scrolls sideways once the columns no longer fit.
export const DataTableRoot = styled('div')(({ theme }) => {
  const borderColor =
    theme.palette.mode === 'light'
      ? lighten(alpha(theme.palette.divider, 1), 0.88)
      : darken(alpha(theme.palette.divider, 1), 0.68);

  return {
    '--DataTable-borderColor': borderColor,
    '--DataTable-headerBackground': theme.palette.background.default,
    '--DataTable-pinnedBackground': theme.palette.background.paper,
    '--DataTable-rowHoverBackground': theme.palette.action.hover,
    '--DataTable-rowSelectedBackground': alpha(theme.palette.primary.main, theme.palette.action.selectedOpacity),

    ...theme.typography.body2,
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    minWidth: 0,
    minHeight: 0,
    height: '100%',
    overflow: 'hidden',
    color: theme.palette.text.primary,
    border: '1px solid var(--DataTable-borderColor)',
    borderRadius: theme.shape.borderRadius,
    '&[data-auto-height="true"]': { height: 'auto' },

    [`& .${classes.toolbar}`]: {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: theme.spacing(0.5),
      padding: theme.spacing(0.5, 0.5, 0),
    },

    [`& .${classes.toolbarCount}`]: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      boxSizing: 'border-box',
      minWidth: 18,
      height: 18,
      marginLeft: theme.spacing(0.75),
      padding: '0 5px',
      borderRadius: 9,
      backgroundColor: theme.palette.primary.main,
      color: theme.palette.primary.contrastText,
      fontSize: 11,
      fontWeight: theme.typography.fontWeightMedium,
      lineHeight: 1,
    },

    [`& .${classes.main}`]: {
      position: 'relative',
      display: 'flex',
      flexDirection: 'column',
      flex: '1 1 auto',
      minHeight: 0,
    },
    [`& .${classes.scroller}`]: { flex: '1 1 auto', minHeight: 0, overflow: 'auto' },
    [`&[data-auto-height="true"] .${classes.scroller}`]: { overflowY: 'hidden' },

    [`& .${classes.table}`]: {
      display: 'block',
      width: '100%',
      minWidth: 'var(--DataTable-minWidth)',
      margin: 0,
      borderSpacing: 0,
    },
    [`& .${classes.columnHeaders}`]: {
      display: 'block',
      position: 'sticky',
      top: 0,
      zIndex: 3,
      backgroundColor: 'var(--DataTable-headerBackground)',
      borderBottom: '1px solid var(--DataTable-borderColor)',
    },
    [`& .${classes.body}`]: { display: 'block' },
    [`& .${classes.columnHeaders} > tr, & .${classes.row}`]: {
      display: 'grid',
      gridTemplateColumns: 'var(--DataTable-columns)',
    },
    [`& .${classes.columnHeaders} > tr`]: { height: 'var(--DataTable-headerHeight)' },

    [`& .${classes.row}`]: {
      minHeight: 'var(--DataTable-rowHeight)',
      '&[data-fixed-height="true"]': { height: 'var(--DataTable-rowHeight)' },
      '&:hover': { backgroundColor: 'var(--DataTable-rowHoverBackground)' },
      '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: -2 },
    },
    [`& .${classes.rowClickable}`]: { cursor: 'pointer' },
    // A detail panel spans the row under the one it belongs to, outside the column grid.
    [`& .${classes.detailPanel}`]: {
      display: 'block',
      borderBottom: '1px solid var(--DataTable-borderColor)',
      '& > td': { display: 'block', padding: 0 },
    },

    [`& .${classes.columnHeader}, & .${classes.cell}`]: {
      display: 'flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      minWidth: 0,
      padding: '0 10px',
      overflow: 'hidden',
      textAlign: 'left',
      fontWeight: 'inherit',
    },
    [`& .${classes.columnHeader}`]: {
      position: 'relative',
      // a header that can only be moved; one that also sorts keeps the pointer below
      [`&[draggable="true"]:not(.${classes.columnHeaderSortable})`]: { cursor: 'grab' },
      '& .MuiTableSortLabel-root': { minWidth: 0, maxWidth: '100%', color: 'inherit' },
    },
    // Clicking anywhere on a sortable header sorts, so the whole header shows the arrow on hover.
    [`& .${classes.columnHeaderSortable}`]: {
      cursor: 'pointer',
      '&:hover .MuiTableSortLabel-root:not(.Mui-active) .MuiTableSortLabel-icon': { opacity: 0.5 },
    },
    [`& .${classes.columnHeaderDropTarget}`]: { boxShadow: `inset 2px 0 0 ${theme.palette.primary.main}` },
    [`& .${classes.columnHeaderTitle}`]: {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontWeight: theme.typography.fontWeightMedium,
    },
    [`& .${classes.sortIndex}`]: { marginLeft: 2, fontSize: 11, color: theme.palette.text.secondary },
    [`& .${classes.cell}`]: { borderBottom: '1px solid var(--DataTable-borderColor)' },
    [`& .${classes.cellContent}`]: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    [`& .${classes.alignRight}`]: { justifyContent: 'flex-end', textAlign: 'right' },
    [`& .${classes.alignRight} .MuiTableSortLabel-root`]: { flexDirection: 'row-reverse' },
    [`& .${classes.alignCenter}`]: { justifyContent: 'center', textAlign: 'center' },
    [`& .${classes.cellCheckbox}`]: { justifyContent: 'center', padding: 0 },

    // Pinned cells stay put while the rest scrolls under them, so they need a solid background;
    // the row's hover or selection tint is painted over it.
    [`& .${classes.cellPinnedLeft}, & .${classes.cellPinnedRight}`]: {
      position: 'sticky',
      zIndex: 1,
      backgroundColor: 'var(--DataTable-pinnedBackground)',
    },
    [`& .${classes.columnHeaders} .${classes.cellPinnedLeft}, & .${classes.columnHeaders} .${classes.cellPinnedRight}`]:
      { backgroundColor: 'var(--DataTable-headerBackground)' },
    [`& .${classes.cellPinnedLeft}`]: { borderRight: '1px solid var(--DataTable-borderColor)' },
    [`& .${classes.cellPinnedRight}`]: { borderLeft: '1px solid var(--DataTable-borderColor)' },
    [`& .${classes.row}:hover`]: {
      [`& .${classes.cellPinnedLeft}, & .${classes.cellPinnedRight}`]: {
        backgroundImage: 'linear-gradient(var(--DataTable-rowHoverBackground), var(--DataTable-rowHoverBackground))',
      },
    },
    [`& .${classes.rowSelected}, & .${classes.rowSelected}:hover`]: {
      backgroundColor: 'var(--DataTable-rowSelectedBackground)',
      [`& .${classes.cellPinnedLeft}, & .${classes.cellPinnedRight}`]: {
        backgroundImage:
          'linear-gradient(var(--DataTable-rowSelectedBackground), var(--DataTable-rowSelectedBackground))',
      },
    },

    // A header's "⋮" button takes no room until the header is hovered or focused, so titles keep
    // their width. On a touch screen there is no hover, and it always shows.
    [`& .${classes.columnMenuButton}`]: {
      flex: 'none',
      width: 0,
      marginLeft: 'auto',
      padding: 0,
      overflow: 'hidden',
      visibility: 'hidden',
      '@media (hover: none)': { width: 'auto', padding: 3, visibility: 'visible' },
    },
    [[
      `& .${classes.columnHeader}:hover .${classes.columnMenuButton}`,
      `& .${classes.columnHeader}:focus-within .${classes.columnMenuButton}`,
      `& .${classes.columnMenuButton}[aria-expanded="true"]`,
    ].join(', ')]: { width: 'auto', padding: 3, visibility: 'visible' },
    // beside a right-aligned title it sits at the left, away from the title
    [`& .${classes.alignRight} .${classes.columnMenuButton}`]: { order: -1, marginLeft: 0, marginRight: 'auto' },

    // The drag handle on a header's right edge. Its line shows while the header row is hovered.
    [`& .${classes.columnSeparator}`]: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      width: 10,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-end',
      cursor: 'col-resize',
      touchAction: 'none',
      '&::after': {
        content: '""',
        width: 2,
        height: 22,
        backgroundColor: 'var(--DataTable-borderColor)',
        visibility: 'hidden',
      },
    },
    [`& .${classes.columnHeaders}:hover .${classes.columnSeparator}::after`]: { visibility: 'visible' },

    [`& .${classes.overlay}`]: {
      position: 'absolute',
      top: 'var(--DataTable-headerHeight)',
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 4,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      '&[data-loading="true"]': {
        backgroundColor: alpha(theme.palette.background.paper, theme.palette.action.disabledOpacity),
      },
      '&[data-loading="false"]': { pointerEvents: 'none' },
    },

    [`& .${classes.footer}`]: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing(1),
      minHeight: 52,
      paddingLeft: theme.spacing(2),
      borderTop: '1px solid var(--DataTable-borderColor)',
      '& .MuiTablePagination-root': { overflow: 'visible' },
    },
  };
});
