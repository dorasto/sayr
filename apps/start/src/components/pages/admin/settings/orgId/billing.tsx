import type { PlanLimits } from "@repo/edition";
import { Button } from "@repo/ui/components/button";
import { Separator } from "@repo/ui/components/separator";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import { useKnowledgeBaseUsage } from "@/components/knowledge-base/use-knowledge-base";
import { useLayoutOrganizationSettings } from "@/contexts/ContextOrgSettings";
import { useServerEventsSubscription } from "@/hooks/useServerEventsSubscription";
import { getSubscriptionDetails, type SubscriptionDetails } from "@/lib/fetches/organization";
import { BillingCurrentPlan } from "./billing/billing-current-plan";
import { BillingOrderHistory } from "./billing/billing-order-history";
import { BillingPlanComparison } from "./billing/billing-plan-comparison";
import { BillingSeatManagement } from "./billing/billing-seat-management";
import { BillingSubscriptionDetails } from "./billing/billing-subscription-details";
import { BillingUpgradePrompt } from "./billing/billing-upgrade-prompt";
import type { UsageEntry } from "./billing/billing-usage";
import { BillingUsage } from "./billing/billing-usage";

const API_URL = import.meta.env.VITE_APP_ENV === "development" ? "/backend-api/internal" : "/api/internal";
export default function SettingsOrganizationBillingPage({ limits }: { limits: PlanLimits }) {
	const { serverEvents, account } = useLayoutData();
	const { organization, setOrganization, views, issueTemplates, releases } = useLayoutOrganizationSettings();
	const memberCount = organization.members.filter((m) => m.seatAssigned).length ?? 0;
	const totalMemberCount = organization.members?.length ?? 0;
	const kbUsage = useKnowledgeBaseUsage(organization.id);
	const [subscription, setSubscription] = useState<SubscriptionDetails | null>(null);

	const refreshSubscription = useCallback(() => {
		if (organization.plan === "free" || !organization.polarSubscriptionId) return;
		getSubscriptionDetails(organization.id).then((res) => {
			if (res.success && res.data) {
				setSubscription(res.data);
			}
		});
	}, [organization.id, organization.plan, organization.polarSubscriptionId]);

	useEffect(() => {
		if (organization.plan === "free" || !organization.polarSubscriptionId) return;
		let cancelled = false;
		getSubscriptionDetails(organization.id).then((res) => {
			if (cancelled) return;
			if (res.success && res.data) {
				setSubscription(res.data);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [organization.id, organization.plan, organization.polarSubscriptionId]);

	const isAdmin = useMemo(() => {
		if (!account) return false;
		const currentMember = organization.members?.find((m) => m.userId === account.id);
		if (!currentMember?.teams) return false;
		return currentMember.teams.some((mt) => mt.team.permissions.admin.administrator);
	}, [account, organization.members]);

	const teamsCount = useMemo(() => {
		const teamIds = new Set<string>();
		for (const member of organization.members ?? []) {
			for (const t of member.teams ?? []) {
				teamIds.add(t.teamId);
			}
		}
		return teamIds.size;
	}, [organization.members]);

	const memberLimit =
		organization.plan === "pro" ? (subscription?.seats ?? organization.seatCount ?? limits.members) : limits.members;

	const usage: Record<string, UsageEntry> = {
		members: { current: memberCount, limit: memberLimit },
		savedViews: { current: views?.length ?? 0, limit: limits.savedViews },
		issueTemplates: {
			current: issueTemplates?.length ?? 0,
			limit: limits.issueTemplates,
		},
		teams: { current: teamsCount, limit: limits.teams },
		releases: { current: releases?.length ?? 0, limit: limits.releases },
		kbCollections: { current: kbUsage.collections, limit: limits.kbCollections, label: "Knowledge base collections" },
		kbArticles: { current: kbUsage.articles, limit: limits.kbArticles, label: "Knowledge base articles" },
	};

	useServerEventsSubscription({
		serverEvents,
		orgId: organization.id,
		organization: organization,
		channel: "admin",
		setOrganization: setOrganization,
	});

	return (
		<div className="flex flex-col gap-9">
			<BillingCurrentPlan totalMembers={totalMemberCount} subscription={subscription} />
			{organization.plan === "free" && <BillingUpgradePrompt />}
			{isAdmin && <BillingSubscriptionDetails subscription={subscription} />}
			{isAdmin && <BillingSeatManagement subscription={subscription} onSeatsUpdated={refreshSubscription} />}
			<BillingUsage usage={usage} />
			{isAdmin && <BillingOrderHistory />}

			<Separator />
			<BillingPlanComparison />
		</div>
	);
}
