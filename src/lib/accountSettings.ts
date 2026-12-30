import { parseAttendees } from "./attendees";

export type Contact = { name: string; alias: string; team: string };
export const minutesTemplates = ["standard", "sync", "interview", "lesson", "sales", "panel", "research", "brainstorm", "custom"] as const;
export const exportTemplates = ["normal", "formal", "compact", "custom"] as const;

export function cleanContacts(value: unknown): Contact[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const rows: Contact[] = [];
  for (const row of value) {
    if (!row || [row.name,row.alias,row.team].some(v => typeof v !== "string" || v.length > 80)) return null;
    const name = row.name.trim();
    const team = row.team.trim();
    if (!name || /[,，、;；|｜\n\r]/.test(name) ||
        rows.some(person => person.name === name && person.team === team)) return null;
    rows.push({ name, alias: row.alias.trim(), team });
  }
  return rows;
}

export function cleanTerms(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) return null;
  const terms = parseAttendees(value).map(term => term.display);
  if (terms.length > 30 || terms.some(term => term.length > 50 || term.split(/\s+/).length > 6)) return null;
  return terms.join("\n");
}

export function templateFocus(template?: string, instructions?: string) {
  if (template === "custom") return instructions?.trim() || undefined;
  if (template === "lesson") return "Within key topics, organize concepts, examples, questions and exercises by learning objective.";
  if (template === "sales") return "Structure topics by customer need, proposed solution, objections, commitments and follow-up.";
  if (template === "panel") return "Group the discussion by question. Contrast participants' positions and separate consensus from disagreement.";
  if (template === "research") return "Structure topics by research question, method, evidence, limitations and open questions.";
  if (template === "brainstorm") return "Group ideas by theme. Separate proposals, evaluation criteria and selected experiments.";
  if (template === "sync") return "Group updates by workstream. Highlight progress, blockers, dependencies and next steps.";
  if (template === "interview") return "Group questions and answers by theme. Attribute views to the correct speaker and distinguish opinions from decisions.";
}
