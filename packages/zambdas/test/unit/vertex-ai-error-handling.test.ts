import { APIGatewayProxyResult } from 'aws-lambda';
import { Secrets, SecretsKeys } from 'utils/lib/secrets';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { invokeChatbotVertexAI } from '../../src/shared/ai';
import { lambdaResponse } from '../../src/shared/lambda';
import { wrapHandler } from '../../src/shared/sentry';
import { ZambdaInput } from '../../src/shared/types/common';

const captureException = vi.fn();
vi.mock('@sentry/node-core/light', () => ({
  captureException: (...args: unknown[]) => captureException(...args),
  captureMessage: vi.fn(),
  init: vi.fn(),
  isInitialized: vi.fn(() => true),
  setTag: vi.fn(),
  setTags: vi.fn(),
  setContext: vi.fn(),
  flush: vi.fn(async () => true),
  withIsolationScope: (cb: () => unknown) => cb(),
  continueTrace: (_traceHeaders: unknown, cb: () => unknown) => cb(),
  startSpan: (_options: unknown, cb: () => unknown) => cb(),
}));

const secrets: Secrets = {
  [SecretsKeys.GOOGLE_CLOUD_PROJECT_ID]: 'test-project',
  [SecretsKeys.GOOGLE_CLOUD_API_KEY]: 'test-key',
  [SecretsKeys.ENVIRONMENT]: 'local',
  [SecretsKeys.PROJECT_ID]: 'test-project-id',
};

// sendErrors drops events on 'local', so a deployed environment is what proves reporting still happens.
const deployedSecrets: Secrets = { ...secrets, [SecretsKeys.ENVIRONMENT]: 'development' };

const responseOf = (
  status: number,
  body: unknown
): { ok: boolean; status: number; statusText: string; text: () => Promise<string> } => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: status === 400 ? 'Bad Request' : status === 429 ? 'Too Many Requests' : 'OK',
  text: async () => JSON.stringify(body),
});

const respondWith = (status: number, body: unknown): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => responseOf(status, body))
  );
};

const respondAfter = (...script: [delayMs: number, status: number, body: unknown][]): void => {
  let call = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const [delay, status, body] = script[Math.min(call++, script.length - 1)];
      await new Promise((resolve) => setTimeout(resolve, delay));
      return responseOf(status, body);
    })
  );
};

const unhandledDuring = async (scenario: () => Promise<void>): Promise<unknown[]> => {
  const seen: unknown[] = [];
  const record = (reason: unknown): void => void seen.push(reason);
  const vitestListeners = process.listeners('unhandledRejection');
  vitestListeners.forEach((listener) => process.off('unhandledRejection', listener));
  process.on('unhandledRejection', record);
  try {
    await scenario();
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 10));
    vi.useFakeTimers();
  } finally {
    process.off('unhandledRejection', record);
    vitestListeners.forEach((listener) => process.on('unhandledRejection', listener));
  }
  return seen;
};

const respondInSequence = (...responses: [number, unknown][]): void => {
  let attempt = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const [status, body] = responses[Math.min(attempt++, responses.length - 1)];
      return responseOf(status, body);
    })
  );
};

beforeEach(() => {
  captureException.mockClear();
  vi.useFakeTimers(); // the retry ladder sleeps up to ~6s between attempts
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Drive the call and the retry ladder's timers together. The outcome is captured as a value before the
// timers run, so a rejection is never briefly unhandled — vitest reports those as errors.
const invoke = async (): Promise<string> => {
  const outcome = invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature').then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  );
  await vi.advanceTimersByTimeAsync(10_000);
  const result = await outcome;
  if (!result.ok) throw result.error;
  return result.value;
};

const settleDelay = async (): Promise<number> => {
  const start = Date.now();
  let elapsed = -1;
  const record = (): void => {
    if (elapsed < 0) elapsed = Date.now() - start;
  };
  const outcome = invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature').then(record, record);
  await vi.advanceTimersByTimeAsync(10_000);
  await outcome;
  return elapsed;
};

// The same call as `invoke`, but through the wrapper every zambda is deployed behind — so the assertions
// below are about what Sentry actually receives in production, not about a hand-rolled catch block.
const invokeThroughHandler = async (): Promise<APIGatewayProxyResult> => {
  const handler = wrapHandler('test-ai-zambda', async (input: ZambdaInput) => {
    const text = await invokeChatbotVertexAI([{ text: 'hello' }], input.secrets, 'test-feature');
    return lambdaResponse(200, { text });
  }) as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

  // The handler swallows the throw into a 500, so nothing here is ever an unhandled rejection.
  const outcome = handler({ headers: null, body: null, secrets: deployedSecrets });
  await vi.advanceTimersByTimeAsync(10_000);
  return outcome;
};

describe('invokeChatbotVertexAI error handling', () => {
  test('a 400 surfaces the status and Vertex message instead of a TypeError', async () => {
    respondWith(400, {
      error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' },
    });

    await expect(invoke()).rejects.toThrow(/Vertex AI request failed: 400 Bad Request.*INVALID_ARGUMENT/s);
    await expect(invoke()).rejects.not.toThrow(/after \d+ attempts/);
  });

  test('a non-retryable failure is not retried', async () => {
    respondWith(400, { error: { code: 400 } });

    await expect(invoke()).rejects.toThrow(/Vertex AI request failed/);
    // Resending a multi-megabyte inline audio payload two more times can only fail the same way.
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });

  test('a non-retryable failure surfaces at once, not after the backoff sleeps', async () => {
    respondWith(400, { error: { code: 400, status: 'INVALID_ARGUMENT' } });

    expect(await settleDelay()).toBe(0);
  });

  test('a 200 with no candidate text reports the reason, not the body', async () => {
    // Partial transcript in a sibling part here: the error reaches logs and Sentry, so it must carry none.
    respondWith(200, {
      candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ inlineData: 'patient reports chest pain' }] } }],
      usageMetadata: { totalTokenCount: 8192 },
    });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI returned no text.*MAX_TOKENS/s);
    expect(error?.message).toMatch(/8192/);
    expect(error?.message).not.toContain('chest pain');
  });

  test('a successful response body is not logged verbatim', async () => {
    // The transcript is PHI; only its size belongs in CloudWatch.
    respondWith(200, { candidates: [{ content: { parts: [{ text: 'patient reports chest pain' }] } }] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await expect(invoke()).resolves.toBe('patient reports chest pain');
    expect(log).toHaveBeenCalled();
    for (const call of log.mock.calls) {
      expect(call.map(String).join(' ')).not.toContain('chest pain');
    }

    log.mockRestore();
  });

  test('a 200 that is not JSON is reported as such', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => '<html>502 Bad Gateway</html>' }))
    );

    await expect(invoke()).rejects.toThrow(/Vertex AI returned a non-JSON body.*502 Bad Gateway/s);
  });

  test('a 429 that a retry recovers from is not reported to Sentry', async () => {
    // The production sequence: attempt 0 is shed by Vertex's shared quota, the next attempt succeeds and the
    // caller never sees a failure. Reporting the shed attempt raised an alert for a self-healed retry.
    respondInSequence(
      [
        429,
        { error: { code: 429, message: 'Resource exhausted. Please try again later.', status: 'RESOURCE_EXHAUSTED' } },
      ],
      [200, { candidates: [{ content: { parts: [{ text: 'the transcript' }] } }] }]
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(invoke()).resolves.toBe('the transcript');
    expect(captureException).not.toHaveBeenCalled();
    // Still in the log, so the retry is visible when reading a slow invocation's trace.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Vertex AI attempt failed'), expect.anything());

    warn.mockRestore();
  });

  test('exhausting the retry ladder reports the statuses, not a bare AggregateError', async () => {
    respondWith(503, { error: { code: 503, message: 'The service is currently unavailable.' } });

    // Promise.any rejects with `AggregateError: All promises were rejected`, hiding status and message.
    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI request failed after 3 attempts/);
    expect(error?.message).toMatch(/503.*currently unavailable/s);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    // One failure, one Sentry event. Each attempt used to report itself, so a single exhausted ladder
    // raised three — before the handler's topLevelCatch reported the thrown error as a fourth.
    expect(captureException).not.toHaveBeenCalled();
  });

  test('an exhausted retry ladder still reaches Sentry — exactly once — through the handler', async () => {
    // The counterpart to the two assertions above: dropping captureException from the attempt only holds up
    // if the failure a caller actually sees is still reported. It is, by the handler, once per invocation.
    respondWith(503, { error: { code: 503, message: 'The service is currently unavailable.' } });

    const response = await invokeThroughHandler();

    expect(response.statusCode).toBe(500);
    expect(captureException).toHaveBeenCalledOnce();
    const reported = captureException.mock.calls[0][0] as Error;
    expect(reported.message).toMatch(/Vertex AI request failed after 3 attempts/);
    expect(reported.message).toMatch(/503.*currently unavailable/s);
  });

  test('a non-retryable failure reaches Sentry once, on its only attempt', async () => {
    // With no retry there is no second attempt to report the error later, so this is the case where moving
    // reporting to the handler could plausibly have lost the event altogether.
    respondWith(400, {
      error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' },
    });

    const response = await invokeThroughHandler();

    expect(response.statusCode).toBe(500);
    expect(captureException).toHaveBeenCalledOnce();
    expect((captureException.mock.calls[0][0] as Error).message).toMatch(
      /Vertex AI request failed: 400 Bad Request.*INVALID_ARGUMENT/s
    );
  });

  test('a success reports nothing at all', async () => {
    // Guards the other direction: a handler that reported on the happy path would satisfy every assertion
    // above while re-creating the alert noise this change removed.
    respondWith(200, { candidates: [{ content: { parts: [{ text: 'the transcript' }] } }] });

    const response = await invokeThroughHandler();

    expect(response.statusCode).toBe(200);
    expect(captureException).not.toHaveBeenCalled();
  });

  test('a successful response returns the candidate text', async () => {
    respondWith(200, { candidates: [{ content: { parts: [{ text: 'the transcript' }] } }] });

    await expect(invoke()).resolves.toBe('the transcript');
    // The secrets above are placeholders, but they only mean anything if they reach the request — without
    // this, a regression dropping the project or key from the URL passes every test here.
    const url = String(vi.mocked(globalThis.fetch).mock.calls[0][0]);
    expect(url).toContain('/projects/test-project/');
    expect(url).toContain('key=test-key');
  });
});

describe('invokeChatbotVertexAI empty-output retries', () => {
  const EMPTY_200 = {
    usageMetadata: { promptTokenCount: 1525, totalTokenCount: 1798, thoughtsTokenCount: 273 },
  };
  const TEXT_200 = { candidates: [{ content: { parts: [{ text: 'the summary' }] } }] };

  test('a valid 200 wins on the first attempt, with no further request', async () => {
    respondWith(200, TEXT_200);

    await expect(invoke()).resolves.toBe('the summary');
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });

  test('an empty 200 is retried, and the next attempt wins', async () => {
    respondInSequence([200, EMPTY_200], [200, TEXT_200]);

    await expect(invoke()).resolves.toBe('the summary');
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  test('an empty 200 fails as a diagnosable error, not a TypeError', async () => {
    respondWith(200, EMPTY_200);

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error).not.toBeInstanceOf(TypeError);
    expect(error?.message).toMatch(/Vertex AI returned no text/);
    expect(error?.message).toMatch(/thoughtsTokenCount/);
  });

  test('a ladder of empty 200s is exhausted rather than resolved with an empty result', async () => {
    respondWith(200, EMPTY_200);

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI request failed after 3 attempts/);
    expect(error?.message).toMatch(/Vertex AI returned no text/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  test.each([
    ['no candidates property', EMPTY_200],
    ['an empty candidates array', { candidates: [] }],
    ['an empty first candidate', { candidates: [{}] }],
    ['no content', { candidates: [{ finishReason: 'MAX_TOKENS' }] }],
    ['no parts', { candidates: [{ content: {} }] }],
    ['an empty parts array', { candidates: [{ content: { parts: [] } }] }],
    ['a part with no text', { candidates: [{ content: { parts: [{ inlineData: 'x' }] } }] }],
    ['empty text', { candidates: [{ content: { parts: [{ text: '' }] } }] }],
    ['whitespace-only text', { candidates: [{ content: { parts: [{ text: '\n  \t' }] } }] }],
  ])('a 200 with %s stays retryable', async (_name, body) => {
    respondInSequence([200, body], [200, TEXT_200]);

    await expect(invoke()).resolves.toBe('the summary');
  });

  test('a whitespace-only ladder fails rather than returning blank text', async () => {
    respondWith(200, { candidates: [{ content: { parts: [{ text: '\n' }] } }] });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI returned no text/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  test('a candidate-less body reports the metadata that names the cause', async () => {
    respondWith(200, {
      usageMetadata: { promptTokenCount: 1525, totalTokenCount: 1798, thoughtsTokenCount: 273 },
      modelVersion: 'gemini-3.1-flash-lite',
      responseId: 'ddf9bee1-21ef',
    });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/thoughtsTokenCount/);
    expect(error?.message).toMatch(/gemini-3\.1-flash-lite/);
    expect(error?.message).toMatch(/ddf9bee1-21ef/);
  });

  test('a candidate carrying content is never quoted', async () => {
    respondWith(200, {
      candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ inlineData: 'patient reports chest pain' }] } }],
    });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/MAX_TOKENS/);
    expect(error?.message).not.toContain('chest pain');
  });

  test('the reason is capped, so a 200 that echoes the request cannot dump it', async () => {
    respondWith(200, { echoedRequest: 'A'.repeat(20_000) });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI returned no text/);
    expect(error?.message.length).toBeLessThan(3500);
  });

  test.each([['SAFETY'], ['RECITATION'], ['PROHIBITED_CONTENT'], ['BLOCKLIST'], ['SPII']])(
    'a %s verdict is not retried',
    async (finishReason) => {
      respondInSequence([200, { candidates: [{ finishReason }] }], [200, TEXT_200]);

      const error = await invoke().then(
        () => null,
        (error: Error) => error
      );
      expect(error?.message).toMatch(new RegExp(`Vertex AI returned no text.*${finishReason}`, 's'));
      expect(error?.message).not.toMatch(/after \d+ attempts/);
      expect(globalThis.fetch).toHaveBeenCalledOnce();
    }
  );

  test('a prompt-level block is not retried either', async () => {
    respondInSequence(
      [200, { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: { promptTokenCount: 1525 } }],
      [200, TEXT_200]
    );

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI returned no text.*PROHIBITED_CONTENT/s);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
  });

  test('a policy verdict surfaces at once, not after the backoff sleeps', async () => {
    respondWith(200, { candidates: [{ finishReason: 'SAFETY' }] });

    expect(await settleDelay()).toBe(0);
  });

  test('a later candidate with text is never quoted either', async () => {
    respondWith(200, {
      candidates: [{ finishReason: 'SAFETY' }, { content: { parts: [{ text: 'patient reports chest pain' }] } }],
      usageMetadata: { totalTokenCount: 1798 },
    });

    const error = await invoke().then(
      () => null,
      (error: Error) => error
    );
    expect(error?.message).toMatch(/Vertex AI returned no text/);
    expect(error?.message).toMatch(/SAFETY/);
    expect(error?.message).not.toContain('chest pain');
  });
});

describe('invokeChatbotVertexAI promise lifecycle', () => {
  const TEXT_200 = { candidates: [{ content: { parts: [{ text: 'the transcript' }] } }] };
  const EMPTY_200 = { usageMetadata: { totalTokenCount: 1798, thoughtsTokenCount: 273 } };

  const start = (): Promise<string> =>
    invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature').then(
      (value) => `resolved: ${value}`,
      (error: Error) => `rejected: ${error.message}`
    );

  const settle = async (): Promise<string> => {
    const outcome = start();
    await vi.advanceTimersByTimeAsync(30_000);
    return outcome;
  };

  test('the watch detects an unhandled rejection, so the assertions below are not vacuous', async () => {
    const seen = await unhandledDuring(async () => {
      void Promise.reject(new Error('deliberately unhandled'));
    });

    expect(seen).toHaveLength(1);
    expect((seen[0] as Error).message).toBe('deliberately unhandled');
  });

  test('a valid response wins and the later attempts are superseded', async () => {
    respondWith(200, TEXT_200);
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      outcome = await settle();
    });

    expect(outcome).toBe('resolved: the transcript');
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(seen).toEqual([]);
  });

  test('an empty 200 rejects its attempt and the next one wins', async () => {
    respondInSequence([200, EMPTY_200], [200, TEXT_200]);
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      outcome = await settle();
    });

    expect(outcome).toBe('resolved: the transcript');
    expect(seen).toEqual([]);
  });

  test('a terminal status settles at once, and its superseded attempts stay handled', async () => {
    respondAfter([0, 403, { error: { code: 403, status: 'PERMISSION_DENIED' } }]);
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      const pending = start();
      await vi.advanceTimersByTimeAsync(100);
      outcome = await pending;
      expect(vi.getTimerCount()).toBe(2);
    });

    expect(outcome).toMatch(/^rejected: Vertex AI request failed: 403 .*PERMISSION_DENIED/s);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(seen).toEqual([]);
  });

  test('a policy verdict on a 200 settles at once, and its superseded attempts stay handled', async () => {
    respondAfter([0, 200, { candidates: [{ finishReason: 'SAFETY' }] }]);
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      const pending = start();
      await vi.advanceTimersByTimeAsync(100);
      outcome = await pending;
      expect(vi.getTimerCount()).toBe(2);
    });

    expect(outcome).toMatch(/^rejected: Vertex AI returned no text.*SAFETY/s);
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(seen).toEqual([]);
  });

  test('an exhausted ladder handles its AggregateError, leaving terminalFailure pending forever', async () => {
    respondWith(503, { error: { code: 503, message: 'The service is currently unavailable.' } });
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      outcome = await settle();
    });

    expect(outcome).toMatch(/^rejected: Vertex AI request failed after 3 attempts/);
    expect(outcome).toMatch(/503.*currently unavailable/s);
    expect(seen).toEqual([]);
  });

  test('a terminal failure arriving after a success cannot disturb the settled result', async () => {
    respondAfter([4000, 200, TEXT_200], [2000, 400, { error: { code: 400, status: 'INVALID_ARGUMENT' } }]);
    let outcome = '';

    const seen = await unhandledDuring(async () => {
      outcome = await settle();
    });

    expect(outcome).toBe('resolved: the transcript');
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([]);
  });

  test('backoff timers outlive the settle but do no observable work when they fire', async () => {
    respondAfter([0, 401, { error: { code: 401, status: 'UNAUTHENTICATED' } }]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const pending = start();
    await vi.advanceTimersByTimeAsync(100);
    await pending;

    expect(vi.getTimerCount()).toBe(2);
    const callsAtSettle = { fetch: vi.mocked(globalThis.fetch).mock.calls.length, warn: warn.mock.calls.length };

    await vi.advanceTimersByTimeAsync(30_000);

    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(callsAtSettle.fetch);
    expect(warn.mock.calls.length).toBe(callsAtSettle.warn);
    expect(log).not.toHaveBeenCalled();

    warn.mockRestore();
    log.mockRestore();
  });
});

describe('procedure recommendations use sequential Vertex retries', () => {
  const invokeSequentially = (): Promise<string> =>
    invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature', undefined, undefined, {
      retryMode: 'sequential',
    });

  test('keeps one slow successful generation in flight beyond both previous hedge delays', async () => {
    let finish!: (value: ReturnType<typeof responseOf>) => void;
    const fetch = vi.fn(
      () =>
        new Promise<ReturnType<typeof responseOf>>((resolve) => {
          finish = resolve;
        })
    );
    vi.stubGlobal('fetch', fetch);
    const pending = invokeSequentially();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    finish(responseOf(200, { candidates: [{ content: { parts: [{ text: 'result' }] } }] }));
    await expect(pending).resolves.toBe('result');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('retries only after a transient failure and stops at the first success', async () => {
    respondInSequence([429, { error: 'busy' }], [200, { candidates: [{ content: { parts: [{ text: 'result' }] } }] }]);
    const pending = invokeSequentially();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe('result');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('does not retry a terminal HTTP error', async () => {
    respondWith(400, { error: 'invalid' });
    const pending = invokeSequentially().catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toBeInstanceOf(Error);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('sequential Vertex attempts with a timeout', () => {
  const TEXT_200 = { candidates: [{ content: { parts: [{ text: 'result' }] } }] };
  const invokeWithTimeout = (attemptTimeoutMs: number): Promise<string> =>
    invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature', undefined, undefined, {
      retryMode: 'sequential',
      attemptTimeoutMs,
    });

  const hangThenAnswer = (): ReturnType<typeof vi.fn> => {
    let call = 0;
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (call++ > 0) return responseOf(200, TEXT_200);
      return new Promise<never>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  test('aborts a hung attempt at the timeout and retries', async () => {
    const fetch = hangThenAnswer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pending = invokeWithTimeout(60_000);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toBe('result');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      'Vertex AI attempt failed:',
      expect.objectContaining({ message: 'Vertex AI attempt timed out after 60000 ms' })
    );
    warn.mockRestore();
  });

  test('names the timeout when every attempt hangs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<never>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          })
      )
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pending = invokeWithTimeout(1_000).catch((error: Error) => error);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(((await pending) as Error).message).toMatch(
      /failed after 3 attempts: Vertex AI attempt timed out after 1000 ms; .*timed out/
    );
    vi.mocked(console.warn).mockRestore();
  });

  test('does not abort a slow attempt without a timeout', async () => {
    const fetch = hangThenAnswer();
    const pending = invokeChatbotVertexAI([{ text: 'hello' }], secrets, 'test-feature', undefined, undefined, {
      retryMode: 'sequential',
    });
    void pending.catch(() => undefined);

    await vi.advanceTimersByTimeAsync(600_000);

    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
