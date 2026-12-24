import { cn } from "@repo/ui/lib/utils";
import type { MouseEvent } from "react";
import type { KbHeading } from "@/lib/portal/kb";

interface KbTocProps {
	headings: ReadonlyArray<KbHeading>;
	/** The heading currently at the top of the page. */
	activeId?: string | null;
}

/** An article's headings as in-page links, nested by level, with the current one marked. Works without JavaScript. */
export function KbToc({ headings, activeId }: KbTocProps) {
	const jump = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
		const target = document.getElementById(id);
		if (!target) return;
		event.preventDefault();
		target.scrollIntoView({ behavior: "smooth", block: "start" });
		history.replaceState(history.state, "", `#${id}`);
	};

	return (
		<ul className="flex flex-col border-l">
			{headings.map((heading) => (
				<li key={heading.id}>
					<a
						href={`#${heading.id}`}
						onClick={(event) => jump(event, heading.id)}
						aria-current={heading.id === activeId ? "location" : undefined}
						style={{ paddingLeft: `${0.75 + heading.depth * 0.75}rem` }}
						className={cn(
							"-ml-px block truncate border-l border-transparent py-1 pr-2 text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:text-foreground",
							heading.id === activeId && "border-primary text-foreground"
						)}
					>
						{heading.text}
					</a>
				</li>
			))}
		</ul>
	);
}
