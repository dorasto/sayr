import { createFileRoute } from "@tanstack/react-router";
import { SubWrapper } from "@/components/generic/wrapper";
import SettingsOrganizationPage from "@/components/pages/admin/settings/orgId/root";
import Danger from "@/components/pages/admin/settings/orgId/root/danger";
import Preferences from "@/components/pages/admin/settings/orgId/root/preferences";
import { SettingsSection } from "@/components/settings/settings-section";

export const Route = createFileRoute("/(admin)/settings/org/$orgId/")({
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<SubWrapper title="Organization Settings" style="compact">
			<SettingsSection title="General">
				<SettingsOrganizationPage />
			</SettingsSection>
			<SettingsSection title="Preferences">
				<Preferences />
			</SettingsSection>
			<Danger />
		</SubWrapper>
	);
}
