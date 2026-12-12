import { randomUUID } from 'node:crypto';
import { prisma } from '$lib/db';
import { dialElevenLabsSip } from '$lib/server/integrations/elevenlabs/outboundCall';
import { foundationDorianAvailable, foundationDorianPhoneAgent } from './dorianCallConfig';
import { prepareDorianCall } from './dorianCalls';
import { dorianConversationIdPattern, dorianOutboundPrefix, dorianTelephoneSession } from './dorianCallSession';
import { DorianOutboundError, reserveDorianOutboundCall, resolveDorianOutboundDestination, type ScheduledDorianDestination } from './dorianTelephone';

export { DorianOutboundError };

export function dorianOutboundProviderConfig() {
	const agentId = foundationDorianPhoneAgent();
	const phoneNumberId = process.env.ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID?.trim();
	return agentId && phoneNumberId && process.env.ELEVENLABS_API_KEY?.trim()
		? { agentId, phoneNumberId } : null;
}

function outboundConfig(locals: App.Locals, url: URL) {
	if (locals.env !== 'dev' || locals.user?.role !== 'owner' || !foundationDorianAvailable(locals, url)) return null;
	return dorianOutboundProviderConfig();
}

export const canTestDorianOutbound = (locals: App.Locals, url: URL) => Boolean(outboundConfig(locals, url));

export async function startDorianOutbound(locals: App.Locals, url: URL, fetcher: typeof fetch = fetch) {
	const config = outboundConfig(locals, url);
	if (!config || !locals.user) throw new DorianOutboundError(404, 'Outbound calling is unavailable.');
	return dialFoundationOutbound(config, locals.user.id, fetcher);
}

export async function dialFoundationOutbound(
	config: NonNullable<ReturnType<typeof dorianOutboundProviderConfig>>, ownerUserId: string, fetcher: typeof fetch,
	callback?: { destination: ScheduledDorianDestination; deadline: number }
) {
	const reference = dorianOutboundPrefix + randomUUID();
	const call = await reserveDorianOutboundCall(ownerUserId, config.agentId, reference, callback?.destination);
	const reservation = { id: call.id, conversationId: reference, state: 'QUEUED' as const, lease: null };
	let submitted = false;
	try {
		const context = await prepareDorianCall(call.id);
		const phone = await resolveDorianOutboundDestination(call);
		if (!phone) throw new DorianOutboundError(409, 'Your verified mobile or telephone consent is no longer available.');
		if (callback && Date.now() >= callback.deadline)
			throw new DorianOutboundError(409, 'The booked callback window has passed.', 'EXPIRED');
		submitted = true;
		const response = await dialElevenLabsSip({
			agent_id: config.agentId, agent_phone_number_id: config.phoneNumberId, to_number: phone,
			async: true,
			conversation_initiation_client_data: {
				dynamic_variables: {
					...context.dynamicVariables,
					conversation_id: reference,
					relish_network_session: dorianTelephoneSession(call),
					call_instruction: context.dynamicVariables.call_instruction +
						(callback ? ' This is the callback the caller booked.' : ' This is a requested outbound test call.') +
						' Confirm the person was expecting the call before using their private context. If a different person or voicemail answers, end the call without sharing private information.'
				},
				conversation_config_override: { agent: { first_message: 'Hi, it’s Dorian from Relish. Were you expecting a call from me?' } }
			}
		}, fetcher, 12_000);
		if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
			submitted = false;
			throw new DorianOutboundError(502, 'ElevenLabs rejected the call request. Check the Dev phone and agent configuration.');
		}
		const result = await response.json();
		if (!response.ok || result?.success !== true || typeof result.conversation_id !== 'string' ||
			!dorianConversationIdPattern.test(result.conversation_id) || result.conversation_id.startsWith(dorianOutboundPrefix))
			throw new Error('Outbound request was not confirmed.');

		// Keep the tool reference stable and bind transcript ingestion to the provider ID.
		const bound = await prisma.dorianFoundationCall.updateMany({
			where: reservation, data: { conversationId: result.conversation_id }
		});
		if (!bound.count) throw new Error('Outbound reservation expired.');
		return { id: call.id };
	} catch (cause) {
		if (!submitted) {
			await prisma.dorianFoundationCall.updateMany({ where: reservation, data: { state: 'INCOMPLETE' } });
			throw cause;
		}
		// A timeout may mean the call is already ringing. Leave the short reservation
		// in place and never submit an automatic duplicate dial request.
		throw new DorianOutboundError(502, 'The provider did not confirm the request. Wait to see whether your phone rings.', 'UNCONFIRMED');
	}
}
