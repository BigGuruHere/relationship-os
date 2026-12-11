<script lang="ts">
  import { deserialize } from '$app/forms';
  import { onMount } from 'svelte';

  export let action = '';
  export let onFinished: (reference?: string) => void = () => {};
  export let onStarted: () => void = () => {};
  export let disabled = false;
  export let preloadVoice = false;
  export let startFields: Record<string, string> = {};

  let session: { endSession: () => Promise<void> } | null = null;
  let activeReference: string | undefined;
  let attempt = 0;
  let state: 'idle' | 'connecting' | 'connected' = 'idle';
  let message = '';
  let voiceSdk: Promise<typeof import('@elevenlabs/client')> | undefined;

  function loadVoiceSdk() {
    // Let a later attempt retry if the browser could not preload the module.
    return voiceSdk ??= import('@elevenlabs/client').catch(error => {
      voiceSdk = undefined;
      throw error;
    });
  }

  async function start() {
    if (disabled || state !== 'idle') return;
    const current = ++attempt;
    state = 'connecting';
    message = '';
    let reference: string | undefined;
    let stage = 'token';
    const tappedAt = performance.now();
    // Begin loading even if the user taps before the page has preloaded the SDK.
    if (preloadVoice) void loadVoiceSdk().catch(() => {});
    let tokenReadyAt = 0;
    let connectedAt: number | undefined;
    let speakingAt: number | undefined;

    function reportStartupTiming() {
      if (!preloadVoice || connectedAt === undefined || speakingAt === undefined) return;
      // Only log durations. Speaking mode approximates audio onset without capturing audio.
      console.info('[Relish Dorian startup]', {
        tapToTokenMs: Math.round(tokenReadyAt - tappedAt),
        tokenToConnectedMs: Math.round(connectedAt - tokenReadyAt),
        connectedToSpeakingMs: Math.round(speakingAt - connectedAt)
      });
    }
    // Log only the stage and Relish's diagnostic reference, never SDK payloads or errors.
    const report = (reason: string) => console.warn('[Relish Dorian voice test]', { stage, reason, reference });
    try {
      const body = new FormData();
      for (const [key, value] of Object.entries(startFields)) body.set(key, value);
      const response = await fetch(action || window.location.href, {
        method: 'POST',
        body,
        headers: { 'x-sveltekit-action': 'true', accept: 'application/json' }
      });
      const result = deserialize(await response.text());
      if (current !== attempt) return;
      if ((result.type === 'success' || result.type === 'failure') &&
          typeof result.data?.reference === 'string') reference = result.data.reference;
      if (result.type !== 'success' || typeof result.data?.token !== 'string') {
        message = result.type === 'failure' && typeof result.data?.error === 'string'
          ? result.data.error : 'Could not start the conversation.';
        if (reference) message += ' Reference ' + reference;
        report('token_unavailable');
        state = 'idle';
        return;
      }

      tokenReadyAt = performance.now();

      // Let the SDK request the microphone only after the user starts a conversation.
      stage = 'sdk_load';
      const { Conversation } = await loadVoiceSdk();
      if (current !== attempt) return;
      stage = 'webrtc';
      const initiation = result.data.initiation as {
        firstMessage: string | null;
        dynamicVariables: Record<string, string>;
      } | undefined;
      const conversation = await Conversation.startSession({
        conversationToken: result.data.token,
        // The SDK serializes firstMessage as conversation_config_override.agent.first_message.
        ...(initiation ? {
          dynamicVariables: initiation.dynamicVariables,
          ...(typeof initiation.firstMessage === 'string' ? { overrides: { agent: { firstMessage: initiation.firstMessage } } } : {})
        } : {}),
        ...(preloadVoice ? {
          onConnect: () => {
            if (current !== attempt || connectedAt !== undefined) return;
            connectedAt = performance.now();
            reportStartupTiming();
          },
          onModeChange: ({ mode }) => {
            if (current !== attempt || mode !== 'speaking' || speakingAt !== undefined) return;
            speakingAt = performance.now();
            reportStartupTiming();
          }
        } : {}),
        onError: () => {
          if (current === attempt) report('sdk_error');
        },
        onDisconnect: () => {
          if (current !== attempt) return;
          const connected = state === 'connected';
          if (state === 'connecting') {
            report('disconnected_during_start');
            message = 'Dorian disconnected during setup.' + (reference ? ' Reference ' + reference : '');
          }
          ++attempt;
          session = null;
          state = 'idle';
          if (connected) onFinished(reference);
        }
      });
      if (current !== attempt) {
        await conversation.endSession();
        return;
      }
      session = conversation;
      activeReference = reference;
      state = 'connected';
      onStarted();
    } catch (cause) {
      if (current !== attempt) return;
      const microphoneDenied = cause instanceof DOMException && cause.name === 'NotAllowedError';
      report(microphoneDenied ? 'microphone_permission_denied' : 'start_failed');
      message = microphoneDenied ? 'Allow microphone access and try again.' : 'Could not connect to Dorian.';
      if (reference) message += ' Reference ' + reference;
      state = 'idle';
    }
  }

  async function end(notify = true) {
    // Ignore late callbacks from a connection the user has already ended.
    ++attempt;
    const active = session;
    const reference = activeReference;
    activeReference = undefined;
    session = null;
    try {
      await active?.endSession();
    } catch {
      message = 'The connection ended unexpectedly.';
    } finally {
      state = 'idle';
      if (notify && active) onFinished(reference);
    }
  }

  onMount(() => {
    // Preload code only. The start action and microphone still require a tap.
    if (preloadVoice) void loadVoiceSdk().catch(() => {});
    return () => { void end(false); };
  });
</script>

  <p role="status">{state === 'connected' ? 'Connected to Dorian' : state === 'connecting' ? 'Connecting…' : message}</p>
  {#if state === 'idle'}
    <button class="btn primary" type="button" on:click={start} {disabled}>Talk to Dorian</button>
  {:else}
    <button class="btn" type="button" on:click={() => end()}>End conversation</button>
  {/if}
