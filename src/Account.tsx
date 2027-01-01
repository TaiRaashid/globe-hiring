import { useState, useContext, useRef, useEffect, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import {
  Bookmark,
  Check,
  LogOut,
  UserRound,
  X,
  ArrowUpRight,
} from "lucide-react";
import {
  account,
  same,
  connect,
  login,
  getItems,
  pendingKey,
  storageKey,
  type Target,
  type Saved,
} from "./accountContext";
import type { Company } from "./company";
import Badge from "./Badge";
import { jobsEnabled } from "./jobs";
import "./account.css";

export function SaveButton({ kind, id }: { kind: Target["kind"]; id: string }) {
  const { items, toggle, busy } = useContext(account);
  if (!jobsEnabled) return null;
  const target = { kind, item_id: id };
  const saved = items.some((row) => same(row, target));
  return (
    <button
      className="orbit-save"
      disabled={busy}
      aria-pressed={saved}
      aria-label={saved ? "Unsave " + kind : "Save " + kind}
      onClick={() => toggle(target)}
    >
      {saved ? <Check size={16} /> : <Bookmark size={16} />}
      {saved ? "Saved" : "Save " + kind}
    </button>
  );
}

function resume() {
  if (!jobsEnabled) return false;
  try {
    return Boolean(
      localStorage.getItem(storageKey) || sessionStorage.getItem(pendingKey),
    );
  } catch {
    return false;
  }
}
function displayName(user: User) {
  const value = user.user_metadata?.full_name;
  return typeof value === "string" ? value.slice(0, 60) : "";
}
function Profile({ user, done }: { user: User; done: () => void }) {
  const [name, setName] = useState(displayName(user));
  const [message, report] = useState("");
  const [busy, wait] = useState(false);
  return (
    <form
      className="orbit-profile"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        wait(true);
        try {
          const db = await connect();
          const { error } = await db.auth.updateUser({
            data: { full_name: name.trim() },
          });
          report(error ? "Could not update your name." : "Name updated.");
        } catch {
          report("Please try again.");
        } finally {
          wait(false);
        }
      }}
    >
      <small>{user.email}</small>
      <label>
        Display name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={60}
          required
        />
      </label>
      <button className="orbit-primary" disabled={busy || !name.trim()}>
        Update name
      </button>
      <p role="status">{message}</p>
      <button
        disabled={busy}
        type="button"
        onClick={async () => {
          wait(true);
          try {
            const { error } = await (
              await connect()
            ).auth.signOut({ scope: "local" });
            if (error) throw error;
            done();
          } catch {
            report("Sign out failed. Try again.");
          } finally {
            wait(false);
          }
        }}
      >
        <LogOut size={16} />
        Sign out
      </button>
    </form>
  );
}

export default function Account({
  children,
  companies,
  locate,
}: {
  children: ReactNode;
  companies: Company[];
  locate: (c: Company) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [user, setUser] = useState<User | null>(null);
  const [items, update] = useState<Saved[]>([]);
  const [tab, choose] = useState<"company" | "job" | "profile">("company");
  const [intent, setIntent] = useState<Target | null>(null);
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  const [retry, reload] = useState(0);
  const [failed, fail] = useState(false);
  const generation = useRef(0);
  const identity = useRef<string | undefined>(undefined);
  function show() {
    if (!dialog.current?.open) dialog.current?.showModal();
  }
  useEffect(() => {
    if (!jobsEnabled || (!resume() && !retry)) return;
    let alive = true;
    let off = () => {};
    async function start() {
      const db = await connect();
      if (!alive) return;
      const params = new URLSearchParams(location.search);
      const pending = sessionStorage.getItem(pendingKey);
      if (pending && (params.has("code") || params.has("error"))) {
        const code = params.get("code");
        const { error } = code
          ? await db.auth.exchangeCodeForSession(code)
          : { error: true };
        if (!alive) return;
        sessionStorage.removeItem(pendingKey);
        history.replaceState(null, "", location.pathname);
        show();
        if (error) report("Sign-in was interrupted. Please try again.");
        else {
          const target = JSON.parse(pending) as Target | null;
          if (
            target &&
            ["company", "job"].includes(target.kind) &&
            typeof target.item_id === "string"
          ) {
            setIntent(target);
            choose(target.kind);
          }
        }
      }
      const { data } = db.auth.onAuthStateChange((_event, session) => {
        if (!alive) return;
        const u = session?.user ?? null;
        const token = ++generation.current;
        if (identity.current !== u?.id) {
          if (identity.current) {
            setIntent(null);
            report("");
          }
          identity.current = u?.id;
          update([]);
          fail(false);
        }
        setUser(u);
        if (!u) {
          update([]);
          wait(false);
          setIntent(null);
          return;
        }
        wait(true);
        // Leave the Auth callback before starting a query which reads the session.
        setTimeout(() => {
          if (!alive || token !== generation.current) return;
          getItems(db)
            .then((rows) => {
              if (alive && token === generation.current) {
                update(rows);
                fail(false);
              }
            })
            .catch(() => {
              if (alive && token === generation.current) {
                update([]);
                fail(true);
              }
            })
            .finally(() => {
              if (alive && token === generation.current) wait(false);
            });
        }, 0);
      });
      off = () => data.subscription.unsubscribe();
    }
    start().catch(() => {
      if (alive) {
        report("Could not restore your session. Try signing in again.");
        show();
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, [retry]);

  async function toggle(target: Target) {
    report("");
    if (!user) {
      setIntent(target);
      choose(target.kind);
      show();
      return;
    }
    if (failed) {
      show();
      return;
    }
    const remove = items.some((s) => same(target, s));
    const token = generation.current;
    wait(true);
    try {
      const db = await connect();
      const table = db.from("orbit_saves");
      const { error } = await (remove
        ? table.delete().eq("kind", target.kind).eq("item_id", target.item_id)
        : table.insert(target));
      if (error && error.code !== "23505") throw error;
      const rows = await getItems(db);
      if (token === generation.current) {
        update(rows);
        setIntent(null);
      }
    } catch {
      if (token === generation.current) {
        report("Could not confirm this change. Reload your saved items.");
        fail(true);
        show();
      }
    } finally {
      if (token === generation.current) wait(false);
    }
  }
  const filtered = items.filter((s) => s.kind === tab);
  const close = () => dialog.current?.close();
  return (
    <account.Provider
      value={{ signedIn: Boolean(user), items, busy, toggle, show }}
    >
      {children}
      {jobsEnabled && (
        <dialog
          ref={dialog}
          className="orbit-account"
          aria-labelledby="account-title"
          onKeyDown={(e) => e.stopPropagation()}
          onClose={() => {
            choose("company");
            setIntent(null);
            report("");
          }}
        >
          <div className="orbit-head">
            <div>
              <small>Startup Orbit</small>
              <h2 id="account-title">
                {user
                  ? "My Orbit"
                  : intent
                    ? "Save this " + intent.kind
                    : "Sign in or sign up"}
              </h2>
            </div>
            <button onClick={close} aria-label="Close account">
              <X size={20} />
            </button>
          </div>
          {message && <p role="status">{message}</p>}
          {!user ? (
            <div className="orbit-intro">
              <p>
                Continue with Google to save companies and jobs across devices.
                New here? Your first sign-in creates your account.
              </p>
              <button
                className="orbit-primary"
                disabled={busy}
                onClick={async () => {
                  report("");
                  wait(true);
                  try {
                    if (!(await login(intent)))
                      report(
                        "Google sign-in is not enabled yet. You can still explore and apply.",
                      );
                  } catch {
                    report("Sign-in is unavailable. Please try again.");
                  } finally {
                    wait(false);
                  }
                }}
              >
                <UserRound size={18} />
                Continue with Google
              </button>
              <button onClick={close}>Keep exploring</button>
              <small>
                Supabase handles Google sign-in for Startup Orbit.{" "}
                <a href="/privacy/" target="_blank" rel="noreferrer">
                  Privacy policy
                </a>{" "}
                ·{" "}
                <a href="/terms/" target="_blank" rel="noreferrer">
                  Terms
                </a>{" "}
                ·{" "}
                <a href="/contact/" target="_blank" rel="noreferrer">
                  Contact
                </a>
              </small>
            </div>
          ) : (
            <>
              <div className="orbit-tabs">
                {(["company", "job", "profile"] as const).map((t, i) => (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => choose(t)}
                  >
                    {["Companies", "Jobs", "Profile"][i]}
                  </button>
                ))}
              </div>
              {tab === "profile" ? (
                <Profile key={user.id} user={user} done={close} />
              ) : failed ? (
                <button
                  onClick={() => {
                    report("");
                    reload((v) => v + 1);
                  }}
                >
                  Retry loading saved items
                </button>
              ) : (
                <>
                  {intent &&
                    intent.kind === tab &&
                    !items.some((row) => same(row, intent)) && (
                      <button
                        className="orbit-primary"
                        disabled={busy}
                        onClick={() => toggle(intent)}
                      >
                        Confirm save · {intent.item_id.split(":")[0]}
                      </button>
                    )}
                  {busy && <p role="status">Updating saved items…</p>}
                  {!filtered.length && !busy && !intent && (
                    <p>
                      No saved {tab === "job" ? "jobs" : "companies"} yet. Use
                      the bookmark button when you find one you like.
                    </p>
                  )}
                  {filtered.map(({ item_id: id, kind, listing }) => {
                    const company = companies.find((c) => c.id === id);
                    return (
                      <div className="orbit-row" key={id}>
                        {kind === "company" && company ? (
                          <button
                            onClick={() => {
                              close();
                              locate(company);
                            }}
                          >
                            <Badge c={company} />
                            <div>
                              {company.name}
                              <small>
                                {company.city}, {company.country}
                              </small>
                            </div>
                          </button>
                        ) : listing &&
                          /^https:\/\//i.test(listing.apply_url) ? (
                          <a
                            href={listing.apply_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <div>
                              {listing.title}
                              <small>
                                {listing.company} · {listing.location_text}
                              </small>
                            </div>
                            <ArrowUpRight size={17} />
                          </a>
                        ) : (
                          <div>
                            No longer available<small>{id.split(":")[0]}</small>
                          </div>
                        )}
                        <button
                          disabled={busy}
                          aria-label={
                            "Remove " + (listing?.title ?? company?.name ?? id)
                          }
                          onClick={() => toggle({ item_id: id, kind })}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </>
          )}
        </dialog>
      )}
    </account.Provider>
  );
}

export function AccountButton() {
  const { items, show, signedIn } = useContext(account);
  if (!signedIn) {
    return (
      <button
        className="orbit-launch orbit-sign-in"
        aria-haspopup="dialog"
        onClick={show}
      >
        <UserRound size={17} aria-hidden="true" />
        Sign in
      </button>
    );
  }
  return (
    <button
      className="orbit-launch"
      aria-haspopup="dialog"
      aria-label="My Orbit, saved items and profile"
      title="Saved items and profile"
      onClick={show}
    >
      <Bookmark size={18} />
      <b>My Orbit{items.length ? " · " + items.length : ""}</b>
    </button>
  );
}
