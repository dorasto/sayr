import type { ThemeSwitchProps } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { ModeToggle } from "@/components/ModeToggle";
import { cn } from "@/lib/utils";

/**
 * The docs layout's theme switch slot. Fumadocs' own switch calls its next-themes integration, which is turned off in
 * `__root.tsx` (the site's theme is the cookie-based `ThemeProvider`), so it never did anything. This puts the site's
 * own toggle in its place; `className` is the layout's placement for the slot.
 */
export function DocsThemeSwitch({ className }: ThemeSwitchProps) {
	return (
		<div className={cn("flex items-center", className)}>
			<ModeToggle />
		</div>
	);
}
