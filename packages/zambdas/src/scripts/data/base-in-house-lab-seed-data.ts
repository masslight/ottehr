import { TestItem } from '../labs/load-in-house-labs-tests';

// Base in-house lab catalog: the manual / point-of-care strip tests seeded on fresh
// deployments (recreate-in-house-labs.ts) and loaded by make-in-house-test-items.
export const testItems: TestItem[] = [
  {
    name: 'Rapid Strep A',
    methods: {
      manual: { device: 'Strip Test (reagent strip)' },
    },
    method: 'Manual',
    device: 'Strip Test (reagent strip)',
    cptCode: [
      {
        code: '87880',
        display: 'Detection test by immunoassay with direct visual observation for Streptococcus, group A (strep)',
      },
    ],
    loincCode: ['78012-2'],
    repeatTest: false,
    components: [
      {
        componentName: 'Rapid Strep A',
        loincCode: ['78012-2'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Rapid Influenza A',
    methods: {
      manual: { device: 'Strip Test (reagent strip)' },
      analyzer: { device: 'Sofia' },
    },
    method: 'Manual or Analyzer',
    device: 'Strip Test (reagent strip) or Sofia (analyzer)',
    cptCode: [
      { code: '87804', display: 'Detection test by immunoassay with direct visual observation for influenza virus' },
    ],
    loincCode: ['80382-5'],
    repeatTest: false,
    components: [
      {
        componentName: 'Rapid Influenza A',
        loincCode: ['80382-5'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Rapid Influenza B',
    methods: {
      manual: { device: 'Strip Test (reagent strip)' },
      analyzer: { device: 'Sofia' },
    },
    method: 'Manual or Analyzer',
    device: 'Strip Test (reagent strip) or Sofia (analyzer)',
    cptCode: [
      { code: '87804', display: 'Detection test by immunoassay with direct visual observation for influenza virus' },
    ],
    loincCode: ['80381-7'],
    repeatTest: false,
    components: [
      {
        componentName: 'Rapid Influenza B',
        loincCode: ['80381-7'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Rapid RSV',
    methods: {
      manual: { device: 'Strip Test (reagent strip)' },
      analyzer: { device: 'Sofia' },
    },
    method: 'Manual or Analyzer',
    device: 'Strip Test (reagent strip) or Sofia (analyzer)',
    cptCode: [
      {
        code: '87807',
        display: 'Detection test by immunoassay with direct visual observation for respiratory syncytial virus',
      },
    ],
    loincCode: ['72885-7'],
    repeatTest: false,
    components: [
      {
        componentName: 'Rapid RSV',
        loincCode: ['72885-7'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Rapid COVID-19 Antigen',
    methods: {
      manual: { device: 'Strip Test (reagent strip)' },
      analyzer: { device: 'Sofia' },
    },
    method: 'Manual or Analyzer',
    device: 'Strip Test (reagent strip) or Sofia (analyzer)',
    cptCode: [
      {
        code: '87426',
        display: 'Detection test by immunoassay technique for severe acute respiratory syndrome coronavirus',
      },
    ],
    loincCode: ['94558-4'],
    repeatTest: false,
    components: [
      {
        componentName: 'Rapid COVID-19 Antigen',
        loincCode: ['94558-4'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Stool Guaiac (FOBT)',
    methods: {
      manual: { device: 'None' },
    },
    method: 'Manual',
    device: '',
    cptCode: [{ code: '82270', display: 'Stool analysis for blood to screen for colon tumors' }],
    loincCode: ['50196-5'],
    repeatTest: true,
    components: [
      {
        componentName: 'Stool Guaiac',
        loincCode: ['50196-5'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Monospot test',
    methods: {
      manual: { device: 'Test well / tube' },
    },
    method: 'Manual',
    device: 'Test well / tube',
    cptCode: [{ code: '86308', display: 'Screening test for mononucleosis (mono)' }],
    loincCode: ['31418-7'],
    repeatTest: false,
    components: [
      {
        componentName: 'Monospot test',
        loincCode: ['31418-7'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Glucose Finger/Heel Stick',
    methods: {
      manual: { device: 'Stick & glucometer' },
    },
    method: 'Manual with stick & glucometer',
    device: 'Glucometer brand unknown',
    cptCode: [{ code: '82962', display: 'Blood glucose (sugar) test performed by hand-held instrument' }],
    loincCode: ['32016-8'],
    repeatTest: true,
    components: [
      {
        componentName: 'Glucose',
        loincCode: ['32016-8'],
        dataType: 'Quantity' as const,
        normalRange: {
          low: 70,
          high: 140,
          unit: 'mg/dL',
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
    ],
  },

  {
    name: 'Urinalysis (UA) Dipstick',
    methods: {
      analyzer: { device: 'Clinitek / Multitsix' },
    },
    method: 'Clinitek/ Multitsix',
    device: 'Clinitek',
    cptCode: [{ code: '81003', display: 'Automated urinalysis test' }],
    loincCode: ['24356-8'],
    repeatTest: true,
    components: [
      {
        componentName: 'Glucose',
        loincCode: ['2350-7'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Not detected', display: 'Not detected' },
          { code: 'Trace', display: 'Trace' },
          { code: '1+', display: '1+' },
          { code: '2+', display: '2+' },
          { code: '3+', display: '3+' },
          { code: '4+', display: '4+' },
        ],
        abnormalValues: [
          { code: 'Trace', display: 'Trace' },
          { code: '1+', display: '1+' },
          { code: '2+', display: '2+' },
          { code: '3+', display: '3+' },
          { code: '4+', display: '4+' },
        ],
        unit: 'mg/dL',
        // currently quantitativeReference is not being mapped into the fhir resource
        // in the future, if we want we could map into the valueSet like "1+ 100 mg/dL" but not needed at the moment
        quantitativeReference: {
          Trace: '<100 mg/dL',
          '1+': '100 mg/dL',
          '2+': '250 mg/dL',
          '3+': '500 mg/dL',
          '4+': '≥1000 mg/dL',
        },
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'Bilirubin',
        loincCode: ['1977-8'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Negative', display: 'Negative' },
          { code: 'Small (+)', display: 'Small (+)' },
          { code: 'Moderate (++)', display: 'Moderate (++)' },
          { code: 'Large (+++)', display: 'Large (+++)' },
        ],
        abnormalValues: [
          { code: 'Small (+)', display: 'Small (+)' },
          { code: 'Moderate (++)', display: 'Moderate (++)' },
          { code: 'Large (+++)', display: 'Large (+++)' },
        ],
        quantitativeReference: {
          '1+': 'small',
          '2+': 'moderate',
          '3+': 'large',
        },
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'Ketone',
        loincCode: ['49779-2'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Negative', display: 'Negative' },
          { code: '5 mg/dL (trace)', display: '5 mg/dL (trace)' },
          { code: '15 mg/dL (small)', display: '15 mg/dL (small)' },
          { code: '40 mg/dL (moderate)', display: '40 mg/dL (moderate)' },
          { code: '80-160 mg/dL (large)', display: '80-160 mg/dL (large)' },
        ],
        abnormalValues: [
          { code: '5 mg/dL (trace)', display: '5 mg/dL (trace)' },
          { code: '15 mg/dL (small)', display: '15 mg/dL (small)' },
          { code: '40 mg/dL (moderate)', display: '40 mg/dL (moderate)' },
          { code: '80-160 mg/dL (large)', display: '80-160 mg/dL (large)' },
        ],
        unit: 'mg/dL',
        quantitativeReference: {
          Trace: '5 mg/dL',
          Small: '15 mg/dL',
          Moderate: '40 mg/dL',
          Large: '80-160 mg/dL',
        },
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'Specific gravity',
        loincCode: ['2965-2'],
        dataType: 'Quantity' as const,
        normalRange: {
          low: 1.005,
          high: 1.03,
          unit: '', // specific gravity has no unit
          precision: 3,
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
      {
        componentName: 'Blood',
        loincCode: ['105906-2'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Not detected', display: 'Not detected' },
          { code: 'Trace', display: 'Trace' },
          { code: 'Small', display: 'Small' },
          { code: 'Moderate', display: 'Moderate' },
          { code: 'Large', display: 'Large' },
        ],
        abnormalValues: [
          { code: 'Trace', display: 'Trace' },
          { code: 'Small', display: 'Small' },
          { code: 'Moderate', display: 'Moderate' },
          { code: 'Large', display: 'Large' },
        ],
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'pH',
        loincCode: ['2756-5'],
        dataType: 'Quantity' as const,
        normalRange: {
          low: 5.0,
          high: 8.0,
          unit: '', // ph has no unit
          precision: 1,
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
      {
        componentName: 'Protein',
        loincCode: ['2888-6'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Not detected', display: 'Not detected' },
          { code: 'Trace', display: 'Trace' },
          { code: '1+', display: '1+' },
          { code: '2+', display: '2+' },
          { code: '3+', display: '3+' },
          { code: '4+', display: '4+' },
        ],
        abnormalValues: [
          { code: 'Trace', display: 'Trace' },
          { code: '1+', display: '1+' },
          { code: '2+', display: '2+' },
          { code: '3+', display: '3+' },
          { code: '4+', display: '4+' },
        ],
        unit: 'mg/dL',
        quantitativeReference: {
          Trace: '10 mg/dL',
          '1+': '30 mg/dL',
          '2+': '100 mg/dL',
          '3+': '300 mg/dL',
          '4+': '≥2000 mg/dL',
        },
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'Urobilinogen',
        loincCode: ['32727-0'],
        dataType: 'Quantity' as const,
        normalRange: {
          low: 0.2,
          high: 1.0,
          unit: 'EU/dL',
          precision: 1,
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
      {
        componentName: 'Nitrite',
        loincCode: ['32710-6'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Not detected', display: 'Not detected' },
          { code: 'Detected', display: 'Detected' },
        ],
        abnormalValues: [{ code: 'Detected', display: 'Detected' }],
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
      {
        componentName: 'Leukocytes',
        loincCode: ['105105-1'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Not detected', display: 'Not detected' },
          { code: 'Trace', display: 'Trace' },
          { code: 'Small', display: 'Small' },
          { code: 'Moderate', display: 'Moderate' },
          { code: 'Large', display: 'Large' },
        ],
        abnormalValues: [
          { code: 'Trace', display: 'Trace' },
          { code: 'Small', display: 'Small' },
          { code: 'Moderate', display: 'Moderate' },
          { code: 'Large', display: 'Large' },
        ],
        display: {
          type: 'Select',
          nullOption: false,
        },
      },
    ],
  },

  {
    name: 'Urine Pregnancy Test (HCG)',
    methods: {
      manual: { device: 'Strip/stick' },
    },
    method: 'Manual/Strip',
    device: 'Strip/stick',
    cptCode: [{ code: '81025', display: 'Urine pregnancy test' }],
    loincCode: ['2106-3'],
    repeatTest: false,
    components: [
      {
        componentName: 'Urine Pregnancy Test (HCG)',
        loincCode: ['2106-3'],
        dataType: 'CodeableConcept' as const,
        valueSet: [
          { code: 'Detected', display: 'Detected' },
          { code: 'Not detected', display: 'Not detected' },
        ],
        abnormalValues: [], // empty array, because both results are normal in the context of the test
        display: {
          type: 'Radio',
          nullOption: true,
        },
      },
    ],
  },

  {
    name: 'Alcohol Breath/Saliva Test',
    methods: {
      analyzer: { device: 'breathalyzer' },
    },
    method: 'breathalyzer',
    device: 'breathalyzer',
    cptCode: [{ code: '82075', display: 'Measurement of alcohol level in breath specimen' }],
    loincCode: ['5641-6'],
    repeatTest: false,
    components: [
      {
        componentName: 'BAC',
        loincCode: ['5641-6'],
        dataType: 'Quantity' as const,
        normalRange: {
          low: 0,
          high: 0.02,
          unit: '%',
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
    ],
  },

  {
    name: 'Transcutaneous bilirubin (TcB)',
    methods: {
      analyzer: { device: 'Skin meter (transcutaneous bilirubinometer)' },
    },
    method: 'Analyzer',
    device: 'Skin meter (transcutaneous bilirubinometer)',
    cptCode: [{ code: '88720', display: 'Bilirubin, total, transcutaneous' }],
    loincCode: ['58941-6'],
    repeatTest: false,
    components: [
      {
        componentName: 'TcB',
        loincCode: ['58941-6'],
        dataType: 'Quantity' as const,
        normalRange: {
          unit: 'mg/dL',
          precision: 1,
        },
        display: {
          type: 'Numeric',
          nullOption: false,
        },
      },
    ],
  },
];

// console.log('testItems in module:', testItems);
