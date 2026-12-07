import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  DEFAULT_EMAIL_TEMPLATE,
  DEFAULT_SMS_TEMPLATE,
  defaultNotificationConfig,
} from 'utils/lib/helpers/rcm/scheduled-outreach-config';
import { OutreachAction, OutreachConfigResponse } from 'utils/lib/types/api/scheduled-outreach.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OutreachConfiguration from '../../src/pages/OutreachConfiguration';
import { clearTemplate, templateText } from './templateEditor';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  snackbar: vi.fn(),
  client: {},
  flags: { mailingPaperStatementsEnabled: true, automatedPatientOutreachEnabled: true },
}));
vi.mock('../../src/api/api', () => ({ getOutreachConfig: mocks.get, saveOutreachConfig: mocks.save }));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: mocks.client }) }));
vi.mock('notistack', () => ({ enqueueSnackbar: mocks.snackbar }));
vi.mock('../../src/components/OutreachTracker', () => ({ OutreachTracker: () => null }));
vi.mock('utils/lib/ottehr-config/feature-flags', () => ({ FEATURE_FLAGS_CONFIG: mocks.flags }));

const reminder: OutreachAction = {
  id: 'reminder-id',
  trigger: { event: 'invoice-issued', daysAfter: 3 },
  actionType: 'send-notification',
  sendNotificationConfig: { mediums: ['sms'], smsTemplate: 'Pay {{amount}}', emailTemplate: '' },
};
const collections: OutreachAction = {
  id: 'collections-id',
  enabled: false,
  trigger: { event: 'invoice-due', daysAfter: 30, timeUnit: 'days' },
  actionType: 'refer-to-collections',
  referToCollectionsConfig: { agency: 'IC System', minimumBalance: 50, includePaymentHistory: true },
};
const restriction = { enabled: true, windowStart: '09:00', windowEnd: '18:00', timezone: 'America/Chicago' };

function config(actions: OutreachAction[] = [reminder, collections]): OutreachConfigResponse {
  return {
    planDefinition: { resourceType: 'PlanDefinition', status: 'active' },
    actions,
    notificationsTimeRestriction: restriction,
  };
}

const saveButton = (): HTMLElement => screen.getByRole('button', { name: 'Save changes' });
async function openConfiguration(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  render(<OutreachConfiguration />);
  await user.click(screen.getByRole('tab', { name: 'Configuration' }));
  await screen.findByRole('button', { name: 'Save changes' });
  for (const toggle of screen.getAllByRole('button', { name: 'Toggle action details' })) await user.click(toggle);
}
const section = (label: string): ReturnType<typeof within> =>
  within(screen.getByRole('region', { name: `Triggered by ${label}` }));

describe('Outreach Configuration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.client = {};
    mocks.get.mockResolvedValue(config());
    mocks.save.mockImplementation((_client, body: { actions: OutreachAction[] }) =>
      Promise.resolve(config(body.actions))
    );
  });

  it('starts every action collapsed and opens one that blocks saving', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(
      config([{ ...reminder, sendNotificationConfig: { mediums: ['sms'], smsTemplate: '', emailTemplate: '' } }])
    );
    render(<OutreachConfiguration />);
    await user.click(screen.getByRole('tab', { name: 'Configuration' }));
    const toggle = await screen.findByRole('button', { name: 'Toggle action details' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('textbox', { name: 'SMS Template' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Restrict notifications to specific hours' }));
    await user.click(saveButton());
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('SMS Template is required')).toBeVisible();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('opens a row from its summary and not from its switch or Delete button', async () => {
    const user = userEvent.setup();
    render(<OutreachConfiguration />);
    await user.click(screen.getByRole('tab', { name: 'Configuration' }));
    const row = within(await screen.findByRole('group', { name: 'Send Notification action' }));
    const toggle = row.getByRole('button', { name: 'Toggle action details' });

    await user.click(row.getByText('Day 3'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(row.getByRole('switch', { name: 'Enabled' }));
    expect(row.getByRole('switch', { name: 'Enabled' })).not.toBeChecked();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // MUI gives a disabled button pointer-events: none, so a click on it lands on the element under it.
    fireEvent.click(row.getByRole('button', { name: 'Delete action' }).parentElement!);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows saved actions under their trigger event and keeps Save disabled until an edit', async () => {
    const user = userEvent.setup();
    await openConfiguration(user);
    const reminderRow = section('Invoice Issue Date').getByRole('group', { name: 'Send Notification action' });
    expect(within(reminderRow).getByText('Day 3')).toBeVisible();
    expect(reminderRow.querySelector('.MuiChip-colorSuccess')).toHaveTextContent('Send Notification');
    expect(within(reminderRow).getByRole('switch', { name: 'Enabled' })).toBeChecked();
    expect(within(reminderRow).queryByText('Enabled')).not.toBeInTheDocument();
    expect(within(reminderRow).getByText('via')).toBeVisible();
    expect(within(reminderRow).getByText('SMS', { selector: '.MuiChip-label' }).parentElement).toHaveStyle({
      color: 'rgb(67, 160, 71)',
    });
    expect(
      section('Invoice Due Date')
        .getByRole('group', { name: 'Refer to Collections action' })
        .querySelector('.MuiChip-colorError')
    ).toHaveTextContent('Refer to Collections');
    expect(templateText(section('Invoice Issue Date').getByRole('textbox', { name: 'SMS Template' }))).toBe(
      'Pay {{amount}}'
    );
    expect(
      section('Invoice Due Date').getByText('Automated referral to collections action is not yet available.')
    ).toBeVisible();
    expect(saveButton()).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'SMS Template' }), '!');
    expect(saveButton()).toBeEnabled();
  });

  it('lists the success and failure channels of a card charge on its collapsed row', async () => {
    const user = userEvent.setup();
    const notification = defaultNotificationConfig();
    mocks.get.mockResolvedValue(
      config([
        {
          id: 'charge-id',
          trigger: { event: 'invoice-due', daysAfter: 5 },
          actionType: 'charge-card',
          chargeCardConfig: {
            onSuccess: { ...notification, mediums: ['sms', 'email'] },
            onFailure: { ...notification, mediums: ['paper-mail'] },
            retryAttempts: 0,
            retryIntervalDays: 0,
          },
        },
      ])
    );
    render(<OutreachConfiguration />);
    await user.click(screen.getByRole('tab', { name: 'Configuration' }));
    const row = await screen.findByRole('group', { name: 'Charge Credit Card on File action' });
    expect(within(row).getByRole('button', { name: 'Toggle action details' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(row).toHaveTextContent('· on success sendSMSEmail· on failure sendMail Statement');
    expect(within(row).getByText('Email').parentElement).toHaveStyle({ color: 'rgb(2, 119, 189)' });
    expect(within(row).getByText('Mail Statement').parentElement).toHaveStyle({ color: 'rgb(78, 52, 46)' });
    await user.click(within(row).getByRole('button', { name: 'Toggle action details' }));
    await user.click(within(row).getByRole('checkbox', { name: 'Notify on Failed Charge' }));
    expect(within(row).getByText('· on success send')).toBeVisible();
    expect(within(row).queryByText('· on failure send')).not.toBeInTheDocument();
  });

  it('sends every action back with ids and unshown fields untouched', async () => {
    const user = userEvent.setup();
    await openConfiguration(user);
    await user.type(screen.getByRole('textbox', { name: 'SMS Template' }), '!');
    await user.click(saveButton());
    expect(mocks.save).toHaveBeenCalledWith(mocks.client, {
      actions: [
        { ...reminder, sendNotificationConfig: { ...reminder.sendNotificationConfig, smsTemplate: 'Pay {{amount}}!' } },
        collections,
      ],
      notificationsTimeRestriction: restriction,
    });
    expect(mocks.snackbar).toHaveBeenCalledWith('Outreach settings saved', { variant: 'success' });
    expect(saveButton()).toBeDisabled();
  });

  it('adds a default send-notification action under Invoice Due Date limited to invoice events', async () => {
    const user = userEvent.setup();
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    await openConfiguration(user);
    await user.click(section('Invoice Due Date').getByRole('button', { name: 'Add action' }));
    const added = section('Invoice Due Date').getByRole('group', { name: 'Send Notification action' });
    await user.click(within(added).getByRole('combobox', { name: 'Trigger Event' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Invoice Issue Date',
      'Invoice Due Date',
    ]);
    await user.keyboard('{Escape}');
    await user.click(saveButton());
    expect(mocks.save.mock.calls[0][1].actions).toEqual([
      reminder,
      collections,
      {
        id: '00000000-0000-4000-8000-000000000000',
        trigger: { event: 'invoice-due', daysAfter: 0 },
        actionType: 'send-notification',
        sendNotificationConfig: {
          mediums: ['email'],
          smsTemplate: DEFAULT_SMS_TEMPLATE,
          emailTemplate: DEFAULT_EMAIL_TEMPLATE,
        },
      },
    ]);
  });

  it('applies the default charge-card config and sets a one-day interval when retries are raised', async () => {
    const user = userEvent.setup();
    await openConfiguration(user);
    const action = section('Invoice Issue Date').getByRole('group', { name: 'Send Notification action' });
    await user.click(within(action).getByRole('combobox', { name: 'Action Type' }));
    await user.click(screen.getByRole('option', { name: 'Charge Credit Card on File' }));
    expect(screen.getByRole('spinbutton', { name: 'Retry interval days' })).toBeDisabled();
    await user.type(screen.getByRole('spinbutton', { name: 'Retry attempts' }), '2');
    expect(screen.getByRole('spinbutton', { name: 'Retry interval days' })).toHaveValue(1);
    await user.click(saveButton());
    expect(mocks.save.mock.calls[0][1].actions[0]).toEqual({
      id: 'reminder-id',
      trigger: reminder.trigger,
      actionType: 'charge-card',
      chargeCardConfig: {
        onSuccess: defaultNotificationConfig(),
        onFailure: defaultNotificationConfig(),
        retryAttempts: 2,
        retryIntervalDays: 1,
      },
    });
  });

  it('blocks saving an empty template', async () => {
    const user = userEvent.setup();
    await openConfiguration(user);
    await clearTemplate(user, screen.getByRole('textbox', { name: 'SMS Template' }));
    await user.click(saveButton());
    expect(screen.getByText('SMS Template is required')).toBeVisible();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
