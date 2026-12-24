import { useEffect, useState, useRef } from "react";
import { Map, MapControls, type MapRef } from "./components/map";
import Pins, { type AtlasProps } from "./Pins";
function initialZoom() {
  return Math.log2(
    (Math.min(
      innerHeight * 0.8,
      innerWidth * (innerWidth > 740 ? 0.56 : 0.92),
    ) *
      Math.PI) /
      512,
  );
}
export default function Globe({
  companies,
  active,
  place,
  revision,
  onPick,
  onUnavailable,
}: AtlasProps & { onUnavailable: () => void }) {
  const [map, setMap] = useState<MapRef | null>(null);

  const focus = active ?? (place ? companies[0] : null);
  const ready = useRef(false);
  const previous = useRef<{ center: [number, number]; zoom: number } | null>(
    null,
  );
  const lastReset = useRef(revision);
  useEffect(() => {
    if (!map) return;
    function fly() {
      if (!map) return;
      ready.current = true;
      if (lastReset.current !== revision) {
        lastReset.current = revision;
        previous.current = null;
        map.flyTo({
          center: [43, 29],
          zoom: initialZoom(),
          pitch: 0,
          bearing: 0,
          duration: 1250,
        });
        return;
      }
      if (focus) {
        previous.current ??= {
          center: map.getCenter().toArray(),
          zoom: map.getZoom(),
        };
        map.flyTo({
          center: [focus.longitude, focus.latitude],
          zoom: active ? 11.8 : 10.3,
          pitch: active ? 28 : 0,
          bearing: 0,
          duration: map.getZoom() < 5 ? 2050 : 1250,
          curve: 1.42,
          essential: false,
        });
      } else if (previous.current) {
        map.flyTo({
          ...previous.current,
          pitch: 0,
          bearing: 0,
          duration: 1450,
        });
        previous.current = null;
      }
    }
    if (ready.current || map.getStyle()?.projection?.type === "globe") fly();
    else map.once("style.load", fly);
    return () => {
      map.off("style.load", fly);
    };
  }, [focus, active, map, revision]);
  return (
    <>
      <Map
        ref={setMap}

        onUnavailable={onUnavailable}
        center={[43, 29]}
        zoom={initialZoom()}
        minZoom={Math.max(0, initialZoom() - 0.6)}
        maxZoom={18}
      >
        <MapControls position="top-right" />
      </Map>
      {map && (
        <Pins
          companies={companies}
          active={active}
          onPick={onPick}
          map={map}
          zoomTo={(items) => {
            const first = items[0];
            map.flyTo({
              center: [first.longitude, first.latitude],
              zoom: Math.min(18, map.getZoom() + 2.7),
              duration: 950,
            });
          }}
        />
      )}
    </>
  );
}
