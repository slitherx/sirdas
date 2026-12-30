import {
  approveLinkCode as coreApproveLinkCode,
  cancelLinkRequest as coreCancelLinkRequest,
  completeLinkRequest as coreCompleteLinkRequest,
  startLinkRequest as coreStartLinkRequest,
  type PendingLink,
} from '@sirdas/client-core';
import { api } from './api';
import { signalManager } from './signal';

export type { PendingLink };

export function startLinkRequest(): Promise<PendingLink> {
  return coreStartLinkRequest(api);
}

export function completeLinkRequest(requestId: string, userId: string) {
  return coreCompleteLinkRequest(requestId, { api, signal: signalManager, userId });
}

export function cancelLinkRequest(requestId: string): Promise<void> {
  return coreCancelLinkRequest(api, requestId);
}

export function approveLinkCode(code: string): Promise<{ requestId: string }> {
  return coreApproveLinkCode(code, { api, signal: signalManager, device: { platform: 'web' } });
}
