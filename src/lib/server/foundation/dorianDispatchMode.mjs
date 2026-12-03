// Use deployment configuration, never a caller-controlled Host header.
export function usesDorianEventDispatch(env = process.env) {
	const origin = env.APP_ORIGIN?.trim().replace(/\/$/, '');
	return origin ? origin === 'https://dev.relish.live' : env.RELISH_CONTROL_PLANE_ENV === 'dev';
}
