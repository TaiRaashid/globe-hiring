import Brand from "./Brand";
import type { Company } from "./company";
export default function Badge({ c }: { c: Company }) {
  return (
    <span
      className="badge"
      style={
        { "--h": (c.name.charCodeAt(0) * 47) % 360 } as React.CSSProperties
      }
    >
      <Brand c={c} />
    </span>
  );
}
