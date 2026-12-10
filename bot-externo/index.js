const {
  Client,
  GatewayIntentBits,
  Collection,
  ActivityType,
  Events,
  MessageType,
} = require("discord.js");
require("dotenv").config();

const { getTenantByGuild, getGlobalBotConfig, supabase } = require("./supabase");
const {
  getBaseNonPrivilegedIntents,
  isDisallowedIntentsError,
  fetchStartupIntents,
} = require("./intents");

// Cache de tenants por guild_id (TTL: 60s) com pré-aquecimento global para resposta instantânea (<1ms)
const tenantCache = new Map();
const CACHE_TTL = 60_000;
const NULL_CACHE_TTL = 5_000; // Evita segurar servidor recém-vinculado como null por 60s
const TENANT_PRELOAD_TTL = 5 * 60 * 1000;
let lastTenantPreloadAt = 0;

async function preloadAllTenants() {
  try {
    const { data, error } = await supabase
      .from("tenants")
      .select("*")
      .not("discord_guild_id", "is", null);

    if (error || !Array.isArray(data)) return;
    const now = Date.now();
    for (const tenant of data) {
      const gId = String(tenant.discord_guild_id || "").trim();
      if (gId) {
        tenantCache.set(gId, { data: tenant, ts: now, preload: true });
      }
    }
    lastTenantPreloadAt = now;
  } catch (err) {
    console.error("[TENANT-PRELOAD] Erro ao carregar tenants:", err.message);
  }
}

async function resolveTenant(guildId) {
  const cleanId = String(guildId || "").trim();
  if (!cleanId) return null;

  const cached = tenantCache.get(cleanId);
  const ttl = cached?.data == null
    ? NULL_CACHE_TTL
    : (cached?.preload ? TENANT_PRELOAD_TTL : CACHE_TTL);
  if (cached && Date.now() - cached.ts < ttl) return cached.data;

  const tenant = await getTenantByGuild(cleanId);
  if (tenantCache.size > 1500) {
    const oldest = tenantCache.keys().next().value;
    if (oldest !== undefined) tenantCache.delete(oldest);
  }
  tenantCache.set(cleanId, { data: tenant, ts: Date.now(), preload: false });
  return tenant;
}

// ── Client & Lifecycle State ──
let client = null;
let fallbackInProgress = false;
let usingBaseFallback = false;

const runtimeClientProxy = new Proxy({}, {
  get(_target, prop) {
    if (!client) return undefined;
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

// ── Carregar handlers ──
const interactionHandler = require("./events/interaction");
const memberJoinHandler = require("./events/memberJoin");
const protectionHandler = require("./events/protection");
const verificationHandler = require("./handlers/verification");
const inviteCreateHandler = require("./events/inviteCreate");
const inviteDeleteHandler = require("./events/inviteDelete");
const messageAutomationsHandler = require("./events/messageAutomations");

// â”€â”€ Status polling â”€â”€
let lastAppliedStatus = null;
let lastForceReapplyAt = null;

function normalizeStatus(rawStatus) {
  const fallback = "/panel";
  if (!rawStatus || typeof rawStatus !== "string") return fallback;

  const firstLine = rawStatus
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

  return (firstLine || fallback).slice(0, 128);
}

const { setGlobalCover } = require("./drikaTemplate");

async function syncBotStatus() {
  try {
    const config = await getGlobalBotConfig();
    const status = normalizeStatus(config?.global_bot_status);
    if (config?.global_bot_banner_url) {
      setGlobalCover(config.global_bot_banner_url);
      if (client?.user && typeof client.user.setBanner === "function") {
        try { 
          console.log("[BANNER] Tentando baixar banner para o perfil do bot...");
          const { applyCdn } = require("./supabase");
          const bannerUrl = applyCdn(config.global_bot_banner_url);
          const res = await fetch(bannerUrl);
          if (res.ok) {
            const arrayBuffer = await res.arrayBuffer();
            console.log(`[BANNER] Imagem baixada (${arrayBuffer.byteLength} bytes). Aplicando no Discord...`);
            await client.user.setBanner(Buffer.from(arrayBuffer));
            console.log("[BANNER] Capa de perfil do bot atualizada com sucesso!");
          } else {
            console.error(`[BANNER] Falha ao baixar imagem do CDN. Status: ${res.status}`);
          }
        } catch (e) { 
          console.error("Banner set err:", e.message); 
          if (e.message.includes('RATE_LIMIT')) {
            console.warn("[ALERTA] O Discord bloqueou a troca de capa do perfil por excesso de tentativas (Rate Limit). Você precisa esperar algumas horas.");
          }
        }
      }
    }

    if (config?.global_bot_banner_force_reapply_at) {
      if (lastForceReapplyAt !== null && lastForceReapplyAt !== config.global_bot_banner_force_reapply_at) {
        console.log("[BANNER] Detectada solicitação de reaplicação global do banner. Invocando edge function...");
        fetch(`${process.env.SUPABASE_URL}/functions/v1/sync-global-banner`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }).catch(err => console.error("[BANNER] Falha ao invocar edge function:", err.message));
      }
      lastForceReapplyAt = config.global_bot_banner_force_reapply_at;
    }

    if (status === lastAppliedStatus) return;
    if (!client?.user) return;

    client.user.setPresence({
      activities: [{ name: status, type: ActivityType.Playing }],
      status: "online",
    });
    lastAppliedStatus = status;
    console.log(`🔄 Status atualizado: "${status}"`);
  } catch (err) {
    console.error("Erro ao sincronizar status do bot:", err.message);
  }
}

let runtimeInitialized = false;
let gatewayDownSince = null;

// ── Error & Gateway Zombie Recovery ──
process.on("unhandledRejection", (reason) => {
  console.error("[PROCESS] UnhandledRejection:", reason?.stack || reason?.message || reason);
});

process.on("uncaughtException", (err) => {
  console.error("[PROCESS] UncaughtException:", err?.stack || err?.message || err);
});

async function trigger4014Fallback(botClient, sourceLabel) {
  if (client !== botClient) return false;
  if (usingBaseFallback) {
    console.error(`[${sourceLabel}] Erro 4014 mesmo após fallback sem intents privilegiadas. Aguardando 30s antes de reiniciar.`);
    setTimeout(() => process.exit(1), 30_000);
    return true;
  }
  if (fallbackInProgress) return true;

  fallbackInProgress = true;
  try {
    console.warn(`[${sourceLabel}] Discord rejeitou intents privilegiadas (4014 Disallowed Intents). Aplicando fallback automático para intents básicas (Tickets, Loja, Comandos Slash e Limpeza continuam funcionando normalmente). Aprove "Server Members Intent" e "Message Content Intent" no Discord Developer Portal para bots em 100+ servidores.`);
    try {
      await botClient.destroy();
    } catch {}
    gatewayDownSince = null;
    await startBotWithIntents({
      intents: getBaseNonPrivilegedIntents(GatewayIntentBits),
      hasGuildMembers: false,
      hasMessageContent: false,
      usingFallback: true,
    });
  } finally {
    fallbackInProgress = false;
  }
  return true;
}

function attachGatewayLifecycleHandlers(botClient) {
  botClient.on(Events.Error, (err) => {
    if (client !== botClient) return;
    console.error("[DISCORD-CLIENT] Erro:", err?.message || err);
  });

  botClient.on(Events.ShardError, (err, shardId) => {
    if (client !== botClient) return;
    console.error(`[DISCORD-SHARD ${shardId}] Erro:`, err?.message || err);
  });

  botClient.on(Events.ShardDisconnect, (event, shardId) => {
    if (client !== botClient) return;
    if (!gatewayDownSince) gatewayDownSince = Date.now();
    console.warn(`[DISCORD-SHARD ${shardId}] Desconectado (code=${event?.code}, wasClean=${event?.wasClean})`);
    if (event?.code === 4014) {
      void trigger4014Fallback(botClient, `DISCORD-SHARD ${shardId}`);
      return;
    }
    if ([4004, 4010, 4011, 4012, 4013].includes(event?.code)) {
      console.error(`[DISCORD-SHARD ${shardId}] Erro fatal de sessão (${event.code}). Encerrando processo para PM2 reiniciar.`);
      process.exit(1);
    }
  });

  botClient.on(Events.ShardReconnecting, (shardId) => {
    if (client !== botClient) return;
    if (!gatewayDownSince) gatewayDownSince = Date.now();
    console.warn(`[DISCORD-SHARD ${shardId}] Reconectando ao Gateway...`);
  });

  botClient.on(Events.ShardResume, (shardId) => {
    if (client !== botClient) return;
    gatewayDownSince = null;
    console.log(`[DISCORD-SHARD ${shardId}] Sessão Gateway retomada com sucesso.`);
  });

  botClient.on(Events.Invalidated, () => {
    if (client !== botClient) return;
    console.error("[DISCORD-GATEWAY] Sessão invalidada pelo Discord. Reiniciando processo via PM2...");
    process.exit(1);
  });

  // ── Ready ──
  botClient.on(Events.ClientReady, async () => {
    if (client !== botClient) return;
    gatewayDownSince = null;
    console.log(`✅ Bot online como ${botClient.user.tag}`);
    console.log(`📡 Conectado em ${botClient.guilds.cache.size} servidor(es)`);

    await preloadAllTenants();

    if (runtimeInitialized) {
      console.log("[GATEWAY] ClientReady após reconexão — mantendo timers/listeners existentes.");
      await syncBotStatus();
      return;
    }
    runtimeInitialized = true;
    messageAutomationsHandler.initMessageAutomationsWatcher();

    // Watchdog: reinicia o processo se o Discord Gateway permanecer offline/zumbificado por >2 min
    setInterval(() => {
      const currentClient = client;
      if (!currentClient || fallbackInProgress) return;
      const ready = currentClient.isReady() && currentClient.ws?.status === 0;
      if (ready) {
        gatewayDownSince = null;
        return;
      }
      if (!gatewayDownSince) {
        gatewayDownSince = Date.now();
        return;
      }
      const downMs = Date.now() - gatewayDownSince;
      if (downMs > 120_000) {
        console.error(`[WATCHDOG] Gateway Discord fora do ar há ${Math.round(downMs / 1000)}s (ws.status=${currentClient.ws?.status}). Encerrando para reinício limpo.`);
        process.exit(1);
      }
    }, 30_000);

  // Sync status immediately & refresh tenant preload cache every 5 min
  await syncBotStatus();
  setInterval(preloadAllTenants, 5 * 60 * 1000);

  // Sync Discord guild owners in background every 10 min (não bloqueia o ready)
  let ownersSyncing = false;
  const runSyncOwners = async () => {
    if (ownersSyncing) return;
    ownersSyncing = true;
    try {
      await syncGuildOwners();
    } finally {
      ownersSyncing = false;
    }
  };
  setTimeout(runSyncOwners, 10_000);
  setInterval(runSyncOwners, 10 * 60 * 1000);

  // Paced background invite cache across guilds (evita burst de rate-limit nos 335+ servidores)
  setTimeout(async () => {
    const guildCache = client?.guilds?.cache;
    if (!guildCache) return;
    for (const [guildId, guild] of guildCache) {
      try {
        const invites = await guild.invites.fetch();
        const inviteMap = new Map();
        invites.forEach(inv => inviteMap.set(inv.code, { uses: inv.uses || 0, inviter: inv.inviter?.id }));
        client?.guildInvites?.set(guildId, inviteMap);
      } catch {
        // Sem permissão ManageGuild ou convites desativados — ignora sem spammar
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }, 5_000);

  // Use Realtime instead of polling
  supabase
    .channel('global_config_changes')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'landing_config' },
      () => {
        syncBotStatus();
      }
    )
    .subscribe();

  // Inicia listener de realtime do Supabase para enviar DMs de reabastecimento
  const { initRealtimeListeners } = require("./handlers/realtime");
  initRealtimeListeners(runtimeClientProxy);

  // Auto-draw para Sorteios Expirados a cada 1 minuto
  let giveawaysRunning = false;
  setInterval(async () => {
    if (giveawaysRunning) return;
    giveawaysRunning = true;
    try {
      const { data: expiredGiveaways } = await supabase
        .from("giveaways")
        .select("id, tenant_id")
        .eq("status", "active")
        .lte("ends_at", new Date().toISOString());

      if (expiredGiveaways && expiredGiveaways.length > 0) {
        console.log(`[SORTEIO] Encontrados ${expiredGiveaways.length} sorteios expirados para sortear automaticamente...`);
        for (const g of expiredGiveaways) {
          try {
            const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/manage-giveaways`, {
              method: "POST",
              signal: AbortSignal.timeout(10_000),
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
              },
              body: JSON.stringify({ action: "draw", giveaway_id: g.id, tenant_id: g.tenant_id, auto_draw: true })
            });
            if (res.ok) {
              console.log(`[SORTEIO] Sorteio ${g.id} finalizado (tenant: ${g.tenant_id})`);
            } else {
              const text = await res.text();
              console.error(`[SORTEIO] Falha ao sortear ${g.id}: ${res.status} ${text}`);
            }
          } catch (e) {
            console.error(`[SORTEIO] Erro na requisição para sortear ${g.id}:`, e.message);
          }
        }
      }
    } catch (e) {
      console.error("[SORTEIO] Erro ao buscar sorteios expirados:", e.message);
    } finally {
      giveawaysRunning = false;
    }
  }, 60 * 1000);

  // ── Auto-archive checkout threads (10s delay tracker) ──
  let archiveRunning = false;
  setInterval(async () => {
    if (archiveRunning) return;
    archiveRunning = true;
    try {
      const { data: orders } = await supabase
        .from("orders")
        .select("id, checkout_thread_id")
        .not("checkout_thread_archive_at", "is", null)
        .lte("checkout_thread_archive_at", new Date().toISOString());

      if (orders && orders.length > 0) {
        for (const o of orders) {
          try {
            if (o.checkout_thread_id) {
              const thread = await client?.channels?.fetch(o.checkout_thread_id).catch(() => null);
              if (thread) {
                if (thread.isThread?.()) {
                  await thread.setLocked(true).catch(() => {});
                  await thread.setArchived(true).catch(() => {});
                } else if (thread.deletable) {
                  await thread.delete("Arquivamento automático do checkout").catch(() => {});
                }
              }
            }
            // Clear the date so it doesn't process again
            await supabase.from("orders").update({ checkout_thread_archive_at: null }).eq("id", o.id);
          } catch (err) {}
        }
      }
    } catch (e) {
      console.error("[AUTO-ARCHIVE] Erro:", e.message);
    } finally {
      archiveRunning = false;
    }
  }, 5000);

  // ── Verificação e envio automático de lembretes D-1 e D-0 (a cada 30 min) ──
  const checkSubscriptionReminders = async () => {
    try {
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
      const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/send-subscription-reminder`, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
        },
        body: JSON.stringify({ action: "run_all" })
      });
      if (res.ok) {
        const data = await res.json();
        if ((data?.summary?.sent_d1 || 0) > 0 || (data?.summary?.sent_d0 || 0) > 0) {
          console.log(`[LEMBRETES] Disparados automaticamente: D-1=${data.summary.sent_d1}, D-0=${data.summary.sent_d0}`);
        }
      }
    } catch (e) {
      console.error("[LEMBRETES] Erro ao verificar lembretes de assinatura:", e.message);
    }
  };

  // Primeira checagem após 15 segundos do bot online, depois a cada 30 minutos
  setTimeout(checkSubscriptionReminders, 15_000);
  setInterval(checkSubscriptionReminders, 30 * 60 * 1000);

  // ── Reprocessamento automático de saques pendentes (caso a gateway tenha ficado em manutenção/instável) ──
  const retryPendingWithdrawals = async () => {
    try {
      const supabaseUrl = process.env.SUPABASE_URL?.replace(/^"|"$/g, "").trim() || "https://iwotvdfxppjwasywrbmw.supabase.co";
      const srk = process.env.SUPABASE_SERVICE_ROLE_KEY?.replace(/^"|"$/g, "").trim();
      if (!srk) return;

      const res = await fetch(`${supabaseUrl}/functions/v1/manage-wallet`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${srk}`,
        },
        body: JSON.stringify({ action: "retry_pending_withdrawals" }),
      });
      if (res.ok) {
        const data = await res.json();
        if ((data?.processed || 0) > 0) {
          console.log(`[AUTO-WITHDRAW] Reprocessamento automático executou ${data.processed} saque(s):`, JSON.stringify(data.results));
        }
      }
    } catch (e) {
      console.error("[AUTO-WITHDRAW] Erro no reprocessamento automático de saques:", e.message);
    }
  };
  setTimeout(retryPendingWithdrawals, 25_000);
  setInterval(retryPendingWithdrawals, 5 * 60 * 1000);

  // ── Limpeza automática de chat agendada (a cada 1 min) ──
  let cleanRunning = false;
  const runDueChannelClears = async () => {
    if (cleanRunning) return;
    cleanRunning = true;
    try {
      const supabaseUrl = process.env.SUPABASE_URL?.replace(/^"|"$/g, "").trim() || "https://iwotvdfxppjwasywrbmw.supabase.co";
      const srk = process.env.SUPABASE_SERVICE_ROLE_KEY?.replace(/^"|"$/g, "").trim();
      if (!srk) return;

      const res = await fetch(`${supabaseUrl}/functions/v1/manage-channel-clean`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${srk}`,
        },
        body: JSON.stringify({ action: "run_due" }),
      });
      if (res.ok) {
        const data = await res.json();
        if ((data?.cleaned || 0) > 0) {
          console.log(`[AUTO-CLEAN] Limpou ${data.cleaned} canal(is):`, JSON.stringify(data.results));
        }
      }
    } catch (e) {
      console.error("[AUTO-CLEAN] Erro na limpeza automática:", e.message);
    } finally {
      cleanRunning = false;
    }
  };
  setTimeout(runDueChannelClears, 20_000);
  setInterval(runDueChannelClears, 60 * 1000);
  });
}

// â”€â”€ SincronizaÃ§Ã£o automÃ¡tica do Dono do Discord por Guild â”€â”€
async function syncGuildOwners() {
  if (!client?.guilds?.cache) return;
  try {
    const { supabase } = require("./supabase");
    const { data: tenants, error } = await supabase
      .from("tenants")
      .select("id, name, discord_guild_id, owner_discord_id, owner_discord_username")
      .not("discord_guild_id", "is", null);

    if (error || !tenants) return;

    for (const tenant of tenants) {
      const guild = client.guilds.cache.get(tenant.discord_guild_id);
      if (!guild) continue;

      try {
        const owner = await guild.fetchOwner().catch(() => null);
        const ownerId = owner?.user?.id || guild.ownerId;
        const ownerUsername = owner?.user?.username || owner?.user?.tag || null;

        // SEGURANÇA: nunca sobrescreve um owner_discord_id já definido com outro usuário.
        // Apenas preenche quando a loja ainda não tinha owner_discord_id registrado,
        // ou atualiza o username caso o próprio dono original tenha mudado de nick.
        if (ownerId) {
          if (!tenant.owner_discord_id) {
            await supabase
              .from("tenants")
              .update({
                owner_discord_id: ownerId,
                owner_discord_username: ownerUsername,
              })
              .eq("id", tenant.id);
            console.log(`[DISCORD-OWNER] Definido dono inicial: ${tenant.name} -> @${ownerUsername} (${ownerId})`);
          } else if (tenant.owner_discord_id === ownerId && ownerUsername && tenant.owner_discord_username !== ownerUsername) {
            await supabase
              .from("tenants")
              .update({
                owner_discord_username: ownerUsername,
              })
              .eq("id", tenant.id);
            console.log(`[DISCORD-OWNER] Username atualizado: ${tenant.name} -> @${ownerUsername}`);
          }
        }
      } catch (err) {
        // ignora erro silenciosamente
      }
    }
  } catch (e) {
    console.error("[DISCORD-OWNER] Erro ao sincronizar donos:", e.message);
  }
}

async function syncGuildProfile(guildId) {
  try {
    const { supabase, applyCdn } = require("./supabase");
    const { data: tenant } = await supabase
      .from("tenants")
      .select("id, name, plan, bot_name, bot_avatar_url, bot_banner_url")
      .eq("discord_guild_id", guildId)
      .maybeSingle();

    const config = await getGlobalBotConfig();
    const globalBannerUrl = config?.global_bot_banner_url;

    let bannerUrl = null;
    if (tenant?.plan === "master" && tenant?.bot_banner_url) {
      bannerUrl = tenant.bot_banner_url;
    } else if (globalBannerUrl) {
      bannerUrl = globalBannerUrl;
    }

    const memberPatch = {};
    if (tenant?.bot_name) {
      memberPatch.nick = tenant.bot_name;
    }

    if (bannerUrl) {
      try {
        const cdnUrl = applyCdn(bannerUrl);
        const res = await fetch(cdnUrl);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const ct = res.headers.get("content-type") || "image/png";
          memberPatch.banner = `data:${ct};base64,${buf.toString("base64")}`;
        }
      } catch (e) {
        console.error(`[BANNER] Erro ao baixar banner para guild ${guildId}:`, e.message);
      }
    }

    if (tenant?.bot_avatar_url) {
      try {
        const cdnUrl = applyCdn(tenant.bot_avatar_url);
        const res = await fetch(cdnUrl);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const ct = res.headers.get("content-type") || "image/png";
          memberPatch.avatar = `data:${ct};base64,${buf.toString("base64")}`;
        }
      } catch (e) {
        console.error(`[AVATAR] Erro ao baixar avatar para guild ${guildId}:`, e.message);
      }
    }

    if (Object.keys(memberPatch).length > 0) {
      const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/@me`, {
        method: "PATCH",
        headers: {
          Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(memberPatch),
      });
      if (res.ok) {
        console.log(`[PROFILE] Perfil de membro sincronizado para guild ${guildId}!`);
      } else {
        const errText = await res.text();
        console.error(`[PROFILE] Falha ao sincronizar perfil para guild ${guildId}:`, res.status, errText);
      }
    }
  } catch (err) {
    console.error(`[PROFILE] Erro ao sincronizar perfil da guild ${guildId}:`, err.message);
  }
}

const recentJoinHandled = new Map();
async function handleMemberJoinUnified(botClient, member) {
  if (!member?.guild?.id || !member?.user?.id) return;
  const dedupKey = `${member.guild.id}:${member.user.id}`;
  const now = Date.now();
  const prev = recentJoinHandled.get(dedupKey);
  if (prev && now - prev < 30_000) return;
  recentJoinHandled.set(dedupKey, now);
  if (recentJoinHandled.size > 500) {
    for (const [k, ts] of recentJoinHandled) {
      if (now - ts > 60_000) recentJoinHandled.delete(k);
    }
  }

  try {
    await memberJoinHandler(botClient, member);
    const tenant = await resolveTenant(member.guild.id);
    if (tenant) await verificationHandler.onMemberJoin(botClient, member, tenant);
  } catch (err) {
    console.error("Erro ao processar novo membro:", err);
  }
  try {
    await protectionHandler.onMemberJoin(botClient, member);
  } catch (err) {
    console.error("Erro na proteção (join):", err);
  }
}

function attachGuildEventHandlers(botClient) {
  // ── Ao entrar em um novo servidor ──
  botClient.on(Events.GuildCreate, async (guild) => {
    console.log(`ðŸ“¥ Bot adicionado em: ${guild.name} (${guild.id})`);
    await syncBotStatus();
    await syncGuildOwners();
    await syncGuildProfile(guild.id);

    try {
      const invites = await guild.invites.fetch();
      const inviteMap = new Map();
      invites.forEach(inv => inviteMap.set(inv.code, { uses: inv.uses || 0, inviter: inv.inviter?.id }));
      botClient.guildInvites.set(guild.id, inviteMap);
    } catch (e) {}
  });

  // ── Interactions (buttons, modals, select menus) ──
  botClient.on(Events.InteractionCreate, async (interaction) => {
    const startedAt = Date.now();
    try {
      await interactionHandler(botClient, interaction);
    } catch (err) {
      console.error("Erro na interação:", err);
      const reply = { content: "❌ Ocorreu um erro ao processar esta ação.", ephemeral: true };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(reply).catch(() => {});
      } else {
        await interaction.reply(reply).catch(() => {});
      }
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed > 2000 && !interaction.replied && !interaction.deferred) {
        console.warn(`[SLOW-INTERACTION] guild=${interaction.guildId} id=${interaction.customId || interaction.commandName} elapsed=${elapsed}ms`);
      }
    }
  });

  // ── Member Join (verificação, boas-vindas, auto-role e proteção) ──
  botClient.on(Events.GuildMemberAdd, async (member) => {
    await handleMemberJoinUnified(botClient, member);
  });

  // ── Member Leave (despedida) ──
  botClient.on(Events.GuildMemberRemove, async (member) => {
    try {
      if (memberJoinHandler.handleMemberLeave) {
        await memberJoinHandler.handleMemberLeave(botClient, member);
      }
    } catch (err) {
      console.error("Erro ao processar saída de membro:", err);
    }
  });

  // ── Invite Tracking ──
  botClient.on(Events.InviteCreate, async (invite) => {
    try {
      await inviteCreateHandler(botClient, invite);
    } catch (err) {}
  });

  botClient.on(Events.InviteDelete, async (invite) => {
    try {
      await inviteDeleteHandler(botClient, invite);
    } catch (err) {}
  });

  // Proteção join agora unificada em handleMemberJoinUnified

  botClient.on(Events.MessageCreate, async (message) => {
    // Fallback para auto-role / boas-vindas quando GuildMembers intent está desativada (>100 servidores sem aprovação)
    if (!botClient.hasGuildMembersIntent && message.guild && message.type === MessageType.UserJoin && message.author?.id) {
      try {
        const joinedMember = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
        if (joinedMember) {
          await handleMemberJoinUnified(botClient, joinedMember);
        }
      } catch (err) {
        console.error("Erro no fallback UserJoin:", err?.message || err);
      }
    } else if (!botClient.hasGuildMembersIntent && message.guild && !message.author?.bot && message.member && memberJoinHandler.ensureAutoRole) {
      void memberJoinHandler.ensureAutoRole(botClient, message.member).catch(() => {});
    }

    try {
      await messageAutomationsHandler.onMessageCreated(botClient, message, resolveTenant);
    } catch (err) {
      console.error("Erro na automação (message):", err?.message || err);
    }

    if (botClient.hasMessageContentIntent === false) return;
    try {
      if (!message.author?.bot && message.guild && /^[!.](?:clear|limpar)(?:\s+\d+)?$/i.test((message.content || "").trim())) {
        const tenant = await resolveTenant(message.guild.id).catch(() => null);
        const { handleMessageClear } = require("./handlers/moderation");
        await handleMessageClear(message, tenant);
        return;
      }
      await protectionHandler.onMessage(botClient, message);
    } catch (err) {
      console.error("Erro na proteção (message):", err);
    }
  });

  // Anti-Mass Ban
  botClient.on(Events.GuildBanAdd, async (ban) => {
    try {
      await protectionHandler.onGuildBanAdd(botClient, ban);
    } catch (err) {
      console.error("Erro na proteção (ban):", err);
    }
  });

  // Anti-Mass Kick (via member remove + audit log)
  botClient.on(Events.GuildMemberRemove, async (member) => {
    try {
      await protectionHandler.onGuildMemberRemove(botClient, member);
    } catch (err) {
      console.error("Erro na proteção (kick):", err);
    }
  });

  // ── Anti-Rogue Nuke Event Trackers ──
  botClient.on(Events.ChannelCreate, async (channel) => {
    try {
      await protectionHandler.onChannelCreate(botClient, channel);
    } catch (err) {
      console.error("Erro na proteção (channel create):", err);
    }
  });

  // Anti-Channel Delete
  botClient.on(Events.ChannelDelete, async (channel) => {
    try {
      await protectionHandler.onChannelDelete(botClient, channel);
    } catch (err) {
      console.error("Erro na proteção (channel delete):", err);
    }
  });

  // Anti-Role Delete
  botClient.on(Events.GuildRoleDelete, async (role) => {
    try {
      await protectionHandler.onRoleDelete(botClient, role);
    } catch (err) {
      console.error("Erro na proteção (role delete):", err);
    }
  });
}

async function startBotWithIntents({ intents, hasGuildMembers, hasMessageContent, usingFallback = false }) {
  usingBaseFallback = usingFallback;

  const botClient = new Client({ intents });
  botClient.tenantCache = tenantCache;
  botClient.resolveTenant = resolveTenant;
  botClient.guildInvites = new Map();
  botClient.hasGuildMembersIntent = Boolean(hasGuildMembers);
  botClient.hasMessageContentIntent = Boolean(hasMessageContent);
  client = botClient;

  attachGatewayLifecycleHandlers(botClient);
  attachGuildEventHandlers(botClient);

  try {
    await botClient.login(process.env.DISCORD_BOT_TOKEN);
  } catch (err) {
    if (client !== botClient) return;
    if (isDisallowedIntentsError(err)) {
      await trigger4014Fallback(botClient, "DISCORD-LOGIN");
      return;
    }
    console.error("❌ Falha ao fazer login:", err?.message || err);
    process.exit(1);
  }
}

async function bootstrap() {
  const token = process.env.DISCORD_BOT_TOKEN;
  const startup = await fetchStartupIntents(token, { intentBits: GatewayIntentBits });
  if (startup.disabledReasons.length > 0) {
    console.warn(`[INTENTS] Ajustando intents de inicialização automaticamente (guilds≈${startup.approximateGuildCount ?? "?"}): ${startup.disabledReasons.join(" | ")}`);
  }
  console.log(`[INTENTS] Inicializando com intents: base=true, GuildMembers=${startup.hasGuildMembers}, MessageContent=${startup.hasMessageContent}`);

  await startBotWithIntents({
    intents: startup.intents,
    hasGuildMembers: startup.hasGuildMembers,
    hasMessageContent: startup.hasMessageContent,
    usingFallback: !startup.hasGuildMembers && !startup.hasMessageContent && !startup.flagsUnknown,
  });
}

bootstrap().catch((err) => {
  console.error("❌ Erro fatal ao inicializar o bot:", err?.message || err);
  process.exit(1);
});
