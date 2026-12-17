/// <reference types="google.maps" />
"use client";

import { APIProvider, useMapsLibrary } from "@vis.gl/react-google-maps";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { MapView, type LatLng } from "./map-view";

/**
 * AddressPicker (ADR-0013; with MapView, the only Google-aware components).
 * Loaded on demand, only when the customer opens the new-address form on the
 * checkout address step, so Google's script never loads elsewhere.
 *
 * - Address search: Places Autocomplete (New), restricted to Kenya, with one
 *   session token per search session (from the first keystroke until a
 *   result's details are fetched), as Google bills and recommends.
 * - The pin: placed by a search result, then dragged or moved by tapping the
 *   map, or with the "Move the pin" buttons (keyboard and screen readers).
 * - The customer confirms the pin in the address form; any move here asks for
 *   confirmation again (the form owns `pin_confirmed`).
 *
 * Coordinates leave this component as strings with 6 decimals (the contract's
 * pattern). The server checks the pin against the chosen zone (A-4).
 */

export interface PinPoint {
  latitude: string;
  longitude: string;
}

export type PinSource = "search" | "drag" | "nudge";

export interface AddressPickerProps {
  apiKey: string;
  mapId: string;
  pin: PinPoint | null;
  onPinChange: (pin: PinPoint, source: PinSource) => void;
  /** A search result's address text, offered to fill the address field. */
  onPlaceChosen?: (place: { placeId: string; formattedAddress: string }) => void;
}

const NUDGE_DEGREES = 0.0001; // about 11 m
const MIN_QUERY = 3;
const DEBOUNCE_MS = 300;
const MAX_SUGGESTIONS = 5;
/** Bias results towards our delivery counties (around Nairobi); restricted to Kenya either way. */
const SEARCH_BIAS = { center: { lat: -1.2864, lng: 36.8172 }, radius: 50_000 };

export function toPinPoint({ lat, lng }: LatLng): PinPoint {
  return { latitude: lat.toFixed(6), longitude: lng.toFixed(6) };
}

function toLatLng(pin: PinPoint | null): LatLng | null {
  if (!pin) return null;
  const lat = Number(pin.latitude);
  const lng = Number(pin.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export default function AddressPicker({ apiKey, mapId, pin, onPinChange, onPlaceChosen }: AddressPickerProps) {
  const [loadFailed, setLoadFailed] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const point = toLatLng(pin);

  if (loadFailed) {
    return (
      <p role="alert" className="rounded-control border-2 border-accent bg-card p-4 text-body text-ink">
        The map didn’t load. Check your connection, then close this form and open it again.
      </p>
    );
  }

  const move = (next: LatLng, source: PinSource, message: string) => {
    onPinChange(toPinPoint(next), source);
    setAnnouncement(message);
  };

  return (
    <APIProvider apiKey={apiKey} region="KE" language="en" onError={() => setLoadFailed(true)}>
      <div className="flex flex-col gap-4">
        <PlaceSearch
          onChoose={(place) => {
            move(place.location, "search", "Pin placed at the address you chose. Check it on the map.");
            setFocusKey((k) => k + 1);
            onPlaceChosen?.({ placeId: place.placeId, formattedAddress: place.formattedAddress });
          }}
        />
        <div className="flex flex-col gap-2">
          <p id="map-help" className="text-small text-ink-muted">
            {point ? "Drag the pin to your gate or door, or tap the map to move it there." : "Search above, or tap the map where we should deliver."}
          </p>
          <MapView mapId={mapId} pin={point} focusKey={focusKey} onMove={(next) => move(next, "drag", "Pin moved.")} />
        </div>
        {point ? <NudgeButtons onNudge={(dLat, dLng, where) => move({ lat: point.lat + dLat, lng: point.lng + dLng }, "nudge", `Pin moved ${where}.`)} /> : null}
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    </APIProvider>
  );
}

function NudgeButtons({ onNudge }: { onNudge: (dLat: number, dLng: number, where: string) => void }) {
  const buttons: [string, number, number][] = [
    ["north", NUDGE_DEGREES, 0],
    ["south", -NUDGE_DEGREES, 0],
    ["west", 0, -NUDGE_DEGREES],
    ["east", 0, NUDGE_DEGREES],
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-small font-semibold text-ink">Move the pin a little (about 10 metres)</legend>
      <div className="flex flex-wrap gap-2">
        {buttons.map(([where, dLat, dLng]) => (
          <Button key={where} type="button" variant="outline" size="sm" onClick={() => onNudge(dLat, dLng, where)}>
            {where[0]!.toUpperCase() + where.slice(1)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

interface ChosenPlace {
  placeId: string;
  formattedAddress: string;
  location: LatLng;
}

interface Suggestion {
  id: string;
  text: string;
  prediction: google.maps.places.PlacePrediction;
}

/** An accessible combobox (WAI-ARIA 1.2 pattern) over Places Autocomplete (New). */
function PlaceSearch({ onChoose }: { onChoose: (place: ChosenPlace) => void }) {
  const places = useMapsLibrary("places");
  const inputId = useId();
  const listId = `${inputId}-list`;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const token = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const request = useRef(0);
  /** The text a chosen place put in the box: not searched again (no new session, no list reopening). */
  const [chosenText, setChosenText] = useState<string | null>(null);

  useEffect(() => {
    if (!places || query.trim().length < MIN_QUERY || query === chosenText) return;
    const id = ++request.current;
    const timer = setTimeout(async () => {
      token.current ??= new places.AutocompleteSessionToken();
      try {
        const { suggestions: results } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: query.trim(),
          sessionToken: token.current,
          includedRegionCodes: ["ke"],
          region: "ke",
          language: "en",
          locationBias: SEARCH_BIAS,
        });
        if (id !== request.current) return; // an older answer arriving late
        setFailed(false);
        setFound(
          results
            .flatMap((s) => (s.placePrediction ? [s.placePrediction] : []))
            .slice(0, MAX_SUGGESTIONS)
            .map((prediction) => ({ id: prediction.placeId, text: prediction.text.text, prediction })),
        );
        setActive(-1);
        setOpen(true);
      } catch {
        if (id === request.current) {
          setFailed(true);
          setFound([]);
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [places, query, chosenText]);

  // Fewer than 3 letters, or the chosen place's own text: no list.
  const suggestions = query.trim().length >= MIN_QUERY && query !== chosenText ? found : [];

  async function choose(suggestion: Suggestion) {
    setOpen(false);
    setChoosing(true);
    try {
      const place = suggestion.prediction.toPlace();
      await place.fetchFields({ fields: ["location", "formattedAddress"] });
      token.current = null; // fetchFields ends the session: the next search starts a new one
      const location = place.location;
      if (!location) throw new Error("No location");
      const text = place.formattedAddress ?? suggestion.text;
      setChosenText(text);
      setQuery(text);
      setFailed(false);
      onChoose({ placeId: place.id, formattedAddress: place.formattedAddress ?? suggestion.text, location: { lat: location.lat(), lng: location.lng() } });
    } catch {
      token.current = null;
      setFailed(true);
    } finally {
      setChoosing(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (event.key === "Enter" && open && active >= 0) {
      event.preventDefault(); // choose, don't submit the address form
      void choose(suggestions[active]!);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  const expanded = open && suggestions.length > 0;
  const status = failed
    ? "Address search isn’t working right now. You can place the pin on the map instead."
    : choosing
      ? "Finding that place…"
      : expanded
        ? `${suggestions.length} suggestion${suggestions.length === 1 ? "" : "s"}. Use the up and down keys to choose.`
        : "";

  return (
    <div className="relative flex flex-col gap-1.5">
      <Label htmlFor={inputId}>Search for your address</Label>
      <Input
        id={inputId}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={`${inputId}-hint`}
        placeholder="Estate, street or building"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <p id={`${inputId}-hint`} className="text-small text-ink-muted">
        Places in Kenya. Type at least 3 letters.
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label="Address suggestions"
        hidden={!expanded}
        className="absolute top-full z-20 mt-1 w-full overflow-hidden rounded-control border-2 border-border-strong bg-card shadow-lg"
      >
        {suggestions.map((suggestion, index) => (
          <li
            key={suggestion.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className="min-h-11 cursor-pointer px-4 py-2.5 text-body text-ink aria-selected:bg-tint"
            // mousedown, not click: keeps focus in the input (blur would close the list first)
            onMouseDown={(event) => {
              event.preventDefault();
              void choose(suggestion);
            }}
          >
            {suggestion.text}
          </li>
        ))}
        <li role="presentation" className="border-t border-border px-4 py-1.5 text-small text-ink-muted">
          Suggestions by Google
        </li>
      </ul>
      <p aria-live="polite" className={failed ? "text-small font-semibold text-accent" : "sr-only"}>
        {status}
      </p>
    </div>
  );
}
