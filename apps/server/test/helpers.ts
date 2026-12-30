import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthResponse, KeyUploadPayload } from '@sirdas/shared';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { Store } from '../src/store.js';
import type { PushProvider } from '../src/push.js';
import type { EmailProvider } from '../src/email.js';
import type { RealtimeHub } from '../src/ws.js';

export interface TestServer {
  baseUrl: string;
  app: FastifyInstance;
  store: Store;
  realtime: RealtimeHub;
  db: DatabaseSync;
  close: () => Promise<void>;
}

export async function startTestServer(
  options: {
    pushProvider?: PushProvider;
    emailProvider?: EmailProvider;
    env?: Record<string, string>;
  } = {},
): Promise<TestServer> {
  const config = loadConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-'.padEnd(48, 'x'),
    SIRDAS_DB: ':memory:',
    WEB_ORIGIN: 'http://localhost:5173',
    PORT: '4000',
    ...options.env,
  } as NodeJS.ProcessEnv);
  const db = openDatabase(':memory:');
  const store = new Store(db);
  const { app, realtime } = await buildApp({
    config,
    store,
    logger: false,
    pushProvider: options.pushProvider,
    emailProvider: options.emailProvider,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    app,
    store,
    realtime,
    db,
    close: async () => {
      realtime.close();
      await app.close();
      try {
        db.close();
      } catch {
        // zaten kapalı olabilir
      }
    },
  };
}

export interface ApiResponse {
  status: number;
  body: any;
}

export async function api(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
}

export async function registerUser(
  baseUrl: string,
  input: { email: string; password?: string; displayName: string },
): Promise<AuthResponse & { token: string }> {
  const response = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      email: input.email,
      password: input.password ?? 'correct-horse-battery',
      displayName: input.displayName,
    },
  });
  if (response.status !== 201) {
    throw new Error(`register failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  const auth = response.body as AuthResponse;
  return { ...auth, token: auth.tokens.accessToken };
}

export function dummyKeyUpload(): KeyUploadPayload {
  return {
    registrationId: 1234,
    identity: { test: 'composite-identity-placeholder' },
    ecSignedPreKey: { keyId: 1, publicKey: 'c2lnbmVkLWVjLXB1YmxpYw==', signature: 'c2lnbmF0dXJl' },
    ecOneTimePreKeys: [
      { keyId: 1, publicKey: 'ZWMtb3RwLTE=' },
      { keyId: 2, publicKey: 'ZWMtb3RwLTI=' },
    ],
    kemOneTimePreKeys: [
      { keyId: 1, publicKey: 'a2VtLW90cC0x', signature: 'c2lnLTE=' },
      { keyId: 2, publicKey: 'a2VtLW90cC0y', signature: 'c2lnLTI=' },
    ],
    kemLastResortPreKey: { keyId: 1, publicKey: 'a2VtLWxhc3QtcmVzb3J0', signature: 'c2lnLWxy' },
  };
}

export async function registerDummyDevice(baseUrl: string, token: string): Promise<void> {
  const device = await api(baseUrl, '/api/devices/register', {
    method: 'POST',
    token,
    body: { name: 'Test cihazı', platform: 'web' },
  });
  if (device.status !== 201) throw new Error(`device register failed: ${device.status}`);
  const keys = await api(baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token,
    body: dummyKeyUpload(),
  });
  if (keys.status !== 200) throw new Error(`key upload failed: ${keys.status} ${JSON.stringify(keys.body)}`);
}
