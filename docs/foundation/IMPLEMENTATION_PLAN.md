# Foundation implementation and user rollout

Updated: 2026-11-09. D-029 production-base work below is the next delivery priority; earlier stage descriptions retain historical evidence. F-201 merged via PR #14; DEV inventory/restore evidence is recorded in CURRENT_STATE. F-202 merged via PR #15 (`2d6d1a3`) with operator-confirmed DEV deployment and smoke checks. F-203 merged via PR #16 (`bdd5ef8`), with operator-confirmed DEV smoke success. F-204 merged via PR #17 at `33f87f3`. F-205 merged via PR #18 at `8d895f8`. F-206 merged via PR #19 at `7b92036`; DEV verification is pending. P-301 merged via PR #20 at `9aeac97`; P-302 and P-303 are merged; P-304 is merged; P-305 is merged. Backlog identifiers are not GitHub issue numbers.

## Production-base backlog (D-029)

Accepted 2026-11-08: [ordinary production onboarding](../DECISION_LOG.md#d-029-ordinary-onboarding-and-an-incremental-production-launch) supersedes invitation cohorts and generated test accounts as the product launch mechanism. Establish the actual production app for new users, verify in DEV first and add features incrementally. Reuse the foundation and existing screens; preserve legacy Brokerage, custody and independent private histories. GPT-6.1 Sol High is recommended for the authentication/provisioning boundary work.

| Item | Minimum work / reuse | Acceptance and status |
| --- | --- | --- |
| PB-001 Ordinary signup and provisioning | Reuse register, Google callback and Foundation provisioning | Implemented in `fb0d3d5`. Isolated route/Prisma coverage exercises ordinary password and Google signup, rollback, duplicate requests, independent account identity and explicit publication. |
| PB-002 Environment-aware capabilities | Keep ordinary admission independent of all internal tools and isolate optional features | Core signup and capture run with no DEV flags. Reciprocal verification retains the canonical DEV target and provider controls while acceptance is open. The profile UI and server block Foundation access to legacy-only entry points. |
| PB-003 Core user journey | Reuse profile review/QR, private People, voice notes and privacy operations | Isolated verification covers unpublished denial, explicit publication, QR/manual capture, private transcript and summary save, cross-owner denial, logout and retrieval. Existing note suites exercise transcription and summary with simulated providers. Self-service password recovery and real device/provider acceptance remain open. |
| PB-004 Promotion preparation | Validate migrations, hosted recovery, privacy operations and provider settings | No hosted verification, deployment or production data access in this branch. The target migration inventory, hosted backup/restore, operational support and provider/device evidence remain required before promotion. |

No new Prisma migration. Five existing migrations differ between development `61e3356` and master `b58ba02`; the deployed target history remains unverified. Existing accounts are not enrolled or moved. After new Foundation writes, recovery must retain their custody, privacy operations and compatible readers. Pause affected writes and roll forward as needed.

Stage register, 2026-11-09. `feature/production-base-onboarding` is implemented on top of `development` at `61e3356`. Ordinary password and Google onboarding were exercised using separate origin configurations against an isolated synthetic database. Internal DEV setup, legacy storage routing and Brokerage regression coverage remain in the existing suites. Hosted deployment status and acceptance are tracked separately. Live Google callback, microphone/audio and summary delivery need approved DEV acceptance. The note transport still uses process-local jobs and temporary audio; verify single-instance or sticky routing as part of that acceptance.

Local evidence on Node 22 includes the isolated Foundation/route suites, 36 PostgreSQL 18.6 schema/provisioning checks and 23 PostgreSQL exchange checks. The production build, Chromium native-form checks and Svelte diagnostics passed. A Chromium smoke run against the built app exercised password signup, unpublished denial, publication, QR capture, a simulated microphone, transcript processing, editable summary, logout and private retrieval. Six older source assertions in the Dorian, Network and capability suites also fail on the unchanged development baseline. Provider calls were simulated and database checks used disposable local stores.

Follow-up on `feature/production-account-exchange` from Development `ff3b4066`. PB-003 adds self-service password recovery and public vCard URLs. PB-004 adds an explicit production path for verified v2 exchange. One additive password-reset migration, with no backfill. Isolated service tests use synthetic providers. Live email/SMS, iPhone and Android import, and hosted production readiness checks remain pending. See [rollout and recovery](PRODUCTION_EXCHANGE_AND_RECOVERY.md).

Brokerage cutover follow-up on `feature/disable-brokerage-in-relish` from Development `5da72d4a`. The Relish release disables legacy CRM entry points and lead claiming. The separate service and database are operator-reported. No migration or data rewrite. Preserve the existing database and defer cleanup until the separate service has been verified. PB-004 still requires hosted provider/device checks and target migration and rollback review.

## Release sequence and evidence gates

| Stage | User outcome | Engineering work | Release gate |
| --- | --- | --- | --- |
| 1: design | Clear direction | Domain, decisions, policy, implementation backlog and developer guidance | Documentation reviewed and merged; physical design questions explicitly queued |
| 2: foundation | Internal proof, no new-user rollout yet | Additive schema, identity/auth isolation, policy, evidence and subject services | Private end-to-end slice plus adversarial custody tests and migration rehearsal |
| 3: production base | Ordinary signup, private People, capture and note retrieval | PB-001..004 adapt current UI and provisioning onto the foundation | Normal onboarding and enabled mobile/provider flows work; privacy, recovery, migrations and compatible rollback verified |
| 4: continuing sharing | Claim exchange and receive authorised profile updates | Secure claims, directional grants, restricted projections, unlink/revoke | Full lifecycle and abuse/race tests; no private-note exposure |
| 5: private understanding | Recall useful information across one's relationships | Evidence-backed statements, correction, private retrieval; owner-private relationship understanding | Source inspection/correction works; retrieval boundaries verified |
| 6: relationship understanding | Explore relationship patterns and commitments | Selected contributions, separate perspectives, versioned joint acknowledgement | No inference presented as agreement; no hidden disclosure |
| 7: permissioned discovery | Explore support and introductions across accounts | Approved discovery projections and introduction protocol | Current permission at search and delivery; withdrawal and usefulness demonstrated |

Stages are dependency gates, not dates. D-029 replaces selected-cohort admission with normal production onboarding and incremental feature availability; PB-001..004 are the immediate work. Preserve existing legacy flows and their data boundaries during the transition. Do not represent legacy storage as using the new foundation. Dorian voice infrastructure can continue independently, but new ingestion must not silently write both domain models.

## Stage 2 backlog: base architecture

| ID | Dependency | Source touchpoints / proposed work | Acceptance evidence |
| --- | --- | --- | --- |
| F-201 Physical design and inventory | Stage 1 | Inspect `prisma/schema.prisma`, migrations, `src/lib/server/core/{identity,accessPolicy,contextSpace,relationshipRepository}.ts`, all auth claim hooks. Draft exact model/constraint mapping and legacy/new ownership matrix. Inventory data counts/ownership with authorised non-content queries, not exports. | Reviewed model diagram and field definitions; custody, typed subjects, relationship participation, identity-link reversal and deletion semantics specified; no destructive assumptions |
| F-202 Additive schema and migration rehearsal | F-201 | New foundation primitives in Prisma/migrations: private people, protected person/relationship subjects, perspectives, source versions and segments; minimal statement/derivation support. Reuse User/Person only where semantics fit. Defer full discovery/grant machinery to its stage. | Migration applies to isolated representative DB, constraints reject invalid references, restore/retry demonstrated; legacy rows/IDs unchanged |
| F-203 Isolate account provisioning | F-201, before cohort activation | `src/routes/auth/register`, `login`, `google/callback`, magic-link and identity-claim entry paths; `src/lib/leads/link.ts`; `src/hooks.server.ts`. Explicit server-side cohort/domain dispatch and idempotent new-domain provisioning. | Password/Google/other supported entry paths tested; new cohort does not trigger legacy reciprocal-contact claims; legacy behaviour deliberately preserved |
| F-204 Domain policy and repositories | F-202 | Proposed `src/lib/server/foundation/` policy/people/relationships/evidence modules; reuse encryption primitives and existing custody test cases. | All reads/writes/jobs resolve authority on server; forged IDs and cross-owner references fail, including relationship member metadata |
| F-205 Evidence and understanding subject slice | F-204 | Adapt concepts from `core/interactions.ts`, `noteRevisions.ts`, `datingTranscriptImport.ts`, `knowledgeSuggestionQuality.ts`; do not repoint legacy LU tables without migration design. | One source can concern a person and a relationship; perspective distinct from subject; correction preserves anchors; segment cannot reveal parent source |
| F-206 Internal integration and transition rehearsal | F-203, F-205 | Thin route/service integration using representative accounts; pin an authoritative storage path per cohort. | Create person -> source -> supported statement -> read/correct; unauthorised second account denied; legacy Brokerage/capture regression evidence; documented rollback |

F-201 now specifies physical naming, existing Person compatibility, subject-reference constraints, encryption/index strategy, account/record deletion, and persisted new-domain enrolment in the linked physical design. These are bounded implementation decisions, not gaps to fill through ad hoc route code. Bring changes to accepted product semantics back for a decision. Development database migration execution and any live deployment still require the authorisation specified in AGENTS.md.

## F-201 result and next implementation

Physical decisions are now specified in [PHYSICAL_MODEL.md](PHYSICAL_MODEL.md): retain shared User and legacy Person, use a new private vault and typed subject registry, separate perspectives and evidence versions, enforce compound custody FKs and explicit SQL invariants, and isolate routing through server-side enrolment. The [dependency inventory](DEPENDENCY_INVENTORY.md) identifies auth side effects, default-space triggers, ORM guard coverage, UI adapters, legacy jobs and data ownership.

F-201 design/source inventory merged via PR #14. Operator supplied DEV inventory, migration parity and snapshot/restore rehearsal; see [CURRENT_STATE](../CURRENT_STATE.md). Three legacy Contact links reference missing accounts; no automatic repair or reuse is authorized.

F-202 merged via PR #15 at `2d6d1a3`. Its 15 additive tables passed 23 embedded schema and 25 PostgreSQL 18.6 concurrency tests. Operator confirmed DEV migration/deployment and existing login/People/share flows. Exact running SHA is not independently attested. No PROD rollout or foundation cohort activation.

F-203 implementation and acceptance evidence: [F203_PROVISIONING.md](F203_PROVISIONING.md). Shared authentication checks and internal idempotent preparation merged via PR #16. All enrollment states suppress legacy automatic claims; private routing fails closed for ACTIVE/SUSPENDED pending new adapters. No new migration, public enrollment entry point or activated users. PostgreSQL 18.6 CI run 41898613496 passed all 21 F-203 tests, including real overlapping transactions, on `6fe087e`. PR #16 merged at `bdd5ef8`; operator confirmed DEV login/People/share smoke success.

F-204: owner-private authorization, guarded Prisma access and person/relationship/perspective repositories implemented on the feature branch. See [F204_ACCESS.md](F204_ACCESS.md) for acceptance evidence, scope, lifecycle locks and rollback requirements. No new migration or user activation. PR #17 merged at `33f87f3`; PostgreSQL 18.6 CI run 41911636542 passed all ten F-204 tests, including the transition race, on `77c0d0b`. Svelte check: zero errors/warnings. DEV verification is pending.

F-205 is implemented on `feature/f205-private-evidence`. PR #18 merged at `8d895f8`; DEV verification is pending. CI run 41954241665 passed all 87 foundation tests on `2ee0634`, including eight F-205 cases. See [scope, acceptance and rollback](F205_EVIDENCE.md). F-206 implements the [integration and transition rehearsal](F206_REHEARSAL.md) on `feature/f206-transition-rehearsal`. PR #19 merged at `7b92036`. CI run 41957382850 passed all 95 foundation tests on `7b606c2`. Stage 2 technical rehearsal passed; DEV verification is pending. P-301 directory and person details merged at `9aeac97`. See [P-301 scope and acceptance](P301_PEOPLE.md). PR #20 is merged; CI run 41990600972 passed all 104 foundation checks on `4996c98`, and local Node 22 passed 25 focused legacy regressions with zero Svelte errors/warnings. No new migration or cohort activation. P-302 is implemented on `feature/p302-public-exchange`; see [scope and acceptance](P302_EXCHANGE.md). PR #21 merged at `4baa0bf`. PostgreSQL 18.6 CI run 42051104009 passed all 116 checks on `9113b06`; 25 local legacy regressions and Svelte checks passed. No new migration or cohort activation. P-303 is implemented on `feature/p303-private-notes`; see [notes, authority and rollout](P303_NOTES.md). No migration or activation. PR #22 merged at `4b0d7a3`; [CI run 42107460820](https://github.com/BigGuruHere/relationship-os/actions/runs/42107460820) passed all 131 foundation checks on `9114981`, with zero failures/skips. Svelte and 37 focused legacy/shared-audio checks pass locally. DEV/provider/device acceptance remains pending. P-304 is implemented on `feature/p304-profile-continuity`; see [scope and acceptance](P304_PROFILE_CONTINUITY.md). PR #23 merged at `d6950e2`. [CI run 42148654526](https://github.com/BigGuruHere/relationship-os/actions/runs/42148654526) passed 160 checks, zero failures/skips, on `6208c95`. Local focused checks and Svelte pass. No migration or activation. P-305 is implemented on `feature/p305-privacy-operations`; see [scope, limits and restore procedure](P305_PRIVACY_OPERATIONS.md). PR #24 merged at `de9a875`. [CI run 42154492443](https://github.com/BigGuruHere/relationship-os/actions/runs/42154492443) passed all 171 checks on `15087d7`, with zero failures/skips. No migration or activation. Hosted restore/replay, full closure handling and provider retention remain gates to invited rollout. P-306 rehearsal tooling merged via PR #25 at `70649f5`. The operator reported matching baseline and restored counts and successful existing-account DEV smoke checks. The first hosted synthetic seed failed before verified erasure. PR #27 merged the one-account DEV test at `cfbfabe` with 178 passing foundation CI checks. The operator reported the live internal test worked. `feature/p306-dev-pilot-replay` adds the [offline rehearsal](P306_DEV_REHEARSAL.md) on two copies of the post-test snapshot, with local erase/replay proof. No new migration or hosted state change. Rollback of this tooling is to stop using the offline command. Hosted replay, closure/retention and the cohort decision remain pending.

## Stage 3 backlog: simplest usable release

| ID | Dependency | Existing surface to adapt | Acceptance evidence |
| --- | --- | --- | --- |
| P-301 Directory and person details | F-206 | `src/routes/people`, existing directory/notes UI; adapt service boundary rather than duplicate pages | Manual create/search/open works with owner scope; no compulsory context label; uncertain duplicates remain distinct |
| P-302 Public exchange intake | F-206 | `src/routes/u/[slug]`, `share-details`, `core/contactCapture.ts`, `profileOnboarding.ts` | Three-screen flow, vCard, Send/Skip, consent, abuse controls and repeat-visit behaviour preserved; one authoritative capture write; no accidental account link |
| P-303 Notes and retrieval | P-301 | `src/lib/recording/ContactNoteForm.svelte`, relevant recording/upload/transcription endpoints, evidence service | Implemented on feature branch; 15 local checks pass for save/refresh, retries, failures, corrected history and audio authority. Device/provider acceptance remains pending; [scope](P303_NOTES.md) |
| P-304 Profile/auth continuity | F-203, P-302 | `/profiles`, `/settings/profile`, `/share`, auth return/draft flow | Implemented on feature branch. Route and rendering tests cover stable URLs, independent profile selection, unpublished signup and account/profile draft isolation. The publication cleanup follow-up has local Chromium and isolated onboarding coverage with no migration. See [P-304](P304_PROFILE_CONTINUITY.md#profile-publishing-cleanup-2026-11-10). DEV/provider/device acceptance pending. |
| P-305 Operations and privacy readiness | P-301..304 | Account/record access-removal paths, structured redacted diagnostics, backup/restore and support runbook | Foundation archive, review, suspension, erase and disposable restore replay implemented. Hosted restore/replay, full closure handling and verified retention remain open; [runbook](P305_PRIVACY_OPERATIONS.md). |
| P-306 DEV acceptance and launch readiness | P-305 | Existing tests/browser scripts and [recovery rehearsal](P306_DEV_REHEARSAL.md); historical [DEV fixture tooling](P306_DEV_TEST_ACCOUNT.md) is not product admission | Historical internal acceptance retained. PB-001..004 now cover normal onboarding and release acceptance; preserve integration/security, mobile/provider, legacy regression, restore/closure/retention evidence and explicit deployment approval. No invited cohort or special test-account launch prerequisite. |

Start user feedback with task completion, time to first saved person/note, repeat retrieval, failures/duplicates and qualitative usefulness. Collect only necessary telemetry; do not record private note content. Expand based on verified outcomes rather than a fixed signup target. A serious access violation, unrecoverable data loss or unsafe claim behaviour stops expansion and the affected capability.

## Stage 4 backlog

[S-401](S401_EXCHANGE_DESIGN.md) merged through PR #29. Its phone/email revision merged through PR #30. S-402 delivers claim persistence, SMS verification through the existing Telnyx sender and atomic settlement. Email follows through the same channel-aware service. S-403 integrates the existing QR/signup/People experience and two-account DEV setup. S-404 covers recovery, unlinking and DEV acceptance. The Settings preference and continuing updates follow separately. S-401 validation covers document links and source paths, with zero migrations or runtime changes.

The operator deferred hosted erase/replay on 2026-11-07 and requested ordinary testing on DEV. This permits continued DEV feature work. Hosted recovery and closure/retention remain production-readiness work; cohort approval is superseded by D-029 ordinary onboarding.

S-402 is split into S-402a persistence and S-402b service delivery. [S-402a](S402_EXCHANGE_SCHEMA.md) merged through PR #31 at `477adb9` with one additive migration and disposable schema tests. [S-402b](S402_EXCHANGE_SERVICE.md) merged through PR #32 at `dd1d7d0` with SMS challenge delivery, settlement/association records, persistent budgets and privacy integration. Its additional migration brings the schema to 109 migrations / 20 foundation tables. Guarded service, expiry, erasure, concurrency and rollback tests provide acceptance evidence; PostgreSQL CI status is in the PR. [S-403](S403_EXCHANGE_BROWSER.md) merged through PR #33 at `0b3444a` with opt-in DEV browser integration, request-time expiry cleanup, two generated test accounts and atomic allowlisted new-signup admission. No new migration; disable browser activation for application rollback while retaining compatible privacy services. Browser/cookie/auth/admission tests provide automated evidence in the PR. Live two-account mobile/SMS acceptance remains pending. Cohort and live delivery acceptance remain pending. Application rollback retains the empty additive schema.

## Migration and rollback strategy

1. Inventory existing data and dependent jobs; preserve legacy Brokerage by default. Keep authentication identity separate from domain enrolment.
2. Use additive migrations first. Rehearse on isolated representative data and record backup/restore evidence before authorised DEV execution.
3. Activate new-domain routing for explicitly enrolled accounts/capabilities; persist the choice server-side. Anonymous captures resolve the profile owner's domain, not a caller-provided flag.
4. For any migrated private pilot record, retain a protected legacy-to-new mapping, original IDs/provenance, counts and verification evidence. Copy idempotently under a controlled write pause or explicit handoff; then select one writer. Brokerage is excluded unless separately requested.
5. Before new writes, rollback can disable the cohort switch. After new writes, do not route users back to stale legacy storage: disable affected writes, retain access through the compatible reader where safe, and roll forward or perform a separately tested reverse migration. Never drop new tables as routine rollback.
6. Keep compatibility adapters until consumers and background jobs are accounted for. Retirement is a separate approved task with retention and restoration decisions.

## Documentation and stage completion

Each item updates current state and this item's status in the same implementation PR. Record branch/commit, tests actually run, migration requirement, rollout/cohort scope and remaining limitations. At merge update the integration status; at deployment record environment, deployed commit, migration version, smoke evidence and rollback route. Merge is not deployment.

Use the [developer guide](DEVELOPER_GUIDE.md) for PR evidence. Stages 4-7 get a source-grounded backlog before implementation; they are not permission to build the full future system during stages 2-3.

### QR exchange voice-note follow-up

The `feature/people-recency-exchange` branch preserves pending exchange returns on generic auth URLs and orders P-301's bounded directory by record modification time. Targeted route and isolated database tests cover continuation and page boundaries. No migration. Roll back with a code revert. Hosted device acceptance remains separate.

On `feature/clean-exchange-followup`, the two participants can go directly to the existing private voice recorder or return Home. The Share screen polls only for a fresh receipt for the selected profile in the signed-in owner's active Foundation vault. Acceptance covers saved-contact and claim receipts, owner isolation and the two prompt variants in disposable database and render tests. Hosted two-device acceptance is pending. Rollback is a code revert. There is no migration or activation change.

### Dorian web note intake

On `feature/dorian-person-note-quality`, P-303 reuses transient draft-processing authorization and the existing summary provider to produce a person-centred note. Isolated acceptance covers per-call initiation, caller-only model input and editable fallback. Live DEV acceptance remains pending. No migration or activation change.


P-303 gains an owner-only DEV conversation draft adapter on `feature/dorian-people-note`. Isolated tests cover the server-issued conversation, exact owner and person, review before save, save replay, and discard. Live provider and device testing remain pending. No migration. Revert the application change to remove the new entry point.

### Living Understanding from saved notes

`feature/note-understanding-review` connects P-303 notes to F-205 statements for owners on DEV. Accept when a general preference, reported view of the other person and relationship-specific want remain distinct, approved passages are exact, retries are idempotent and corrections make old support ineligible. No migration. Revert the application entry point to stop further writes while retaining versioned records. Hosted acceptance is pending.

[LUR-1](LUR1_CONTRACTS.md) merged in PR #66 at `f79cd8af`. [LUR-2](LUR2_PERSISTENCE.md) merged in PR #67 at `b855aa45` with guarded conversation, presentation and topic persistence. Existing notes and approvals remain readable in their original form. [LUR-3](LUR3_SEMANTIC_ASSESSMENT.md) merged in PR #68 at `992a8121` and connects the semantic process to current source packets and snapshot repositories. [LUR-4](LUR4_OWNER_REVIEW.md) exposes owner review and history behind the DEV opt-in.

## Stage register

| Stage | Designed | Implemented | Validated | Merged | DEV / PROD |
| --- | --- | --- | --- | --- | --- |
| 1 | Documentation package | Documentation only | 37 relative links and diff checks passed in PR #13 | PR #13, `d789464` | No deployment applicable |
| 2 | F-201 merged; DEV operator inventory recorded | F-202 through F-206 merged | F-202: 23 schema + 25 concurrency; F-203: 21 tests; F-204: ten tests; F-205: eight tests including competing corrections; F-206 journey and handoff race passed in CI | F-202 PR #15; F-203 PR #16; F-204 PR #17 merged; F-205 PR #18 merged; F-206 PR #19 merged | F-202/F-203 DEV operator-confirmed; F-204 DEV unverified; F-205 DEV unverified; F-206 DEV unverified; PROD unverified |
| Production base | D-029 accepted; PB-001..004 above | Ordinary signup, private provisioning and core routing on `feature/production-base-onboarding` | Isolated PostgreSQL, route, browser and type checks; password recovery and hosted acceptance pending | Development integration PR from `61e3356` | Hosted acceptance pending |
| 3 | Backlog and gates | P-301 through P-305 merged; P-306 DEV test login merged and operator-confirmed; hosted replay command on feature branch | Nine P-301 checks and 104 total foundation CI checks pass; P-302 included in 116 passing foundation CI checks, zero skips; P-303 included in 131 passing foundation CI checks; 37 local legacy/shared-audio checks and Svelte pass; P-304 included in 160 passing CI checks; P-305 included in 171 passing CI checks with disposable restore and PostgreSQL erasure; P-306 included in 178 passing CI checks; local disposable restore replay verified | P-301 PR #20; P-302 PR #21; P-303 PR #22; P-304 PR #23; P-305 PR #24; P-306 PRs #25-27 | DEV restore baseline matched; existing-account and internal pilot smoke operator-confirmed; hosted replay, detailed device/provider and closure evidence pending; no invited cohort activation |
| 4 | S-405a design merged in PR #37 | S-405b-d merged in PRs #38-40; diagnostics in PR #41; S-405e planned | Isolated exchange tests and Chromium native-form checks pass | Development `61e3356` | DEV intake/SMS operator-reported; complete phone/email/device acceptance pending |
| 5-7 | Direction and gates only | No | No | No | Not deployed |
| LUR-1 | Preservation assessment in PR #65; physical handoff in [LUR-1](LUR1_CONTRACTS.md) | Shared validators, typed contracts and fixtures on `feature/lu-contracts-extraction`; zero schema changes | Focused deterministic checks and unchanged legacy baseline failures; see linked validation | PR #66, `f79cd8af` | Hosted verification pending |
| LUR-2 | [Persistence and operation contract](LUR2_PERSISTENCE.md) | Private source and summary save/reload, topic revisions, approval transactions and erasure | Isolated migration, route and repository acceptance, including PostgreSQL CI | PR #67, `b855aa45` | Existing owner-only DEV entry point, hosted acceptance pending |
| LUR-3 | [Semantic assessment and provenance](LUR3_SEMANTIC_ASSESSMENT.md) | Internal first and longitudinal assessment, audit, repair and candidate resume | Synthetic parity cases and guarded repository integration | PR #68, `992a8121` | Eight Railway DEV semantic tests passed per operator. Live quality replay pending. |
| LUR-4 | [Owner review and history](LUR4_OWNER_REVIEW.md) | Grouped review, wording audit, explicit disposition and eligible history. Writing preview merged in PR #80. Topic-first self workflow on `feature/lu-self-topic-workflow`; acceptance below. | Disposable database and Chromium coverage for owner review. Synthetic comparison of identical outlines, evidence and audit. | PR #69, `b5f133b3`. Composition and citation repair in PRs #78 and #79. Writing preview PR #80, `fbf7bcec`; self workflow pending. | Three-case DEV quality replay pending. Production activation deferred. |

S-403 DEV acceptance correction (2026-11-07): operator confirmed deployment and one-way intake, but claim native forms failed origin validation. `fix/profile-publish-exchange-origin` corrects referrer policy and improves publication visibility. Focused regressions and native Chromium CI cover the fix; no migration, schema rollback or live send. See [acceptance fixes and operational diagnosis](S403_DEV_FIXES.md). Both-direction live SMS acceptance remains pending.

S-403 pre-SMS follow-up (2026-11-07): after PR #34 merged, the operator still reports a generic service failure before SMS. Live cause is unconfirmed. `fix/exchange-send-diagnostics` adds fixed reason/operation logging with page references and canonical configured-phone comparison. Focused privacy/normalization/service tests plus CI provide instrumentation acceptance; the next DEV event is still needed for diagnosis. No migration or schema rollback. See [send diagnostics](S403_SEND_DIAGNOSTICS.md).

S-403 code-input correction (2026-11-07): operator confirmed SELF_EXCHANGE was resolved by separate test logins and SMS delivery succeeded. Browser rejected code input because Svelte interpolated the quoted regex quantifier. `fix/exchange-code-input` uses a literal string expression and adds rendered/native six-digit submission tests, including leading zero. No migration or schema rollback; application-only rollback. Full live settlement still awaits operator retest after merge/deployment.

## Guest sharing follow-up


Email-first guest verification is implemented on `feature/email-first-guest-verification` from Development `87f9205c`. It supersedes phone-first for v2 continuations. The existing email-code provider, guest route, proof registry and exact-submission settlement are reused. One additive migration distinguishes Google mailbox authority, with no backfill. Existing rows remain readable on application rollback. Isolated service checks use simulated providers. Hosted DEV acceptance and consented correction of previously sent details are pending.


Implemented on `feature/guest-sharing-account-verification`, based on Development `169bece`. Guest Send requires an email or mobile. On authenticated v2 continuation, the published card is saved immediately with published-profile provenance. The account verification page presents mobile when supplied, and email for email-only intake. Only current proof of that required submitted channel can settle the visitor's account association. Pending secondary channels and both parties' private notes remain independent. No schema migration. Local auth/capture and isolated service tests cover early card visibility, priority, retries and the pending/verified boundary. Hosted DEV rollout and acceptance are pending. This changes the S-405d guest flow while retaining the existing DEV gate and legacy v1 protocol.

Guest verification follow-up on `fix/guest-verification-entry`: skip the intermediate signed-out page while retaining the exact exchange continuation and the signup/sign-in choice. A competing verified channel receives an actionable conflict message. The database guard remains authoritative and a rejected verification rolls back proof and challenge consumption. Request, dispatch, verification and settlement diagnostics identify their own stage. No migration. Local validation passed 71 checks, Svelte diagnostics and the Chromium form suite. Hosted acceptance remains pending.

## S-405 revised exchange backlog, 2026-11-07

[S-405 account channels and simpler exchange](S405_ACCOUNT_CHANNELS_AND_EXCHANGE.md) is the controlling design correction to S-401. Runtime baseline is development `4a4ddb2`, including PR #36. Existing email delivery remains a stub; the account-channel registry is absent. No current capability is inferred from the accepted design.

| Item | Status | Acceptance / migration / rollout |
| --- | --- | --- |
| S-405a Architecture and source assessment | Documentation on `feature/account-channel-exchange` | Source-grounded design, relative links and diff checks; zero migrations/runtime changes; no DEV/PROD change |
| S-405b Owned-profile confirmation | Implemented on `feature/s405b-profile-exchange`; unmerged, DEV pending | Select/create profile, exact preview, no SMS, atomic reciprocal saving, native browser and privacy/race tests; inspect settlement SQL before deciding additive migration |
| S-405c Account channel registry and SMS lifecycle | Implemented on `feature/s405c-account-channels`; not merged/deployed | Independent encrypted channels/proofs, guarded settings, revoke/reverify and cleanup; additive schema with constraint/concurrency tests; DEV only |
| S-405d Guest claim reuse and email | Implemented on `feature/s405d-guest-assurance`; not merged/deployed | Exact-submission match, retained assurance, independent email/phone states, real email adapter and hardened Google proof; provider setup and authorised DEV email acceptance required |
| S-405e Combined acceptance and recovery | Planned after b-d | Complete existing/new user cases, expiry/conflicts/privacy and mobile acceptance; S-404 recovery obligations included; no automatic PROD promotion |

S-405a uses Astra Medium for architecture; b-e recommend 6.1 Sol High. Rollback for this documentation stage is documentation-only. Runtime stages retain compatible readers/privacy handlers and additive tables after writes; no fallback to legacy Brokerage. Ordinary feature testing remains on DEV, with the separate hosted recovery exercise deferred to production readiness. Stage 4 remains open until runtime and operator acceptance evidence are recorded.

S-405b source and acceptance: [owned-profile exchange](S405B_PROFILE_EXCHANGE.md). No migration: existing PROFILE association and completed exchange constraints suffice. Atomic both-direction saving, preview binding and retry/privacy checks are covered; actual CI evidence is recorded in the PR. Logged-out users can sign in through the existing fixed exchange return to reach selection; DEV acceptance is pending.

S-405c implementation: [account channels and operations](S405C_ACCOUNT_CHANNELS.md). One additive migration (110 total / 24 Foundation tables), no backfill or activation. Guarded account-only settings, SMS proof, revocation, expiry and suspension cancellation are tested; CI evidence belongs in the PR. PR #38/S-405b merged at `42ae818`. DEV phone acceptance and account closure/retention remain unverified; S-405d guest reuse/email is planned.

S-405d implementation: [guest assurance reuse and email setup](S405D_GUEST_ASSURANCE.md). PR #39/S-405c merged at `7205d53`. One additive migration (111 total / 24 Foundation tables), no historic proof backfill. Local service/route/auth tests and type checks pass; PostgreSQL/native Chromium CI is recorded in the PR. Resend key/sender/DEV allowlist and real delivery are operator setup/acceptance, not performed by this branch. S-405e combined recovery/device acceptance remains planned.

S-405d verification diagnostics: operator reported add-stage HTTP 400 after configuring email. `fix/channel-verification-diagnostics` adds safe typed validation/access/storage/provider reasons and support-reference correlation, preserving scope and transport rules. Local 34 focused tests and Svelte pass; CI is recorded in the PR. No migration or schema rollback; application-only diagnostic change. Live cause remains unconfirmed until a fresh operator reproduction.

### LUR-4 topic-first self-understanding slice, 2026-11-15

Implemented on `feature/lu-self-topic-workflow` from `fbf7bcec`. Reuses the established semantic-area discovery/writing prompts and structural principles, connecting them to Foundation self-subject candidates and the existing DEV review. Acceptance evidence: 99 focused synthetic tests and eight disposable DB/route cases, also passed with Chromium native forms. Initial and subsequent self revisions, method-bound retries and unchanged other perspectives are covered. No schema migration; application rollback retains approved data. Owner-only DEV opt-in remains; hosted model-quality acceptance and deployment are pending, and production is not enabled. See [LUR-4 replay](LUR4_OWNER_REVIEW.md#topic-first-self-understanding-2026-11-15). Full restructuring, between-stage selection and additional perspective analysis are deferred.

LUR-4 citation follow-up on `fix/lu-self-topic-citations` from `69419999`: the owner-only DEV workflow retries one out-of-scope citation per affected topic and retains valid sibling previews if the retry fails. Focused tests cover both recovery through structural review and a held run with usable diagnostics. Merged in PR #82 at `5a033344`; a hosted v2 run reached structural review and reported semantic issues. No migration or data rollback is needed.

LUR-4 structural review follow-up on `fix/lu-self-topic-audit-repair` from `5a033344`: one targeted rewrite for supported audit findings, followed by complete validation and a fresh audit. 58 focused tests and eight isolated database tests passed, including persistence and manual approval of a repaired follow-up. Hosted acceptance is pending in the existing DEV cohort. Revert the application change to restore v2 behavior. No migration.

LUR-4 follow-up replay on `feature/lu-dev-transcript-import` from `baa4744e`: add owner-only DEV transcript import to the existing My People review. The isolated database replay submitted two transcripts through the import action, approved the first, analysed the second against it and checked the same topic identity, prior version and both evidence links after manual approval. Eight isolated database cases and 64 focused checks passed. Two legacy source-pattern assertions also fail on the unchanged base. Hosted replay uses the existing DEV gate and remains pending. No migration. Remove the form/action to stop new imports while preserving the reader for saved imports.

LUR-4 discovery validation follow-up on `fix/lu-dev-discovery-validation` from `5e8fc0e1`: restrict follow-up discovery to eligible saved-topic references and current owner turns, then retry at most once if validation rejects the result. Synthetic tests cover recovery and a held result after a second rejection; the isolated database replay verifies repair of a mistaken reference to the existing approved topic. The same DEV cohort applies. Hosted replay pending. No migration; application rollback restores the previous discovery behavior.

LUR-4 excerpt follow-up on `fix/lu-evidence-excerpts` from `737b856c`: prefer exact statement-level excerpts in new topic-first analyses and make longer source context expandable. Synthetic tests cover separate exact spans and whole-turn fallback, and the isolated review replay checks an excerpt survives approval and appears in history. All 60 focused checks, eight isolated database checks (including a Chromium run) and Svelte type checking passed. Hosted replay is pending for the same DEV cohort. No migration. Reverting the application changes leaves stored spans readable.

LUR-4 saved-topic rewrite follow-up on `fix/lu-audit-repair-topic-target` from `5d9f74a1`: apply only prose, meanings and optional new-topic titles in an audit rewrite, with Relish retaining revision metadata. The focused and isolated database replays exercise unexpected effect, time scope, retirement and saved-title fields, then verify a second audit and manual approval. Same DEV cohort. Hosted replay pending. No migration; revert the application behavior without changing persisted revisions.

### LUR-5 browser continuity

Implemented on `feature/dorian-foundation-continuity`. Connect consented Foundation browser calls to the existing topic-first pipeline and operator approval, then provide eligible continuity to the same caller. Verify the two-call and two-account paths and replay the saved v6 case in DEV before pilot activation. The additive call queue migration is required on DEV. Disable the feature to roll back the entry points and worker while retaining records. See [browser continuity](DORIAN_BROWSER_CONTINUITY.md).

Feature branch validation passed with 34 focused tests on disposable databases and simulated providers. Coverage included two Dorian calls, same-account recall, cross-account isolation, operator-only review, evidence from both calls, and a synthetic second audit that held unresolved findings. Type checking passed. Hosted provider acceptance and the saved v6 transcript replay remain pending.

### LUR-5 structural review reuse

Implemented on `feature/lu-structural-repair-resume`. Reuse the earlier structural overlap guidance and area consolidation. The pilot supports a merge of new overlapping draft topics with explicit refs, combined source scope, a rewrite and a fresh audit. Already approved topic identities retain their existing revision semantics. Repeat browser assessments resume at structural review when a compatible encrypted draft checkpoint is available under the same transcript, baseline and current authority. Older failures can generate a checkpoint on their first retry. No migration. Revert the change to restore a full retry. Approved data stays in the existing Foundation stores.

The synthetic regression covers distinct product purposes, an ambiguous reply, a draft merge with supporting evidence and a structural retry. The browser worker fixture covers an encrypted checkpoint that stays internal and an independent approval gate. Replay the same private Relish and Dorian conversation on DEV to compare topic coherence, temporal and speaker attribution, and retained QR exchange details against the earlier output.

### LUR-5 automatic audit follow-up

Implemented on `feature/lu-automatic-audit-followup`. The v8 self-topic assessment compares the second audit with its earlier repair instructions. If every blocker has an explicit plan for a newly found prose or evidence issue, it repairs the latest affected drafts automatically and checks the full result once more. This uses the existing source scope, audit and overall deadline. Persistent or unplanned findings remain held. The operator retry remains available when replaying a held analysis from its encrypted checkpoint. The browser pilot still requires operator approval to activate understanding. No migration. Rollback restores the earlier repair limit.

Focused cases cover a new omission with the same issue code, held unresolved findings, and the automatic worker path through the approval boundary. A hosted replay of the held product-vision call should verify preservation of the full stated ambition and no claim of an already working capability.

### LUR-5 workflow restoration

| Stage | Status | Acceptance and remaining work |
| --- | --- | --- |
| Whole-inventory impact review and draft restructuring | Implemented on `feature/lu-workflow-restoration`, based on `54f17bc1` | Explicit saved-topic effects, reinforcement fidelity, complete draft-assertion mapping and independent audit; synthetic and isolated persistence checks. Hosted product-vision and successive-call replay pending. |

See [workflow restoration](LUR5_WORKFLOW_RESTORATION.md) for reuse decisions, test scope, checkpoint compatibility, DEV acceptance and application-only rollback. No migration, cohort expansion, automatic approval or deployment accompanies this stage. Existing saved-topic identity restructuring remains deferred.

### LUR-5 Dorian entry and shared policy acceptance

Implemented on `feature/dorian-home-and-shared-terms`. Browser and voice reuse current policy acceptance for the same account. Isolated checks exercise reuse in both directions, a later browser session, account separation, stale terms, and cross-origin rejection. The legacy inbound phone path uses provisional caller identities. Hosted browser and QR signup acceptance remain pending. Revert the application changes to roll back. No migration, cohort change or deployment accompanies this stage. See [browser continuity](DORIAN_BROWSER_CONTINUITY.md).

### Dorian automatic LU saving

Implemented on `feature/dorian-automatic-lu` from Development `65d515c5`. The existing worker applies independently audited self-topic candidates with the existing revision transaction. A claim tied to a held topic must pass a separate audit of the retained draft and its dependencies before it can enter continuity. The operator can inspect the saved revision, source evidence and analysis panels.

- **Acceptance** requires a completed phone or browser call to contribute an evidence-linked detail to next-call context without an approval click. Exercise a mixed call with a separate unsupported claim and inspect both startup context fields. Confirm that a no-change call finishes without a new revision.
- **Rollout** uses `RELISH_FOUNDATION_DORIAN_AUTO_LU=YES` on hosted DEV after review and merge. The flag enables saving and uses audited LU with last-call date and returning status. Hosted model and caller verification are pending.
- **Migration and rollback** require no Prisma migration. Removing the flag restores the prior approval and recap flow. Saved revisions remain in history.

### LUR-5 Foundation startup context

Implemented on `feature/dorian-foundation-call-context`: connect existing SDK initiation to approved Foundation LU and a bounded, separately labelled last-call recap. Preserve legacy engines and provenance. No new migration; rollback the app adapter while retaining stored calls. DEV-only cohort unchanged; no merge/deployment or live agent configuration claimed. See DORIAN_BROWSER_CONTINUITY.md for provider setup and acceptance. Validation results are recorded in the PR.

Local validation: 12 focused projection, legacy compatibility and boundary tests passed; all 8 isolated LUR-2/LUR-3 integration tests passed, including the first/returning call, profile name, account isolation, source withdrawal and expired-launch assertions. `npm run check` passed with zero errors/warnings. Providers were simulated; no live API or database was used.

Foundation Dorian production access uses the existing feature switch and canonical origin, including the provider memory endpoint. Production route coverage uses a disposable database and simulated providers. No new migration. Disable the feature switch to roll back activation. Hosted verification pending.

### Dorian phone-first onboarding

- **Conversation wording follow-up:** Foundation calls can use versioned Agent Management copy with channel overrides. Existing consent, account access and routing checks remain in Relish. No migration. [Setup and DEV acceptance](DORIAN_CONSOLE_SCENARIOS.md)

- **Console refresh follow-up:** On `codex/dorian-console-refresh`, background sync allows up to 10 seconds for the Console request and distinguishes timeouts from connection failures when falling back. Validate that initiation reads the cached revision and that a later hosted call uses new wording after a successful refresh. Hosted verification is pending. No migration. Roll back by reverting the change.

- **Publish-triggered wording sync:** On `fix/dorian-publish-sync`, the Console asks the selected Relish environment to save the published revision and confirms delivery. Acceptance covers bypassing the freshness interval, environment/agent isolation, and an older refresh racing a newer revision. Verify the first hosted call after confirmation uses the wording. No migration. Revert the paired changes to return to background-only refresh.

- **Automatic publish destination:** On `fix/dorian-auto-publish-target`, add configured wording agent IDs to the authenticated deployment status so Agent Management can find the destination for browser agents without a managed proxy route. Verify one-click DEV and PROD publish in the hosted Console. No migration. Revert the paired changes to restore destination selection.

- **Preferred name follow-up:** On `fix/foundation-preferred-name`, the existing ElevenLabs name tool supports consented Foundation telephone and browser sessions. The private encrypted self record retains the preference after app activation. Validate phone-only and browser capture, rejected mismatched sessions, consent gating, and subsequent recall. No migration. Reverting the change restores profile-only greetings. Hosted verification is pending.

- **Processing notice follow-up:** On `fix/dorian-friendly-processing`, use a softer message for phone and app waits. The private greeting name is used in the app and for a verified phone channel. Acceptance checks the pending and verified phone notices, the app message, and absent recall on held calls. No migration. Hosted verification is pending.
- **Single recall field:** On `fix/foundation-single-memory-field`, Foundation phone and app send the approved startup projection as `living_understanding`. The operator confirmed both live prompts use this variable. Tests cover both launch paths, an empty held-call payload, and the legacy contract. No migration. Hosted verification is pending.

- **Effective wording preview:** On `feat/dorian-effective-wording`, read the assembled Foundation wording from an authenticated Relish preview without participant data. Edit introduction wording in the Console; consent, privacy and truthful capability rules remain fixed. Test first, returning and phone consent previews against call assembly. No migration. Roll back the paired updates to restore the earlier wording behavior. Hosted verification is pending.

- **Phone policy follow-up:** `feature/dorian-phone-policy` adds a configurable separate Dorian Kreed policy to the existing Foundation telephone SMS and consent flow. It reuses the account, queue and acceptance tables. No migration. Verify the public policy pages before setting the version, then test the SMS and both channels on hosted DEV. [Telephone setup](DORIAN_TELEPHONE_CONTINUITY.md#hosted-dev-setup)

- **Backlog and stage register:** Implemented on `feature/dorian-phone-first` for review. Follow-up to PR #101. Direct calls, voice terms, return recall and verified app activation share Foundation account ownership.
- **Migration and rollback:** Apply `20261124020000_dorian_phone_first` before enabling `RELISH_DORIAN_PHONE_FIRST`. Disable the flag to roll back intake. Retain stored accounts and provenance. There is no legacy call history import.
- **Acceptance:** Exercise first-call LU, returning recall and browser-bound verification in disposable tests. Hosted DEV and production verification remain pending. [Setup and replay](DORIAN_TELEPHONE_CONTINUITY.md#phone-first-accounts)

### LUR-4 unsupported owner pronoun repair

Implemented on `fix/lu-owner-pronoun-repair`. The synthetic regression covers neutral owner wording, preservation of another person's pronouns in evidence, restoration of omitted meaning and a clean re-audit within the same run. No migration or cohort change. Reverting the app patch restores the previous prompts and audit behavior. Hosted verification is pending. [Owner review](LUR4_OWNER_REVIEW.md#unsupported-owner-pronouns)

**Broker parity on Foundation, feature branch.** Reuse the Broker first-LU and update paths for automatic app calls, telephone calls and Dev operator imports. Include operational knowledge in the structural prompt and present the validated review sections to the operator. Exercise creation, expansion and a distinct later topic with deterministic provider replies and verify operator access after automatic save. Hosted acceptance uses the same three sources, in order, on an empty isolated account. Compare the meanings, report and next-call recall with Broker v1 through v3. No migration or new setting. Revert the application change for rollback. No hosted cohort has been changed by this branch.

**Dorian Dev import speaker preview, feature branch.** Preview the pasted labels and a sample turn, then confirm User and Agent roles before queueing. The editable timestamp defaults to the current UTC minute. Acceptance covers overriding a suggested role, rejecting incomplete mappings and saving the chosen roles on the private source. Hosted verification is pending. No cohort, settings or schema changes.

**Dorian operator progress, feature branch.** Poll the private review while queued and show the current worker stage and latest error code. An additive migration stores two nullable status fields. Roll back the app with the columns in place. Hosted acceptance remains pending.

**Dorian live findings, feature branch.** Reuse the expandable review panels while the worker runs. Check that drafts appear before completion, remain visible during retry backoff and give way to the normal review after save. The additive migration adds an encrypted preview column. Roll back the app with the column in place.

**Broker evidence repair, feature branch.** Allow one scoped wording repair before withholding an entire topic. Keep original topic identity and evidence boundaries, and recheck repaired paragraphs against the source and original draft. Verify recovery and continued holds using synthetic examples. No migration or setting change. Hosted verification remains pending.

**Dorian Dev reset, feature branch.** Show revision or empty state in Operator Tools. Reset under the Foundation account lock and remove only the self-understanding graph and Dorian review drafts. Verify that source transcript review still works and the next import creates v1. No schema migration. Hosted verification is pending.

**Dorian Dev replay, feature branch.** A Dev owner can queue a fresh run from their completed conversation review. The worker reuses the source with a new analysis key. Verify that a reset followed by replay creates revision 1 without duplicating the transcript or queueing twice. No migration. Hosted verification is pending.

**Broker citation repair, feature branch.** Check topic citation scope before repair and partial review. Verify both successful citation repair and preservation of a separate valid topic when repair fails. No migration or setting change. Hosted verification is pending.

**LUR-4 exact evidence and partial saving, feature branch.** Synthetic tests exercise repaired citations, a persistent mismatch within a single topic, and a later correction plus a new interest projected into web and telephone call context. Replacements of prior beliefs require complete supporting evidence. No migration or configuration change. Rollback is a code revert. Hosted verification remains open.

LUR-4 discovery validation follow-up, feature branch. A synthetic 13-area replay verifies that the final supported area reaches the candidate after twelve rejected references. No migration or deployment. Rollback is a code revert.

LUR-4 participant wording repair, feature branch. Synthetic evidence combines a whole-review owner pronoun finding with a misquoted turn. Verify neutral prose and the original source before candidate creation. No migration. Rollback by code revert. Hosted verification pending.

Dorian post-call delivery, feature branch. Verify signed browser and telephone events schedule the correct Foundation call and preserve retry backoff and legacy routing. Dev acceptance requires real agent delivery, including a browser closed after hang-up. This is the prerequisite to replacing periodic polling with event-driven dispatch and recovery. No migration. Rollback by code revert.

Foundation phone policy configuration, feature branch. Test branded SMS and explicit acceptance with the existing policy identifier and URLs without the environment variable. No schema migration. A code revert restores the original environment-driven selection. Verify the public legal pages and phone consent on Dev before production promotion.
Production Dorian webhook dispatch, feature branch. The Railway production service at `https://app.relish.live` uses the signed post-call path and scheduled pending-job recovery instead of Foundation idle polling. No new variables or migrations. Before production promotion, verify both intended agents use the signed webhook and route to production. Restore the previous runner by reverting this change if needed.

Dorian Dev event dispatch, feature branch. Signed post-call events wake the existing durable processor. Started calls have a delayed fallback when delivery is missing. Operator imports and reruns also wake processing. Verify automatic saving without a poller and idle compute suspension on Dev. There is no migration. Redeploy the previous commit to restore the polling worker.

Production Dorian configuration cleanup, feature branch. The console refresh setting is optional with a validated override. The release guide records the Git migration delta and the settings needed per enabled channel. No new migration. The actual Railway variable inventory and production migration history remain unverified. Rollback by code revert requires restoring an explicit refresh setting if it was removed.

### Automatic Broker participant evidence

The `integrate/broker-foundation-lu` branch restores Broker’s adjacent area descriptions and makes the existing Foundation grounding rules available to topic repair. The synthetic database replay exercises a consented telephone v1 with an unsupported sibling, a signed in-app follow-up that replaces a topic and adds a new one, both provider initiation payloads, and the earlier revision’s evidence. Focused tests exercise an exact acknowledgement inside a partially supported paragraph. No migration, environment setting or cohort change. Reverting the application change preserves saved Foundation revisions. Hosted replay requires this branch on Dev with the existing automatic setting enabled, an authorised isolated owner account, and the two original conversation sources and saved Broker revisions for comparison.

### Resume completed Broker model requests on automatic retry

The `fix/resume-broker-analysis` branch reuses the existing encrypted, source-bound failed review for completed discovery, composition and structural model responses. The model and exact request must match the original worker run. The disposable worker replay injects timeouts during topic writing and evidence review. It checks that the retry requests the unfinished topic, runs evidence review before saving and preserves the same source. No migration or configuration change. Revert the code to restore the previous retry behavior. Hosted verification is pending.

### Preserve nuance in Broker topic paragraphs

The `fix/broker-lu-preserve-nuance` branch asks the initial writer to retain explicitly stated explanations and practical timing within the topic they explain. The existing evidence repair can restore a material omission from an already-authorised participant turn. A coverage-only rewrite that fails grounding falls back to the checked prose. Synthetic regressions exercise successful repair, rejected rewrites and automatic saving with source custody and cross-channel recall. Hosted acceptance compares the saved paragraphs with the original participant conversation for reasons, preferences and the distinction between present capacity and later plans. No migration, new setting or rollout change. A code revert preserves saved revisions.

The optional Broker paragraph rewrite and its recheck use an earlier cutoff on `fix/dorian-optional-repair-timeout`. The disposable import replay injects an optional recheck timeout and verifies that the original audited paragraph saves in the same attempt. The main analysis deadline and required grounding still apply. Hosted verification is pending. No migration or setting change. Revert the application change to restore the previous timing.

The Broker evidence classification change on `fix/broker-evidence-response-recovery` gives an unfamiliar meaning kind the existing generic `OTHER` classification. The verified revision retains the original paragraph and source evidence without a new model request. Synthetic tests cover an unfamiliar label, rejected attribution metadata and saving through the isolated Dorian worker. No migration or rollout change. Revert the code to restore the previous validation behavior.

### Save independent Dorian topics before releasing the return-call gate

On `fix/dorian-call-continuity`, a failed evidence field with an identifiable topic enters the existing scoped repair. A resumed initial analysis can continue with the other topic drafts if a single writer still fails. Surviving drafts must pass the structural and evidence checks. Relish flags any held topics in the private review and opens the return-call gate after the worker records the final disposition. The gate still blocks during retry or before the save has committed. If no material can pass, the review records the failure and leaves existing approved memory available. No migration or setting change. Hosted verification is pending.

### Pilot automatic save from Broker source links

On `fix/dorian-broker-pilot-source-links`, the existing automatic-LU opt-in uses Broker's structural review to return source links and Foundation's existing guards to save. The synthetic database replay checks that invalid links hold the affected topic, exact transcript text is inspectable, a dated correction retires the previous meaning, and phone and app launch receive the current revision. It also runs the independent evidence path through its existing retry and repair tests. No migration or live configuration change. [Rollback and hosted acceptance](LUR4_OWNER_REVIEW.md#broker-source-links-for-the-dorian-pilot)

### Save independent topics after an ambiguous structural assignment

On `fix/dorian-structural-partial-save`, a unique, already checked primary assignment is completed in code and revalidated. For remaining ownership-only failures, dependent proposals are held together and the retained set must pass the structural and transcript-link checks. The private review flags the held topics. Identical source-backed meanings with an explicit structural mapping share one statement with primary and contextual topic links. Tests cover clear and competing homes and a partial save through the real database worker. Hosted verification is pending. No migration or setting change. Revert the change to restore the previous validation behavior.

### Store the Broker paragraph with its existing topic source

On `fix/dorian-broker-topic-save`, the default automatic path takes the authorised participant turns from Broker's accepted topic and stores the complete paragraph in the existing Foundation revision format. Earlier topic sources remain provenance dependencies when the paragraph is revised. Prior revisions retain their own prose, and current recall uses the new paragraph. Verification covers the funding correction, retained source links, creation and follow-up through the existing worker, and the independent review setting. Hosted verification is pending. No migration or configuration change. Revert the code to restore the prior pilot behavior.

### Preserve supported material when topic placement is uncertain

On `fix/dorian-save-supported-placement`, the automatic first-save path treats topic-placement wording as a private warning when fidelity and timing checks pass. Relish selects an existing faithful primary mapping and permits contextual use elsewhere. Changed meaning or timing remains a hold for the affected topics and any related topics. The worker validates the independent set again before saving. Local coverage includes competing homes, a vocabulary mismatch, changed meaning and timing, and an automatic partial save in the disposable database. Hosted verification is pending. No migration or configuration change.

### Dorian last-call handoff

The feature branch adds optional short-term recall to the automatic post-call worker. After a complete authorised call, Relish can save up to three current items, prioritising the caller's stated next steps, decisions and active requests. The encrypted payload is bound to the call and source version and records participant turn references. Both initiating channels use the latest eligible call's handoff in `last_call_summary`. An older summary is not carried forward when the latest eligible call has none. The Living Understanding and its review rules are unchanged.

The nullable column migration leaves existing calls intact. A rollback to previous code can leave the unused column in place. Hosted DEV acceptance is pending. Verify that a phone call's next step reaches the same caller in the browser, a later correction replaces that item for both channels, and a failed summary leaves the normal Living Understanding save and return-call flow available.


### VAL-6 Dorian outbound telephone test

The feature branch reuses the existing ElevenLabs SIP service and the Foundation call account lock, startup context and post-call worker. The Dev operator action can call only the signed-in owner's single SMS-verified mobile with current telephone consent. Set `ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID` on Dev to the ElevenLabs phone-number ID for the Dev SIP line. Use the configured Dev Foundation telephone agent. The route is unavailable in Prod and makes no automatic redial attempts.

The additive `outboundReference` migration preserves existing call rows. The reference reserves the account before dialling and protects the session token while the resulting provider conversation ID is linked to the same row. An ambiguous dispatch expires without a second provider request. Rollback can leave the unused column in place.

Hosted Dev acceptance: accept the current terms on an incoming call and let it finish processing. In Dorian conversation reviews select **Call my verified mobile**. Answer on the confirmed Dev line, check eligible recall, say something new, and verify the outbound call appears on the same account and the next conversation can recall its updates. Repeat without answering and verify the call clears without saving a conversation. Caller-requested timing and scheduled execution belong to VAL-9.


### Foundation editable call wording

The feature branch removes server-authored defaults and fixed rules from normal phone, in-app and consent-required conversational wording. Verify a published revision appears verbatim in both the preview and live context. With no applicable Console copy, verify that callers hear the ElevenLabs First Message and can accept terms before private recall becomes available. The [editable standing instructions](DORIAN_CONSOLE_SCENARIOS.md#editable-standing-instructions) describe the prompt setup before rollout. No migration. Hosted verification is pending.


### VAL-9 Dorian scheduled callback

The feature branch adds a durable callback record and one-off QStash delivery for Dev. The existing outbound service rechecks the verified channel, active account and telephone consent at dispatch. The additive migration has no backfill. Synthetic tests cover authentication, relative time, the signed delivery, early and expired jobs, and duplicate delivery. Hosted timing, Dev tool configuration and real provider verification are pending. See [setup, migration and rollback](DORIAN_SCHEDULED_CALLBACKS.md).
