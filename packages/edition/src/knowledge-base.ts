import { getLimitsForEdition, getResourceLimitMessage } from "./capabilities";
import { getEdition } from "./edition";
import type { Edition } from "./types";

/**
 * Knowledge base plan limits (SAY-119).
 *
 * Free (cloud): 1 collection, up to 3 articles, public content only.
 * Pro and self-hosted: unlimited, public or private.
 *
 * Every admin, API and MCP route that writes to the knowledge base must call `checkKbWrite` (or the
 * server wrapper `checkKnowledgeBaseWrite`) before writing, so the limits can't be bypassed.
 *
 * Downgrading never deletes anything and never changes visibility. Content the plan no longer
 * allows becomes read-only instead:
 * - Over the collection or article limit: every collection and article is read-only (deleting is
 *   still allowed) until the organization is back under the limit or upgrades.
 * - Private content on a plan without private content: that collection, and every article in it,
 *   plus any private article, is read-only. It stays private.
 */

type KbVisibility = "public" | "private";

/** Collections and articles an organization has, counting private and unpublished ones. */
export interface KbUsage {
	collections: number;
	articles: number;
}

export type KbWriteAction =
	| { type: "createCollection"; visibility: KbVisibility }
	| {
			type: "createArticle";
			visibility: KbVisibility;
			collectionVisibility: KbVisibility;
	  }
	/** Rename, reorder, change visibility etc. `nextVisibility` when the change sets visibility. */
	| {
			type: "editCollection";
			visibility: KbVisibility;
			nextVisibility?: KbVisibility;
	  }
	/**
	 * Any change to an article or its draft: edit, autosave, publish, unpublish, restore a version,
	 * tags, slug, moving it to another collection (pass the target as `targetCollectionVisibility`).
	 */
	| {
			type: "editArticle";
			visibility: KbVisibility;
			collectionVisibility: KbVisibility;
			nextVisibility?: KbVisibility;
			targetCollectionVisibility?: KbVisibility;
	  }
	/** Creating or editing a tag. `nextVisibility` when the change sets visibility. */
	| { type: "editTag"; visibility: KbVisibility; nextVisibility?: KbVisibility }
	| { type: "delete" };

export type KbWriteDenial =
	| "collectionLimit"
	| "articleLimit"
	| "privateContent"
	| "overLimit";

export type KbWriteResult =
	| { allowed: true }
	| { allowed: false; reason: KbWriteDenial; message: string };

const PRIVATE_MESSAGE =
	"Private knowledge base content isn't available on the free plan. Upgrade to Pro to create or edit it.";
const OVER_LIMIT_MESSAGE =
	"Your knowledge base is over the free plan's limit, so it's read-only. Delete collections or articles to get back under the limit, or upgrade to Pro.";

function deny(reason: KbWriteDenial, message: string): KbWriteResult {
	return { allowed: false, reason, message };
}

/**
 * Whether a knowledge base write is allowed for an organization's plan and current usage.
 *
 * Pure function -- safe for browser use (pass `import.meta.env.VITE_SAYR_EDITION`).
 */
export function checkKbWrite(
	edition: Edition,
	plan: string | null | undefined,
	usage: KbUsage,
	action: KbWriteAction,
): KbWriteResult {
	if (action.type === "delete") return { allowed: true };

	const limits = getLimitsForEdition(edition, plan);
	const overLimit =
		(limits.kbCollections !== null &&
			usage.collections > limits.kbCollections) ||
		(limits.kbArticles !== null && usage.articles > limits.kbArticles);

	if (overLimit) return deny("overLimit", OVER_LIMIT_MESSAGE);

	if (!limits.kbPrivateContent) {
		const touchesPrivate = (() => {
			switch (action.type) {
				case "createCollection":
					return action.visibility === "private";
				case "createArticle":
					return (
						action.visibility === "private" ||
						action.collectionVisibility === "private"
					);
				case "editCollection":
					return (
						action.visibility === "private" ||
						action.nextVisibility === "private"
					);
				case "editTag":
					return (
						action.visibility === "private" ||
						action.nextVisibility === "private"
					);
				case "editArticle":
					return (
						action.visibility === "private" ||
						action.collectionVisibility === "private" ||
						action.nextVisibility === "private" ||
						action.targetCollectionVisibility === "private"
					);
			}
		})();
		if (touchesPrivate) return deny("privateContent", PRIVATE_MESSAGE);
	}

	if (
		action.type === "createCollection" &&
		limits.kbCollections !== null &&
		usage.collections >= limits.kbCollections
	) {
		return deny(
			"collectionLimit",
			getResourceLimitMessage(edition, "kbCollections", plan),
		);
	}

	if (
		action.type === "createArticle" &&
		limits.kbArticles !== null &&
		usage.articles >= limits.kbArticles
	) {
		return deny(
			"articleLimit",
			getResourceLimitMessage(edition, "kbArticles", plan),
		);
	}

	return { allowed: true };
}

/**
 * `checkKbWrite` using the running edition.
 *
 * **Server-side only** -- calls getEdition() which reads process.env.
 */
export function checkKnowledgeBaseWrite(
	plan: string | null | undefined,
	usage: KbUsage,
	action: KbWriteAction,
): KbWriteResult {
	return checkKbWrite(getEdition(), plan, usage, action);
}
