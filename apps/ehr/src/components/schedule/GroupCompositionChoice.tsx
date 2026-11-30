import { FormControl, FormControlLabel, FormLabel, Radio, RadioGroup } from '@mui/material';
import { ReactElement } from 'react';

/** Who the group pools: every active provider, the providers at picked locations, or no one (its own schedule). */
export type GroupComposition = 'all' | 'locations' | 'own';

export const GROUP_COMPOSITION_LABELS: Record<GroupComposition, string> = {
  all: 'All active providers',
  locations: 'Providers at specific locations',
  own: 'No one: the group has its own schedule',
};

/** "Who does this group pool?", asked on Add provider group and again under Members on the group's page. */
export function GroupCompositionChoice({
  value,
  onChange,
  size,
}: {
  value: GroupComposition;
  onChange: (next: GroupComposition) => void;
  size?: 'small' | 'medium';
}): ReactElement {
  return (
    <FormControl>
      <FormLabel>Who does this group pool?</FormLabel>
      <RadioGroup value={value} onChange={(e) => onChange(e.target.value as GroupComposition)}>
        {(Object.keys(GROUP_COMPOSITION_LABELS) as GroupComposition[]).map((key) => (
          <FormControlLabel
            key={key}
            value={key}
            control={<Radio size={size} />}
            label={GROUP_COMPOSITION_LABELS[key]}
          />
        ))}
      </RadioGroup>
    </FormControl>
  );
}
