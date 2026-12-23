"use client";

import { AdvancedMarker, Map, useMap } from "@vis.gl/react-google-maps";
import { useEffect } from "react";

/**
 * The delivery pin map (ADR-0013: with AddressPicker, the only Google-aware
 * components). Shows the pin and lets the customer drag it, or tap the map to
 * move it there. Keyboard and screen-reader users have the "Move the pin"
 * buttons in AddressPicker as well. Must be inside AddressPicker's APIProvider.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

/** Nairobi CBD: where the map starts before a place is chosen. */
export const DEFAULT_CENTER: LatLng = { lat: -1.2864, lng: 36.8172 };

export interface MapViewProps {
  mapId: string;
  pin: LatLng | null;
  /** Increases each time the map should move to the pin (a search result), not on drags. */
  focusKey: number;
  onMove: (point: LatLng) => void;
}

export function MapView({ mapId, pin, focusKey, onMove }: MapViewProps) {
  return (
    <Map
      mapId={mapId}
      defaultCenter={pin ?? DEFAULT_CENTER}
      defaultZoom={pin ? 17 : 11}
      gestureHandling="cooperative"
      clickableIcons={false}
      mapTypeControl={false}
      streetViewControl={false}
      fullscreenControl={false}
      className="h-64 w-full overflow-hidden rounded-control border-2 border-border md:h-80"
      onClick={(event) => {
        const point = event.detail.latLng;
        if (point) onMove({ lat: point.lat, lng: point.lng });
      }}
    >
      {pin ? (
        <AdvancedMarker
          position={pin}
          draggable
          title="Your delivery pin. Drag it to your gate or door."
          onDragEnd={(event) => {
            const point = event.latLng;
            if (point) onMove({ lat: point.lat(), lng: point.lng() });
          }}
        />
      ) : null}
      <FollowPin pin={pin} focusKey={focusKey} />
    </Map>
  );
}

/** Moves the map to the pin when a search result is chosen (focusKey changes). */
function FollowPin({ pin, focusKey }: { pin: LatLng | null; focusKey: number }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !pin || focusKey === 0) return;
    map.panTo(pin);
    map.setZoom(17);
    // Only a new search result moves the map; drags and taps leave it where the customer put it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focusKey]);
  return null;
}
