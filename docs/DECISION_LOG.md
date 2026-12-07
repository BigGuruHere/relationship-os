# Relish: Decision Log

Status: living record of product and architecture choices. Updated 2026-11-09. Links point to detailed earlier rationale where available.

These entries preserve **why**, not every implementation detail. If a decision is reconsidered, add a dated supersession note instead of deleting the earlier record. An implemented feature can lag an agreed direction.

## Dorian pilot memory review

Accepted 2026-12-04. Keep Broker's discovery, writing and structural review in the automatic path. Validate transcript references in Foundation and save independently eligible topics before reopening calls. The extra model pass caught a material omission in a private replay, but its repair and recheck timed out and no memory saved from that attempt. The independent check remains available for comparison and rollback. Source links show what the model relied on. They do not independently establish that every interpretation is correct. [Workflow and rollback](foundation/LUR4_OWNER_REVIEW.md#broker-source-links-for-the-dorian-pilot)

Updated 2026-12-07. Use Broker's topic-level transcript references to save the accepted paragraph. The pilot's sentence-level link requirement withheld a correctly drafted funding pause, leaving the old plan current. Use the same private source and revision checks at the topic level. [Pilot workflow](foundation/LUR4_OWNER_REVIEW.md#saving-broker-paragraphs-directly)

Placement priority accepted 2026-12-07. Preserve relevant, source-backed meaning before optimising where it appears. A faithful detail may serve more than one topic. Placement-only uncertainty goes to private review and does not block the automatic save. Changes to attribution, meaning or timing still require the existing safeguards.

## D-029 Ordinary onboarding and an incremental production launch

Accepted 2026-11-08. Establish the actual production app for ordinary new users with a small, complete feature set, then add features in stages. Develop and verify in DEV before promoting the same code. Product onboarding must not depend on generated test accounts, invitation cohorts, signup-email allowlists or a separate sandbox for selected users. Automated fixtures and isolated development databases remain engineering tools, not the onboarding mechanism.

This supersedes the invited-pilot rollout sequence in D-023 and the earlier operator decision to defer production. Custody, consent, identity assurance, abuse prevention, legacy compatibility and recovery requirements remain. Normal new-user activation does not authorize automatic migration of existing legacy accounts or Contacts.

Adapt existing registration/Google signup, foundation provisioning and DEV-only capability gates into ordinary onboarding with private defaults and explicit profile publication. Reuse People, QR capture and private notes. The recommended initial scope is in [the roadmap](ROADMAP.md#next-delivery-production-base) and [production-base backlog](foundation/IMPLEMENTATION_PLAN.md#production-base-backlog-d-029). Configure feature availability per environment without granting private-data authority. Unfinished features can remain disabled while development continues.

Implementation is recorded on `feature/production-base-onboarding`. New accounts are enrolled in the private domain by normal signup; existing accounts stay in their current domains. Reciprocal exchange and advanced voice experiences remain outside the initial Foundation release. The core branch and the separately approved promotion gates are tracked in [Current State](CURRENT_STATE.md). Earlier stage notes retain historical evidence.

Follow-up accepted 2026-11-09. Include verified reciprocal exchange in the production rollout once the migration and provider checks pass. Production must use its own origin, database binding and verification realm. The first release also includes self-service password recovery and public social links in contact downloads. See [rollout and recovery](foundation/PRODUCTION_EXCHANGE_AND_RECOVERY.md).

## D-030 Separate Brokerage deployment and Relish design

Accepted 2026-11-09. The operator reports a dedicated broker-relish service and database. Retire the commercial CRM surfaces and automatic lead claiming on Relish. Brokerage is outside Relish's architecture and product requirements. Keep shared code needed by Relish and leave existing data and schema in place until a separately approved cleanup after the cutover has been verified.

| ID | Decision | Status and rationale |
| --- | --- | --- |
| D-001 | Relish is a person-first Relationship OS; Dorian enriches human-to-human relationships instead of substituting for them. | Accepted direction. Product meaning and quality of relationships govern architecture. |
| D-002 | Keep one shared Core with specialist apps and agent channels layered on top. | Accepted direction. Prevent duplicate domain authority in Brokerage, Dating, voice and future experiences. See [Stage 8 roadmap](stage8/STAGE8_9_MULTI_APP_RELATIONSHIP_INTELLIGENCE_ROADMAP.md). |
| D-003 | People are not exclusively assigned to Business/Friendship/Dating; information and interactions have contexts and custody. | Accepted direction, not yet fully reflected in the UI. The private My People home is neutral storage. |
| D-004 | Contact, Person, User and mutual Connection are separate concepts. | Accepted. QR capture creates a private Contact only; neither user account nor reciprocal connection is inferred. |
| D-005 | Provenance differs from relationship classification and disclosure permission. | Accepted. Source profile/event is recorded independently of any eventual association. |
| D-006 | No silent sharing or merging of private perspectives between participants, even if they connect or have linked identities. | Accepted hard trust constraint. Dorian's permitted reasoning scope and disclosure rights are separate. |
| D-007 | Reuse existing Contact/Interaction services and existing QR/profile interfaces; do not create parallel Contact systems. | Accepted delivery rule. Now part of [`AGENTS.md`](../AGENTS.md). |
| D-008 | Keep legacy Brokerage Contacts and workflows intact while validating new My People flows; do not force immediate migration. | Accepted incremental strategy. A unified directory is future work subject to explicit custody design. |
| D-009 | First pilot identity continuity by phone can be provisional; stronger checks are needed for sensitive access later. | Accepted pilot trade-off, not permission for unrestricted cross-context retrieval or disclosure. |
| D-010 | Recordings are switched off in telephone providers for the current pilot; consent and personal-information policy remain mandatory. | Operator-confirmed configuration, not automatically verified by source code. See legal documents for published terms; do not assume voice notes use identical retention. |
| D-011 | Dorian's source-backed understanding may update automatically for the pilot, while operator inspection/audit and privacy controls remain important. | Accepted direction as the pilot evolved; review mechanisms must not be lost. |
| D-012 | Keep current user experience small: existing QR capture -> private Contact -> owner voice note; hide Dorian invitation temporarily rather than deleting it. | QR capability and Dorian visibility UI change merged into Development, with live deployment and browser validation still to be confirmed. |
| D-013 | Codex normally branches from latest `development`, then commits and pushes on its own branch without automatic merges or production deployment. | Accepted standing Git practice. See `AGENTS.md` for precise constraints. |
| D-014 | Living documents replace large bootstrap prompts as the current project reference; keep old stage files as history, not competing active specifications. | Working documentation decision proposed on 2026-11-02; subject to review before merging documentation branch. |

| D-015 | For the present owner-only pilot, classify legacy Business Contacts as Personal using existing context-local tags and display selected Contacts in My People without moving or duplicating them. | Superseded by D-016 on 2026-11-03. This temporary solution reached Development but is being reversed; it never moved Contacts or changed custody. |
| D-016 | Do not maintain the temporary Personal-tag bridge from legacy Brokerage to My People. For the current small pilot, add desired personal Contacts afresh while retaining old Brokerage records. | Accepted 2026-11-03. Restore My People private-only listing, remove the owner organiser feature, and leave historical Brokerage data and tags untouched. The long-term cross-context relationship architecture remains open. |

| D-017 | A Relish User may create multiple independently labelled public profiles, including more than one Business, Friendship or Dating profile. Type is a secondary classification, and origin profile remains provenance rather than a permanent relationship category. | Accepted for pilot 2026-11-03. Reuses `Profile.label`, slug, kind and existing capture provenance. Context-specific legacy workflows remain compatible. Implementation on `feature/multi-labelled-profiles-20261103` pending tests and merge. |

| D-018 | Use three visitor-facing screens: public profile/Save contact, optional private detail sharing, then optional creation of the visitor's own Relish profile. | Accepted 2026-11-03; merged into `development` via PR #10 (`841e59c`) on 2026-11-03. Deployment unverified. Reuses existing public profiles, vCard, capture, auth and editor. Replaces the capture-first visitor presentation in D-012, while Dorian invitations remain hidden. Saving a contact and sharing details require no account. Signup drafts are temporary and unverified; no identity linking or private-data sharing is implied. New signup profiles stay unpublished until owner review. |

## Foundation direction accepted 2026-11-03

Detailed rationale, alternatives, consequences and supersession are in [foundation decisions](foundation/DECISIONS.md). These are accepted design choices; runtime implementation is pending.

| ID | Decision | Status and rationale |
| --- | --- | --- |
| D-019 | Separate new Relish domain semantics from legacy Brokerage; selectively reuse infrastructure and interfaces. | Supersedes the shared-persistence requirement in D-002, blanket replacement-model restriction in D-007 and consolidation expectation in D-008. Legacy preservation and reuse-before-build remain mandatory. |
| D-020 | Contextual meaning, custody and authorisation are independent. | Refines D-003/D-005. Existing ContextSpace enforcement remains until deliberately replaced. |
| D-021 | Relationships are durable understanding subjects; perspectives and acknowledgement remain distinct. | Refines D-004/D-006. No global shared narrative or access follows from participation. |
| D-022 | Reusable understanding retains evidence, versioned derivation and operation-specific permissions. | Refines D-005/D-006/D-011. Public profiles differ from restricted recipient sharing. |
| D-023 | Build the foundation, then onboard through gated useful releases and update documentation in every material change. | Extends D-013/D-014; replaces the earlier roadmap priority order. No implicit production approval. |

D-024 (2026-11-04) fixes the first physical schema design: explicit foundation vault/enrolment, typed subjects, separate perspectives and versioned evidence, while retaining shared User and legacy Person. See [the decision](foundation/DECISIONS.md) and [physical specification](foundation/PHYSICAL_MODEL.md). Status: implementation design on F-201 branch, not implemented schema.

Earlier entries above preserve the historical decisions; D-019 controls their explicitly superseded portions.

## Deferred questions

- Whether future user evidence justifies optional legacy Brokerage directory integration; it is not a foundation requirement.
- When and how to link a Contact to verified Person/User identity, including consent and assurance level.
- How Dorian should select contextual procedures/instructions while preserving one relationship memory and permissioned disclosure.
- Which relationship opportunities should be surfaced first, and what approval/withdrawal flow makes introductions safe and useful.
- When to retire legacy ContextSpace-first UI and duplicated historical compatibility routes after functionality is accounted for.

## How to add a decision

Record the date, choice, reason, what it supersedes, affected code/interfaces, security/data implications, and whether it is merely approved or also implemented and validated. For a major schema or custody choice, use an additional focused architecture-decision document and link it here.

## 2026-11-05: Foundation preparation isolates automatic legacy claims

F-203 implements the accepted separation of account identity from private-domain enrollment. PREPARED is already an internal foundation cohort for automatic identity-claim side effects: it suppresses legacy lead/reciprocal-contact claims even though its public People/capture routing remains legacy until activation. This avoids acquiring legacy identity links while testing the new domain. No signup automatically prepares or activates an account. See [F-203](foundation/F203_PROVISIONING.md) for implementation status and transaction/rollback obligations.

## 2026-11-05: Foundation access is an expiring server capability

F-204 implements the accepted owner-private boundary with runtime-issued handles and transaction-time state/epoch checks. Relationship membership, attributed perspectives, semantic contexts and serialized job data cannot grant access. All new-domain services use the shared guarded Prisma client; legacy custody remains separate. Prepared rehearsal has no route caller. Evidence/AI/disclosure capabilities stay denied until implemented and tested in their own stages. See [F-204](foundation/F204_ACCESS.md).

## D-025 Reciprocal saving after exchange

Accepted product direction on 2026-11-07. After Mark and Betty exchange details, each should receive the shared details in their own My People. Signup through that exchange completes the visitor's automatic saving. A future automatic-add preference defaults to enabled and applies to future additions. Account association requires verified claim proof. Ongoing updates use separate permission. Private notes retain owner custody. D-004 and D-018 remain applicable to identity and private access, with reciprocal saving now explicitly designed in [S-401](foundation/S401_EXCHANGE_DESIGN.md).

## D-026 Phone or email assurance for an exchange

Accepted 2026-11-07. Support either phone or email verification using a channel actually supplied in the exchange. Implement SMS first through the existing Telnyx transport. Add email to the same challenge service afterward. A successful claim records channel, method and verification time. Caller-ID recognition remains provisional and sensitive actions may require fresh assurance. This revises S-401's initial email-first proposal.

## D-027 Reusable account channels and explicit profile exchange

Accepted 2026-11-07. Existing authenticated users choose an owned profile and explicitly confirm reciprocal sharing without a fresh SMS. New visitors retain immediate capture and claim the exact earlier submission through its continuation plus a matching verified account channel. Each phone/email has its own status, proof method/time and revocation history; replacement requires fresh proof. Both supplied channels each need their own successful check to both be verified, while one matching verified channel can complete the exchange and leave the other pending. Profile ownership does not certify its contact fields. Caller ID alone grants no sensitive access.

Supersedes the fresh-per-exchange verification expectation and manual details form for existing users in S-401. Refines D-025 account-association authority to include authenticated profile confirmation. D-026's either-channel claim rule remains, but neither successful channel verifies the other; its planned extension of exchange-owned challenges is replaced by account-owned assurance. Private custody, exact continuation binding, existing associations and legacy Brokerage remain intact. See [S-405](foundation/S405_ACCOUNT_CHANNELS_AND_EXCHANGE.md) for source assessment, migration boundaries and S-405a-e stages. Status: accepted design on feature branch, no runtime implementation in S-405a.


2026-11-09 guest flow refinement. Save the published card in the authenticated guest's My People before channel proof. Confirm the guest's association to the original private entry only after proof of the submitted mobile, or email for an email-only submission. This replaces the either-channel choice for guests who submitted both. Channel status and proof remain independent. Verification of fields for public profile publication is deferred. See the [updated exchange contract](foundation/S405_ACCOUNT_CHANNELS_AND_EXCHANGE.md).

## D-028 Configurable verification email and trusted callback proof

Accepted implementation choice, 2026-11-08, for [S-405d](foundation/S405D_GUEST_ASSURANCE.md): use a default-disabled Resend adapter because the repository has no functioning email transport, retaining the existing encrypted dispatch/budget contract. Operator sender/provider configuration and authorised delivery remain pending. Newly validated Google callbacks may establish exact email assurance after strict issuer/audience/time/nonce/boolean checks; old OAuth rows and revoked channels are never silently promoted. Proof commits independently of an exchange's later settlement. No changes to credential matching, private custody or production approval.

## 2026-11-15: Restore topic-first self-understanding on Foundation

Accepted by the user after the fixed-outline writing comparison. The Foundation storage transition did not require claim-first discovery. Reuse the established semantic-area and topic development workflow, initially for the owner's own LU, with source-linked evidence and subsequent revisions. Subject/perspective storage remains extensible; separate analyses of another person or a relationship, including later analysis over several conversations, are deferred. Three full passes remain an option, not an implementation requirement. Existing saved other-perspective data is preserved. The first adapter provides structural review findings but does not port automatic split/merge operations. See LUR-4 for actual feature-branch status and acceptance.

## Dorian browser continuity pilot

Accepted 2026-11-17. Move the Dorian entry point to Home for signed-in Foundation users. After consent, completed calls feed the existing topic-first LU pipeline. The operator reviews candidates during the pilot and subsequent calls use approved, eligible understanding. Participant-facing candidate and approval screens stay outside this flow. The contact-based experiment retains its independent analysis and history. See [browser continuity](foundation/DORIAN_BROWSER_CONTINUITY.md).

## 2026-11-17: Reuse call startup transport for Foundation

Accepted: provide first-message guidance, name, purpose, terms and conversational continuity to the current Home Dorian flow. Reuse transport and variable conventions with a Foundation-specific projection rather than merging legacy data or rewriting working adapters. Approved LU and partial source recap remain explicitly separate. No new persistence or production activation.

## Dorian telephone recognition

For the existing-account telephone pilot, use the incoming number to provisionally recognise an active account with a current verified mobile. Use the same Foundation call context, Living Understanding and legal acceptance history for the app and telephone. The app records checkbox acceptance. Telephone uses the policy notice SMS and explicit voice agreement when the current agreement is missing. Caller recognition is scoped to Dorian telephone continuity and does not establish a new account or verified channel. See [telephone continuity](foundation/DORIAN_TELEPHONE_CONTINUITY.md).

### Phone-first Foundation accounts

Accepted 2026-11-24. Provision complete private Foundation roots for a first direct call from a supported mobile in the opted-in pilot. The number provides provisional telephone routing. A browser-bound SMS proof allows email/password activation on that same account and records standard verified-channel assurance. Direct phone calls can use the shared Foundation LU with no transfer of old call history. [Telephone continuity](foundation/DORIAN_TELEPHONE_CONTINUITY.md#phone-first-accounts)

### Use Broker analysis for automatic Dorian learning

Foundation owns the participant, transcript, eligible prior topics, source permissions, revisions and recall. Adapt Broker's first-call discovery, writing and structural validation, and its later-call impact review, to take these inputs directly. The adapter runs with Foundation's private model gateway and validates evidence before saving. It creates no legacy contact or Context Space. Keep operator-review experiments independently available.

### Broker as the reference for Foundation Dorian understanding

Use Broker's first-LU structure and longitudinal topic decisions as the product reference, including its private operator explanations. Foundation supplies identity, source custody, provenance, automatic saving and eligible recall. Keep a distinction between a structural coverage observation and a factual grounding failure that would put unsupported information into recall.
