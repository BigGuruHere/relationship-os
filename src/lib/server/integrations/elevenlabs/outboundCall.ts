export function dialElevenLabsSip(
	request: {
		agent_id: string;
		agent_phone_number_id?: string;
		to_number: string;
		conversation_initiation_client_data: { dynamic_variables: Record<string, unknown>; conversation_config_override?: { agent: { first_message: string } } };
		async?: boolean;
	},
	fetcher: typeof fetch = fetch,
	timeoutMs = 20_000
) {
	return fetcher('https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call', {
		method: 'POST',
		headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY!, 'Content-Type': 'application/json' },
		body: JSON.stringify(request),
		signal: AbortSignal.timeout(timeoutMs)
	});
}
