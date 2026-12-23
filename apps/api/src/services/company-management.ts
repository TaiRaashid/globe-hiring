import { type companies, type companyLocations } from "@globe-hiring/database";
import { describeCoordinateProblem } from "./company-publication.js";

type CompanyChanges = Partial<typeof companies.$inferInsert>;
type Headquarters = Pick<typeof companyLocations.$inferInsert, "city" | "region" | "country" | "countryCode" | "latitude" | "longitude">;
export type CompanyEdit = { changes: CompanyChanges; headquarters?: Headquarters | null };
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function parseCompanyEdit(body: unknown): CompanyEdit {
  if (!record(body) || !Object.keys(body).length) throw new Error("Provide company fields to update.");
  const changes: Record<string, unknown> = {};
  const allowed = new Set(["name", "description", "websiteUrl", "logoUrl", "careersUrl", "foundedYear", "workMode", "teamSizeLabel", "fundingStage", "fundingTotal", "fundingValuation", "headquarters"]);
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key)) throw new Error(`Unsupported field: ${key}`);
    if (key === "headquarters") continue;
    if (key === "foundedYear" || key === "fundingTotal" || key === "fundingValuation") {
      if (value === null && key !== "fundingTotal") { changes[key] = null; continue; }
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || (key === "foundedYear" && (value < 1 || value > new Date().getUTCFullYear()))) throw new Error(`Invalid ${key}.`);
      changes[key] = value;
    } else if (key === "workMode") {
      if (value !== null && value !== "remote" && value !== "hybrid" && value !== "on_site") throw new Error("Invalid work mode.");
      changes[key] = value;
    } else {
      if (value === null && key !== "name" && key !== "description") { changes[key] = null; continue; }
      if (typeof value !== "string" || value.length > (key === "description" ? 30000 : 2048)) throw new Error(`Invalid ${key}.`);
      const trimmed = value.trim();
      if (key === "name" && !trimmed) throw new Error("Company name is required.");
      if (key.endsWith("Url") && trimmed) {
        let url: URL;
        try { url = new URL(trimmed); } catch { throw new Error(`Invalid ${key}.`); }
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error(`Invalid ${key}.`);
      }
      changes[key] = trimmed || (key === "description" ? "" : null);
    }
  }
  const result: CompanyEdit = { changes: changes as CompanyChanges };
  if ("headquarters" in body) {
    const h = body.headquarters;
    if (h === null) result.headquarters = null;
    else {
      if (!record(h)) throw new Error("Invalid headquarters.");
      const problem = describeCoordinateProblem(h.latitude, h.longitude);
      if (problem) throw new Error(problem);
      const str = (key: string) => {
        const value = h[key];
        if (value === undefined || value === null) return "";
        if (typeof value !== "string" || value.length > 250) throw new Error(`Invalid headquarters ${key}.`);
        return value.trim();
      };
      const code = str("countryCode").toUpperCase();
      if (code && !/^[A-Z]{2}$/.test(code)) throw new Error("Country code must have two letters.");
      result.headquarters = { city: str("city"), region: str("region") || null, country: str("country"), countryCode: code || null, latitude: h.latitude as number, longitude: h.longitude as number };
    }
  }
  return result;
}
