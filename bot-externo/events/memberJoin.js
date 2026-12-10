const { EmbedBuilder } = require("discord.js");
const { supabase, getStoreConfig, getChannelConfig, applyCdn } = require("../supabase");
const { sendWithIdentity } = require("../handlers/webhookSender");
const { applyDrikaCover } = require("../drikaTemplate");

// ── Cache for welcome configs (TTL 30s) ──
const welcomeCache = new Map();
const CACHE_TTL = 30_000;
const autoRoleAttemptCache = new Map();
const autoRoleErrorLogCache = new Map();

async function assignAutoRoleIfNeeded(member, tenant, { throttled = false } = {}) {
  if (!member?.guild?.id || !member?.user?.id || !tenant?.id) return;
  const dedupKey = `${member.guild.id}:${member.user.id}`;
  const now = Date.now();
  if (throttled) {
    const lastAttempt = autoRoleAttemptCache.get(dedupKey);
    if (lastAttempt && now - lastAttempt < 10 * 60_000) return;
    autoRoleAttemptCache.set(dedupKey, now);
    if (autoRoleAttemptCache.size > 3000) {
      for (const [k, ts] of autoRoleAttemptCache) {
        if (now - ts > 15 * 60_000) autoRoleAttemptCache.delete(k);
      }
    }
  }

  const welcomeConfig = await getWelcomeConfig(tenant.id);
  if (!welcomeConfig?.auto_role_enabled || !welcomeConfig?.auto_role_id) return;
  if (member.roles?.cache?.has(welcomeConfig.auto_role_id)) return;

  try {
    await member.roles.add(welcomeConfig.auto_role_id);
  } catch (e) {
    console.error(`[welcome] Auto role error (guild=${member.guild.id}, user=${member.user.id}, role=${welcomeConfig.auto_role_id}):`, e.message);
    const errKey = `${member.guild.id}:${welcomeConfig.auto_role_id}`;
    const lastErrAt = autoRoleErrorLogCache.get(errKey);
    if (!lastErrAt || now - lastErrAt > 10 * 60_000) {
      autoRoleErrorLogCache.set(errKey, now);
      try {
        await supabase.from("debug_logs").insert({
          message: `[welcome auto_role error] guild=${member.guild.id} role=${welcomeConfig.auto_role_id}: ${e.message}`,
        });
      } catch (_) {}
    }
  }
}

async function getWelcomeConfig(tenantId) {
  const cached = welcomeCache.get(tenantId);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.data;

  const { data } = await supabase
    .from("welcome_configs")
    .select("*")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  welcomeCache.set(tenantId, { data, ts: Date.now() });
  return data;
}

// ── Replace placeholders ──
function replacePlaceholders(text, member, inviterData = null) {
  if (!text) return text;
  let t = text
    .replace(/\{user\}/gi, `<@${member.user.id}>`)
    .replace(/\{username\}/gi, member.user.username)
    .replace(/\{displayname\}/gi, member.displayName || member.user.username)
    .replace(/\{server\}/gi, member.guild.name)
    .replace(/\{memberCount\}/gi, String(member.guild.memberCount))
    .replace(/\{avatar\}/gi, member.user.displayAvatarURL({ dynamic: true, size: 256 }))
    .replace(/\{user_id\}/gi, member.user.id)
    .replace(/\{guild_id\}/gi, member.guild.id);
    
  if (inviterData) {
    t = t
      .replace(/\{inviter\}/gi, inviterData.inviterId ? `<@${inviterData.inviterId}>` : "Desconhecido")
      .replace(/\{inviter_name\}/gi, inviterData.inviterName || "Desconhecido")
      .replace(/\{invites\}/gi, String(inviterData.totalInvites || 0));
  } else {
    t = t
      .replace(/\{inviter\}/gi, "Ninguém")
      .replace(/\{inviter_name\}/gi, "Desconhecido")
      .replace(/\{invites\}/gi, "0");
  }
  return t;
}



// ── Build embed from config ──
function buildEmbed(embedData, member, tenant, inviterData = null) {
  if (!embedData) return null;

  let fallbackColor = embedData.color || "#FF69B4";
  if (fallbackColor.toUpperCase() === "#2B2D31") fallbackColor = "#FF69B4";
  const color = parseInt(fallbackColor.replace("#", ""), 16);
  const embed = new EmbedBuilder().setColor(color);

  if (embedData.title) embed.setTitle(replacePlaceholders(embedData.title, member, inviterData));
  if (embedData.description) embed.setDescription(replacePlaceholders(embedData.description, member, inviterData));

  // Thumbnail: usa o configurado, ou auto-usa o avatar do membro como fallback
  if (embedData.thumbnail_url) {
    const thumbUrl = applyCdn(replacePlaceholders(embedData.thumbnail_url, member, inviterData));
    if (thumbUrl) embed.setThumbnail(thumbUrl);
  } else if (member?.user) {
    const memberAvatar = member.user.displayAvatarURL({ dynamic: true, size: 256 });
    if (memberAvatar) embed.setThumbnail(memberAvatar);
  }

  if (embedData.image_url) {
    const imgUrl = applyCdn(replacePlaceholders(embedData.image_url, member, inviterData));
    if (imgUrl) embed.setImage(imgUrl);
  }

  if (embedData.footer_text) {
    const footer = { text: replacePlaceholders(embedData.footer_text, member, inviterData) };
    if (embedData.footer_icon_url) footer.iconURL = applyCdn(replacePlaceholders(embedData.footer_icon_url, member, inviterData));
    embed.setFooter(footer);
  }

  if (embedData.timestamp) embed.setTimestamp();

  if (Array.isArray(embedData.fields) && embedData.fields.length > 0) {
    for (const f of embedData.fields) {
      embed.addFields({
        name: replacePlaceholders(f.name, member, inviterData),
        value: replacePlaceholders(f.value, member, inviterData),
        inline: f.inline ?? false,
      });
    }
  }

  // A capa (global ou do master) sempre sobrepõe qualquer image_url do embed config
  applyDrikaCover(embed, tenant);
  
  return embed;
}

// ── Member Join ──
module.exports = async function handleMemberJoin(client, member) {
  const tenant = await client.resolveTenant(member.guild.id);
  if (!tenant) return;

  // Verificação: adicionar cargo ao entrar (se verificação desativada)
  if (!tenant.verify_enabled && tenant.verify_role_id) {
    try {
      await member.roles.add(tenant.verify_role_id);
    } catch {}
  }

  // ── Track Invites ──
  let inviterData = null;
  try {
    let cachedInvites = client.guildInvites.get(member.guild.id);
    if (!cachedInvites) {
      // Fallback: se não estava no cache, cria vazio para não quebrar (embora o ideal seja ter sido populado no Ready)
      cachedInvites = new Map();
      client.guildInvites.set(member.guild.id, cachedInvites);
    }

    if (cachedInvites) {
      const newInvites = await member.guild.invites.fetch().catch(() => null);
      if (newInvites) {
        let usedInvite = null;
        let debugLines = [];
        for (const [code, invite] of newInvites) {
          const cached = cachedInvites.get(code);
          debugLines.push(`Code ${code}: new_uses=${invite.uses}, cached_uses=${cached?.uses}`);
          if (!cached || invite.uses > cached.uses) {
            // Se não estava no cache, mas o uso atual é 0, não foi esse convite (foi criado agora)
            if (!cached && invite.uses === 0) {
              cachedInvites.set(code, { uses: 0, inviter: invite.inviter?.id });
              continue;
            }
            usedInvite = invite;
            cachedInvites.set(code, { uses: invite.uses || 0, inviter: invite.inviter?.id });
            break;
          }
        }
        
        await supabase.from("debug_logs").insert({ message: `MemberJoin ${member.user.id}. newInvites=${newInvites.size}. ` + debugLines.join(" | ") + ` -> usedInvite: ${usedInvite?.code}` });
        if (usedInvite && usedInvite.inviter) {
          const inviterId = usedInvite.inviter.id;
          const inviterName = usedInvite.inviter.username;
          
          // Registra no DB
          await supabase.from("invite_joins").insert({
            tenant_id: tenant.id,
            invited_id: member.user.id,
            inviter_id: inviterId,
            invite_code: usedInvite.code
          });
          
          // Busca ou cria o registro do inviter
          let { data: countData } = await supabase.from("invite_counts").select("*").eq("tenant_id", tenant.id).eq("user_id", inviterId).maybeSingle();
          if (!countData) {
            const { data: newCount } = await supabase.from("invite_counts").insert({ tenant_id: tenant.id, user_id: inviterId, regular: 1 }).select().single();
            countData = newCount;
          } else {
            const { data: updatedCount } = await supabase.from("invite_counts").update({ regular: countData.regular + 1 }).eq("id", countData.id).select().single();
            countData = updatedCount;
          }
          
          if (countData) {
            const total = countData.regular + countData.bonus - countData.left - countData.fake;
            inviterData = {
              inviterId,
              inviterName,
              totalInvites: total
            };
          }
        }
      }
    }
  } catch (e) {
    console.error("[Invite Tracker] Erro ao rastrear convite:", e.message);
    try {
      await supabase.from("debug_logs").insert({ message: `Erro no Invite Tracker: ${e.message}` });
    } catch (_) {}
  }

  // ── Welcome System ──
  const welcomeConfig = await getWelcomeConfig(tenant.id) || {};

  // 1. Auto Role
  await assignAutoRoleIfNeeded(member, tenant, { throttled: false });

  // ── Log de Entrada (channel_configs: member_join) ──
  try {
    const joinConf = await getChannelConfig(tenant.id, "member_join");
    if (joinConf && joinConf.discord_channel_id) {
      const joinChannel = await member.guild.channels.fetch(joinConf.discord_channel_id).catch(() => null);
      if (joinChannel) {
        const payload = {};
        
        if (joinConf.embed_config) {
          const embed = buildEmbed(joinConf.embed_config, member, tenant, inviterData);
          if (embed) payload.embeds = [embed];
        } else {
          const joinEmbed = new EmbedBuilder()
            .setColor("#3ba55c")
            .setAuthor({ name: "Membro Entrou", iconURL: member.user.displayAvatarURL() || undefined })
            .setDescription(`**${member.user.username}** (\`${member.user.id}\`) entrou no servidor.${inviterData ? `\\n\\nConvidado por: <@${inviterData.inviterId}> (${inviterData.totalInvites} convites)` : ""}`)
            .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }) || null)
            .addFields({ name: "Conta criada em", value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>` })
            .setTimestamp();
          
          applyDrikaCover(joinEmbed, tenant);
          payload.embeds = [joinEmbed];
        }

        const contentStr = joinConf.content ? replacePlaceholders(joinConf.content, member, inviterData) : "";
        if (contentStr) payload.content = contentStr;

        if (payload.content || payload.embeds) {
          await joinChannel.send(payload);
        }
      }
    }
  } catch (e) {
    console.error(`[memberJoin] Log error:`, e.message);
    try {
      await supabase.from("debug_logs").insert({ message: `[member_join log error] ${e.message}` });
    } catch (_) {}
  }

  // 2. Channel Welcome Message
  try {
    const welcomeConf = await getChannelConfig(tenant.id, "welcome");
    const targetChannelId = (welcomeConf && welcomeConf.discord_channel_id) || (welcomeConfig.channel_enabled ? welcomeConfig.channel_id : null);
    if (targetChannelId) {
      const channel = await member.guild.channels.fetch(targetChannelId).catch(()=>null);
      if (channel) {
        const finalEmbedData = (welcomeConf && welcomeConf.embed_config) ? welcomeConf.embed_config : welcomeConfig.embed_data;
        const finalContentText = (welcomeConf && welcomeConf.content !== undefined && welcomeConf.content !== null) ? welcomeConf.content : welcomeConfig.content;
        
        let embed = buildEmbed(finalEmbedData, member, tenant, inviterData);
        
        // Fallback: se não há embed configurado, cria um embed padrão completo
        // (igual ao log de entrada padrão, mas com cor de boas-vindas)
        if (!embed) {
          const memberAvatar = member.user.displayAvatarURL({ dynamic: true, size: 256 });
          embed = new EmbedBuilder()
            .setColor("#FF69B4")
            .setAuthor({ name: `Bem-vindo(a) ao ${member.guild.name}!`, iconURL: memberAvatar || undefined })
            .setDescription(`Olá <@${member.user.id}>, seja bem-vindo(a) ao **${member.guild.name}**! 🥳\n\nVocê é nosso membro **#${member.guild.memberCount}**.${inviterData ? `\\n\\nConvidado por: <@${inviterData.inviterId}> (${inviterData.totalInvites} convites)` : ""} Aproveite sua estadia!`)
            .addFields(
              { name: "👤 Usuário", value: `<@${member.user.id}>`, inline: true },
              { name: "📋 Membro", value: `#${member.guild.memberCount}`, inline: true },
              { name: "📅 Conta criada", value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`, inline: true }
            )
            .setTimestamp();
          if (memberAvatar) embed.setThumbnail(memberAvatar);
          applyDrikaCover(embed, tenant);
        }

        const content = replacePlaceholders(finalContentText || "", member, inviterData);

        const payload = {};
        if (content) payload.content = content;
        if (embed) payload.embeds = [embed];

        if (payload.content || payload.embeds) {
          await channel.send(payload);
        }
      }
    }
  } catch (e) {
    console.error(`[welcome] Channel message error:`, e.message);
    try {
      await supabase.from("debug_logs").insert({ message: `[welcome channel error] ${e.message}` });
    } catch (_) {}
  }

  // 3. DM Welcome Message
  if (welcomeConfig.dm_enabled) {
    try {
      const embed = buildEmbed(welcomeConfig.dm_embed_data, member, tenant, inviterData);
      const content = replacePlaceholders(welcomeConfig.dm_content || "", member, inviterData);

      const payload = {};
      if (content) payload.content = content;
      if (embed) payload.embeds = [embed];

      if (payload.content || payload.embeds) {
        await member.send(payload).catch(() => {
          // DMs may be disabled
        });
      }
    } catch (e) {
      // Silently fail for DMs
    }
  }
};

// ── Member Leave (Goodbye) ──
module.exports.handleMemberLeave = async function handleMemberLeave(client, member) {
  const tenant = await client.resolveTenant(member.guild.id);
  if (!tenant) return;

  // Track Invite Leave
  try {
    const { data: joinRecord } = await supabase.from("invite_joins").select("inviter_id").eq("tenant_id", tenant.id).eq("invited_id", member.user.id).maybeSingle();
    if (joinRecord && joinRecord.inviter_id) {
      const inviterId = joinRecord.inviter_id;
      const { data: countData } = await supabase.from("invite_counts").select("id, left").eq("tenant_id", tenant.id).eq("user_id", inviterId).maybeSingle();
      if (countData) {
        await supabase.from("invite_counts").update({ left: countData.left + 1 }).eq("id", countData.id);
      }
      await supabase.from("invite_joins").delete().eq("tenant_id", tenant.id).eq("invited_id", member.user.id);
    }
  } catch (e) {
    console.error("[Invite Tracker] Erro ao registrar saída:", e.message);
  }

  // ── Log de Saída (channel_configs: member_leave) ──
  try {
    const leaveConf = await getChannelConfig(tenant.id, "member_leave");
    if (leaveConf && leaveConf.discord_channel_id) {
      const leaveChannel = await member.guild.channels.fetch(leaveConf.discord_channel_id).catch(() => null);
      if (leaveChannel) {
        const payload = {};
        
        if (leaveConf.embed_config) {
          const embed = buildEmbed(leaveConf.embed_config, member, tenant);
          if (embed) payload.embeds = [embed];
        } else {
          const leaveEmbed = new EmbedBuilder()
            .setColor("#ed4245")
            .setAuthor({ name: "Membro Saiu", iconURL: member.user.displayAvatarURL() || undefined })
            .setDescription(`**${member.user.username}** (\`${member.user.id}\`) saiu do servidor.`)
            .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }) || null)
            .addFields({ name: "Entrou em", value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : "Desconhecido" })
            .setTimestamp();
          
          applyDrikaCover(leaveEmbed, tenant);
          payload.embeds = [leaveEmbed];
        }

        const contentStr = leaveConf.content ? replacePlaceholders(leaveConf.content, member) : "";
        if (contentStr) payload.content = contentStr;

        if (payload.content || payload.embeds) {
          await leaveChannel.send(payload);
        }
      }
    }
  } catch (e) {
    console.error(`[memberLeave] Log error:`, e.message);
  }

  const welcomeConfig = await getWelcomeConfig(tenant.id) || {};
  const goodbyeChannelId = welcomeConfig.goodbye_enabled ? welcomeConfig.goodbye_channel_id : null;
  if (!goodbyeChannelId) return;

  try {
    const channel = await member.guild.channels.fetch(goodbyeChannelId).catch(()=>null);
    if (!channel) return;

    const embed = buildEmbed(welcomeConfig.goodbye_embed_data, member, tenant);
    const content = replacePlaceholders(welcomeConfig.goodbye_content || "", member);

    const payload = {};
    if (content) payload.content = content;
    if (embed) payload.embeds = [embed];

    if (payload.content || payload.embeds) {
      await channel.send(payload);
    }
  } catch (e) {
    console.error(`[goodbye] Message error:`, e.message);
  }
};

module.exports.ensureAutoRole = async function ensureAutoRole(client, member, tenant = null) {
  if (!member?.guild?.id || !member?.user?.id || member.user.bot) return;
  const resolvedTenant = tenant || await client.resolveTenant(member.guild.id).catch(() => null);
  if (!resolvedTenant) return;
  await assignAutoRoleIfNeeded(member, resolvedTenant, { throttled: true });
};
