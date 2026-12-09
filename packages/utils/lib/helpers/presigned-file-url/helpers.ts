import Oystehr, { Z3GetPresignedUrlParams } from '@oystehr/sdk';
import { DiagnosticReport, DocumentReference } from 'fhir/r4b';
import retry from 'retry';
import { MIME_TYPES } from '../../utils/file';

const Z3_API_HOST = 'project-api.zapehr.com';
const Z3_PATH = /^\/v1\/z3\/[^/]+\/[^/]/;
const ENCODED_PATH_SEPARATOR = /%2e|%2f|%5c/i;

export function assertZ3Url(url: string): string {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid file URL');
  }

  const isZ3Host = parsed.hostname === Z3_API_HOST || parsed.hostname.endsWith(`.${Z3_API_HOST}`);

  if (
    parsed.protocol !== 'https:' ||
    !isZ3Host ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    !Z3_PATH.test(parsed.pathname) ||
    ENCODED_PATH_SEPARATOR.test(parsed.pathname)
  ) {
    throw new Error('Invalid file URL');
  }

  return parsed.href;
}

export interface Z3Object {
  bucketName: string;
  'objectPath+': string;
}

/**
 * The object a Z3 URL names, as the SDK's Z3 calls take it, and the project API that serves the URL. The object
 * path stays as the URL writes it, percent-encoding included: the SDK puts it in the request path unchanged.
 */
export function parseZ3Url(url: string): { projectApiUrl: string; object: Z3Object } {
  const parsed = new URL(assertZ3Url(url));
  const [bucket, ...objectPath] = parsed.pathname.split('/').slice(3);
  let bucketName: string;
  try {
    // The SDK encodes the bucket name itself.
    bucketName = decodeURIComponent(bucket);
  } catch {
    throw new Error('Invalid file URL');
  }
  return { projectApiUrl: `${parsed.origin}/v1`, object: { bucketName, 'objectPath+': objectPath.join('/') } };
}

/**
 * The SDK's Z3 service for the object a Z3 URL names, acting with the given token. For code that holds a file's
 * URL and a token rather than an Oystehr client. The token only goes to the project API of the URL, which
 * assertZ3Url has checked is Oystehr's.
 *
 * `fetchRequest` replaces how each request is sent, to pass an abort signal or to see the response.
 */
export function z3ForUrl(
  url: string,
  accessToken: string,
  fetchRequest?: (request: Request) => Promise<Response>
): { z3: Oystehr['z3']; object: Z3Object } {
  const { projectApiUrl, object } = parseZ3Url(url);
  const oystehr = new Oystehr({ accessToken, projectApiUrl, ...(fetchRequest && { fetch: fetchRequest }) });
  return { z3: oystehr.z3, object };
}

export async function getPresignedURL(
  url: string,
  oystehrToken: string,
  action: Z3GetPresignedUrlParams['action'] = 'download',
  signal?: AbortSignal
): Promise<string> {
  console.log('getting presigned url');

  // The signal also governs reading the response, as it does for a fetch it is passed to.
  const { z3, object } = z3ForUrl(url, oystehrToken, signal && ((request) => fetch(request, { signal })));

  try {
    const { signedUrl } = await z3.getPresignedUrl({ ...object, action });
    return signedUrl;
  } catch {
    // An aborted request fails as the abort it is, which is what its caller is waiting for.
    if (signal?.aborted) throw signal.reason;
    throw new Error(`Failed to fetch presigned URL for ${url}`);
  }
}

/**
 * PUTs a file to a presigned Z3 upload URL, from a zambda or the browser. A network failure is retried
 * with backoff; a response storage refuses is not.
 */
export async function uploadObjectToZ3(
  file: Uint8Array | Blob,
  presignedUploadUrl: string,
  mimeType: string = MIME_TYPES.PDF
): Promise<void> {
  const operation = retry.operation({
    retries: 3,
    factor: 2,
    minTimeout: 2000,
    maxTimeout: 10000,
    randomize: true,
  });

  return new Promise((resolve, reject) => {
    operation.attempt(async (currentAttempt) => {
      try {
        console.log(`uploadObjectToZ3: Attempt ${currentAttempt}/4`);

        const uploadRequest = await fetch(presignedUploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
          },
          body: file,
        });

        if (!uploadRequest.ok) {
          const error = new Error(`Upload request was not OK: ${uploadRequest.status} ${uploadRequest.statusText}`);
          console.error(`uploadObjectToZ3: HTTP error ${uploadRequest.status}, not retrying`);
          reject(error);
          return;
        }

        console.log(`uploadObjectToZ3: Successfully uploaded on attempt ${currentAttempt}`);
        resolve();
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.info(`uploadObjectToZ3: Network error on attempt ${currentAttempt}:`, errorMessage);

        const errorObj = error instanceof Error ? error : new Error(String(error));

        if (!operation.retry(errorObj)) {
          console.error(`uploadObjectToZ3: All ${currentAttempt} attempts failed with network errors`);
          reject(operation.mainError());
        }
      }
    });
  });
}

export const fetchDocumentReferencesForDiagnosticReports = async (
  oystehr: Oystehr,
  diagnosticReports: DiagnosticReport[]
): Promise<DocumentReference[]> => {
  const reportIds = diagnosticReports.map((report) => report.id).filter(Boolean);

  if (!reportIds.length) {
    return [];
  }

  const documentReferencesResponse = await oystehr.fhir.search<DocumentReference>({
    resourceType: 'DocumentReference',
    params: [
      {
        name: 'related',
        value: reportIds.map((id) => `DiagnosticReport/${id}`).join(','),
      },
      {
        name: 'status',
        value: 'current',
      },
    ],
  });

  return documentReferencesResponse.unbundle();
};
