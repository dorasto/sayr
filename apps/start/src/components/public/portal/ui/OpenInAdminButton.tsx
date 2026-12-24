import { Button } from "@repo/ui/components/button";
import { IconArrowUpRight } from "@tabler/icons-react";

interface OpenInAdminButtonProps {
	/** Path in the admin app, without the root (e.g. `/<orgId>/tasks/12`). */
	path: string;
}

/**
 * The members-only arrow icon that opens the current post, release or article in the admin app, in a new tab. Callers
 * decide visibility (`useIsOrgMember`); this only renders the link.
 */
export function OpenInAdminButton({ path }: OpenInAdminButtonProps) {
	return (
		<Button
			variant="ghost"
			size="sm"
			className="h-6 w-6 gap-2 p-1"
			aria-label="Open internally"
			tooltipText="Open in the admin app"
			tooltipSide="bottom"
			nativeButton={false}
			render={
				// biome-ignore lint/a11y/useAnchorContent: the Button supplies the icon and aria-label
				<a href={`${import.meta.env.VITE_URL_ROOT}${path}`} target="_blank" rel="noopener noreferrer" />
			}
		>
			<IconArrowUpRight aria-hidden />
		</Button>
	);
}
