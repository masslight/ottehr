import AccountCircleIcon from '@mui/icons-material/AccountCircle';
import {
  Avatar,
  Box,
  Divider,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  Menu,
  MenuItem,
  Typography,
} from '@mui/material';
import { FC, MouseEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { MOCK_USER } from '../constants/mockUser';
import { otherColors } from '../themes/ottehr/colors';

export const UserMenu: FC = () => {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);

  const closeMenu = (): void => setAnchorElement(null);

  return (
    <>
      <ListItem disablePadding sx={{ width: 'fit-content' }}>
        <ListItemButton onClick={(event: MouseEvent<HTMLElement>) => setAnchorElement(event.currentTarget)}>
          <ListItemAvatar sx={{ minWidth: 'auto', mr: { xs: '0', sm: 2 } }}>
            <Avatar sx={{ bgcolor: 'primary.main' }} alt={MOCK_USER.name} />
          </ListItemAvatar>
          <ListItemText sx={{ display: { xs: 'none', sm: 'block' } }} primary={MOCK_USER.name} />
        </ListItemButton>
      </ListItem>
      <Menu id="user-menu" anchorEl={anchorElement} open={anchorElement !== null} onClose={closeMenu}>
        <MenuItem>
          <Box>
            <Typography variant="body1">{MOCK_USER.name}</Typography>
            <Typography variant="caption">{MOCK_USER.email}</Typography>
          </Box>
        </MenuItem>
        <Divider />
        <Link to="/profile" style={{ textDecoration: 'none', color: 'inherit' }} onClick={closeMenu}>
          <MenuItem>
            <AccountCircleIcon fontSize="small" sx={{ mr: 1, color: otherColors.blackTransparent }} />
            <Typography variant="body1">My Profile</Typography>
          </MenuItem>
        </Link>
        <Divider sx={{ my: 1 }} />
        <Link to="/logout" style={{ textDecoration: 'none' }} onClick={closeMenu}>
          <MenuItem>
            <Typography variant="body1" color="primary" sx={{ fontWeight: 'bold' }}>
              Log out
            </Typography>
          </MenuItem>
        </Link>
      </Menu>
    </>
  );
};
