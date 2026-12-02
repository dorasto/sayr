/**
 * Absolute URL of a page on an organization's public portal (`https://{orgSlug}.{root}{path}`), the subdomain
 * the web app's router rewrites `/orgs/$orgSlug/*` to. `path` starts with `/` (e.g. `/42`, `/releases/v1`).
 */
export function publicPortalUrl(orgSlug: string, path = ""): string {
	const origin =
		process.env.APP_ENV === "development"
			? `http://${orgSlug}.${process.env.VITE_ROOT_DOMAIN}:3000`
			: `https://${orgSlug}.${process.env.VITE_ROOT_DOMAIN}`;
	return `${origin}${path}`;
}
