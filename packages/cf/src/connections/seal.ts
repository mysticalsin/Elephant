import { decryptShareToken, encryptShareToken } from '@vision/core';

const MIN_KEY = 32;

function assertKey(secret: string): void {
  if (typeof secret !== 'string' || secret.length < MIN_KEY) {
    throw new Error('MCP_CREDENTIAL_KEY is not set');
  }
}

/** AES-GCM of a connection token. The ciphertext does not contain the token. */
export async function sealCredential(secret: string, token: string): Promise<string> {
  assertKey(secret);
  return encryptShareToken(secret, token);
}

/** Opens a sealed token. A missing key or a bad ciphertext fails closed and does not return the token. */
export async function openCredential(secret: string, sealed: string): Promise<string> {
  assertKey(secret);
  const token = await decryptShareToken(secret, sealed);
  if (token === null) throw new Error('The stored credential could not be opened');
  return token;
}
