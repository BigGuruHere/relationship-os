// Use deployment configuration, never a caller-controlled Host header.
export function usesDorianEventDispatch(env = process.env) {
	const origin = env.APP_ORIGIN?.trim().replace(/\/$/, '');
	if (origin === 'https://app.relish.live') {
		// Use Railway's injected environment ID to distinguish the live service
		// from an offline run configured with the production origin.
		return Boolean(env.RAILWAY_ENVIRONMENT_ID?.trim());
	}
	return origin ? origin === 'https://dev.relish.live' : env.RELISH_CONTROL_PLANE_ENV === 'dev';
}
