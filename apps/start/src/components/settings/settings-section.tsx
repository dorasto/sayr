import { Label } from "@repo/ui/components/label";
import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

/*
 * The building blocks of every settings page (user and organization), so they all read the same way:
 *
 *   SubWrapper title (the page)
 *   └ SettingsSection — larger heading ("General", "Tags")
 *     ├ SettingsCard — the bg-card list of Tiles/rows, when the section is a single card
 *     └ SettingsGroup — smaller subheading + its own card, when a section holds several cards
 *
 * A subheading never appears without a section heading above it. See the `ui-design-system` skill.
 */

interface SettingsSectionProps {
	title: string;
	/** One short line under the heading, only when the cards themselves can't say it. */
	description?: ReactNode;
	/** Right-aligned next to the heading (e.g. a "New" button). */
	action?: ReactNode;
	children: ReactNode;
	className?: string;
}

/** A top-level block of a settings page: larger heading, optional one-line description, then its cards or groups. */
export function SettingsSection({ title, description, action, children, className }: SettingsSectionProps) {
	return (
		<section className={cn("flex flex-col gap-3", className)}>
			<div className="flex items-end justify-between gap-3">
				<div className="flex min-w-0 flex-col">
					<Label variant="heading">{title}</Label>
					{description && <span className="text-xs text-muted-foreground">{description}</span>}
				</div>
				{action}
			</div>
			<div className="flex flex-col gap-6">{children}</div>
		</section>
	);
}

interface SettingsGroupProps {
	title: string;
	children: ReactNode;
	/** Wrap the children in a `SettingsCard` (default). Off for content that brings its own layout, e.g. a grid. */
	card?: boolean;
	className?: string;
}

/** One card inside a section that holds several: smaller subheading, then the card. */
export function SettingsGroup({ title, children, card = true, className }: SettingsGroupProps) {
	return (
		<div className={cn("flex flex-col gap-3", className)}>
			<Label variant="subheading">{title}</Label>
			{card ? <SettingsCard>{children}</SettingsCard> : children}
		</div>
	);
}

/** The card settings rows sit in. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
	return <div className={cn("flex flex-col rounded-lg bg-card", className)}>{children}</div>;
}
