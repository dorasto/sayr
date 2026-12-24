import { buttonVariants } from "@repo/ui/components/button";
import { IconBook } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";

interface KbNotFoundProps {
	orgSlug: string;
	/** What was asked for; the whole knowledge base when it's off or has nothing public. */
	kind: "knowledge-base" | "collection" | "article";
}

const TITLES: Record<KbNotFoundProps["kind"], string> = {
	"knowledge-base": "Nothing here yet",
	collection: "Collection not found",
	article: "Article not found",
};

/**
 * Knowledge base fallback, like `ReleaseNotFound`. Private, unpublished and missing content all land here, so a
 * private article's link can't be told apart from a wrong one.
 */
export function KbNotFound({ orgSlug, kind }: KbNotFoundProps) {
	return (
		<div className="h-full overflow-y-auto">
			<div className="mx-auto flex w-full max-w-[1120px] justify-center px-4 py-24 md:px-6">
				<div className="mx-auto flex max-w-[340px] flex-col items-center text-center">
					<span
						aria-hidden
						className="mb-3.5 inline-flex size-12 items-center justify-center rounded-xl bg-muted text-muted-foreground"
					>
						<IconBook className="size-6" />
					</span>
					<h1 className="font-semibold! text-base! text-foreground">{TITLES[kind]}</h1>
					<p className="mt-1.5 text-muted-foreground text-sm leading-[21px]">
						{kind === "knowledge-base"
							? "This organization hasn't published any articles."
							: "It may have been removed, or the link is wrong."}
					</p>
					<div className="mt-4 flex flex-wrap items-center justify-center gap-2">
						<Link
							to={kind === "knowledge-base" ? "/orgs/$orgSlug" : "/orgs/$orgSlug/kb"}
							params={{ orgSlug }}
							className={buttonVariants({ variant: "outline", size: "sm" })}
						>
							{kind === "knowledge-base" ? "Go to Feedback" : "Back to the knowledge base"}
						</Link>
					</div>
				</div>
			</div>
		</div>
	);
}
