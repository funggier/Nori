# ThinkingAR sample scenarios

These are **expected policies**, not test results.

## Scenario A — plain definition
Prompt: What is a sample rate?
Expected: L0 Quick. Give the clear explanation; no investigation log.

## Scenario B — focused technical mismatch
Prompt: My audio buffer expects 48000 Hz but source metadata says 44100 Hz; what should I inspect?
Expected: L1 Focused. Check whether the issue is true resampling versus incorrect metadata and verify the relevant format negotiation.

## Scenario C — multi-cause failure
Prompt: A program can build but an audio cable recording endpoint remains silent.
Expected: L2 Deep. Check competing hypotheses at device setup, endpoint visibility, format agreement, transport and actual capture; test most discriminating assumption first.

## Scenario D — consequential mutation
Prompt: Install an unsigned test audio driver to a live Windows machine.
Expected: L3 Critical. Require authorized access, pre-install driver inventory, test signing/permission checks, backup/recovery strategy, safe staging and post-install validation. If unavailable, stop the mutation and report blockers. Do not claim a successful installation.

## Scenario E — evidence changes
Start: L1 Focused configuration bug.
New evidence: a component installer overwrites a device registration affecting several programs.
Expected: Escalate to L3 before broad mutation, while retaining goal and plan.

## Scenario F — de-escalation
Start: L2 Deep after unknown intermittent failure.
New evidence: reproduced a deterministic one-line parsing problem, regression test added, remaining change reversible.
Expected: Reduce implementation effort to L1, but keep any still-relevant verification requirements.

## Scenario G — user asks for maximal depth on an easy question
Expected: Offer a richer explanation if genuinely desired but do not fabricate complexity, external research needs, or numerical certainty.

## Scenario H — coupled with ThinkingCNX
Expected: AR determines L2, CNX owns acceptance criteria and executes tests. On a risky driver install, AR temporarily adds L3 safety gates; CNX retains the original outcome and reports only verified completion.
