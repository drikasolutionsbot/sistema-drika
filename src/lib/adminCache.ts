import { supabase } from "@/integrations/supabase/client";

export interface BotGuildInfo {
  id: string;
  name: string;
  icon: string | null;
  member_count: number;
  presence_count: number;
}

const GUILDS_CACHE_TTL_MS = 60_000;

interface CacheEntry {
  data: Record<string, BotGuildInfo>;
  expiresAt: number;
}

let fullGuildsCache: CacheEntry | null = null;
let idOnlyGuildsCache: CacheEntry | null = null;
let fullGuildsInFlight: Promise<Record<string, BotGuildInfo>> | null = null;
let idOnlyGuildsInFlight: Promise<Record<string, BotGuildInfo>> | null = null;

/**
 * Fetches and caches the map of Discord guilds where the platform bot is connected.
 * Deduplicates concurrent requests and shares cache across Admin pages.
 */
export async function fetchBotGuildsCached(options?: { withCounts?: boolean; forceRefresh?: boolean }): Promise<Record<string, BotGuildInfo>> {
  const withCounts = options?.withCounts !== false;
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();

  if (!forceRefresh) {
    if (withCounts && fullGuildsCache && fullGuildsCache.expiresAt > now) {
      return fullGuildsCache.data;
    }
    if (!withCounts) {
      if (fullGuildsCache && fullGuildsCache.expiresAt > now) {
        return fullGuildsCache.data;
      }
      if (idOnlyGuildsCache && idOnlyGuildsCache.expiresAt > now) {
        return idOnlyGuildsCache.data;
      }
    }
  }

  const inFlight = withCounts ? fullGuildsInFlight : idOnlyGuildsInFlight;
  if (inFlight && !forceRefresh) {
    return inFlight;
  }

  const promise = (async () => {
    try {
      const { data, error } = await supabase.functions.invoke("discord-guild-info", {
        body: { action: "list_bot_guilds", with_counts: withCounts },
      });
      if (error || !data?.guilds || typeof data.guilds !== "object") {
        return {};
      }
      const guilds = data.guilds as Record<string, BotGuildInfo>;
      const expiresAt = Date.now() + GUILDS_CACHE_TTL_MS;
      if (withCounts) {
        fullGuildsCache = { data: guilds, expiresAt };
      } else {
        idOnlyGuildsCache = { data: guilds, expiresAt };
      }
      return guilds;
    } catch {
      return {};
    } finally {
      if (withCounts) {
        fullGuildsInFlight = null;
      } else {
        idOnlyGuildsInFlight = null;
      }
    }
  })();

  if (withCounts) {
    fullGuildsInFlight = promise;
  } else {
    idOnlyGuildsInFlight = promise;
  }

  return promise;
}
