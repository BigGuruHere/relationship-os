const controlPlanePrefix = '[Relish control plane] ';
const knownReasons = new Set([
  'Invalid published configuration.',
  'Agent configuration is not published.',
  'No verified published configuration; management is unavailable.',
  'Invalid published JSON response.',
  'Invalid environment, agent or revision.',
  'Published revision went backwards unexpectedly.',
  'Provider ID not matched by the selected published agent.',
  'Content changed without a new published revision.'
]);

// Return safe categories only. Never log arbitrary error messages, URLs or response bodies.
/** @param {unknown} error */
export function describeDorianSnapshotFailure(error) {
  if (!(error instanceof Error)) return 'UNEXPECTED_SYNC_ERROR';
  const message = error.message;
  if (message.startsWith(controlPlanePrefix)) {
    const detail = message.slice(controlPlanePrefix.length);
    if (knownReasons.has(detail)) return detail;
    const http = /^(Configuration authentication failed|Configuration fetch failed) \(HTTP ([45]\d\d)\)\.$/.exec(detail);
    if (http) return `${http[1]} (HTTP ${http[2]}).`;
    if (/^Invalid published field: [A-Za-z][A-Za-z0-9]*$/.test(detail)) return 'INVALID_PUBLISHED_FIELD';
  }
  if (/^Invalid Foundation scenario(?: configuration| wording)?\.$/.test(message)) return 'INVALID_FOUNDATION_SCENARIO';
  if (/^\[Relish config\] (?:Missing required environment variable: |)RELISH_CONTROL_PLANE_(?:ENV|URL|READ_TOKEN)(?: must contain at least 32 characters)?$/.test(message) ||
      /^\[Relish control plane\] RELISH_CONTROL_PLANE_/.test(message)) return 'INVALID_CONTROL_PLANE_SETTING';
  if ('code' in error && typeof error.code === 'string') {
    if (/^P\d{4}$/.test(error.code)) return `DATABASE_${error.code}`;
    if (error.code === 'ERR_INVALID_URL') return 'INVALID_CONTROL_PLANE_URL';
  }
  return 'UNEXPECTED_SYNC_ERROR';
}
