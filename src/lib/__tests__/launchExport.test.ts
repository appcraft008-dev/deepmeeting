import { test } from "node:test";
import assert from "node:assert/strict";
import { actionCsv, exportLayout, subtitles, plainText } from "../launchExport";
import transcript from "../../app/meetings/[id]/transcriptCopy.json";
import meeting from "../../app/meetings/[id]/meetingCopy.json";
import flow from "../../app/flowCopy.json";
import reader from "../../app/meetings/[id]/readerCopy.json";
import launch from "../../app/launchCopy.json";
import library from "../../app/my-meetings/libraryCopy.json";
import share from "../../app/share/shareCopy.json";
import signIn from "../../app/signin/signinCopy.json";
import { languages } from "../workspaceLanguage";

test("layout accepts only supported print options", () => {
  assert.deepEqual(exportLayout(new URLSearchParams("size=500&paper=foo&margin=-1&line=0")), exportLayout(new URLSearchParams()));
  const layout = exportLayout(new URLSearchParams("size=12&paper=Letter&margin=20&line=1.5&stamps=0"));
  assert.equal(layout.size,12);
  assert.equal(layout.paper,"Letter");
  assert.equal(layout.stamps,false);
});

test("subtitles preserve edited names and round times across a minute", () => {
  const segments = [{startSec:59.9999,endSec:3600.75,text:"One\n\nTwo",nameEdited:"Ada",speakerRaw:"B"}];
  assert.match(subtitles(segments,"srt"),/^1\n00:01:00,000 --> 01:00:00,750\nAda: One Two/);
  assert.match(subtitles(segments,"vtt"),/^WEBVTT\n\n00:01:00\.000/);
  assert.equal(plainText("## Agenda\n**Action** {{t:65}}"),"Agenda\nAction [1:05]");
});

test("launch, reader, sign-in and sharing messages cover every language with no demo instructions", () => {
  for (const labels of Object.values(reader)) {
    assert.equal(labels.speaker.split("{number}").length, 2);
    assert.equal(labels.playFrom.split("{time}").length, 2);
    assert.equal(labels.evidence.split("{time}").length, 2);
  }
  for (const copy of [launch,signIn,library,share,reader,meeting,transcript,flow]) {
    assert.deepEqual(Object.keys(copy).sort(),Object.keys(languages).sort());
    for (const labels of Object.values(copy)) {
      assert.deepEqual(Object.keys(labels).sort(), Object.keys(copy.en).sort());
      const english: Record<string, string> = copy.en;
      for (const [key, value] of Object.entries(labels)) {
        assert.ok(typeof value === "string");
        assert.deepEqual(value.match(/\{\w+\}/g)?.sort(), english[key].match(/\{\w+\}/g)?.sort(), key);
      }
      assert.ok(Object.values(labels).every(text=>typeof text==="string" && text.trim() && !text.includes("123456")));
    }
  }
});

test("action CSV excludes unrelated tables, quotes fields and prevents spreadsheet formulas", () => {
  const info = "| Language | Topic |\n| --- | --- |\n| en | private |\n";
  assert.equal(actionCsv(info),"");
  const csv = actionCsv(info + "\n| 行动项 | 负责人 |\n| --- | --- |\n| a,\"b\" | =1+1 |");
  assert.ok(csv.includes('"a,""b"""') && csv.includes('"\'=1+1"') && !csv.includes("private"));
});
