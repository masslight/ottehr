import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { IconButton, Tooltip } from '@mui/material';
import { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { disabledHint } from './HoursPanels';

export const EDIT_HOURS = 'Edit hours';
export const PAST_DATE_PEN_HINT = "Past dates can't be changed.";

/** On the name's box: the pencil shows while the name is hovered. Its space is always kept, so nothing moves. */
export const SHOW_PEN_ON_HOVER = { '&:hover .edit-hours-pen': { opacity: 1 } };

const penSx = {
  ml: 0.5,
  my: -0.5,
  p: 0.25,
  verticalAlign: 'middle',
  opacity: 0,
  color: 'text.secondary',
  '&:hover': { color: 'primary.main' },
  '&.Mui-focusVisible': { opacity: 1 },
};

/** "Edit hours" pencil next to a provider's or group's name (Administrator, Manager, Customer Support only). */
export function EditHoursPen({
  title,
  disabled,
  onClick,
  to,
}: {
  title: string;
  disabled?: boolean;
  onClick?: () => void;
  /** An Admin page to open instead of `onClick`. */
  to?: string;
}): ReactElement {
  const icon = <EditOutlinedIcon sx={{ fontSize: 16 }} />;
  const button = to ? (
    <IconButton className="edit-hours-pen" size="small" aria-label={title} component={Link} to={to} sx={penSx}>
      {icon}
    </IconButton>
  ) : (
    <IconButton
      className="edit-hours-pen"
      size="small"
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      sx={penSx}
    >
      {icon}
    </IconButton>
  );
  return disabled ? disabledHint(true, title, button) : <Tooltip title={title}>{button}</Tooltip>;
}
