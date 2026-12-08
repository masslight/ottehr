import { defineStory } from '../../harness/story';
import { practitionerRoleListMocks, renderPractitionerRoleList } from './_practitionerRoleList';

export default defineStory({
  title: 'Deactivate schedule?',
  source: 'apps/ehr/src/components/schedule/PractitionerRoleList.tsx',
  base: 'AppDialog',
  kind: 'destructive-confirm',
  where: 'Admin → Employees → edit employee → Schedules → switch the Active toggle off',
  mocks: practitionerRoleListMocks,
  render: renderPractitionerRoleList,
  play: async ({ user, waitFor }) => {
    // The Switch's input is a checkbox named "Deactivate schedule" on this branch but an unnamed role="switch"
    // on develop, so find it by its MUI class, which both share.
    const toggle = await waitFor(
      () => {
        const input = document.querySelector<HTMLInputElement>('input.MuiSwitch-input');
        if (!input) throw new Error('schedule toggle not rendered yet');
        return input;
      },
      { timeout: 10000 }
    );
    await user.click(toggle);
  },
});
