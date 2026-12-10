import { foundationDorianOriginAllowed } from '$lib/server/foundation/dorianCallConfig';
import { startFoundationTelephoneCall } from '$lib/server/foundation/dorianTelephone';
import { finishPhoneUnderstanding } from '$lib/server/core/phoneUnderstandingAutomation';
import { recordDorianCallInitiation } from '$lib/server/core/dorianVoiceCallLifecycle';
import { enqueueCurrentPolicySms, kickQueuedPolicySms } from '$lib/server/core/relishPolicySms';
import { policyInstructionForCaller, instructionForKnownPolicyStatus, withConsentGate } from '$lib/server/core/relishCallPolicy';
import { configureDorianCall, safeFirstMessage, readPublishedDorianConfigSnapshot } from '$lib/server/integrations/elevenlabs/dorianControlPlane';
import { isAuthorizedSharedDorianBindingId, resolveSharedNetworkSession } from '$lib/server/integrations/elevenlabs/networkSession';
import { prepareNetworkDorianContext } from '$lib/server/integrations/elevenlabs/networkPreparation';
import { recordPilotEvent } from '$lib/server/pilot';
import { startProvisionalPhoneCall, provisionalPhoneInitiationResponse } from '$lib/server/integrations/elevenlabs/phoneOnboarding';
// PURPOSE: ElevenLabs conversation-initiation bridge for inbound phone/SIP/widget calls.
// SECURITY: Header-authenticated. Agent deployment resolves the destination ContextSpace before any participant data is read.
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runWithExternalWorkspaceCustody } from '$lib/server/core/contextSpace';
import { buildElevenLabsInitiationData, verifyInitiationAuthorization } from '$lib/server/integrations/elevenlabs/initiation';
import { resolveElevenLabsAgentDeployment } from '$lib/server/integrations/elevenlabs/deployment';
import { elevenLabsErrorLog, elevenLabsLog, elevenLabsPayloadLog, elevenLabsTraceId } from '$lib/server/integrations/elevenlabs/debug';
import { finishDorianInitiationData, initiationContractDiagnostics } from '$lib/server/integrations/elevenlabs/voiceInitiationContract.mjs';

export const POST: RequestHandler = async ({ request, locals, url }) => {
  const traceId = elevenLabsTraceId('el-init');
  const initiationStarted = performance.now();
  // An application response log is not proof ElevenLabs accepted it.
  const phoneResponse = (payload: unknown, mode: 'PARTICIPANT' | 'BROWSER' | 'PROCESSING_ONLY' | 'UNRESOLVED', profile: 'LEGACY' | 'FOUNDATION' = 'LEGACY') => {
    const validated = finishDorianInitiationData(payload, mode, profile);
    const durationMs = Math.round(performance.now() - initiationStarted);
    const contract = initiationContractDiagnostics(validated);
    elevenLabsLog(traceId, 'CONTRACT', 'Validated initiation response prepared.', {
      // Key presence only: never include the real session credential in logs.
      hasRequiredToolCredential: contract.hasSessionVariable,
      hasCallInstruction: contract.hasCallInstruction,
      allVariablesScalar: contract.allVariablesScalar,
      mode, elapsedMs: durationMs,
      overThreeSeconds: durationMs > 3000
    });
    return json(validated);
  };
  elevenLabsLog(traceId, 'REQUEST', 'Conversation initiation request received.', {
    method: request.method,
    path: new URL(request.url).pathname,
    contentType: request.headers.get('content-type'),
    hasAuthorization: Boolean(request.headers.get('authorization'))
  });

  if (!verifyInitiationAuthorization(request.headers.get('authorization'))) {
    elevenLabsLog(traceId, 'AUTH', 'Initiation authorization rejected.');
    return json({ error: 'Invalid initiation authorization.' }, { status: 401 });
  }
  elevenLabsLog(traceId, 'AUTH', 'Initiation authorization accepted.');

  let body: any;
  try {
    body = await request.json();
  } catch (error) {
    elevenLabsErrorLog(traceId, 'PARSE', 'Initiation body was not valid JSON.', error);
    return json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  elevenLabsLog(traceId, 'RECEIVED', 'Initiation identifiers received.', {
    agentId: body?.agent_id || null,
    hasCalledNumber: Boolean(body?.called_number),
    hasCallerId: Boolean(body?.caller_id),
    hasProviderUserId: Boolean(body?.user_id),
    hasRelishContactId: Boolean(body?.relish_contact_id),
    hasRelishPersonId: Boolean(body?.relish_person_id),
    conversationId: body?.conversation_id || null
  });
  // Never log initiation payloads that can contain session credentials.

  try {
    const deployment = await resolveElevenLabsAgentDeployment({
      agentId: body?.agent_id,
      calledNumber: body?.called_number
    });
    elevenLabsLog(traceId, 'AGENT', 'Agent deployment resolution completed.', deployment);

    if (deployment.status === 'CONFLICT') {
      elevenLabsLog(traceId, 'RESPONSE', 'Rejecting initiation because agent deployment identifiers conflict.', { status: 409 });
      return json({ error: 'Agent deployment identifiers conflict.' }, { status: 409 });
    }
    if (deployment.status !== 'RESOLVED' || !deployment.userId ||
        (deployment.agentKey !== 'DORIAN' && !deployment.contextSpaceId)) {
      elevenLabsLog(traceId, 'RESPONSE', 'No Relish agent deployment matched this initiation.', { status: 404, warning: deployment.warning });
      return json({ error: 'No Relish agent deployment matches this call.' }, { status: 404 });
    }

    // Shared Dorian uses session-verified participant scope only. The binding's
    // legacy ContextSpace FK is NOT a fallback. Reject unconfigured Dorian here.
    const sharedAllowed = deployment.agentKey === 'DORIAN' && await isAuthorizedSharedDorianBindingId(deployment.bindingId!);
    if (deployment.agentKey === 'DORIAN' && !sharedAllowed)
      return json({ error: 'Shared Dorian deployment is not configured.' }, { status: 404 });
    if (deployment.agentKey === 'DORIAN' && sharedAllowed) {
      // A browser must present its server-issued session token in the initiation payload.
      // Never derive a browser identity from user_id, contact_id or an arbitrary page URL.
      const browserToken = body?.dynamic_variables?.relish_network_session;
      if (!body?.caller_id && typeof browserToken === 'string') {
        const shared = await resolveSharedNetworkSession({ bindingId: deployment.bindingId!,
          conversationId: body?.conversation_id, agentId: body?.agent_id, sessionToken: browserToken });
        if (!shared) return json({ error: 'Invalid browser session.' }, { status: 403 });
        const context = await runWithExternalWorkspaceCustody({ targetUserId: shared.userId,
          targetContextSpaceId: shared.contextSpaceId, reason: 'ELEVENLABS_CONVERSATION_INITIATION' },
          () => prepareNetworkDorianContext({ userId: shared.userId,
            contextSpaceId: shared.contextSpaceId, contactId: shared.contactId }));
        const entry = shared.pilotEntryId ? await (await import('$lib/db')).prisma.pilotProfileEntry.findUnique({
          where: { id: shared.pilotEntryId }, include: { profile: { select: { displayName: true, kind: true } } }
        }) : null;
        if (entry && shared.pilotEntryId) {
          const source = await (await import('$lib/db')).prisma.pilotProfileEntry.findUnique({
            where: { id: shared.pilotEntryId }, select: { ownerUserId: true, entrySource: true, environment: true, profileId: true }
          });
          if (source) await recordPilotEvent({ type: 'dorian.conversation_started',
            env: source.environment, profileId: source.profileId, ownerUserId: source.ownerUserId,
            domainKey: shared.domainKey as 'business' | 'general' | 'dating',
            entryId: shared.pilotEntryId, visitorUserId: shared.userId,
            source: source.entrySource, conversationId: body.conversation_id,
            dedup: 'started:' + body.conversation_id });
        }
        const pilotPrompt = entry ? `You are the participant's own AI networking partner. Talk naturally about what matters to them and what they enjoy contributing to others. The introduction came through a public profile, but do not center the inviter or imply that personal data is shared with them.` : '';
        const browserPolicy = await policyInstructionForCaller(shared.userId);
        const browserPublished = await readPublishedDorianConfigSnapshot(String(body.agent_id || ''));
        const browserProjection = await configureDorianCall({
          dynamicVariables: {
            ...context, ...(pilotPrompt ? { call_instruction: pilotPrompt } : {}),
            relish_network_session: browserToken, call_type: 'NETWORK_PARTICIPANT_BROWSER'
          },
          domainKey: shared.domainKey,
          previousCalls: Number(context.previous_calls || 0),
          preferredName: String(context.user_name || ''),
          providerAgentId: String(body.agent_id || ''),
          published: browserPublished
        });
        const browserFirstMessage = safeFirstMessage(browserProjection.firstMessage, browserPolicy);
        return phoneResponse({
          type: 'conversation_initiation_client_data',
          dynamic_variables: withConsentGate(browserProjection.dynamicVariables, browserPolicy),
          ...(browserFirstMessage ? { conversation_config_override: { agent: { first_message: browserFirstMessage } } } : {})
        }, 'BROWSER');
      }
      // Route direct Foundation calls before provisioning any legacy identity.
      if (foundationDorianOriginAllowed(locals.env, url) && typeof body?.agent_id === 'string' && body?.called_number) {
        const foundation = await startFoundationTelephoneCall({
          agentId: body.agent_id, callerId: body.caller_id,
          conversationId: body.conversation_id, development: locals.env === 'dev'
        });
        if (foundation) return phoneResponse(foundation.payload, foundation.mode, 'FOUNDATION');
      }
      // Preflight before issuing a provisional phone session or claiming IN_CALL.
      const publishedDorian = await readPublishedDorianConfigSnapshot(String(body.agent_id || ''));
      elevenLabsLog(traceId, 'TIMING', 'Cached configuration resolved.', { elapsedMs: Math.round(performance.now() - initiationStarted) });
      const prepared = await startProvisionalPhoneCall({
        callerId: body?.caller_id, conversationId: body?.conversation_id, bindingId: deployment.bindingId!
      });
      elevenLabsLog(traceId, 'TIMING', 'Provisional caller admission resolved.', { elapsedMs: Math.round(performance.now() - initiationStarted) });
      if (!prepared) {
        await recordDorianCallInitiation({ conversationId: body?.conversation_id,
          bindingId: deployment.bindingId, mode: 'UNRESOLVED' });
        elevenLabsLog(traceId, 'RESPONSE', 'Caller missing, duplicate or unsafe: generic response only.', { status: 200 });
        return phoneResponse({ type: 'conversation_initiation_client_data', dynamic_variables: {
          // Unresolved callers must not receive a real session credential.
          relish_network_session: 'UNRESOLVED_NO_SESSION',
          relish_identity_status: 'UNRESOLVED',
          call_instruction: 'Do not use or disclose prior participant information.'
        } }, 'UNRESOLVED');
      }
      if (prepared.status === 'WAIT') {
        // Processing-only calls have a provider lifecycle record but no participant session.
        await recordDorianCallInitiation({ conversationId: body?.conversation_id,
          bindingId: deployment.bindingId, mode: 'PROCESSING_ONLY' });
        // Give a spoken processing notice, but never issue a session credential or private context.
        // The WAIT result deliberately has no participant identity or preferred name.
        // Use a generic greeting without attempting to read participant details.
        // Ending the call requires the ElevenLabs built-in end_call tool and a system-prompt rule.
        const waitingMessage = "Hi there. I'm just processing our last call. Could you call me back in a few minutes?";
        elevenLabsLog(traceId, 'RESPONSE', 'Previous call is not yet ready; processing-only greeting.', {
          status: 200, hasPreferredName: false, sessionIssued: false,
          waitReason: prepared.reason
        });
        return phoneResponse({
          type: 'conversation_initiation_client_data',
          dynamic_variables: {
            // ElevenLabs validates referenced dynamic variables before speaking.
            // This sentinel satisfies its variable contract but is deliberately NOT a
            // signed/issued Relish credential; every session-protected tool must reject it.
            relish_network_session: 'PROCESSING_NO_SESSION',
            relish_identity_status: 'PROCESSING',
            user_name: '',
            // This status is authoritative for the agent: do not take more turns.
            call_instruction: 'PROCESSING ONLY: After the first message, immediately invoke the ElevenLabs built-in end_call tool. Do not ask questions, discuss any other topic, or attempt Relish tool calls. No participant session was issued.'
          },
          conversation_config_override: { agent: { first_message: waitingMessage } }
        }, 'PROCESSING_ONLY');
      }
      try {
        await recordDorianCallInitiation({ conversationId: body?.conversation_id,
          callerId: prepared.callerRecordId,
          bindingId: deployment.bindingId, mode: 'PARTICIPANT' });
      } catch (error) {
        // No understanding gate was claimed during initiation. Mark the failed
        // attempt without authorising any conversation processing.
        await finishPhoneUnderstanding(String(body?.conversation_id || ''), 'FAILED');
        throw error;
      }
      try {
        const response = provisionalPhoneInitiationResponse(prepared);
        // Stage 8.20: the *one* external control plane selects a published greeting
        // and ContextSpace guidance. It cannot change server-owned identity or consent.
        const phoneProjection = await configureDorianCall({
          dynamicVariables: response.dynamic_variables,
          domainKey: prepared.domainKey,
          previousCalls: prepared.previousCalls,
          preferredName: prepared.preferredName,
          providerAgentId: String(body.agent_id || ''),
          published: publishedDorian
        });
        // Stage 8.20.2: consent controls the mandatory first procedure, not delivery
        // of participant-scoped name, previous understanding or call context.
        const initialPolicy = await policyInstructionForCaller(prepared.userId);
        // Queue a durable policy link without waiting for the Telnyx HTTP request.
        const smsStatus = await enqueueCurrentPolicySms({ userId: prepared.userId,
          phone: body?.caller_id, accepted: initialPolicy.accepted });
        // No second acceptance query and no external HTTP request on initiation.
        const callPolicy = instructionForKnownPolicyStatus(initialPolicy.accepted, smsStatus);
        elevenLabsLog(traceId, 'TIMING', 'Consent and SMS outbox prepared.', { elapsedMs: Math.round(performance.now() - initiationStarted), smsStatus });
        response.dynamic_variables = withConsentGate(phoneProjection.dynamicVariables, callPolicy) as any;
        const firstMessage = safeFirstMessage(phoneProjection.firstMessage || response.conversation_config_override.agent.first_message, callPolicy);
        if (firstMessage) response.conversation_config_override.agent.first_message = firstMessage;
        elevenLabsLog(traceId, 'RESPONSE', 'Provisional caller session prepared.', {
          status: 200, identityStatus: 'PROVISIONAL_PHONE', previousCalls: prepared.previousCalls
        });
        const result = phoneResponse(response, 'PARTICIPANT');
        // Best-effort local kick. Durable worker retries if this process exits.
        if (smsStatus === 'PENDING') kickQueuedPolicySms();
        return result;
      } catch (error) {
        // Initiation failure cannot block subsequent calls. Any participant
        // credential remains conversation-bound and expires independently.
        await finishPhoneUnderstanding(String(body?.conversation_id || ''), 'FAILED');
        throw error;
      }
    }

    return runWithExternalWorkspaceCustody({
      targetUserId: deployment.userId,
      targetContextSpaceId: deployment.contextSpaceId!,
      reason: 'ELEVENLABS_CONVERSATION_INITIATION'
    }, async () => {
      elevenLabsLog(traceId, 'CUSTODY', 'Entered external workspace custody.', {
        userId: deployment.userId,
        contextSpaceId: deployment.contextSpaceId,
        agentKey: deployment.agentKey,
        bindingId: deployment.bindingId!
      });

      const built = await buildElevenLabsInitiationData({ userId: deployment.userId!, contextSpaceId: deployment.contextSpaceId! }, {
        callerPhone: body?.caller_id,
        providerUserId: body?.user_id,
        relishContactId: body?.relish_contact_id,
        relishPersonId: body?.relish_person_id
      }, deployment, {
        providerAgentId: body?.agent_id ? String(body.agent_id) : '',
        callType: body?.source === 'RELISH_WIDGET_TEST_HARNESS' ? 'WIDGET_TEST' : 'INBOUND_CALL',
        callInstruction: body?.call_instruction ? String(body.call_instruction) : '',
        agentWebsite: body?.agent_website ? String(body.agent_website) : ''
      });

      elevenLabsLog(traceId, 'IDENTITY', 'Participant identity resolution completed.', built.identity);
      elevenLabsLog(traceId, 'RESPONSE', 'Sending conversation initiation data to ElevenLabs.', {
        identityStatus: built.response.dynamic_variables.relish_identity_status,
        identityMethod: built.response.dynamic_variables.relish_identity_method,
        participantName: built.response.dynamic_variables.participant_name,
        relishContactId: built.response.dynamic_variables.relish_contact_id,
        relishPersonId: built.response.dynamic_variables.relish_person_id,
        livingUnderstandingRevision: built.response.dynamic_variables.relish_living_understanding_revision,
        livingUnderstandingCharacters: built.response.dynamic_variables.relish_living_understanding.length,
        agentKey: built.response.dynamic_variables.relish_agent_key,
        agentName: built.response.dynamic_variables.relish_agent_name,
        agentEnvironment: built.response.dynamic_variables.relish_agent_environment,
        agentResolutionMethod: built.response.dynamic_variables.relish_agent_resolution_method,
        agentResolutionWarning: built.response.dynamic_variables.relish_agent_resolution_warning
      });
      elevenLabsPayloadLog(traceId, 'SENT', 'Full initiation response sent to ElevenLabs.', built.response);
      return json(built.response);
    });
  } catch (error) {
    elevenLabsErrorLog(traceId, 'ERROR', 'Unhandled initiation bridge error.', error);
    throw error;
  }
};
