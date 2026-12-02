import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tr, trf, normLang } from "../_shared/i18n.ts";
import { formatCdnUrl } from "../_shared/utils.ts";
import {
  ensureWhiteButtonEmojis,
  resolveFeedbackChannelId,
  buildFeedbackLinkButton,
} from "../_shared/discord-emojis.ts";
import { buildStatusCardPayload } from "../_shared/v2-containers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const DISCORD_API = "https://discord.com/api/v10";

const SUPPORTED_CURRENCIES = new Set(["BRL", "USD", "EUR"]);
const CURRENCY_LOCALES: Record<string, string> = { BRL: "pt-BR", USD: "en-US", EUR: "de-DE" };

const normalizeCurrency = (currency?: string | null) => {
  const cur = String(currency || "BRL").trim().toUpperCase();
  return SUPPORTED_CURRENCIES.has(cur) ? cur : "BRL";
};

const formatMoney = (cents: number, currency: string | null = "BRL") => {
  const cur = normalizeCurrency(currency);
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALES[cur] || "en-US", { style: "currency", currency: cur }).format((cents || 0) / 100);
  } catch {
    return `${cur} ${((cents || 0) / 100).toFixed(2)}`;
  }
};


async function authorizeDeliveryCaller(
  req: Request,
  supabase: any,
  supabaseUrl: string,
  serviceRoleKey: string,
  tenantId: string,
  bodyToken?: string | null
): Promise<boolean> {
  const authHeader = req.headers.get("Authorization") || req.headers.get("authorization") || "";
  const apiKeyHeader = req.headers.get("apikey") || "";
  const rawToken = (authHeader.replace(/^Bearer\s+/i, "") || apiKeyHeader).trim();

  // 1. Internal service_role calls (edge functions, webhooks, polling)
  if (serviceRoleKey && (rawToken === serviceRoleKey || apiKeyHeader === serviceRoleKey)) {
    return true;
  }

  // 1b. Accept alternate project secret keys (e.g. sb_secret_... vs legacy service_role JWT)
  const candidateSecret = rawToken || apiKeyHeader;
  if (candidateSecret && (candidateSecret.startsWith("sb_secret_") || candidateSecret.includes("."))) {
    try {
      const adminCheck = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1`, {
        headers: { apikey: candidateSecret, Authorization: `Bearer ${candidateSecret}` },
      });
      if (adminCheck.ok) return true;
    } catch {}
  }

  // 2. Dashboard login via store access token
  if (bodyToken && typeof bodyToken === "string" && bodyToken.trim()) {
    const { data: tokenRow } = await supabase
      .from("access_tokens")
      .select("id")
      .eq("token", bodyToken.trim())
      .eq("tenant_id", tenantId)
      .eq("revoked", false)
      .maybeSingle();
    if (tokenRow) return true;
  }

  // 3. Authenticated Supabase user JWT (super_admin or tenant owner/admin)
  if (rawToken && rawToken.includes(".")) {
    const { data: { user }, error } = await supabase.auth.getUser(rawToken);
    if (!error && user) {
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("role, tenant_id")
        .eq("user_id", user.id);

      const isAllowed = (roleRows || []).some((r: any) =>
        r.role === "super_admin" ||
        (r.tenant_id === tenantId && (r.role === "owner" || r.role === "admin"))
      );
      if (isAllowed) return true;

      const { data: ownedTenant } = await supabase
        .from("tenants")
        .select("id")
        .eq("id", tenantId)
        .eq("owner_id", user.id)
        .maybeSingle();
      if (ownedTenant) return true;
    }
  }

  return false;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  let claimedOrderId: string | null = null;
  let claimedTenantId: string | null = null;
  let stockConsumed = false;

  try {
    const { order_id, tenant_id: requestedTenantId, access_token } = await req.json();
    if (!order_id) throw new Error("Missing order_id");

    // 1. Resolve order tenant_id first (allows callers passing only order_id while enforcing strict auth)
    const { data: existingOrder, error: existingErr } = await supabase
      .from("orders")
      .select("id, tenant_id, status")
      .eq("id", order_id)
      .maybeSingle();

    if (existingErr || !existingOrder) throw new Error("Order not found");
    const tenant_id = requestedTenantId || existingOrder.tenant_id;
    if (requestedTenantId && existingOrder.tenant_id !== requestedTenantId) {
      throw new Error("Order not found");
    }

    const authorized = await authorizeDeliveryCaller(req, supabase, supabaseUrl, serviceRoleKey, tenant_id, access_token);
    if (!authorized) {
      console.error("[DELIVER] Unauthorized caller for order:", order_id);
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2. Atomically transition status 'paid' -> 'delivering' to eliminate parallel race conditions
    const { data: claimedRows, error: claimErr } = await supabase.rpc("claim_order_for_delivery", {
      _order_id: order_id,
      _tenant_id: tenant_id,
    });

    if (claimErr) throw new Error(`Failed to claim order: ${claimErr.message}`);
    const order = Array.isArray(claimedRows) ? claimedRows[0] : claimedRows;
    if (!order) {
      return new Response(JSON.stringify({ error: "Order is not paid or already being delivered", status: existingOrder.status }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    claimedOrderId = order.id;
    claimedTenantId = tenant_id;
    const orderQty = Math.max(1, Math.min(99, Number(order.quantity) || 1));

    // 3. Get tenant + external bot token
    const { data: tenant } = await supabase
      .from("tenants")
      .select("name, logo_url, discord_guild_id, bot_name, bot_avatar_url, language")
      .eq("id", tenant_id)
      .single();
    let lang = normLang((tenant as any)?.language);

    // Identidade da loja para embeds em DM (DM usa perfil global do bot;
    // por isso aplicamos a marca no embed via author + footer)
    const storeBrand = {
      name: tenant?.bot_name || tenant?.name || tr("en", "store_default"),
      icon_url: tenant?.bot_avatar_url || tenant?.logo_url || undefined,
    };

    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || null;
    if (!botToken) throw new Error("Bot externo nÃ£o configurado (DISCORD_BOT_TOKEN)");

    const guildId = tenant?.discord_guild_id;
    if (!guildId) throw new Error("Guild ID not configured");

    // 4. Get product details + determine delivery type
    let isAutoDelivery = false;
    let stockItems: any[] = [];
    const fieldId = order.field_id;
    let product: any = null;

    if (order.product_id) {
      const { data: productData } = await supabase
        .from("products")
        .select("*, auto_delivery")
        .eq("id", order.product_id)
        .eq("tenant_id", tenant_id)
        .single();

      product = productData;
      isAutoDelivery = !!product?.auto_delivery;
      // Sobrescreve idioma quando o produto define um idioma especÃ­fico
      if (product?.language) {
        lang = normLang(product.language);
      }

      if (isAutoDelivery) {
        let perUnitQty = 1;

        if (fieldId) {
          const { data: fieldData } = await supabase
            .from("product_fields")
            .select("delivery_quantity")
            .eq("id", fieldId)
            .eq("tenant_id", tenant_id)
            .single();
          if (fieldData) perUnitQty = Math.max(1, Math.min(500, Number(fieldData.delivery_quantity) || 1));
        } else {
          const { data: fields } = await supabase
            .from("product_fields")
            .select("delivery_quantity")
            .eq("product_id", order.product_id)
            .eq("tenant_id", tenant_id)
            .order("sort_order", { ascending: true })
            .limit(2);
          if (fields && fields.length === 1) {
            perUnitQty = Math.max(1, Math.min(500, Number(fields[0].delivery_quantity) || 1));
          }
        }

        const totalDeliveryQty = Math.min(orderQty * perUnitQty, 1000);

        const { data: items, error: stockErr } = await supabase.rpc("consume_order_stock", {
          _tenant_id: tenant_id,
          _product_id: order.product_id,
          _field_id: fieldId || null,
          _qty: totalDeliveryQty,
          _delivered_to: order.discord_user_id,
        });

        if (stockErr) throw new Error(`Stock consumption error: ${stockErr.message}`);

        if ((items && items.length > 0) || product?.infinite_stock) {
          stockConsumed = true;
          stockItems = items || [];

          // Immediately mark order delivered so crash/timeout later never re-consumes stock
          await supabase
            .from("orders")
            .update({ status: "delivered", updated_at: new Date().toISOString() })
            .eq("id", order.id)
            .eq("tenant_id", tenant_id);

          // Recalculate real stock count and sync Discord embed
          const { count: realStock } = await supabase
            .from("product_stock_items")
            .select("id", { count: "exact", head: true })
            .eq("product_id", order.product_id)
            .eq("tenant_id", tenant_id)
            .eq("delivered", false);

          await supabase
            .from("products")
            .update({ stock: realStock ?? 0, updated_at: new Date().toISOString() })
            .eq("id", order.product_id)
            .eq("tenant_id", tenant_id);

          // Sync Discord embed (fire-and-forget)
          try {
            await fetch(`${supabaseUrl}/functions/v1/send-webhook-message`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${serviceRoleKey}`,
              },
              body: JSON.stringify({
                action: "sync",
                tenant_id,
                product_id: order.product_id,
              }),
            });
          } catch (e) {
            console.error("Failed to sync product embed after delivery:", e);
          }
        }
      }
    }

    // 4. Get store config
    const { data: storeConfig } = await supabase
      .from("store_configs")
      .select("logs_channel_id, sales_channel_id, customer_role_id, embed_color, purchase_embed_color, purchase_embed_title, purchase_embed_description, purchase_embed_footer, purchase_embed_image_url, purchase_embed_thumbnail_url, store_url, feedback_channel_id")
      .eq("tenant_id", tenant_id)
      .single();

    const rawEmbedColor = storeConfig?.embed_color ? parseInt(storeConfig.embed_color.replace("#", ""), 16) : 0x2B2D31;
    const rawPurchaseColor = storeConfig?.purchase_embed_color ? parseInt(storeConfig.purchase_embed_color.replace("#", ""), 16) : 0x2B2D31;
    const embedColor = rawEmbedColor;
    const purchaseEmbedColor = rawPurchaseColor;

    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    // 5. SEND "Pedido aprovado" in the CHECKOUT THREAD
    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    const checkoutThreadId = order.checkout_thread_id;

    // Delete the PIX QR Code message in the checkout thread (payment is now approved)
    if (checkoutThreadId && order.pix_message_id) {
      try {
        await fetch(`${DISCORD_API}/channels/${checkoutThreadId}/messages/${order.pix_message_id}`, {
          method: "DELETE",
          headers: { Authorization: `Bot ${botToken}` },
        });
      } catch (e) { console.error("[DELIVER] failed to delete pix message:", e); }
    }

    if (checkoutThreadId) {
      // Determine payment provider label
      const providerLabel = order.payment_provider === "pushinpay" ? "PushinPay"
        : order.payment_provider === "efi" ? "EFI Bank"
        : order.payment_provider === "mercadopago" ? "Mercado Pago"
        : order.payment_provider === "misticpay" ? "Mistic Pay"
        : order.payment_provider === "static_pix" ? "PIX Manual"
        : order.payment_provider || "PIX";

      const timeLabel = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      await fetch(`${DISCORD_API}/channels/${checkoutThreadId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(
          buildStatusCardPayload({
            title: tr(lang, "order_approved_title"),
            subtitle: tr(lang, "order_approved_desc"),
            detailLines: [
              `**${tr(lang, "details_label")}:** \`${orderQty}x ${order.product_name} | ${formatMoney(order.total_cents, order.currency)}\``,
              `**${tr(lang, "payment_gateway_label")}:** \`${providerLabel}\` · **${tr(lang, "order_id_label")}:** \`${order.id}\``,
            ],
            footer: `${tenant?.name || tr(lang, "store_default")} • ${tr(lang, "today_at")} ${timeLabel}`,
          })
        ),
      });
    }

    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    // 6. DELIVER VIA DM
    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    let dmChannelId: string | null = null;

    try {
      const dmRes = await fetch(`${DISCORD_API}/users/@me/channels`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ recipient_id: order.discord_user_id }),
      });
      if (dmRes.ok) {
        const dm = await dmRes.json();
        dmChannelId = dm.id;
      } else {
        console.error("[DELIVER] Failed to open DM channel:", dmRes.status, await dmRes.text().catch(() => ""));
      }
    } catch (e) {
      console.error("Failed to open DM channel:", e);
    }

    if (dmChannelId) {
      // 6a. Send "Pagamento confirmado" embed
      const providerLabel = order.payment_provider === "pushinpay" ? "PushinPay"
        : order.payment_provider === "efi" ? "EFI Bank"
        : order.payment_provider === "mercadopago" ? "Mercado Pago"
        : order.payment_provider === "misticpay" ? "Mistic Pay"
        : order.payment_provider || "PIX";

      const dmTimeLabel = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      const dmConfirmRes = await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(
          buildStatusCardPayload({
            title: tr(lang, "payment_confirmed_title"),
            subtitle: trf(lang, "payment_confirmed_desc", { total: formatMoney(order.total_cents, order.currency) }),
            detailLines: [
              `**${tr(lang, "details_label")}:** \`${orderQty}x ${order.product_name}\``,
              `**${tr(lang, "payment_gateway_label")}:** \`${providerLabel}\` · **${tr(lang, "order_id_label")}:** \`${order.id}\``,
            ],
            thumbnailUrl: storeBrand.icon_url || null,
            footer: `${storeBrand.name} • ${tr(lang, "today_at")} ${dmTimeLabel}`,
          })
        ),
      });
      if (!dmConfirmRes.ok) {
        console.error("[DELIVER] DM confirmation card failed:", dmConfirmRes.status, await dmConfirmRes.text().catch(() => ""));
      }

      // 6b. Send stock content + .txt file (auto-delivery)
      if (isAutoDelivery && stockItems.length > 0) {
        const TXT_PREFIX = "__TXT_FILE__:";
        const parsedStock = stockItems.map((item: any, idx: number) => {
          const raw = String(item?.content ?? "");
          if (raw.startsWith(TXT_PREFIX)) {
            try {
              const p = JSON.parse(raw.slice(TXT_PREFIX.length));
              if (p && typeof p.content === "string") {
                return {
                  isTxtFile: true,
                  filename: String(p.filename || `arquivo-${idx + 1}.txt`),
                  content: p.content,
                };
              }
            } catch {}
          }
          return {
            isTxtFile: false,
            filename: `${order.id}.txt`,
            content: raw,
          };
        });

        const txtFileItems = parsedStock.filter((i: any) => i.isTxtFile);
        const plainItems = parsedStock.filter((i: any) => !i.isTxtFile);

        // 1) Se houver itens comuns (texto/linhas), envia texto + .txt padrão
        if (plainItems.length > 0) {
          const stockContent = plainItems.map((item: any) => item.content).join("\n");

          if (stockContent.length <= 1900) {
            await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
              method: "POST",
              headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
              body: JSON.stringify({ content: stockContent }),
            });
          }

          const blob = new Blob([stockContent], { type: "text/plain" });
          const formData = new FormData();
          formData.append("files[0]", blob, `${order.id}.txt`);
          formData.append("payload_json", JSON.stringify({
            attachments: [{ id: 0, filename: `${order.id}.txt`, description: tr(lang, "delivered_attachment_description") }],
          }));

          await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
            method: "POST",
            headers: { Authorization: `Bot ${botToken}` },
            body: formData,
          });
        }

        // 2) Se houver arquivos .txt enviados via "Upload de Arquivo", envia o(s) próprio(s) arquivo(s) .txt sem converter em texto no chat
        if (txtFileItems.length > 0) {
          // Discord aceita até 10 anexos por mensagem
          for (let batchStart = 0; batchStart < txtFileItems.length; batchStart += 10) {
            const batch = txtFileItems.slice(batchStart, batchStart + 10);
            const formData = new FormData();
            const attachmentsMeta = batch.map((fileItem: any, idx: number) => {
              const safeName = (fileItem.filename || `arquivo-${idx + 1}.txt`).replace(/[^a-zA-Z0-9._-]/g, "_");
              const finalName = safeName.toLowerCase().endsWith(".txt") ? safeName : `${safeName}.txt`;
              const blob = new Blob([fileItem.content], { type: "text/plain; charset=utf-8" });
              formData.append(`files[${idx}]`, blob, finalName);
              return {
                id: idx,
                filename: finalName,
                description: tr(lang, "delivered_attachment_description"),
              };
            });
            formData.append("payload_json", JSON.stringify({
              attachments: attachmentsMeta,
            }));

            await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
              method: "POST",
              headers: { Authorization: `Bot ${botToken}` },
              body: formData,
            });
          }
        }
      }

      // 6c. Send "Entrega Realizada" rounded V2 card with action buttons
      const deliveryDesc = isAutoDelivery && stockItems.length > 0
        ? `**${tr(lang, "delivered_heading")}**\n${tr(lang, "delivered_attachment_desc")}`
        : isAutoDelivery
        ? `**${tr(lang, "out_of_stock_heading")}**\n${tr(lang, "out_of_stock_customer_desc")}`
        : `**${tr(lang, "manual_delivery_heading")}**\n${tr(lang, "manual_delivery_customer_desc")}`;

      const dmButtons: any[] = [];

      if (isAutoDelivery && stockItems.length > 0) {
        dmButtons.push({
          type: 1,
          components: [
            { type: 2, style: 3, label: tr(lang, "copy_delivered_button"), emoji: { name: "📋" }, custom_id: `copy_delivered:${order.id}` },
          ],
        });
      }

      const deliveryTimeLabel = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(
          buildStatusCardPayload({
            title: `${tr(lang, "order_label")} #${order.id}`,
            description: deliveryDesc,
            detailLines: [
              `**${tr(lang, "details_label")}:** \`${orderQty}x ${order.product_name} | ${formatMoney(order.total_cents, order.currency)}\``,
            ],
            thumbnailUrl: storeBrand.icon_url || null,
            footer: `${storeBrand.name} • ${tr(lang, "today_at")} ${deliveryTimeLabel}`,
            components: dmButtons,
          })
        ),
      });

      // â”€â”€â”€ Segunda mensagem: pedido de avaliaÃ§Ã£o (estilo referÃªncia) â”€â”€â”€
      const buyerMention = `<@${order.discord_user_id}>`;
      await fetch(`${DISCORD_API}/channels/${dmChannelId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          content: trf(lang, "review_prompt", { buyer: buyerMention }),
          components: [{
            type: 1,
            components: [
              { type: 2, style: 1, label: tr(lang, "feedback_button"), emoji: { name: "â­" }, custom_id: `feedback_open:${order.id}` },
            ],
          }],
          allowed_mentions: { parse: [] },
        }),
      });
    }

    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    // 7. UPDATE CHECKOUT THREAD: completion + rename + archive
    // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
    if (checkoutThreadId && isAutoDelivery && stockItems.length > 0) {
      // Send completion message in checkout thread
      const dmLink = dmChannelId
        ? `https://discord.com/channels/@me/${dmChannelId}`
        : `https://discord.com/channels/@me`;

      await fetch(`${DISCORD_API}/channels/${checkoutThreadId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(
          buildStatusCardPayload({
            title: "✅ Entrega realizada",
            description: tr(lang, "delivery_done"),
            components: [
              {
                type: 1,
                components: [{
                  type: 2,
                  style: 5,
                  label: tr(lang, "go_to_order"),
                  url: dmLink,
                }],
              },
            ],
          })
        ),
      });

      // Rename thread to âœ… prefix
      try {
        const newName = `âœ… â€¢ ${order.discord_username || order.discord_user_id} â€¢ ${order.order_number}`;
        await fetch(`${DISCORD_API}/channels/${checkoutThreadId}`, {
          method: "PATCH",
          headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name: newName.substring(0, 100) }),
        });
      } catch {}

      // NOTE: archiving is handled by the VPS bot polling checkout_thread_archive_at
      await supabase.from("orders").update({
        checkout_thread_archive_at: new Date(Date.now() + 10000).toISOString()
      }).eq("id", order.id);
    } else if (checkoutThreadId && (!isAutoDelivery || (isAutoDelivery && stockItems.length === 0))) {
      // Manual delivery OR auto-delivery with no stock: keep thread open with staff notification
      const isOutOfStock = isAutoDelivery && stockItems.length === 0;
      const embedTitle = isOutOfStock ? tr(lang, "out_of_stock_pending_title") : tr(lang, "manual_delivery_pending_title");
      const embedDesc = isOutOfStock
        ? tr(lang, "out_of_stock_pending_desc")
        : tr(lang, "manual_delivery_pending_desc");

      await fetch(`${DISCORD_API}/channels/${checkoutThreadId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(
          buildStatusCardPayload({
            title: embedTitle,
            description: embedDesc,
            detailLines: [
              `**👤 ${tr(lang, "buyer_label")}:** <@${order.discord_user_id}>`,
              `**📦 ${tr(lang, "product_label")}:** ${order.product_name}`,
            ],
            components: [{
              type: 1,
              components: [
                { type: 2, style: 3, label: tr(lang, "mark_delivered"), custom_id: `mark_delivered_${order.id}` },
                { type: 2, style: 4, label: tr(lang, "cancel_order"), custom_id: `cancel_manual_${order.id}` },
              ],
            }],
          })
        ),
      });
    }

    // 8. (Hooks removed)

    // 9. Auto-assign customer role (global)
    if (storeConfig?.customer_role_id) {
      try {
        await fetch(
          `${DISCORD_API}/guilds/${guildId}/members/${order.discord_user_id}/roles/${storeConfig.customer_role_id}`,
          { method: "PUT", headers: { Authorization: `Bot ${botToken}` } }
        );
      } catch (roleErr) {
        console.error("Failed to assign customer role:", roleErr);
      }
    }

    // 9b. Auto-assign product-specific role
    if (product?.role_id) {
      try {
        await fetch(
          `${DISCORD_API}/guilds/${guildId}/members/${order.discord_user_id}/roles/${product.role_id}`,
          { method: "PUT", headers: { Authorization: `Bot ${botToken}` } }
        );
      } catch (roleErr) {
        console.error("Failed to assign product role:", roleErr);
      }
    }

    // 10. Update order status
    const newStatus = isAutoDelivery && stockItems.length > 0 ? "delivered" : "paid";
    const shouldArchiveCheckoutThread = !!(checkoutThreadId && isAutoDelivery && stockItems.length > 0);
    await supabase
      .from("orders")
      .update({
        status: newStatus,
        updated_at: new Date().toISOString(),
        ...(shouldArchiveCheckoutThread ? {
          checkout_thread_archive_at: new Date(Date.now() + 10000).toISOString(),
          checkout_thread_archived_at: null,
          checkout_thread_archive_attempts: 0,
          checkout_thread_archive_error: null,
        } : {}),
      })
      .eq("id", order_id)
      .eq("tenant_id", tenant_id);

    // 10b. Update linked ticket to delivered (triggers Realtime on bot to close the channel)
    if (isAutoDelivery && stockItems.length > 0) {
      try {
        await supabase
          .from("tickets")
          .update({ status: "delivered", updated_at: new Date().toISOString() })
          .eq("order_id", order_id);
      } catch (ticketErr) {
        console.error("Failed to update ticket status to delivered:", ticketErr);
      }
    }

    // 11. Log "Pagamento confirmado" + delivery to store logs channel
    if (storeConfig?.logs_channel_id) {
      // 11a. Send "Pagamento confirmado" log
      try {
        const providerLabel = order.payment_provider === "pushinpay" ? "PushinPay"
          : order.payment_provider === "efi" ? "EFI Bank"
          : order.payment_provider === "mercadopago" ? "Mercado Pago"
          : order.payment_provider === "misticpay" ? "Mistic Pay"
          : order.payment_provider === "static_pix" ? "PIX Manual"
          : order.payment_provider || "PIX";

        const paymentLogEmbed: any = {
          title: tr(lang, "payment_confirmed_log_title"),
          description: trf(lang, "payment_confirmed_log_desc", { user_id: order.discord_user_id }),
          color: 0x57F287, // Verde fixo para log de pagamento confirmado
          fields: [
            { name: `**${tr(lang, "details_label")}**`, value: `\`${orderQty}x ${order.product_name} | ${formatMoney(order.total_cents, order.currency)}\``, inline: false },
            { name: `**${tr(lang, "order_id_label")}**`, value: `\`${order.id}\``, inline: false },
            { name: `**${tr(lang, "payment_method_label")}**`, value: `\`ðŸ’Ž Pix â€“ ${providerLabel}\``, inline: false },
          ],
          footer: { text: `${tenant?.name || tr(lang, "store_default")} | ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}, ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}`, icon_url: tenant?.logo_url || undefined },
          timestamp: new Date().toISOString(),
        };

        await fetch(`${DISCORD_API}/channels/${storeConfig.logs_channel_id}/messages`, {
          method: "POST",
          headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ embeds: [paymentLogEmbed] }),
        });
      } catch (payLogErr) {
        console.error("Failed to send payment log:", payLogErr);
      }

      // 11b. Send delivery log
      try {
        const isOutOfStock = isAutoDelivery && stockItems.length === 0;
        const needsManualAction = !isAutoDelivery || isOutOfStock;
        const deliveryLogEmbed: any = {
          title: isOutOfStock ? tr(lang, "stock_empty_title") : isAutoDelivery ? tr(lang, "auto_delivery_title") : tr(lang, "manual_delivery_pending"),
          description: isOutOfStock
            ? tr(lang, "out_of_stock_customer_desc")
            : isAutoDelivery
            ? trf(lang, "manual_delivery_confirmed_log_desc", { order_number: order.order_number, user_id: order.discord_user_id })
            : trf(lang, "manual_delivery_pending_desc", { user_id: order.discord_user_id }),
          color: isOutOfStock ? 0xFEE75C : 0x57F287, // Amarelo p/ sem estoque, verde p/ entregue/pendente
          fields: [
            { name: `**${tr(lang, "details_label")}**`, value: `${stockItems.length > 0 ? `${stockItems.length}x ` : ""}${order.product_name} | ${formatMoney(order.total_cents, order.currency)}`, inline: false },
            { name: `**${tr(lang, "order_id_label")}**`, value: order.id, inline: false },
          ],
          footer: { text: `${tenant?.name || tr(lang, "store_default")} â€¢ ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}` },
          timestamp: new Date().toISOString(),
        };

        if (order.payment_provider) {
          const pLabel = order.payment_provider === "pushinpay" ? "Pix - PushinPay"
            : order.payment_provider === "efi" ? "Pix - Efi Bank"
            : order.payment_provider === "mercadopago" ? "Pix - Mercado Pago"
            : order.payment_provider;
          deliveryLogEmbed.fields.push({ name: `**${tr(lang, "payment_method_label")}**`, value: `ðŸ’Ž ${pLabel}`, inline: false });
        }

        if (tenant?.logo_url) deliveryLogEmbed.thumbnail = { url: tenant.logo_url };

        if (isAutoDelivery && stockItems.length > 0) {
          const TXT_PREFIX = "__TXT_FILE__:";
          const stockContent = stockItems.map((item: any) => {
            const raw = String(item?.content ?? "");
            if (raw.startsWith(TXT_PREFIX)) {
              try {
                const p = JSON.parse(raw.slice(TXT_PREFIX.length));
                if (p && typeof p.content === "string") {
                  return `=== ${p.filename || "arquivo.txt"} ===\n${p.content}`;
                }
              } catch {}
            }
            return raw;
          }).join("\n");
          const blob = new Blob([stockContent], { type: "text/plain" });
          const logFormData = new FormData();
          logFormData.append("files[0]", blob, `pedido-${order.order_number}.txt`);
          logFormData.append("payload_json", JSON.stringify({
            embeds: [deliveryLogEmbed],
            attachments: [{ id: 0, filename: `pedido-${order.order_number}.txt`, description: "ConteÃºdo entregue" }],
          }));
          await fetch(`${DISCORD_API}/channels/${storeConfig.logs_channel_id}/messages`, {
            method: "POST",
            headers: { Authorization: `Bot ${botToken}` },
            body: logFormData,
          });
        } else {
          // For manual delivery or out-of-stock, include action buttons in the logs channel
          const logPayload: any = { embeds: [deliveryLogEmbed] };
          if (needsManualAction) {
            logPayload.components = [{
              type: 1,
              components: [
                { type: 2, style: 3, label: tr(lang, "mark_delivered"), emoji: { name: "âœ…" }, custom_id: `mark_delivered_${order_id}` },
                { type: 2, style: 4, label: tr(lang, "cancel_order"), emoji: { name: "âŒ" }, custom_id: `cancel_manual_${order_id}` },
              ],
            }];
          }
          await fetch(`${DISCORD_API}/channels/${storeConfig.logs_channel_id}/messages`, {
            method: "POST",
            headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
            body: JSON.stringify(logPayload),
          });
        }
      } catch (logErr) {
        console.error("Failed to send delivery log:", logErr);
      }
    }

    // 12. Send sale receipt image to logs and sales channels
    const targetChannelIds = [
      storeConfig?.logs_channel_id,
      storeConfig?.sales_channel_id,
    ].filter((id, idx, arr): id is string => Boolean(id) && arr.indexOf(id) === idx);

    if (targetChannelIds.length > 0) {
      try {
        // Fetch user avatar and display name/handle from Discord
        let userAvatarUrl = "";
        let discordDisplayName = order.discord_username || order.discord_user_id;
        let discordHandle = order.discord_username
          ? `@${order.discord_username.toLowerCase()}`
          : `@${order.discord_user_id}`;

        try {
          const discordUserRes = await fetch(`${DISCORD_API}/users/${order.discord_user_id}`, {
            headers: { Authorization: `Bot ${botToken}` },
          });
          if (discordUserRes.ok) {
            const discordUser = await discordUserRes.json();
            if (discordUser.global_name) {
              discordDisplayName = discordUser.global_name;
            } else if (discordUser.username) {
              discordDisplayName = discordUser.username;
            }
            if (discordUser.username) {
              discordHandle = `@${discordUser.username.toLowerCase()}`;
            }
            if (discordUser.avatar) {
              userAvatarUrl = `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png?size=64`;
            } else {
              // Use default avatar by discriminator/index
              const defaultIndex = (BigInt(discordUser.id) >> 22n) % 6n;
              userAvatarUrl = `https://cdn.discordapp.com/embed/avatars/${defaultIndex}.png`;
            }
          }
        } catch (avatarErr) {
          console.error("Failed to fetch Discord user details:", avatarErr);
        }

        const now = new Date();
        const dateStr = now.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
        const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
        const formattedMoney = formatMoney(order.total_cents, order.currency);

        // Fetch Guild icon from Discord as the server/store logo
        let guildIconUrl = "";
        try {
          if (guildId) {
            const guildRes = await fetch(`${DISCORD_API}/guilds/${guildId}`, {
              headers: { Authorization: `Bot ${botToken}` },
            });
            if (guildRes.ok) {
              const guildData = await guildRes.json();
              if (guildData.icon) {
                guildIconUrl = `https://cdn.discordapp.com/icons/${guildData.id}/${guildData.icon}.png?size=64`;
              }
            }
          }
        } catch (gErr) {
          console.error("Failed to fetch guild icon:", gErr);
        }

        const resolvedStoreLogo = formatCdnUrl(
          storeConfig?.store_logo_url ||
          guildIconUrl ||
          tenant?.bot_avatar_url ||
          tenant?.logo_url ||
          ""
        );

        // Call generate-sale-image edge function to get PNG
        const imageRes = await fetch(`${supabaseUrl}/functions/v1/generate-sale-image`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceRoleKey}`,
          },
          body: JSON.stringify({
            userName: discordDisplayName,
            userTag: discordHandle,
            userAvatarUrl,
            dateTime: `${dateStr} - ${timeStr}`,
            title: tr(lang, "purchase_completed_title"),
            productName: `${orderQty}x ${order.product_name}`,
            productPrice: formattedMoney,
            subtotal: formattedMoney,
            total: formattedMoney,
            storeName: tenant?.name || tr(lang, "store_default"),
            storeLogoUrl: resolvedStoreLogo,
          }),
        });

        // Build product-specific buy URL
        let productBuyUrl = null;
        if (storeConfig?.store_url) {
          const storeUrl = storeConfig.store_url;
          productBuyUrl = order.product_id
            ? (storeUrl.includes("?") ? `${storeUrl}&product=${order.product_id}` : `${storeUrl}?product=${order.product_id}`)
            : storeUrl;
        } else if (order.product_id && guildId) {
          const { data: pm } = await supabase
            .from("product_messages")
            .select("channel_id, message_id")
            .eq("product_id", order.product_id)
            .eq("tenant_id", tenant_id)
            .limit(1);
          if (pm && pm.length > 0) {
            productBuyUrl = `https://discord.com/channels/${guildId}/${pm[0].channel_id}/${pm[0].message_id}`;
          }
        }

        const { cartEmoji, trophyEmoji } = await ensureWhiteButtonEmojis(botToken);
        const feedbackChannelId = await resolveFeedbackChannelId(supabase, tenant_id, storeConfig);

        const buttons: any[] = [];
        if (productBuyUrl) {
          buttons.push({
            type: 2,
            style: 5,
            label: tr(lang, "buy") || "Comprar",
            emoji: cartEmoji,
            url: productBuyUrl,
          });
        }
        const fbButton = buildFeedbackLinkButton({
          guildId,
          feedbackChannelId,
          label: tr(lang, "feedbacks_button") || "Feedbacks",
          trophyEmoji,
        });
        if (fbButton) {
          buttons.push(fbButton);
        }

        const buyButtonComponents = buttons.length > 0 ? [{ type: 1, components: buttons }] : [];

        if (imageRes.ok) {
          // Send as file attachment to logs/sales channels
          const pngBuffer = await imageRes.arrayBuffer();

          for (const channelId of targetChannelIds) {
            try {
              const formData = new FormData();
              const blob = new Blob([pngBuffer], { type: "image/png" });
              formData.append("files[0]", blob, `venda-${order.order_number}.png`);
              formData.append("payload_json", JSON.stringify({
                attachments: [{ id: 0, filename: `venda-${order.order_number}.png` }],
                components: buyButtonComponents,
              }));

              await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
                method: "POST",
                headers: { Authorization: `Bot ${botToken}` },
                body: formData,
              });
            } catch (channelErr) {
              console.error(`Failed to send receipt to channel ${channelId}:`, channelErr);
            }
          }
        } else {
          // Fallback to text embed if image generation fails
          const fallbackEmbed: any = {
            author: {
              name: tenant?.name || tr(lang, "store_default"),
              icon_url: tenant?.logo_url || undefined,
            },
            description: [
              `<@${order.discord_user_id}>`,
              "",
              tr(lang, "purchase_completed"),
              "",
              `**${tr(lang, "cart_label")}** ${orderQty}x ${order.product_name}`,
              `**${tr(lang, "paid_amount_label")}** ${formattedMoney}`,
            ].join("\n"),
            color: storeConfig?.purchase_embed_color
              ? parseInt(storeConfig.purchase_embed_color.replace("#", ""), 16)
              : 0x2B2D31,
            timestamp: now.toISOString(),
          };

          for (const channelId of targetChannelIds) {
            try {
              await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
                method: "POST",
                headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
                body: JSON.stringify({ embeds: [fallbackEmbed], components: buyButtonComponents }),
              });
            } catch (fallbackChannelErr) {
              console.error(`Failed to send fallback embed to channel ${channelId}:`, fallbackChannelErr);
            }
          }
          console.error("generate-sale-image failed, used fallback embed. Status:", imageRes.status);
        }
      } catch (logSalesErr) {
        console.error("Failed to send sales log:", logSalesErr);
      }
    }

    // 13. Sync product embed messages (update stock visually)
    if (order.product_id) {
      try {
        await fetch(`${supabaseUrl}/functions/v1/send-webhook-message`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceRoleKey}`,
          },
          body: JSON.stringify({
            action: "sync",
            tenant_id,
            product_id: order.product_id,
          }),
        });
        // console.log("Product embed synced after delivery");
      } catch (syncErr) {
        console.error("Failed to sync product embed:", syncErr);
      }
    }

    const result = {
      success: true,
      order_id,
      delivery_type: isAutoDelivery ? "automatic" : "manual",
      items_delivered: stockItems.length,
      dm_channel_id: dmChannelId,
      checkout_thread_id: checkoutThreadId || null,
      should_archive: shouldArchiveCheckoutThread,
    };

    // console.log("deliver-order result:", JSON.stringify(result));

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("deliver-order error:", message);

    if (claimedOrderId && claimedTenantId && !stockConsumed) {
      try {
        await supabase
          .from("orders")
          .update({ status: "paid", updated_at: new Date().toISOString() })
          .eq("id", claimedOrderId)
          .eq("tenant_id", claimedTenantId)
          .eq("status", "delivering");
      } catch (rbErr) {
        console.error("deliver-order rollback failed:", rbErr);
      }
    }

    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

