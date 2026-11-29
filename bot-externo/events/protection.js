const { getProtectionSettings, getProtectionWhitelist, logProtection } = require("../supabase");

// ── Trackers (in-memory, per guild) ──
const joinTracker = new Map();       // guildId -> [timestamps]
const spamTracker = new Map();       // `guild_user` -> [{ts, content}]
const banTracker = new Map();        // `guild_executor` -> [timestamps]
const kickTracker = new Map();       // `guild_executor` -> [timestamps]
const channelDeleteTracker = new Map(); // `guild_executor` -> [timestamps]
const roleDeleteTracker = new Map();    // `guild_executor` -> [timestamps]
const rogueNukeTracker = new Map();     // `guildId` -> [timestamps]

// ── Helpers ──
function getTracker(map, key) {
  if (!map.has(key)) map.set(key, []);
  return map.get(key);
}

function pruneOld(arr, windowMs) {
  const now = Date.now();
  while (arr.length > 0 && now - arr[0] > windowMs) arr.shift();
}

function pruneOldObjects(arr, windowMs) {
  const now = Date.now();
  while (arr.length > 0 && now - arr[0].ts > windowMs) arr.shift();
}

async function isWhitelisted(tenantId, userId, roleIds) {
  try {
    const whitelist = await getProtectionWhitelist(tenantId);
    if (!whitelist || whitelist.length === 0) return false;
    for (const entry of whitelist) {
      if (entry.type === "user" && entry.discord_id === userId) return true;
      if (entry.type === "role" && roleIds.includes(entry.discord_id)) return true;
    }
  } catch {}
  return false;
}

function getMemberRoleIds(member) {
  try {
    return member.roles?.cache?.map(r => r.id) || [];
  } catch { return []; }
}

// ── Actions ──
async function executeAction(action, member, reason, durationMin = 5) {
  if (!member) return;
  try {
    switch (action) {
      case "kick":
        await member.kick(reason);
        break;
      case "ban":
        await member.ban({ reason });
        break;
      case "mute":
      case "timeout":
        await member.timeout((durationMin || 5) * 60 * 1000, reason);
        break;
      case "warn":
        // Send a warning DM
        try { await member.send(`⚠️ **Aviso:** ${reason}`); } catch {}
        break;
      case "remove_roles":
        try {
          const roles = member.roles.cache.filter(r => r.id !== member.guild.id);
          await member.roles.remove(roles, reason);
        } catch {}
        break;
    }
  } catch (e) {
    console.error(`[protection] Action ${action} failed:`, e.message);
  }
}

// ── Rogue Bot / Nuke Tracker ──
async function detectRogueNuke(client, guild) {
  if (!guild) return;
  const windowMs = 10000; // 10 seconds
  const threshold = 5; // 5 channels created/deleted in 10s is definitely a raid script

  const tracker = getTracker(rogueNukeTracker, guild.id);
  
  // If already alerted recently, ignore to prevent spam
  if (tracker.length > 0 && tracker[0] === -1) return;

  tracker.push(Date.now());
  pruneOld(tracker, windowMs);

  if (tracker.length >= threshold) {
    console.log(`🚨 [NUKE DETECTADO] Atividade anormal de canais em ${guild.name}!`);
    // Set flag to avoid spamming the owner
    rogueNukeTracker.set(guild.id, [-1]);

    const message = "🚨 **URGENTE! DESLIGUE SEU BOT NA HETZNER!** 🚨\n\n" +
                    "Possível invasão hacker detectada! Uma atividade anormal de criação/exclusão em massa de canais está ocorrendo no seu servidor **" + guild.name + "**.\n\n" +
                    "Se o problema persistir após desligar a VPS, **SEU TOKEN FOI ROUBADO** (o hacker está rodando do computador dele).\n" +
                    "Vá AGORA nas Configurações do Servidor > Cargos e **TIRE A PERMISSÃO DE ADMINISTRADOR DO BOT** ou **EXPULSE-O** para parar o ataque!\n" +
                    "Depois, resete seu Token no Discord Developer Portal imediatamente!";

    try {
      // Pessoas para notificar
      const targets = [];
      const owner = await guild.fetchOwner().catch(() => null);
      if (owner) targets.push(owner.user);

      // Buscar drikaa04 e lucasdev.br (apenas se GuildMembers intent estiver ativa)
      if (guild.client?.hasGuildMembersIntent !== false) {
        const drika = await guild.members.fetch({ query: "drikaa04", limit: 1 }).catch(() => null);
        if (drika && drika.first()) targets.push(drika.first().user);

        const lucas = await guild.members.fetch({ query: "lucasdev.br", limit: 1 }).catch(() => null);
        if (lucas && lucas.first()) targets.push(lucas.first().user);
      }

      // Remover duplicados (caso o owner seja um deles)
      const uniqueTargets = [...new Map(targets.map(user => [user.id, user])).values()];

      for (const target of uniqueTargets) {
        for (let i = 0; i < 5; i++) {
          await target.send(message).catch(e => console.error(`Failed to DM ${target.username}:`, e.message));
        }
      }
    } catch (e) {
      console.error("[nuke_alert] Falha ao notificar admin/owner:", e.message);
    }
  }
}

// ═══════════════════════════════════════════
//  MEMBER JOIN — Anti-Raid + Anti-Token/Alt
// ═══════════════════════════════════════════
async function onMemberJoin(client, member) {
  const tenant = await client.resolveTenant(member.guild.id);
  if (!tenant) return;

  const settings = await getProtectionSettings(tenant.id);
  const guildId = member.guild.id;

  // ── Anti-Raid ──
  const antiRaid = settings.find(s => s.module_key === "anti_raid" && s.enabled);
  if (antiRaid) {
    const config = antiRaid.config || {};
    const maxJoins = config.join_threshold || 10;
    const timeWindow = (config.join_window || 10) * 1000;
    const action = config.action || "kick";

    const joins = getTracker(joinTracker, guildId);
    joins.push(Date.now());
    pruneOld(joins, timeWindow);

    if (joins.length >= maxJoins) {
      console.log(`🚨 Anti-Raid: ${joins.length} entradas em ${member.guild.name}`);

      if (!(await isWhitelisted(tenant.id, member.id, getMemberRoleIds(member)))) {
        await executeAction(action, member, "Anti-Raid: entrada em massa detectada");
        await logProtection(tenant.id, "anti_raid", action, member.id, member.user.username, {
          joins_in_window: joins.length, action,
        });
      }

      // Lockdown automático
      if (config.auto_lockdown) {
        try {
          const everyoneRole = member.guild.roles.everyone;
          await everyoneRole.setPermissions(everyoneRole.permissions.remove("SendMessages"), "Anti-Raid Lockdown");
          await logProtection(tenant.id, "anti_raid", "lockdown", null, null, { reason: "auto_lockdown" });
        } catch {}
      }
    }
  }

  // ── Anti-Token / Alt Detector ──
  const antiToken = settings.find(s => s.module_key === "anti_token" && s.enabled);
  if (antiToken) {
    const config = antiToken.config || {};
    const minAgeDays = config.min_account_age || 7;
    const noAvatarAction = config.no_avatar_action || "none";

    const accountAge = (Date.now() - member.user.createdTimestamp) / (1000 * 60 * 60 * 24);

    // Conta muito nova
    if (accountAge < minAgeDays) {
      if (!(await isWhitelisted(tenant.id, member.id, getMemberRoleIds(member)))) {
        await executeAction("kick", member, `Anti-Token: conta com ${Math.floor(accountAge)} dias (mínimo: ${minAgeDays})`);
        await logProtection(tenant.id, "anti_token", "kick", member.id, member.user.username, {
          account_age_days: Math.floor(accountAge), min_required: minAgeDays,
        });
        return;
      }
    }

    // Sem avatar
    if (noAvatarAction !== "none" && !member.user.avatar) {
      if (!(await isWhitelisted(tenant.id, member.id, getMemberRoleIds(member)))) {
        await executeAction(noAvatarAction, member, "Anti-Token: conta sem avatar");
        await logProtection(tenant.id, "anti_token", noAvatarAction, member.id, member.user.username, {
          reason: "no_avatar",
        });
      }
    }
  }
}

// ═══════════════════════════════════════════
//  MESSAGE — Anti-Spam, Anti-Link, Anti-Mention, Anti-Caps
// ═══════════════════════════════════════════
async function onMessage(client, message) {
  if (message.author.bot || !message.guild) return;
  if (client?.hasMessageContentIntent === false) return;

  // CRITICAL: Check MessageContent intent FIRST
  const content = message.content;
  if (content === "" || content === null || content === undefined) {
    // Only log once per guild to avoid spam
    const warnKey = `intent_warn_${message.guild.id}`;
    if (!spamTracker.has(warnKey)) {
      console.log(`[protection] ⚠️⚠️⚠️ message.content VAZIO para guild ${message.guild.name} — HABILITE "Message Content Intent" no Discord Developer Portal (https://discord.com/developers/applications) > Bot > Privileged Gateway Intents`);
      spamTracker.set(warnKey, [{ ts: Date.now(), content: "warned" }]);
    }
    if (!content) return; // If truly null/undefined, skip
  }

  const tenant = await client.resolveTenant(message.guild.id);
  if (!tenant) {
    console.log(`[protection] ❌ Tenant não encontrado para guild ${message.guild.id} (${message.guild.name})`);
    return;
  }

  const roleIds = getMemberRoleIds(message.member);
  const whitelisted = await isWhitelisted(tenant.id, message.author.id, roleIds);
  if (whitelisted) {
    console.log(`[protection] ⏭️ Usuário whitelisted: ${message.author.username} (${message.author.id})`);
    return;
  }

  // Check if user has ADMINISTRATOR permission — skip protection for admins
  if (message.member?.permissions?.has?.("Administrator")) {
    console.log(`[protection] ⏭️ Admin ignorado: ${message.author.username}`);
    return;
  }

  const settings = await getProtectionSettings(tenant.id);
  const enabledModules = settings.filter(s => s.enabled).map(s => s.module_key);
  console.log(`[protection] 📋 ${message.guild.name} | Módulos: [${enabledModules.join(', ')}] | Content: "${content.slice(0, 100)}" | User: ${message.author.username} | Roles: [${roleIds.join(',')}]`);

  // ── Anti-Spam ──
  const antiSpam = settings.find(s => s.module_key === "anti_spam" && s.enabled);
  if (antiSpam) {
    const config = antiSpam.config || {};
    const maxMsgs = config.msg_threshold || 5;
    const timeWindow = (config.msg_window || 5) * 1000;
    const action = config.action || "mute";
    const muteDuration = config.mute_duration || 5;
    const deleteMessages = config.delete_messages !== false;
    const duplicateCheck = config.duplicate_check !== false;

    const key = `${message.guild.id}_${message.author.id}`;
    const msgs = getTracker(spamTracker, key);
    msgs.push({ ts: Date.now(), content: message.content });
    pruneOldObjects(msgs, timeWindow);

    let triggered = msgs.length >= maxMsgs;

    // Duplicate check: 3+ identical messages
    if (!triggered && duplicateCheck && msgs.length >= 3) {
      const last3 = msgs.slice(-3);
      if (last3.every(m => m.content === last3[0].content)) triggered = true;
    }

    if (triggered) {
      console.log(`[protection] 🚨 Anti-Spam TRIGGERED: ${message.author.username} (${msgs.length} msgs em ${timeWindow/1000}s)`);
      try {
        if (deleteMessages) {
          try {
            const recent = await message.channel.messages.fetch({ limit: Math.min(msgs.length, 10) });
            const userMsgs = recent.filter(m => m.author.id === message.author.id);
            if (userMsgs.size > 1) await message.channel.bulkDelete(userMsgs).catch(e => console.error("[anti_spam] bulkDelete:", e.message));
          } catch (e) { console.error("[anti_spam] fetch/delete:", e.message); }
        }

        await executeAction(action, message.member, "Anti-Spam", muteDuration);

        await message.channel.send(`⚠️ ${message.author} punido por spam.`)
          .then(m => setTimeout(() => m.delete().catch(() => {}), 5000));

        await logProtection(tenant.id, "anti_spam", action, message.author.id, message.author.username, {
          messages_in_window: msgs.length, action,
        });
        spamTracker.delete(key);
        console.log(`[protection] ✅ Anti-Spam executado: ${action}`);
      } catch (e) { console.error("[anti_spam] Error:", e.message); }
    }
  }

  // ── Anti-Link ──
  const antiLink = settings.find(s => s.module_key === "anti_link" && s.enabled);
  if (antiLink) {
    const config = antiLink.config || {};
    console.log(`[anti_link] Config:`, JSON.stringify(config));
    const blockInvites = config.block_invites !== false;
    const blockExternal = config.block_external_links === true;
    const blockIpLoggers = config.block_ip_loggers !== false;
    const action = config.action || "delete";
    const allowedDomains = Array.isArray(config.allowed_domains) ? config.allowed_domains : 
      (typeof config.allowed_domains === "string" && config.allowed_domains ? config.allowed_domains.split(",").map(d => d.trim()) : []);

    const ipLoggerDomains = ["grabify.link", "iplogger.org", "2no.co", "iplogger.com", "iplogger.ru"];

    let shouldBlock = false;
    let blockReason = "";
    const content = message.content;

    // Discord invites - also catch plain discord.gg/xxx without https
    if (blockInvites && /(discord\.gg|discord\.com\/invite|discordapp\.com\/invite)\//i.test(content)) {
      shouldBlock = true;
      blockReason = "discord_invite";
      console.log(`[anti_link] 🔗 Invite Discord detectado em: "${content.slice(0, 100)}"`);
    }

    // External links
    const urlRegex = /(https?:\/\/[^\s]+)/gi;
    const urls = content.match(urlRegex) || [];

    if (urls.length > 0) {
      for (const url of urls) {
        try {
          const domain = new URL(url).hostname.toLowerCase();
          const isAllowed = allowedDomains.some(d => domain.includes(d.toLowerCase()));
          if (isAllowed) { console.log(`[anti_link] ✅ Domínio permitido: ${domain}`); continue; }

          if (blockIpLoggers && ipLoggerDomains.some(d => domain.includes(d))) {
            shouldBlock = true;
            blockReason = `ip_logger:${domain}`;
            break;
          }

          if (blockExternal && !domain.includes("discord.com") && !domain.includes("discord.gg")) {
            shouldBlock = true;
            blockReason = `external:${domain}`;
            break;
          }
        } catch {
          shouldBlock = true;
          blockReason = "invalid_url";
        }
      }
    }

    if (shouldBlock) {
      console.log(`[anti_link] 🚨 BLOQUEANDO ${message.author.username} | reason=${blockReason} | action=${action}`);
      try {
        // Always try to delete the message
        const deleted = await message.delete().catch(e => { 
          console.error(`[anti_link] ❌ Delete FALHOU: ${e.message} — O bot precisa da permissão "Gerenciar Mensagens"`); 
          return null; 
        });
        console.log(`[anti_link] 🗑️ Deletado: ${deleted ? 'SIM' : 'FALHOU'}`);

        // Execute secondary action (mute, warn, kick)
        if (action === "warn") {
          await message.channel.send(`⚠️ ${message.author}, links não são permitidos aqui.`)
            .then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
          console.log(`[anti_link] ⚠️ Aviso enviado`);
        } else if (action === "mute") {
          await executeAction("mute", message.member, "Anti-Link: link bloqueado", 5);
          await message.channel.send(`🔇 ${message.author} foi silenciado por enviar links.`)
            .then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
          console.log(`[anti_link] 🔇 Mute aplicado`);
        } else if (action === "kick") {
          await executeAction("kick", message.member, "Anti-Link: link bloqueado");
          console.log(`[anti_link] 👢 Kick aplicado`);
        }

        await logProtection(tenant.id, "anti_link", action, message.author.id, message.author.username, {
          content: content.slice(0, 200), reason: blockReason,
        });
        console.log(`[anti_link] ✅ Ação concluída com sucesso`);
      } catch (e) { console.error("[anti_link] ❌ Error geral:", e.message); }
    } else {
      // Log when anti-link is active but message passed
      if (content.includes("discord.gg") || content.includes("http")) {
        console.log(`[anti_link] ℹ️ Mensagem com URL passou filtro: blockInvites=${blockInvites} blockExternal=${blockExternal} | "${content.slice(0, 80)}"`);
      }
    }
  }

  // ── Anti-Mention Spam ──
  const antiMention = settings.find(s => s.module_key === "anti_mention" && s.enabled);
  if (antiMention) {
    const config = antiMention.config || {};
    const maxMentions = config.max_mentions || 5;
    const action = config.action || "mute";
    const deleteMsgFlag = config.delete_message !== false;

    const totalMentions = (message.mentions.users?.size || 0) + (message.mentions.roles?.size || 0);

    if (totalMentions >= maxMentions) {
      console.log(`[protection] 🚨 Anti-Mention TRIGGERED: ${message.author.username} (${totalMentions} menções, limite: ${maxMentions})`);
      try {
        if (deleteMsgFlag) await message.delete().catch(e => console.error("[anti_mention] Delete falhou:", e.message));
        await executeAction(action, message.member, "Anti-Mention Spam", 5);

        await message.channel.send(`⚠️ ${message.author} punido por excesso de menções.`)
          .then(m => setTimeout(() => m.delete().catch(() => {}), 5000));

        await logProtection(tenant.id, "anti_mention", action, message.author.id, message.author.username, {
          mentions: totalMentions, max: maxMentions,
        });
        console.log(`[protection] ✅ Anti-Mention executado: ${action}`);
      } catch (e) { console.error("[anti_mention] Error:", e.message); }
    }
  }

  // ── Anti-Caps Lock ──
  const antiCaps = settings.find(s => s.module_key === "auto_mod_caps" && s.enabled);
  if (antiCaps) {
    const config = antiCaps.config || {};
    const capsPercent = config.caps_percent || 70;
    const minLength = config.min_length || 8;
    const action = config.action || "delete";

    const text = message.content.replace(/[^a-zA-ZÀ-ÿ]/g, "");
    if (text.length >= minLength) {
      const upper = text.replace(/[^A-ZÀ-Ý]/g, "").length;
      const percent = (upper / text.length) * 100;

      if (percent >= capsPercent) {
        try {
          if (action === "delete" || action === "warn") {
            await message.delete().catch(() => {});
            if (action === "warn") {
              await message.channel.send(`⚠️ ${message.author}, evite usar muitas letras maiúsculas.`)
                .then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
            }
          } else if (action === "mute") {
            await message.delete().catch(() => {});
            await executeAction("mute", message.member, "Anti-Caps", 5);
          }

          await logProtection(tenant.id, "auto_mod_caps", action, message.author.id, message.author.username, {
            caps_percent: Math.round(percent), threshold: capsPercent,
          });
        } catch (e) { console.error("[anti_caps] Error:", e.message); }
      }
    }
  }
}

// ═══════════════════════════════════════════
//  AUDIT LOG — Anti-Mass Ban / Kick
// ═══════════════════════════════════════════
async function onGuildBanAdd(client, ban) {
  const tenant = await client.resolveTenant(ban.guild.id);
  if (!tenant) return;

  const settings = await getProtectionSettings(tenant.id);
  const mod = settings.find(s => s.module_key === "anti_massban" && s.enabled);
  if (!mod) return;

  const config = mod.config || {};
  const threshold = config.ban_threshold || 3;
  const window = (config.ban_window || 30) * 1000;
  const action = config.action || "remove_roles";

  try {
    const auditLogs = await ban.guild.fetchAuditLogs({ type: 22, limit: 1 });
    const entry = auditLogs.entries.first();
    if (!entry || entry.executor.bot && entry.executor.id === client.user.id) return;

    const executorId = entry.executor.id;
    if (await isWhitelisted(tenant.id, executorId, [])) return;

    const key = `${ban.guild.id}_${executorId}`;
    const bans = getTracker(banTracker, key);
    bans.push(Date.now());
    pruneOld(bans, window);

    if (bans.length >= threshold) {
      console.log(`🚨 Anti-Mass Ban: ${bans.length} bans por ${entry.executor.username}`);
      const executor = await ban.guild.members.fetch(executorId).catch(() => null);
      if (executor) {
        await executeAction(action, executor, "Anti-Mass Ban: banimentos em massa detectados");
      }

      if (config.restore_banned) {
        try { await ban.guild.bans.remove(ban.user.id, "Anti-Mass Ban: restauração"); } catch {}
      }

      await logProtection(tenant.id, "anti_massban", action, executorId, entry.executor.username, {
        bans_in_window: bans.length, target: ban.user.username,
      });
      banTracker.delete(key);
    }
  } catch (e) {
    console.error("[anti_massban] Error:", e.message);
  }
}

async function onGuildMemberRemove(client, member) {
  const tenant = await client.resolveTenant(member.guild.id);
  if (!tenant) return;

  const settings = await getProtectionSettings(tenant.id);
  const mod = settings.find(s => s.module_key === "anti_masskick" && s.enabled);
  if (!mod) return;

  const config = mod.config || {};
  const threshold = config.kick_threshold || 3;
  const window = (config.kick_window || 30) * 1000;
  const action = config.action || "remove_roles";

  try {
    const auditLogs = await member.guild.fetchAuditLogs({ type: 20, limit: 1 });
    const entry = auditLogs.entries.first();
    if (!entry || Date.now() - entry.createdTimestamp > 5000) return;
    if (entry.target?.id !== member.id) return;
    if (entry.executor.bot && entry.executor.id === client.user.id) return;

    const executorId = entry.executor.id;
    if (await isWhitelisted(tenant.id, executorId, [])) return;

    const key = `${member.guild.id}_${executorId}`;
    const kicks = getTracker(kickTracker, key);
    kicks.push(Date.now());
    pruneOld(kicks, window);

    if (kicks.length >= threshold) {
      console.log(`🚨 Anti-Mass Kick: ${kicks.length} kicks por ${entry.executor.username}`);
      const executor = await member.guild.members.fetch(executorId).catch(() => null);
      if (executor) {
        await executeAction(action, executor, "Anti-Mass Kick: expulsões em massa detectadas");
      }

      await logProtection(tenant.id, "anti_masskick", action, executorId, entry.executor.username, {
        kicks_in_window: kicks.length, target: member.user.username,
      });
      kickTracker.delete(key);
    }
  } catch (e) {
    console.error("[anti_masskick] Error:", e.message);
  }
}

// ═══════════════════════════════════════════
//  AUDIT LOG — Anti-Channel Delete / Anti-Role Delete
// ═══════════════════════════════════════════
async function onChannelCreate(client, channel) {
  if (!channel.guild) return;
  await detectRogueNuke(client, channel.guild);
}

async function onChannelDelete(client, channel) {
  if (!channel.guild) return;
  
  await detectRogueNuke(client, channel.guild);

  const tenant = await client.resolveTenant(channel.guild.id);
  if (!tenant) return;

  const settings = await getProtectionSettings(tenant.id);
  const mod = settings.find(s => s.module_key === "anti_channel_delete" && s.enabled);
  if (!mod) return;

  const config = mod.config || {};
  const threshold = config.delete_threshold || 3;
  const window = (config.delete_window || 30) * 1000;
  const action = config.action || "remove_roles";

  try {
    const auditLogs = await channel.guild.fetchAuditLogs({ type: 12, limit: 1 });
    const entry = auditLogs.entries.first();
    if (!entry || Date.now() - entry.createdTimestamp > 5000) return;
    if (entry.executor.bot && entry.executor.id === client.user.id) return;

    const executorId = entry.executor.id;
    if (await isWhitelisted(tenant.id, executorId, [])) return;

    const key = `${channel.guild.id}_${executorId}`;
    const deletes = getTracker(channelDeleteTracker, key);
    deletes.push(Date.now());
    pruneOld(deletes, window);

    if (deletes.length >= threshold) {
      console.log(`🚨 Anti-Channel Delete: ${deletes.length} canais deletados por ${entry.executor.username}`);
      const executor = await channel.guild.members.fetch(executorId).catch(() => null);
      if (executor) {
        await executeAction(action, executor, "Anti-Nuke: exclusão em massa de canais");
      }

      await logProtection(tenant.id, "anti_channel_delete", action, executorId, entry.executor.username, {
        deletes_in_window: deletes.length, channel_name: channel.name,
      });
      channelDeleteTracker.delete(key);
    }
  } catch (e) {
    console.error("[anti_channel_delete] Error:", e.message);
  }
}

async function onRoleDelete(client, role) {
  if (!role.guild) return;
  const tenant = await client.resolveTenant(role.guild.id);
  if (!tenant) return;

  const settings = await getProtectionSettings(tenant.id);
  const mod = settings.find(s => s.module_key === "anti_role_delete" && s.enabled);
  if (!mod) return;

  const config = mod.config || {};
  const threshold = config.delete_threshold || 3;
  const window = (config.delete_window || 30) * 1000;
  const action = config.action || "remove_roles";

  try {
    const auditLogs = await role.guild.fetchAuditLogs({ type: 32, limit: 1 });
    const entry = auditLogs.entries.first();
    if (!entry || Date.now() - entry.createdTimestamp > 5000) return;
    if (entry.executor.bot && entry.executor.id === client.user.id) return;

    const executorId = entry.executor.id;
    if (await isWhitelisted(tenant.id, executorId, [])) return;

    const key = `${role.guild.id}_${executorId}`;
    const deletes = getTracker(roleDeleteTracker, key);
    deletes.push(Date.now());
    pruneOld(deletes, window);

    if (deletes.length >= threshold) {
      console.log(`🚨 Anti-Role Delete: ${deletes.length} cargos deletados por ${entry.executor.username}`);
      const executor = await role.guild.members.fetch(executorId).catch(() => null);
      if (executor) {
        await executeAction(action, executor, "Anti-Nuke: exclusão em massa de cargos");
      }

      await logProtection(tenant.id, "anti_role_delete", action, executorId, entry.executor.username, {
        deletes_in_window: deletes.length, role_name: role.name,
      });
      roleDeleteTracker.delete(key);
    }
  } catch (e) {
    console.error("[anti_role_delete] Error:", e.message);
  }
}

module.exports = {
  onMemberJoin,
  onMessage,
  onGuildBanAdd,
  onGuildMemberRemove,
  onChannelCreate,
  onChannelDelete,
  onRoleDelete,
};
