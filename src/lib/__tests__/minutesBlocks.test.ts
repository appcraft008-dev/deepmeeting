import assert from "node:assert/strict";
import { test } from "node:test";
import { finishChineseMinutes, minutesEmphasis, minutesExportText, parseMinutesBlocks, resolveMinutesEvidence } from "../minutesBlocks";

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

test("evidence markers only resolve against the excerpts supplied to the model", () => {
  assert.equal(resolveMinutesEvidence("依据 {{s:S2}}，另一处 {{s:1}}，未知 {{s:S3}}，自填 {{t:12.3}}", [0.2, 35.6]),
    "依据 {{t:35.6}}，另一处 {{t:0.2}}，未知 ，自填 ");
});


test("the business template keeps callouts, nested bullets and inline emphasis", () => {
  const blocks = parseMinutesBlocks("## 三、议题一：交付\n> **重点关切**：按期完成。{{t:1}}\n---\n- 第一阶段\n  - 小规模验证");
  assert.deepEqual(blocks, [
    { kind: "heading", text: "三、议题一：交付" },
    { kind: "quote", text: "**重点关切**：按期完成。{{t:1}}" },
    { kind: "bullet", text: "第一阶段" },
    { kind: "bullet", text: "小规模验证", indent: 1 },
  ]);
  assert.deepEqual(minutesEmphasis("**重点关切**：按期完成。").filter(({ text }) => text), [
    { text: "重点关切", bold: true },
    { text: "：按期完成。", bold: false },
  ]);
});


test("promotes a misplaced action table and keeps evidence and verification order", () => {
  const table = "| # | 行动项 | 责任方 | 时间/节点 |\n|---|---|---|---|\n| 1 | 确认预算 {{s:S2}} | 项目组 | 周五 |";
  const result = finishChineseMinutes([
    "## 一、会议基本信息",
    "## 二、会议背景与开场",
    "## 三、议题一：交付\n- 讨论试点。",
    "## 四、议题二：行动项确认\n\n### 行动项\n\n" + table,
    "## 五、待核实事项\n- 两种口径待确认。",
  ].join("\n\n"));
  assert.match(result, /## 四、行动项汇总\n\n\| # \|/);
  assert.match(result, /## 五、待核实事项/);
  assert.ok(result.includes(table));
  assert.doesNotMatch(result, /行动项确认/);
  assert.equal(finishChineseMinutes(result), result);
});
