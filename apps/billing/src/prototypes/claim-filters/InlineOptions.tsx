import { Box, PopperProps } from '@mui/material';
import { ReactElement } from 'react';

// The stock Autocomplete draws its options in a Popper floating over the page. Inside a popover that
// would be a popup on a popup, so the pickers here draw the options in place instead, under the
// input. This is the "GitHub's picker" recipe from the MUI Autocomplete docs: `open` held true,
// `disablePortal`, and this plain block passed as the popper slot.
//
// Only the children are taken: the popper's own class would position the block absolutely.
export function InlineOptions({ children }: PopperProps): ReactElement {
  return <Box>{children as ReactElement}</Box>;
}
