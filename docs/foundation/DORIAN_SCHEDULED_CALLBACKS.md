# Dorian scheduled callbacks (VAL-9)

Dev pilot. During a consented Dorian phone or in-app call, the participant can request one callback to their verified Relish mobile. Relish confirms the booking after QStash accepts its one-off delivery. The outgoing call uses the existing Foundation account, consent, recall and ElevenLabs SIP path. A browser caller needs current Dorian telephone consent as well as browser consent.

## Relish Dev settings

Keep the same ElevenLabs API key, Dev telephone agent and `ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID` that passed the VAL-6 self-call. Set `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` from the same QStash environment. The callback routes are available on the canonical Dev host. Apply the additive migration `20261211030000_dorian_scheduled_callbacks`. For a local development database use `npx prisma migrate dev`.

The feature uses a QStash deliver-at timestamp for each booking, plus a best-effort wake-up request 30 seconds earlier if time allows. The wake-up opens the service and database connection and does not dial. The Railway Serverless setting can stay as it is. QStash receives an opaque booking ID and action, with no name, phone number, account ID or memory. The receiving route verifies QStash’s signature, destination and body. Relish saves the time and channel proof; deleting the source call cascades to its booking.

## ElevenLabs Dev agent tool

Create a webhook named `schedule_dorian_callback` with **POST** to `https://relish-proxy-server-production.up.railway.app/api/webhooks/elevenlabs/tools/schedule-dorian-callback`. For Dev, use `ELEVENLABS_TOOL_SECRET` as the bearer header. Keep execution **Immediate** so the agent waits for the result before confirming a booking. The proxy routes a call using its starting agent and the conversation ID it recorded at initiation. Relish validates the routing agent against the authorised call. Booking is enabled in Dev only. For calls initiated directly on Dev without a proxy route, use the original `https://dev.relish.live/api/webhooks/elevenlabs/tools/schedule-dorian-callback` endpoint.

| JSON field | Value |
| --- | --- |
| `agent_id` | String body parameter from ElevenLabs dynamic variable `system__agent_id`. Required through the proxy. |
| `conversation_id` | Dynamic variable `system__conversation_id` when using the proxy. It must match the ID pinned at call initiation. The direct endpoint also accepts Relish's `conversation_id` variable. |
| `relish_network_session` | Dynamic variable `relish_network_session` provided by Relish |
| `confirmed` | Boolean. Send true only after the caller confirms the time |
| `delay_seconds` | Optional positive integer for a relative time, such as 300 for five minutes |
| `scheduled_at` | Optional ISO 8601 time with offset for a specific clock time, such as `2026-12-12T15:10:00+11:00` |
| `time_zone` | The caller’s IANA time zone, such as `Australia/Melbourne`. Required with `scheduled_at` |

Send either `delay_seconds` or both absolute fields. Omit the unused fields. Set the system prompt timezone in ElevenLabs for local date interpretation. Confirm which time zone the caller means if it is unclear.

Suggested prompt wording:

> When the caller asks you to call back, confirm the time. For a clock time, confirm the date, time and time zone as needed. Call schedule_dorian_callback only after they agree. Only say it is booked when the tool returns BOOKED. If it returns ALREADY_BOOKED, tell them the time already booked. If it returns another status, explain that the callback could not be confirmed. The callback uses their verified Relish mobile.

## Hosted Dev acceptance

For a tool response of `401 UNAUTHORISED`, search the Relish Dev deployment logs for `[Dorian callback] Tool authorization rejected`. The reason records a missing server secret, missing Authorization header, invalid bearer format or token mismatch. The log contains no credentials or call data. For `400 INVALID_REQUEST`, search for `[Dorian callback] Tool body rejected`. It logs recognised field names and validation codes only. For the relative-time test, set `confirmed` to a JSON boolean and `delay_seconds` to a JSON integer. Omit the absolute-time fields entirely. For `BOOKING_UNCONFIRMED`, search for `[Dorian callback] QStash publish failed` and check the entry with `action: 'dial'`. Relish logs the HTTP status, a timeout or network error, or an acknowledgement with no message ID. Provider response bodies and credentials stay out of the logs.

1. From the verified mobile, call Dev Dorian and say “Call me back in five minutes.” Confirm when asked and listen for the booking acknowledgement.
2. End the call and record the confirmed time and first ring time. Answer and check that Dorian can pick up what you discussed. Check that the conversation appears as **Outbound telephone** for the same account. Repeat with Railway Serverless enabled if both hosting modes need live verification.
3. Use a specific clock time and time zone in a second test. QStash’s delivery log shows when it reached Relish. The booking record has `scheduledAt` and `dispatchStartedAt` for comparison with the first ring.
4. Simulate a call still in progress at the due time. Relish can retry a busy account briefly and stops starting calls once 60 seconds have elapsed. A missed callback is never dialled later. Unknown provider results are never automatically redialled. If response acknowledgement is lost, an already accepted single booking may still ring.

The pilot allows one booking per source conversation. Booking limits follow the configured QStash plan. The booked time is when Relish aims to start dialling. Provider response and mobile ring times can vary. Rollback can leave the unused callback table in place, but any pending QStash jobs should be cancelled before re-enabling dispatch. Hosted Dev and real provider acceptance are pending.
