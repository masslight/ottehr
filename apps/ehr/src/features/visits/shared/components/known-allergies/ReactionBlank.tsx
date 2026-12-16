import CheckIcon from '@mui/icons-material/Check';
import { alpha, Box, Divider, List, ListItemButton, TextField, Tooltip } from '@mui/material';
import { FC, ReactNode, useRef, useState } from 'react';
import { formatList } from 'src/shared/utils/formatList';
import {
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

/** "hives, itching and rash"; "unknown" when the patient didn't know. */
export const reactionBlankText = (reactions: readonly string[]): string | undefined => {
  const list = normalizeAllergyReactions(reactions);
  if (!list.length) return undefined;
  if (isUnknownAllergyReaction(list[0])) return 'unknown';
  return formatList(list);
};

interface ReactionBlankProps {
  value: readonly string[];
  /** Called when the list closes, with the reactions picked while it was open. */
  onCommit: (reactions: string[]) => void;
  /** Hover text while disabled (saving / loading). */
  disabledReason?: string;
  dataTestId?: string;
  /** Opens the list each time it changes (the grey box, after an agent/substance is picked). */
  openSignal?: number;
}

const ReactionRow: FC<{
  selected: boolean;
  /** Highlighted by typing or the arrow keys: Enter picks it. */
  active: boolean;
  onHover: () => void;
  onClick: () => void;
  color?: string;
  children: ReactNode;
}> = ({ selected, active, onHover, onClick, color, children }) => (
  <ListItemButton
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
      // The agent/substance menu's highlight; a picked row gets MUI's own picked-and-hovered shade.
      '&&': active
        ? {
            backgroundColor: selected
              ? alpha(
                  theme.palette.primary.main,
                  theme.palette.action.selectedOpacity + theme.palette.action.hoverOpacity
                )
              : theme.palette.action.hover,
          }
        : // Only the highlighted row looks hovered, wherever the mouse rests after the arrow keys move it.
          {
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

/** The reaction blank of an allergy sentence: a multi-pick list with search, typed reactions ("Use “…”")
 * and "unknown / patient unsure" below a line. Picks are kept while the list is open and handed over when
 * it closes. */
export const ReactionBlank: FC<ReactionBlankProps> = ({ value, onCommit, disabledReason, dataTestId, openSignal }) => {
  const [draft, setDraftState] = useState<string[]>(() => normalizeAllergyReactions(value));
  const draftRef = useRef(draft);
  const setDraft = (next: string[]): void => {
    draftRef.current = normalizeAllergyReactions(next);
    setDraftState(draftRef.current);
  };
  // A saved change (or another allergy's state) arrives in `value`: show it.
  const [seen, setSeen] = useState(value);
  if (!sameReactions(value, seen)) {
    setSeen(value);
    setDraft([...value]);
  }
  const [query, setQuery] = useState('');
  const typed = query.trim();

  const unknownPicked = draft.some(isUnknownAllergyReaction);
  const picked = (name: string): boolean => draft.some((reaction) => sameText(reaction, name));
  const typedReactions = draft.filter((name) => !findAllergyReaction(name) && !isUnknownAllergyReaction(name));
  const all = [...ALLERGY_REACTIONS.map((reaction) => reaction.label), ...typedReactions];
  const shown = all.filter((name) => allergyReactionMatchesSearch(name, typed));
  // A search word names its list item, so it isn't offered as a typed reaction. Nor is "unknown": staff pick
  // "unknown / patient unsure", which is coded.
  const showUse =
    Boolean(typed) &&
    !all.some((name) => allergyReactionMatchesSearch(name, typed, true)) &&
    !sameText(typed, 'unknown') &&
    !sameText(typed, ALLERGY_REACTION_UNKNOWN);
  const showUnknown = allergyReactionMatchesSearch(ALLERGY_REACTION_UNKNOWN, typed);
  // Every row in list order, for the arrow keys and Enter.
  const rowCount = shown.length + (showUse ? 1 : 0) + (showUnknown ? 1 : 0);
  const useRow = showUse ? shown.length : -1;
  const unknownRow = showUnknown ? rowCount - 1 : -1;
  // While staff type, the first row is highlighted, so Enter picks it; the arrow keys move the highlight.
  const [activeState, setActive] = useState<number>();
  const active = activeState !== undefined && activeState < rowCount ? activeState : typed ? 0 : undefined;

  const toggle = (name: string): void => {
    const others = draft.filter((reaction) => !isUnknownAllergyReaction(reaction));
    setDraft(picked(name) ? others.filter((reaction) => !sameText(reaction, name)) : [...others, name]);
  };

  // Picking "unknown / patient unsure" clears the rest and closes the list: nothing else can go with it. Staff
  // who unpick it stay in the list to pick what they now know.
  const pickUnknown = (close: () => void): void => {
    setDraft([ALLERGY_REACTION_UNKNOWN]);
    close();
  };

  const text = reactionBlankText(draft);
  return (
    <Tooltip title={disabledReason ?? ''}>
      <span>
        <PopoverBlank
          label="reaction"
          title="Reaction"
          hideTitle
          paperSx={{ width: 300, maxWidth: 'calc(100vw - 32px)', maxHeight: 400, p: 0, py: 1 }}
          value={text}
          danger={draft.some(isDangerousAllergyReaction)}
          readOnly={false}
          disabled={Boolean(disabledReason)}
          dataTestId={dataTestId}
          openSignal={openSignal}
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
                      setActive(
                        active === undefined ? (step > 0 ? 0 : rowCount - 1) : (active + step + rowCount) % rowCount
                      );
                      return;
                    }
                    if (event.key !== 'Enter' || active === undefined) return;
                    event.preventDefault();
                    // Enter picks the highlighted row (one already picked stays picked) and closes the list, which
                    // saves: most allergies have one reaction. Clicking keeps the list open to pick several.
                    if (active === unknownRow) pickUnknown(close);
                    else {
                      if (active === useRow) toggle(typed);
                      else if (!picked(shown[active])) toggle(shown[active]);
                      close();
                    }
                  }}
                  // A combobox, as in the agent/substance menu: the arrow keys move the highlight, not the focus.
                  inputProps={{ role: 'combobox', 'aria-expanded': true, autoComplete: 'off' }}
                />
              </Box>
              <List dense disablePadding role="listbox" aria-label="Reactions" aria-multiselectable>
                {shown.map((name, row) => (
                  <ReactionRow
                    key={name}
                    selected={picked(name)}
                    active={active === row}
                    onHover={() => setActive(row)}
                    onClick={() => toggle(name)}
                    color={isDangerousAllergyReaction(name) ? 'error.dark' : undefined}
                  >
                    {name}
                  </ReactionRow>
                ))}
                {showUse && (
                  <ReactionRow
                    selected={false}
                    active={active === useRow}
                    onHover={() => setActive(useRow)}
                    onClick={() => {
                      toggle(typed);
                      setQuery('');
                      setActive(undefined);
                    }}
                  >
                    Use “{typed}”
                  </ReactionRow>
                )}
                {showUnknown && (
                  <>
                    <Divider component="li" sx={{ my: '6px' }} />
                    <ReactionRow
                      selected={unknownPicked}
                      active={active === unknownRow}
                      onHover={() => setActive(unknownRow)}
                      onClick={() => (unknownPicked ? setDraft([]) : pickUnknown(close))}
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
