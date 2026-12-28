import type { Company } from "./company";
import marks from "./marks.json";

const local: Record<string, string> = marks;
export function markFor(company: Company) {
  return Object.hasOwn(local, company.id) ? local[company.id] : undefined;
}
export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return (
    words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)
  ).toUpperCase();
}
