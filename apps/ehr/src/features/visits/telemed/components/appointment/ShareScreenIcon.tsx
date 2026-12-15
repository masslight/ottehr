import { SvgIcon, SvgIconProps } from '@mui/material';
import { FC } from 'react';

export const ShareScreenIcon: FC<SvgIconProps> = (props) => (
  <SvgIcon {...props}>
    <path d="M5 4h14a2 2 0 0 1 2 2v10H3V6a2 2 0 0 1 2-2Zm0 2v8h14V6H5Z" />
    <path d="M1 17h22v1a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-1Z" />
    <path d="M12 7l-3.5 3.5H11V13h2v-2.5h2.5L12 7Z" />
  </SvgIcon>
);
