import { describe, expect, it } from "vitest";
import { extractPlainText } from "./prosekit-text";

describe("extractPlainText", () => {
	it("keeps the display text of mentions", () => {
		const mention = (value?: string) => ({ type: "mention", attrs: { id: "1", kind: "user", value } });
		const text = (value: string) => ({ type: "text", text: value });
		const doc = {
			type: "doc",
			content: [
				{ type: "paragraph", content: [text("Assign "), mention("@jane"), text(" to "), mention("SAY-12")] },
				{ type: "paragraph", content: [text("Then "), mention()] },
			],
		};
		expect(extractPlainText(doc)).toBe("Assign @jane to SAY-12 Then ");
	});
});
