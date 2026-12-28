import { useEffect, useRef, useState } from "react";
import { loadDetail } from "./jobs";

function experience(min?: number, max?: number) {
  if (min === undefined && max === undefined) return "";
  const years =
    min === undefined
      ? "Up to " + max
      : max === undefined
        ? min + "+"
        : min === max
          ? String(min)
          : min + "–" + max;
  return years + (years === "1" ? " year" : " years") + " of experience";
}

export default function RoleInfo({ id }: { id: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [attempt, retry] = useState(0);
  const [info, setInfo] = useState<
    Awaited<ReturnType<typeof loadDetail>> | "loading" | "failed"
  >("loading");
  useEffect(() => {
    const controller = new AbortController();
    // The desktop detail pane is hidden on mobile until a result is tapped.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        loadDetail(id, controller.signal)
          .then((data) => {
            if (!controller.signal.aborted) setInfo(data);
          })
          .catch(() => {
            if (!controller.signal.aborted) setInfo("failed");
          });
      },
      { rootMargin: "160px" },
    );
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [id, attempt]);

  if (info === "loading" || info === "failed" || !info)
    return (
      <div className="role-info" ref={root} role="status">
        {info === "loading" ? (
          "Loading role details…"
        ) : info === "failed" ? (
          <>
            Details unavailable.{" "}
            <button
              onClick={() => {
                setInfo("loading");
                retry(attempt + 1);
              }}
            >
              Retry
            </button>
          </>
        ) : (
          "See the original listing for duties and qualifications."
        )}
      </div>
    );
  const required = new Set(info.requiredSkills);
  const preferred = info.preferredSkills?.filter((x) => !required.has(x));
  const tech = info.techStack?.filter(
    (x) => !required.has(x) && !preferred?.includes(x),
  );
  const requirements = [
    experience(info.experienceMinYears, info.experienceMaxYears),
    info.education?.length &&
      info.education.join(" / ") +
        (info.equivalentExperienceAccepted ? " or equivalent experience" : ""),
    info.languages?.length && "Languages · " + info.languages.join(", "),
  ].filter(Boolean);
  return (
    <div className="role-info" ref={root}>
      <small>
        Automatically extracted from the posting. Confirm requirements in the
        original listing.
      </small>
      {info.responsibilities && (
        <>
          <h3>What you’ll do</h3>
          <ul>
            {info.responsibilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      )}
      {requirements.length > 0 && (
        <>
          <h3>Qualifications</h3>
          <ul>
            {requirements.map((item) => (
              <li key={String(item)}>{item}</li>
            ))}
          </ul>
        </>
      )}
      {(
        [
          ["Required skills", info.requiredSkills],
          ["Preferred skills", preferred],
          ["Technology", tech],
        ] as const
      ).map(([title, items]) =>
        items?.length ? (
          <div key={title}>
            <h3>{title}</h3>
            <div className="skill-set">
              {items.map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
          </div>
        ) : null,
      )}
    </div>
  );
}
