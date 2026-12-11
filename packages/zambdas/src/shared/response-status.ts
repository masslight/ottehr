export interface ResponseStatusWatch {
  /** For an SDK client's `fetch` option: sends the request as usual and remembers how it was answered. */
  fetch: (request: Request) => Promise<Response>;
  /** The HTTP status of the answer to the last request sent, or undefined when it got no answer. */
  status: () => number | undefined;
}

/**
 * Lets code that calls Oystehr through the SDK tell how a failed request was answered. The code on the SDK's error is
 * the response body's own when it has one, and a request that got no answer at all fails with the same kind of error.
 */
export function watchResponseStatus(): ResponseStatusWatch {
  let status: number | undefined;
  return {
    fetch: async (request) => {
      // The SDK retries; an earlier attempt's answer must not stand in for an attempt that got none.
      status = undefined;
      const response = await fetch(request);
      status = response.status;
      return response;
    },
    status: () => status,
  };
}

/** Whether a failed request was refused by the API it was sent to, as opposed to never answered or failing later. */
export function wasRefused(status: number | undefined): status is number {
  return status !== undefined && (status < 200 || status >= 300);
}
