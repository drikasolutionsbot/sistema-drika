const { supabase, triggerAutomation } = require("../supabase");

const REFRESH_INTERVAL_MS = 30_000;
const TRIGGER_DEDUP_MS = 1_000;

/**
 * Cache de automações `message_created` ativas por tenant_id:
 * Map<tenantId, { channels: Set<string>, wildcard: boolean }>
 */
let messageAutomationIndex = new Map();
let initialized = false;
let refreshTimer = null;
let realtimeChannel = null;
const recentMessageIds = new Map();

function buildIndex(rows) {
  const next = new Map();
  for (const row of rows || []) {
    if (!row?.tenant_id) continue;
    let entry = next.get(row.tenant_id);
    if (!entry) {
      entry = { channels: new Set(), wildcard: false };
      next.set(row.tenant_id, entry);
    }

    const cfgChannelId = row.trigger_config?.channel_id
      ? String(row.trigger_config.channel_id).trim()
      : "";

    if (cfgChannelId) {
      entry.channels.add(cfgChannelId);
      continue;
    }

    const condChannel = Array.isArray(row.conditions)
      ? row.conditions.find((c) => c?.type === "in_channel" && c?.value)
      : null;

    if (condChannel?.value) {
      entry.channels.add(String(condChannel.value).trim());
    } else {
      entry.wildcard = true;
    }
  }
  return next;
}

async function refreshMessageAutomations() {
  try {
    const { data, error } = await supabase
      .from("automations")
      .select("tenant_id, trigger_config, conditions")
      .eq("trigger_type", "message_created")
      .eq("enabled", true);

    if (error) {
      console.error("[MSG-AUTO] Erro ao carregar automações:", error.message);
      return;
    }
    messageAutomationIndex = buildIndex(data);
  } catch (err) {
    console.error("[MSG-AUTO] Exceção ao atualizar cache:", err?.message || err);
  }
}

function initMessageAutomationsWatcher() {
  if (initialized) return;
  initialized = true;

  refreshMessageAutomations();
  refreshTimer = setInterval(refreshMessageAutomations, REFRESH_INTERVAL_MS);
  if (typeof refreshTimer.unref === "function") refreshTimer.unref();

  try {
    realtimeChannel = supabase
      .channel("bot-message-automations-watcher")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "automations" },
        () => {
          refreshMessageAutomations();
        }
      )
      .subscribe();
  } catch (err) {
    console.warn("[MSG-AUTO] Realtime indisponível, mantendo polling 30s:", err?.message || err);
  }
}

function isDuplicateMessage(messageId) {
  const now = Date.now();
  if (recentMessageIds.has(messageId)) return true;
  recentMessageIds.set(messageId, now);
  if (recentMessageIds.size > 500) {
    for (const [id, ts] of recentMessageIds) {
      if (now - ts > TRIGGER_DEDUP_MS * 10) recentMessageIds.delete(id);
    }
  }
  return false;
}

async function onMessageCreated(botClient, message, resolveTenant) {
  if (!message?.guild || !message?.channelId) return;

  // Anti-loop crítico: nunca disparar em mensagens enviadas pelo próprio bot
  if (botClient?.user?.id && message.author?.id === botClient.user.id) return;

  // Se o canal faz parte de uma thread de ticket/checkout ou sistema? Ainda assim só checa se o tenant monitora esse channelId
  const tenant = await resolveTenant(message.guild.id).catch(() => null);
  if (!tenant?.id) return;

  const entry = messageAutomationIndex.get(tenant.id);
  if (!entry) return;
  if (!entry.wildcard && !entry.channels.has(message.channelId)) return;

  if (message.id && isDuplicateMessage(message.id)) return;

  await triggerAutomation(tenant.id, "message_created", {
    trigger_type: "message_created",
    channel_id: message.channelId,
    message_id: message.id || null,
    discord_user_id: message.author?.id || null,
    discord_username: message.author?.username || message.author?.globalName || (message.webhookId ? "Webhook" : "usuário"),
    is_bot: Boolean(message.author?.bot),
    is_webhook: Boolean(message.webhookId),
    member_count: message.guild.memberCount || null,
    message_url: message.url || `https://discord.com/channels/${message.guild.id}/${message.channelId}/${message.id}`,
  });
}

module.exports = {
  initMessageAutomationsWatcher,
  refreshMessageAutomations,
  onMessageCreated,
};
