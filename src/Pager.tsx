import { ChevronLeft, ChevronRight } from "lucide-react";

type Props = {
  name: string;
  page: number;
  size: number;
  total?: number;
  more?: boolean;
  busy?: boolean;
  change: (page: number, size: number) => void;
};

export default function Pager({
  name,
  page,
  size,
  total,
  more,
  busy,
  change,
}: Props) {
  const pages =
    total === undefined ? null : Math.max(1, Math.ceil(total / size));
  return (
    <nav className="pager" aria-label={name + " pagination"}>
      <select
        aria-label={name + " per page"}
        value={size}
        disabled={busy}
        onChange={(e) => change(0, Number(e.target.value))}
      >
        {[25, 50, 100].map((n) => (
          <option key={n} value={n}>
            {n} / page
          </option>
        ))}
      </select>
      <button
        aria-label={"Previous " + name + " page"}
        disabled={busy || page === 0}
        onClick={() => change(page - 1, size)}
      >
        <ChevronLeft size={17} />
      </button>
      <span aria-live="polite">
        Page {page + 1}
        {pages !== null && " of " + pages}
      </span>
      <button
        aria-label={"Next " + name + " page"}
        disabled={busy || (pages === null ? !more : page + 1 >= pages)}
        onClick={() => change(page + 1, size)}
      >
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
