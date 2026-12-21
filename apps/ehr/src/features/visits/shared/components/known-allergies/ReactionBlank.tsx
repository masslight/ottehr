import CheckIcon from '@mui/icons-material/Check';
import { alpha, Box, Divider, List, ListItemButton, TextField, Tooltip } from '@mui/material';
import { FC, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { formatList } from 'src/shared/utils/formatList';
import {
  ALLERGY_REACTION_MAX_LENGTH,
  ALLERGY_REACTION_UNKNOWN,
  ALLERGY_REACTIONS,
  allergyReactionMatchesSearch,
  findAllergyReaction,
  isDangerousAllergyReaction,
  isUnknownAllergyReaction,
  normalizeAllergyReactions,
  sameText,
} from 'utils/lib/fhir/allergy-reactions';
import { PopoverBlank } from '../../../in-person/components/procedures/narrative/InlineBlanks';

const sameReactions = (a: readonly string[], b: readonly string[]): boolean => a.join('\n') === b.join('\n');

export const reactionBlankText = (reactions: readonly string[]): string | undefined => {
  const list = normalizeAllergyReactions(reactions);
  if (!list.length) return undefined;
  if (isUnknownAllergyReaction(list[0])) return 'unknown';
  return formatList(list);
};

interface ReactionBlankProps {
  value: readonly string[];
  onCommit: (reactions: string[]) => void;
  onDraftChange?: (reactions: string[]) => void;
  disabledReason?: string;
  dataTestId?: string;
}

const ReactionRow: FC<{
  id: string;
  selected: boolean;
  active: boolean;
  onHover: () => void;
  onClick: () => void;
  color?: string;
  children: ReactNode;
}> = ({ id, selected, active, onHover, onClick, color, children }) => (
  <ListItemButton
    id={id}
    role="option"
    aria-selected={selected}
    selected={selected}
    onMouseMove={() => !active && onHover()}
    onClick={onClick}
    sx={(theme) => ({
      gap: '10px',
      px: 2,
      py: '7px',
      fontSize: '15px',
      '&&': active
        ? {
            backgroundColor: selected
              ? alpha(
                  theme.palette.primary.main,
                  theme.palette.action.selectedOpacity + theme.palette.action.hoverOpacity
                )
              : theme.palette.action.hover,
          }
        : {
            '&:hover': {
              backgroundColor: selected
                ? alpha(theme.palette.primary.main, theme.palette.action.selectedOpacity)
                : 'transparent',
            },
          },
    })}
  >
    <Box component="span" sx={{ width: 18, flex: '0 0 18px', display: 'inline-flex', color: 'primary.main' }}>
      {selected && <CheckIcon sx={{ fontSize: 18 }} />}
    </Box>
    <Box component="span" sx={{ color: color ?? 'text.primary' }}>
      {children}
    </Box>
  </ListItemButton>
);

export const ReactionBlank: FC<ReactionBlankProps> = ({
  value,
  onCommit,
  onDraftChange,
  disabledReason,
  dataTestId,
}) => {
  const id = useId();
  const rowId = (row: number): string => `${id}-row-${row}`;
  const [draft, setDraftState] = useState<string[]>(() => normalizeAllergyReactions(value));
  const draftRef = useRef(draft);
  const setDraft = (next: string[]): void => {
    draftRef.current = normalizeAllergyReactions(next);
    setDraftState(draftRef.current);
  };
  const changeDraft = (next: string[]): void => {
    setDraft(next);
    onDraftChange?.(draftRef.current);
  };
  const [seen, setSeen] = useState(value);
  if (!sameReactions(value, seen)) {
    setSeen(value);
    setDraft([...value]);
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const typed = query.trim();

  const unknownPicked = draft.some(isUnknownAllergyReaction);
  const picked = (name: string): boolean => draft.some((reaction) => sameText(reaction, name));
  const typedReactions = draft.filter((name) => !findAllergyReaction(name) && !isUnknownAllergyReaction(name));
  const all = [...ALLERGY_REACTIONS.map((reaction) => reaction.label), ...typedReactions];
  const shown = all.filter((name) => allergyReactionMatchesSearch(name, typed));
  const showAdd =
    Boolean(typed) &&
    !all.some((name) => allergyReactionMatchesSearch(name, typed, true)) &&
    !sameText(typed, 'unknown') &&
    !isUnknownAllergyReaction(typed);
  const showUnknown = allergyReactionMatchesSearch(ALLERGY_REACTION_UNKNOWN, typed);
  const rowCount = shown.length + (showAdd ? 1 : 0) + (showUnknown ? 1 : 0);
  const addRow = showAdd ? shown.length : -1;
  const unknownRow = showUnknown ? rowCount - 1 : -1;
  const [activeState, setActive] = useState<number>();
  const active = activeState !== undefined && activeState < rowCount ? activeState : typed ? 0 : undefined;
  const activeId = active === undefined ? undefined : rowId(active);
  const keyboardMoved = useRef(false);
  useEffect(() => {
    if (!activeId || !keyboardMoved.current) return;
    keyboardMoved.current = false;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const toggle = (name: string): void => {
    const others = draft.filter((reaction) => !isUnknownAllergyReaction(reaction));
    changeDraft(picked(name) ? others.filter((reaction) => !sameText(reaction, name)) : [...others, name]);
  };

  const clickRow = (name: string): void => {
    toggle(name);
    searchRef.current?.focus();
  };

  const pickUnknown = (close: () => void): void => {
    changeDraft([ALLERGY_REACTION_UNKNOWN]);
    close();
  };

  return (
    <Tooltip title={disabledReason ?? ''}>
      <span>
        <PopoverBlank
          label="reaction"
          title="Reaction"
          hideTitle
          paperSx={{ width: 300, maxWidth: 'calc(100vw - 32px)', maxHeight: 400, p: 0, py: 1 }}
          value={reactionBlankText(draft)}
          danger={draft.some(isDangerousAllergyReaction)}
          readOnly={false}
          disabled={Boolean(disabledReason)}
          dataTestId={dataTestId}
          onClose={() => {
            setQuery('');
            setActive(undefined);
            if (!sameReactions(draftRef.current, normalizeAllergyReactions(value))) onCommit(draftRef.current);
          }}
        >
          {(close) => (
            <>
              <Box sx={{ px: 2, pt: '2px', pb: 1 }}>
                <TextField
                  size="small"
                  fullWidth
                  label="Reaction"
                  placeholder="Search or type a reaction"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(undefined);
                  }}
                  onKeyDown={(event) => {
                    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rowCount) {
                      event.preventDefault();
                      const step = event.key === 'ArrowDown' ? 1 : -1;
                      keyboardMoved.current = true;
                      setActive(
                        active === undefined ? (step > 0 ? 0 : rowCount - 1) : (active + step + rowCount) % rowCount
                      );
                      return;
                    }
                    if (event.key !== 'Enter' || active === undefined) return;
                    event.preventDefault();
                    if (active === unknownRow) pickUnknown(close);
                    else {
                      if (active === addRow) toggle(typed);
                      else if (!picked(shown[active])) toggle(shown[active]);
                      close();
                    }
                  }}
                  inputRef={searchRef}
                  inputProps={{
                    role: 'combobox',
                    'aria-expanded': true,
                    'aria-controls': `${id}-list`,
                    'aria-activedescendant': activeId,
                    autoComplete: 'off',
                    maxLength: ALLERGY_REACTION_MAX_LENGTH,
                  }}
                />
              </Box>
              <List id={`${id}-list`} dense disablePadding role="listbox" aria-label="Reactions" aria-multiselectable>
                {shown.map((name, row) => (
                  <ReactionRow
                    key={name}
                    id={rowId(row)}
                    selected={picked(name)}
                    active={active === row}
                    onHover={() => setActive(row)}
                    onClick={() => clickRow(name)}
                    color={isDangerousAllergyReaction(name) ? 'error.dark' : undefined}
                  >
                    {name}
                  </ReactionRow>
                ))}
                {showAdd && (
                  <ReactionRow
                    id={rowId(addRow)}
                    selected={false}
                    active={active === addRow}
                    onHover={() => setActive(addRow)}
                    onClick={() => {
                      clickRow(typed);
                      setQuery('');
                      setActive(undefined);
                    }}
                  >
                    Add “{typed}”
                  </ReactionRow>
                )}
                {showUnknown && (
                  <>
                    {unknownRow > 0 && <Divider component="li" sx={{ my: '6px' }} />}
                    <ReactionRow
                      id={rowId(unknownRow)}
                      selected={unknownPicked}
                      active={active === unknownRow}
                      onHover={() => setActive(unknownRow)}
                      onClick={() => {
                        if (!unknownPicked) return pickUnknown(close);
                        changeDraft([]);
                        searchRef.current?.focus();
                      }}
                    >
                      {ALLERGY_REACTION_UNKNOWN}
                    </ReactionRow>
                  </>
                )}
              </List>
            </>
          )}
        </PopoverBlank>
      </span>
    </Tooltip>
  );
};
