import Oystehr from '@oystehr/sdk';
import { z3ForUrl } from 'utils/lib/helpers/presigned-file-url/helpers';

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
  const { z3, object } = z3ForUrl(baseFileUrl, token);

  try {
    await z3.deleteObject(object);
  } catch (error) {
    // Callers tell a missing file from a refused delete by the HTTP status. A failure that carries none is not
    // Z3's answer to the delete, and it fails as itself.
    if (!(error instanceof Oystehr.OystehrSdkError) || error.statusCode === undefined) throw error;
    throw new Z3Error(`Delete request was not OK: ${error.statusCode} ${error.message}`, error.statusCode);
  }
}
