import { z3ForUrl } from 'utils/lib/helpers/presigned-file-url/helpers';
import { wasRefused, watchResponseStatus } from './response-status';

export async function createPresignedUrl(
  token: string,
  baseUploadURL: string,
  action: 'upload' | 'download'
): Promise<string> {
  const { z3, object } = z3ForUrl(baseUploadURL, token);
  try {
    const { signedUrl } = await z3.getPresignedUrl({ ...object, action });
    return signedUrl;
  } catch (error) {
    console.log(error);
    throw new Error(`Failed to get presigned url: ${error instanceof Error ? error.message : error}`);
  }
}

export class Z3Error extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = 'Z3Error';
  }
}

export async function deleteZ3Object(baseFileUrl: string, token: string): Promise<void> {
  // The HTTP status is what callers tell a missing file from a refused delete by, so it is read from the response.
  const responses = watchResponseStatus();
  const { z3, object } = z3ForUrl(baseFileUrl, token, responses.fetch);

  try {
    await z3.deleteObject(object);
  } catch (error) {
    const status = responses.status();
    // Otherwise the failure is not Z3's answer to the delete, and it fails as itself.
    if (!wasRefused(status)) throw error;
    throw new Z3Error(`Delete request was not OK: ${status} ${error instanceof Error ? error.message : error}`, status);
  }
}
