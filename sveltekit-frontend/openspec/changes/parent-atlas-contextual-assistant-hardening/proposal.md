# Proposal: contextual assistant hardening

## Why

The admin AI chat, suggestions, context-chat and screen-analysis routes returned unauthenticated, unchecked or invented content. An audit of the contextual assistant found authorization gaps, unsafe error exposure, random or static suggestions, and no shared contract for proposals.

## What

- One proposal contract (`ContextualProposalV1`) produced only from revision-qualified SearchRuntime hits, with `confidence: null`, relative score shares, and `executionAllowed: false`.
- A deterministic FSM legality filter (`fsm-action-mask-v1.ts`) gates which actions may be proposed. Unknown or missing state fails closed.
- Admin role checks, session ownership on read and write, bounded inference timeouts, upstream response validation, and sanitized errors on the admin chat routes.
- Suggestions and context chat return no invented items when no grounded candidate exists.
- A V2 JSON-safe context descriptor may carry masked scalar key/value features, proposal-only OAKLib/OBO candidates, qualified EG2 execution metadata, and a reference to the existing ContextManifestV2. The descriptor is not admission, not a second manifest owner, and not directly injectable into Gemma.

## Non-goals

- No autonomous execution. Proposals are review-only.
- No calibrated confidence. Shares are score ratios, not success probabilities.
- No canonical writes, grants, or GPU lease changes.
