import { Component, lazy, Suspense, useState, type ReactNode } from "react";

import type { GlobeProps } from "./types";

const CanvasGlobe = lazy(() => import("./CanvasGlobe"));
const MapLibreGlobe = lazy(() => import("./MapLibreGlobe"));

class RendererBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function Globe(props: GlobeProps) {
  const [failed, setFailed] = useState(false);
  const fallback = <CanvasGlobe {...props} />;
  return (
    <Suspense
      fallback={
        <p role="status" className="error">
          Loading globe…
        </p>
      }
    >
      <RendererBoundary fallback={fallback}>
        {failed ? (
          fallback
        ) : (
          <MapLibreGlobe {...props} onUnavailable={setFailed} />
        )}
      </RendererBoundary>
    </Suspense>
  );
}
