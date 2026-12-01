const { WebhookClient } = require("discord.js");
const { applyCdn } = require("../supabase");
const { IS_COMPONENTS_V2_FLAG, normalizeComponents } = require("./v2Containers");

const DISCORD_API = "https://discord.com/api/v10";

// Cache de webhooks por canal-base (canal pai quando for tópico)
const webhookCache = new Map();

function resolveWebhookChannel(channel) {
  return channel?.isThread?.() ? channel.parent : channel;
}

async function resolveChannelWebhooks(channel) {
  const webhookChannel = resolveWebhookChannel(channel);

  if (typeof webhookChannel?.fetchWebhooks === "function") {
    return webhookChannel.fetchWebhooks();
  }

  return null;
}

function resolveBotToken(client) {
  return (
    process.env.DISCORD_BOT_TOKEN?.replace(/^"|"$/g, "").trim() ||
    client?.token ||
    null
  );
}

/**
 * Resolve o avatar URL para o webhook.
 * Prioridade: bot_avatar_url do tenant → avatar real do bot Discord → omite (undefined)
 * NUNCA passa null — o Discord rejeita avatarURL: null e derruba o webhook.
 */
function resolveBotAvatarURL(tenant, client) {
  const tenantAvatar = applyCdn(tenant?.bot_avatar_url);
  if (tenantAvatar) return tenantAvatar;

  // Fallback: avatar real do bot no Discord
  const botDiscordAvatar = client?.user?.displayAvatarURL?.({ extension: "png", size: 256 });
  if (botDiscordAvatar) return botDiscordAvatar;

  // Não passa avatarURL se não tiver nenhum — Discord usa o default do webhook
  return undefined;
}

function isV2Options(options) {
  const flags = Number(options?.flags || 0);
  return (flags & IS_COMPONENTS_V2_FLAG) !== 0;
}

function buildMultipartBody(payloadJson, files) {
  const boundary = `----DrikaV2Boundary${Date.now()}${Math.random().toString(16).slice(2)}`;
  const normalizedFiles = [];
  const attachmentsMeta = [];

  files.forEach((file, idx) => {
    const rawData = file?.attachment ?? file?.buffer ?? file?.data ?? file;
    const buf = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData);
    const filename = String(file?.name || file?.filename || `file-${idx}.png`).replace(/["\r\n]/g, "_");
    const contentType = filename.toLowerCase().endsWith(".png")
      ? "image/png"
      : filename.toLowerCase().endsWith(".txt")
      ? "text/plain; charset=utf-8"
      : "application/octet-stream";

    normalizedFiles.push({ idx, buf, filename, contentType });
    attachmentsMeta.push({
      id: idx,
      filename,
      ...(file?.description ? { description: String(file.description) } : {}),
    });
  });

  const finalPayload = {
    ...payloadJson,
    attachments: attachmentsMeta,
  };

  const parts = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="payload_json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(finalPayload)}\r\n`,
      "utf-8"
    ),
  ];

  for (const f of normalizedFiles) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files[${f.idx}]"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        "utf-8"
      )
    );
    parts.push(f.buf);
    parts.push(Buffer.from("\r\n", "utf-8"));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`, "utf-8"));

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  };
}

function buildRestMessagePayload(options, { isEdit = false, webhookExtra = null } = {}) {
  const payload = {
    flags: Number(options?.flags || IS_COMPONENTS_V2_FLAG),
    components: normalizeComponents(options?.components),
  };

  if (isEdit) {
    payload.content = null;
    payload.embeds = [];
  }

  if (options?.allowedMentions || options?.allowed_mentions) {
    payload.allowed_mentions = options.allowed_mentions || options.allowedMentions;
  }

  if (webhookExtra && !isEdit) {
    if (webhookExtra.username) payload.username = webhookExtra.username;
    if (webhookExtra.avatarURL) payload.avatar_url = webhookExtra.avatarURL;
  }

  return payload;
}

async function executeDiscordRest(url, method, payload, { botToken = null, files = [] } = {}) {
  const headers = {};
  if (botToken) headers.Authorization = `Bot ${botToken}`;

  let body;
  if (Array.isArray(files) && files.length > 0) {
    const mp = buildMultipartBody(payload, files);
    headers["Content-Type"] = mp.contentType;
    body = mp.body;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(payload);
  }

  const res = await fetch(url, { method, headers, body });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Discord REST ${method} ${res.status}: ${errText.slice(0, 300)}`);
  }

  const text = await res.text().catch(() => "");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function buildEditableMessageHandle(msgJson, editFn) {
  if (!msgJson || typeof msgJson !== "object") return msgJson;
  return {
    ...msgJson,
    edit: editFn,
  };
}

async function sendV2ViaWebhook(webhook, channel, options, webhookExtra) {
  const params = new URLSearchParams({ wait: "true", with_components: "true" });
  if (channel?.isThread?.()) params.set("thread_id", channel.id);

  const url = `${DISCORD_API}/webhooks/${webhook.id}/${webhook.token}?${params.toString()}`;
  const payload = buildRestMessagePayload(options, { isEdit: false, webhookExtra });
  const msg = await executeDiscordRest(url, "POST", payload, { files: options?.files || [] });
  return buildEditableMessageHandle(msg, (nextOpts) => editV2ViaWebhook(webhook, channel, msg.id, nextOpts));
}

async function editV2ViaWebhook(webhook, channel, messageId, options) {
  const params = new URLSearchParams({ with_components: "true" });
  if (channel?.isThread?.()) params.set("thread_id", channel.id);

  const url = `${DISCORD_API}/webhooks/${webhook.id}/${webhook.token}/messages/${messageId}?${params.toString()}`;
  const payload = buildRestMessagePayload(options, { isEdit: true });
  const msg = await executeDiscordRest(url, "PATCH", payload, { files: options?.files || [] });
  return buildEditableMessageHandle(msg, (nextOpts) => editV2ViaWebhook(webhook, channel, messageId, nextOpts));
}

async function sendV2ViaChannel(channel, options) {
  const botToken = resolveBotToken(channel?.client);
  if (!botToken) throw new Error("DISCORD_BOT_TOKEN não disponível para envio Components V2");

  const url = `${DISCORD_API}/channels/${channel.id}/messages`;
  const payload = buildRestMessagePayload(options, { isEdit: false });
  const msg = await executeDiscordRest(url, "POST", payload, { botToken, files: options?.files || [] });
  return buildEditableMessageHandle(msg, (nextOpts) => editV2ViaChannel(channel, msg.id, nextOpts));
}

async function editV2ViaChannel(channel, messageId, options) {
  const botToken = resolveBotToken(channel?.client);
  if (!botToken) throw new Error("DISCORD_BOT_TOKEN não disponível para edição Components V2");

  const url = `${DISCORD_API}/channels/${channel.id}/messages/${messageId}`;
  const payload = buildRestMessagePayload(options, { isEdit: true });
  const msg = await executeDiscordRest(url, "PATCH", payload, { botToken, files: options?.files || [] });
  return buildEditableMessageHandle(msg, (nextOpts) => editV2ViaChannel(channel, messageId, nextOpts));
}

/**
 * Responde ou edita uma interação usando Discord REST v10 (`with_components=true`),
 * garantindo compatibilidade com Components V2 em qualquer versão do discord.js.
 */
async function sendInteractionV2(interaction, mode, options, { ephemeral = true } = {}) {
  const botToken = resolveBotToken(interaction?.client);
  const v2Flag = Number(options?.flags || IS_COMPONENTS_V2_FLAG);
  const finalFlags = ephemeral ? (v2Flag | 64) : v2Flag;
  const normalizedOpts = { ...options, flags: finalFlags };

  if (mode === "reply" || mode === "update") {
    const callbackType = mode === "update" ? 7 : 4;
    const data = buildRestMessagePayload(normalizedOpts, { isEdit: mode === "update" });
    const url = `${DISCORD_API}/interactions/${interaction.id}/${interaction.token}/callback?with_components=true`;
    return executeDiscordRest(url, "POST", { type: callbackType, data }, { botToken });
  }

  if (mode === "editReply") {
    const url = `${DISCORD_API}/webhooks/${interaction.applicationId}/${interaction.token}/messages/@original?with_components=true`;
    const payload = buildRestMessagePayload(normalizedOpts, { isEdit: true });
    return executeDiscordRest(url, "PATCH", payload, { botToken, files: options?.files || [] });
  }

  if (mode === "followUp") {
    const url = `${DISCORD_API}/webhooks/${interaction.applicationId}/${interaction.token}?wait=true&with_components=true`;
    const payload = buildRestMessagePayload(normalizedOpts, { isEdit: false });
    return executeDiscordRest(url, "POST", payload, { botToken, files: options?.files || [] });
  }

  throw new Error(`Modo de interação desconhecido: ${mode}`);
}

/**
 * Envia uma DM com Components V2 para um usuário via Discord REST API v10.
 */
async function sendDmV2(client, userId, options) {
  const botToken = resolveBotToken(client);
  if (!botToken) throw new Error("DISCORD_BOT_TOKEN não disponível para envio de DM");

  const dmChannel = await executeDiscordRest(
    `${DISCORD_API}/users/@me/channels`,
    "POST",
    { recipient_id: userId },
    { botToken }
  );

  if (!dmChannel?.id) throw new Error("Não foi possível abrir canal DM");

  const payload = buildRestMessagePayload(options, { isEdit: false });
  return executeDiscordRest(
    `${DISCORD_API}/channels/${dmChannel.id}/messages`,
    "POST",
    payload,
    { botToken, files: options?.files || [] }
  );
}

/**
 * Envia mensagem via webhook com nome/avatar customizado do tenant
 * Fallback: envia via Bot API se webhook falhar
 */
async function sendWithIdentity(channel, tenant, options) {
  const botName = tenant?.bot_name || tenant?.name || "Drika Bot";
  const botAvatarURL = resolveBotAvatarURL(tenant, channel?.client);
  const webhookChannel = resolveWebhookChannel(channel);
  const isThreadTarget = channel?.isThread?.();
  const cacheKey = webhookChannel?.id || channel?.id;
  const v2Mode = isV2Options(options);

  // Monta payload base: omite avatarURL se undefined para evitar rejeição do Discord
  const webhookExtra = { username: botName };
  if (botAvatarURL) webhookExtra.avatarURL = botAvatarURL;
  if (isThreadTarget) webhookExtra.threadId = channel.id;

  const dispatchWebhook = async (webhook) => {
    if (v2Mode) {
      return sendV2ViaWebhook(webhook, channel, options, webhookExtra);
    }
    return webhook.send({ ...options, ...webhookExtra });
  };

  try {
    let webhook = webhookCache.get(cacheKey);

    if (!webhook) {
      const webhooks = await resolveChannelWebhooks(channel).catch(() => null);
      const botUserId = channel.client.user?.id;
      const existing = webhooks?.find(
        (w) => w.name === "Drika Webhook" && w.token && (!botUserId || w.owner?.id === botUserId)
      );

      if (existing) {
        webhook = new WebhookClient({ id: existing.id, token: existing.token });
      } else {
        const created = await webhookChannel.createWebhook({ name: "Drika Webhook" });
        webhook = new WebhookClient({ id: created.id, token: created.token });
      }

      webhookCache.set(cacheKey, webhook);
    }

    return await dispatchWebhook(webhook);
  } catch (err) {
    webhookCache.delete(cacheKey);
    console.error(`[webhookSender] Webhook falhou (${err.message}), tentando recriar...`);

    // Segunda tentativa: recriar o webhook do zero
    try {
      const webhooks2 = await resolveChannelWebhooks(channel).catch(() => null);
      const botUserId2 = channel.client.user?.id;
      // Remove webhooks antigos do Drika para evitar conflito
      if (webhooks2) {
        for (const w of webhooks2.values()) {
          if (w.name === "Drika Webhook" && w.token && (!botUserId2 || w.owner?.id === botUserId2)) {
            await w.delete("Recriando webhook corrompido").catch(() => {});
          }
        }
      }
      const created2 = await webhookChannel.createWebhook({ name: "Drika Webhook" });
      const webhook2 = new WebhookClient({ id: created2.id, token: created2.token });
      webhookCache.set(cacheKey, webhook2);
      return await dispatchWebhook(webhook2);
    } catch (err2) {
      console.error(`[webhookSender] Segunda tentativa falhou (${err2.message}), usando channel.send sem identidade`);
      if (v2Mode) {
        return sendV2ViaChannel(channel, options);
      }
      return channel.send(options);
    }
  }
}

async function editWithIdentity(channel, messageId, options) {
  const webhookChannel = resolveWebhookChannel(channel);
  const cacheKey = webhookChannel?.id || channel?.id;
  const isThreadTarget = channel?.isThread?.();
  const v2Mode = isV2Options(options);

  try {
    const webhook = webhookCache.get(cacheKey);
    if (webhook) {
      if (v2Mode) {
        return await editV2ViaWebhook(webhook, channel, messageId, options);
      }
      return await webhook.editMessage(messageId, {
        ...options,
        ...(isThreadTarget ? { threadId: channel.id } : {}),
      });
    }
  } catch (err) {
    console.error("Webhook edit failed:", err.message);
  }

  // Fallback if it was a normal message sent by the bot
  try {
    if (v2Mode) {
      return await editV2ViaChannel(channel, messageId, options);
    }
    const msg = await channel.messages.fetch(messageId);
    if (msg && msg.edit) return await msg.edit(options);
  } catch (e) {}
  return null;
}

module.exports = {
  sendWithIdentity,
  editWithIdentity,
  sendInteractionV2,
  sendDmV2,
  sendV2ViaChannel,
  editV2ViaChannel,
};
