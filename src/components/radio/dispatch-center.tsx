import { getProfile, profilePhotoUrl, useProfiles } from "@/lib/profile-store";
import { displayLabel } from "@/lib/dispatch-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as LeafletMap, Marker as LeafletMarker } from "leaflet";
import "leaflet/dist/leaflet.css";
import "@/styles/dispatch-hud.css";

import { fetchDispatchState, postAnnouncement, subscribeDispatchLive } from "@/lib/dispatch-client";
import {
  channelLabel,
  formatBangkokTime,
  formatTxClock,
  TAK_BAI_CENTER,
  type DispatchChannel,
  type DispatchHistoryEntry,
  type DispatchState,
  type MemberPosition,
} from "@/lib/dispatch-protocol";

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const SAT_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SAT_LABELS_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
const SAT_ATTR =
  'Tiles &copy; <a href="https://www.esri.com/">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
const MAP_LAYER_KEY = "dispatch-map-layer";
type MapLayerMode = "dark" | "satellite";

function readMapLayer(): MapLayerMode {
  try {
    return localStorage.getItem(MAP_LAYER_KEY) === "satellite" ? "satellite" : "dark";
  } catch {
    return "dark";
  }
}

function persistMapLayer(mode: MapLayerMode) {
  try {
    localStorage.setItem(MAP_LAYER_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
}

export type DispatchCenterProps = {
  token: string;
  online: boolean;
  participantCount: number;
  activeSpeaker: string | null;
  transmitting: boolean;
  callsign: string | null;
  channel: DispatchChannel;
  meterLevels: { tx: number; rx: number };
  onBroadcastAnnounce?: (input: {
    text: string;
    priority: boolean;
    lat?: number;
    lng?: number;
    id: string;
    from: string;
    at: string;
  }) => void;
};

export function DispatchCenter(props: DispatchCenterProps) {
  const [state, setState] = useState<DispatchState>({
    positions: {},
    history: [],
    announcements: [],
  });
  const [now, setNow] = useState(() => Date.now());
  const [text, setText] = useState("");
  const [priority, setPriority] = useState(false);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [sheet, setSheet] = useState<"history" | "announce">("history");
  const mapRef = useRef<LeafletMap | null>(null);
  const markersRef = useRef<Map<string, LeafletMarker>>(new Map());
  const announceMarkersRef = useRef<Map<string, LeafletMarker>>(new Map());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [mapLayer, setMapLayer] = useState<MapLayerMode>("dark");
  const layersRef = useRef<{
    osm?: import("leaflet").TileLayer;
    sat?: import("leaflet").TileLayer;
    labels?: import("leaflet").TileLayer;
  }>({});

  const lastTalkerRef = useRef<string | null>(null);
  const talkStartedRef = useRef<number | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  useProfiles(props.token);

  const talker = props.transmitting ? props.callsign : props.activeSpeaker;
  const channelName = channelLabel(props.channel);
  const talkMs = talker && talkStartedRef.current ? now - talkStartedRef.current : 0;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!talker) {
      talkStartedRef.current = null;
      lastTalkerRef.current = null;
      return;
    }
    if (lastTalkerRef.current !== talker) {
      lastTalkerRef.current = talker;
      talkStartedRef.current = Date.now();
      const position = state.positions[talker];
      if (position) flyTo(position.lat, position.lng);
    }
  }, [talker, state.positions]);

  useEffect(() => {
    const id = window.setTimeout(() => mapRef.current?.invalidateSize({ animate: false }), 50);
    return () => window.clearTimeout(id);
  }, [sheet, talker]);

  const refresh = useCallback(async () => {
    const next = await fetchDispatchState(props.token);
    if (next) setState(next);
  }, [props.token]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    return subscribeDispatchLive((payload) => {
      if (payload.t === "loc") {
        setState((current) => ({
          ...current,
          positions: {
            ...current.positions,
            [payload.i]: {
              identity: payload.i,
              lat: payload.lat,
              lng: payload.lng,
              at: new Date().toISOString(),
              ...(payload.ch ? { channel: payload.ch } : {}),
            },
          },
        }));
        if (payload.down && payload.i === lastTalkerRef.current) flyTo(payload.lat, payload.lng);
        return;
      }
      if (payload.t !== "announce") return;
      setState((current) => ({
        ...current,
        announcements: [
          {
            id: payload.id,
            from: payload.from,
            text: payload.text,
            priority: payload.priority === true,
            at: payload.at,
            ...(payload.lat != null && payload.lng != null ? { lat: payload.lat, lng: payload.lng } : {}),
          },
          ...current.announcements.filter((item) => item.id !== payload.id),
        ],
      }));
    });
  }, []);

  useEffect(() => {
    setMapLayer(readMapLayer());
  }, []);

  const applyMapLayer = useCallback((mode: MapLayerMode) => {
    const map = mapRef.current;
    const layers = layersRef.current;
    const wrap = containerRef.current?.closest(".dispatch-hud__map") as HTMLElement | null;
    wrap?.classList.toggle("is-satellite", mode === "satellite");
    if (!map || !layers.osm || !layers.sat || !layers.labels) return;
    if (mode === "satellite") {
      if (map.hasLayer(layers.osm)) map.removeLayer(layers.osm);
      if (!map.hasLayer(layers.sat)) layers.sat.addTo(map);
      if (!map.hasLayer(layers.labels)) layers.labels.addTo(map);
    } else {
      if (map.hasLayer(layers.sat)) map.removeLayer(layers.sat);
      if (map.hasLayer(layers.labels)) map.removeLayer(layers.labels);
      if (!map.hasLayer(layers.osm)) layers.osm.addTo(map);
    }
  }, []);

  useEffect(() => {
    applyMapLayer(mapLayer);
  }, [mapLayer, applyMapLayer]);

  useEffect(() => {
    let cancelled = false;
    let map: LeafletMap | null = null;
    void import("leaflet").then((mod) => {
      if (cancelled || !containerRef.current) return;
      const L = mod.default ?? mod;
      leafletRef.current = L as typeof import("leaflet");
      map = L.map(containerRef.current, { zoomControl: true, attributionControl: true });
      const tiles = L.tileLayer(TILE_URL, {
        attribution: TILE_ATTR,
        subdomains: "abc",
        maxZoom: 19,
        crossOrigin: true,
      });
      tiles.on("tileerror", (event: { tile?: HTMLImageElement; coords?: { z: number; x: number; y: number } }) => {
        const img = event.tile;
        if (!img || img.dataset["retried"] === "1") return;
        img.dataset["retried"] = "1";
        const coords = event.coords;
        if (!coords) return;
        const host = ["a", "b", "c"][Math.floor(Math.random() * 3)];
        img.src = `https://${host}.tile.openstreetmap.org/${coords.z}/${coords.x}/${coords.y}.png`;
      });
      const sat = L.tileLayer(SAT_URL, { attribution: SAT_ATTR, maxZoom: 19, crossOrigin: true });
      const labels = L.tileLayer(SAT_LABELS_URL, { attribution: SAT_ATTR, maxZoom: 19, crossOrigin: true });
      layersRef.current = { osm: tiles, sat, labels };
      const initialLayer = readMapLayer();
      if (initialLayer === "satellite") {
        sat.addTo(map);
        labels.addTo(map);
        containerRef.current.closest(".dispatch-hud__map")?.classList.add("is-satellite");
      } else {
        tiles.addTo(map);
      }
      map.setView([TAK_BAI_CENTER.lat, TAK_BAI_CENTER.lng], 13);
      map.on("click", (event: { latlng: { lat: number; lng: number } }) => {
        if (!pinEnabledRef.current) return;
        setPin({ lat: event.latlng.lat, lng: event.latlng.lng });
      });
      const invalidate = () => {
        const root = containerRef.current?.closest(".dispatch-hud") as HTMLElement | null;
        const viewport = window.visualViewport?.height || window.innerHeight || 0;
        const preferred = Math.round(viewport * 0.52);
        const cap = Math.round(viewport * 0.60);
        const px = Math.max(240, Math.min(preferred, Math.max(cap, 240)));
        root?.style.setProperty("--map-height", `${px}px`);
        map?.invalidateSize({ animate: false });
      };
      requestAnimationFrame(invalidate);
      const later = [window.setTimeout(invalidate, 200), window.setTimeout(invalidate, 800)];
      const observer = new ResizeObserver(() => invalidate());
      observer.observe(containerRef.current);
      window.addEventListener("orientationchange", invalidate);
      window.addEventListener("resize", invalidate);
      visualViewport?.addEventListener("resize", invalidate);
      mapRef.current = map;
      syncMarkers();
      (map as unknown as { __hudCleanup?: () => void }).__hudCleanup = () => {
        observer.disconnect();
        window.removeEventListener("orientationchange", invalidate);
        window.removeEventListener("resize", invalidate);
        visualViewport?.removeEventListener("resize", invalidate);
        later.forEach((id) => window.clearTimeout(id));
      };
    });
    return () => {
      cancelled = true;
      const hud = map as unknown as { __hudCleanup?: () => void } | null;
      hud?.__hudCleanup?.();
      map?.remove();
      mapRef.current = null;
      markersRef.current.clear();
      announceMarkersRef.current.clear();
    };
    // pinEnabled is read via ref so the map is created once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pinEnabledRef = useRef(pinEnabled);
  pinEnabledRef.current = pinEnabled;

  const syncMarkers = useCallback(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    const seen = new Set<string>();
    for (const position of Object.values(state.positions)) {
      seen.add(position.identity);
      const talking = talker === position.identity;
      const icon = L.divIcon({
        className: "",
        iconSize: [18, 18],
        iconAnchor: [9, 9],
        html: markerHtml(displayLabel(getProfile(position.identity), position.identity), talking, false, false, photoOf(position.identity, props.token)),
      });
      const existing = markersRef.current.get(position.identity);
      if (existing) {
        existing.setLatLng([position.lat, position.lng]);
        existing.setIcon(icon);
      } else {
        const marker = L.marker([position.lat, position.lng], { icon, zIndexOffset: talking ? 600 : 200 });
        marker.addTo(map);
        markersRef.current.set(position.identity, marker);
      }
    }
    for (const [key, marker] of markersRef.current) {
      if (!seen.has(key)) {
        marker.remove();
        markersRef.current.delete(key);
      }
    }
    const announceSeen = new Set<string>();
    for (const item of state.announcements) {
      if (item.lat == null || item.lng == null) continue;
      announceSeen.add(item.id);
      const icon = L.divIcon({
        className: "",
        iconSize: [18, 18],
        iconAnchor: [9, 9],
        html: markerHtml(displayLabel(getProfile(item.from), item.from), false, true, item.priority, photoOf(item.from, props.token)),
      });
      const existing = announceMarkersRef.current.get(item.id);
      if (existing) {
        existing.setLatLng([item.lat, item.lng]);
        existing.setIcon(icon);
      } else {
        const marker = L.marker([item.lat, item.lng], { icon, zIndexOffset: 300 }).addTo(map);
        announceMarkersRef.current.set(item.id, marker);
      }
    }
    for (const [key, marker] of announceMarkersRef.current) {
      if (!announceSeen.has(key)) {
        marker.remove();
        announceMarkersRef.current.delete(key);
      }
    }
  }, [state.announcements, state.positions, talker]);

  useEffect(() => {
    syncMarkers();
  }, [syncMarkers]);

  function flyTo(lat: number, lng: number): void {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo([lat, lng], Math.min(14, Math.max(map.getZoom(), 13)), { duration: 0.7 });
  }

  function panToMember(name: string, fallback?: { lat?: number; lng?: number }): void {
    const position = state.positions[name] ?? Object.values(state.positions).find((row) => row.identity === name);
    const lat = position?.lat ?? fallback?.lat;
    const lng = position?.lng ?? fallback?.lng;
    if (lat != null && lng != null) flyTo(lat, lng);
  }

  const bars = useMemo(() => {
    const level = Math.max(props.meterLevels.rx, props.transmitting ? props.meterLevels.tx : 0);
    return Array.from({ length: 10 }, (_, index) => Math.max(6, Math.round((level > index / 10 ? 0.35 + level : 0.12) * 28)));
  }, [props.meterLevels, props.transmitting]);

  async function submitAnnounce(): Promise<void> {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    const created = await postAnnouncement(props.token, {
      text: value,
      priority,
      ...(pinEnabled && pin ? { lat: pin.lat, lng: pin.lng } : {}),
    });
    setSending(false);
    if (!created) return;
    setText("");
    setPin(null);
    setPinEnabled(false);
    props.onBroadcastAnnounce?.({
      text: created.text,
      priority: created.priority,
      ...(created.lat != null && created.lng != null ? { lat: created.lat, lng: created.lng } : {}),
      id: created.id,
      from: created.from,
      at: created.at,
    });
    setState((current) => ({
      ...current,
      announcements: [created, ...current.announcements.filter((item) => item.id !== created.id)],
    }));
  }

  const latestWithPos = talker && state.positions[talker] ? talker : lastLocated(state.positions, state.history);

  return (
    <section className="dispatch-hud" aria-label="ศูนย์สั่งการ">
      <div className="dispatch-hud__status">
        <span className="dispatch-hud__chip">
          <span className={`dispatch-hud__dot${props.online ? "" : " is-down"}`} aria-hidden="true" />
          {props.online ? "ออนไลน์" : "ออฟไลน์"}
        </span>
        <span className="dispatch-hud__chip">{channelName}</span>
        <span className="dispatch-hud__chip">สมาชิก {props.participantCount} คน</span>
        <span className="dispatch-hud__chip dispatch-hud__timer">TX {formatTxClock(talker ? talkMs : 0)}</span>
      </div>

      {talker ? (
        <div className="dispatch-hud__talker" role="status">
          {photoOf(talker, props.token) ? <img className="dispatch-hud__face" src={photoOf(talker, props.token) ?? ""} alt="" /> : null}
          <div>
            <div className="dispatch-hud__talker-name">{displayLabel(getProfile(talker), talker)}</div>
            <div>กำลังพูด · {channelName}</div>
          </div>
          <div className="dispatch-hud__timer" style={{ fontSize: "1.8rem" }}>
            {formatTxClock(talkMs)}
          </div>
        </div>
      ) : null}

      <div className="dispatch-hud__body">
        <div className={"dispatch-hud__map" + (mapLayer === "satellite" ? " is-satellite" : "")}>
          <div ref={containerRef} style={{ height: "100%", minHeight: "100%" }} />
          <div className="dispatch-hud__layers" role="group" aria-label="ชั้นแผนที่">
            <button
              type="button"
              className={mapLayer === "dark" ? "is-active" : undefined}
              aria-pressed={mapLayer === "dark"}
              onClick={() => {
                setMapLayer("dark");
                persistMapLayer("dark");
                applyMapLayer("dark");
              }}
            >
              มืด
            </button>
            <button
              type="button"
              className={mapLayer === "satellite" ? "is-active" : undefined}
              aria-pressed={mapLayer === "satellite"}
              onClick={() => {
                setMapLayer("satellite");
                persistMapLayer("satellite");
                applyMapLayer("satellite");
              }}
            >
              ดาวเทียม
            </button>
          </div>
          <div className="dispatch-hud__float">
            <div className="dispatch-hud__wave" aria-hidden="true">
              {bars.map((height, index) => (
                <i key={index} style={{ height }} />
              ))}
            </div>
            <button
              type="button"
              className="dispatch-hud__btn"
              onClick={() => latestWithPos && panToMember(latestWithPos)}
              disabled={!latestWithPos}
            >
              🎙️ ไปยังผู้พูดล่าสุด
            </button>
          </div>
        </div>

        <div className="dispatch-hud__side">
          <div className="dispatch-hud__tabs" role="tablist" aria-label="ประวัติและประกาศ">
            <button type="button" role="tab" aria-selected={sheet === "history"} className={sheet === "history" ? "is-active" : undefined} onClick={() => setSheet("history")}>ประวัติ</button>
            <button type="button" role="tab" aria-selected={sheet === "announce"} className={sheet === "announce" ? "is-active" : undefined} onClick={() => setSheet("announce")}>ประกาศ</button>
          </div>
          <div className={`dispatch-hud__panel${sheet === "history" ? "" : " is-hidden"}`}>
            <h3>ประวัติการสื่อสาร</h3>
            <div className="dispatch-hud__list">
              {state.history.length === 0 ? (
                <p style={{ margin: "0 0.6rem", color: "var(--hud-muted)" }}>ยังไม่มีรายการ</p>
              ) : (
                state.history.map((entry, index) => {
                  const who = entry.identity ?? entry.callsign;
                  return (
                  <button
                    key={`${entry.at}-${who}-${index}`}
                    type="button"
                    className={`dispatch-hud__row${talker === who && index === 0 ? " is-live" : ""}`}
                    onClick={() => panToMember(who, entry)}
                  >
                    {photoOf(who, props.token) ? <img className="dispatch-hud__face is-row" src={photoOf(who, props.token) ?? ""} alt="" /> : null}
                    <span>
                    <time>{formatBangkokTime(entry.at)}</time>
                    {displayLabel(getProfile(who), entry.callsign)} — {entry.channel}
                    {entry.lat == null ? " · ไม่มีพิกัด" : ""}
                    </span>
                  </button>
                  );
                })
              )}
            </div>
          </div>

          <div className={`dispatch-hud__panel${sheet === "announce" ? "" : " is-hidden"}`}>
            <h3>ประกาศ</h3>
            <div className="dispatch-hud__list">
              {state.announcements.length === 0 ? (
                <p style={{ margin: "0 0.6rem", color: "var(--hud-muted)" }}>ยังไม่มีประกาศ</p>
              ) : (
                state.announcements.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`dispatch-hud__row${item.priority ? " is-urgent" : ""}`}
                    onClick={() => item.lat != null && item.lng != null && flyTo(item.lat, item.lng)}
                  >
                    <time>{formatBangkokTime(item.at)}</time>
                    <strong className={item.priority ? "dispatch-hud__priority" : undefined}>
                      {item.priority ? "ด่วน · " : ""}
                      {displayLabel(getProfile(item.from), item.from)}
                    </strong>
                    <div>{item.text}</div>
                    <div className="dispatch-hud__acks">
                      {item.acks && item.acks.length
                        ? `รับทราบ ${item.acks.length} คน — ${item.acks.map((row) => displayLabel(getProfile(row.identity), row.identity)).join(", ")}`
                        : "ยังไม่มีผู้รับทราบ"}
                    </div>
                  </button>
                ))
              )}
            </div>
            <form
              className={`dispatch-hud__announce${priority ? " is-urgent" : ""}`}
              onSubmit={(event) => {
                event.preventDefault();
                void submitAnnounce();
              }}
            >
              <textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={500}
                placeholder="พิมพ์ประกาศถึงสมาชิก…"
                aria-label="ข้อความประกาศ"
              />
              <label>
                <input
                  type="checkbox"
                  checked={priority}
                  onChange={(event) => setPriority(event.target.checked)}
                />
                ด่วน (priority)
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={pinEnabled}
                  onChange={(event) => {
                    setPinEnabled(event.target.checked);
                    if (!event.target.checked) setPin(null);
                  }}
                />
                ปักหมุดบนแผนที่{pin ? ` · ${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}` : pinEnabled ? " · แตะแผนที่เพื่อปักหมุด" : ""}
              </label>
              <button type="submit" className="dispatch-hud__btn" style={{ marginTop: 8, width: "100%" }} disabled={!text.trim() || sending}>
                ส่งประกาศ
              </button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}

function photoOf(identity: string | null | undefined, token: string): string | null {
  if (!identity || !token) return null;
  const profile = getProfile(identity);
  if (!profile || profile.photoVersion <= 0) return null;
  return profilePhotoUrl(profile.identity, profile.photoVersion, token);
}

function markerHtml(name: string, talking: boolean, announce: boolean, priority = false, photo: string | null = null): string {
  const cls = ["dispatch-marker", talking ? "is-talking" : "", announce ? "is-announce" : ""].filter(Boolean).join(" ");
  const live = talking ? '<span class="dispatch-marker__pulse"></span><span class="dispatch-marker__radar"></span>' : "";
  const tag = talking ? `${escapeHtml(name)} · กำลังพูด` : escapeHtml(name) + (priority ? " · ด่วน" : "");
  const safePhoto = safePhotoCssUrl(photo);
  const dot = safePhoto
    ? `<span class="dispatch-marker__dot is-photo" style="background-image:url(&quot;${safePhoto}&quot;)"></span>`
    : `<span class="dispatch-marker__dot"></span>`;
  return `<div class="${cls}">${live}${dot}<span class="dispatch-marker__label">${tag}</span></div>`;
}


function safePhotoCssUrl(photo: string | null): string | null {
  if (!photo) return null;
  try {
    if (photo.startsWith("/api/radio-profile?")) {
      if (/[\\'"()\s<>]/.test(photo)) return null;
      return photo;
    }
    const url = new URL(photo);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.pathname !== "/api/radio-profile") {
      return null;
    }
    if (/[\\'"()\s<>]/.test(url.href)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function lastSpeaker(history: DispatchHistoryEntry[]): string | null {
  return history[0]?.callsign ?? null;
}

function lastLocated(positions: Record<string, MemberPosition>, history: DispatchHistoryEntry[]): string | null {
  for (const entry of history) {
    if (positions[entry.callsign] || (entry.lat != null && entry.lng != null)) return entry.callsign;
  }
  return Object.keys(positions)[0] ?? null;
}

