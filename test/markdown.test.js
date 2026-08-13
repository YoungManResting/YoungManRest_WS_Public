import assert from "node:assert/strict";
import test from "node:test";

import { markdownToYDoc, yDocToMarkdown } from "../src/markdown.js";

test("converts README markdown to a Yjs document without duplicating content", () => {
  const markdown = [
    "# 스터디",
    "",
    "- [ ] 첫 번째 일정",
    "- [x] 완료된 일정",
    "",
    "| 이름 | 상태 |",
    "| --- | --- |",
    "| 지혁 | 진행 중 |",
    "",
  ].join("\n");

  const restored = yDocToMarkdown(markdownToYDoc(markdown));

  assert.equal(restored.match(/# 스터디/g)?.length, 1);
  assert.match(restored, /- \[ \] 첫 번째 일정/);
  assert.match(restored, /\| 지혁 \| 진행 중 \|/);
});
