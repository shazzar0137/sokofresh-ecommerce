/// <reference types="google.maps" />
"use client";

import { APIProvider, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { DEFAULT_CENTER, MapView, type LatLng } from "./map-view";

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
  onPlaceChosen?: (place: {
    placeId: string;
    formattedAddress: string;
  }) => void;
}

/** Pin steps for the move buttons: about 10 m and about 100 m. */
const STEPS = { small: 0.0001, large: 0.001 } as const;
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

export default function AddressPicker({
  apiKey,
  mapId,
  pin,
  onPinChange,
  onPlaceChosen,
}: AddressPickerProps) {
  const [loadFailed, setLoadFailed] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const point = toLatLng(pin);
  /** "Put the pin in the middle" is replaced by the move buttons: focus goes to them. */
  const [centred, setCentred] = useState(false);

  if (loadFailed) {
    return (
      <p
        role="alert"
        className="rounded-control border-2 border-accent bg-card p-4 text-body text-ink"
      >
        The map didn’t load. Check your connection, then close this form and
        open it again.
      </p>
    );
  }

  const move = (next: LatLng, source: PinSource, message: string) => {
    onPinChange(toPinPoint(next), source);
    // Clear first, so the same words ("Pin moved north.") are announced again on a second press.
    setAnnouncement("");
    setTimeout(() => setAnnouncement(message), 50);
  };

  return (
    <APIProvider
      apiKey={apiKey}
      region="KE"
      language="en"
      onError={() => setLoadFailed(true)}
    >
      <div className="flex flex-col gap-4">
        <PlaceSearch
          onChoose={(place) => {
            move(
              place.location,
              "search",
              "Pin placed at the address you chose. Check it on the map.",
            );
            setFocusKey((k) => k + 1);
            onPlaceChosen?.({
              placeId: place.placeId,
              formattedAddress: place.formattedAddress,
            });
          }}
        />
        <div className="flex flex-col gap-2">
          <p id="map-help" className="text-small text-ink-muted">
            {point
              ? "Drag the pin to your gate or door, or tap the map to move it there."
              : "Search above, tap the map where we should deliver, or use the button below and then move the pin."}
          </p>
          <MapView
            mapId={mapId}
            pin={point}
            focusKey={focusKey}
            onMove={(next) => move(next, "drag", "Pin moved.")}
          />
        </div>
        {point ? (
          <NudgeButtons
            takeFocus={centred}
            onNudge={(dLat, dLng, where) =>
              move(
                { lat: point.lat + dLat, lng: point.lng + dLng },
                "nudge",
                `Pin moved ${where}.`,
              )
            }
          />
        ) : (
          // A way to place the first pin without search or a map tap (keyboard, switch and screen-reader users; WCAG 2.5.7).
          <CentrePinButton
            onPlace={(centre) => {
              setCentred(true);
              move(
                centre,
                "nudge",
                "Pin placed in the middle of the map. Move it with the buttons below.",
              );
            }}
          />
        )}
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    </APIProvider>
  );
}

function CentrePinButton({ onPlace }: { onPlace: (centre: LatLng) => void }) {
  const map = useMap();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      onClick={() => {
        const centre = map?.getCenter();
        onPlace(
          centre ? { lat: centre.lat(), lng: centre.lng() } : DEFAULT_CENTER,
        );
      }}
    >
      Put the pin in the middle of the map
    </Button>
  );
}

function NudgeButtons({
  onNudge,
  takeFocus,
}: {
  takeFocus: boolean;
  onNudge: (dLat: number, dLng: number, where: string) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takeFocus) first.current?.focus();
  }, [takeFocus]);
  const [size, setSize] = useState<keyof typeof STEPS>("small");
  const step = STEPS[size];
  const buttons: [string, number, number][] = [
    ["north", step, 0],
    ["south", -step, 0],
    ["west", 0, -step],
    ["east", 0, step],
  ];
  const distance = size === "small" ? "about 10 metres" : "about 100 metres";
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-small font-semibold text-ink">
        Move the pin ({distance} a press)
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink">
        {(["small", "large"] as const).map((option) => (
          <label key={option} className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="pin-step"
              checked={size === option}
              onChange={() => setSize(option)}
              className="size-5 accent-brand"
            />
            {option === "small" ? "Small steps (10 m)" : "Big steps (100 m)"}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {buttons.map(([where, dLat, dLng]) => (
          <Button
            key={where}
            ref={where === "north" ? first : undefined}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNudge(dLat, dLng, where)}
          >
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
  /** Suggestions and the text they answer: shown only while the box still holds that text. */
  const [found, setFound] = useState<{ query: string; items: Suggestion[] }>({
    query: "",
    items: [],
  });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const token = useRef<google.maps.places.AutocompleteSessionToken | null>(
    null,
  );
  const request = useRef(0);
  /** The text a chosen place put in the box: not searched again (no new session, no list reopening). */
  const [chosenText, setChosenText] = useState<string | null>(null);

  useEffect(() => {
    if (!places || query.trim().length < MIN_QUERY || query === chosenText)
      return;
    const id = ++request.current;
    const timer = setTimeout(async () => {
      token.current ??= new places.AutocompleteSessionToken();
      try {
        const { suggestions: results } =
          await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: query.trim(),
            sessionToken: token.current,
            includedRegionCodes: ["ke"],
            region: "ke",
            language: "en",
            locationBias: SEARCH_BIAS,
          });
        if (id !== request.current) return; // an older answer arriving late
        setFailed(false);
        const asked = query.trim();
        setFound({
          query: asked,
          items: results
            .flatMap((s) => (s.placePrediction ? [s.placePrediction] : []))
            .slice(0, MAX_SUGGESTIONS)
            .map((prediction) => ({
              id: prediction.placeId,
              text: prediction.text.text,
              prediction,
            })),
        });
        setActive(-1);
        setOpen(true);
      } catch {
        if (id === request.current) {
          setFailed(true);
          setFound({ query: "", items: [] });
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [places, query, chosenText]);

  // Fewer than 3 letters, or the chosen place's own text: no list.
  const suggestions =
    query.trim().length >= MIN_QUERY &&
    query !== chosenText &&
    found.query === query.trim()
      ? found.items
      : [];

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
      onChoose({
        placeId: place.id,
        formattedAddress: place.formattedAddress ?? suggestion.text,
        location: { lat: location.lat(), lng: location.lng() },
      });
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
    ? "Address search isn’t working right now. Tap the map, or use “Put the pin in the middle of the map”, then move the pin."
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
        aria-activedescendant={
          expanded && active >= 0 ? `${listId}-${active}` : undefined
        }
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
      <div
        hidden={!expanded}
        className="absolute top-full z-20 mt-1 w-full overflow-hidden rounded-control border-2 border-border-strong bg-card shadow-lg"
      >
        <ul
          id={listId}
          role="listbox"
          aria-label="Address suggestions"
          aria-describedby={`${listId}-by`}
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
        </ul>
        {/* Outside the listbox, which may contain only options. */}
        <p
          id={`${listId}-by`}
          className="border-t border-border px-4 py-1.5 text-small text-ink-muted"
        >
          Suggestions by Google
        </p>
      </div>
      <p
        aria-live="polite"
        className={failed ? "text-small font-semibold text-accent" : "sr-only"}
      >
        {status}
      </p>
    </div>
  );
}
