import { useEffect, useState } from "react";
import { Check, Link2 } from "lucide-react";

export default function CopyLink({
  kind,
  id,
}: {
  kind: "company" | "job";
  id: string;
}) {
  const [status, set] = useState<"idle" | "copied" | "manual">("idle");
  const url = new URL(
    "/" + kind + "/" + encodeURIComponent(id) + (kind === "company" ? "/" : ""),
    location.origin,
  ).href;
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => set("idle"), 2200);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <>
      <button
        className="orbit-save share-link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            set("copied");
          } catch {
            set("manual");
          }
        }}
      >
        {status === "copied" ? <Check size={15} /> : <Link2 size={15} />}
        <span aria-live="polite">
          {status === "copied" ? "Copied" : "Copy link"}
        </span>
      </button>
      {status === "manual" && (
        <input
          aria-label={"Share " + kind + " link"}
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  );
}
