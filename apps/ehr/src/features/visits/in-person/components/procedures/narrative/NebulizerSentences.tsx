import { List, ListItemButton, ListItemText, Typography } from '@mui/material';
import { FC, ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  AFTER_ASSESSMENT,
  assessmentKey,
  AssessmentName,
  BEFORE_ASSESSMENT,
  SPO2_MEASURED_ON,
} from 'utils/lib/procedure-coding/families/nebulizer-facts';
import { nebulizerReminders, reassessInstruction } from 'utils/lib/procedure-coding/families/nebulizer-note';
import { ProcedureFamilyModel } from 'utils/lib/procedure-coding/model.types';
import { readRows, StructuredFacts, StructuredRow } from 'utils/lib/procedure-coding/structured-fields';
import { CodingFieldSentences, MainRenderArgs, RowRenderArgs } from './CodingFieldSentences';
import { BlankButton, PopoverBlank, Sentence } from './InlineBlanks';
import { ReminderBox } from './ReminderBox';

/** An in-house medication order on this visit whose route is Inhalation. */
export interface InhalationOrder {
  id: string;
  /** "albuterol 2.5 mg": copied onto the treatment so the note can print it. */
  medication: string;
  /** As on the Medications screen: "given by Nurse Joy, Administered" or "Pending". */
  status: string;
  given: boolean;
  /** The order's own billing lines (the drug's J-code), shown read-only beside the procedure's CPT codes. */
  cptCodes: { code: string; units: number }[];
}

const NUMBER = '—';

interface AssessmentProps {
  answers: StructuredFacts | StructuredRow;
  readOnly: boolean;
  prefix: string;
  blank: (key: string, options?: { label?: string; placeholder?: string; ordered?: boolean }) => ReactNode;
  /** Peak flow is behind "+ peak flow" until it is added or has a value. */
  peakFlowShown: boolean;
  onShowPeakFlow: () => void;
}

/** "HR [ ] bpm, RR [ ]/min, SpO2 [ ]% on [room air]; breath sounds [ ]; work of breathing [ ]" */
const AssessmentPieces: FC<AssessmentProps> = ({ answers, readOnly, prefix, blank, peakFlowShown, onShowPeakFlow }) => {
  const key = (name: AssessmentName): string => assessmentKey(prefix, name);
  const peakFlow = answers[key('peakFlow')] !== undefined || peakFlowShown;
  return (
    <>
      HR {blank(key('hr'), { placeholder: NUMBER })} bpm, RR {blank(key('rr'), { placeholder: NUMBER })}/min, SpO2{' '}
      {blank(key('spo2'), { placeholder: NUMBER })}% on {blank(key('oxygen'), { label: 'measured on', ordered: true })}
      {answers[key('oxygen')] === SPO2_MEASURED_ON.Oxygen && (
        <> at {blank(key('o2Flow'), { placeholder: NUMBER })} L/min</>
      )}
      ; breath sounds {blank(key('breathSounds'), { label: 'breath sounds' })}; work of breathing{' '}
      {blank(key('workOfBreathing'), { label: 'work of breathing', ordered: true })}
      {peakFlow ? (
        <>; peak flow {blank(key('peakFlow'), { placeholder: NUMBER })} L/min</>
      ) : (
        !readOnly && (
          <>
            {' '}
            <BlankButton label="+ peak flow" ghost readOnly={false} onClick={onShowPeakFlow} />
          </>
        )
      )}
    </>
  );
};

interface MedicationOrderBlankProps {
  row: StructuredRow;
  readOnly: boolean;
  /** Orders not already linked to another treatment. */
  orders: InhalationOrder[];
  orderMedicationUrl: string;
  onPick: (order: InhalationOrder | undefined) => void;
}

/** Lists the visit's inhalation orders; the pick links the treatment to the order and copies its medication. */
const MedicationOrderBlank: FC<MedicationOrderBlankProps> = ({ row, readOnly, orders, orderMedicationUrl, onPick }) => {
  const medication = typeof row.medication === 'string' ? row.medication : undefined;
  return (
    <PopoverBlank
      label="medication"
      title="Medication (from In-house Medications)"
      value={medication}
      need={!medication}
      readOnly={readOnly}
      dataTestId={dataTestIds.documentProcedurePage.nebulizerMedicationOrder}
    >
      {(close) => (
        <>
          {!orders.length && (
            <Typography sx={{ fontSize: '14px', color: 'text.secondary', px: 1, py: 0.5 }}>
              No inhalation order on this visit. <Link to={orderMedicationUrl}>Order Medication</Link>
            </Typography>
          )}
          <List dense disablePadding role="listbox" aria-label="Medication order">
            {orders.map((order) => (
              <ListItemButton
                key={order.id}
                role="option"
                selected={order.id === row.medicationOrderId}
                aria-selected={order.id === row.medicationOrderId}
                onClick={() => {
                  onPick(order);
                  close();
                }}
              >
                <ListItemText primary={order.medication} secondary={order.status} />
              </ListItemButton>
            ))}
            {medication !== undefined && (
              <ListItemButton
                role="option"
                aria-selected={false}
                onClick={() => {
                  onPick(undefined);
                  close();
                }}
              >
                <ListItemText primary="Clear" primaryTypographyProps={{ color: 'text.secondary' }} />
              </ListItemButton>
            )}
          </List>
        </>
      )}
    </PopoverBlank>
  );
};

interface Props {
  family: ProcedureFamilyModel;
  value: StructuredFacts;
  onChange: (value: StructuredFacts) => void;
  readOnly: boolean;
  orders: InhalationOrder[];
  orderMedicationUrl: string;
}

/** The nebulizer treatment as sentences: findings before, one sentence per treatment linked to its medication
 * order, reassessments, findings after with the response, and device teaching (OTR-4017). */
export const NebulizerSentences: FC<Props> = ({ orders, orderMedicationUrl, ...props }) => {
  const [peakFlowShown, setPeakFlowShown] = useState<string[]>([]);
  const showPeakFlow = (id: string): void => setPeakFlowShown((shown) => [...shown, id]);
  const treatments = readRows(props.value, 'treatments');
  const linkedOrders = treatments.flatMap((row) => orders.filter((order) => order.id === row.medicationOrderId));
  const instruction = reassessInstruction(linkedOrders.map((order) => order.medication));
  const reminders = [
    ...treatments.flatMap((row, index) =>
      orders.some((order) => order.id === row.medicationOrderId && !order.given)
        ? [`Treatment ${index + 1}: the medication order isn't marked as Administered.`]
        : []
    ),
    ...nebulizerReminders(props.value),
  ];

  const assessment = (
    prefix: string,
    id: string,
    answers: StructuredFacts | StructuredRow,
    readOnly: boolean,
    blank: AssessmentProps['blank']
  ): ReactNode => (
    <AssessmentPieces
      answers={answers}
      readOnly={readOnly}
      prefix={prefix}
      blank={blank}
      peakFlowShown={peakFlowShown.includes(id)}
      onShowPeakFlow={() => showPeakFlow(id)}
    />
  );

  const renderRow = ({ field, index, row, readOnly, blank, update }: RowRenderArgs): ReactNode => {
    if (field.key === 'reassessments')
      return <>Reassessment: {assessment('', `reassessment-${index}`, row, readOnly, blank)}.</>;
    const linkedElsewhere = treatments.filter((_, i) => i !== index).map((other) => other.medicationOrderId);
    return (
      <>
        Treatment {index + 1}:{' '}
        <MedicationOrderBlank
          row={row}
          readOnly={readOnly}
          orders={orders.filter((order) => !linkedElsewhere.includes(order.id))}
          orderMedicationUrl={orderMedicationUrl}
          onPick={(order) => update({ ...row, medicationOrderId: order?.id, medication: order?.medication })}
        />{' '}
        via {blank('device')}, driven by {blank('driver', { ordered: true })} at{' '}
        {blank('flow', { placeholder: NUMBER })} L/min, from {blank('start')} to {blank('stop')}.
      </>
    );
  };

  const renderMain = ({ answers, readOnly, pieces, blank, rows }: MainRenderArgs): ReactNode => (
    <>
      <Sentence>{pieces(['context', 'overHour', 'count'])}.</Sentence>
      <Sentence>Before treatment: {assessment(BEFORE_ASSESSMENT, 'before', answers, readOnly, blank)}.</Sentence>
      {rows('treatments')}
      {!readOnly && reminders.length > 0 && (
        <ReminderBox title="Check the treatment" dataTestId={dataTestIds.documentProcedurePage.nebulizerReminders}>
          {reminders.map((reminder) => (
            <li key={reminder}>{reminder}</li>
          ))}
        </ReminderBox>
      )}
      {rows('reassessments')}
      {instruction && (
        <Typography
          sx={{ fontSize: '14px', color: 'text.secondary' }}
          data-testid={dataTestIds.documentProcedurePage.nebulizerReassessInstruction}
        >
          {instruction}
        </Typography>
      )}
      <Sentence>
        After treatment: {assessment(AFTER_ASSESSMENT, 'after', answers, readOnly, blank)}. Response:{' '}
        {blank('response', { ordered: true })}. Side effects: {blank('sideEffects')}.
      </Sentence>
      <Sentence>Device teaching: {blank('deviceTeaching', { ordered: true })}.</Sentence>
    </>
  );

  return <CodingFieldSentences {...props} renderMain={renderMain} renderRow={renderRow} />;
};
