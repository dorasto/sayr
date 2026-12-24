import { createFileRoute } from "@tanstack/react-router";
import { SubWrapper } from "@/components/generic/wrapper";
import UserSettings, { UserPreferences } from "@/components/pages/admin/settings";
import { DataExport } from "@/components/settings/sections/data-export";
import { SettingsSection } from "@/components/settings/settings-section";
import { seo } from "@/seo";

export const Route = createFileRoute("/(admin)/settings/")({
	head: () => ({ meta: seo({ title: "Settings" }) }),
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<SubWrapper title="Settings" style="compact">
			<SettingsSection title="General">
				<UserSettings />
			</SettingsSection>
			<SettingsSection title="Preferences">
				<UserPreferences />
			</SettingsSection>
			<SettingsSection title="Privacy">
				<DataExport />
			</SettingsSection>
		</SubWrapper>
	);
}
