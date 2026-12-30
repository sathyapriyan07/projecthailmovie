import { CONFIG } from "../config.js";

const BASE = "https://api.themoviedb.org/3";
const headers = CONFIG.TMDB_READ_TOKEN && !CONFIG.TMDB_READ_TOKEN.startsWith("YOUR_")
  ? { Authorization: `Bearer ${CONFIG.TMDB_READ_TOKEN}`, "Content-Type": "application/json" }
  : {};

export function tmdbConfigured() {
  return Boolean(headers.Authorization || (CONFIG.TMDB_API_KEY && !CONFIG.TMDB_API_KEY.startsWith("YOUR_")));
}

export async function tmdb(path, params = {}) {
  if (!tmdbConfigured()) throw new Error("Add your TMDB API Read Access Token in js/config.js.");
  const url = new URL(`${BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });
  if (!headers.Authorization) url.searchParams.set("api_key", CONFIG.TMDB_API_KEY);
  let response;
  try {
    response = await fetch(url, { headers });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Cannot reach TMDB. Check your internet connection and make sure api.themoviedb.org is not blocked by your network or browser.");
    }
    throw error;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.status_message || `TMDB request failed (${response.status})`);
  }
  return response.json();
}

export const imageUrl = (path, size = "w500") => path ? `${CONFIG.IMAGE_BASE}${size}${path}` : "";
export const titleOf = item => item.title || item.name || "Untitled";
export const dateOf = item => item.release_date || item.first_air_date || "";
export const yearOf = item => dateOf(item).slice(0, 4);
export const mediaTypeOf = item => item.media_type || (item.first_air_date ? "tv" : "movie");
