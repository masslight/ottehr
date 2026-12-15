/**
 * When this env var is 'true', create-appointment does not tag new appointments for the
 * appointment-chart-data-prefilling subscription. Only the zambda integration suite sets it
 * (in-process, see integration-global-setup): the subscription is deployed in the shared test
 * project and would otherwise write to test appointments asynchronously, racing assertions and
 * cleanup and leaving untagged resources behind. Deployed zambdas never set it.
 */
export const SKIP_APPOINTMENT_PREPROCESSING_ENV = 'SKIP_APPOINTMENT_PREPROCESSING';
