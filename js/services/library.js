import { getSupabase } from "./supabase.js";

export async function getWatchlist(userId) {
  const sb = getSupabase();
  if (!sb || !userId) return [];
  const { data, error } = await sb.from("watchlist").select("*").eq("user_id", userId).order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}
export async function isSaved(userId, tmdbId, mediaType) {
  const sb = getSupabase();
  if (!sb || !userId) return false;
  const { data, error } = await sb.from("watchlist").select("id").eq("user_id", userId).eq("tmdb_id", tmdbId).eq("media_type", mediaType).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export async function toggleSaved(userId, item) {
  const sb = getSupabase();
  if (!sb || !userId) throw new Error("Sign in to save titles to your synced watchlist.");
  const mediaType = item.media_type || (item.first_air_date ? "tv" : "movie");
  const { data: existing, error: findError } = await sb.from("watchlist").select("id").eq("user_id", userId).eq("tmdb_id", item.id).eq("media_type", mediaType).maybeSingle();
  if (findError) throw findError;
  if (existing) {
    const { error } = await sb.from("watchlist").delete().eq("id", existing.id);
    if (error) throw error;
    return false;
  }
  const { error } = await sb.from("watchlist").insert({
    user_id: userId, tmdb_id: item.id, media_type: mediaType,
    title: item.title || item.name || "Untitled",
    poster_path: item.poster_path || null,
    release_date: item.release_date || item.first_air_date || null,
    vote_average: item.vote_average || null
  });
  if (error) throw error;
  return true;
}
