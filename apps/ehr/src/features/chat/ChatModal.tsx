import { Close, Search } from '@mui/icons-material';
import SendIcon from '@mui/icons-material/Send';
import {
  Avatar,
  Box,
  Button,
  CircularProgress,
  Dialog,
  Divider,
  GridLegacy as Grid,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  useTheme,
} from '@mui/material';
import Typography from '@mui/material/Typography';
import { Location, Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { ChangeEvent, memo, ReactElement, UIEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { getPatientName } from 'src/shared/utils/getPatientName';
import { initialsFromName } from 'utils/lib/fhir/chat';
import { AppointmentMessaging, ConversationMessage } from 'utils/lib/types/api/messaging.types';
import { Timezone } from 'utils/lib/types/common';
import { markChatMessagesRead } from '../../api/api';
import { CompleteConfiguration } from '../../components/CompleteConfiguration';
import { LANGUAGES } from '../../constants';
import { dataTestIds } from '../../constants/data-test-ids';
import { useApiClients } from '../../hooks/useAppClients';
import useEvolveUser, { EvolveUser } from '../../hooks/useEvolveUser';
import {
  buildQuickTextVariables,
  hasUnresolvedTokens,
  QuickTextsContext,
  resolveQuickText,
  useChatConversation,
  useGetMessagingConfigQuery,
  useQuickTextsQuery,
  useSendMessagesMutation,
} from './chat.queries';
import { markReadUpTo, readCutoff, sendIdsOf, ShownMessage } from './conversation';

const MESSAGE_CONTAINER_ID = 'message-container';
const SCROLL_EDGE_PX = 40;

function scrollToBottomOfChat(): void {
  // this helps with the scroll working,
  // not sure why setting it to 0 works.
  // maybe the element scrollHeight isn't set
  // and this waiting helps?
  setTimeout(() => {
    const element = document.getElementById(MESSAGE_CONTAINER_ID);
    if (element) {
      element.scrollTop = element?.scrollHeight;
    }
  }, 0);
}

export interface MessageModel extends ShownMessage {
  resolvedId?: string | undefined;
}

const makePendingSentMessage = (text: string, timezone: string, sender: EvolveUser): MessageModel => {
  const id = `pending_sent_message_${Math.round(Math.random() * 100)}`;
  const now = DateTime.now().setZone(timezone);
  // todo: consts for these format strings somewhere, or just send the date from BE and do all the formatting in one place
  const sentDay = now.toLocaleString({ day: 'numeric', month: 'numeric', year: '2-digit' }, { locale: 'en-us' });
  const sentTime = now.toLocaleString({ timeStyle: 'short' }, { locale: 'en-us' });

  return {
    id,
    sender: sender.userName, // todo
    sentAt: now.toUTC().toISO() ?? '',
    sentDay,
    sentTime,
    content: text,
    isRead: true,
    resolvedId: undefined,
    isFromPatient: false,
  };
};

const ChatModal = memo(
  ({
    appointment,
    patient,
    onClose,
    onMarkAllRead,
    onReadStateSettled,
    quickTextsContext,
    sendDisabled = false,
  }: {
    appointment: AppointmentMessaging;
    patient?: Patient;
    currentLocation?: Location;
    onClose: () => void;
    onMarkAllRead: () => void;
    onReadStateSettled?: () => void;
    quickTextsContext: QuickTextsContext;
    sendDisabled?: boolean;
  }): ReactElement => {
    const theme = useTheme();
    const { oystehrZambda } = useApiClients();
    const currentUser = useEvolveUser();
    const [messageText, setMessageText] = useState<string>('');
    const [quickTextsOpen, setQuickTextsOpen] = useState<boolean>(false);
    const [quickTextSearchTerm, setQuickTextSearchTerm] = useState<string>('');
    const [language, setLanguage] = useState<LANGUAGES>(LANGUAGES.english);
    const [isMessagingSetup, setIsMessagingSetup] = useState<boolean>(true);

    const [pendingMessageSend, setPendingMessageSend] = useState<MessageModel | undefined>();
    const stickToBottom = useRef(true);

    const { patient: patientFromAppointment, smsModel: model } = appointment;
    const timezone = DateTime.now().zoneName;

    let patientName;
    if (patientFromAppointment?.firstName || patientFromAppointment?.lastName)
      patientName = `${patientFromAppointment?.firstName || ''} ${patientFromAppointment?.lastName || ''}`;

    const numbersToSendTo = useMemo(() => {
      const numbers = (model?.recipients ?? []).map((recipient) => recipient.smsNumber);
      const uniqueNumbers = Array.from(new Set(numbers));
      if (uniqueNumbers.length === 0) {
        return undefined;
      } else {
        if (uniqueNumbers.length > 1) {
          console.log('multiple numbers associated with this patient; using first');
        }
        return uniqueNumbers;
      }
    }, [model?.recipients]);

    const sendMessagesMutation = useSendMessagesMutation(
      patientFromAppointment.id,
      messageText,
      (sendResult) => {
        if (sendResult) {
          setPendingMessageSend(sendResult);
          setMessageText('');
          // The lock is released when this poll settles, not when the selected ID shows up: get-conversation
          // dedupes identical multi-recipient sends and may drop the Communication this result points at.
          const keepSendResult = (): void =>
            setConversationMessages((previous) =>
              previous.some((m) => sendIdsOf(m).some((id) => sendIdsOf(sendResult).includes(id)))
                ? previous
                : [...previous, sendResult]
            );
          stickToBottom.current = true;
          void pollNewer()
            .catch((e) => {
              console.error('failed to refresh messages after send: ', e);
              keepSendResult();
            })
            .finally(() => setPendingMessageSend(undefined));
        } else {
          throw new Error('send message failed - no id returned');
        }
      },
      (error) => {
        console.error('send message failure: ', error);
        setPendingMessageSend(undefined);
      }
    );

    const {
      messages: conversationMessages,
      setMessages: setConversationMessages,
      isInitialLoading: isMessagesInitialLoading,
      hasOlder,
      isLoadingOlder,
      loadOlder,
      pollNewer,
    } = useChatConversation(patientFromAppointment.id, timezone, Boolean(numbersToSendTo?.length));

    const messages: MessageModel[] = useMemo(() => {
      const pendingIds = new Set(pendingMessageSend ? sendIdsOf(pendingMessageSend) : []);
      const pending =
        pendingMessageSend && !conversationMessages.some((m) => sendIdsOf(m).some((id) => pendingIds.has(id)))
          ? [pendingMessageSend]
          : [];
      return [...conversationMessages, ...pending];
    }, [conversationMessages, pendingMessageSend]);

    const newMessagesStartId = useMemo(() => {
      return messages.find((message) => {
        return !message.isRead;
      })?.id;
    }, [messages]);

    const markAllRead = async (): Promise<void> => {
      const hasUnreadShown = conversationMessages.some((m) => !m.isRead && m.isFromPatient);
      const sentUpTo = readCutoff(conversationMessages);
      if (currentUser && oystehrZambda && sentUpTo && (hasUnreadShown || model?.hasUnreadMessages)) {
        onMarkAllRead();
        try {
          await markChatMessagesRead(oystehrZambda, {
            patientId: patientFromAppointment.id,
            sentUpTo,
          });
          setConversationMessages((shown) => markReadUpTo(shown, sentUpTo));
        } catch (e) {
          console.error('failed to mark messages as read: ', e);
        } finally {
          onReadStateSettled?.();
        }
      }
    };

    const handleSendMessage = async (event: UIEvent, message: string): Promise<void> => {
      event.preventDefault();

      if (message.trim() === '' || sendDisabled || sendMessagesMutation.isPending || pendingMessageSend !== undefined) {
        return;
      }
      if (!currentUser) {
        throw new Error(`Message send failed. Current user is not defined`);
      }
      const newPendingMessage = makePendingSentMessage(message, timezone, currentUser);
      setPendingMessageSend(newPendingMessage);
      await sendMessagesMutation.mutateAsync(newPendingMessage);

      void markAllRead();
    };

    const selectQuickText = (text: string): void => {
      setMessageText(text);
      setQuickTextsOpen(false);
    };

    const handleClose = (): void => {
      void markAllRead();
      onClose();
    };

    const { data: rawQuickTexts = [] } = useQuickTextsQuery();
    const quickTexts = useMemo(() => {
      const vars = buildQuickTextVariables(quickTextsContext);
      return rawQuickTexts.map((quickPick) => resolveQuickText(quickPick, vars));
    }, [rawQuickTexts, quickTextsContext]);
    const visibleQuickTexts = useMemo(
      // Templates whose tokens have no value here (e.g. {{office-phone}} with no known office) are hidden rather
      // than offered with a literal placeholder the user could send to the patient.
      () =>
        quickTexts.filter((text) => (text[language] ?? '').trim().length > 0 && !hasUnresolvedTokens(text[language])),
      [quickTexts, language]
    );
    const searchedQuickTexts = useMemo(() => {
      const term = quickTextSearchTerm.trim().toLowerCase();
      if (!term) return visibleQuickTexts;
      return visibleQuickTexts.filter((text) => {
        const haystack = `${text.name} ${text.english} ${text.spanish ?? ''}`.toLowerCase();
        return haystack.includes(term);
      });
    }, [visibleQuickTexts, quickTextSearchTerm]);

    const MessageBodies: JSX.Element[] = useMemo(() => {
      return messages.map((message) => {
        const contentKey = message.resolvedId ?? message.id;
        const isPending = message.id === pendingMessageSend?.id || message.id === pendingMessageSend?.resolvedId;
        return (
          <MessageBody
            key={message.id}
            isPending={isPending}
            contentKey={contentKey}
            message={message}
            hasNewMessageLine={newMessagesStartId !== undefined && message.id === newMessagesStartId}
            showDaySent={true} //keeping this config in case minds change again, YAGNI, I know
            timezone={timezone}
          />
        );
      });
    }, [messages, newMessagesStartId, pendingMessageSend, timezone]);

    const heightBeforeOlder = useRef<number | undefined>();

    const handleMessagesScroll = (event: UIEvent<HTMLDivElement>): void => {
      const element = event.currentTarget;
      stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < SCROLL_EDGE_PX;
      if (element.scrollTop < SCROLL_EDGE_PX && hasOlder && !isLoadingOlder) {
        heightBeforeOlder.current = element.scrollHeight;
        void loadOlder();
      }
    };

    const oldestMessageId = messages[0]?.id;
    const newestMessageId = messages[messages.length - 1]?.id;

    useLayoutEffect(() => {
      const element = document.getElementById(MESSAGE_CONTAINER_ID);
      if (!element || heightBeforeOlder.current === undefined) return;
      element.scrollTop += element.scrollHeight - heightBeforeOlder.current;
      heightBeforeOlder.current = undefined;
    }, [oldestMessageId]);

    useEffect(() => {
      if (!isLoadingOlder) heightBeforeOlder.current = undefined;
    }, [isLoadingOlder]);

    useEffect(() => {
      if (newestMessageId && stickToBottom.current) {
        scrollToBottomOfChat();
      }
    }, [newestMessageId, isMessagesInitialLoading]);

    const fillStopped = useRef(false);

    useEffect(() => {
      const element = document.getElementById(MESSAGE_CONTAINER_ID);
      if (!element || isMessagesInitialLoading || !hasOlder || isLoadingOlder || fillStopped.current) return;
      if (element.scrollHeight - element.clientHeight >= SCROLL_EDGE_PX) return;
      heightBeforeOlder.current = element.scrollHeight;
      void loadOlder().then((loaded) => {
        if (!loaded) fillStopped.current = true;
      });
    }, [isMessagesInitialLoading, hasOlder, isLoadingOlder, loadOlder, messages.length]);

    const { isLoading: isMessagingConfigLoading } = useGetMessagingConfigQuery(
      (data) => {
        if (!data?.transactionalSMSConfig && !data?.conversationConfig) {
          setIsMessagingSetup(false);
        }
      },
      // todo: Need to change this when sdk is updated to return code in response instead of 404
      () => setIsMessagingSetup(false)
    );

    const handleSetup = (): void => {
      window.open('https://docs.oystehr.com/ottehr/setup/messaging/', '_blank');
    };

    return (
      <Dialog
        open={true}
        onClose={handleClose}
        aria-labelledby="modal-title"
        aria-describedby="modal-description"
        maxWidth="md"
        fullWidth
      >
        <form>
          <Grid container>
            <Grid item xs={12} sx={{ margin: '24px 24px 16px 24px' }}>
              <Typography id="modal-title" variant="h4" sx={{ fontWeight: 600, color: theme.palette.primary.dark }}>
                Chat with {patientName || getPatientName(patient?.name).firstLastName}
              </Typography>
              <Typography
                id="modal-description"
                variant="h5"
                data-testid={dataTestIds.telemedEhrFlow.chatModalDescription}
                sx={{ fontWeight: 600, color: theme.palette.primary.dark }}
              >
                {numbersToSendTo ? numbersToSendTo.join(', ') : ''}
              </Typography>
              <IconButton
                aria-label="Close"
                onClick={handleClose}
                sx={{
                  position: 'absolute',
                  right: 16,
                  top: 16,
                }}
              >
                <Close />
              </IconButton>
            </Grid>
            <Grid item xs={12}>
              <Divider />
            </Grid>
          </Grid>
          <Grid
            container
            id={MESSAGE_CONTAINER_ID}
            onScroll={handleMessagesScroll}
            sx={{ height: '400px', overflowY: 'scroll', padding: '24px 32px 16px 24px' }}
          >
            {isMessagesInitialLoading || isMessagingConfigLoading ? (
              <Grid
                item
                xs={12}
                sx={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <CircularProgress />
              </Grid>
            ) : (
              <>
                {isLoadingOlder && (
                  <Grid item xs={12} sx={{ display: 'flex', justifyContent: 'center' }}>
                    <CircularProgress size={24} />
                  </Grid>
                )}
                {MessageBodies}
              </>
            )}
          </Grid>
          {!isMessagingSetup && !isMessagingConfigLoading && (
            <Grid item sx={{ margin: '24px' }}>
              <CompleteConfiguration handleSetup={handleSetup} />
            </Grid>
          )}
          <Divider />
          <Grid container sx={{ margin: '16px 0 16px 24px', width: 'auto' }}>
            <Grid item xs={8.35}>
              <TextField
                id="patient-message"
                label="Message to the patient"
                value={messageText}
                disabled={pendingMessageSend !== undefined}
                autoComplete="off"
                onChange={(event: ChangeEvent<HTMLInputElement>) => setMessageText(event.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    await handleSendMessage(e, messageText);
                  }
                }}
                fullWidth
                multiline
                inputProps={{ maxLength: 300 }}
                helperText={`${messageText.length} / 300`}
              />
            </Grid>

            <Grid item xs={3} sx={{ alignSelf: 'center', textAlign: 'center', display: 'flex' }}>
              <Button
                sx={{ marginX: 1, borderRadius: '100px', textTransform: 'none', fontWeight: 500 }}
                variant="outlined"
                onClick={() => setQuickTextsOpen(true)}
                disabled={pendingMessageSend !== undefined}
              >
                Quick text
              </Button>
              <Button
                sx={{
                  background: theme.palette.primary.main,
                  borderRadius: '100px',
                  textTransform: 'none',
                }}
                variant="contained"
                // size="small"
                startIcon={<SendIcon />}
                onClick={(event) => handleSendMessage(event, messageText)}
                loading={pendingMessageSend !== undefined}
                disabled={sendDisabled}
                type="submit"
              >
                Send
              </Button>
            </Grid>
          </Grid>
          <AppDialog
            variant="form"
            size="m"
            open={quickTextsOpen}
            onClose={() => setQuickTextsOpen(false)}
            title="Quick text"
          >
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Select a quick text to populate the message to the patient
                </Typography>
                <ToggleButtonGroup
                  sx={{
                    '& .MuiToggleButton-sizeSmall': {
                      textTransform: 'none',
                      color: theme.palette.primary.main,
                      fontSize: '13px',
                      fontWeight: 500,
                    },
                    '& .MuiToggleButton-sizeSmall:hover': {
                      color: theme.palette.primary.contrastText,
                      backgroundColor: theme.palette.primary.light,
                    },
                    '& .Mui-selected': {
                      color: `${theme.palette.primary.contrastText} !important`,
                      backgroundColor: `${theme.palette.primary.main} !important`,
                      textTransform: 'none',
                    },
                  }}
                  size="small"
                  exclusive
                  value={language}
                  onChange={(_e: React.MouseEvent<HTMLElement>, value: LANGUAGES) => {
                    if (value) setLanguage(value);
                  }}
                >
                  <ToggleButton value={LANGUAGES.english} sx={{ padding: '4px 10px 4px 10px' }}>
                    English
                  </ToggleButton>
                  <ToggleButton value={LANGUAGES.spanish} sx={{ padding: '4px 10px 4px 10px' }}>
                    Spanish
                  </ToggleButton>
                </ToggleButtonGroup>
              </Box>
              <TextField
                fullWidth
                size="small"
                placeholder="Search quick texts"
                value={quickTextSearchTerm}
                onChange={(e) => setQuickTextSearchTerm(e.target.value)}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      {quickTextSearchTerm.length > 0 ? (
                        <IconButton
                          aria-label="clear search"
                          onClick={() => setQuickTextSearchTerm('')}
                          onMouseDown={(event) => event.preventDefault()}
                          size="small"
                          sx={{ p: 0 }}
                        >
                          <Close fontSize="small" />
                        </IconButton>
                      ) : (
                        <Search fontSize="small" />
                      )}
                    </InputAdornment>
                  ),
                }}
              />
              <Box sx={{ height: 360, overflowY: 'auto' }}>
                {visibleQuickTexts.length === 0 ? (
                  <Typography variant="body2" sx={{ p: 1, color: theme.palette.text.secondary }}>
                    No quick texts configured. Admins can add them in EHR Admin → Quick Picks → Quick Texts.
                  </Typography>
                ) : searchedQuickTexts.length === 0 ? (
                  <Typography variant="body2" sx={{ p: 1, color: theme.palette.text.secondary }}>
                    No quick texts match your search.
                  </Typography>
                ) : (
                  <List sx={{ padding: 0 }}>
                    {searchedQuickTexts.map((text, index) => {
                      const body = text[language] ?? '';
                      return (
                        <ListItem
                          key={`${index}-${text.name}`}
                          sx={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            padding: 1,
                            my: '8px',
                            borderRadius: 1,
                            backgroundColor: 'rgba(77, 21, 183, 0.04)',
                            cursor: 'pointer',
                            transition: 'background-color 120ms ease',
                            '&:hover': {
                              backgroundColor: 'rgba(77, 21, 183, 0.12)',
                            },
                          }}
                          onClick={() => selectQuickText(body)}
                        >
                          <Typography variant="body2" sx={{ fontWeight: 600, color: theme.palette.primary.dark }}>
                            {text.name}
                          </Typography>
                          <Typography variant="body2">{body}</Typography>
                        </ListItem>
                      );
                    })}
                  </List>
                )}
              </Box>
            </Box>
          </AppDialog>
        </form>
      </Dialog>
    );
  }
);

export default ChatModal;

interface MessageBodyProps {
  isPending: boolean;
  hasNewMessageLine: boolean;
  message: ConversationMessage;
  contentKey: string;
  showDaySent: boolean;
  timezone: Timezone;
}
const MessageBody: React.FC<MessageBodyProps> = (props) => {
  const { isPending, message, contentKey, hasNewMessageLine, showDaySent, timezone } = props;
  const theme = useTheme();
  const authorInitials = initialsFromName(message.sender);

  const sentTimeLabel = (() => {
    if (!message.sentTime || !message.sentDay) return '';
    const sentDate = DateTime.fromFormat(`${message.sentDay} ${message.sentTime}`, 'M/d/yy h:mm a', {
      zone: timezone,
    });

    return sentDate.toFormat('M/d/yy h:mm a ZZZZ', { locale: 'en-US' });
  })();

  return (
    <Grid container item key={contentKey} spacing={3} sx={{ opacity: isPending ? '0.5' : '1.0' }}>
      {hasNewMessageLine && (
        <Grid item xs={12}>
          <Divider
            sx={{
              '&::before, &::after': { borderTop: `thin solid ${theme.palette.warning.main}` },
              color: theme.palette.warning.main,
            }}
          >
            New messages
          </Divider>
        </Grid>
      )}
      <Grid item container display={'table-row-group'} xs={12} spacing={0}>
        {showDaySent && (
          <Grid item xs={12} sx={{ paddingBottom: '0px' }}>
            <Typography
              variant="body1"
              color={'rgb(0, 0, 0, 0.7)'}
              textAlign="center"
              sx={{
                paddingTop: '40px',
              }}
            >
              {`${sentTimeLabel}`}
            </Typography>
          </Grid>
        )}
        <Grid
          item
          container
          xs={12}
          display={'table-row'}
          sx={{
            opacity: isPending ? '0.5' : '1.0',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-start',
          }}
        >
          <Avatar
            sx={{
              backgroundColor: message.isFromPatient ? theme.palette.secondary.main : theme.palette.primary.main,
              fontSize: authorInitials.length > 3 ? '12px' : '16px',
              marginInlineEnd: '8px',
            }}
          >
            {authorInitials}
          </Avatar>
          <Typography variant="body1" color="primary.dark" fontWeight={600}>
            {message.sender}
          </Typography>
        </Grid>
        <Grid
          item
          container
          display={'table-row'}
          xs={12}
          sx={{
            opacity: isPending ? '0.5' : '1.0',
            padding: '2px',
            paddingTop: '8px',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
          }}
        >
          <Grid item xs={11}>
            <Typography variant="body1" sx={{ whiteSpace: 'pre-line', paddingBottom: '20px', wordWrap: 'break-word' }}>
              {message.content}
            </Typography>
          </Grid>
          <Grid item xs={1}>
            {/*
              more yagni...
              <Typography variant="body1" color={'rgb(0, 0, 0, 0.7)'} sx={{ marginLeft: '10px' }} textAlign="right">
              {message.sentTime}
            </Typography>
            */}
          </Grid>
        </Grid>
      </Grid>
    </Grid>
  );
};
