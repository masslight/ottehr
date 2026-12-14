import Oystehr from '@oystehr/sdk';
import {
  Appointment,
  DocumentReference,
  Encounter,
  Extension,
  FhirResource,
  List,
  Location,
  Patient,
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireItemAnswerOption,
  QuestionnaireResponse,
  QuestionnaireResponseItem,
  QuestionnaireResponseItemAnswer,
  Resource,
  Schedule,
  ValueSet,
} from 'fhir/r4b';
import _ from 'lodash';
import { DateTime } from 'luxon';
import { AnswerLoadingOptions } from '../../../../config-types/config/fhir';
import { AnswerOptionSource } from '../../../../config-types/config/fhir';
import { OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS } from '../../fhir/constants';
import {
  getCanonicalQuestionnaire,
  isIntakePaperworkQuestionnaireResponse,
  resolveEffectiveQuestionnaire,
} from '../../fhir/questionnaires';
import { PaperworkPDFResourcePackage, Question } from '../../types/data/paperwork.types';
import {
  CalculatedExpression,
  ConditionKeyObject,
  flattenIntakeQuestionnaireItems,
  FormDisplayElementList,
  FormElement,
  FormSelectionElementList,
  InputWidthOption,
  InsurancePriorityChanges,
  IntakeQuestionnaireItem,
  QuestionnaireItemConditionDefinition,
  QuestionnaireItemExtension,
  QuestionnaireItemGroupType,
  QuestionnaireItemTextWhen,
  validateQuestionnaireDataType,
} from '../../types/data/paperwork/paperwork.types';
import { prepareQuestionnaireResponseForHarvest } from '../../types/data/paperwork/prepareQuestionnaireItemsForHarvest';
import { settledValueOrThrow } from '../../utils/concurrency';
import { DOB_DATE_FORMAT } from '../../utils/date';

export const PAPERWORK_PDF_ATTACHMENT_TITLE = 'Paperwork';

export interface OptionConfig {
  label: string;
  value: string;
}

const stringValTypes = ['text', 'choice', 'open-choice', 'string'];

const isReferenceValueTypeItem = (item: IntakeQuestionnaireItem): boolean => {
  return item.answerLoadingOptions?.answerSource !== undefined;
};

const isStringValueTypeItem = (item: IntakeQuestionnaireItem): boolean => {
  return stringValTypes.includes(item.type) && !isReferenceValueTypeItem(item);
};

export const oldToCurrentOptionMappings: { [linkId: string]: { [oldValue: string]: string } } = {
  'patient-pronouns': {
    // oldValue: correctValue
    'He/him/his': 'He/him',
    'He/him/him': 'He/him',
    'She/her/hers': 'She/her',
    'She/her/her': 'She/her',
    'They/them/theirs': 'They/them',
    'They/them/their': 'They/them',
    'My pronounces are not listed': 'My pronouns are not listed',
  },
};

export function getCorrectInputOption(itemId: string, currentValue: string): string | undefined {
  const itemOptionMapping = oldToCurrentOptionMappings[itemId];
  return itemOptionMapping && itemOptionMapping[currentValue] ? itemOptionMapping[currentValue] : currentValue;
}

export async function getQuestionnaireAndValueSets(
  questionnaireUrl: string,
  questionnaireVersion: string,
  valueSetRef: string,
  oystehr: Oystehr
): Promise<{ questionnaire: Questionnaire; valueSets: ValueSet[] }> {
  console.log(`searching for a questionnaire with canonical ${questionnaireUrl}`);
  console.log(`searching for value sets with reference ${valueSetRef}`);
  const [questionnaireResult, valueSetBundleResult] = await Promise.allSettled([
    getCanonicalQuestionnaire({ version: questionnaireVersion, url: questionnaireUrl }, oystehr),
    oystehr.fhir.search<ValueSet>({
      resourceType: 'ValueSet',
      params: [
        {
          name: 'reference',
          value: valueSetRef,
        },
      ],
    }),
  ]);
  const questionnaire = settledValueOrThrow(questionnaireResult);
  const valueSets = settledValueOrThrow(valueSetBundleResult).unbundle();
  console.log(`${valueSets.length} value sets found`);
  return { questionnaire, valueSets };
}

const getPreferredElement = (extension: Extension[]): FormElement | undefined => {
  const preferredElementExt = extension?.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.preferredElement;
  })?.valueString as FormElement | undefined;
  if (preferredElementExt && [...FormSelectionElementList, ...FormDisplayElementList].includes(preferredElementExt)) {
    return preferredElementExt;
  }
  return undefined;
};

const getConditionalExtensions = (
  extensions: Extension[],
  keys: ConditionKeyObject
): { extension: Extension[]; baseConditionDef: QuestionnaireItemConditionDefinition }[] => {
  return extensions
    .filter((ext) => {
      return ext.url === keys.extension;
    })
    ?.flatMap((ext) => {
      const baseExtension = ext.extension;
      if (baseExtension) {
        const question = baseExtension.find((ext) => {
          return ext.url === keys.question;
        })?.valueString;
        const operator = baseExtension.find((ext) => {
          return ext.url === keys.operator;
        })?.valueString;
        const answerObj = baseExtension.find((ext) => {
          return ext.url === keys.answer;
        });
        const answerString = answerObj?.valueString;
        const answerBoolean = answerObj?.valueBoolean;
        const answerInteger = answerObj?.valueInteger;
        const answerDate = answerObj?.valueDate;
        if (
          operator !== undefined &&
          ['exists', '=', '!=', '>', '<', '>=', '<='].includes(operator) &&
          question !== undefined &&
          (answerString !== undefined ||
            answerBoolean !== undefined ||
            answerInteger !== undefined ||
            answerDate !== undefined)
        ) {
          return {
            extension: baseExtension,
            baseConditionDef: {
              question,
              operator: operator as QuestionnaireItemConditionDefinition['operator'],
              answerString,
              answerBoolean,
              answerInteger,
              answerDate,
            },
          };
        }
      }
      return [];
    });
};

export const structureExtension = (item: QuestionnaireItem): QuestionnaireItemExtension => {
  const extension = item.extension ?? [];
  let disabledDisplay = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.disabledDisplay;
  })?.valueString;
  if (disabledDisplay !== 'hidden' && disabledDisplay !== 'protected') {
    disabledDisplay = undefined;
  }

  const calculatedValueExpression = extension.find(
    (ext) => ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.calculatedExpression
  )?.valueExpression;
  const calculatedExpression: CalculatedExpression | undefined = calculatedValueExpression
    ? { language: calculatedValueExpression.language, expression: calculatedValueExpression.expression }
    : undefined;

  const requireWhen = getConditionalExtensions(extension, OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.requireWhen)[0]
    ?.baseConditionDef;

  const textWhenExtensions = getConditionalExtensions(extension, OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.textWhen);
  const textWhen: QuestionnaireItemTextWhen[] | undefined =
    textWhenExtensions.length > 0
      ? textWhenExtensions.flatMap(({ extension: textWhenExt, baseConditionDef: textWhenPartial }) => {
          if (textWhenPartial) {
            const substituteText = textWhenExt.find((ext) => {
              return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.textWhen.substituteText;
            })?.valueString;

            if (substituteText) {
              return {
                ...textWhenPartial,
                substituteText,
              };
            }
          }
          return [];
        })
      : undefined;

  const filterWhenConditions = getConditionalExtensions(extension, OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.filterWhen);
  const filterWhen = filterWhenConditions.length > 0 ? filterWhenConditions.map((c) => c.baseConditionDef) : undefined;

  const attachmentText = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.attachmentText;
  })?.valueString;

  const autofillFromWhenDisabled = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.autofillFromWhenDisabled;
  })?.valueString;

  const infoText = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.infoText;
  })?.valueString;

  const secondaryInfoText = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.secondaryInfoText;
  })?.valueString;

  const placeholder = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.placeholder;
  })?.valueString;

  const dataType = validateQuestionnaireDataType(
    extension.find((ext) => {
      return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.dataType;
    })?.valueString
  );

  const validateAgeOver = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.validateAgeOver;
  })?.valueInteger;

  const preferredElement = getPreferredElement(extension);

  const acceptsMultipleAnswers =
    extension.find((ext) => {
      return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.acceptsMultipleAnswers;
    })?.valueBoolean ?? false;

  let groupType = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.groupType;
  })?.valueString as QuestionnaireItemGroupType | undefined;

  const validGroupTypes = Object.values(QuestionnaireItemGroupType) as string[];
  if (!validGroupTypes.includes(groupType ?? '')) {
    groupType = undefined;
  }

  const alwaysFilter =
    extension.find((ext) => {
      return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.alwaysFilter;
    })?.valueBoolean ?? false;

  // hideControlLabel is optional-tri-state: undefined = "extension not
  // present" (intake styler falls back to the hardcoded linkId list for
  // back-compat with archived questionnaires that pre-date this extension);
  // true = hide; false = show (overrides any legacy hardcoded entry).
  const hideControlLabel = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.hideControlLabel;
  })?.valueBoolean;

  const categoryTag = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.categoryTag;
  })?.valueString;

  const answerLoadingExtensionRoot = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerLoadingOptions.extension;
  })?.extension;

  const answerLoadingStrategy = answerLoadingExtensionRoot?.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerLoadingOptions.strategy;
  })?.valueString;

  const sourceExtension = answerLoadingExtensionRoot?.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerLoadingOptions.source;
  });

  const sourceExpression = sourceExtension?.valueExpression;
  const sourceString = sourceExtension?.valueString;

  const expressionExtension = answerLoadingExtensionRoot?.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerLoadingOptions.expression;
  })?.valueExpression;

  let zambdaId: AnswerOptionSource['zambdaId'] | undefined;
  let resourceType: FhirResource['resourceType'] | undefined;
  let query: string | undefined;
  if (sourceExpression) {
    // This is an old-style source declaration that assumes the `get-answer-options` zambda
    zambdaId = 'get-answer-options';
    const { expression, language } = sourceExpression;
    if (language === 'application/x-fhir-query' && expression) {
      const [expResourceType, expQuery] = expression.split('?');
      resourceType = expResourceType as FhirResource['resourceType'];
      query = expQuery;
    }
  }

  if (!zambdaId) {
    zambdaId = sourceString as AnswerOptionSource['zambdaId'] | undefined;
  }

  if (expressionExtension) {
    const { expression, language } = expressionExtension;
    if (language === 'application/x-fhir-query' && expression) {
      const [expResourceType, expQuery] = expression.split('?');
      resourceType = expResourceType as FhirResource['resourceType'];
      query = expQuery;
    }
  }

  let answerLoadingOptions: AnswerLoadingOptions | undefined;

  if (answerLoadingStrategy && (answerLoadingStrategy === 'prefetch' || answerLoadingStrategy === 'dynamic')) {
    const option: AnswerLoadingOptions = {
      strategy: answerLoadingStrategy,
    };
    if (zambdaId) {
      if (zambdaId === 'get-answer-options') {
        if (resourceType && query) {
          option.answerSource = {
            zambdaId,
            resourceType,
            query,
          };
        }
      } else {
        option.answerSource = {
          zambdaId,
        };
      }
    }
    if (option.answerSource || item.answerValueSet) {
      answerLoadingOptions = option;
    }
  }
  if (item.linkId === 'insurance-carrier') {
    console.log('answerLoadingOptions', JSON.stringify(answerLoadingOptions), JSON.stringify(item));
  }
  let inputWidth = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.inputWidth;
  })?.valueString;
  if (!['s', 'm', 'l', 'max'].includes(inputWidth ?? '')) {
    inputWidth = undefined;
  }

  const minRows = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.minRows;
  })?.valuePositiveInt;

  let complexValidation: QuestionnaireItemExtension['complexValidation'] | undefined;
  const complexValidationExtension = extension?.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.complexValidation.extension;
  })?.extension;
  if (complexValidationExtension) {
    const complexValidationTriggerWhen = getConditionalExtensions(
      complexValidationExtension,
      OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.complexValidation.triggerWhen
    )[0].baseConditionDef;
    const complexValidationType = complexValidationExtension.find((ext) => {
      return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.complexValidation.type;
    })?.valueString;

    if (complexValidationType && complexValidationTriggerWhen) {
      complexValidation = {
        type: complexValidationType,
        triggerWhen: complexValidationTriggerWhen,
      };
    }
  }

  const requiredBooleanValue = extension.find((ext) => {
    return ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.requiredBooleanValue;
  })?.valueBoolean;

  const answerDisplayFilterExtensions = extension.filter(
    (ext) => ext.url === OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerDisplayFilter.extension
  );
  const answerDisplayFilters =
    answerDisplayFilterExtensions.length > 0
      ? answerDisplayFilterExtensions.map((filterExt) => {
          const subs = filterExt.extension ?? [];
          const extKeys = OTTEHR_QUESTIONNAIRE_EXTENSION_KEYS.answerDisplayFilter;
          const questions: string[] = [];
          const operators: string[] = [];
          const answers: string[] = [];
          const includeValues: string[] = [];
          for (const sub of subs) {
            if (sub.url === extKeys.question) questions.push(sub.valueString ?? '');
            else if (sub.url === extKeys.operator) operators.push(sub.valueString ?? '');
            else if (sub.url === extKeys.answer) answers.push(sub.valueString ?? '');
            else if (sub.url === extKeys.include) includeValues.push(sub.valueString ?? '');
          }
          const conditions = questions.map((q, i) => ({
            question: q,
            operator: operators[i] ?? '=',
            answer: answers[i] ?? '',
          }));
          return { conditions, includeValues };
        })
      : undefined;

  return {
    acceptsMultipleAnswers,
    alwaysFilter,
    calculatedExpression,
    disabledDisplay,
    hideControlLabel,
    requireWhen,
    textWhen,
    attachmentText,
    autofillFromWhenDisabled,
    infoText,
    secondaryInfoText,
    placeholder,
    dataType,
    filterWhen,
    validateAgeOver,
    preferredElement,
    groupType,
    categoryTag,
    answerLoadingOptions,
    inputWidth: inputWidth as InputWidthOption | undefined,
    minRows,
    complexValidation,
    requiredBooleanValue,
    answerDisplayFilters,
  };
};

export const mapQuestionnaireAndValueSetsToItemsList = (
  questionnaireItems: QuestionnaireItem[],
  valueSets: ValueSet[]
): IntakeQuestionnaireItem[] => {
  return questionnaireItems.map((startingItem) => {
    let item = startingItem;
    if (item.item !== undefined) {
      item.item = mapQuestionnaireAndValueSetsToItemsList(item.item, valueSets);
      item = { ...item, ...structureExtension(item) };
    }
    const additionalProps = structureExtension(item);
    const enhancedItem = {
      ...item,
      ...additionalProps,
    } as IntakeQuestionnaireItem; // todo: this is cheating
    const answerOption = getItemOptionsArray(enhancedItem, valueSets);
    const mapped = { ...enhancedItem, answerOption };
    // we've mapped the extension to our more conveniently structured additionalProps
    // so we remove the extension field to unclutter the questionnaire items
    (mapped as any).extension = undefined;
    return mapped;
  });
};

interface QuestionnaireProgressData {
  items: IntakeQuestionnaireItem[];
  fullQRResource: QuestionnaireResponse;
}

export const getQuestionnaireItemsAndProgress = async (
  questionnaireResponseId: string,
  oystehr: Oystehr
): Promise<QuestionnaireProgressData | undefined> => {
  const results = (
    await oystehr.fhir.search<QuestionnaireResponse | Questionnaire>({
      resourceType: 'QuestionnaireResponse',
      params: [
        {
          name: '_id',
          value: questionnaireResponseId,
        },
      ],
    })
  ).unbundle();

  // console.log('qrs', JSON.stringify(results));

  const qr: QuestionnaireResponse | undefined = results.find((res) => {
    return res.resourceType === 'QuestionnaireResponse';
  }) as QuestionnaireResponse | undefined;

  if (!qr) {
    return undefined;
  }

  if (!qr.questionnaire) {
    throw new Error(`QuestionnaireResponse with id ${questionnaireResponseId} is missing "questionnaire" field`);
  }

  const [questionnaireURL, questionnaireVersion] = qr.questionnaire.split('|');
  const rawQuestionnaire = await getCanonicalQuestionnaire(
    {
      url: questionnaireURL,
      version: questionnaireVersion,
    },
    oystehr
  );
  // If the QR points at a paperwork flow, assemble its constituent forms so items[] reflects the
  // flattened pages (a non-flow questionnaire is returned unchanged). Without this, a flow QR yields
  // empty items[], so page-index lookups in the paperwork validators resolve to -1 and PATCH fails.
  const questionnaire = await resolveEffectiveQuestionnaire(rawQuestionnaire, oystehr);

  const [sourceQuestionnaireUrl, sourceQuestionnaireVersion] = qr?.questionnaire?.split('|') ?? [null, null];

  console.log('source questionnaire url', sourceQuestionnaireUrl, sourceQuestionnaireVersion);
  console.log('questionnaire id, canonical', questionnaire.id, `${questionnaire.url}|${questionnaire.version}`);

  return {
    // todo: support fetching up value sets. we currently don't use any, so just pass an empty list here.
    items: mapQuestionnaireAndValueSetsToItemsList(questionnaire.item ?? [], []),
    fullQRResource: qr,
  };
};

export function getOptionsArray(item: QuestionnaireItem, valueSets?: ValueSet[]): OptionConfig[] | undefined {
  let options;
  if (item.answerValueSet && valueSets) {
    const valueSetId = item.answerValueSet.replace('ValueSet/', '');
    const valueSetFound = valueSets.find((valueSet) => valueSet.id === valueSetId);
    options = valueSetFound?.compose?.include
      .find((included) => included.system === 'ip-questionnaire-item-value-set') // make this a const somewhere
      ?.concept?.reduce((acc: OptionConfig[], val) => {
        acc.push({ label: val.display || 'Unknown', value: val.code || 'Unknown' });
        return acc;
      }, []);
  } else {
    options = item.answerOption?.map((option) => {
      const coding = option.valueCoding;
      if (coding) {
        return { label: coding.display || coding.code || 'Unknown', value: coding.code || coding.display || 'Unknown' };
      }
      const formatOption = { label: option.valueString || 'Unknown', value: option.valueString || 'Unknown' };
      return formatOption;
    });
  }
  return options;
}

export function getItemOptionsArray(
  item: QuestionnaireItem,
  valueSets?: ValueSet[]
): QuestionnaireItemAnswerOption[] | undefined {
  let options;
  if (item.answerValueSet && valueSets) {
    const valueSetId = item.answerValueSet.replace('ValueSet/', '');
    const valueSetFound = valueSets.find((valueSet) => valueSet.id === valueSetId);
    options = valueSetFound?.compose?.include
      .find((included) => included.system === 'ip-questionnaire-item-value-set') // make this a const somewhere
      ?.concept?.reduce((acc: QuestionnaireItemAnswerOption[], val) => {
        acc.push({
          id: val.code ?? val.display ?? val.id ?? `${Math.round(Math.random() * 1000)}`,
          valueString: val.display ?? val.code ?? 'Unknown',
        });
        return acc;
      }, []);
    // console.log('THE options', JSON.stringify(options), valueSets, item.answerValueSet);
  } else {
    options = item.answerOption;
  }
  // console.log('THE options', JSON.stringify(options), valueSets, JSON.stringify(item));
  return options;
}

export function checkEnable(item: Pick<Question, 'enableWhen' | 'hidden'>, values: Record<string, any>): boolean {
  if (item.hidden && !item.enableWhen) {
    return false;
  }

  if (item.enableWhen) {
    const value = values[item.enableWhen.question];
    if (item.enableWhen.operator === '=') {
      let test = value === item.enableWhen.answer;

      if (item.enableWhen.answer.includes('|')) {
        const answerArray = item.enableWhen.answer.split('|');
        test = answerArray.includes(value);
      }

      item.hidden = !test;
      return test;
    }
  }

  return true;
}

export const unFlattenAnswers = (
  items: QuestionnaireItem[],
  responses: QuestionnaireResponseItem[]
): QuestionnaireResponseItem[] => {
  const allPages: QuestionnaireResponseItem[] = items.map((itemTemp) => ({ linkId: itemTemp.linkId, item: [] }));
  responses.forEach((resp) => {
    items.forEach((item) => {
      if (checkItemIncludesItemWithLinkId(item, resp.linkId)) {
        const pageFound = allPages.find((page) => page.linkId === item.linkId);
        pageFound?.item?.push(resp);
      }
    });
  });
  console.log('allPages', JSON.stringify(allPages));
  return allPages;
};

const checkItemIncludesItemWithLinkId = (item: QuestionnaireItem, linkId: string): boolean => {
  if (item.item === undefined) {
    return false;
  }
  return item.item.some((it) => it.linkId === linkId);
};

type DateKeys = { dayKey: string | undefined; monthKey: string | undefined; yearKey: string | undefined };
export const getComponentKeysFromDateGroup = (item: QuestionnaireItem): DateKeys => {
  const keys: DateKeys = { dayKey: undefined, monthKey: undefined, yearKey: undefined };

  const items = item.item;
  if (items && items.length === 3) {
    keys.dayKey = items[0]?.linkId;
    keys.monthKey = items[1]?.linkId;
    keys.yearKey = items[2]?.linkId;
  }
  return keys;
};

// the first answer's value, whichever value[x] it is stored in (valueString, valueCoding, valueReference, ...)
export const pickAnyValueFromAnswerItem = (item: QuestionnaireResponseItem | undefined): unknown => {
  const answer = item?.answer?.[0];
  if (!answer) return undefined;
  const key = (Object.keys(answer) as (keyof QuestionnaireResponseItemAnswer)[]).find((k) => k.startsWith('value'));
  return key ? answer[key] : undefined;
};

export const pickFirstValueFromAnswerItem = (
  item: QuestionnaireResponseItem | undefined,
  type: 'string' | 'boolean' | 'attachment' | 'reference' | 'decimal' = 'string'
): any => {
  const valString = `value${capitalizeFirstLetter(type)}` as keyof QuestionnaireResponseItemAnswer;
  return item?.answer?.[0]?.[valString];
};
export const pickValueAsStringListFromAnswerItem = (
  item: QuestionnaireResponseItem | undefined,
  type: 'string' | 'boolean' | 'attachment' | 'reference' | 'decimal' = 'string'
): any => {
  const valString = `value${capitalizeFirstLetter(type)}` as keyof QuestionnaireResponseItemAnswer;
  return (item?.answer ?? []).map((ent) => {
    return ent[valString];
  });
};

// choice answers recorded from valueCoding options carry the selected option's code
export const pickCodingCodeFromAnswerItem = (item: QuestionnaireResponseItem | undefined): string | undefined =>
  item?.answer?.[0]?.valueCoding?.code;

// the option an answer refers to, whether the item's options are valueCoding or valueString
export const getAnswerOptionValue = (option: QuestionnaireItemAnswerOption): string | undefined =>
  option.valueCoding ? option.valueCoding.code ?? option.valueCoding.display : option.valueString;

export const getAnswerOptionLabel = (option: QuestionnaireItemAnswerOption): string | undefined =>
  option.valueCoding ? option.valueCoding.display ?? option.valueCoding.code : option.valueString;

function capitalizeFirstLetter(string: string): string {
  return string.charAt(0).toUpperCase() + string.slice(1);
}

/*
  This is used to convert a QuestionnaireResponse.item from an array of objects to a map where each key is the linkId
  of each object in the array and the value is just the value of that object. It is convenient to make make this conversion
  to make the form values easier to manipulate, though it does add some complexity in introducing some structural variance
  in the validation schema, which must account both for the map-type object as well as the array, depending on where it is
  being applied.
*/

export const convertQRItemToLinkIdMap = (
  items: QuestionnaireResponseItem[] | undefined
): { [key: string]: QuestionnaireResponseItem } => {
  return (items ?? []).reduce(
    (accum, entry) => {
      accum[entry.linkId] = { ...entry };
      return accum;
    },
    {} as { [key: string]: QuestionnaireResponseItem }
  );
};
export const convertQuestionnaireItemToQRLinkIdMap = (
  items: QuestionnaireItem[] | undefined
): { [key: string]: QuestionnaireResponseItem } => {
  return (items ?? []).reduce(
    (accum, item) => {
      if ((item as any).type !== 'display') {
        accum[item.linkId] = { linkId: item.linkId };
      }
      return accum;
    },
    {} as { [key: string]: QuestionnaireResponseItem }
  );
};

export const makeQRResponseItem = (
  value: any,
  item: IntakeQuestionnaireItem
): QuestionnaireResponseItem | undefined => {
  const base = { linkId: item.linkId };
  try {
    if (isStringValueTypeItem(item)) {
      if (item.acceptsMultipleAnswers) {
        const answer = value?.map((val: string) => {
          const valueString = val?.trimStart();
          return { valueString };
        });
        return { ...base, answer };
      }
      let valueString = value?.trimStart();
      // restrict user from ever entering non-numeric digits
      if (item.dataType === 'ZIP') {
        valueString = valueString.replace(/[^0-9]/g, '');
      }
      if (valueString.length > 0) {
        return { ...base, answer: [{ valueString }] };
      }
    } else if (isReferenceValueTypeItem(item)) {
      if (item.acceptsMultipleAnswers) {
        const answer = value;
        return { ...base, answer };
      } else {
        const valueReference = value;
        if (valueReference?.reference) {
          return { ...base, answer: [{ valueReference }] };
        } else {
          return { ...base, answer: [] };
        }
      }
    } else if (item.type === 'boolean') {
      return { ...base, answer: [{ valueBoolean: value ?? false }] };
    } else if (item.type === 'attachment') {
      // the file upload component will give us the attachment directly; de don't pull it from an event
      return { ...base, answer: [{ valueAttachment: value }] };
    } else if (item.type === 'date' && item.dataType === 'DOB') {
      if (typeof value === 'object') {
        const luxonDate = DateTime.fromObject(value);
        if (luxonDate.isValid) {
          const dateString = luxonDate.toFormat(DOB_DATE_FORMAT);
          return { ...base, answer: [{ valueString: dateString }] };
        }
      } else if (typeof value === 'string' && value.length > 0) {
        return { ...base, answer: [{ valueString: value }] };
      }
    }
  } catch (e) {
    console.error('error making QR response item', e, item, value);
  }

  console.log('returning base', value, item);
  return base;
};

/**
 * List of field linkIds that support explicit clearing (deletion) when set to an empty value by user.
 * These fields will send empty answer array [] to backend to trigger clear/delete operations.
 */
const REMOVABLE_FIELDS = [
  'occupational-medicine-employer',
  'workers-comp-insurance-name',
  'workers-comp-insurance-member-id',
  'employer-name',
  'employer-address',
  'employer-address-2',
  'employer-city',
  'employer-state',
  'employer-zip',
  'employer-contact-first-name',
  'employer-contact-last-name',
  'employer-contact-title',
  'employer-contact-email',
  'employer-contact-phone',
  'employer-contact-fax',
  'pcp-first',
  'pcp-last',
  'pcp-practice',
  'pcp-address',
  'pcp-number',
  'pcp-fax',
];

/**
 * Checks if a field supports explicit clearing (deletion).
 *
 * This function should be used everywhere there is an intent to delete/clear a field.
 * It can be extended in the future to:
 * - Support additional fields by adding them to REMOVABLE_FIELDS
 * - Enable deletion for all optional fields by checking field requirements
 * - Implement more complex deletion logic based on field type or context
 *
 * @param linkId - Field linkId to check
 * @returns true if the field can be explicitly cleared
 */
export const isRemovableField = (linkId: string): boolean => {
  return REMOVABLE_FIELDS.includes(linkId);
};

/**
 * Checks if a field was explicitly cleared by the user.
 * A field is considered explicitly cleared if it has an empty answer array.
 * @param item - QuestionnaireResponseItem to check
 * @returns true if the field was explicitly cleared
 */
export const isFieldExplicitlyCleared = (item: QuestionnaireResponseItem): boolean => {
  return isRemovableField(item.linkId) && Array.isArray(item.answer) && item.answer.length === 0;
};

/**
 * Filters out hidden removable fields from QuestionnaireResponse items.
 * This prevents accidental deletion when a removable field is just hidden (not explicitly cleared).
 *
 * @param items - QuestionnaireResponse items to filter
 * @param questionnaire - Questionnaire with enableWhen conditions
 * @returns Filtered items with hidden removable fields removed
 */
export const filterHiddenRemovableFields = (
  items: QuestionnaireResponseItem[],
  questionnaire: Questionnaire
): QuestionnaireResponseItem[] => {
  const visibleRemovableFields = prepareQuestionnaireResponseForHarvest({
    questionnaireResponseItems: items.filter((item: QuestionnaireResponseItem) => isRemovableField(item.linkId)),
    sourceQuestionnaire: questionnaire,
    options: { filterByEnableWhen: true },
  });
  const visibleRemovableLinkIds = new Set(visibleRemovableFields.map((item: QuestionnaireResponseItem) => item.linkId));

  return items.filter(
    (item: QuestionnaireResponseItem) => !isRemovableField(item.linkId) || visibleRemovableLinkIds.has(item.linkId)
  );
};

export const itemContainsAnyAnswer = (item: QuestionnaireResponseItem): boolean => {
  if (item.answer !== undefined) {
    // Empty answer array [] is a valid answer for removable fields that were explicitly cleared
    if (isFieldExplicitlyCleared(item)) {
      return true;
    }
    return item.answer.some((answer) => {
      return Object.values(answer).some((val) => {
        return val !== undefined;
      });
    });
  } else if (item.item) {
    return item.item.some((subItem) => {
      return itemContainsAnyAnswer(subItem);
    });
  }
  return false;
};

export const pruneEmptySections = (qr: QuestionnaireResponse): QuestionnaireResponse => {
  const prunedQR = _.cloneDeep(qr);
  //console.log('qr.item', qr.item);
  prunedQR.item = prunedQR.item?.filter((item) => itemContainsAnyAnswer(item));
  //console.log('pruned qr.item', prunedQR.item);
  return prunedQR;
};

export function isNonPaperworkQuestionnaireResponse<T extends FhirResource>(resource: T): boolean {
  // A QuestionnaireResponse is "paperwork" when it is the intake paperwork response — recognized by the
  // INTAKE_PAPERWORK_QR_TAG meta.tag and is set at creation when the QR is created in tandem with the appointment
  // Everything else that is a QuestionnaireResponse is non-paperwork.
  return resource.resourceType === 'QuestionnaireResponse' && !isIntakePaperworkQuestionnaireResponse(resource);
}

export const getPaperworkResources = async (
  oystehr: Oystehr,
  QuestionnaireResponseId: string
): Promise<PaperworkPDFResourcePackage | undefined> => {
  const items: Array<
    Patient | QuestionnaireResponse | DocumentReference | List | Encounter | Appointment | Schedule | Location
  > = (
    await oystehr.fhir.search<
      Patient | QuestionnaireResponse | DocumentReference | List | Encounter | Appointment | Schedule | Location
    >({
      resourceType: 'QuestionnaireResponse',
      params: [
        {
          name: '_id',
          value: QuestionnaireResponseId,
        },
        {
          name: '_include',
          value: 'QuestionnaireResponse:subject',
        },
        {
          name: '_revinclude:iterate',
          value: 'List:patient',
        },
        {
          name: '_include',
          value: 'QuestionnaireResponse:encounter',
        },
        {
          name: '_include:iterate',
          value: 'Encounter:appointment',
        },
        {
          name: '_include',
          value: 'Appointment:location',
        },
        {
          name: '_revinclude:iterate',
          value: 'Schedule:actor:Location',
        },
      ],
    })
  ).unbundle();

  const questionnaireResponse: QuestionnaireResponse | undefined = items?.find(
    (item: Resource) => item.resourceType === 'QuestionnaireResponse'
  ) as QuestionnaireResponse;
  if (!questionnaireResponse) return undefined;

  const patient: Patient | undefined = items.find((item: Resource) => {
    return item.resourceType === 'Patient';
  }) as Patient;

  const listResources = items.filter((item) => item.resourceType === 'List') as List[];

  const appointment = items.find((item) => item.resourceType === 'Appointment');
  if (!appointment) return undefined;
  const schedule = items?.find((item) => item.resourceType === 'Schedule');
  const location = items.find((item) => item.resourceType === 'Location');

  return {
    questionnaireResponse,
    patient,
    listResources,
    appointment,
    schedule,
    location,
  };
};

export const getRequestedInsurancePriorityChanges = (items: QuestionnaireResponseItem[]): InsurancePriorityChanges => {
  const flattenedItems = flattenIntakeQuestionnaireItems(
    items as IntakeQuestionnaireItem[]
  ) as QuestionnaireResponseItem[];

  const getPriority = (linkId: string): string | undefined =>
    flattenedItems.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString;

  return {
    primaryBecameSecondary: getPriority('insurance-priority') === 'Secondary',
    secondaryBecamePrimary: getPriority('insurance-priority-2') === 'Primary',
  };
};

export const hasInsurancePriorityChange = (items: QuestionnaireResponseItem[]): boolean => {
  const { primaryBecameSecondary, secondaryBecamePrimary } = getRequestedInsurancePriorityChanges(items);

  return primaryBecameSecondary || secondaryBecamePrimary;
};
