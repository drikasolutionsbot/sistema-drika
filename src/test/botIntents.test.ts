import { describe, expect, it } from "vitest";
import botIntents from "../../bot-externo/intents.js";

const {
  APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS,
  APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED,
  APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT,
  APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED,
  DEFAULT_INTENT_BITS,
  getBaseNonPrivilegedIntents,
  resolveAllowedIntents,
  isDisallowedIntentsError,
  fetchStartupIntents,
} = botIntents;

describe("bot-externo gateway intent resolution & 4014 protection", () => {
  it("keeps base non-privileged intents intact for tickets, store, commands, reactions, and invites", () => {
    expect(getBaseNonPrivilegedIntents()).toEqual([
      DEFAULT_INTENT_BITS.Guilds,
      DEFAULT_INTENT_BITS.GuildMessages,
      DEFAULT_INTENT_BITS.GuildMessageReactions,
      DEFAULT_INTENT_BITS.GuildInvites,
    ]);
  });

  it("allows verified privileged intents at 335+ servers", () => {
    const flags = APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS | APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT;
    const result = resolveAllowedIntents({ flags, guildCount: 335 });

    expect(result.hasGuildMembers).toBe(true);
    expect(result.hasMessageContent).toBe(true);
    expect(result.disabledReasons).toEqual([]);
    expect(result.intents).toContain(DEFAULT_INTENT_BITS.GuildMembers);
    expect(result.intents).toContain(DEFAULT_INTENT_BITS.MessageContent);
  });

  it("strips unverified LIMITED privileged intents once bot reaches 100+ servers (335 guilds) to prevent 4014", () => {
    const limitedFlags =
      APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED |
      APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED;

    const underLimit = resolveAllowedIntents({ flags: limitedFlags, guildCount: 80 });
    expect(underLimit.hasGuildMembers).toBe(true);
    expect(underLimit.hasMessageContent).toBe(true);

    const overLimit = resolveAllowedIntents({ flags: limitedFlags, guildCount: 335 });
    expect(overLimit.hasGuildMembers).toBe(false);
    expect(overLimit.hasMessageContent).toBe(false);
    expect(overLimit.intents).toEqual(getBaseNonPrivilegedIntents());
    expect(overLimit.disabledReasons).toHaveLength(2);

    const unknownCountOverLimit = resolveAllowedIntents({ flags: limitedFlags, guildCount: null });
    expect(unknownCountOverLimit.hasGuildMembers).toBe(false);
    expect(unknownCountOverLimit.hasMessageContent).toBe(false);
  });

  it("keeps individually verified intents while stripping only unverified ones at 335 servers", () => {
    const flags =
      APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS | APPLICATION_FLAG_GATEWAY_MESSAGE_CONTENT_LIMITED;
    const result = resolveAllowedIntents({ flags, guildCount: 335 });

    expect(result.hasGuildMembers).toBe(true);
    expect(result.hasMessageContent).toBe(false);
    expect(result.intents).toContain(DEFAULT_INTENT_BITS.GuildMembers);
    expect(result.intents).not.toContain(DEFAULT_INTENT_BITS.MessageContent);
    expect(result.disabledReasons).toHaveLength(1);
  });

  it("falls back safely when Discord application flags cannot be fetched", async () => {
    const failedStartup = await fetchStartupIntents("dummy-token", {
      fetchImpl: (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch,
    });

    expect(failedStartup.flagsUnknown).toBe(true);
    expect(failedStartup.hasGuildMembers).toBe(true);
    expect(failedStartup.hasMessageContent).toBe(true);

    const limitedOverLimitStartup = await fetchStartupIntents("dummy-token", {
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          flags: APPLICATION_FLAG_GATEWAY_GUILD_MEMBERS_LIMITED,
          approximate_guild_count: 335,
        }),
      })) as unknown as typeof fetch,
    });

    expect(limitedOverLimitStartup.flagsUnknown).toBe(false);
    expect(limitedOverLimitStartup.hasGuildMembers).toBe(false);
    expect(limitedOverLimitStartup.hasMessageContent).toBe(false);
    expect(limitedOverLimitStartup.intents).toEqual(getBaseNonPrivilegedIntents());
  });

  it("identifies Discord 4014 / DisallowedIntents errors accurately", () => {
    expect(isDisallowedIntentsError({ code: 4014, message: "Disallowed intent(s)." })).toBe(true);
    expect(isDisallowedIntentsError({ code: "DisallowedIntents", message: "Used disallowed intents" })).toBe(true);
    expect(isDisallowedIntentsError(new Error("Used disallowed intents"))).toBe(true);
    expect(isDisallowedIntentsError(new Error("An invalid token was provided."))).toBe(false);
  });
});
