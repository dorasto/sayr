import { getOrgPermissions } from "@repo/database";
import { PermissionError } from "@repo/util";
import { createFileRoute, isRedirect, Outlet, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { RootProviderOrganization } from "@/contexts/ContextOrg";
import { requireAccount } from "@/getAccess";
import { useOrgCommands } from "@/hooks/commands/useOrgCommands";
import { getAdminPublicRedirect, mayHavePublicPage } from "@/lib/serverFunctions/adminPublicRedirect";
import { getAdminOrganization } from "@/lib/serverFunctions/getAdminOrganization";
import { getOgImageUrl, seo } from "@/seo";

/**
 * Fetches all merged organization-level permissions for the session user.
 *
 * Input: { orgId }
 * Output: { permissions }
 */
export const getUserOrgPermissions = createServerFn({ method: "GET" })
	.validator((data: { orgId: string }) => data)
	.handler(async ({ data }) => {
		try {
			// Identity comes from the session, never from client input (server fns are publicly callable).
			const account = await requireAccount();
			const permissions = await getOrgPermissions(account.id, data.orgId);
			return {
				account,
				orgId: data.orgId,
				permissions,
			};
		} catch (error) {
			console.error("Error fetching org permissions:", error);
			if (error && typeof error === "object" && "redirect" in error) {
				throw error;
			}
			throw redirect({ to: "/auth/login" });
		}
	});
/**
 * For visitors who can't open the admin page: when `pathname` has a public page (a public knowledge base article),
 * redirects there. Returns normally otherwise, so the caller carries on to the login page or the permission error.
 */
async function redirectToPublicPage(orgId: string, pathname: string) {
	if (!mayHavePublicPage(pathname)) return;
	const { url } = await getAdminPublicRedirect({ data: { orgId, pathname } });
	if (url) throw redirect({ href: url });
}

/**
 * Route configuration
 */
export const Route = createFileRoute("/(admin)/$orgId")({
	beforeLoad: async ({ params, context, location }) => {
		const { account } = context;

		// ❌ Skip non-app / internal routes
		if (location.external || location.pathname.startsWith("/.well-known")) {
			return;
		}

		const searchParams = new URLSearchParams(location.search);
		const currentUrl = `${location.pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;

		if (!account) {
			// A shared link to something public goes to its public page rather than the login page.
			await redirectToPublicPage(params.orgId, location.pathname);
			throw redirect({
				to: "/auth/login",
				headers: {
					"Set-Cookie": `post_login_redirect=${encodeURIComponent(currentUrl)}; Path=/; HttpOnly; SameSite=Lax`,
				},
			});
		}

		const { permissions } = await getUserOrgPermissions({
			data: {
				orgId: params.orgId,
			},
		});

		return { permissions };
	},
	loader: async ({ params, context, location }) => {
		const { account } = context;
		if (!account) throw redirect({ to: "/auth/login" });
		const org = await getAdminOrganization({
			data: {
				orgId: params.orgId,
			},
		}).catch(async (error: unknown) => {
			// Not in the org: `getAdminOrganization` sends them to the org's public home. When the page they opened has
			// its own public page, go there instead.
			if (isRedirect(error)) await redirectToPublicPage(params.orgId, location.pathname);
			throw error;
		});
		if (!org.organization.members.find((e) => e.userId === account.id)?.seatAssigned) {
			await redirectToPublicPage(params.orgId, location.pathname);
			throw new PermissionError();
		}
		return org;
	},
	// staleTime prevents refetching for this duration
	// Path params (orgId) automatically determine cache identity
	staleTime: 1000 * 60 * 5, // 5 minutes
	component: OrgLayout,
	head: ({ loaderData }) => ({
		meta: seo({
			title: `${loaderData?.organization.name || "Organization"}`,
			image: getOgImageUrl({
				type: "simple",
				title: loaderData?.organization.name,
				logo: loaderData?.organization.logo || undefined,
			}),
		}),
	}),
});

/**
 * Layout that wraps nested admin pages
 */
function OrgLayout() {
	const { organization, labels, views, categories, issueTemplates, releases, permissions } = Route.useLoaderData();
	return (
		<RootProviderOrganization
			organization={organization}
			labels={labels}
			views={views}
			categories={categories}
			issueTemplates={issueTemplates}
			releases={releases}
			permissions={permissions}
		>
			<OrgCommandRegistrar />
			<Outlet />
		</RootProviderOrganization>
	);
}

/** Registers org-specific commands. Must be rendered inside RootProviderOrganization. */
function OrgCommandRegistrar() {
	useOrgCommands();
	return null;
}
