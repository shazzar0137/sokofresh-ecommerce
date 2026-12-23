import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AddressPicker, { toPinPoint, type PinPoint, type PinSource } from "@/components/checkout/maps/address-picker";

/**
 * AddressPicker and MapView with @vis.gl/react-google-maps replaced by small
 * stand-ins (no Google code or network in unit tests). The stand-ins expose
 * exactly the props our components pass, so these tests check our behaviour:
 * the combobox, session tokens, pin placement, moves and announcements.
 */

const fake = vi.hoisted(() => {
  const state = {
    tokens: 0,
    requests: [] as { input: string; token: number; regions: string[] }[],
    fetchFails: false,
    searchFails: false,
    onError: null as null | (() => void),
    panTo: [] as unknown[],
  };
  class AutocompleteSessionToken {
    number = ++state.tokens;
  }
  const PLACES = [
    { id: "p-green", text: "Green Court, Kilimani, Nairobi", lat: -1.2921, lng: 36.7821 },
    { id: "p-mall", text: "Kilimani Mall, Nairobi", lat: -1.2905, lng: 36.7845 },
  ];
  const places = {
    AutocompleteSessionToken,
    AutocompleteSuggestion: {
      async fetchAutocompleteSuggestions(request: { input: string; sessionToken: AutocompleteSessionToken; includedRegionCodes: string[] }) {
        state.requests.push({ input: request.input, token: request.sessionToken.number, regions: request.includedRegionCodes });
        if (state.searchFails) throw new Error("Places failure");
        return {
          suggestions: [
            ...PLACES.filter((p) => p.text.toLowerCase().includes(request.input.toLowerCase())).map((p) => ({
              placePrediction: {
                placeId: p.id,
                text: { text: p.text },
                toPlace: () => {
                  const place = {
                    id: p.id,
                    location: null as null | { lat: () => number; lng: () => number },
                    formattedAddress: null as null | string,
                    async fetchFields() {
                      if (state.fetchFails) throw new Error("Details failure");
                      place.location = { lat: () => p.lat, lng: () => p.lng };
                      place.formattedAddress = p.text;
                    },
                  };
                  return place;
                },
              },
            })),
            { placePrediction: null }, // a query prediction: skipped
          ],
        };
      },
    },
  };
  const map = {
    getCenter: () => ({ lat: () => -1.3, lng: () => 36.8 }),
    panTo: (point: unknown) => state.panTo.push(point),
    setZoom: () => undefined,
  };
  return { state, places, map };
});

vi.mock("@vis.gl/react-google-maps", () => ({
  APIProvider: ({ children, onError }: { children: ReactNode; onError: () => void }) => {
    fake.state.onError = onError;
    return <>{children}</>;
  },
  useMapsLibrary: () => fake.places,
  useMap: () => fake.map,
  Map: ({ children, onClick }: { children: ReactNode; onClick: (e: { detail: { latLng: { lat: number; lng: number } | null } }) => void }) => (
    <div data-testid="map">
      <button type="button" onClick={() => onClick({ detail: { latLng: { lat: -1.28, lng: 36.79 } } })}>
        Tap the map
      </button>
      <button type="button" onClick={() => onClick({ detail: { latLng: null } })}>
        Tap outside the map
      </button>
      {children}
    </div>
  ),
  AdvancedMarker: ({ position, onDragEnd, title }: { position: { lat: number }; title: string; onDragEnd: (e: { latLng: null | { lat: () => number; lng: () => number } }) => void }) => (
    <>
      <button type="button" title={title} onClick={() => onDragEnd({ latLng: { lat: () => -1.2931, lng: () => 36.7801 } })}>
        Drag pin from {position.lat}
      </button>
      <button type="button" onClick={() => onDragEnd({ latLng: null })}>
        Drop pin nowhere
      </button>
    </>
  ),
}));

function Harness({ onChange = vi.fn(), onPlace = vi.fn() }: { onChange?: (pin: PinPoint, source: PinSource) => void; onPlace?: (p: { placeId: string; formattedAddress: string }) => void }) {
  const [pin, setPin] = useState<PinPoint | null>(null);
  return (
    <>
      <AddressPicker
        apiKey="test-key"
        mapId="TEST"
        pin={pin}
        onPinChange={(next, source) => {
          setPin(next);
          onChange(next, source);
        }}
        onPlaceChosen={onPlace}
      />
      <output data-testid="pin">{pin ? `${pin.latitude},${pin.longitude}` : "none"}</output>
    </>
  );
}

beforeEach(() => {
  Object.assign(fake.state, { tokens: 0, requests: [], fetchFails: false, searchFails: false, onError: null, panTo: [] });
});

describe("AddressPicker (Google replaced by stand-ins)", () => {
  it("formats pins with 6 decimals (the contract's pattern)", () => {
    expect(toPinPoint({ lat: -1.29, lng: 36.7821234 })).toEqual({ latitude: "-1.290000", longitude: "36.782123" });
  });

  it("keyboard path: the first pin goes in the middle of the map, then moves in small or big steps, announced each time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const onChange = vi.fn();
      render(<Harness onChange={onChange} />);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      expect(screen.queryByRole("button", { name: "North" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Put the pin in the middle of the map" }));
      expect(screen.getByTestId("pin")).toHaveTextContent("-1.300000,36.800000");
      expect(screen.getByRole("button", { name: "North" })).toHaveFocus(); // the pressed button is gone
      await user.click(screen.getByRole("button", { name: "North" }));
      expect(screen.getByTestId("pin")).toHaveTextContent("-1.299900,36.800000");
      await act(() => vi.advanceTimersByTimeAsync(100));
      const live = screen.getByText("Pin moved north.");
      await user.click(screen.getByRole("button", { name: "North" }));
      expect(live).toHaveTextContent(""); // cleared first, so the same words are read again
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(live).toHaveTextContent("Pin moved north.");
      await user.click(screen.getByRole("radio", { name: "Big steps (100 m)" }));
      expect(screen.getByRole("group", { name: /about 100 metres a press/ })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "East" }));
      expect(screen.getByTestId("pin")).toHaveTextContent("-1.299800,36.801000");
      await user.click(screen.getByRole("button", { name: "South" }));
      await user.click(screen.getByRole("button", { name: "West" }));
      expect(screen.getByTestId("pin")).toHaveTextContent("-1.300800,36.800000");
      expect(onChange.mock.calls.every(([, source]) => source === "nudge")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tapping the map and dragging the pin move it; events without a position are ignored", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Tap outside the map" }));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Tap the map" }));
    expect(screen.getByTestId("pin")).toHaveTextContent("-1.280000,36.790000");
    expect(screen.getByText(/Drag the pin to your gate or door/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Drag pin from/ }));
    expect(screen.getByTestId("pin")).toHaveTextContent("-1.293100,36.780100");
    await user.click(screen.getByRole("button", { name: "Drop pin nowhere" }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("search: Kenya only, keyboard choice, the place sets the pin and moves the map; a new search starts a new session", async () => {
    const onPlace = vi.fn();
    render(<Harness onPlace={onPlace} />);
    const user = userEvent.setup();
    const box = screen.getByRole("combobox", { name: "Search for your address" });
    await user.type(box, "ki");
    expect(screen.getByRole("listbox", { hidden: true })).not.toBeVisible(); // fewer than 3 letters
    await user.type(box, "limani");
    await waitFor(() => expect(box).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByText("Suggestions by Google")).toBeVisible();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", expect.stringMatching(/-0$/)); // wraps round
    await user.keyboard("{ArrowUp}");
    expect(box).toHaveAttribute("aria-activedescendant", expect.stringMatching(/-1$/));
    await user.keyboard("{Escape}");
    expect(box).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(onPlace).toHaveBeenCalledWith({ placeId: "p-green", formattedAddress: "Green Court, Kilimani, Nairobi" }));
    expect(screen.getByTestId("pin")).toHaveTextContent("-1.292100,36.782100");
    expect(box).toHaveValue("Green Court, Kilimani, Nairobi");
    expect(box).toHaveAttribute("aria-expanded", "false"); // the chosen text is not searched again
    expect(fake.state.panTo).toHaveLength(1);
    expect(fake.state.requests.every((r) => r.regions.join() === "ke" && r.token === 1)).toBe(true);

    await user.clear(box);
    await user.type(box, "mall");
    const option = await screen.findByRole("option", { name: "Kilimani Mall, Nairobi" });
    fireEvent.mouseDown(option);
    await waitFor(() => expect(onPlace).toHaveBeenCalledTimes(2));
    expect(fake.state.requests.at(-1)!.token, JSON.stringify(fake.state.requests)).toBe(2);
  });

  it("search failures say so and point to the other ways to place the pin", async () => {
    fake.state.searchFails = true;
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Search for your address" }), "green");
    expect(await screen.findByText(/Address search isn’t working right now/)).toBeVisible();
  });

  it("a place whose details fail leaves the pin unset and explains", async () => {
    fake.state.fetchFails = true;
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Search for your address" }), "green");
    await user.click(await screen.findByRole("option", { name: /Green Court/ }));
    expect(await screen.findByText(/Address search isn’t working right now/)).toBeVisible();
    expect(screen.getByTestId("pin")).toHaveTextContent("none");
  });

  it("if Google's script fails to load, the customer is told what to do", () => {
    render(<Harness />);
    act(() => fake.state.onError!());
    expect(screen.getByRole("alert")).toHaveTextContent("The map didn’t load.");
  });
});
