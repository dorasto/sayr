import { useEffect, useState } from "react";

/** How far below the top of the viewport a heading counts as the one being read. */
const READING_LINE_PX = 120;

/**
 * The id of the heading the reader is in: the last of `ids` whose heading is above the reading line, or the first one
 * before any is. Listens for scrolls in capture, so it follows the page's own scroll container.
 */
export function useActiveHeading(ids: ReadonlyArray<string>): string | null {
	const [active, setActive] = useState<string | null>(ids[0] ?? null);

	useEffect(() => {
		if (ids.length === 0) return;
		let frame = 0;
		const update = () => {
			frame = 0;
			let current = ids[0] ?? null;
			for (const id of ids) {
				const el = document.getElementById(id);
				if (el && el.getBoundingClientRect().top <= READING_LINE_PX) current = id;
			}
			setActive(current);
		};
		const onScroll = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		document.addEventListener("scroll", onScroll, { capture: true, passive: true });
		return () => {
			document.removeEventListener("scroll", onScroll, { capture: true });
			if (frame) cancelAnimationFrame(frame);
		};
	}, [ids]);

	return active;
}
