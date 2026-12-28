import { useState } from "react";
import type { Company } from "./company";
import { initials, markFor } from "./brand";

export default function Brand({
  c,
  marker = false,
}: {
  c: Company;
  marker?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const mark = markFor(c);
  if (mark)
    return (
      <svg aria-hidden="true" className="brand-mark" viewBox="0 0 24 24">
        <use href={"/company-marks.svg#mark-" + mark} />
      </svg>
    );
  if (c.logo && failed !== c.logo)
    return (
      <img
        alt=""
        loading={marker ? "eager" : "lazy"}
        referrerPolicy="no-referrer"
        onError={() => setFailed(c.logo)}
        src={c.logo}
      />
    );
  return <>{initials(c.name)}</>;
}
