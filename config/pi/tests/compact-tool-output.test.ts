import assert from "node:assert/strict";
import { test } from "node:test";
import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { CompactPreview } from "../extensions/compact-tool-output.ts";

test("caps wrapped terminal rows and keeps the expand hint within the available width", () => {
	const original = new Text("日本語".repeat(16), 0, 0);
	const preview = new CompactPreview(original, 3, "… ctrl+o to expand");
	const rows = preview.render(12);

	assert.equal(rows.length, 3);
	assert.deepEqual(rows.slice(0, 2), original.render(12).slice(0, 2));
	assert.match(rows[2], /ctrl\+o/);
	assert.ok(rows.every((row) => visibleWidth(row) <= 12));

	assert.deepEqual(preview.render(100), original.render(100));
});

test("omits blank spacing and updates the preview when invalidated", () => {
	const original = new Text("first\n\nsecond", 0, 0);
	const preview = new CompactPreview(original, 2, "… ctrl+o to expand");

	assert.deepEqual(preview.render(40).map((row) => row.trimEnd()), ["first", "second"]);

	original.setText("updated");
	preview.invalidate();
	assert.deepEqual(preview.render(40).map((row) => row.trimEnd()), ["updated"]);
});
