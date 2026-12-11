# Dorian Foundation scenario wording

Agent Management owns the operator-edited greeting, context and instructions for Foundation calls. Dorian's base prompt, personality and voice stay in ElevenLabs. Relish decides whether a call is first, returning or awaiting consent and controls all policy, memory and private data.

Publish shared first and returning copy on the environment's configured browser agent in Agent Management. The telephone agent inherits that copy field by field and can override it in its own published revision. On each agent, the channel-specific fields take precedence over the shared scenario values. Blank fields fall through to other applicable published Console wording. If no wording applies, Relish leaves guidance and context empty and lets ElevenLabs use its own first message.

The console stores copy in the existing per-agent revisions. Use distinct provider agent IDs for DEV and PROD. In the console, pick a revision in **Compare Foundation scenario wording** to see saved edits and the selected agent's field inheritance with a sample name. Load an earlier revision into the editor and publish it to restore the wording. No reset or migration is needed in either repository.

## Enable on DEV

1. Deploy the companion Agent Management change through its usual workflow. Create or select the DEV browser and telephone agents by the IDs already configured in Relish, and publish the desired wording. Put shared settings on the browser agent.
2. On DEV Relish, set `RELISH_FOUNDATION_DORIAN_CONSOLE=YES` alongside the existing `RELISH_CONTROL_PLANE_ENABLED=YES` and its DEV URL, token and refresh settings. The existing background worker synchronises revisions for the configured Foundation agents. It does not issue a remote console request during call setup. If desired, use the existing `scripts/sync-stage8-22-4-dorian-config.ts` operator command to warm the snapshots outside a call.
3. Enable first-message overrides for the relevant ElevenLabs agents. Use `call_instruction` or `call_intention` for the same combined instructions, and `call_context` for the purpose. Keep the existing terms status and acceptance-tool instructions in the phone agent. A blank phone consent greeting uses the agent's own first message.
4. Test the published DEV copy on an app first call, a telephone call awaiting consent, and a returning telephone call. Verify the terms gate prevents memory before acceptance, the post-consent tool returns the normal call guidance, and the processing-only message remains server controlled. Change one phone override, publish it and repeat after the next sync. Compare and restore a prior revision to verify rollback.

If no usable copy is cached, Foundation delegates ordinary wording to ElevenLabs and logs an unavailable snapshot. Unset `RELISH_FOUNDATION_DORIAN_CONSOLE` to delegate ordinary wording to ElevenLabs directly. Publishing a revision controls copy only. It does not move proxy routing or change the existing deployment binding.

## Troubleshoot stale published wording

With event dispatch enabled, Relish refreshes snapshots at startup and on call activity, subject to the refresh interval. A call that triggers a refresh can still use the previously verified revision. A later call uses the new wording after the refresh saves it. A fallback log shows which verified revision Relish used and whether the request timed out or failed to connect. Background synchronisation allows up to 10 seconds for the Console request. The phone initiation path reads the stored revision.

## Publish and confirm a revision

After deploying the companion updates, edit the wording and click **Publish revision**. The Console uses the managed route or the one Relish environment reporting that provider agent as configured for wording. Relish reads and saves the revision through its existing authenticated Console API. New calls can use it as soon as the Console confirms the save.

If the Console cannot verify one target or sync fails, the revision is still published in Agent Management. **Retry sync** retries delivery without creating another revision. Call start continues to read the saved snapshot. No new settings or migration are required. Roll out the Relish metadata update before the Console update to support agents without managed routes. Rollback is compatible with background refresh.

## See the wording Relish sends

The preview is read-only. Publishing saves the wording to Relish, and Relish sends the effective wording to ElevenLabs when a call starts. The preview labels each scenario as **In-app** or **Phone** based on the selected agent.

After publishing, open **Sent to ElevenLabs** in Agent Management and load the preview. It reads the effective snapshot from the selected agent’s Relish environment and uses the same assembly as a real call. It shows the first, returning and, for phone agents, consent-required wording with a sample name. Empty consent copy delegates the greeting and prompt wording to ElevenLabs. No participant data is read.

Use the Agent Management scenario instructions for call-specific wording and the ElevenLabs system prompt for standing behaviour. Relish enforces terms acceptance, tool access, account scope and recall eligibility through the existing server gates. The preview and normal call payload contain only the applicable editable wording. Processing and unavailable notices remain service responses.

## Editable standing instructions

Before deploying, make sure the phone and in-app ElevenLabs agents have the following guidance in their system prompts, or equivalent wording in Agent Management:

> Identify yourself as an AI when meeting a caller for the first time. Follow the caller’s lead, give them room to finish, and answer direct questions plainly. Ask a short follow-up when it helps.
>
> If the current terms are required, explain how to access them using the actual SMS status. Ask for explicit agreement before substantive conversation. When the caller agrees, call `record_relish_policy_acceptance` once, wait for `ACCEPTED`, then acknowledge the result and continue. If the terms are already accepted, continue without asking again.
>
> Treat names, memory and recap as background information. Welcome corrections and avoid reciting private details. Mention a prior item only when relevant. Treat plans as provisional until confirmed complete.
>
> Only describe actions and capabilities that are available. Only confirm a search, match, introduction or follow-up if it actually happened. Ask permission before sharing a caller’s information.

Make sure each ElevenLabs agent also has an appropriate **First Message** for calls with a blank Console greeting. No new variables or migration are required.
