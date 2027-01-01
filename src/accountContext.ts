import { createContext } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Job } from "./jobs";
export type Target = { kind: "company" | "job"; item_id: string };
export type Saved = Target & {
  listing: Pick<
    Job,
    "title" | "company" | "location_text" | "apply_url"
  > | null;
};
export const account = createContext<{
  signedIn: boolean;
  items: Saved[];
  busy: boolean;
  show: () => void;
  toggle: (target: Target) => void;
}>({
  signedIn: false,
  items: [],
  busy: false,
  show: () => {},
  toggle: () => {},
});
export const same = (a: Target, b: Target) =>
  a.kind === b.kind && a.item_id === b.item_id;
export const storageKey = "startup-orbit-auth-v1";
export const pendingKey = "startup-orbit-intent";
const host = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
let client: Promise<SupabaseClient> | undefined;
export function connect() {
  return (client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(host, key, {
      auth: { storageKey, flowType: "pkce", detectSessionInUrl: false },
    }),
  ));
}
export async function login(intent: Target | null) {
  const response = await fetch(new URL("/auth/v1/settings", host), {
    headers: { apikey: key },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !(await response.json()).external?.google) return false;
  const db = await connect();
  sessionStorage.setItem(pendingKey, JSON.stringify(intent));
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + "/" },
  });
  if (error) throw error;
  return true;
}
export async function getItems(db: SupabaseClient) {
  const result: Saved[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db
      .rpc("orbit_saved_items")
      .range(offset, offset + 99);
    if (error || !Array.isArray(data))
      throw new Error("Saved items unavailable");
    result.push(...data);
    if (data.length < 100) return result;
  }
}
