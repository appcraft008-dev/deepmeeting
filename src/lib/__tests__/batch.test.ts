import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateBatch, defaultSelection } from "../batch";

test("preselect only complete recordings in file order", () => {
  assert.deepEqual(defaultSelection([12,30,8,1],20), [true,false,true,false]);
  assert.deepEqual(defaultSelection([1,2],0), [false,false]);
});
test("split a single top-up across files without rounding money twice", () => {
  assert.deepEqual(allocateBatch([12,30,8],{free:20,month:"2026-12",rate:3}), [
    {free:12,extra:0,cents:null},{free:8,extra:22,cents:66},{free:0,extra:8,cents:24},
  ]);
});
