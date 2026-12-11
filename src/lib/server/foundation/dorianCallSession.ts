import { buildScopedMacToken } from '$lib/crypto';
import { claimMac } from './exchangeCrypto';

export const dorianConversationIdPattern = /^conv_[a-z0-9_-]{1,235}$/i;

type CallBinding = { id: string; conversationId: string; agentId: string; outboundReference?: string | null };

const binding = (call: CallBinding) => JSON.stringify([call.id, call.conversationId, call.agentId]);

// Preserve the telephone token already used by the consent tool.
export const dorianTelephoneSession = (call: CallBinding) => claimMac(binding({ ...call, conversationId: call.outboundReference ?? call.conversationId }), 'dorian-telephone-session');
export const dorianBrowserSession = (call: CallBinding) => buildScopedMacToken(binding(call), 'foundation:dorian-browser-session');

// The local reference is supplied in outbound client data before the provider
// allocates the real conversation ID. Only use it once the call is bound.
export const dorianOutboundPrefix = 'conv_relish_outbound_';
