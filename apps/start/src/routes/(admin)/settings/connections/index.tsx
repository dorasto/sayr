import { createFileRoute, redirect } from "@tanstack/react-router";
import { SubWrapper } from "@/components/generic/wrapper";
import { ConnectedAppsSettings } from "@/components/settings/sections/connected-apps-settings";
import { ConnectionsSettings } from "@/components/settings/sections/connections-settings";
import { SettingsSection } from "@/components/settings/settings-section";
import { seo } from "@/seo";

export const Route = createFileRoute("/(admin)/settings/connections/")({
	head: () => ({ meta: seo({ title: "Connections · Settings" }) }),
	loader: async ({ context }) => {
		if (!context.account) {
			throw redirect({ to: "/auth/login" });
		}
	},
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<SubWrapper
			title="Connections"
			style="compact"
			description="Connect accounts to sign in with and power integrations"
		>
			<SettingsSection title="Accounts">
				<ConnectionsSettings />
			</SettingsSection>
			{import.meta.env.VITE_SAYR_EDITION === "cloud" && (
				<SettingsSection
					title="Connected apps"
					description="AI assistants and other apps you've allowed to act on your behalf through Sayr's MCP server."
				>
					<ConnectedAppsSettings />
				</SettingsSection>
			)}
		</SubWrapper>
	);
}
