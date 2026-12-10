const { createClient } = require("@supabase/supabase-js");
require("dotenv").config();

let supabaseUrl = (process.env.SUPABASE_URL || "").replace(/^"|"$/g, '').trim();
if (!supabaseUrl || supabaseUrl.includes("krudxivcuygykoswjbbx")) {
  supabaseUrl = "https://iwotvdfxppjwasywrbmw.supabase.co";
}
const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").replace(/^"|"$/g, '').trim();

console.log(`[bot-externo] Conectando ao Supabase: ${supabaseUrl} (Key presente: ${Boolean(supabaseKey)})`);

const supabase = createClient(supabaseUrl, supabaseKey);

// ── CDN Helper ──
function applyCdn(url) {
  if (!url) return url;
  let newUrl = url
    .replace("krudxivcuygykoswjbbx.supabase.co", "cdn-drika.studyhakify.workers.dev")
    .replace("iwotvdfxppjwasywrbmw.supabase.co", "cdn-drika.studyhakify.workers.dev")
    .trim();
  // Força o Discord a reconhecer a URL como imagem adicionando uma query fake se não tiver extensão
  if (newUrl.startsWith("http") && !newUrl.match(/\.(png|jpg|jpeg|webp|gif)($|\?)/i)) {
    newUrl += (newUrl.includes('?') ? '&' : '?') + 'ext=.png';
  }
  return newUrl;
}

// ── In-Memory Cache ──
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutos (reduz requisições ao Supabase)
const MAX_CACHE_ENTRIES = 2000;

async function withCache(key, fetcher, { cacheNull = true } = {}) {
  const now = Date.now();
  if (cache.has(key)) {
    const cached = cache.get(key);
    if (now - cached.timestamp < CACHE_TTL) {
      return cached.data;
    }
    cache.delete(key);
  }
  const data = await fetcher();
  if (!cacheNull && (data === null || data === undefined)) {
    cache.delete(key);
    return data;
  }
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of cache) {
      if (now - v.timestamp >= CACHE_TTL) cache.delete(k);
    }
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, { data, timestamp: now });
  return data;
}

// ── Tenant ──
async function getTenantByGuild(guildId) {
  if (!guildId) return null;
  const cleanGuildId = String(guildId).trim();
  return withCache(`tenant_guild_${cleanGuildId}`, async () => {
    const { data, error } = await supabase
      .from("tenants")
      .select("*")
      .eq("discord_guild_id", cleanGuildId)
      .maybeSingle();

    if (error) {
      console.error(`[getTenantByGuild] Erro ao buscar guild ${cleanGuildId}:`, error.message);
      return null;
    }
    if (!data) {
      return null;
    }
    return data;
  }, { cacheNull: false });
}

// ── Products ──
async function fetchProductsFromEdge(tenantId) {
  try {
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/manage-products`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ action: "list", tenant_id: tenantId }),
    });

    if (!res.ok) {
      console.error(`[products-fallback] HTTP ${res.status}:`, await res.text());
      return [];
    }

    const data = await res.json();
    if (data?.error) {
      console.error(`[products-fallback] ${data.error}`);
      return [];
    }

    return Array.isArray(data) ? data : [];
  } catch (e) {
    console.error(`[products-fallback] Error for tenant ${tenantId}:`, e.message);
    return [];
  }
}

async function getProducts(tenantId, onlyActive = true) {
  return withCache(`products_${tenantId}_${onlyActive}`, async () => {
    let q = supabase.from("products").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
    if (onlyActive) q = q.eq("active", true);

    const { data, error } = await q;
    if (error) {
      console.error(`[getProducts] Error for tenant ${tenantId}:`, error.message);
    }

    if ((error || !Array.isArray(data) || data.length === 0) && tenantId) {
      const fallback = await fetchProductsFromEdge(tenantId);
      if (fallback.length > 0) {
        return onlyActive ? fallback.filter((p) => p.active) : fallback;
      }
    }

    return data || [];
  });
}

function extractProductIdCandidates(rawProductId) {
  if (!rawProductId) return [];

  const raw = String(rawProductId).trim();
  const candidates = new Set();
  if (raw) candidates.add(raw);

  raw
    .split(/[:|,;\/\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => candidates.add(part));

  const uuidMatches = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi) || [];
  uuidMatches.forEach((id) => candidates.add(id));

  return [...candidates];
}

async function getProductById(productId, tenantId = null) {
  const candidates = extractProductIdCandidates(productId);
  if (!candidates.length) return null;

  for (const candidateId of candidates) {
    let q = supabase.from("products").select("*").eq("id", candidateId);
    if (tenantId) q = q.eq("tenant_id", tenantId);

    const { data, error } = await q.maybeSingle();
    if (error) {
      console.error(`[getProductById] Error for candidate ${candidateId}:`, error.message);
      continue;
    }

    if (data) return data;
  }

  if (tenantId) {
    const fallback = await fetchProductsFromEdge(tenantId);
    const exact = fallback.find((p) => candidates.includes(p.id));
    if (exact) return exact;

    const activeFallback = fallback.filter((p) => p.active);
    if (activeFallback.length === 1) {
      console.warn(`[getProductById] Using single active-product fallback for tenant ${tenantId}`);
      return activeFallback[0];
    }
  }

  return null;
}

async function getProductFields(productId, tenantId) {
  const { data } = await supabase.from("product_fields").select("*").eq("product_id", productId).eq("tenant_id", tenantId).order("sort_order", { ascending: true });
  return data || [];
}

async function getAllProductFields(tenantId) {
  const { data } = await supabase.from("product_fields").select("*").eq("tenant_id", tenantId).order("sort_order", { ascending: true });
  return data || [];
}

// ── Stock ──
async function getAvailableStock(productId, tenantId, fieldId = null, limit = 1) {
  let q = supabase.from("product_stock_items").select("*").eq("tenant_id", tenantId).eq("delivered", false).limit(limit);
  if (fieldId) q = q.eq("field_id", fieldId);
  else q = q.eq("product_id", productId);
  const { data } = await q;
  return data || [];
}

async function countStock(productId, tenantId, fieldId = null) {
  let q = supabase.from("product_stock_items").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("delivered", false);
  if (fieldId) q = q.eq("field_id", fieldId);
  else q = q.eq("product_id", productId);
  const { count } = await q;
  return count || 0;
}

async function deliverStockItems(itemIds, discordUserId) {
  await supabase.from("product_stock_items").update({
    delivered: true, delivered_at: new Date().toISOString(), delivered_to: discordUserId,
  }).in("id", itemIds);
}

// ── Orders ──
async function createOrder(orderData) {
  const { data, error } = await supabase.from("orders").insert(orderData).select().single();
  if (error) throw error;
  return data;
}

async function getOrder(orderId) {
  const { data } = await supabase.from("orders").select("*").eq("id", orderId).single();
  return data;
}

async function updateOrderStatus(orderId, status, extraFields = {}) {
  const { data } = await supabase.from("orders").update({ status, updated_at: new Date().toISOString(), ...extraFields }).eq("id", orderId).select().single();
  return data;
}

// ── Store Config ──
async function getStoreConfig(tenantId) {
  return withCache(`store_config_${tenantId}`, async () => {
    const { data } = await supabase.from("store_configs").select("*").eq("tenant_id", tenantId).single();
    return data;
  });
}

// ── Channel Configs ──
async function getChannelConfig(tenantId, channelKey) {
  return withCache(`channel_config_${tenantId}_${channelKey}`, async () => {
    const { data } = await supabase.from("channel_configs")
      .select("discord_channel_id, embed_config, content")
      .eq("tenant_id", tenantId)
      .eq("channel_key", channelKey)
      .maybeSingle();
    return data || null;
  });
}

// ── Categories ──
async function getCategories(tenantId) {
  return withCache(`categories_${tenantId}`, async () => {
    const { data } = await supabase.from("categories").select("*").eq("tenant_id", tenantId).order("sort_order", { ascending: true });
    return data || [];
  });
}

// ── Coupons ──
async function getCoupon(tenantId, code) {
  const { data } = await supabase.from("coupons").select("*").eq("tenant_id", tenantId).eq("code", code.toUpperCase()).eq("active", true).single();
  if (!data) return null;
  if (data.expires_at && new Date(data.expires_at) < new Date()) return null;
  if (data.max_uses && data.used_count >= data.max_uses) return null;
  return data;
}

async function incrementCouponUsage(couponId, currentCount) {
  await supabase.from("coupons").update({ used_count: currentCount + 1 }).eq("id", couponId);
}

// ── Protection ──
async function getProtectionSettings(tenantId) {
  const { data } = await supabase.from("protection_settings").select("*").eq("tenant_id", tenantId);
  return data || [];
}

async function getProtectionWhitelist(tenantId) {
  const { data } = await supabase.from("protection_whitelist").select("*").eq("tenant_id", tenantId);
  return data || [];
}

async function logProtection(tenantId, moduleKey, action, targetUserId, targetUsername, details = {}) {
  await supabase.from("protection_logs").insert({ tenant_id: tenantId, module_key: moduleKey, action, target_user_id: targetUserId, target_username: targetUsername, details });
}

// ── Tickets ──
async function createTicket(data) {
  const { data: ticket, error } = await supabase.from("tickets").insert(data).select().single();
  if (error) throw error;
  return ticket;
}

async function getOpenTickets(tenantId, discordUserId) {
  const { data } = await supabase.from("tickets").select("id, discord_channel_id").eq("tenant_id", tenantId).eq("discord_user_id", discordUserId).in("status", ["open", "in_progress"]);
  return data || [];
}

async function closeTicket(ticketId, closedBy) {
  await supabase.from("tickets").update({ status: "closed", closed_by: closedBy, closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", ticketId);
}

async function getTicketByChannel(channelId) {
  const { data } = await supabase.from("tickets").select("*").eq("discord_channel_id", channelId).in("status", ["open", "in_progress"]).single();
  return data;
}

async function getTicketById(ticketId) {
  const { data } = await supabase.from("tickets").select("*").eq("id", ticketId).single();
  return data;
}

// ── Split Wallet Helper ──
async function isSplitWalletActive(tenantId = null) {
  try {
    if (tenantId) {
      const { data: tenantRow } = await supabase
        .from("tenants")
        .select("plan, plan_expires_at, use_split_wallet")
        .eq("id", tenantId)
        .maybeSingle();

      if (tenantRow) {
        const now = new Date();
        const GRACE_PERIOD_MS = 2 * 24 * 60 * 60 * 1000;
        const planKey = String(tenantRow.plan || "free").toLowerCase().trim();
        const isPaid = planKey === "pro" || planKey === "master";
        let canUseOwnGateways = false;
        if (isPaid) {
          if (!tenantRow.plan_expires_at) {
            canUseOwnGateways = true;
          } else {
            const expiry = new Date(tenantRow.plan_expires_at);
            const graceEnd = new Date(expiry.getTime() + GRACE_PERIOD_MS);
            canUseOwnGateways = now <= graceEnd;
          }
        }
        if (tenantRow.use_split_wallet) {
          canUseOwnGateways = false;
        }
        if (canUseOwnGateways) {
          return false; // Loja em plano pago usando gateways próprias / PIX estático
        }
      }
    }

    const { data: splitRow } = await supabase
      .from("platform_gateway_settings")
      .select("enabled")
      .eq("gateway_key", "system_split_wallet")
      .maybeSingle();

    return splitRow ? splitRow.enabled : true;
  } catch (err) {
    return true;
  }
}

// ── Payment Providers ──
async function getActivePaymentProvider(tenantId) {
  let canUseOwnGateways = false;
  try {
    // 1. Evaluate tenant plan, 48h grace period & opt-in split choice (same rule as generate-pix / discord-interactions)
    const { data: tenantRow } = await supabase
      .from("tenants")
      .select("plan, plan_expires_at, use_split_wallet")
      .eq("id", tenantId)
      .maybeSingle();

    const now = new Date();
    const GRACE_PERIOD_MS = 2 * 24 * 60 * 60 * 1000; // 48 horas
    const planKey = String(tenantRow?.plan || "free").toLowerCase().trim();
    const isPaid = planKey === "pro" || planKey === "master";

    if (isPaid) {
      if (!tenantRow?.plan_expires_at) {
        canUseOwnGateways = true;
      } else {
        const expiry = new Date(tenantRow.plan_expires_at);
        const graceEnd = new Date(expiry.getTime() + GRACE_PERIOD_MS);
        canUseOwnGateways = now <= graceEnd;
      }
    }

    if (tenantRow?.use_split_wallet) {
      canUseOwnGateways = false;
    }

    if (!canUseOwnGateways) {
      // Split mode is ACTIVE (Free or expired > 48h): Bot operates with central platform gateway
      const { data: lc } = await supabase
        .from("landing_config")
        .select("misticpay_active, misticpay_client_id, misticpay_client_secret, efi_active, efi_client_id, efi_client_secret, efi_cert_pem, efi_key_pem, efi_pix_key, pushinpay_active, pushinpay_api_key, abacatepay_active, abacatepay_api_key")
        .limit(1)
        .maybeSingle();

      if (lc) {
        if (lc.misticpay_active && lc.misticpay_client_id && lc.misticpay_client_secret) {
          return {
            provider_key: "misticpay",
            api_key_encrypted: lc.misticpay_client_id,
            secret_key_encrypted: lc.misticpay_client_secret,
            is_central: true,
            is_split: true,
          };
        }
        if (lc.efi_active && lc.efi_client_id) {
          return {
            provider_key: "efi",
            api_key_encrypted: lc.efi_client_id,
            secret_key_encrypted: lc.efi_client_secret,
            efi_cert_pem: lc.efi_cert_pem,
            efi_key_pem: lc.efi_key_pem,
            efi_pix_key: lc.efi_pix_key,
            is_central: true,
            is_split: true,
          };
        }
        if (lc.pushinpay_active && lc.pushinpay_api_key) {
          return {
            provider_key: "pushinpay",
            api_key_encrypted: lc.pushinpay_api_key,
            is_central: true,
            is_split: true,
          };
        }
        if (lc.abacatepay_active && lc.abacatepay_api_key) {
          return {
            provider_key: "abacatepay",
            api_key_encrypted: lc.abacatepay_api_key,
            is_central: true,
            is_split: true,
          };
        }
      }
      console.warn("[getActivePaymentProvider] Split mode is active but central gateway not found in landing_config");
      return null;
    }
  } catch (err) {
    console.error("Error checking tenant plan/split mode in getActivePaymentProvider:", err);
  }

  // 2. Paid Plan (active/grace): Operate with tenant's own configured gateways (0% fee)
  const { data: gwSettings } = await supabase
    .from("platform_gateway_settings")
    .select("gateway_key, enabled")
    .eq("enabled", false);
  const disabledKeys = new Set((gwSettings || []).filter((g) => g.gateway_key !== "system_split_wallet").map((g) => g.gateway_key));

  const { data } = await supabase
    .from("payment_providers")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("active", true);

  const allowed = (data || []).filter((p) => !disabledKeys.has(p.provider_key));
  const own = allowed.find((p) => p.api_key_encrypted) || null;
  if (own) {
    own.is_central = false;
    own.is_split = false;
  }
  return own;
}

// ── Automations ──
async function triggerAutomation(tenantId, triggerType, triggerData) {
  try {
    const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/execute-automation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      },
      body: JSON.stringify({ tenant_id: tenantId, trigger_type: triggerType, trigger_data: triggerData }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error(`Automation ${triggerType} HTTP ${res.status}:`, errText);
    }
  } catch (e) { console.error(`Automation ${triggerType} failed:`, e.message); }
}

// ── Deliver Order (via edge function) ──
async function deliverOrder(orderId, tenantId) {
  try {
    const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/deliver-order`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      },
      body: JSON.stringify({ order_id: orderId, tenant_id: tenantId }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error(`Deliver order HTTP ${res.status} (${orderId}):`, errText);
    }
  } catch (e) { console.error("Deliver order error:", e.message); }
}

// ── Global Bot Config ──
async function getGlobalBotConfig() {
  const { data } = await supabase.from("landing_config").select("global_bot_status, global_bot_banner_url, global_bot_banner_force_reapply_at").limit(1).single();
  return data;
}

// ── Restock Notifications ──
async function addRestockNotification(tenantId, productId, userId, fieldId = null) {
  const { error } = await supabase.from("restock_notifications").insert({
    tenant_id: tenantId,
    product_id: productId,
    user_id: userId,
    field_id: fieldId
  });
  if (error) console.error("Error adding restock notification:", error.message);
}

module.exports = {
  supabase,
  getTenantByGuild,
  getProducts,
  getProductById,
  getProductFields,
  getAllProductFields,
  getAvailableStock,
  countStock,
  deliverStockItems,
  createOrder,
  getOrder,
  updateOrderStatus,
  getStoreConfig,
  getCategories,
  getCoupon,
  incrementCouponUsage,
  getProtectionSettings,
  getProtectionWhitelist,
  logProtection,
  applyCdn,
  createTicket,
  getOpenTickets,
  closeTicket,
  getTicketByChannel,
  getTicketById,
  getActivePaymentProvider,
  isSplitWalletActive,
  triggerAutomation,
  deliverOrder,
  getGlobalBotConfig,
  addRestockNotification,
  getChannelConfig,
};
