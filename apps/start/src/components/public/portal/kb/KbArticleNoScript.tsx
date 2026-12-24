import { cn } from "@repo/ui/lib/utils";
import { formatDate } from "@repo/util";
import { DESCRIPTION_PROSE } from "@/components/public/portal/post/prose";

interface KbArticleNoScriptProps {
	title: string;
	updatedAt: string;
	html: string;
}

/**
 * The article for readers without JavaScript (and crawlers that don't run it). `Page` renders only on the client, so
 * the server-rendered page would otherwise hold just a loader; this copy is in the HTML and shows when scripts are off.
 */
export function KbArticleNoScript({ title, updatedAt, html }: KbArticleNoScriptProps) {
	return (
		<noscript>
			<article className="mx-auto h-full w-full max-w-prose overflow-y-auto px-4 py-8">
				<h1 className="font-semibold! text-2xl! text-foreground tracking-tight">{title}</h1>
				<p className="mt-2 mb-6 text-muted-foreground text-xs">
					Updated <time dateTime={updatedAt}>{formatDate(updatedAt, "en-GB")}</time>
				</p>
				<div
					className={cn(DESCRIPTION_PROSE)}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised server-side HTML of the published copy
					dangerouslySetInnerHTML={{ __html: html }}
				/>
			</article>
		</noscript>
	);
}
