import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../config/app.config';

export class ZenithError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'http' | 'network' | 'invalid_response',
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ZenithError';
  }
}

export interface ZenithTextResult {
  text: string;
}

/** Thin client over Zenith's one-shot endpoints. Prompts and keys are never logged. */
@Injectable()
export class ZenithClient {
  private readonly logger = new Logger(ZenithClient.name);

  /**
   * Applies `instruction` to `text` via POST /transform-text/ (draft, summarize, rewrite, extract...).
   * `userId` is only used for the usage record.
   */
  async transformText(
    userId: string,
    text: string,
    instruction: string,
  ): Promise<ZenithTextResult> {
    const body = await this.post(userId, '/transform-text/', {
      text,
      prompt: instruction,
    });
    if (typeof body.error === 'string') {
      throw new ZenithError('Zenith could not process the text', 'http', 502);
    }
    if (typeof body.transformed_text !== 'string') {
      throw new ZenithError('Unexpected Zenith response', 'invalid_response');
    }
    return { text: body.transformed_text };
  }

  private async post(
    userId: string,
    endpoint: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const { baseUrl, apiKey, timeoutMs } = AppConfig.zenith;
    const startedAt = Date.now();
    let ok = false;
    try {
      const response = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { 'X-Zenit-Key': apiKey } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new ZenithError(
          `Zenith responded ${response.status}`,
          'http',
          response.status,
        );
      }
      const json: unknown = await response.json();
      if (typeof json !== 'object' || json === null) {
        throw new ZenithError('Unexpected Zenith response', 'invalid_response');
      }
      ok = true;
      return json as Record<string, unknown>;
    } catch (error) {
      throw this.toZenithError(error);
    } finally {
      this.recordUsage(userId, endpoint, Date.now() - startedAt, ok);
    }
  }

  private toZenithError(error: unknown): ZenithError {
    if (error instanceof ZenithError) return error;
    if (error instanceof Error && error.name === 'TimeoutError') {
      return new ZenithError('Zenith request timed out', 'timeout');
    }
    if (error instanceof SyntaxError) {
      return new ZenithError('Unexpected Zenith response', 'invalid_response');
    }
    return new ZenithError('Zenith is unreachable', 'network');
  }

  /** Usage record hook: structured log only; swap for a metering sink if billing needs it. */
  private recordUsage(
    userId: string,
    endpoint: string,
    durationMs: number,
    ok: boolean,
  ): void {
    this.logger.log(
      JSON.stringify({
        event: 'zenith_call',
        userId,
        endpoint,
        durationMs,
        ok,
      }),
    );
  }
}
