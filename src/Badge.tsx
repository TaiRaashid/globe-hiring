import { useState } from "react";
import type { Company } from "./company";
export default function Badge({ c }: { c: Company }) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      className="badge"
      style={
        { "--h": (c.name.charCodeAt(0) * 47) % 360 } as React.CSSProperties
      }
    >
      {c.logo && !broken ? (
        <img
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          src={c.logo}
        />
      ) : (
        c.name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}
