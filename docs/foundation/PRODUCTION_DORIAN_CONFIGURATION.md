# Dorian production configuration

This comparison uses Development `fb98d971` and the production Git branch `master` at `f633d523`. It covers repository changes. Check Railway variable names and the deployed commit before promotion.

## Existing production settings

Keep the production database connection, encryption and session secrets, canonical app origin, and working provider credentials. Reuse the configured Foundation app agent, Foundation tool secret, ElevenLabs API key and post-call signing secret. Keep consent and legal publication settings consistent with the live terms. Check the actual production values in Railway without copying secrets into the release record.

## Settings added since the production branch

| Setting | When to set it |
| --- | --- |
| `RELISH_FOUNDATION_DORIAN_AUTO_LU=YES` | Enable automatic Living Understanding saves and recall for Foundation calls. Omit to use the existing review flow. |
| `RELISH_FOUNDATION_DORIAN_PHONE_AGENT_ID` | Set to the production ElevenLabs phone agent to route direct telephone calls into Foundation. Use an agent distinct from the app agent. |
| `RELISH_DORIAN_PHONE_FIRST=YES` | Allow previously unknown callers to create phone-first Foundation accounts. Requires a deliberate enrolment choice. |
| `DORIAN_PHONE_POLICY_VERSION` | Set to the published Dorian Kreed phone policy version if using the branded terms and privacy pages. Omission uses the configured Relish policy. Keep the version consistent with the legal documents and acceptance records. |
| `RELISH_FOUNDATION_DORIAN_CONSOLE=YES` | Use published Foundation Agent Console wording. Requires the existing control plane configuration and appropriate production snapshots. |

For an in-app release with automatic saves and built-in wording, the only new flag in this table is `RELISH_FOUNDATION_DORIAN_AUTO_LU=YES`. For the direct Foundation phone flow with the branded phone policy, also set the production phone agent and published policy version. Set phone-first enrolment and Foundation Console wording according to the launch scope.

The console refresh override `RELISH_CONTROL_PLANE_REFRESH_SECONDS` defaults to 60 seconds with this cleanup. Existing overrides still apply. Database keep-alive is opt-in. After confirming which jobs run in production, check the Railway variables for legacy `RELISH_PHONE_AUTO_LU` and `DB_KEEPALIVE_ENABLED`. Development webhook dispatch currently has an environment-specific switch in code. Production still uses its existing Foundation polling runner and may keep Neon active.

## Database release check

Four migration directories exist on the compared Development branch that are absent from the compared master branch:

- `20261124010000_dorian_foundation_telephone`
- `20261124020000_dorian_phone_first`
- `20261201010000_dorian_analysis_progress`
- `20261201020000_dorian_live_findings`

Compare these with the actual production migration ledger before promotion. The configuration cleanup itself adds no migration. Check one in-app call and its next-call recall. If enabling Foundation phone, also check production proxy routing, the signed post-call webhook, consent and next-call recall for a test caller.
