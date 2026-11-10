# ADR 0009: AI assists; deterministic policy executes

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`AssistantModel` has explicit OpenAI/Ollama adapters. `MenuAssistant.propose`
validates proposals and rejects enabling existing unverified choices.
`api/admin.py:propose` creates a draft, not a publication. Credit reservations/
settlement are per user and independent of runtime operations.

## Proposed decision

Preserve reviewed AI authoring and explicit provider selection. Extend proposals
to the canonical schema only after validation and human-review parity. AI outage
never blocks deterministic runtime execution.

Authoring proposals use the generic schema, not an appointment-specific contract.
AI cannot require vertical modules or generate unreviewed executable handlers.

Phase 3 intent interpretation may propose allowed transitions/capabilities;
the same schemas, business authorization, confirmations, budgets and deterministic
execution decide whether to act. Ambiguity requires clarification. Phase 4 agent
interfaces have separate opt-in publication/scopes; MCP does not grant ambient
tenant permissions. Never send credentials or verification documents to AI.

## Alternatives

An AI-first autonomous workflow engine loses determinism and approval.
Disabling existing AI authoring discards investment without improving the runtime.
Automatically exposing all capabilities to external agents breaks consent/scope.

## Consequences and acceptance

Natural language is an extension, not an MVP dependency. Audited intent resolution
and restricted context require future work; existing credit accounting remains.
Accept with draft-only tests, privacy controls and authorization/confirmation
boundaries. Replace menu-specific validation/unverified-demo-branch restrictions
with canonical contract and effect-permission checks; do not invent real business
behavior. Provider/interoperability access must be independently verified.

## GCP cost-optimized amendment (2026-11-08; Proposed)

No LLM/GPU call for normal navigation or deterministic execution. Optional
reviewed authoring needs tenant aggregate token/invocation budgets, bounded
reservations and actual usage settlement while retaining user attribution.
Choose model by validated task complexity; reuse/cache validated drafts only
under tenant/schema/model/locale/privacy scope and human review.

Retain explicit existing adapters. LiteLLM or another SDK is optional for a
concrete routing gap, not a mandatory proxy/service; no initial self-hosted GPU.
Provider pricing/data-processing terms and AI limits need approval before use.
