vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehr: undefined }) }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('@mui/x-date-pickers/AdapterLuxon', () => ({ AdapterLuxon: class AdapterLuxon {} }));

vi.mock('@mui/x-date-pickers', () => ({
  LocalizationProvider: ({ children }: { children: React.ReactNode }) => children,
  TimePicker: ({
    label,
    value,
    slotProps,
  }: {
    label: string;
    value: { toFormat: (format: string) => string } | null;
    slotProps?: { textField?: { inputProps?: Record<string, string>; helperText?: string } };
  }) => (
    <label>
      {label}
      <input {...slotProps?.textField?.inputProps} value={value?.toFormat('HH:mm') ?? ''} readOnly />
      {slotProps?.textField?.helperText}
    </label>
  ),
}));

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import {
  CodeAssessmentKind,
  CodeOutcome,
  CodeOutcomeKind,
  EvaluationFamilyMatchKind,
  EvaluationResult,
  EvidenceSource,
  Finding,
  FindingScopeKind,
} from 'utils/lib/procedure-coding/model.types';
import { describe, expect, it, vi } from 'vitest';
import { CodingAssistPanel } from '../../src/features/visits/in-person/components/procedures/coding-assist/CodingAssistPanel';
import {
  bestPracticeFindings,
  CodingFindingList,
} from '../../src/features/visits/in-person/components/procedures/coding-assist/CodingFindingList';
import { DocumentationCheck } from '../../src/features/visits/in-person/components/procedures/coding-assist/DocumentationCheck';
import { ConditionalCodingFields } from '../../src/features/visits/in-person/components/procedures/ConditionalCodingFields';

const RULES_VINTAGE = 'CPT 2026';

function evaluation(
  outcome: CodeOutcome,
  options: {
    findings?: Finding[];
    assessments?: Array<[string, CodeAssessmentKind]>;
  } = {}
): EvaluationResult {
  return {
    source: 'rules',
    family: { kind: EvaluationFamilyMatchKind.Matched, id: 'test-family' },
    rulesVintage: RULES_VINTAGE,
    outcome,
    findings: options.findings ?? [],
    codeAssessments: Object.fromEntries(options.assessments?.map(([code, kind]) => [code, { kind }]) ?? []),
    payerNotes: [],
  };
}

const noDefense = (): EvaluationResult => evaluation({ kind: CodeOutcomeKind.NotApplicable });

function suggestionVisible(kind: CodeOutcomeKind): boolean {
  return kind === CodeOutcomeKind.Determined || kind === CodeOutcomeKind.Suggestions;
}

function renderPanel(
  suggestion: EvaluationResult,
  selectedCodes: Array<{ code: string; display: string; billableUnits?: number; modifier?: { code: string }[] }> = []
): { onAddCodes: ReturnType<typeof vi.fn>; rerender: (codes: typeof selectedCodes) => void } {
  const onAddCodes = vi.fn();
  const panel = (codes: typeof selectedCodes): ReactNode => (
    <CodingAssistPanel
      evaluation={suggestion}
      isEvaluating={false}
      procedureTypeSelected
      isReadOnly={false}
      selectedCodes={codes.map((code) => ({
        ...code,
        modifier: code.modifier?.map((m) => ({ code: m.code, display: m.code })),
      }))}
      onAddCodes={onAddCodes}
    />
  );
  const { rerender } = render(panel(selectedCodes));
  return { onAddCodes, rerender: (codes) => rerender(panel(codes)) };
}

const NCCI_CHAPTER_4 = {
  name: 'NCCI Policy Manual, Ch. IV',
  url: 'https://www.cms.gov/files/document/04-chapter4-ncci-medicare-policy-manual-2026-final.pdf',
};

function renderAssistance(
  suggestion: EvaluationResult,
  defense = noDefense(),
  selectedCodes: Array<{ code: string; display: string; billableUnits?: number }> = []
): { onAddCodes: ReturnType<typeof vi.fn> } {
  const onAddCodes = vi.fn();
  render(
    <>
      <CodingAssistPanel
        evaluation={suggestion}
        isEvaluating={false}
        procedureTypeSelected
        isReadOnly={false}
        selectedCodes={selectedCodes}
        onAddCodes={onAddCodes}
      />
      <DocumentationCheck evaluation={defense} suggestionVisible={suggestionVisible(suggestion.outcome.kind)} />
      <CodingFindingList findings={bestPracticeFindings(suggestion.findings)} dataTestId="coding-guidance" />
    </>
  );
  return { onAddCodes };
}

describe('procedure coding assistance presentation', () => {
  it('renders a determined best match and its explanation', () => {
    renderAssistance(
      evaluation({
        kind: CodeOutcomeKind.Determined,
        suggestion: {
          code: '12042',
          display: '12042 — Intermediate repair, hand, 2.6–7.5 cm',
          justification: 'Layered closure documented; hand; 3.2 cm.',
        },
      })
    );

    const bestMatch = screen.getByTestId('best-match-cpt-code');
    expect(bestMatch).toHaveTextContent('12042');
    expect(bestMatch).toHaveTextContent('Layered closure documented; hand; 3.2 cm.');
    expect(screen.queryByTestId('coding-clinician-review')).not.toBeInTheDocument();
    expect(screen.queryByText(/Checks current as of/)).not.toBeInTheDocument();
  });

  it('identifies the clinician review caption for AI suggestions', () => {
    renderAssistance({ ...evaluation({ kind: CodeOutcomeKind.NoCode }), source: 'ai' });
    expect(screen.getByTestId('coding-clinician-review')).toHaveTextContent('Clinician review required');
  });

  it('renders loading and not-assessed states', () => {
    const { rerender } = render(
      <CodingAssistPanel
        evaluation={undefined}
        isEvaluating
        procedureTypeSelected
        isReadOnly={false}
        selectedCodes={[]}
        onAddCodes={vi.fn()}
      />
    );
    expect(screen.getByTestId('coding-assist-loading')).toBeVisible();

    rerender(
      <CodingAssistPanel
        evaluation={evaluation({
          kind: CodeOutcomeKind.NotAssessed,
          reason: 'This procedure type is not covered by the documentation checks.',
        })}
        isEvaluating={false}
        procedureTypeSelected
        isReadOnly={false}
        selectedCodes={[]}
        onAddCodes={vi.fn()}
      />
    );
    expect(screen.getByTestId('coding-assist-not-assessed')).toHaveTextContent(
      'not covered by the documentation checks'
    );
  });

  it('renders a range-only summary with its source link and no list', () => {
    renderPanel(
      evaluation({
        kind: CodeOutcomeKind.Suggestions,
        suggestions: [],
        possible: {
          summary: 'The cast or splint is included in the fracture treatment code.',
          candidates: [],
          source: NCCI_CHAPTER_4,
        },
      })
    );
    expect(screen.getByText('The cast or splint is included in the fracture treatment code.')).toBeVisible();
    expect(screen.queryByText('Possible codes')).not.toBeInTheDocument();
    expect(screen.queryByTestId('open-candidates-list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add CPT code/ })).not.toBeInTheDocument();

    const sourceLine = screen.getByTestId('coding-source-line');
    expect(sourceLine).toHaveTextContent('Source: NCCI Policy Manual, Ch. IV');
    const link = screen.getByRole('link', { name: 'NCCI Policy Manual, Ch. IV' });
    expect(link).toHaveAttribute('href', NCCI_CHAPTER_4.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('lists possible codes with a use-when line and adds one with 1 unit and no modifier', async () => {
    const user = userEvent.setup();
    const { onAddCodes } = renderPanel(
      evaluation({
        kind: CodeOutcomeKind.Suggestions,
        suggestions: [],
        possible: {
          summary: 'Site and defect size (sq cm) pick the code.',
          candidates: [
            {
              code: '14000',
              display: 'Tissue transfer, trunk, small',
              justification: 'Trunk: defect 10 sq cm or less',
              units: 1,
              modifiers: [],
            },
            {
              code: '14001',
              display: 'Tissue transfer, trunk, medium',
              justification: 'Trunk: defect 10.1 to 30 sq cm',
              units: 1,
              modifiers: [],
            },
            {
              code: '14302',
              display: 'Tissue transfer, each additional',
              justification: 'Any area: each additional 30 sq cm',
              units: 1,
              modifiers: [],
              requiresCode: '14301',
            },
          ],
        },
      })
    );

    expect(screen.getByText('Possible codes')).toBeVisible();
    const row = screen.getByTestId('open-candidate-14001');
    expect(row).toHaveTextContent('14001');
    expect(row).toHaveTextContent('Trunk: defect 10.1 to 30 sq cm');
    expect(screen.getByTestId('open-candidate-14302')).toHaveTextContent('+14302');
    expect(screen.queryByText('Suggested option')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('cpt-code-quick-add-14001'));
    expect(onAddCodes).toHaveBeenCalledWith([{ code: '14001', display: 'Tissue transfer, trunk, medium' }]);
  });

  it('keeps the green check on a listed or suggested code once it is in Billing, whatever its units or modifiers', () => {
    const { rerender } = renderPanel(
      evaluation({
        kind: CodeOutcomeKind.Suggestions,
        suggestions: [
          { code: '29075', display: 'Short arm cast', justification: 'Forearm cast.', units: 1, modifiers: ['LT'] },
        ],
        alsoPossible: {
          summary: 'Also possible: 29085 if the cast covers only the hand and lower forearm.',
          candidates: [
            {
              code: '29085',
              display: 'Gauntlet cast',
              justification: 'Hand and lower forearm',
              units: 1,
              modifiers: ['LT'],
            },
          ],
        },
      })
    );

    expect(screen.getByText('Also possible')).toBeVisible();
    expect(screen.getByTestId('cpt-code-quick-add-29085')).toBeVisible();
    expect(screen.queryByTestId('coding-source-line')).not.toBeInTheDocument();

    // Added with 1 unit and no modifier, then LT added in Billing: still the check, no second add button.
    rerender([{ code: '29085', display: 'Gauntlet cast', billableUnits: 1, modifier: [{ code: 'LT' }] }]);
    expect(screen.queryByTestId('cpt-code-quick-add-29085')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CPT code 29085 already added' })).toBeInTheDocument();

    // The suggested code keeps its check after the units change too.
    rerender([{ code: '29075', display: 'Short arm cast', billableUnits: 2 }]);
    expect(screen.queryByTestId('cpt-code-quick-add-29075')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CPT code 29075 already added' })).toBeInTheDocument();
  });

  it('shows the suggested codes first, then the possible codes list, and links a source under a finding', () => {
    const sourced: Finding = {
      level: 'bestPractice',
      message: 'Medicare allows 1 concurrent infusion (96368) per day.',
      scope: { kind: FindingScopeKind.Entry },
      evidence: { source: EvidenceSource.Absence },
      source: {
        name: 'Medicare MUE table',
        url: 'https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edits-mues',
      },
    };
    renderAssistance(
      evaluation(
        {
          kind: CodeOutcomeKind.Suggestions,
          suggestions: [
            { code: '12002', display: 'Simple repair', justification: 'Wound 1.', units: 1, modifiers: [] },
          ],
          possible: {
            summary: "The repair isn't coded with a tissue transfer for the same wound.",
            candidates: [
              {
                code: '14000',
                display: 'Tissue transfer, trunk',
                justification: 'Trunk: defect 10 sq cm or less',
                units: 1,
                modifiers: [],
              },
            ],
          },
        },
        { findings: [sourced] }
      )
    );

    const panel = screen.getByTestId('coding-assist-panel');
    const suggested = screen.getByTestId('best-match-cpt-code');
    const listed = screen.getByTestId('open-candidates-line');
    expect(panel).toContainElement(suggested);
    expect(suggested.compareDocumentPosition(listed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const guidance = screen.getByTestId('coding-guidance');
    expect(guidance).toHaveTextContent('Medicare allows 1 concurrent infusion (96368) per day.');
    expect(guidance).toHaveTextContent('Source: Medicare MUE table');
    expect(screen.getByRole('link', { name: 'Medicare MUE table' })).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('groups defense findings by code and cites contradictory note text', () => {
    const contradiction: Finding = {
      level: 'contradiction',
      message: 'The selected simple-repair code conflicts with the documented layered closure.',
      scope: { kind: FindingScopeKind.Code, cptCode: '12002' },
      evidence: { source: EvidenceSource.Text, sourceText: 'Layered closure performed.' },
    };
    renderAssistance(
      evaluation({ kind: CodeOutcomeKind.NoCode }),
      evaluation(
        { kind: CodeOutcomeKind.NotApplicable },
        {
          findings: [contradiction],
          assessments: [['12002', CodeAssessmentKind.Unsupported]],
        }
      )
    );

    const findings = screen.getByTestId('coding-defense-findings');
    expect(findings).toHaveTextContent('12002');
    expect(findings).toHaveTextContent('simple-repair code');
    expect(findings).toHaveTextContent('Layered closure performed.');
  });

  it('shows supported and unassessed code states, and prints a reminder only once', () => {
    // Both directions evaluate the same answers, so the checklist reminder arrives on both results.
    // It belongs with the suggested code; repeating it under "Documentation supports" put the same
    // sentence on the page twice.
    const reminder: Finding = {
      level: 'bestPractice',
      message: 'Splint material is not documented.',
      scope: { kind: FindingScopeKind.Code, cptCode: '29125' },
      evidence: { source: EvidenceSource.Absence },
    };
    renderAssistance(
      evaluation(
        {
          kind: CodeOutcomeKind.Determined,
          suggestion: { code: '29125', display: '29125 — Short arm splint', justification: 'Static splint applied.' },
        },
        { findings: [reminder] }
      ),
      evaluation(
        { kind: CodeOutcomeKind.NotApplicable },
        {
          findings: [reminder],
          assessments: [
            ['29125', CodeAssessmentKind.Supported],
            ['99214', CodeAssessmentKind.NotAssessed],
          ],
        }
      )
    );

    expect(screen.getByTestId('coding-defense-supported')).toHaveTextContent('Documentation supports 29125');
    expect(screen.getAllByText('Splint material is not documented.')).toHaveLength(1);
    expect(screen.getByTestId('coding-guidance')).toHaveTextContent('Splint material is not documented.');
    expect(screen.getByTestId('coding-defense-not-assessed')).toHaveTextContent(
      '99214 — not assessed by documentation checks'
    );
  });

  it('adds a compound suggestion with add-on units, and shows the check once both codes are in Billing', async () => {
    const user = userEvent.setup();
    const suggestion = evaluation({
      kind: CodeOutcomeKind.Determined,
      suggestion: {
        code: '13132',
        display: 'Complex repair, initial length',
        justification: 'Complex repair documented.',
        addOns: [
          {
            code: '13133',
            units: 2,
            display: 'Each additional 5 cm',
            justification: 'Additional documented length.',
          },
        ],
      },
    });
    const { onAddCodes } = renderAssistance(suggestion, noDefense(), [
      { code: '13132', display: 'Complex repair, initial length' },
    ]);

    const addButton = screen.getByTestId('cpt-code-quick-add-13132');
    await user.click(addButton);
    expect(onAddCodes).toHaveBeenCalledWith([
      expect.objectContaining({ code: '13132' }),
      expect.objectContaining({ code: '13133', billableUnits: 2 }),
    ]);

    // Units set by the provider in Billing don't bring the add button back.
    cleanup();
    renderAssistance(suggestion, noDefense(), [
      { code: '13132', display: 'Complex repair, initial length' },
      { code: '13133', display: 'Each additional 5 cm', billableUnits: 1 },
    ]);
    expect(screen.queryByTestId('cpt-code-quick-add-13132')).not.toBeInTheDocument();
  });

  it('folds an add-on under the first suggested line that is one of its base codes', () => {
    renderPanel(
      evaluation({
        kind: CodeOutcomeKind.Suggestions,
        suggestions: [
          { code: '96374', display: 'Initial IV push', justification: 'Primary.', units: 1, modifiers: [] },
          {
            code: '96361',
            display: 'Additional hydration hour',
            justification: 'Hydration beside a medication.',
            units: 1,
            modifiers: [],
            requiresCode: ['96360', '96365', '96374'],
          },
        ],
      })
    );
    const row = screen.getByTestId('best-match-cpt-code');
    expect(row).toHaveTextContent('96374');
    expect(row).toHaveTextContent('+ 96361 × 1');
  });
});

describe('conditional coding fields', () => {
  const handlers = {
    onLengthChange: vi.fn(),
    onRepairDepthChange: vi.fn(),
    onInfusionStartChange: vi.fn(),
    onInfusionStopChange: vi.fn(),
  };

  const renderFields = (children: ReactNode): ReturnType<typeof render> => render(<>{children}</>);

  it('renders and clears a saved repair depth', async () => {
    const user = userEvent.setup();
    renderFields(
      <ConditionalCodingFields
        visibility={{ length: true, repairDepth: true, infusionTimes: false }}
        isReadOnly={false}
        lengthCm={3.2}
        repairDepth="subcutaneous-layered"
        {...handlers}
      />
    );

    expect(screen.getByTestId('length-cm-input').querySelector('input')).toHaveValue(3.2);
    expect(screen.getByTestId('repair-depth-select')).toHaveTextContent('Subcutaneous — layered closure');
    await user.click(screen.getByRole('button', { name: 'Clear Repair depth' }));
    expect(handlers.onRepairDepthChange).toHaveBeenCalledWith(undefined);
  });

  it('keeps invalid wound input visible while excluding it from structured state', async () => {
    const user = userEvent.setup();
    renderFields(
      <ConditionalCodingFields
        visibility={{ length: true, repairDepth: false, infusionTimes: false }}
        isReadOnly={false}
        {...handlers}
      />
    );

    const input = screen.getByTestId('length-cm-input').querySelector('input') as HTMLInputElement;
    await user.type(input, '0');
    expect(input).toHaveValue(0);
    expect(screen.getByText(/between 0.1 and 100 cm/i)).toBeVisible();
    expect(handlers.onLengthChange).toHaveBeenCalledWith(undefined);
  });

  it('renders infusion duration and validation', () => {
    const { rerender } = renderFields(
      <ConditionalCodingFields
        visibility={{ length: false, repairDepth: false, infusionTimes: true }}
        isReadOnly={false}
        infusionStartTime="13:00"
        infusionStopTime="13:42"
        {...handlers}
      />
    );

    expect(screen.getByTestId('infusion-start-time-input')).toHaveValue('13:00');
    expect(screen.getByTestId('infusion-stop-time-input')).toHaveValue('13:42');
    expect(screen.getByTestId('infusion-duration-caption')).toHaveTextContent('42 min');

    rerender(
      <ConditionalCodingFields
        visibility={{ length: false, repairDepth: false, infusionTimes: true }}
        isReadOnly={false}
        infusionStartTime="14:30"
        infusionStopTime="14:00"
        {...handlers}
      />
    );
    expect(screen.getByTestId('infusion-stop-time-input').parentElement).toHaveTextContent(
      'Check these times — the span is 1410 minutes'
    );
  });
});
