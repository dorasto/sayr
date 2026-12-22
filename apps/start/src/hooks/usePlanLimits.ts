import {
	canCreate,
	type Edition,
	getLimitsForEdition,
	getResourceLimitMessage,
	isOverLimit,
	type NumericPlanResource,
	type PlanLimits,
} from "@repo/edition";
import { useLayoutOrganization } from "@/contexts/ContextOrg";

type PlanLimitsReturn = {
	edition: Edition;
	isCloud: boolean;
	plan: string | null;
	limits: PlanLimits;
	counts: Record<NumericPlanResource, number>;
	canCreateResource: (resource: NumericPlanResource) => boolean;
	isOverLimit: (resource: NumericPlanResource) => boolean;
	getLimitMessage: (resource: NumericPlanResource) => string;
};

/**
 * Core logic shared by both hooks. Accepts pre-resolved data so it can
 * work with either the main org layout context or the settings context.
 */
function buildPlanLimits(data: {
	plan: string | null;
	memberCount: number;
	viewCount: number;
	issueTemplateCount: number;
	releaseCount: number;
	/** Knowledge base usage; pass it wherever kbCollections/kbArticles are checked (SAY-120). */
	kbCollectionCount?: number;
	kbArticleCount?: number;
}): PlanLimitsReturn {
	const edition = (import.meta.env.VITE_SAYR_EDITION ?? "community") as Edition;
	const limits = getLimitsForEdition(edition, data.plan);
	const isCloudEdition = edition === "cloud";

	const counts: Record<NumericPlanResource, number> = {
		members: data.memberCount,
		savedViews: data.viewCount,
		issueTemplates: data.issueTemplateCount,
		teams: 0,
		releases: data.releaseCount,
		kbCollections: data.kbCollectionCount ?? 0,
		kbArticles: data.kbArticleCount ?? 0,
	};

	return {
		edition,
		isCloud: isCloudEdition,
		plan: data.plan,
		limits,
		counts,
		canCreateResource: (resource: NumericPlanResource) => canCreate(edition, resource, counts[resource], data.plan),
		isOverLimit: (resource: NumericPlanResource) => isOverLimit(edition, resource, counts[resource], data.plan),
		getLimitMessage: (resource: NumericPlanResource) => getResourceLimitMessage(edition, resource, data.plan),
	};
}

/**
 * Hook that provides plan limit information for the current organization.
 *
 * Uses the pure functions from @repo/edition (no process.env) so it is
 * safe to call in browser components.
 *
 * Edition is read from `import.meta.env.VITE_SAYR_EDITION` (baked at build time).
 * Plan is read from the organization context.
 * Counts are derived from the context arrays (views, issueTemplates, releases).
 */
export function usePlanLimits(): PlanLimitsReturn {
	const { organization, views, issueTemplates, releases } = useLayoutOrganization();

	return buildPlanLimits({
		plan: organization.plan,
		memberCount: organization.members.length,
		viewCount: views.length,
		issueTemplateCount: issueTemplates.length,
		releaseCount: releases.length,
	});
}

/**
 * Hook variant that accepts data directly instead of reading from the
 * main org layout context. Use this in settings pages where only
 * `useLayoutOrganizationSettings()` is available.
 */
export function usePlanLimitsFromData(data: {
	plan: string | null;
	memberCount: number;
	viewCount: number;
	issueTemplateCount: number;
	releaseCount: number;
	/** Knowledge base usage; pass it wherever kbCollections/kbArticles are checked (SAY-120). */
	kbCollectionCount?: number;
	kbArticleCount?: number;
}): PlanLimitsReturn {
	return buildPlanLimits(data);
}
