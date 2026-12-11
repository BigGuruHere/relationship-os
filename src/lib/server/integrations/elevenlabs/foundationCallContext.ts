import { renderDorianGreeting, type FoundationScenarioCopy } from './foundationScenarioCopy';

export function dorianGreetingName({ name, preferredName }: { name: string; preferredName?: string }) {
  if (preferredName) return preferredName;
  const label = name.replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return ['New Relish user', 'Me', 'Telephone caller'].includes(label) ? '' : label.split(' ')[0];
}

type FoundationWordingInput = {
  name: string;
  preferredName?: string;
  returning: boolean;
  channel?: 'WEB' | 'TELEPHONE';
  copy?: FoundationScenarioCopy;
};

// The Console and the call use the same editable copy. An absent greeting
// delegates to ElevenLabs, while empty variables preserve existing templates.
export function foundationCallWording(input: Pick<FoundationWordingInput, 'name' | 'preferredName' | 'copy'>) {
  const greeting = renderDorianGreeting(input.copy?.greeting, dorianGreetingName(input)) || null;
  const context = input.copy?.context || null;
  const guidance = input.copy?.instruction || null;
  return {
    greeting,
    greetingSource: greeting ? 'console' : 'elevenlabs',
    context,
    contextSource: context ? 'console' : null,
    guidance,
    guidanceSource: guidance ? 'console' : null,
    instruction: guidance
  } as const;
}

// Caller identity, consent and eligible memory have already been resolved.
export function foundationCallInitiation(input: FoundationWordingInput & {
  topics: { title: string; prose: string }[];
  lastCallAt: string;
  lastCallSummary: string;
  revision?: number;
}) {
  const wording = foundationCallWording(input);
  const telephone = input.channel === 'TELEPHONE';
  const name = dorianGreetingName(input);
  const memory = JSON.stringify(input.topics.slice(-12).map(topic => ({
    title: topic.title.slice(0, 200), prose: topic.prose.slice(0, 600)
  })));
  return {
    firstMessage: wording.greeting,
    dynamicVariables: {
      caller_name: name, user_name: name, participant_name: name,
      call_type: telephone ? 'FOUNDATION_SELF_PHONE' : 'FOUNDATION_SELF_WEB',
      relish_identity_status: telephone ? 'PROVISIONAL_PHONE_ACCOUNT' : 'SIGNED_IN_ACCOUNT',
      relish_terms_status: 'ACCEPTED', terms_agreed: true, call_instruction: wording.instruction ?? '', call_intention: wording.instruction ?? '',
      call_context: wording.context ?? '',
      ...(input.revision ? { relish_agent_config_revision: String(input.revision) } : {}),
      continuity_status: input.returning ? 'RETURNING' : 'FIRST_SAVED_CALL',
      living_understanding: memory,
      last_call_summary: input.lastCallSummary, last_call_at: input.lastCallAt
    }
  };
}
