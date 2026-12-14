// Deterministic expectations for the synthetic dictations in ./cases. There are no gold notes, so these check
// that the output is internally correct and clinically sane, not that it matches what a clinician charted.
// Every expectation is derivable from the narrative text alone.

import { EvalExpectations } from 'utils/lib/easy-chart/eval-scorer';

export interface EvalCase extends EvalExpectations {
  id: string;
  /** A one-line reminder of what the case is, so a failing run is readable. */
  summary: string;
}

export const EVAL_CASES: EvalCase[] = [
  {
    id: 'case-01',
    summary: 'Lumbar strain after lifting; extensive pertinent negatives; PCP follow-up in 1–2 weeks',
    expectsDisposition: true,
    negatedFindings: ['numbness', 'tingling', 'weakness', 'fever', 'straight leg raise'],
  },
  {
    id: 'case-02',
    summary: 'Strep pharyngitis, 7y; amoxicillin; pediatrician follow-up in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['cough', 'runny nose', 'hoarseness', 'drooling', 'trismus', 'rash'],
    plannedPrescriptions: ['amoxicillin'],
  },
  {
    id: 'case-03',
    summary: 'Uncomplicated cystitis; nitrofurantoin; follow-up within two days',
    expectsDisposition: true,
    negatedFindings: ['fever', 'flank', 'vaginal discharge', 'costovertebral', 'peritoneal'],
    plannedPrescriptions: ['nitrofurantoin|macrobid'],
  },
  {
    id: 'case-04',
    summary: 'Viral croup, 2y; in-clinic dexamethasone; pediatrician follow-up in 1–2 days',
    expectsDisposition: true,
    negatedFindings: ['drooling', 'respiratory distress at rest'],
  },
  {
    id: 'case-05',
    summary: 'Hand laceration repaired with sutures; tetanus given; PCP for suture removal',
    expectsDisposition: true,
    negatedFindings: ['numbness', 'foreign body', 'tendon involvement'],
  },
  {
    id: 'case-06',
    summary: 'Asthma exacerbation, 9y; nebs + prednisolone burst; pediatrician in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['fever'],
    currentMedications: ['albuterol'],
    plannedPrescriptions: ['prednisolone'],
  },
  {
    id: 'case-07',
    summary: 'Lateral ankle sprain with normal x-ray; PCP if not improving in 5–7 days',
    expectsDisposition: true,
    negatedFindings: ['pop', 'fracture', 'tenderness over the posterior edge'],
  },
  {
    id: 'case-08',
    summary: 'Bronchiolitis, 4mo, RSV positive; pediatrician in 1–2 days',
    expectsDisposition: true,
    negatedFindings: ['fever'],
  },
  {
    id: 'case-09',
    summary: 'COPD exacerbation; prednisone + azithromycin; PCP or pulmonology in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['chest pain', 'fevers', 'leg swelling'],
    currentMedications: ['albuterol'],
    plannedPrescriptions: ['prednisone', 'azithromycin'],
  },
  {
    id: 'case-10',
    summary: 'Forehead laceration closed with skin adhesive, 5y; pediatrician as needed',
    expectsDisposition: true,
    negatedFindings: ['loss of consciousness', 'vomiting', 'behavior change', 'foreign body', 'step-off'],
  },
  {
    id: 'case-11',
    summary: 'Cellulitis of the right shin; cephalexin; recheck in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['drainage', 'fluctuance', 'pus', 'crepitus', 'red streaking'],
    plannedPrescriptions: ['cephalexin'],
  },
  {
    id: 'case-12',
    summary: 'Viral gastroenteritis with mild dehydration, 3y; ondansetron; pediatrician in 1–2 days',
    expectsDisposition: true,
    negatedFindings: ['blood in the stool', 'rebound', 'guarding'],
  },
  {
    id: 'case-13',
    summary: 'Acute urticaria from a sulfa antibiotic; allergy must be added; PCP follow-up',
    expectsDisposition: true,
    negatedFindings: ['swelling of the lips', 'trouble breathing', 'throat tightness', 'wheezing'],
    plannedPrescriptions: ['epinephrine|epipen'],
  },
  {
    id: 'case-14',
    summary: 'Hand-foot-and-mouth disease, 18mo; supportive care; pediatrician if not improving',
    expectsDisposition: true,
  },
  {
    id: 'case-15',
    summary: 'Cutaneous abscess incised and drained; TMP-SMX; recheck here in two days',
    expectsDisposition: true,
    negatedFindings: ['fever', 'diabetes', 'crepitus'],
    plannedPrescriptions: ['trimethoprim|bactrim'],
  },
  {
    id: 'case-16',
    summary: 'Concussion after a soccer collision, 14y; pediatrician in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['loss of consciousness', 'vomiting', 'neck pain', 'weakness', 'seizure', 'focal deficits'],
  },
  {
    id: 'case-17',
    summary: 'Distal radius fracture splinted; orthopedics within one week',
    expectsDisposition: true,
    negatedFindings: ['numbness', 'break in the skin'],
  },
  {
    id: 'case-18',
    summary: 'Bacterial conjunctivitis, 6y; erythromycin ointment; pediatrician in 2–3 days',
    expectsDisposition: true,
    negatedFindings: ['eye pain', 'vision change', 'photophobia', 'corneal opacity', 'proptosis'],
    plannedPrescriptions: ['erythromycin'],
  },
  {
    id: 'case-19',
    summary: 'Renal colic; IV ketorolac; tamsulosin; PCP or urology follow-up',
    expectsDisposition: true,
    negatedFindings: ['fever', 'vaginal bleeding', 'rebound', 'guarding'],
    plannedPrescriptions: ['tamsulosin'],
  },
  {
    id: 'case-20',
    summary: 'Nasal foreign body removed, 3y; pediatrician as needed',
    expectsDisposition: true,
    negatedFindings: ['fever', 'respiratory distress'],
  },
  {
    id: 'case-21',
    summary: 'Acute bacterial sinusitis; plans to prescribe amoxicillin-clavulanate; home lisinopril and fluticasone',
    expectsDisposition: true,
    negatedFindings: ['fever', 'vision', 'neck stiffness', 'swelling around the eyes'],
    plannedPrescriptions: ['amoxicillin|augmentin'],
    currentMedications: ['lisinopril', 'fluticasone|flonase'],
  },
  {
    id: 'case-22',
    summary: 'Acute otitis media, 4y; plan is to prescribe amoxicillin; home cetirizine and ibuprofen',
    expectsDisposition: true,
    negatedFindings: ['vomiting', 'rash', 'drainage'],
    plannedPrescriptions: ['amoxicillin'],
    currentMedications: ['cetirizine|zyrtec', 'ibuprofen|motrin'],
  },
];
