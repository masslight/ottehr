import { useQueryClient } from '@tanstack/react-query';
import { QuestionnaireItemAnswerOption, QuestionnaireResponse } from 'fhir/r4b';
import api from 'src/api/ottehrApi';
import {
  addFaceToInsuranceCardSuggestions,
  InsuranceCardSuggestionsCacheEntry,
  removeFaceFromInsuranceCardSuggestions,
} from 'src/helpers/mergeInsuranceCardSuggestions';
import { useOystehrAPIClient } from 'src/telemed/utils/getOystehrAPI';
import { CardSuggestionsInput, PaperworkComponentHelpers } from 'ui-components/lib/components/paperwork/context';
import { HandleAnswerInput, StartInterviewInput } from 'utils/lib/types/api/ai-interview.types';
import { GetInsuranceCardSuggestionsResponse } from 'utils/lib/types/api/get-insurance-card-suggestions.types';
import { GetPhotoIdSuggestionsResponse } from 'utils/lib/types/api/get-photo-id-suggestions.types';
import { PaymentMethodSetDefaultParameters } from 'utils/lib/types/data/payment/payment-method-types';
import { SearchPlacesInput, SearchPlacesOutput } from 'utils/lib/types/data/search-places';
import { GetAnswerOptionsRequest } from 'utils/lib/types/data/telemed/appointments/appointments.types';
import { useUCZambdaClient } from './useUCZambdaClient';

// cardSlot identifies which upload (e.g. 'insurance-card-front-2') a suggestions call is for; a
// trailing '-2' means secondary insurance, so suggestions cache separately from primary.
const insuranceOrdinalForCardSlot = (cardSlot: string): 1 | 2 => (cardSlot.endsWith('-2') ? 2 : 1);

const insuranceFaceForCardSlot = (cardSlot: string): 'front' | 'back' => (cardSlot.includes('back') ? 'back' : 'front');

// Bumped whenever a card slot is cleared or re-uploaded; an OCR response only lands in the cache if
// its slot's counter is still the value it started with, so a response for a removed (or replaced)
// image can't repopulate the suggestions. Module-level because several pages each call this hook,
// while the clear and the in-flight OCR call may come from different instances.
const insuranceCardRequestGenerations = new Map<string, number>();
const bumpInsuranceCardRequestGeneration = (appointmentID: string, cardSlot: string): number => {
  const key = `${appointmentID}:${cardSlot}`;
  const next = (insuranceCardRequestGenerations.get(key) ?? 0) + 1;
  insuranceCardRequestGenerations.set(key, next);
  return next;
};
const isCurrentInsuranceCardRequest = (appointmentID: string, cardSlot: string, generation: number): boolean =>
  insuranceCardRequestGenerations.get(`${appointmentID}:${cardSlot}`) === generation;

export const usePaperworkComponentHelpers = (): PaperworkComponentHelpers => {
  const tokenfulZambdaClient = useUCZambdaClient({ tokenless: false });
  const tokenlessZambdaClient = useUCZambdaClient({ tokenless: true });
  const oystehrApiClient = useOystehrAPIClient();
  const queryClient = useQueryClient();

  const handleSearchPlaces = async (input: SearchPlacesInput): Promise<SearchPlacesOutput> => {
    if (!tokenfulZambdaClient) throw new Error('error searching, api client is undefined');
    return await api.searchPlaces(input, tokenfulZambdaClient);
  };

  const aIInterviewStart = async (input: StartInterviewInput): Promise<QuestionnaireResponse> => {
    if (tokenfulZambdaClient == null) throw new Error('error searching, api client is undefined');
    return await api.aIInterviewStart(input, tokenfulZambdaClient);
  };

  const aIInterviewHandleAnswer = async (input: HandleAnswerInput): Promise<QuestionnaireResponse> => {
    if (tokenfulZambdaClient == null) throw new Error('error searching, api client is undefined');
    return await api.aIInterviewHandleAnswer(input, tokenfulZambdaClient);
  };

  const setDefaultPaymentMethod = async (input: PaymentMethodSetDefaultParameters): Promise<unknown> => {
    if (oystehrApiClient == null) throw new Error('error setting default payment method, api client is undefined');
    return await oystehrApiClient.setDefaultPaymentMethod(input);
  };

  const getAnswerOptions = async (input: GetAnswerOptionsRequest): Promise<QuestionnaireItemAnswerOption[]> => {
    if (oystehrApiClient == null) throw new Error('error fetching answer options, api client is undefined');
    if (!input.answerSource) throw new Error('missing answerSource for getAnswerOptions');

    const zambdaId = input.answerSource.zambdaId;

    switch (zambdaId) {
      case 'get-answer-options':
        return await oystehrApiClient.getAnswerOptions(input);
      case 'get-all-insurance-payers':
        return await oystehrApiClient.getAllInsuranceOptions(input);
      case 'get-patient-insurance-payers':
        return await oystehrApiClient.getPatientInsuranceOptions(input);
      default:
        throw new Error(`Unknown zambdaId "${zambdaId}" for getAnswerOptions`);
    }
  };

  const createZ3Object = async (input: {
    appointmentID: string;
    fileType: string;
    fileFormat: string;
    file: File;
  }): Promise<any> => {
    if (tokenlessZambdaClient == null) throw new Error('error searching, api client is undefined');
    const { appointmentID, fileType, fileFormat, file } = input;
    return await api.createZ3Object(appointmentID, fileType, fileFormat, tokenlessZambdaClient, file);
  };

  const getInsuranceCardSuggestions = async (
    input: CardSuggestionsInput
  ): Promise<GetInsuranceCardSuggestionsResponse> => {
    if (tokenlessZambdaClient == null) throw new Error('error fetching suggestions, api client is undefined');
    const { cardSlot, ...zambdaInput } = input;
    const generation = bumpInsuranceCardRequestGeneration(input.appointmentID, cardSlot);
    const response = await api.getInsuranceCardSuggestions(zambdaInput, tokenlessZambdaClient);
    if (!isCurrentInsuranceCardRequest(input.appointmentID, cardSlot, generation)) {
      // the image was cleared or replaced while OCR was running: its result must not be shown
      return response;
    }
    const ordinal = insuranceOrdinalForCardSlot(cardSlot);
    const face = insuranceFaceForCardSlot(cardSlot);
    // Both faces are kept inside the observed cache entry (see InsuranceCardSuggestionsCacheEntry)
    // so uploading one face never wipes the other's suggestions. The functional update reads the
    // entry at write time, so two uploads resolving close together can't clobber each other.
    queryClient.setQueryData<InsuranceCardSuggestionsCacheEntry>(
      ['insurance-card-suggestions', input.appointmentID, ordinal],
      (existing) => addFaceToInsuranceCardSuggestions(existing, face, response)
    );
    return response;
  };

  const clearInsuranceCardSuggestions = ({
    appointmentID,
    cardSlot,
  }: Pick<CardSuggestionsInput, 'appointmentID' | 'cardSlot'>): void => {
    bumpInsuranceCardRequestGeneration(appointmentID, cardSlot);
    queryClient.setQueryData<InsuranceCardSuggestionsCacheEntry | undefined>(
      ['insurance-card-suggestions', appointmentID, insuranceOrdinalForCardSlot(cardSlot)],
      (existing) => removeFaceFromInsuranceCardSuggestions(existing, insuranceFaceForCardSlot(cardSlot))
    );
  };

  const getPhotoIdSuggestions = async (input: CardSuggestionsInput): Promise<GetPhotoIdSuggestionsResponse> => {
    if (tokenlessZambdaClient == null) throw new Error('error fetching suggestions, api client is undefined');
    const { cardSlot: _cardSlot, ...zambdaInput } = input;
    const response = await api.getPhotoIdSuggestions(zambdaInput, tokenlessZambdaClient);
    queryClient.setQueryData(['photo-id-suggestions', input.appointmentID], response);
    return response;
  };

  return {
    handleSearchPlaces,
    createZ3Object,
    getInsuranceCardSuggestions,
    clearInsuranceCardSuggestions,
    getPhotoIdSuggestions,
    aIInterviewStart,
    aIInterviewHandleAnswer,
    setDefaultPaymentMethod,
    getAnswerOptions,
  };
};
