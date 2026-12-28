import assert from "node:assert/strict";

// Explicit allowlist. Never send full job descriptions or collector metadata.
export function jobDetail(job) {
  const detail = {};
  for (const key of [
    "requiredSkills",
    "preferredSkills",
    "techStack",
    "responsibilities",
    "education",
    "languages",
  ]) {
    const values = job[key] ?? [];
    assert(
      Array.isArray(values) &&
        values.every((v) => typeof v === "string" && v.length <= 200),
      "Invalid " + key,
    );
    const clean = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
    if (clean.length) detail[key] = clean;
  }
  const { experienceMinYears: min, experienceMaxYears: max } = job;
  if (
    (min == null || max == null || min <= max) &&
    [min, max].every(
      (n) => n == null || (Number.isFinite(n) && n >= 0 && n <= 60),
    )
  ) {
    if (min != null) detail.experienceMinYears = min;
    if (max != null) detail.experienceMaxYears = max;
  }
  if (job.equivalentExperienceAccepted === true && detail.education)
    detail.equivalentExperienceAccepted = true;
  return detail;
}
