import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { CredentialPayload } from './integration.types';

export const INTEGRATION_KEYRING = Symbol('INTEGRATION_KEYRING');

export interface KeyRing {
  keys: Record<string, Buffer>;
  currentKeyId: string;
}

export interface EncryptedPayload {
  keyId: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

/** Binds a ciphertext to its owner: moving it to another user/integration fails to decrypt. */
export interface CipherBinding {
  integrationId: string;
  userId: string;
}

const ALGORITHM = 'aes-256-gcm';

@Injectable()
export class CredentialCipher {
  constructor(@Inject(INTEGRATION_KEYRING) private readonly keyRing: KeyRing) {}

  encrypt(
    payload: CredentialPayload,
    binding: CipherBinding,
  ): EncryptedPayload {
    const keyId = this.keyRing.currentKeyId;
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.keyFor(keyId), iv);
    cipher.setAAD(this.aad(binding));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(payload), 'utf8'),
      cipher.final(),
    ]);
    return {
      keyId,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }

  decrypt(
    encrypted: EncryptedPayload,
    binding: CipherBinding,
  ): CredentialPayload {
    const decipher = createDecipheriv(
      ALGORITHM,
      this.keyFor(encrypted.keyId),
      Buffer.from(encrypted.iv, 'base64'),
    );
    decipher.setAAD(this.aad(binding));
    decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
      decipher.final(), // throws when key, binding or data do not match
    ]);
    return JSON.parse(plain.toString('utf8')) as CredentialPayload;
  }

  /** Rotation helper: decrypt with whichever key sealed it, seal again with the current key. */
  reencrypt(
    encrypted: EncryptedPayload,
    binding: CipherBinding,
  ): EncryptedPayload {
    return this.encrypt(this.decrypt(encrypted, binding), binding);
  }

  private aad({ integrationId, userId }: CipherBinding): Buffer {
    return Buffer.from(`${integrationId}:${userId}`, 'utf8');
  }

  private keyFor(keyId: string): Buffer {
    const key = this.keyRing.keys[keyId];
    if (!key)
      throw new Error(`Integration encryption key "${keyId}" not configured`);
    return key;
  }
}
