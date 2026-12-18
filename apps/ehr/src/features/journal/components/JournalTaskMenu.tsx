import HowToRegOutlinedIcon from '@mui/icons-material/HowToRegOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddOutlined';
import ShortcutIcon from '@mui/icons-material/Shortcut';
import { Box, Divider, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useEffect, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { DEFAULT_TOOLTIP_PROPS } from 'src/components/WithTooltip';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { useAssignTask, useUnassignTask } from 'src/features/visits/in-person/hooks/useTasks';
import { useApiClients } from 'src/hooks/useAppClients';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { FAX_TASK, Task } from 'utils/lib/types/data/tasks/types';
import { AssignTaskDialog } from '../../tasks/components/AssignTaskDialog';
import { taskMenuAction } from '../helpers/journalHelpers';

/** The fields of the Tasks page's task that its dialogs (Assign task, Support Chat) read. */
export const journalItemTask = (item: JournalItem): Task => ({
  id: item.taskId ?? '',
  category: item.category ?? '',
  createdDate: item.since,
  title: item.title ?? item.label,
  subtitle: '',
  status: item.assigneeId ? 'in-progress' : 'ready',
  completable: !!item.completable,
  assignee: item.assigneeId ? { id: item.assigneeId, name: item.assigneeName ?? '', date: '' } : undefined,
  chat: { hasUnread: !!item.unread },
});

/** A Support Chat request (texts are their own kind): Complete and its chat go through the Support Chat dialog. */
export const isSupportChatRequest = (item: JournalItem): boolean =>
  FEATURE_FLAGS.SUPPORT_CHAT_ENABLED && item.kind === 'patient-request';

export interface JournalTaskMenuTarget {
  item: JournalItem;
  anchor: HTMLElement;
}

interface Props {
  target: JournalTaskMenuTarget;
  /** The menu and any dialog it opened are closed. */
  onDone: () => void;
  onNotes: (taskId: string) => void;
  /** Support Chat requests: the Tasks page's Support Chat dialog, or its "Complete the request" dialog. */
  onSupportChat: (item: JournalItem, completing: boolean) => void;
  /** Text tasks: the same chat as the row's Text icon. */
  onText?: () => void;
  onComplete: (item: JournalItem) => Promise<void>;
  /** Reloads the journal after an assign. */
  onChanged: () => void;
}

/**
 * The menu a task's to-do opens: what the Tasks page offers for that task, in one place. Its button, Internal notes,
 * Complete (assignee or unassigned, as Assign me + Complete) and the ⋮ menu's assign items.
 */
export const JournalTaskMenu = ({
  target,
  onDone,
  onNotes,
  onSupportChat,
  onText,
  onComplete,
  onChanged,
}: Props): ReactElement => {
  const { item, anchor } = target;
  const { oystehr } = useApiClients();
  const currentUser = useEvolveUser();
  const myId = getIdFromReference(currentUser?.profile);
  const { mutateAsync: assignTask } = useAssignTask();
  const { mutateAsync: unassignTask } = useUnassignTask();
  const [menuOpen, setMenuOpen] = useState(true);
  const onClose = (): void => setMenuOpen(false);
  const [assigning, setAssigning] = useState(false);
  const [confirmFax, setConfirmFax] = useState(false);
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    if (!menuOpen && !assigning && !confirmFax) onDone();
  }, [menuOpen, assigning, confirmFax, onDone]);

  const action = taskMenuAction(item);
  const supportChat = isSupportChatRequest(item);
  const heldByOther = !!item.assigneeId && item.assigneeId !== myId;
  const holder = item.assigneeName || 'someone else';
  const unfiledFax = item.kind === 'fax' && item.code === FAX_TASK.code.matchInboundFax && !item.faxFiled;

  const run = async (work: () => Promise<unknown>, failure: string): Promise<void> => {
    onClose();
    try {
      await work();
    } catch (error) {
      console.error(error);
      enqueueSnackbar(failure, { variant: 'error' });
    }
    onChanged();
  };
  const assignMe = async (): Promise<void> => {
    if (!myId || !currentUser?.userName) return;
    await assignTask({ taskId: item.taskId!, assignee: { id: myId, name: currentUser.userName } });
  };
  const complete = async (): Promise<void> => {
    setCompleting(true);
    try {
      await onComplete(item);
    } finally {
      setCompleting(false);
      setConfirmFax(false);
    }
  };

  const openDoseSpot = async (): Promise<void> => {
    onClose();
    if (!oystehr) return;
    try {
      const { ssoLink } = await oystehr.erx.connectPractitioner();
      window.open(ssoLink, '_blank');
    } catch (error) {
      console.error(error);
      enqueueSnackbar('An error occurred. Please try again.', { variant: 'error' });
    }
  };

  const completeItem = (
    <MenuItem
      disabled={heldByOther}
      onClick={() => {
        if (supportChat) {
          // The Tasks page completes a request in its "Complete the request" dialog; an unassigned one is mine first.
          onClose();
          void (async () => {
            try {
              if (!item.assigneeId) await assignMe();
              onSupportChat(item, true);
            } catch (error) {
              console.error(error);
              enqueueSnackbar('An error occurred. Please try again.', { variant: 'error' });
              onChanged();
            }
          })();
          return;
        }
        onClose();
        if (unfiledFax) setConfirmFax(true);
        else void complete();
      }}
    >
      <ListItemText primary="Complete" />
    </MenuItem>
  );

  return (
    <>
      <Menu
        open={menuOpen}
        anchorEl={anchor}
        onClose={onClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { minWidth: 240, maxWidth: 340 } } }}
      >
        <Box sx={{ px: 2, pt: 0.5, pb: 1 }}>
          <Box sx={{ fontWeight: 500, fontSize: '14px', lineHeight: 1.35 }}>{item.title ?? item.label}</Box>
          <Box sx={{ color: 'text.secondary', fontSize: '13px' }}>
            {item.assigneeId ? `Assigned to ${item.assigneeName || 'someone'}` : 'Unassigned'}
          </Box>
        </Box>
        <Divider />
        {supportChat && (
          <MenuItem
            onClick={() => {
              onClose();
              onSupportChat(item, false);
            }}
          >
            <ListItemText primary="Support Chat" />
          </MenuItem>
        )}
        {item.kind === 'text-message' && onText && (
          <MenuItem
            onClick={() => {
              onClose();
              onText();
            }}
          >
            <ListItemText primary="Text" />
          </MenuItem>
        )}
        {action?.dosespot && (
          <MenuItem onClick={() => void openDoseSpot()}>
            <ListItemText primary={action.label} />
          </MenuItem>
        )}
        {action?.href && (
          <MenuItem component="a" href={action.href} target="_blank" rel="noopener" onClick={onClose}>
            <ListItemText primary={action.label} />
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            onClose();
            onNotes(item.taskId!);
          }}
        >
          <ListItemText primary="Internal notes" />
        </MenuItem>
        {item.completable &&
          (heldByOther ? (
            // A disabled item gets no pointer events; its wrapper does, so its hover says who holds the task.
            <Tooltip {...DEFAULT_TOOLTIP_PROPS} title={`Assigned to ${holder}`} placement="right">
              <span>{completeItem}</span>
            </Tooltip>
          ) : (
            completeItem
          ))}
        <Divider />
        {item.assigneeId ? (
          <MenuItem
            onClick={() => void run(() => unassignTask({ taskId: item.taskId! }), 'Failed to unassign the task.')}
          >
            <ListItemIcon>
              <ShortcutIcon color="primary" style={{ transform: 'scaleX(-1)' }} />
            </ListItemIcon>
            <ListItemText primary="Unassign" />
          </MenuItem>
        ) : (
          <MenuItem disabled={!myId} onClick={() => void run(assignMe, 'Failed to assign the task.')}>
            <ListItemIcon>
              <HowToRegOutlinedIcon color="primary" />
            </ListItemIcon>
            <ListItemText primary="Assign me" />
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            onClose();
            setAssigning(true);
          }}
        >
          <ListItemIcon>
            <PersonAddIcon color="primary" style={{ transform: 'scaleX(-1)' }} />
          </ListItemIcon>
          <ListItemText primary="Assign to someone else" />
        </MenuItem>
      </Menu>
      {assigning && (
        <AssignTaskDialog
          task={journalItemTask(item)}
          handleClose={() => setAssigning(false)}
          refetchData={onChanged}
        />
      )}
      {/* The Tasks page's confirm for an unfiled fax (CompleteUnfiledFaxButton). */}
      <AppDialog
        variant="confirm"
        open={confirmFax}
        onClose={() => setConfirmFax(false)}
        title="Complete without filing?"
        primary={{ label: 'Complete', loading: completing, onClick: complete }}
      >
        This fax hasn't been filed to a patient's chart. Once the task is completed, the fax can no longer be filed or
        deleted.
      </AppDialog>
    </>
  );
};
