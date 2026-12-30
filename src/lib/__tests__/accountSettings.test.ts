import test from "node:test";
import assert from "node:assert/strict";
import { cleanContacts, cleanTerms, templateFocus } from "../accountSettings";

test("directory keeps private aliases and teams separate and rejects malformed rows", () => {
  const person = { name:" Ana ", alias:"A", team:"Sales" };
  assert.deepEqual(cleanContacts([person]), [{ ...person, name:"Ana" }]);
  assert.equal(cleanContacts([{ ...person, name:" " }]), null);
  assert.equal(cleanContacts([{ ...person, team:4 }]), null);
  assert.equal(cleanContacts([person,person]), null);
});

test("recognition terms preserve phrases and deduplicate, template does not invent decisions", () => {
  assert.equal(cleanTerms("Example One，Beta\nexample one"),"Example One\nBeta");
  assert.equal(cleanTerms("a".repeat(51)),null);
  assert.equal(cleanTerms(Array.from({length:31},(_,i)=>String(i)).join(",")),null);
  assert.equal(templateFocus("custom","  Open issues "),"Open issues");
  assert.equal(templateFocus("standard"),undefined);
  assert.match(templateFocus("sync")!,/blockers/);
  assert.match(templateFocus("interview")!,/questions/);
});
