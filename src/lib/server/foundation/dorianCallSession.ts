import { buildScopedMacToken } from '$lib/crypto';
import { claimMac } from './exchangeCrypto';

export const dorianConversationIdPattern = /^conv_[a-z0-9_-]{1,235}$/i;

type CallBinding = { id: string; conversationId: string; agentId: string };

const binding = (call: CallBinding) => JSON.stringify([call.id, call.conversationId, call.agentId]);

// Preserve the telephone token already used by the consent tool.
export const dorianTelephoneSession = (call: CallBinding) => claimMac(binding(call), 'dorian-telephone-session');
export const dorianBrowserSession = (call: CallBinding) => buildScopedMacToken(binding(call), 'foundation:dorian-browser-session');
