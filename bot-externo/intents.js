const APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS = 1 << 14;
const APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED = 1 << 15;
const APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT = 1 << 18;
const APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED = 1 << 19;

const DEFAULT_INTENT_BITS = Object.freeze({
  Guilds: 1 << 0,
  GuildMembers: 1 << 1,
  GuildInvites: 1 << 6,
  GuildMessages: 1 << 9,
  GuildMessageReactions: 1 << 10,
  MessageContent: 1 << 15,
});

/**
 * Returns the non-privileged intents required for tickets, store, commands, reactions, and invites.
 */
function getBaseNonPrivilegedIntents(intentBits = DEFAULT_INTENT_BITS) {
  return [
    intentBits.Guilds,
    intentBits.GuildMessages,
    intentBits.GuildMessageReactions,
    intentBits.GuildInvites,
  ];
}

function isPrivilegedIntentAllowed({ numericFlags, belowVerificationThreshold, verifiedBit, limitedBit }) {
  if ((numericFlags & verifiedBit) !== 0) return true;
  if ((numericFlags & limitedBit) !== 0 && belowVerificationThreshold) return true;
  return false;
}

/**
 * Resolves which Gateway intents Discord will accept given Application Flags and guild count.
 * Prevents 4014 disconnect loops when privileged intents are disabled or awaiting >=100 guild approval.
 */
function resolveAllowedIntents({
  flags,
  guildCount = null,
  includeMembers = true,
  includeMessageContent = true,
  intentBits = DEFAULT_INTENT_BITS,
} = {}) {
  const intents = getBaseNonPrivilegedIntents(intentBits);
  const disabledReasons = [];

  if (flags === null || flags === undefined || !Number.isFinite(Number(flags))) {
    if (includeMembers) intents.push(intentBits.GuildMembers);
    if (includeMessageContent) intents.push(intentBits.MessageContent);
    return {
      intents,
      hasGuildMembers: Boolean(includeMembers),
      hasMessageContent: Boolean(includeMessageContent),
      disabledReasons,
      flagsUnknown: true,
    };
  }

  const numericFlags = Number(flags);
  const numericGuildCount = typeof guildCount === "number" && Number.isFinite(guildCount)
    ? guildCount
    : null;
  const belowVerificationThreshold = numericGuildCount !== null && numericGuildCount < 100;

  const privilegedChecks = [
    {
      name: "GuildMembers",
      enabled: includeMembers,
      intentBit: intentBits.GuildMembers,
      verifiedBit: APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS,
      limitedBit: APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED,
    },
    {
      name: "MessageContent",
      enabled: includeMessageContent,
      intentBit: intentBits.MessageContent,
      verifiedBit: APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT,
      limitedBit: APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED,
    },
  ];

  let hasGuildMembers = false;
  let hasMessageContent = false;

  for (const check of privilegedChecks) {
    if (!check.enabled) continue;

    const allowed = isPrivilegedIntentAllowed({
      numericFlags,
      belowVerificationThreshold,
      verifiedBit: check.verifiedBit,
      limitedBit: check.limitedBit,
    });

    if (allowed) {
      intents.push(check.intentBit);
      if (check.name === "GuildMembers") hasGuildMembers = true;
      if (check.name === "MessageContent") hasMessageContent = true;
    } else {
      const limitedSet = (numericFlags & check.limitedBit) !== 0;
      const reason = limitedSet
        ? `${check.name} possui apenas flag LIMITED e o bot está em ${numericGuildCount ?? ">=100"} servidores (requer aprovação de intents privilegiadas no Discord Developer Portal)`
        : `${check.name} está desativado nas flags da aplicação Discord`;
      disabledReasons.push(reason);
    }
  }

  return {
    intents,
    hasGuildMembers,
    hasMessageContent,
    disabledReasons,
    flagsUnknown: false,
  };
}

function isDisallowedIntentsError(err) {
  const code = err?.code;
  const message = String(err?.message || "");
  return code === "DisallowedIntents" || code === 4014 || /disallowed intents?/i.test(message);
}

function parseFiniteOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Fetches application flags and approximate guild count from Discord to pick safe startup intents.
 */
async function fetchStartupIntents(botToken, { intentBits = DEFAULT_INTENT_BITS, fetchImpl = fetch } = {}) {
  const unknownFallback = () => ({
    ...resolveAllowedIntents({ flags: null, guildCount: null, intentBits }),
    appFlags: null,
    approximateGuildCount: null,
  });

  if (!botToken) return unknownFallback();

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 5_000) : null;

  try {
    const res = await fetchImpl("https://discord.com/api/v10/oauth2/applications/@me", {
      headers: { Authorization: `Bot ${botToken}` },
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!res.ok) {
      console.warn(`[INTENTS] Não foi possível consultar /oauth2/applications/@me (HTTP ${res.status}). Tentando intents padrão com fallback 4014.`);
      return unknownFallback();
    }

    const app = await res.json();
    const appFlags = parseFiniteOrNull(app?.flags);
    const approximateGuildCount = parseFiniteOrNull(app?.approximate_guild_count);

    return {
      ...resolveAllowedIntents({
        flags: appFlags,
        guildCount: approximateGuildCount,
        intentBits,
      }),
      appFlags,
      approximateGuildCount,
    };
  } catch (err) {
    console.warn(`[INTENTS] Falha ao consultar flags do app Discord (${err?.message || err}). Usando fallback automático em caso de 4014.`);
    return unknownFallback();
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

module.exports = {
  APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS,
  APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED,
  APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT,
  APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED,
  DEFAULT_INTENT_BITS,
  getBaseNonPrivilegedIntents,
  resolveAllowedIntents,
  isDisallowedIntentsError,
  fetchStartupIntents,
};
