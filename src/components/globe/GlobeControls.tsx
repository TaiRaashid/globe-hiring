import { Plus, Minus } from "lucide-react";
export default function GlobeControls({
  zoom,
}: {
  zoom: (direction: 1 | -1) => void;
}) {
  return (
    <div className="zoom">
      <button type="button" aria-label="Zoom in" onClick={() => zoom(1)}>
        <Plus size={18} />
      </button>
      <button type="button" aria-label="Zoom out" onClick={() => zoom(-1)}>
        <Minus size={18} />
      </button>
    </div>
  );
}
