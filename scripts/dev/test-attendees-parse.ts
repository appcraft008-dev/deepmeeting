import { parseAttendees } from "../../src/lib/attendees";

const cases: Array<{ input: string; expected: number }> = [
  { input: "Alice, Bob", expected: 2 },
  { input: "张三，李四", expected: 2 },
  { input: "张三、李四\n王五", expected: 3 },
  { input: " Alice ;  Bob  | Charlie ", expected: 3 },
];

for (const c of cases) {
  const out = parseAttendees(c.input);
  console.log("INPUT:", JSON.stringify(c.input));
  console.log("OUT:", out);
  console.log("COUNT:", out.length, "EXPECTED:", c.expected);
  console.log("---");
}
