/*
 * A stand-in for the Google Maps JavaScript API, served by Playwright in place
 * of https://maps.googleapis.com/maps/api/js (page.route), so end-to-end tests
 * never call Google (plan §8: no real Google calls in CI). It implements only
 * what @vis.gl/react-google-maps and our AddressPicker / MapView use: the
 * importLibrary bootstrap callback, Map, AdvancedMarkerElement, LatLng, events
 * and Places Autocomplete (New) with session tokens.
 *
 * Tests drive it through window.__fakeGoogleMaps: clickMap(lat, lng),
 * dragPinTo(lat, lng), and read `requests` (autocomplete calls with their
 * session token number) and `fetches` (place details, ending a session).
 * All places below are invented test data.
 */
(() => {
  const g = (window.google = window.google || {});
  const maps = (g.maps = g.maps || {});
  const listeners = new Map(); // target → Map(type → Set(fn))

  class LatLng {
    constructor(lat, lng) {
      if (typeof lat === "object") ({ lat, lng } = lat);
      this._lat = Number(lat);
      this._lng = Number(lng);
    }
    lat() { return this._lat; }
    lng() { return this._lng; }
    toJSON() { return { lat: this._lat, lng: this._lng }; }
    equals(other) { return other && other.lat() === this._lat && other.lng() === this._lng; }
  }

  const event = {
    addListener(target, type, fn) {
      if (!listeners.has(target)) listeners.set(target, new Map());
      const byType = listeners.get(target);
      if (!byType.has(type)) byType.set(type, new Set());
      byType.get(type).add(fn);
      return { remove: () => byType.get(type)?.delete(fn) };
    },
    clearInstanceListeners(target) { listeners.delete(target); },
    removeListener(handle) { handle?.remove?.(); },
    trigger(target, type, ...args) {
      for (const fn of [...(listeners.get(target)?.get(type) ?? [])]) fn(...args);
    },
  };

  const state = { map: null, marker: null, requests: [], fetches: [], tokens: 0 };

  class FakeMap {
    constructor(div, options = {}) {
      this._div = div;
      this._center = new LatLng(options.center ?? { lat: -1.2864, lng: 36.8172 });
      this._zoom = options.zoom ?? 11;
      div.setAttribute("data-fake-map", "true");
      div.setAttribute("role", "region");
      div.setAttribute("aria-label", "Map");
      div.style.background = "#e8efe3";
      div.style.position = "relative";
      state.map = this;
    }
    addListener(type, fn) { return event.addListener(this, type, fn); }
    setOptions(options) {
      if (options?.center) this._center = new LatLng(options.center);
      if (options?.zoom != null) this._zoom = options.zoom;
    }
    moveCamera(camera) {
      if (camera?.center) this._center = new LatLng(camera.center);
      if (camera?.zoom != null) this._zoom = camera.zoom;
    }
    panTo(point) { this._center = new LatLng(point); }
    setZoom(zoom) { this._zoom = zoom; }
    setCenter(point) { this._center = new LatLng(point); }
    fitBounds() {}
    getCenter() { return this._center; }
    getZoom() { return this._zoom; }
    getHeading() { return 0; }
    getTilt() { return 0; }
    getBounds() { const c = this._center.toJSON(); return { toJSON: () => ({ north: c.lat + 0.1, south: c.lat - 0.1, east: c.lng + 0.1, west: c.lng - 0.1 }) }; }
    getDiv() { return this._div; }
    getMapCapabilities() { return { isAdvancedMarkersAvailable: true }; }
  }

  class AdvancedMarkerElement extends EventTarget {
    constructor(options = {}) {
      super();
      this._map = null;
      this._position = options.position ?? null;
      this.title = options.title ?? "";
      this.gmpDraggable = false;
      this.content = undefined;
      this._pin = document.createElement("span");
      this._pin.setAttribute("data-fake-pin", "true");
      this._pin.textContent = "📍";
      this._pin.style.cssText = "position:absolute;left:50%;top:50%;font-size:24px";
      state.marker = this;
    }
    set map(map) {
      this._map = map;
      if (map) map.getDiv().appendChild(this._pin);
      else this._pin.remove();
    }
    get map() { return this._map; }
    set position(position) {
      this._position = position;
      if (position) {
        const p = position instanceof LatLng ? position.toJSON() : position;
        this._pin.setAttribute("data-lat", String(p.lat));
        this._pin.setAttribute("data-lng", String(p.lng));
      }
    }
    get position() { return this._position; }
    addListener(type, fn) { return event.addListener(this, type, fn); }
  }

  const PLACES = [
    { id: "fake-place-green-court", text: "Green Court, Argwings Kodhek Road, Kilimani, Nairobi", lat: -1.2921, lng: 36.7821 },
    { id: "fake-place-kilimani-mall", text: "Kilimani Mall, Kilimani, Nairobi", lat: -1.2905, lng: 36.7845 },
    { id: "fake-place-ruaka-square", text: "Ruaka Square, Limuru Road, Ruaka", lat: -1.03, lng: 36.85 },
    { id: "fake-place-machakos-town", text: "Machakos Town, Machakos", lat: -1.52, lng: 37.26 },
    { id: "fake-place-kitengela", text: "Kitengela Mall, Namanga Road, Kitengela", lat: -1.85, lng: 36.79 },
  ];

  class AutocompleteSessionToken {
    constructor() { this.number = ++state.tokens; }
  }

  class Place {
    constructor(place) {
      this.id = place.id;
      this._place = place;
      this.location = null;
      this.formattedAddress = null;
    }
    async fetchFields({ fields }) {
      state.fetches.push({ placeId: this.id, fields });
      this.location = new LatLng(this._place.lat, this._place.lng);
      this.formattedAddress = this._place.text;
      return { place: this };
    }
  }

  const AutocompleteSuggestion = {
    async fetchAutocompleteSuggestions(request) {
      state.requests.push({ input: request.input, token: request.sessionToken?.number ?? null, regions: request.includedRegionCodes ?? null });
      if (request.input.toLowerCase().includes("fail")) throw new Error("Fake Places failure");
      const words = request.input.toLowerCase().split(/\s+/).filter(Boolean);
      return {
        suggestions: PLACES.filter((p) => words.every((w) => p.text.toLowerCase().includes(w))).map((p) => ({
          placePrediction: { placeId: p.id, text: { text: p.text }, toPlace: () => new Place(p) },
        })),
      };
    },
  };

  const libraries = {
    core: { LatLng, event },
    maps: { Map: FakeMap },
    marker: { AdvancedMarkerElement, PinElement: class {} },
    places: { AutocompleteSessionToken, AutocompleteSuggestion, Place },
  };

  Object.assign(maps, {
    version: "3.62.0-fake",
    LatLng,
    Map: FakeMap,
    event,
    Size: class {},
    ControlPosition: {},
    CollisionBehavior: {},
    Settings: { getInstance: () => ({}) },
    marker: libraries.marker,
    places: libraries.places,
    importLibrary: async (name) => libraries[name] ?? {},
  });

  window.__fakeGoogleMaps = {
    state,
    get requests() { return state.requests; },
    get fetches() { return state.fetches; },
    clickMap(lat, lng) {
      event.trigger(state.map, "click", { latLng: new LatLng(lat, lng), domEvent: null, stop() {} });
    },
    dragPinTo(lat, lng) {
      const latLng = new LatLng(lat, lng);
      state.marker.position = latLng.toJSON();
      event.trigger(state.marker, "dragend", { latLng, domEvent: null, stop() {} });
    },
  };

  // Tell the bootstrap loader the API is ready.
  if (typeof maps.__ib__ === "function") maps.__ib__();
})();
