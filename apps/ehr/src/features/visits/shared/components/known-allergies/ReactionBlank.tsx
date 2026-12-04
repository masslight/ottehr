import CheckIcon from '@mui/icons-material/Check';
import { Box, Divider, List, ListItemButton, TextField, Tooltip } from '@mui/material';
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

const ReactionRow: FC<{ selected: boolean; onClick: () => void; color?: string; children: ReactNode }> = ({
  selected,
  onClick,
  color,
  children,
}) => (
  <ListItemButton
    role="option"
    aria-selected={selected}
    selected={selected}
    onClick={onClick}
    sx={{ gap: '10px', px: 2, py: '7px', fontSize: '15px' }}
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
  // A search word names its list item, so it isn't offered as a typed reaction.
  const showUse = Boolean(typed) && !all.some((name) => allergyReactionMatchesSearch(name, typed, true));
  const showUnknown = allergyReactionMatchesSearch(ALLERGY_REACTION_UNKNOWN, typed);

  const toggle = (name: string): void => {
    const others = draft.filter((reaction) => !isUnknownAllergyReaction(reaction));
    setDraft(picked(name) ? others.filter((reaction) => !sameText(reaction, name)) : [...others, name]);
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
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter picks the only listed match (it beats "Use …": a listed reaction is coded), else uses the text.
                    const only = typed && shown.length === 1 ? shown[0] : undefined;
                    if (event.key !== 'Enter' || (!only && !showUse)) return;
                    event.preventDefault();
                    if (!only) toggle(typed);
                    else if (!picked(only)) toggle(only);
                    setQuery('');
                  }}
                  inputProps={{ autoComplete: 'off' }}
                />
              </Box>
              <List dense disablePadding role="listbox" aria-label="Reactions" aria-multiselectable>
                {shown.map((name) => (
                  <ReactionRow
                    key={name}
                    selected={picked(name)}
                    onClick={() => toggle(name)}
                    color={isDangerousAllergyReaction(name) ? 'error.dark' : undefined}
                  >
                    {name}
                  </ReactionRow>
                ))}
                {showUse && (
                  <ReactionRow
                    selected={false}
                    onClick={() => {
                      toggle(typed);
                      setQuery('');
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
                      onClick={() => {
                        setDraft(unknownPicked ? [] : [ALLERGY_REACTION_UNKNOWN]);
                        // Only picking it closes the list: staff who unpick it go on to pick what they now know.
                        if (!unknownPicked) close();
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
