import { UpdateErxPrescriptionInput, UpdateErxPrescriptionInputSchema } from 'utils/lib/types/api/erx.types';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';

export function validateRequestParameters(
  input: ZambdaInput
): UpdateErxPrescriptionInput & Pick<ZambdaInput, 'secrets'> {
  return validateWithSchema(UpdateErxPrescriptionInputSchema, input);
}
