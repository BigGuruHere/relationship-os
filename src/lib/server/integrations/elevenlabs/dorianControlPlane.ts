import { createHash } from 'node:crypto';
// Stage 8.20: centrally published *conversational* configuration for Dorian.
// This file deliberately does NOT make identity, ContextSpace, data access, consent
// or proxy-routing decisions. It only projects already authorised information into
// a prompt. Changes to safety/security gates remain code-controlled in Relish.
import { requiredEnv } from '$lib/server/config/requiredEnv';
import { describeDorianSnapshotFailure } from './dorianSnapshotFailure.mjs';
import { prisma } from '$lib/db';
import { decrypt } from '$lib/crypto';
import { foundationDorianAgent, foundationDorianPhoneAgent } from '$lib/server/foundation/dorianCallConfig';
import { foundationCallWording } from './foundationCallContext';
import {
  foundationScenarioCopy, inheritFoundationScenarios, phoneConsentCopy, phoneConsentRules,
  renderDorianGreeting, validateFoundationScenarios, type FoundationScenarios
} from './foundationScenarioCopy';

type Scenario = 'new' | 'returningUnnamed' | 'returningNamed';
type Domain = 'business' | 'general' | 'dating';
type ControlConfig = {
  agentId: string;
  personaInstruction: string;
  openingNew: string; instructionNew: string;
  openingReturningUnnamed: string; instructionReturningUnnamed: string;
  openingReturningNamed: string; instructionReturningNamed: string;
  contextBusiness: string; contextGeneral: string; contextDating: string;
  foundationScenarios?: FoundationScenarios;
};
export type DorianCallProjection = {
  dynamicVariables: Record<string, unknown>;
  firstMessage: string | null;
  revision: number | null;
  scenario: Scenario;
};

function runtimeEnvironment(): 'local' | 'dev' | 'prod' {
  const value = requiredEnv('RELISH_CONTROL_PLANE_ENV');
  if (value !== 'local' && value !== 'dev' && value !== 'prod') {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_ENV must be local, dev or prod.');
  }
  return value;
}
function mandatoryConfig(value: unknown): ControlConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('[Relish control plane] Invalid published configuration.');
  const config = value as Record<string,unknown>;
  const limits: Record<string,number> = {
    agentId: 200, personaInstruction: 5000, openingNew: 1000,
    instructionNew: 3500, openingReturningUnnamed: 1000,
    instructionReturningUnnamed: 3500, openingReturningNamed: 1000,
    instructionReturningNamed: 3500, contextBusiness: 5000,
    contextGeneral: 5000, contextDating: 5000
  };
  for (const [key,max] of Object.entries(limits)) {
    if (typeof config[key] !== 'string' || (key !== 'agentId' && !(config[key] as string).trim()) || (config[key] as string).length > max) {
      throw new Error(`[Relish control plane] Invalid published field: ${key}`);
    }
  }
  if (config.foundationScenarios !== undefined) validateFoundationScenarios(config.foundationScenarios);
  return config as ControlConfig;
}
function scenarioFor(previousCalls: number, preferredName: string): Scenario {
  // 'Telephone caller' is the provisional placeholder, not a person's chosen name.
  const named = preferredName.trim().toLowerCase() !== 'telephone caller' && Boolean(preferredName.trim());
  return previousCalls < 1 ? 'new' : named ? 'returningNamed' : 'returningUnnamed';
}
function sameConfigContent(a: ControlConfig, b: ControlConfig): boolean {
  // The revision now includes nested copy. JSONB and HTTP can order keys differently.
  const normalised = (value: ControlConfig) => JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
      : item);
  return normalised(a) === normalised(b);
}
function safeName(value: string) { return value.replace(/[\r\n\x00-\x1f]/g,'').trim().slice(0,80); }
const safeContext = (domainKey: string): Domain => {
  if (!['business','general','dating'].includes(domainKey)) {
    // Do not substitute Network for an unknown security scope.
    throw new Error('[Relish control plane] Unknown ContextSpace domain.');
  }
  return domainKey as Domain;
};

// Avoid placing private participant data in GET requests. Fetch only a public
// operator-authored template. The token is a server-side per-environment read key.
// Snapshot-based delivery keeps Agent Management outages from becoming live call
// outages. This is NOT a silent default: it uses only a published configuration
// successfully authenticated, validated and saved on an earlier request.
// A fresh installation with no snapshot fails explicitly until first sync.
export async function fetchPublishedDorianConfig(
  providerAgentId?: string,
  { background = false, minimumRevision }: { background?: boolean; minimumRevision?: number } = {}
): Promise<{revision:number; config:ControlConfig} | null> {
  if (process.env.RELISH_CONTROL_PLANE_ENABLED === 'NO') return null;
  if (process.env.RELISH_CONTROL_PLANE_ENABLED !== 'YES') {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_ENABLED must be YES or NO.');
  }
  const environment = runtimeEnvironment();
  // Keep explicit deployment overrides and default to the existing one-minute sync cadence.
  const refreshSecondsText = process.env.RELISH_CONTROL_PLANE_REFRESH_SECONDS ?? '60';
  const refreshSeconds = Number(refreshSecondsText);
  if (!/^[1-9]\d*$/.test(refreshSecondsText.trim()) || !Number.isSafeInteger(refreshSeconds) || refreshSeconds > 3600) {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_REFRESH_SECONDS must be between 1 and 3600.');
  }
  const origin = new URL(requiredEnv('RELISH_CONTROL_PLANE_URL'));
  if (origin.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(origin.hostname)) {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_URL must be HTTPS.');
  }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_URL must be a bare origin.');
  }
  const token = requiredEnv('RELISH_CONTROL_PLANE_READ_TOKEN',32);
  // Never ask a caller or an LLM to choose the environment. This selector is
  // solely a server-side deployment variable.
  // One cache slot per provider agent, never cross-contaminate two personas.
  // Historic callers without an explicit ID use the original DORIAN slot.
  const cacheKey=providerAgentId ? 'A'+createHash('sha256').update(providerAgentId).digest('hex').slice(0,22) : 'DORIAN';
  const snapshot = await prisma.dorianAgentConfigSnapshot.findUnique({
    where: { environment_agentKey: { environment, agentKey: cacheKey } }
  });
  const validatedSnapshot = snapshot ? {
    revision: snapshot.revision,
    config: mandatoryConfig(snapshot.content)
  } : null;
  if (validatedSnapshot && snapshot) {
    const isCurrent = minimumRevision === undefined
      ? Date.now() - snapshot.fetchedAt.getTime() < refreshSeconds * 1000
      : snapshot.revision >= minimumRevision;
    if (isCurrent) return validatedSnapshot;
  }
  const url = new URL('/api/v1/agents/DORIAN/config', origin);
  url.searchParams.set('env', environment);
  if(providerAgentId) url.searchParams.set('agent_id',providerAgentId);
  // Background sync can wait longer for a slow Console without delaying calls.
  const timeoutMs = validatedSnapshot && !background ? 1800 : 10000;
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, {
      method:'GET', headers:{ Authorization:`Bearer ${token}` },
      cache:'no-store', signal
    });
  } catch {
    // Keep URLs, credentials and provider error bodies out of operational logs.
    const reason = signal.aborted ? 'TIMEOUT' : 'CONNECTION_ERROR';
    if (validatedSnapshot) {
      console.warn(`[Relish control plane] Management unavailable; using verified ${environment} revision ${validatedSnapshot.revision}.`, { reason, timeoutMs });
      return validatedSnapshot;
    }
    console.warn('[Relish control plane] Management unavailable with no verified revision.', { environment, reason, timeoutMs });
    throw new Error('[Relish control plane] No verified published configuration; management is unavailable.');
  }
  // Auth failures must NOT be disguised as an ordinary service outage.
  if (response.status === 401 || response.status === 403) {
    throw new Error(`[Relish control plane] Configuration authentication failed (HTTP ${response.status}).`);
  }
  // A temporary 5xx failure can use the last verified revision; a 4xx or
  // malformed response is a configuration error and must fail explicitly.
  if (response.status >= 500 && validatedSnapshot) {
    console.warn(`[Relish control plane] Management error HTTP ${response.status}; using verified ${environment} revision ${validatedSnapshot.revision}.`);
    return validatedSnapshot;
  }
  if (!response.ok) {
    // Distinguish a missing publication from an unrelated Console outage.
    if (response.status === 503) {
      const failure = await response.json().catch(() => null);
      if (failure?.error === 'AGENT_CONFIG_NOT_PUBLISHED')
        throw new Error('[Relish control plane] Agent configuration is not published.');
    }
    throw new Error(`[Relish control plane] Configuration fetch failed (HTTP ${response.status}).`);
  }
  let payload: any;
  try { payload = await response.json(); }
  catch { throw new Error('[Relish control plane] Invalid published JSON response.'); }
  if (payload?.environment !== environment || payload?.agentKey !== 'DORIAN' ||
      !Number.isSafeInteger(payload.revision) || payload.revision < 1) {
    throw new Error('[Relish control plane] Invalid environment, agent or revision.');
  }
  if (validatedSnapshot && payload.revision < validatedSnapshot.revision) {
    throw new Error('[Relish control plane] Published revision went backwards unexpectedly.');
  }
  const config = mandatoryConfig(payload.config);
  if (providerAgentId && config.agentId !== providerAgentId)
    throw new Error('[Relish control plane] Provider ID not matched by the selected published agent.');

  // A background request may finish after a publish-triggered refresh. Guard
  // writes by revision so a late response cannot replace the newer wording.
  const { revision } = payload;
  const storedContent = JSON.parse(JSON.stringify(config));
  const fetchedAt = new Date();
  if (!snapshot) {
    await prisma.dorianAgentConfigSnapshot.createMany({
      data: { environment, agentKey: cacheKey, revision, content: storedContent, fetchedAt },
      skipDuplicates: true
    });
  }
  await prisma.dorianAgentConfigSnapshot.updateMany({
    where: { environment, agentKey: cacheKey, revision: { lt: revision } },
    data: { revision, content: storedContent, fetchedAt }
  });
  const saved = await prisma.dorianAgentConfigSnapshot.findUniqueOrThrow({
    where: { environment_agentKey: { environment, agentKey: cacheKey } }
  });
  const savedConfig = mandatoryConfig(saved.content);
  if (saved.revision === revision) {
    if (!sameConfigContent(config, savedConfig))
      throw new Error('[Relish control plane] Content changed without a new published revision.');
    await prisma.dorianAgentConfigSnapshot.updateMany({
      where: { environment, agentKey: cacheKey, revision, fetchedAt: { lt: fetchedAt } },
      data: { fetchedAt }
    });
  }
  return { revision: saved.revision, config: savedConfig };
}

// Stage 8.22.4: inbound initiation is never permitted to wait for Agent
// Management. Use only a previously authenticated published snapshot. Remote
// synchronisation remains available through fetchPublishedDorianConfig outside
// the connection-critical path.
export async function readPublishedDorianConfigSnapshot(providerAgentId: string) {
  if (process.env.RELISH_CONTROL_PLANE_ENABLED === 'NO') return null;
  if (process.env.RELISH_CONTROL_PLANE_ENABLED !== 'YES') {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_ENABLED must be YES or NO.');
  }
  const environment = runtimeEnvironment();
  const cacheKey = providerAgentId
    ? 'A' + createHash('sha256').update(providerAgentId).digest('hex').slice(0, 22)
    : 'DORIAN';
  const snapshot = await prisma.dorianAgentConfigSnapshot.findUnique({
    where: { environment_agentKey: { environment, agentKey: cacheKey } }
  });
  if (!snapshot) {
    throw new Error('[Relish control plane] A verified published snapshot is required before accepting inbound calls.');
  }
  const config = mandatoryConfig(snapshot.content);
  if (providerAgentId && config.agentId !== providerAgentId) {
    throw new Error('[Relish control plane] Cached configuration belongs to a different agent.');
  }
  return { revision: snapshot.revision, config };
}

const foundationConsoleEnabled = () => process.env.RELISH_CONTROL_PLANE_ENABLED === 'YES' &&
  process.env.RELISH_FOUNDATION_DORIAN_CONSOLE === 'YES';

// Foundation calls retain their existing defaults before the first sync or if
// no Foundation copy is published. Never wait for the console during a call.
async function readFoundationAgentScenarios(agentId: string) {
  try {
    const snapshot = await readPublishedDorianConfigSnapshot(agentId);
    return snapshot?.config.foundationScenarios
      ? { revision: snapshot.revision, scenarios: validateFoundationScenarios(snapshot.config.foundationScenarios) }
      : null;
  } catch {
    console.warn('[Relish control plane] Foundation scenario snapshot unavailable; using built-in wording.');
    return null;
  }
}

export async function readFoundationDorianScenarios(agentId: string) {
  if (!foundationConsoleEnabled()) return null;
  const sharedAgentId = foundationDorianAgent();
  if (!sharedAgentId || sharedAgentId === agentId) return readFoundationAgentScenarios(agentId);
  const [shared, assigned] = await Promise.all([
    readFoundationAgentScenarios(sharedAgentId), readFoundationAgentScenarios(agentId)
  ]);
  if (!shared || !assigned) return assigned ?? shared;
  return {
    revision: assigned.revision,
    scenarios: inheritFoundationScenarios(shared.scenarios, assigned.scenarios)
  };
}

// When enabled, missing or invalid configuration fails explicitly. The last
// authenticated published snapshot is permitted during management outages.
// Calls with a processing-only or unresolved identity never reach this function.
export async function configureDorianCall(input: {
  dynamicVariables: Record<string, unknown>;
  domainKey: string;
  previousCalls: number;
  preferredName: string;
  providerAgentId: string;
  published?: {revision:number; config:ControlConfig} | null;
}): Promise<DorianCallProjection> {
  const scenario = scenarioFor(input.previousCalls, input.preferredName);
  if (process.env.RELISH_CONTROL_PLANE_ENABLED === 'NO') {
    return {dynamicVariables:input.dynamicVariables,firstMessage:null,revision:null,scenario};
  }
  if (process.env.RELISH_CONTROL_PLANE_ENABLED !== 'YES') {
    throw new Error('[Relish control plane] RELISH_CONTROL_PLANE_ENABLED must be YES or NO.');
  }
  const published = input.published === undefined ? await fetchPublishedDorianConfig(input.providerAgentId) : input.published;
  if (!published) throw new Error('[Relish control plane] Published configuration required when enabled.');
  const {revision,config} = published;
  if (config.agentId && config.agentId !== input.providerAgentId) {
    // The control plane cannot silently override DB ownership or the proxy map.
    throw new Error('[Relish control plane] Published ElevenLabs agent ID does not match authorised deployment binding.');
  }
  const domain = safeContext(input.domainKey);
  const contextInstruction = domain === 'business' ? config.contextBusiness : domain === 'dating' ? config.contextDating : config.contextGeneral;
  const scenarioInstruction = scenario === 'new' ? config.instructionNew : scenario === 'returningNamed' ? config.instructionReturningNamed : config.instructionReturningUnnamed;
  const messageTemplate = scenario === 'new' ? config.openingNew : scenario === 'returningNamed' ? config.openingReturningNamed : config.openingReturningUnnamed;
  const name = safeName(input.preferredName);
  const firstMessage = messageTemplate.replaceAll('{{name}}',name || 'you');
  const oldInstructions = String(input.dynamicVariables.call_instruction || '');
  return {
    scenario,revision,firstMessage,
    dynamicVariables:{
      ...input.dynamicVariables,
      relish_call_scenario:scenario === 'new' ? 'NEW' : scenario === 'returningNamed' ? 'RETURNING_NAMED' : 'RETURNING_UNNAMED',
      relish_agent_config_revision:String(revision),
      relish_context_instruction:contextInstruction,
      relish_persona_instruction:config.personaInstruction,
      relish_scenario_instruction:scenarioInstruction,
      // Keep the existing {{call_instruction}} in ElevenLabs effective without
      // adding new mandatory agent prompt variables during rollout.
      call_instruction:[oldInstructions,config.personaInstruction,contextInstruction,scenarioInstruction].filter(Boolean).join('\n\n')
    }
  };
}

// Consent is a server-owned opening procedure independent of editable greetings.
// Stage 8.20.2: put the actual question into the first spoken turn, rather than
// hoping the model follows up a vague offer to explain the policy.
export function safeFirstMessage(firstMessage:string | null, policy:{accepted:boolean; smsStatus?:string}):string | null {
  if (policy.accepted) return firstMessage;
  // The initial voice turn must match the actual SMS submission state.
  const sms = policy.smsStatus === 'PENDING'
    ? "I'm arranging a text with our terms and privacy information. It may take a moment to arrive. "
    : policy.smsStatus === 'SENT'
    ? "I've just sent a text with our terms and privacy information. "
    : policy.smsStatus === 'ALREADY_SENT'
      ? "You should have a previous text with our terms and privacy information. "
      : "Our terms and privacy information are on the Relish website. I can't confirm a text was sent. ";
  return `Hi, I'm Dorian. ${sms}We may record, transcribe and privately process our conversation. Are you happy to agree to the current terms so we can chat?`;
}


// Stage 8.22.4: run in an independent maintenance worker or explicit sync
// command. Never call this from a voice initiation request.
export async function syncActiveDorianConfigSnapshots(): Promise<number> {
  if (process.env.RELISH_CONTROL_PLANE_ENABLED === 'NO') return 0;
  const owner = process.env.RELISH_DORIAN_DEPLOYMENT_OWNER_USER_ID?.trim();
  const bindings = owner ? await prisma.agentProviderBinding.findMany({ where: {
    userId: owner, provider: 'ELEVENLABS', isActive: true,
    validFrom: { lte: new Date() }, OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
    agentDefinition: { key: 'DORIAN', userId: owner, category: 'conversation', deploymentScope: 'external_voice' }
  }, select: { providerAgentIdEnc: true } }) : [];
  const foundationIds = foundationConsoleTargets().map(target => target.agentId);
  let synced = 0;
  for (const item of bindings) {
    if (!item.providerAgentIdEnc) continue;
    const id = decrypt(item.providerAgentIdEnc, 'agentProviderBinding.providerAgentId');
    if (foundationIds.includes(id)) continue; // Its Foundation worker owns refresh.
    await fetchPublishedDorianConfig(id, { background: true });
    synced++;
  }
  return synced;
}

function foundationConsoleTargets() {
  if (!foundationConsoleEnabled()) return [];
  const targets: { channel: 'browser' | 'phone'; agentId: string }[] = [];
  const browserAgent = foundationDorianAgent();
  const phoneAgent = foundationDorianPhoneAgent();
  if (browserAgent) targets.push({ channel: 'browser', agentId: browserAgent });
  if (phoneAgent) targets.push({ channel: 'phone', agentId: phoneAgent });
  return targets;
}

// Advertise only provider IDs eligible for wording sync on this deployment.
export function foundationDorianWordingAgentIds(): string[] {
  return [...new Set(foundationConsoleTargets().map(target => target.agentId))];
}

// Run the same wording assembly as call startup with a sample name and no
// participant account, conversation, credentials, or memory.
export async function previewFoundationDorianWording(agentId: string) {
  const target = foundationConsoleTargets().find(target => target.agentId === agentId);
  if (!target) return null;
  const published = await readFoundationDorianScenarios(agentId);
  const telephone = target.channel === 'phone';
  const channelLabel = telephone ? 'Phone' : 'In-app';
  const scenarios = [false, true].map(returning => ({
    label: channelLabel + (returning ? ' · Returning call' : ' · First call'),
    ...foundationCallWording({
      name: 'Alex', channel: telephone ? 'TELEPHONE' : 'WEB', returning,
      copy: foundationScenarioCopy(published?.scenarios, telephone, returning)
    })
  }));
  const consent = published?.scenarios.phoneConsent;
  const consentCopy = phoneConsentCopy(consent);
  return {
    environment: runtimeEnvironment(), agentId, channel: target.channel,
    revision: published?.revision ?? null,
    scenarios: [
      ...scenarios,
      ...(telephone ? [{
        label: 'Phone · Consent required',
        greeting: renderDorianGreeting(consentCopy.greeting, '') ?? null,
        greetingSource: consentCopy.greeting ? 'console' : 'elevenlabs',
        context: consentCopy.variables.call_context ?? null,
        contextSource: consentCopy.variables.call_context ? 'console' : null,
        guidance: consent?.instruction ?? null,
        guidanceSource: consent?.instruction ? 'console' : null,
        fixedRules: consent?.instruction ? phoneConsentRules : null,
        instruction: consentCopy.variables.call_instruction ?? null
      }] : [])
    ]
  };
}

// The notification only identifies a revision. Relish reads its contents over
// the existing authenticated Console API and acknowledges the saved revision.
export async function syncPublishedFoundationDorianRevision(environment: unknown, agentId: unknown, revision: number) {
  if (!foundationConsoleEnabled()) return { error: 'FOUNDATION_CONSOLE_DISABLED', status: 503 } as const;
  if (environment !== runtimeEnvironment()) return { error: 'ENVIRONMENT_MISMATCH', status: 409 } as const;
  if (typeof agentId !== 'string' || !foundationDorianWordingAgentIds().includes(agentId))
    return { error: 'AGENT_NOT_CONFIGURED', status: 409 } as const;

  const saved = await fetchPublishedDorianConfig(agentId, { background: true, minimumRevision: revision });
  if (!saved || saved.revision < revision) return { error: 'REVISION_NOT_SAVED', status: 503 } as const;
  return { status: 'SYNCED', environment, agentId, revision: saved.revision } as const;
}

// Resolve the browser and phone IDs from Foundation's own deployment config.
export async function syncFoundationDorianConfigSnapshots(): Promise<number> {
  // One unpublished agent must not block refresh of the other agents.
  const targets = foundationConsoleTargets();
  const results = await Promise.allSettled(
    targets.map(({ agentId }) => fetchPublishedDorianConfig(agentId, { background: true }))
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.warn('[Dorian Foundation] Agent snapshot refresh failed', {
        channel: targets[index].channel,
        reason: describeDorianSnapshotFailure(result.reason)
      });
    }
  });
  if (results.some(result => result.status === 'rejected'))
    throw new Error('[Relish control plane] One or more agent snapshots could not be refreshed.');
  return results.length;
}
