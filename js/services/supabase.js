import { CONFIG } from "../config.js";

let client = null;
export function getSupabase() {
  if (client) return client;
  if (!window.supabase || !CONFIG.SUPABASE_URL.startsWith("https://") ||
      CONFIG.SUPABASE_URL.includes("YOUR_PROJECT") ||
      CONFIG.SUPABASE_PUBLISHABLE_KEY.startsWith("YOUR_")) return null;
  client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_PUBLISHABLE_KEY);
  return client;
}
export const supabaseConfigured = () => Boolean(getSupabase());
