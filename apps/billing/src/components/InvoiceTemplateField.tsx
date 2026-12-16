import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  alpha,
  Box,
  Chip,
  FormHelperText,
  InputBaseComponentProps,
  List,
  ListItemButton,
  OutlinedInput,
  Paper,
  Popper,
  Stack,
  Tab,
  Typography,
} from '@mui/material';
import Mention from '@tiptap/extension-mention';
import { Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import {
  Editor,
  EditorContent,
  EditorContext,
  JSONContent,
  Range,
  useCurrentEditor,
  useEditor,
  useEditorState,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  DOMAttributes,
  forwardRef,
  ReactElement,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { replaceTemplateVariablesHandlebars } from 'utils/lib/helpers/helpers';
import { buildInvoicePlaceholders } from 'utils/lib/helpers/rcm/invoice-config';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { InvoiceSmsCounter } from './InvoiceSmsCounter';

const PREVIEW_VALUES = buildInvoicePlaceholders({
  patientFullName: 'Jane Smith',
  clinic: 'Ottehr Clinic',
  location: 'Washington, DC',
  visitDate: '2026-03-15',
  dueDate: '2026-03-29',
  amountCents: 12500,
  invoiceLink: 'https://payments.ottehr.com/inv/abc123',
  patientPortalLink: 'https://patient.ottehr.com/',
});

const TRIGGER = '{{';
const LINE_BREAK = /\r\n?|\n/g;

const suggestionKey = new PluginKey<{
  active: boolean;
  range: Range;
  query: string | null;
  decorationId?: string | null;
}>('placeholderSuggestion');
const placeholderNodesKey = new PluginKey('placeholderNodes');

const EXTENSIONS = [
  StarterKit.configure({
    blockquote: false,
    bold: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    dropcursor: false,
    gapcursor: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    trailingNode: false,
    underline: false,
  }),
  Mention.configure({
    renderText: ({ node }) => `{{${node.attrs.id}}}`,
    renderHTML: ({ options, node }) => ['span', options.HTMLAttributes, `{{${node.attrs.id}}}`],
    suggestion: {
      char: TRIGGER,
      pluginKey: suggestionKey,
      allowedPrefixes: null,
      // The plugin's query runs on to the next space, so a finished '{{amount}}.' would still count as being typed.
      shouldShow: ({ query }) => /^[\w-]*$/.test(query),
    },
  }),
];

const CORE_EXTENSION_OPTIONS = { clipboardTextSerializer: { blockSeparator: '\n' } };

// Backspace turns a placeholder back into its mentionSuggestionChar, which Mention defaults to '@'.
function placeholderNode(id: string): JSONContent {
  return { type: 'mention', attrs: { id, mentionSuggestionChar: TRIGGER } };
}

function templateDocument(text: string): JSONContent {
  return {
    type: 'doc',
    content: text.split(LINE_BREAK).map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}

function templateText(editor: Editor): string {
  return editor.getText({ blockSeparator: '\n' });
}

const TemplateEditorInput = forwardRef<HTMLElement | null, InputBaseComponentProps>(function TemplateEditorInput(
  { className, onFocus, onBlur },
  ref
) {
  const { editor } = useCurrentEditor();
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => editor?.view.dom ?? null, [editor]);
  // MUI types these handlers for an input element, but it only reads that focus moved.
  const focusHandlers: Pick<DOMAttributes<Element>, 'onFocus' | 'onBlur'> = { onFocus, onBlur };
  return <EditorContent editor={editor} className={className} {...focusHandlers} />;
});

interface InvoiceTemplateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  inputRef: (element: HTMLElement | null) => void;
  error: boolean;
  disabled: boolean;
  isSms?: boolean;
  // Real values for the preview. Sample values are used when this is not set.
  previewValues?: Record<string, string>;
  // Placeholders this template supports beyond the invoice ones, with their sample values.
  extraSampleValues?: Record<string, string>;
}

export function InvoiceTemplateField({
  label,
  value,
  onChange,
  onBlur,
  inputRef,
  error,
  disabled,
  isSms = false,
  previewValues,
  extraSampleValues,
}: InvoiceTemplateFieldProps): ReactElement {
  const sampleValues = useMemo(() => ({ ...PREVIEW_VALUES, ...extraSampleValues }), [extraSampleValues]);
  const placeholderIds = useMemo(() => Object.keys(sampleValues), [sampleValues]);
  const [tab, setTab] = useState('write');
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState({ token: '', index: 0 });
  const helperId = useId();
  const listId = `${helperId}-suggestions`;

  const editor = useEditor({
    extensions: EXTENSIONS,
    coreExtensionOptions: CORE_EXTENSION_OPTIONS,
    onUpdate: ({ editor }) => onChange(templateText(editor)),
  });
  const suggestion = useEditorState({
    editor,
    selector: ({ editor }) => {
      const state = suggestionKey.getState(editor.state);
      return state?.active ? { range: state.range, query: state.query ?? '', token: state.decorationId ?? '' } : null;
    },
  });
  const matches =
    suggestion && focused && !disabled
      ? placeholderIds.filter((id) => id.includes(suggestion.query.toLowerCase()))
      : [];
  const selectionToken = suggestion ? suggestion.token + suggestion.query : '';
  const selectedIndex = selected.token === selectionToken ? selected.index : 0;
  const activeOptionId = matches.length ? `${listId}-${selectedIndex}` : undefined;

  const editorProps = useMemo(
    () => ({
      attributes: {
        'aria-label': label,
        'aria-multiline': 'true',
        'aria-autocomplete': 'list',
        ...(error && { 'aria-invalid': 'true', 'aria-describedby': helperId }),
        ...(disabled && { 'aria-disabled': 'true' }),
        ...(activeOptionId && { 'aria-controls': listId, 'aria-activedescendant': activeOptionId }),
      },
      // ProseMirror pastes the clipboard's HTML when it has any, and a template is plain text.
      handlePaste: (view: EditorView, event: ClipboardEvent) => {
        const text = event.clipboardData?.getData('text/plain');
        if (!text) return false;
        const pasted = view.state.schema.nodeFromJSON(templateDocument(text));
        view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(pasted.content)).scrollIntoView());
        return true;
      },
    }),
    [activeOptionId, disabled, error, helperId, label, listId]
  );
  useEffect(() => {
    editor.setOptions({ editorProps });
  }, [editor, editorProps]);
  useEffect(() => {
    editor.setEditable(!disabled, false);
  }, [editor, disabled]);
  // Declared before the effect that loads the value, so a loaded template gets its placeholders too.
  useLayoutEffect(() => {
    editor.registerPlugin(
      new Plugin({
        key: placeholderNodesKey,
        appendTransaction: (_transactions, _oldState, state) => {
          // Replacing text under an IME composition cancels it.
          if (editor.view.composing) return null;
          const tr = state.tr;
          state.doc.descendants((node, position) => {
            for (const token of node.text?.matchAll(/\{\{([\w-]+)\}\}/g) ?? []) {
              if (!placeholderIds.includes(token[1])) continue;
              const from = tr.mapping.map(position + token.index);
              tr.replaceWith(from, from + token[0].length, state.schema.nodeFromJSON(placeholderNode(token[1])));
            }
          });
          return tr.docChanged ? tr : null;
        },
      })
    );
    return () => {
      editor.unregisterPlugin(placeholderNodesKey);
    };
  }, [editor, placeholderIds]);
  // Loads the first value too, so it stays out of undo history. A layout effect, so a value set from
  // outside (a form reset) is in the editor before the next keystroke.
  useLayoutEffect(() => {
    if (value.replace(LINE_BREAK, '\n') === templateText(editor)) return;
    editor.chain().setMeta('addToHistory', false).setContent(templateDocument(value), { emitUpdate: false }).run();
  }, [editor, value]);
  useEffect(() => {
    if (error) setTab('write');
  }, [error]);

  const suggestionAnchor = useMemo(
    () => ({
      contextElement: editor.view.dom,
      getBoundingClientRect: () =>
        (editor.view.dom.querySelector('[data-decoration-id]') ?? editor.view.dom).getBoundingClientRect(),
    }),
    [editor]
  );

  const insertPlaceholder = (id: string): void => {
    const { from, to, $to } = editor.state.selection;
    const content = [placeholderNode(id)];
    let range = { from, to };
    const typed = suggestionKey.getState(editor.state);
    if (typed?.active) {
      const after = $to.nodeAfter?.text ?? '';
      const closing = after.match(/^[\w-]*\}\}/)?.[0].length ?? 0;
      range = { from: typed.range.from, to: typed.range.to + closing };
      if (after[closing] !== ' ') content.push({ type: 'text', text: ' ' });
    }
    editor.commands.insertContentAt(range, content);
    editor.view.focus();
  };

  return (
    <Box role="group" aria-label={label} aria-describedby={error ? helperId : undefined}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {label}
      </Typography>
      <Box
        sx={{
          border: '1px solid',
          borderColor: error ? 'error.main' : otherColors.lightDivider,
          borderRadius: 1,
          bgcolor: 'background.paper',
        }}
      >
        <TabContext value={tab}>
          <TabList onChange={(_, next: string) => setTab(next)} aria-label={`${label} tabs`}>
            <Tab label="Write" value="write" disabled={disabled} />
            <Tab label="Preview" value="preview" disabled={disabled} />
          </TabList>
          <TabPanel value="write" sx={{ p: 2 }}>
            <EditorContext.Provider value={{ editor }}>
              <OutlinedInput
                inputComponent={TemplateEditorInput}
                inputRef={inputRef}
                onFocus={() => setFocused(true)}
                onBlur={() => {
                  setFocused(false);
                  onBlur();
                }}
                // Capture phase: ProseMirror ignores a key event that is already default-prevented.
                onKeyDownCapture={(event) => {
                  if (
                    event.nativeEvent.isComposing ||
                    event.shiftKey ||
                    event.ctrlKey ||
                    event.altKey ||
                    event.metaKey ||
                    !matches.length
                  )
                    return;
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const step = event.key === 'ArrowDown' ? 1 : matches.length - 1;
                    setSelected({ token: selectionToken, index: (selectedIndex + step) % matches.length });
                  }
                  if (event.key === 'Enter' || event.key === 'Tab') {
                    event.preventDefault();
                    insertPlaceholder(matches[selectedIndex]);
                  }
                }}
                multiline
                fullWidth
                size="small"
                disabled={disabled}
                error={error}
                sx={{
                  '& .ProseMirror': { minHeight: '4lh', outline: 'none' },
                  '& .ProseMirror p': { m: 0 },
                  '& [data-type="mention"]': {
                    px: '4px',
                    borderRadius: '4px',
                    fontWeight: 500,
                    color: 'info.main',
                    bgcolor: (theme) => alpha(theme.palette.info.main, 0.1),
                  },
                }}
              />
            </EditorContext.Provider>
            <Popper
              open={matches.length > 0}
              anchorEl={suggestionAnchor}
              placement="bottom-start"
              role="presentation"
              sx={{ zIndex: 'modal' }}
            >
              <Paper elevation={4}>
                <List id={listId} role="listbox" aria-label={`${label} placeholders`} dense disablePadding>
                  {matches.map((id, index) => (
                    <ListItemButton
                      key={id}
                      id={`${listId}-${index}`}
                      role="option"
                      tabIndex={-1}
                      selected={index === selectedIndex}
                      aria-selected={index === selectedIndex}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => insertPlaceholder(id)}
                    >
                      {`{{${id}}}`}
                    </ListItemButton>
                  ))}
                </List>
              </Paper>
            </Popper>
            <Typography variant="caption" color="text.secondary">
              Type {'{{'} to insert a placeholder, or click one below
            </Typography>
            <Stack direction="row" flexWrap="wrap" gap={0.5}>
              {placeholderIds.map((id) => (
                <Chip
                  key={id}
                  component="button"
                  type="button"
                  label={`{{${id}}}`}
                  size="small"
                  color="info"
                  variant="outlined"
                  disabled={disabled}
                  onClick={() => insertPlaceholder(id)}
                />
              ))}
            </Stack>
            {isSms && <InvoiceSmsCounter value={value} sampleValues={previewValues ?? sampleValues} />}
          </TabPanel>
          <TabPanel value="preview" sx={{ p: 2 }}>
            {!previewValues && (
              <Typography variant="caption" color="text.secondary">
                Preview uses sample values.
              </Typography>
            )}
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {replaceTemplateVariablesHandlebars(value, previewValues ?? sampleValues)}
            </Typography>
          </TabPanel>
        </TabContext>
        {error && (
          <FormHelperText error id={helperId} sx={{ mx: 2, mb: 1 }}>
            {label} is required
          </FormHelperText>
        )}
      </Box>
    </Box>
  );
}
