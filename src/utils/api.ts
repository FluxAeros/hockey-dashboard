const rawApiUrl = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export const API_BASE =
  rawApiUrl ||
  (typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.hostname}:8000`
    : "http://127.0.0.1:8000");

function deriveWsBase(): string {
  const explicitWs = (import.meta.env.VITE_WS_URL || "").replace(/\/+$/, "");
  if (explicitWs) {
    if (explicitWs.startsWith("/") && typeof window !== "undefined") {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}${explicitWs}`;
    }
    return explicitWs;
  }
  if (rawApiUrl) {
    if (rawApiUrl.startsWith("https://")) return `wss://${rawApiUrl.slice("https://".length)}`;
    if (rawApiUrl.startsWith("http://")) return `ws://${rawApiUrl.slice("http://".length)}`;
    if (rawApiUrl.startsWith("/") && typeof window !== "undefined") {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}${rawApiUrl}`;
    }
    return rawApiUrl;
  }
  if (typeof window !== "undefined") {
    return `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.hostname}:8000`;
  }
  return "ws://127.0.0.1:8000";
}

export const WS_BASE = deriveWsBase();

