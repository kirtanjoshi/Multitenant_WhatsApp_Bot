import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppConfig } from '../../config/app.config';

export interface ContextTokenPayload {
  userId: string;
  correlationId: string;
  exp: number;
}

/**
 * Issues and verifies short-lived HMAC-SHA256 signed context tokens.
 * Workflows after /internal/gate must present this token so userId is never
 * taken from untrusted message bodies or model output.
 */
@Injectable()
export class ContextTokenService {
  issue(
    userId: string,
    correlationId: string,
    ttlSeconds = AppConfig.controlPlane.contextTokenTtlSeconds,
  ): string {
    const payload: ContextTokenPayload = {
      userId,
      correlationId,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const sig = this.sign(encoded);
    return `${encoded}.${sig}`;
  }

  verify(token: string | undefined): ContextTokenPayload {
    if (!token || typeof token !== 'string') {
      throw new UnauthorizedException('Missing context token');
    }
    const dot = token.indexOf('.');
    if (dot <= 0 || dot === token.length - 1) {
      throw new UnauthorizedException('Malformed context token');
    }
    const encoded = token.slice(0, dot);
    const givenSig = Buffer.from(token.slice(dot + 1), 'utf8');
    const expectedSig = Buffer.from(this.sign(encoded), 'utf8');
    if (
      givenSig.length !== expectedSig.length ||
      !timingSafeEqual(givenSig, expectedSig)
    ) {
      throw new UnauthorizedException('Invalid context token signature');
    }
    let payload: ContextTokenPayload;
    try {
      payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as ContextTokenPayload;
    } catch {
      throw new UnauthorizedException('Invalid context token payload');
    }
    if (
      !payload.userId ||
      !payload.correlationId ||
      typeof payload.exp !== 'number' ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      throw new UnauthorizedException('Expired or incomplete context token');
    }
    return payload;
  }

  private sign(encodedPayload: string): string {
    return createHmac('sha256', AppConfig.controlPlane.contextTokenSecret)
      .update(encodedPayload)
      .digest('base64url');
  }
}
