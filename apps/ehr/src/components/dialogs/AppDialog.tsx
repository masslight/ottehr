import { otherColors } from '@ehrTheme/colors';
import CloseIcon from '@mui/icons-material/Close';
import WarningIcon from '@mui/icons-material/Warning';
import { LoadingButton } from '@mui/lab';
import {
  Box,
  Dialog,
  DialogActions,
  DialogContent,
  DialogProps,
  DialogTitle,
  IconButton,
  SxProps,
  Theme,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { FormEventHandler, ReactElement, ReactNode, useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';

/**
 * The one dialog shell for the EHR. It standardizes the top of a dialog (title, subtitle, icon, ✕),
 * the bottom (button order, shape and color) and the surface (width, radius, close behavior).
 * Everything in between is the caller's: pass it as `children`.
 *
 * - `confirm`, `destructive` and `alert` are always XS (444px).
 * - `form` covers everything else — forms, pickers, viewers — and the caller picks the size.
 */
export type AppDialogSize = 'xs' | 's' | 'm' | 'l' | 'full';

/** What the user did to close the dialog. Most callers ignore it and just close. */
export type AppDialogCloseReason = 'closeButton' | 'dismissButton' | 'escapeKeyDown' | 'backdropClick';

export interface AppDialogPrimary {
  /** A verb, in Title Case: "Save", "Delete Note". Never "OK" or "Yes". */
  label: string;
  /**
   * Omit when the dialog has `onSubmit`: the primary button then submits the form. If it returns a
   * promise, the button shows its loading state and the dialog cannot be closed until it settles.
   */
  onClick?: () => void | Promise<unknown>;
  loading?: boolean;
  /**
   * Not for incomplete or invalid input: leave the button enabled and show what is missing when it
   * is clicked. Only for something the user cannot fix inside this dialog, such as lacking permission.
   */
  disabled?: boolean;
  startIcon?: ReactNode;
  'data-testid'?: string;
}

export interface AppDialogDismiss {
  /** Defaults to "Cancel" ("Back" for an alert the user can proceed past). */
  label?: string;
  /** Defaults to `onClose`. */
  onClick?: () => void;
  'data-testid'?: string;
}

export interface AppDialogAction {
  label: string;
  /** May return a promise; see `AppDialogPrimary.onClick`. */
  onClick: () => void | Promise<unknown>;
  /** `error` for a destructive secondary action, such as Delete in an edit form. */
  tone?: 'error';
  loading?: boolean;
  /** See `AppDialogPrimary.disabled`: not for incomplete input. */
  disabled?: boolean;
  startIcon?: ReactNode;
  'data-testid'?: string;
}

interface AppDialogCommonProps {
  open: boolean;
  /** Called by ✕, Esc, a backdrop click and the dismiss button. Decide here whether to really close. */
  onClose: (reason: AppDialogCloseReason) => void;
  /** Title Case. */
  title: string;
  children?: ReactNode;
  /** Blocks ✕, Esc, backdrop and dismiss. Implied while `primary` or any action is loading. */
  busy?: boolean;
  /**
   * Esc and a backdrop click do nothing; only ✕ and the buttons close. For dialogs where a stray
   * click would throw away what the user has typed.
   */
  disableOutsideClose?: boolean;
  /** Only to sit above a non-modal floating panel the dialog is opened from. */
  zIndex?: number;
  'data-testid'?: string;
  /** Replaces the shared `dialog-title` test id. */
  titleTestId?: string;
}

interface AppDialogConfirmProps extends AppDialogCommonProps {
  variant: 'confirm' | 'destructive';
  primary: AppDialogPrimary;
  dismiss?: AppDialogDismiss;
}

interface AppDialogAlertProps extends AppDialogCommonProps {
  variant: 'alert';
  /** `warning` (amber, the default) for a risk; `error` (red) for a failure. */
  severity?: 'warning' | 'error';
  /**
   * The way to proceed despite the alert ("Continue Anyway"). Leave it out for an alert that only
   * informs: the footer is then a single filled Close button.
   */
  primary?: AppDialogPrimary;
  /**
   * The primary is the safe choice ("Continue Session", "Stay on Page"), so it is the normal blue
   * instead of the amber that marks proceeding despite a warning.
   */
  primaryIsSafe?: boolean;
  dismiss?: AppDialogDismiss;
}

interface AppDialogFormProps extends AppDialogCommonProps {
  variant: 'form';
  size: AppDialogSize;
  /** One line under the title, sentence case. */
  subtitle?: string;
  /** With none of `primary`, `actions` and `dismiss`, the dialog has no footer: ✕ is enough to close it. */
  primary?: AppDialogPrimary;
  /**
   * `false` leaves the dismiss button out when the footer has other buttons (a viewer whose primary
   * is Close). A dismiss that is the footer's only button is drawn filled, on the right.
   */
  dismiss?: AppDialogDismiss | false;
  /** Outlined buttons on the right, before the primary: Download, Save Draft, Delete. */
  actions?: AppDialogAction[];
  /** Short text beside the right-hand buttons, such as "2 selected". */
  footerNote?: ReactNode;
  /** Makes the dialog a `<form>`; the primary button submits it. */
  onSubmit?: FormEventHandler<HTMLFormElement>;
  /** For content that must reach the dialog's edges (a document preview, a full-width table). */
  disableContentPadding?: boolean;
}

export type AppDialogProps = AppDialogConfirmProps | AppDialogAlertProps | AppDialogFormProps;

const MAX_WIDTH: Record<Exclude<AppDialogSize, 'full'>, DialogProps['maxWidth']> = {
  xs: 'xs', // 444px
  s: 'sm', // 600px
  m: 'md', // 900px
  l: 'lg', // 1200px
};

// Tinted discs behind the title icon; the same tints MUI's standard Alert uses.
const ICON_TINT = { error: '#fdeded', warning: '#fff4e5' } as const;

// The dialog standard's amber (#ED6C02) is deeper than the theme's `warning.main`, so that white
// button text stays readable on it.
const WARNING = otherColors.warningIcon;
const warningButtonSx: SxProps<Theme> = {
  bgcolor: WARNING,
  color: '#fff',
  '&:hover': { bgcolor: '#C55A02' },
};

const buttonSx: SxProps<Theme> = {
  height: 32,
  minWidth: 64,
  px: 2,
  fontSize: 14,
  fontWeight: 500,
  lineHeight: 1,
  whiteSpace: 'nowrap',
};

export function AppDialog(props: AppDialogProps): ReactElement {
  const { open, onClose, title, children, variant } = props;
  const theme = useTheme();
  const isNarrow = useMediaQuery(theme.breakpoints.down('sm'));

  const size: AppDialogSize = props.variant === 'form' ? props.size : 'xs';
  const subtitle = props.variant === 'form' ? props.subtitle : undefined;
  const actions = props.variant === 'form' ? props.actions ?? [] : [];
  const footerNote = props.variant === 'form' ? props.footerNote : undefined;
  const onSubmit = props.variant === 'form' ? props.onSubmit : undefined;
  const disableContentPadding = props.variant === 'form' && props.disableContentPadding;
  const { primary } = props;
  const dismiss = props.dismiss || undefined;
  const noDismiss = props.dismiss === false;

  const tone: 'error' | 'warning' | undefined =
    variant === 'destructive' ? 'error' : variant === 'alert' ? props.severity ?? 'warning' : undefined;
  const primaryIsWarning = props.variant === 'alert' && Boolean(primary) && !props.primaryIsSafe;

  // The label of the button whose promise-returning onClick has not settled yet.
  const [pending, setPending] = useState<string>();
  const run = (label: string, onClick?: () => void | Promise<unknown>): (() => void) | undefined =>
    onClick &&
    ((): void => {
      const result = onClick();
      if (result instanceof Promise) {
        setPending(label);
        // Rejections are the caller's to handle; this only tracks the loading state.
        void result.catch(() => undefined).finally(() => setPending(undefined));
      }
    });

  const busy = Boolean(props.busy || pending || primary?.loading || actions.some((action) => action.loading));
  const close = (reason: AppDialogCloseReason) => (): void => {
    const outside = reason === 'escapeKeyDown' || reason === 'backdropClick';
    if (!busy && !(outside && props.disableOutsideClose)) onClose(reason);
  };

  // A form with no buttons gets no footer. A footer whose only button is the dismiss (an alert with
  // nothing to decide, a read-only viewer) draws it filled, on the right.
  const hasFooter = variant !== 'form' || Boolean(primary || dismiss || actions.length);
  const soleDismiss = !primary && actions.length === 0;
  const dismissLabel = dismiss?.label ?? (soleDismiss ? 'Close' : variant === 'alert' ? 'Back' : 'Cancel');

  return (
    <Dialog
      open={open}
      onClose={(_event, reason) => close(reason)()}
      fullWidth
      maxWidth={size === 'full' ? false : MAX_WIDTH[size]}
      fullScreen={size === 'full' || (isNarrow && size === 'l')}
      disableScrollLock
      data-testid={props['data-testid']}
      data-dialog-variant={variant}
      data-dialog-size={size}
      sx={props.zIndex === undefined ? undefined : { zIndex: props.zIndex }}
      PaperProps={{
        ...(onSubmit ? { component: 'form', onSubmit, noValidate: true } : {}),
        sx: {
          borderRadius: size === 'full' ? 0 : '4px',
          p: 0,
          // Below 600px of screen every size fills the screen minus a 16px margin.
          [theme.breakpoints.down('sm')]:
            size === 'full' || size === 'l' ? {} : { m: 2, width: 'calc(100% - 32px)', maxHeight: 'calc(100% - 32px)' },
        },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, p: '24px 24px 8px' }}>
        {tone && (
          <Box
            aria-hidden
            sx={{
              width: 32,
              height: 32,
              flex: 'none',
              display: 'grid',
              placeItems: 'center',
              borderRadius: '50%',
              bgcolor: ICON_TINT[tone],
              color: tone === 'warning' ? WARNING : 'error.main',
            }}
          >
            <WarningIcon sx={{ fontSize: 18 }} />
          </Box>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {/* variant="inherit" keeps the theme's heading variants (600 !important) out of the way. */}
          <DialogTitle
            variant="inherit"
            sx={{
              p: 0,
              fontSize: 24,
              lineHeight: '32px',
              fontWeight: 500,
              color: 'primary.dark',
              overflowWrap: 'anywhere',
            }}
            data-testid={props.titleTestId ?? dataTestIds.dialog.title}
          >
            {title}
          </DialogTitle>
          {subtitle && (
            <Typography sx={{ mt: '2px', fontSize: 14, lineHeight: '20px', fontWeight: 400, color: 'text.secondary' }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        <IconButton
          aria-label="Close"
          onClick={close('closeButton')}
          disabled={busy}
          sx={{ width: 32, height: 32, mr: -1, flex: 'none', color: 'text.secondary' }}
          data-testid={dataTestIds.dialog.closeButton}
        >
          <CloseIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </Box>

      <DialogContent
        sx={{
          p: disableContentPadding ? 0 : '8px 24px 20px',
          fontSize: 14,
          lineHeight: '20px',
          color: 'text.primary',
        }}
      >
        {children}
      </DialogContent>

      {hasFooter && (
        <DialogActions disableSpacing sx={{ p: '8px 24px 20px', gap: 1, flexWrap: 'wrap' }}>
          {!soleDismiss && !noDismiss && (
            <LoadingButton
              variant="outlined"
              onClick={dismiss?.onClick ?? close('dismissButton')}
              disabled={busy}
              sx={buttonSx}
              data-testid={dismiss?.['data-testid'] ?? dataTestIds.dialog.cancelButton}
            >
              {dismissLabel}
            </LoadingButton>
          )}
          <Box sx={{ flex: 1 }} />
          {footerNote && (
            <Typography component="span" sx={{ fontSize: 13, color: 'text.secondary' }}>
              {footerNote}
            </Typography>
          )}
          {actions.map((action) => (
            <LoadingButton
              key={action.label}
              variant="outlined"
              color={action.tone === 'error' ? 'error' : 'primary'}
              onClick={run(action.label, action.onClick)}
              loading={action.loading || pending === action.label}
              disabled={action.disabled || (busy && !action.loading && pending !== action.label)}
              startIcon={action.startIcon}
              sx={buttonSx}
              data-testid={action['data-testid']}
            >
              {action.label}
            </LoadingButton>
          ))}
          {soleDismiss ? (
            <LoadingButton
              variant="contained"
              onClick={dismiss?.onClick ?? close('dismissButton')}
              disabled={busy}
              sx={buttonSx}
              data-testid={dismiss?.['data-testid'] ?? dataTestIds.dialog.cancelButton}
            >
              {dismissLabel}
            </LoadingButton>
          ) : (
            primary && (
              <LoadingButton
                variant="contained"
                color={variant === 'destructive' ? 'error' : 'primary'}
                type={onSubmit && !primary.onClick ? 'submit' : 'button'}
                onClick={run(primary.label, primary.onClick)}
                loading={primary.loading || pending === primary.label}
                disabled={primary.disabled || (busy && !primary.loading && pending !== primary.label)}
                startIcon={primary.startIcon}
                sx={primaryIsWarning ? [buttonSx, warningButtonSx].flat() : buttonSx}
                data-testid={primary['data-testid'] ?? dataTestIds.dialog.proceedButton}
              >
                {primary.label}
              </LoadingButton>
            )
          )}
        </DialogActions>
      )}
    </Dialog>
  );
}
