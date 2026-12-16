import assert from "node:assert/strict";
import { test } from "node:test";
import { minutesExportText, parseMinutesBlocks } from "../minutesBlocks";

test("business minutes keep agenda subheadings and action-item tables", () => {
  const text = [
    "## 分议题纪要",
    "### 试点计划",
    "- 双方同意先试点。",
    "## 行动项汇总",
    "| 编号 | 行动项 | 责任方 | 时间／节点 |",
    "| --- | --- | --- | --- |",
    "| 1 | 核对 A \\| B 两项方案 {{t:62.4}} | 项目组 | 待确认 |",
    "## 待核实事项",
    "- 两种预算口径待核对。",
  ].join("\n");

  assert.deepEqual(parseMinutesBlocks(text), [
    { kind: "heading", text: "分议题纪要" },
    { kind: "subheading", text: "试点计划" },
    { kind: "bullet", text: "双方同意先试点。" },
    { kind: "heading", text: "行动项汇总" },
    { kind: "table", headers: ["编号", "行动项", "责任方", "时间／节点"], rows: [["1", "核对 A | B 两项方案 {{t:62.4}}", "项目组", "待确认"]] },
    { kind: "heading", text: "待核实事项" },
    { kind: "bullet", text: "两种预算口径待核对。" },
  ]);
  assert.match(minutesExportText(text), /\[1:02\]/);
});
