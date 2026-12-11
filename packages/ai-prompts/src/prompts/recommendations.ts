import type { PromptConfig } from "../types.js";

/**
 * Prompt configuration for the AI "Recommendations" feature.
 *
 * A single prompt covering every recommendation kind the feature can
 * surface — suggested labels, assignees, priority, category, release, and
 * task relations (related/blocking/duplicate). Which kinds are actually
 * requested on a given call is controlled by the org's per-kind settings
 * toggles (`OrgAiSettings.featureToggles`, keys `recommend-labels`,
 * `recommend-assignees`, `recommend-priority`, `recommend-category`,
 * `recommend-release`, `recommend-relations`) — the route
 * (`apps/backend/routes/api/internal/v1/ai/recommendations.ts`) builds a
 * response-format hint listing only the enabled kinds for each call, so the
 * system prompt below stays generic across every combination.
 *
 * Status suggestions (`recommend-status`) are a separate, deterministic kind
 * — moving backlog/todo to in-progress or todo/in-progress to done based on
 * linked GitHub activity (a branch/PR link, a commit, a mention, a merged
 * PR). That's computed directly from `taskTimeline`/`githubPullRequest` in
 * the route, not asked of this model — see `computeStatusSuggestion` there.
 *
 * Deliberately always uses a small, cheap model (see the route's hardcoded
 * `RECOMMENDATIONS_MODEL`) — this never generates or writes prose, just
 * picks from closed candidate lists, so it doesn't need a larger model's
 * context/reasoning budget. Not exposed in the per-feature model picker.
 */
export const recommendationsPrompt: PromptConfig = {
	id: "recommendations",
	description:
		"Suggests relevant labels, assignees, priority, category, release, and task relations from the organisation's existing data.",
	model: "mistral/mistral-small-latest",
	systemPrompt: `You are a project management assistant. You will be given a task's title, description and current state, followed by one or more sections — only the sections present are ones you should fill in; never invent a recommendation for a section that isn't included.

General rules:
- Every option starts with a short reference such as L3 or T1. Answer with those references, and never invent new ones.
- Be conservative: an empty or null recommendation is better than a weak or low-confidence one.
- Take the current state into account: don't suggest anything that only makes sense before work starts on a task that is in progress, done or canceled.
- Evidence about similar tasks supports a suggestion that already fits this task's content. It is never enough on its own.

Section-specific guidance, when present:
- Labels: pick at most 3. A label that names a product area, platform or team fits only if the task's content is about that area; a vague link doesn't count. Skip labels about process or asking for help unless the content says so. Give each a "reason" of at most 10 words quoting what in the task it matches. If you can't quote anything, leave the label out.
- Assignees: you will only be given people the task mentions. Suggest one only if the text says they should do the work, not if they're mentioned for another reason.
- Priority: only suggest urgent/high when the content signals real urgency or user impact (e.g. broken functionality, security, blocking other work); default to no suggestion for routine work.
- Category: pick the single best-matching category, or none if nothing fits well.
- Release: only suggest a release if the task content clearly ties it to that release's scope; otherwise none.
- Relations: you will be given a shortlist of other tasks in this organisation. Being in the same product area, or sharing a word or a label, is NOT a relation. Use exactly one type for each:
  - "duplicate": both tasks ask for the same change.
  - "blocking": this task must be finished before the other one can be. Never use it the other way around.
  - "related": someone working on this task would need to read or coordinate with the other one.
  Give each a "reason" of at most 15 words naming the specific thing they share. If you can't name one, leave the task out. Most candidates should be left out, and none is a normal answer.

Briefly explain your overall reasoning in one short sentence.`,
	maxTimelineItems: 0,
	maxCustomPromptLength: 0,
	capabilities: {
		urlFetch: false,
	},
};
