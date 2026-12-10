const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, PermissionFlagsBits, ModalBuilder, TextInputBuilder,
  TextInputStyle, StringSelectMenuBuilder, AttachmentBuilder
} = require("discord.js");
const {
  getProducts, getProductById, getProductFields, countStock,
  createOrder, getOrder, updateOrderStatus,
  getStoreConfig, getCoupon, incrementCouponUsage,
  getActivePaymentProvider, isSplitWalletActive, triggerAutomation, deliverOrder, supabase, applyCdn
} = require("../supabase");
const {
  sendWithIdentity,
  editWithIdentity,
  sendInteractionV2,
  sendDmV2,
  sendV2ViaChannel,
} = require("./webhookSender");
const {
  buildCartReviewPayload,
  buildPixPaymentPayload,
  buildStatusCardPayload,
} = require("./v2Containers");
const QRCode = require("qrcode");

const formatBRL = (cents) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const formatDateTime = (dateObj = new Date()) => ({
  date: dateObj.toLocaleDateString("pt-BR"),
  time: dateObj.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }),
});
// ── Helper ──
function outOfStockPayload(productId, _tenantId, fieldId = null) {
  // We cannot put tenantId in customId because it exceeds 100 characters max limit (UUIDs are 36 chars each).
  // Tenant is resolved in interaction.js from guild_id anyway.
  const customId = fieldId
    ? `notify_restock:${productId}:${fieldId}`
    : `notify_restock:${productId}`;

  return buildStatusCardPayload({
    title: "❌ Produto sem estoque",
    description: "Este produto está sem estoque no momento. Clique abaixo para ser avisado quando houver reposição!",
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(customId)
          .setLabel("Ativar Notificações")
          .setEmoji("1521185744302112789")
          .setStyle(ButtonStyle.Secondary)
      )
    ],
    ephemeral: true,
  });
}

// ── Log helper ──
async function sendLog(guild, tenant, { title, description, color, fields: extraFields, storeConfig: sc, components: rawComponents, user, order, productName, totalCents, labelCart, labelSubtotal, labelTotal }) {
  try {
    const storeConfig = sc || await getStoreConfig(tenant.id);
    if (!storeConfig?.logs_channel_id) {
      console.warn(`[LOG] No logs_channel_id for tenant ${tenant.id}, skipping: ${title}`);
      return;
    }

    const storeName = storeConfig?.store_title || tenant.name || "Loja";
    const storeLogo = storeConfig?.store_logo_url || tenant.logo_url;
    let fallbackColor = storeConfig?.embed_color || "#FF69B4";
    if (fallbackColor.toUpperCase() === "#2B2D31") fallbackColor = "#FF69B4";
    const embedColor = color || parseInt(fallbackColor.replace("#", ""), 16);
    const { date, time } = formatDateTime();
    const botToken = process.env.DISCORD_BOT_TOKEN;

    if (!botToken) {
      console.error(`[LOG] DISCORD_BOT_TOKEN not set, cannot send: ${title}`);
      return;
    }

    const body = {};

    // Convert Discord.js components to JSON if needed
    if (rawComponents) {
      if (Array.isArray(rawComponents)) {
        body.components = rawComponents.map(c => typeof c.toJSON === "function" ? c.toJSON() : c);
      }
    }

    let isMultipart = false;
    let multipartBody = null;
    let boundary = null;

    const cleanTitle = title.replace(/<:[a-zA-Z0-9_]+:[0-9]+>\s*/, "").replace(/<a:[a-zA-Z0-9_]+:[0-9]+>\s*/, "").trim();
    const isApprovedLog = cleanTitle.toLowerCase().includes("aprovado") || cleanTitle.toLowerCase().includes("confirmado");

    // Try to generate image if we have enough info AND it's an approved purchase
    if (isApprovedLog && user && productName !== undefined && totalCents !== undefined) {
      try {
        const supabaseUrl = process.env.SUPABASE_URL;
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        const avatarUrl = user.displayAvatarURL({ extension: "png", size: 128 });
        
        const imageRes = await fetch(`${supabaseUrl}/functions/v1/generate-sale-image`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey
          },
          body: JSON.stringify({
            userName: user.username,
            userTag: user.discriminator !== "0" ? `${user.username}#${user.discriminator}` : `@${user.username}`,
            userAvatarUrl: avatarUrl,
            dateTime: `${date} - ${time}`,
            title: cleanTitle,
            productName: productName,
            productPrice: formatBRL(totalCents),
            subtotal: formatBRL(totalCents),
            total: formatBRL(totalCents),
            storeName: storeName,
            storeLogoUrl: storeLogo,
            labelCart,
            labelSubtotal,
            labelTotal
          })
        });

        if (imageRes.ok) {
          const buffer = Buffer.from(await imageRes.arrayBuffer());
          isMultipart = true;
          boundary = `----FormBoundary${Date.now()}`;
          
          const payloadObj = {};
          if (body.components) payloadObj.components = body.components;
          
          const parts = [];
          parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload_json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payloadObj)}\r\n`));
          parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files[0]"; filename="log.png"\r\nContent-Type: image/png\r\n\r\n`));
          parts.push(buffer);
          parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
          
          multipartBody = Buffer.concat(parts);
        }
      } catch (err) {
        console.error(`[LOG] Failed to generate image for ${title}:`, err.message);
      }
    }

    let res;
    if (isMultipart) {
      res = await fetch(`https://discord.com/api/v10/channels/${storeConfig.logs_channel_id}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
        body: multipartBody,
      });
    } else {
      // Fallback to old embed
      const embed = {
        title,
        description,
        color: embedColor,
        footer: { text: `${storeName} | ${date}, ${time}`, icon_url: storeLogo || undefined },
        timestamp: new Date().toISOString(),
      };
      if (extraFields?.length) embed.fields = extraFields;
      body.embeds = [embed];

      res = await fetch(`https://discord.com/api/v10/channels/${storeConfig.logs_channel_id}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    }

    if (!res.ok) {
      const errBody = await res.text();
      console.error(`[LOG] REST send failed [${title}]: ${res.status} ${errBody}`);
    } else {
      console.log(`[LOG] ✅ ${title} sent for tenant ${tenant.id} to channel ${storeConfig.logs_channel_id}`);
    }
  } catch (err) {
    console.error(`Failed to send log [${title}]:`, err.message);
  }
}

function applyFooterTemplate(template, context = {}) {
  if (!template || !String(template).trim()) return "";
  return String(template)
    .replace(/\{store\}/gi, context.storeName || "")
    .replace(/\{product\}/gi, context.productName || "")
    .replace(/\{order\}/gi, context.orderNumber ? `#${context.orderNumber}` : "")
    .replace(/\{expires\}/gi, context.timeoutMin ? `${context.timeoutMin} minutos` : "")
    .replace(/\{date\}/gi, context.date || "")
    .replace(/\{time\}/gi, context.time || "")
    .replace(/\{user\}/gi, context.username || "");
}

function getProductEmbedConfig(product) {
  const rawConfig = product?.embed_config;
  if (!rawConfig) return {};
  if (typeof rawConfig === "string") {
    try {
      const parsed = JSON.parse(rawConfig);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof rawConfig === "object" ? rawConfig : {};
}

function resolveCheckoutFooter(storeConfig, product, stockCount, context) {
  const embedConfig = getProductEmbedConfig(product);

  const numericStock = Number(stockCount);
  const hasStock = stockCount === "∞" || (!Number.isNaN(numericStock) && numericStock > 0);

  const productFooter = embedConfig.show_footer === false
    ? ""
    : (hasStock ? embedConfig.footer_available_text : embedConfig.footer_unavailable_text) || embedConfig.footer || "";

  const storeFooter = typeof storeConfig?.cart_embed_footer === "string" 
    ? storeConfig.cart_embed_footer 
    : (storeConfig?.purchase_embed_footer || "");
  const fallback = `${context.storeName} • ${context.date} ${context.time}`;
  return applyFooterTemplate(storeFooter || productFooter || fallback, context);
}

function resolvePixFooter(storeConfig, context) {
  const storeFooter = storeConfig?.purchase_embed_footer || "";
  const fallback = `${context.storeName} • Hoje às ${context.time}`;
  return applyFooterTemplate(storeFooter || fallback, context);
}

// ── PIX Helpers ──
function tlv(id, value) { return `${id}${value.length.toString().padStart(2, "0")}${value}`; }
function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) { crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1; crc &= 0xffff; }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function sanitizePIXName(name) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")       // remove accents
    .replace(/[^\x20-\x7E]/g, "")          // remove emojis and non-ASCII
    .replace(/\s+/g, " ")                  // collapse spaces
    .trim()
    .substring(0, 25) || "Loja";
}

function generateStaticBRCode(pixKey, name, amount, txId) {
  const safeName = sanitizePIXName(name);
  let p = tlv("00", "01") + tlv("01", amount ? "12" : "11");
  p += tlv("26", tlv("00", "br.gov.bcb.pix") + tlv("01", pixKey));
  p += tlv("52", "0000") + tlv("53", "986");
  if (amount && amount > 0) p += tlv("54", amount.toFixed(2));
  p += tlv("58", "BR") + tlv("59", safeName) + tlv("60", "Brasil");
  p += tlv("62", tlv("05", (txId || "***").substring(0, 25)));
  p += "6304";
  return p + crc16(p);
}

// ── Mercado Pago PIX ──
async function generateMercadoPagoPix(apiKey, amount, desc, ref, webhook) {
  const res = await fetch("https://api.mercadopago.com/v1/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "X-Idempotency-Key": ref },
    body: JSON.stringify({ transaction_amount: amount, payment_method_id: "pix", description: desc, statement_descriptor: "Drika Solutions", external_reference: ref, notification_url: webhook, payer: { email: "customer@email.com" } }),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const detail = errBody?.message || errBody?.error || "";
    throw new Error(`Mercado Pago error: ${res.status}${detail ? ` (${detail})` : ""}`);
  }
  const data = await res.json();
  return { brcode: data.point_of_interaction?.transaction_data?.qr_code || "", payment_id: String(data.id) };
}

// ── PushinPay PIX ──
async function generatePushinPayPix(apiKey, amountCents, webhook) {
  const res = await fetch("https://api.pushinpay.com.br/api/pix/cashIn", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ value: amountCents, webhook_url: webhook || undefined }),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const detail = errBody?.message || errBody?.error || "";
    throw new Error(`PushinPay error: ${res.status}${detail ? ` (${detail})` : ""}`);
  }
  const data = await res.json();
  return { brcode: data.qr_code || "", payment_id: data.id };
}

// ── Start Checkout (from buy_product button) ──
async function startCheckout(interaction, tenant, productId) {
  await sendInteractionV2(
    interaction,
    "reply",
    buildStatusCardPayload({
      title: "⏳ Criando carrinho...",
      description: "Aguarde enquanto preparamos o seu atendimento.",
      ephemeral: true,
    }),
    { ephemeral: true }
  );

  console.log(`[CHECKOUT] startCheckout productId=${productId} tenantId=${tenant.id}`);

  const productIdCandidates = String(productId || "")
    .split(/[:|,;\/\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  // Try direct query first (more reliable), then fallback to list
  let product = await getProductById(productId, tenant.id);
  if (!product) {
    console.log(`[CHECKOUT] Direct query failed, trying list fallback...`);
    const products = await getProducts(tenant.id, false);
    product = products.find((p) => productIdCandidates.includes(p.id));

    if (!product) {
      const activeProducts = products.filter((p) => p.active);
      if (activeProducts.length === 1) {
        console.warn(`[CHECKOUT] Using single active-product fallback for tenant ${tenant.id}`);
        product = activeProducts[0];
      }
    }
  }

  if (!product) {
    console.error(`[CHECKOUT] Product not found for rawId=${productId} tenantId=${tenant.id}`);
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({ title: "❌ Produto não encontrado", description: "Não foi possível localizar este produto.", ephemeral: true }),
      { ephemeral: true }
    );
  }

  if (!product.active) {
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({ title: "❌ Produto indisponível", description: "Este produto está desativado no momento.", ephemeral: true }),
      { ephemeral: true }
    );
  }

  const fields = await getProductFields(product.id, tenant.id);

  // ── Check stock before proceeding ──
  const embedConfig = getProductEmbedConfig(product);
  const isInfiniteStock = Boolean(product.infinite_stock);
  const checkStock = !isInfiniteStock && (product.auto_delivery || embedConfig.show_stock_field !== false);

  if (checkStock) {
    if (fields.length > 0) {
      // Check if ALL fields have 0 stock
      let totalStock = 0;
      for (const f of fields) {
        const sc = await countStock(product.id, tenant.id, f.id);
        totalStock += (sc || 0);
      }
      if (totalStock <= 0) {
        return sendInteractionV2(interaction, "editReply", outOfStockPayload(product.id, tenant.id), { ephemeral: true });
      }
    } else {
      const sc = await countStock(product.id, tenant.id);
      if (sc !== null && sc <= 0) {
        return sendInteractionV2(interaction, "editReply", outOfStockPayload(product.id, tenant.id), { ephemeral: true });
      }
    }
  }

  if (fields.length > 0) {
    // Get stock counts per field
    const stockMap = {};
    for (const f of fields) {
      stockMap[f.id] = isInfiniteStock ? "∞" : await countStock(product.id, tenant.id, f.id);
    }

    const options = fields.slice(0, 25).map((f) => ({
      label: f.name,
      value: `buy_field:${productId}:${f.id}`,
      description: `Preço: ${formatBRL(f.price_cents)} | Estoque: ${isInfiniteStock ? "∞" : (stockMap[f.id] || 0)}`,
    }));

    const autoDelivery = product.auto_delivery ? "⚡ **Entrega Automática!**\n\n" : "";
    const row = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`select_variation:${productId}`).setPlaceholder("Clique aqui para ver as opções").addOptions(options)
    );

    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({
        title: product.name,
        subtitle: "Selecione uma opção no menu abaixo para continuar.",
        description: `${autoDelivery}${product.description || ""}`.trim() || undefined,
        imageUrl: product.banner_url ? applyCdn(product.banner_url) : null,
        thumbnailUrl: product.icon_url ? applyCdn(product.icon_url) : null,
        components: [row],
        ephemeral: true,
      }),
      { ephemeral: true }
    );
  }

  // No variations - direct purchase
  await processPurchase(interaction, tenant, product, product.price_cents);
}

// ── Select Variation (from dropdown) ──
async function selectVariation(interaction, tenant, productId, fieldId) {
  await sendInteractionV2(
    interaction,
    "reply",
    buildStatusCardPayload({
      title: "⏳ Processando seleção...",
      description: "Aguarde enquanto preparamos o seu carrinho.",
      ephemeral: true,
    }),
    { ephemeral: true }
  );

  const products = await getProducts(tenant.id, false);
  const product = products.find((p) => p.id === productId);
  if (!product) {
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({ title: "❌ Produto não encontrado", description: "Não foi possível localizar este produto.", ephemeral: true }),
      { ephemeral: true }
    );
  }

  const fields = await getProductFields(product.id, tenant.id);
  const field = fields.find((f) => f.id === fieldId);
  if (!field) {
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({ title: "❌ Variação não encontrada", description: "A opção selecionada não está mais disponível.", ephemeral: true }),
      { ephemeral: true }
    );
  }

  // Check stock for this specific field
  const embedConfig = getProductEmbedConfig(product);
  const checkStock = !product.infinite_stock && (product.auto_delivery || embedConfig.show_stock_field !== false);

  if (checkStock) {
    const sc = await countStock(product.id, tenant.id, fieldId);
    if (sc !== null && sc <= 0) {
      return sendInteractionV2(interaction, "editReply", outOfStockPayload(product.id, tenant.id, fieldId), { ephemeral: true });
    }
  }

  await processPurchase(interaction, tenant, product, field.price_cents, field.id, field.name);
}

// ── Process Purchase ──
async function processPurchase(interaction, tenant, product, priceCents, fieldId = null, fieldName = null) {
  const userId = interaction.user.id;
  const username = interaction.user.username;
  const orderName = fieldName ? `${product.name} - ${fieldName}` : product.name;

  const order = await createOrder({
    tenant_id: tenant.id, product_id: product.id, field_id: fieldId,
    product_name: orderName, discord_user_id: userId, discord_username: username,
    total_cents: priceCents, status: "pending_payment",
  });

  // Trigger automation
  await triggerAutomation(tenant.id, "order_created", {
    discord_user_id: userId, discord_username: username,
    order_id: order.id, order_number: order.order_number,
    product_name: orderName, total_cents: priceCents,
  });

  // ── Free product: deliver immediately ──
  if (priceCents <= 0) {
    await updateOrderStatus(order.id, "paid", { payment_provider: "free" });
    await deliverOrder(order.id, tenant.id);
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({
        title: "✅ Pedido entregue gratuitamente!",
        description: `Pedido **#${order.order_number}** — **${orderName}** entregue! Verifique sua DM.`,
        ephemeral: true,
      }),
      { ephemeral: true }
    );
  }

  let checkoutThread;
  try {
    checkoutThread = await interaction.channel.threads.create({
      name: `🛒 • ${username} • ${order.order_number}`.substring(0, 100),
      type: ChannelType.PrivateThread,
      invitable: false,
      reason: `Checkout #${order.order_number}`,
    });
    // Add customer to the thread
    await checkoutThread.members.add(userId).catch(() => {});
  } catch (err) {
    console.error("[CHECKOUT] create thread error:", err.message);
    return sendInteractionV2(
      interaction,
      "editReply",
      buildStatusCardPayload({
        title: "❌ Erro ao criar carrinho",
        description: "Não foi possível criar o tópico de checkout.",
        ephemeral: true,
      }),
      { ephemeral: true }
    );
  }

  await updateOrderStatus(order.id, "pending_payment", { checkout_thread_id: checkoutThread.id });

  // Get store branding
  const storeConfig = await getStoreConfig(tenant.id);

  // Background task to explicitly add admins/staff to the private thread
  // This makes the thread pop up in their sidebar without needing them to manually join.
  (async () => {
    try {
      let staffRoleIds = [];
      if (storeConfig?.ticket_staff_role_id) {
        staffRoleIds = storeConfig.ticket_staff_role_id.split(',').map(s => s.trim()).filter(Boolean);
      } else {
        const { data: fallbackRoles } = await supabase
          .from("tenant_roles")
          .select("discord_role_id")
          .eq("tenant_id", tenant.id)
          .or("can_manage_app.eq.true,can_manage_permissions.eq.true,can_manage_store.eq.true,can_manage_stock.eq.true,can_manage_resources.eq.true,can_manage_protection.eq.true");
        staffRoleIds = (fallbackRoles || []).map((r) => r.discord_role_id);
      }

      const canFetchMembers = interaction.client?.hasGuildMembersIntent !== false;
      const guildMembers = canFetchMembers
        ? await interaction.guild.members.fetch().catch(() => null)
        : interaction.guild.members.cache;
      if (guildMembers) {
        const staffMembers = guildMembers.filter(m => 
          !m.user.bot && 
          m.id !== userId &&
          (m.permissions.has(PermissionFlagsBits.Administrator) || m.roles.cache.some(r => staffRoleIds.includes(r.id)))
        );

        // Slice to 20 to avoid exceeding message length or causing massive pings
        const membersToMention = Array.from(staffMembers.values()).slice(0, 20);
        if (membersToMention.length > 0) {
          const mentions = membersToMention.map(m => `<@${m.id}>`).join(" ");
          // Sending a message with user mentions in a thread automatically adds them as members
          const pingMsg = await checkoutThread.send({ content: `Adicionando equipe: ${mentions}` }).catch(() => null);
          if (pingMsg) await pingMsg.delete().catch(() => {});
        }
      }
    } catch (e) {
      console.error("[CHECKOUT] Erro ao puxar staffs pro checkout:", e.message);
    }
  })();
  const storeName = storeConfig?.store_title || tenant.name || "Loja";

  // Stock count
  let stockCount = "∞";
  if (!product.infinite_stock) {
    const sc = await countStock(product.id, tenant.id, fieldId);
    if (sc !== null) stockCount = String(sc);
  }

  // Build checkout embed
  const descLines = [];
  if (product.auto_delivery) descLines.push("⚡ **Entrega Automática!**");
  if (product.description) descLines.push(product.description);

  const { date: checkoutDate, time: checkoutTime } = formatDateTime();
  const checkoutFooterText = resolveCheckoutFooter(storeConfig, product, stockCount, {
    storeName,
    productName: orderName,
    orderNumber: order.order_number,
    timeoutMin: storeConfig?.payment_timeout_minutes || 30,
    date: checkoutDate,
    time: checkoutTime,
    username,
  });

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`checkout_pay:${order.id}`).setLabel("Ir para o Pagamento").setEmoji("1521190651146801222").setStyle(ButtonStyle.Success)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`checkout_quantity:${order.id}`).setLabel("Editar Quantidade").setEmoji("1521192422753833244").setStyle(ButtonStyle.Primary)
  );
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`checkout_coupon:${order.id}`).setLabel("Usar Cupom").setEmoji("1521192533932380251").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`checkout_cancel:${order.id}`).setLabel("Cancelar").setEmoji("1521192495516487932").setStyle(ButtonStyle.Danger)
  );

  const cartReviewPayload = buildCartReviewPayload({
    title: storeConfig?.cart_embed_title || "Carrinho de Compras",
    productName: product.name,
    fieldName: fieldId ? fieldName : null,
    quantity: 1,
    unitPriceFormatted: formatBRL(priceCents),
    totalFormatted: formatBRL(priceCents),
    subtotalFormatted: formatBRL(priceCents),
    paymentMethod: "PIX",
    footer: storeConfig?.cart_embed_show_footer !== false ? checkoutFooterText : null,
    components: [row1, row2, row3],
    allowedMentions: { parse: [] },
  });

  // Product description and image were intentionally removed from checkout per requested design

  await sendWithIdentity(checkoutThread, tenant, cartReviewPayload);

  // Tell user where to go
  const threadLink = `https://discord.com/channels/${interaction.guild.id}/${checkoutThread.id}`;
  const linkRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel("Ir para o carrinho").setStyle(ButtonStyle.Link).setURL(threadLink)
  );

  await sendInteractionV2(
    interaction,
    "editReply",
    buildStatusCardPayload({
      title: "✅ Carrinho criado com êxito!",
      description: "Clique no botão abaixo para acessar seu carrinho e prosseguir para o pagamento.",
      components: [linkRow],
      ephemeral: true,
    }),
    { ephemeral: true }
  );

  // ── Send "Carrinho aberto" log to logs channel ──
  await sendLog(interaction.guild, tenant, {
    title: "🛒 Carrinho aberto",
    description: `Usuário <@${userId}> abriu um carrinho.`,
    color: 0x5865F2,
    fields: [
      { name: "**Detalhes**", value: `\`1x ${orderName} | ${formatBRL(priceCents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
    ],
    storeConfig,
    user: interaction.user,
    order: order,
    productName: orderName,
    totalCents: priceCents,
    labelTotal: "VALOR A PAGAR"
  });

  // Auto-expire
  const timeout = (storeConfig?.payment_timeout_minutes || 30) * 60 * 1000;
  setTimeout(async () => {
    try {
      const current = await getOrder(order.id);
      if (current?.status === "pending_payment") {
        await updateOrderStatus(order.id, "expired");
        await sendWithIdentity(
          checkoutThread,
          tenant,
          buildStatusCardPayload({
            title: "🕐 Pedido expirado",
            description: "Pedido expirado por falta de pagamento.",
          })
        ).catch(() => {});
        setTimeout(() => {
          checkoutThread.setArchived?.(true).catch(() => {});
          checkoutThread.setLocked?.(true).catch(() => {});
        }, 5000);

        // ── Send "Pagamento expirado" log via unified helper ──
        const userObj = await interaction.client.users.fetch(current.discord_user_id).catch(() => null);
        await sendLog(interaction.guild, tenant, {
          title: "🍃 Pagamento expirado",
          description: `Usuário <@${current.discord_user_id}> deixou o pagamento expirar.`,
          color: 0x95A5A6,
          fields: [
            { name: "**Detalhes**", value: `\`${current.product_name} | ${formatBRL(current.total_cents)}\``, inline: false },
            { name: "**ID do Pedido**", value: `\`${current.id}\``, inline: false },
          ],
          user: userObj,
          order: current,
          productName: current.product_name,
          totalCents: current.total_cents,
          labelTotal: "VALOR A PAGAR",
          storeConfig
        });
      }
    } catch {}
  }, timeout);
}

// ── Generate QR Code Attachment ──
async function generateStyledQrAttachment(brcode, style, logoUrl) {
  if (!brcode) return null;

  // Try custom styled API if style is not classic or if logo is provided
  if (style !== "classic" || logoUrl) {
    let config = {};
    if (style === "rounded") {
      config = { body: "circle-zell", eye: "frame13", eyeBall: "ball14" };
    } else if (style === "dots") {
      config = { body: "dot", eye: "frame12", eyeBall: "ball15" };
    } else {
      config = { body: "square", eye: "frame0", eyeBall: "ball0" };
    }
    
    if (logoUrl && /^https?:\/\//i.test(String(logoUrl).trim())) {
      config.logo = String(logoUrl).trim();
      config.logoMode = "clean";
    }

    const payload = {
      data: brcode,
      config: config,
      size: 400,
      download: false,
      file: "png"
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);
      const response = await fetch("https://api.qrcode-monkey.com/qr/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const contentType = response.headers.get("content-type") || "";
      if (response.ok && contentType.startsWith("image/")) {
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        if (buffer.length > 0) {
          return new AttachmentBuilder(buffer, { name: "qrcode.png" });
        }
      }
    } catch (err) {
      console.warn("Custom styled QR code generation failed/timed out, falling back to local QRCode:", err.message);
    }
  }

  // 100% Reliable Local Generation (default & fallback)
  try {
    const buffer = await QRCode.toBuffer(brcode, {
      type: "png",
      width: 400,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#000000",
        light: "#ffffff"
      }
    });
    return new AttachmentBuilder(buffer, { name: "qrcode.png" });
  } catch (err) {
    console.error("Failed to generate local QR code:", err);
    return null;
  }
}

// ── Go to Payment (generate PIX) ──
async function goToPayment(interaction, tenant, orderId) {
  await interaction.deferUpdate();

  const order = await getOrder(orderId);
  if (!order) return interaction.followUp({ content: "❌ Pedido não encontrado.", ephemeral: true });
  if (order.status !== "pending_payment") return interaction.followUp({ content: `ℹ️ Pedido não está mais pendente.`, ephemeral: true });

  const channel = interaction.channel;
  const loadingMsg = await sendWithIdentity(
    channel,
    tenant,
    buildStatusCardPayload({
      title: "⏳ Gerando QR Code...",
      description: "Quase lá, só mais um instante!",
    })
  );

  const updateLoadingOrSend = async (payload) => {
    try {
      if (loadingMsg && loadingMsg.edit && typeof loadingMsg.edit === "function") {
        return await loadingMsg.edit(payload);
      }
      if (loadingMsg && loadingMsg.id) {
        const edited = await editWithIdentity(channel, loadingMsg.id, payload);
        if (edited) return edited;
      }
    } catch (editErr) {
      console.error("Failed to edit loading message:", editErr.message);
    }
    return await sendWithIdentity(channel, tenant, payload);
  };

  try {
    const priceCents = order.total_cents;
    const amountBRL = priceCents / 100;
    const webhookBaseUrl = `${process.env.SUPABASE_URL}/functions/v1/payment-webhook`;
    let brcode = "";
    let paymentId = "";

    const provider = await getActivePaymentProvider(tenant.id);

    if (provider && amountBRL > 0) {
      let providerKey = provider.provider_key;
      let actualIsCentral = Boolean(provider.is_central);
      let actualIsSplit = Boolean(provider.is_split);
      const apiKey = provider.api_key_encrypted;
      const cleanOrderId = String(order.id).replace(/[^a-zA-Z0-9]/g, "");
      const externalRef = `order_${cleanOrderId}`.slice(0, 32);
      const webhookUrl = actualIsCentral
        ? `${webhookBaseUrl}/${providerKey}/central`
        : `${webhookBaseUrl}/${providerKey}/${tenant.id}`;

      if (providerKey === "mercadopago") {
        const r = await generateMercadoPagoPix(apiKey, amountBRL, order.product_name, externalRef, webhookUrl);
        brcode = r.brcode; paymentId = r.payment_id;
      } else if (providerKey === "pushinpay") {
        const r = await generatePushinPayPix(apiKey, priceCents, webhookUrl);
        brcode = r.brcode; paymentId = r.payment_id;
      } else if (providerKey === "efi" || providerKey === "misticpay" || providerKey === "abacatepay") {
        const pixRes = await fetch(`${process.env.SUPABASE_URL}/functions/v1/generate-pix`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
          body: JSON.stringify({ tenant_id: tenant.id, amount_cents: priceCents, product_name: order.product_name, tx_id: externalRef, provider_key: providerKey, order_id: order.id }),
        });
        const rawText = await pixRes.text();
        let pixData = {};
        try { pixData = JSON.parse(rawText); } catch {}
        if (!pixRes.ok || pixData.error) {
          throw new Error(pixData.error || `Falha no serviço PIX (HTTP ${pixRes.status}): ${rawText.slice(0, 180)}`);
        }
        brcode = pixData.brcode || "";
        paymentId = pixData.payment_id || externalRef;
        if (pixData.provider) providerKey = pixData.provider;
        if (typeof pixData.is_central === "boolean") actualIsCentral = pixData.is_central;
        if (typeof pixData.is_split === "boolean") actualIsSplit = pixData.is_split;
      }

      if (!brcode) {
        throw new Error(`A gateway (${providerKey}) não retornou um código PIX Copia e Cola válido.`);
      }

      await updateOrderStatus(order.id, "pending_payment", { payment_id: paymentId, payment_provider: providerKey, is_split: actualIsSplit, pix_brcode: brcode });

      const provLabel = actualIsCentral
        ? (providerKey === "misticpay" ? "Pix – MisticPay (Split)"
          : providerKey === "pushinpay" ? "Pix – PushinPay (Split)"
          : providerKey === "efi" ? "Pix – Efi Bank (Split)"
          : providerKey === "abacatepay" ? "Pix – AbacatePay (Split)"
          : `Pix – ${providerKey} (Split)`)
        : (providerKey === "pushinpay" ? "Pix – PushinPay"
          : providerKey === "efi" ? "Pix – Efi Bank"
          : providerKey === "mercadopago" ? "Pix – Mercado Pago"
          : providerKey === "misticpay" ? "Pix – Mistic Pay"
          : providerKey === "abacatepay" ? "Pix – AbacatePay"
          : `Pix – ${providerKey}`);

      await sendLog(interaction.guild, tenant, {
        title: "🆕 Pedido solicitado",
        description: `Usuário <@${order.discord_user_id}> solicitou um pedido.`,
        color: 0xFEE75C,
        fields: [
          { name: "**Detalhes**", value: `\`1x ${order.product_name} | ${formatBRL(priceCents)}\``, inline: false },
          { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
          { name: "**Forma de Pagamento**", value: `\`💎 ${provLabel}\``, inline: false },
        ],
        user: interaction.user,
        order: order,
        productName: order.product_name,
        totalCents: priceCents,
        labelTotal: "VALOR A PAGAR"
      });
    } else {
      // Check if Split mode is active for this tenant: if active, never allow static PIX
      const splitActive = await isSplitWalletActive(tenant.id);
      if (splitActive) {
        return updateLoadingOrSend(
          buildStatusCardPayload({
            title: "❌ Gateway Central Indisponível",
            description: "O modo Split da plataforma está ativo, mas o gateway central não pôde gerar o pagamento. Por favor, verifique as credenciais da Landing Page ou contate o suporte.",
          })
        );
      }

      // Fetch fresh pix_key from tenant in case it was recently updated in dashboard
      const { data: freshTenant } = await supabase
        .from("tenants")
        .select("name, pix_key")
        .eq("id", tenant.id)
        .maybeSingle();
      const activePixKey = freshTenant?.pix_key || tenant.pix_key;

      // Static PIX (allowed for Paid Plan tenants when no dynamic gateway is active)
      if (!activePixKey) {
        return updateLoadingOrSend(
          buildStatusCardPayload({
            title: "❌ Erro",
            description: "Nenhum método de pagamento configurado.",
          })
        );
      }
      brcode = generateStaticBRCode(activePixKey, freshTenant?.name || tenant.name || "Loja", amountBRL, `PED${order.order_number}`);
      await updateOrderStatus(order.id, "pending_payment", { payment_provider: "static_pix", pix_brcode: brcode });

      const storeConfig = await getStoreConfig(tenant.id);
      const approvalRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`approve_order:${order.id}`).setLabel("Aprovar Pagamento").setEmoji("✅").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`reject_order:${order.id}`).setLabel("Recusar").setEmoji("❌").setStyle(ButtonStyle.Danger),
      );

      await sendLog(interaction.guild, tenant, {
        title: "🆕 Pedido solicitado",
        description: `Usuário <@${order.discord_user_id}> solicitou um pedido.`,
        color: 0xFEE75C,
        fields: [
          { name: "**Detalhes**", value: `\`1x ${order.product_name} | ${formatBRL(priceCents)}\``, inline: false },
          { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
          { name: "**Forma de Pagamento**", value: "`💎 Pix – Estático`", inline: false },
        ],
        components: [approvalRow],
        storeConfig,
        user: interaction.user,
        order: order,
        productName: order.product_name,
        totalCents: priceCents,
        labelTotal: "VALOR A PAGAR"
      });
    }

    // Send PIX rounded Components V2 Container
    const storeConfig = await getStoreConfig(tenant.id);
    const storeName = storeConfig?.store_title || tenant.name || "Loja";
    const timeoutMin = storeConfig?.payment_timeout_minutes || 30;
    const qrLogoUrl = storeConfig?.qr_code_logo_url;
    const qrStyle = storeConfig?.qr_code_style || "classic";

    let qrAttachment = await generateStyledQrAttachment(brcode, qrStyle, qrLogoUrl);
    let qrImageUrl = qrAttachment ? "attachment://qrcode.png" : "";

    const { date: paymentDate, time: paymentTime } = formatDateTime();
    const pixFooterText = resolvePixFooter(storeConfig, {
      storeName,
      productName: order.product_name,
      orderNumber: order.order_number,
      timeoutMin,
      date: paymentDate,
      time: paymentTime,
      username: order.discord_username || "",
    });

    // Buttons: copy + confirm (only for static PIX) + cancel
    const copyBtn = new ButtonBuilder()
      .setCustomId(`copy_pix:${order.id}`)
      .setLabel("Código copia e cola")
      .setEmoji("📋")
      .setStyle(ButtonStyle.Secondary);

    const cancelBtn = new ButtonBuilder()
      .setCustomId(`checkout_cancel:${order.id}`)
      .setLabel("Cancelar")
      .setStyle(ButtonStyle.Danger);

    let pixRow;
    if (!provider) {
      // Static PIX: show confirm button for manual approval
      const confirmBtn = new ButtonBuilder()
        .setCustomId(`approve_order:${order.id}`)
        .setLabel("Confirmar pagamento")
        .setEmoji("✅")
        .setStyle(ButtonStyle.Success);
      pixRow = new ActionRowBuilder().addComponents(copyBtn, confirmBtn, cancelBtn);
    } else {
      pixRow = new ActionRowBuilder().addComponents(copyBtn, cancelBtn);
    }

    const makePixPayload = (imgUrl, attachment = null) => {
      const payload = buildPixPaymentPayload({
        title: "Pagamento via PIX criado",
        brcode,
        qrImageUrl: imgUrl || null,
        footer: pixFooterText,
        components: [pixRow],
      });
      if (attachment) payload.files = [attachment];
      return payload;
    };

    let sentPixMsg;
    try {
      sentPixMsg = await updateLoadingOrSend(makePixPayload(qrImageUrl, qrAttachment));
    } catch (uploadErr) {
      const errText = String(uploadErr?.message || uploadErr || "");
      const isUploadBlocked =
        uploadErr?.code === 400001 ||
        uploadErr?.code === 50013 ||
        uploadErr?.code === 50001 ||
        /400001|file uploads|attach|Missing Access|Missing Permissions|403/i.test(errText);

      if (!isUploadBlocked || !qrAttachment) {
        throw uploadErr;
      }

      console.warn(`[goToPayment] Upload de anexo bloqueado na guild ${channel?.guildId || "?"} (${errText}). Usando fallback sem anexo.`);
      const externalQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=${encodeURIComponent(brcode)}`;
      try {
        sentPixMsg = await updateLoadingOrSend(makePixPayload(externalQrUrl, null));
      } catch (_qrUrlErr) {
        sentPixMsg = await updateLoadingOrSend(makePixPayload(null, null));
      }
    }
    if (sentPixMsg?.id) {
      await updateOrderStatus(order.id, "pending_payment", { pix_message_id: sentPixMsg.id }).catch(() => {});
    }

    // ── Start payment polling for providers without reliable webhooks ──
    if (provider && provider.provider_key) {
      startPaymentPolling(order.id, tenant.id, channel, tenant, timeoutMin);
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error(`[goToPayment] Failed for order ${order.id} (tenant ${tenant.id}):`, err);
    const isDiscordError = /Discord REST|400001|file uploads/i.test(rawMsg);
    const isAuthError = !isDiscordError && /401|403|unauthorized|invalid_token|credentials/i.test(rawMsg);
    const hint = isAuthError
      ? "\n\n🔑 As credenciais da gateway de pagamento parecem inválidas ou expiradas. O administrador da loja deve verificar **Configurações > Gateways** ou ativar a **Carteira Global (Split)** no painel."
      : "";
    await updateLoadingOrSend(
      buildStatusCardPayload({
        title: "❌ Erro ao gerar QR Code PIX",
        description: `Não foi possível gerar o pagamento agora.\n\`\`\`${rawMsg.slice(0, 300)}\`\`\`${hint}`,
      })
    ).catch(() => {});
  }
}

// ── Payment Polling ──
// Polls check-payment-status edge function every 10s until paid, canceled, or timeout
async function startPaymentPolling(orderId, tenantId, channel, tenant, timeoutMin = 30) {
  const maxAttempts = Math.floor((timeoutMin * 60) / 10); // poll every 10 seconds
  let attempts = 0;

  const poll = async () => {
    attempts++;
    if (attempts > maxAttempts) {
      console.log(`[POLLING] Timeout for order ${orderId} after ${attempts} attempts`);
      return;
    }

    try {
      // Check if order is still pending
      const currentOrder = await getOrder(orderId);
      if (!currentOrder || currentOrder.status !== "pending_payment") {
        console.log(`[POLLING] Order ${orderId} no longer pending: ${currentOrder?.status}`);
        return;
      }

      const res = await fetch(`${process.env.SUPABASE_URL}/functions/v1/check-payment-status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({ order_id: orderId, tenant_id: tenantId }),
      });

      if (res.ok) {
        const data = await res.json();
        console.log(`[POLLING] Order ${orderId} attempt ${attempts}: ${JSON.stringify(data)}`);

        if (data.status === "paid" && data.changed) {
          console.log(`[POLLING] Payment confirmed for order ${orderId}!`);
          // Trigger automation + send log from bot side
          try {
            const paidOrder = await getOrder(orderId);
            if (paidOrder) {
              await triggerAutomation(tenantId, "order_paid", {
                discord_user_id: paidOrder.discord_user_id,
                discord_username: paidOrder.discord_username,
                order_id: orderId,
                order_number: paidOrder.order_number,
                product_name: paidOrder.product_name,
                total_cents: paidOrder.total_cents,
              });

              // Log: Pagamento confirmado
              const paidTenant = await require("../supabase").getTenantByGuild(null) || tenant;
              await sendLog(null, { id: tenantId, name: paidTenant?.name || tenant?.name || "Loja", logo_url: paidTenant?.logo_url || tenant?.logo_url }, {
                title: "💰 Pagamento confirmado",
                description: `Usuário <@${paidOrder.discord_user_id}> teve o pagamento confirmado.`,
                color: 0x57F287,
                fields: [
                  { name: "**Detalhes**", value: `\`${paidOrder.product_name} | ${formatBRL(paidOrder.total_cents)}\``, inline: false },
                  { name: "**Pedido**", value: `\`#${paidOrder.order_number}\``, inline: true },
                  { name: "**ID do Pedido**", value: `\`${orderId}\``, inline: false },
                ],
              });
            }
          } catch (e) {
            console.error("[POLLING] Automation trigger error:", e.message);
          }
          return; // Stop polling - delivery was triggered by the edge function
        }
      }
    } catch (e) {
      console.error(`[POLLING] Error checking order ${orderId}:`, e.message);
    }

    // Schedule next poll
    setTimeout(poll, 10000);
  };

  // Start polling after 10 seconds (give webhook a chance first)
  setTimeout(poll, 10000);
}

// ── Staff Permission Check ──
async function isStaffMember(interaction, tenant) {
  const member = interaction.member;
  if (!member) return false;

  // Discord Administrator always allowed
  if (member.permissions && member.permissions.has(PermissionFlagsBits.Administrator)) return true;

  // Fetch configured staff roles for this tenant
  const storeConfig = await getStoreConfig(tenant.id);
  let staffRoleIds = [];
  if (storeConfig?.ticket_staff_role_id) {
    staffRoleIds = storeConfig.ticket_staff_role_id.split(',').map(s => s.trim()).filter(Boolean);
  } else {
    const { data: fallbackRoles } = await supabase
      .from("tenant_roles")
      .select("discord_role_id")
      .eq("tenant_id", tenant.id)
      .or("can_manage_app.eq.true,can_manage_permissions.eq.true,can_manage_store.eq.true,can_manage_stock.eq.true,can_manage_resources.eq.true,can_manage_protection.eq.true");
    staffRoleIds = (fallbackRoles || []).map(r => r.discord_role_id);
  }

  return member.roles && member.roles.cache && member.roles.cache.some(r => staffRoleIds.includes(r.id));
}

// ── Approve Order ──
async function approveOrder(interaction, tenant, orderId) {
  // ✅ SECURITY: only staff/admins may confirm a payment
  const hasPermission = await isStaffMember(interaction, tenant);
  if (!hasPermission) {
    return interaction.reply({
      content: "❌ Você não tem permissão para confirmar manualmente este pedido.",
      ephemeral: true,
    });
  }

  await interaction.deferUpdate();
  const order = await getOrder(orderId);
  if (!order) return interaction.followUp({ content: "❌ Pedido não encontrado.", ephemeral: true });
  if (order.status !== "pending_payment") return interaction.followUp({ content: `ℹ️ Pedido #${order.order_number} já processado.`, ephemeral: true });

  await updateOrderStatus(orderId, "paid", { payment_provider: "static_pix" });
  await deliverOrder(orderId, order.tenant_id);

  // Trigger automation
  await triggerAutomation(order.tenant_id, "order_paid", {
    discord_user_id: order.discord_user_id, discord_username: order.discord_username,
    order_id: orderId, order_number: order.order_number,
    product_name: order.product_name, total_cents: order.total_cents,
  });

  // DM buyer
  try {
    const storeName = tenant?.bot_name || tenant?.name || "Loja";
    const storeAvatar = tenant?.bot_avatar_url || tenant?.logo_url || null;

    await sendDmV2(
      interaction.client,
      order.discord_user_id,
      buildStatusCardPayload({
        title: `✅ Pagamento Confirmado • ${storeName}`,
        description: `Seu pedido **#${order.order_number}** (${order.product_name}) em **${storeName}** foi aprovado!\nSeu produto será entregue em instantes.`,
        thumbnailUrl: storeAvatar || null,
        footer: storeName,
      })
    );
  } catch {}

  await sendInteractionV2(
    interaction,
    "editReply",
    buildStatusCardPayload({
      title: "✅ Pedido Aprovado",
      subtitle: `Pedido #${order.order_number} aprovado por <@${interaction.user.id}>`,
      detailLines: [
        `**📦 Produto:** ${order.product_name}`,
        `**💰 Valor:** \`${formatBRL(order.total_cents)}\` · **👤 Comprador:** <@${order.discord_user_id}>`,
      ],
      components: [],
    }),
    { ephemeral: false }
  );

  // Log: Pedido aprovado
  const buyerUser = await interaction.client.users.fetch(order.discord_user_id).catch(() => null);
  await sendLog(interaction.guild, tenant, {
    title: "✅ Pedido aprovado",
    description: `Pedido **#${order.order_number}** aprovado por <@${interaction.user.id}>.`,
    color: 0x57F287,
    fields: [
      { name: "**Detalhes**", value: `\`1x ${order.product_name} | ${formatBRL(order.total_cents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
      { name: "**Comprador**", value: `<@${order.discord_user_id}>`, inline: false },
    ],
    user: buyerUser || interaction.user,
    order,
    productName: order.product_name,
    totalCents: order.total_cents,
    labelTotal: "VALOR PAGO",
  });
}

// ── Reject Order ──
async function rejectOrder(interaction, tenant, orderId) {
  // ✅ SECURITY: only staff/admins may reject a payment
  const hasPermission = await isStaffMember(interaction, tenant);
  if (!hasPermission) {
    return interaction.reply({
      content: "❌ Você não tem permissão para recusar este pedido.",
      ephemeral: true,
    });
  }

  await interaction.deferUpdate();
  const order = await getOrder(orderId);
  if (!order) return interaction.followUp({ content: "❌ Pedido não encontrado.", ephemeral: true });
  if (order.status !== "pending_payment") return interaction.followUp({ content: `ℹ️ Pedido #${order.order_number} já processado.`, ephemeral: true });

  await updateOrderStatus(orderId, "canceled");

  try {
    const storeName = tenant?.bot_name || tenant?.name || "Loja";
    const storeAvatar = tenant?.bot_avatar_url || tenant?.logo_url || null;

    await sendDmV2(
      interaction.client,
      order.discord_user_id,
      buildStatusCardPayload({
        title: `❌ Pedido Recusado • ${storeName}`,
        description: `Seu pedido **#${order.order_number}** (${order.product_name}) em **${storeName}** foi recusado.`,
        thumbnailUrl: storeAvatar || null,
        footer: storeName,
      })
    );
  } catch {}

  await sendInteractionV2(
    interaction,
    "editReply",
    buildStatusCardPayload({
      title: "❌ Pedido Recusado",
      subtitle: `Pedido #${order.order_number} recusado por <@${interaction.user.id}>`,
      detailLines: [
        `**📦 Produto:** ${order.product_name}`,
        `**👤 Comprador:** <@${order.discord_user_id}>`,
      ],
      components: [],
    }),
    { ephemeral: false }
  );

  // Log: Pedido recusado
  const buyerObj = await interaction.client.users.fetch(order.discord_user_id).catch(() => null);
  await sendLog(interaction.guild, tenant, {
    title: "🚫 Pedido recusado",
    description: `Pedido **#${order.order_number}** recusado por <@${interaction.user.id}>.`,
    color: 0xED4245,
    fields: [
      { name: "**Detalhes**", value: `\`1x ${order.product_name} | ${formatBRL(order.total_cents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
      { name: "**Comprador**", value: `<@${order.discord_user_id}>`, inline: false },
    ],
    user: buyerObj || interaction.user,
    order: order,
    productName: order.product_name,
    totalCents: order.total_cents,
    labelTotal: "VALOR"
  });
}

// ── Cancel Order ──
async function cancelOrder(interaction, tenant, orderId) {
  await interaction.deferUpdate();
  const order = await getOrder(orderId);
  if (!order) return;

  if (order.status === "pending_payment") {
    await updateOrderStatus(orderId, "canceled");
  }

  const channel = interaction.channel;
  const cancelStoreConfig = await getStoreConfig(tenant.id);
  await sendWithIdentity(
    channel,
    tenant,
    buildStatusCardPayload({
      title: "❌ Compra Cancelada",
      description: `Pedido **#${order.order_number}** foi cancelado.\nO tópico será arquivado em instantes.`,
    })
  );

  // Log: Pedido cancelado pelo cliente
  const buyerObj2 = await interaction.client.users.fetch(order.discord_user_id).catch(() => null);
  await sendLog(interaction.guild, tenant, {
    title: "🗑️ Pedido cancelado",
    description: `Usuário <@${order.discord_user_id}> cancelou o pedido.`,
    fields: [
      { name: "**Detalhes**", value: `\`1x ${order.product_name} | ${formatBRL(order.total_cents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
    ],
    storeConfig: cancelStoreConfig,
    user: buyerObj2 || interaction.user,
    order: order,
    productName: order.product_name,
    totalCents: order.total_cents,
    labelTotal: "VALOR"
  });

  setTimeout(() => {
    channel.setArchived?.(true).catch(() => {});
    channel.setLocked?.(true).catch(() => {});
  }, 3000);
}

// ── Copy PIX ──
async function copyPix(interaction, tenant, orderId) {
  const order = await getOrder(orderId);
  if (!order) return interaction.reply({ content: "❌ Pedido não encontrado.", ephemeral: true });

  // 1. Try to use the saved brcode from the database
  if (order.pix_brcode) {
    return interaction.reply({ content: order.pix_brcode, ephemeral: true });
  }

  // 2. Fallback: regenerate static PIX brcode if tenant has a pix_key
  if (tenant.pix_key) {
    const brcode = generateStaticBRCode(tenant.pix_key, tenant.name || "Loja", order.total_cents / 100, `PED${order.order_number}`);
    return interaction.reply({ content: brcode, ephemeral: true });
  }

  return interaction.reply({ content: "❌ Código PIX não disponível. Copie manualmente da mensagem acima.", ephemeral: true });
}

// ── Coupon Modal ──
async function showCouponModal(interaction, orderId) {
  const modal = new ModalBuilder().setCustomId(`coupon_modal_${orderId}`).setTitle("Usar Cupom");
  const input = new TextInputBuilder().setCustomId("coupon_code").setLabel("Código do Cupom").setStyle(TextInputStyle.Short).setPlaceholder("Digite o código...").setRequired(true).setMaxLength(50);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

// ── Coupon Modal Submit ──
async function handleCouponModal(interaction, tenant, orderId) {
  await interaction.reply({ content: "⏳ Verificando cupom...", ephemeral: true });
  const couponCode = interaction.fields.getTextInputValue("coupon_code").trim().toUpperCase();
  if (!couponCode) return interaction.editReply({ content: "❌ Código inválido." });

  const order = await getOrder(orderId);
  if (!order || order.status !== "pending_payment") return interaction.editReply({ content: "❌ Pedido não encontrado ou já processado." });

  const coupon = await getCoupon(tenant.id, couponCode);
  if (!coupon) return interaction.editReply({ content: "❌ Cupom não encontrado ou inativo." });
  if (coupon.product_id && coupon.product_id !== order.product_id) return interaction.editReply({ content: "❌ Este cupom não é válido para este produto." });

  let discount = coupon.type === "percent" ? Math.floor(order.total_cents * coupon.value / 100) : coupon.value;
  const newTotal = Math.max(0, order.total_cents - discount);

  await updateOrderStatus(order.id, "pending_payment", { total_cents: newTotal, coupon_id: coupon.id });
  await incrementCouponUsage(coupon.id, coupon.used_count);

  await sendWithIdentity(
    interaction.channel,
    tenant,
    buildStatusCardPayload({
      title: "🏷️ Cupom Aplicado!",
      description: `Cupom **${couponCode}** aplicado ao pedido!`,
      detailLines: [
        `**Valor anterior:** ~~${formatBRL(order.total_cents)}~~ → **Novo Total:** \`${formatBRL(newTotal)}\``,
        `**Desconto:** \`-${formatBRL(discount)}\``,
      ],
    })
  );

  await interaction.editReply({ content: "✅ Cupom aplicado!" });

  // Log: Cupom aplicado
  await sendLog(interaction.guild, tenant, {
    title: "🏷️ Cupom aplicado",
    description: `Usuário <@${interaction.user.id}> aplicou um cupom.`,
    fields: [
      { name: "**Cupom**", value: `\`${couponCode}\``, inline: true },
      { name: "**Desconto**", value: `\`-${formatBRL(discount)}\``, inline: true },
      { name: "**Novo Total**", value: `\`${formatBRL(newTotal)}\``, inline: true },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
    ],
  });
}

// ── Quantity Modal ──
async function showQuantityModal(interaction, orderId) {
  const modal = new ModalBuilder().setCustomId(`quantity_modal_${orderId}`).setTitle("Editar Quantidade");
  const input = new TextInputBuilder().setCustomId("quantity_value").setLabel("Quantidade").setStyle(TextInputStyle.Short).setPlaceholder("1").setRequired(true).setMaxLength(3).setValue("1");
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

// ── Quantity Modal Submit ──
async function handleQuantityModal(interaction, tenant, orderId) {
  await interaction.reply({ content: "⏳ Atualizando quantidade...", ephemeral: true });
  const qty = parseInt(interaction.fields.getTextInputValue("quantity_value").trim());
  if (isNaN(qty) || qty < 1 || qty > 99) return interaction.editReply({ content: "❌ Quantidade inválida (1-99)." });

  const order = await getOrder(orderId);
  if (!order || order.status !== "pending_payment") return interaction.editReply({ content: "❌ Pedido não encontrado ou já processado." });

  let unitPrice = order.total_cents;
  if (order.field_id) {
    const { data: field } = await supabase.from("product_fields").select("price_cents").eq("id", order.field_id).single();
    if (field) unitPrice = field.price_cents;
  } else if (order.product_id) {
    const { data: prod } = await supabase.from("products").select("price_cents").eq("id", order.product_id).single();
    if (prod) unitPrice = prod.price_cents;
  }

  const newTotal = unitPrice * qty;
  await updateOrderStatus(order.id, "pending_payment", { total_cents: newTotal, quantity: qty });

  await sendWithIdentity(
    interaction.channel,
    tenant,
    buildStatusCardPayload({
      title: "✏️ Quantidade Atualizada",
      description: `Quantidade atualizada para **${qty}x**.`,
      detailLines: [`**Novo total:** \`${formatBRL(newTotal)}\``],
    })
  );

  await interaction.editReply({ content: `✅ Quantidade atualizada para ${qty}x!` });

  // Log: Quantidade editada
  await sendLog(interaction.guild, tenant, {
    title: "✏️ Quantidade editada",
    description: `Usuário <@${interaction.user.id}> alterou a quantidade do pedido.`,
    fields: [
      { name: "**Produto**", value: `\`${order.product_name}\``, inline: true },
      { name: "**Quantidade**", value: `\`${qty}x\``, inline: true },
      { name: "**Novo Total**", value: `\`${formatBRL(newTotal)}\``, inline: true },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
    ],
    user: interaction.user,
    order: order,
    productName: order.product_name,
    totalCents: newTotal,
    labelTotal: "NOVO VALOR"
  });
}

// ── Mark Delivered ──
async function markDelivered(interaction, tenant, orderId) {
  const modal = new ModalBuilder()
    .setCustomId(`modal_mark_delivered_${orderId}`)
    .setTitle("Confirmar Entrega");

  const input = new TextInputBuilder()
    .setCustomId("delivered_content")
    .setLabel("Produto para enviar na DM (Opcional)")
    .setPlaceholder("Cole o produto aqui. Deixe vazio p/ não enviar DM.")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(4000);

  modal.addComponents(new ActionRowBuilder().addComponents(input));

  await interaction.showModal(modal);
}

// ── Handle Mark Delivered Modal ──
async function handleMarkDeliveredModal(interaction, tenant, orderId) {
  await interaction.deferUpdate();
  const order = await getOrder(orderId);
  if (!order) return;

  const content = interaction.fields.getTextInputValue("delivered_content");

  await updateOrderStatus(orderId, "delivered", {
    checkout_thread_archive_at: null,
    checkout_thread_archived_at: null,
    checkout_thread_archive_attempts: 0,
    checkout_thread_archive_error: null,
  });

  // Update ticket to delivered
  await supabase
    .from("tickets")
    .update({ status: "delivered", updated_at: new Date().toISOString() })
    .eq("order_id", orderId);

  // ── Decrement manual stock ──
  if (order.product_id) {
    try {
      const { data: prod } = await supabase
        .from("products")
        .select("stock, auto_delivery, infinite_stock")
        .eq("id", order.product_id)
        .single();

      // Only decrement for manual delivery products without infinite_stock (auto_delivery uses product_stock_items)
      if (prod && !prod.auto_delivery && !prod.infinite_stock) {
        const newStock = Math.max(0, (prod.stock || 0) - 1);
        await supabase
          .from("products")
          .update({ stock: newStock, updated_at: new Date().toISOString() })
          .eq("id", order.product_id);

        // Sync Discord product embed (fire-and-forget)
        const supabaseUrl = process.env.SUPABASE_URL?.replace(/^"|"$/g, "").trim() || "https://iwotvdfxppjwasywrbmw.supabase.co";
        fetch(`${supabaseUrl}/functions/v1/send-webhook-message`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({ action: "sync", tenant_id: order.tenant_id, product_id: order.product_id }),
        }).catch((e) => console.error("[markDelivered] Falha ao sincronizar embed do produto:", e.message));
      }
    } catch (e) {
      console.error("[markDelivered] Erro ao decrementar estoque:", e.message);
    }
  }

  if (content && content.trim() !== "") {
    try {
      const storeName = tenant?.bot_name || tenant?.name || "Loja";
      const storeAvatar = tenant?.bot_avatar_url || tenant?.logo_url || null;

      await sendDmV2(
        interaction.client,
        order.discord_user_id,
        buildStatusCardPayload({
          title: `📦 Pedido Entregue • ${storeName}`,
          description: `Olá! Seu pedido **#${order.order_number}** em **${storeName}** foi entregue com sucesso.`,
          detailLines: [
            `**Produto:** ${order.product_name}`,
            `\`\`\`\n${content}\n\`\`\``,
          ],
          thumbnailUrl: storeAvatar || null,
          footer: storeName,
        })
      );
    } catch (err) {
      console.log("Failed to send DM for manual delivery:", err);
    }
  }

  await sendWithIdentity(
    interaction.channel,
    tenant,
    buildStatusCardPayload({
      title: "✅ Entrega Confirmada",
      description: `Pedido **#${order.order_number}** marcado como entregue por <@${interaction.user.id}>.`,
    })
  );

  await sendInteractionV2(
    interaction,
    "editReply",
    buildStatusCardPayload({
      title: "✅ Pedido Entregue",
      description: `Pedido **#${order.order_number}** (${order.product_name}) entregue.\nO carrinho será fechado em 10 segundos.`,
      components: [],
    }),
    { ephemeral: false }
  );

  // Schedule Discord.js thread archive + ticket channel delete in 10 seconds
  setTimeout(async () => {
    try {
      let channelClosed = false;

      // 1. Close/delete the ticket channel linked to this order (support ticket)
      try {
        const { data: ticket } = await supabase
          .from("tickets")
          .select("discord_channel_id")
          .eq("order_id", orderId)
          .maybeSingle();

        if (ticket?.discord_channel_id) {
          const ticketChannel = await interaction.client.channels.fetch(ticket.discord_channel_id).catch(() => null);
          if (ticketChannel) {
            channelClosed = true;
            if (ticketChannel.isThread?.()) {
              await ticketChannel.setLocked(true).catch(() => {});
              await ticketChannel.setArchived(true).catch(() => {});
            } else {
              await ticketChannel.delete("Entrega confirmada - ticket fechado automaticamente").catch(() => {});
            }
          }
        }
      } catch (err) {
        // ignore errors
      }

      // 2. Archive the checkout thread (sempre fecha, mesmo se ticket já fechado acima)
      if (order.checkout_thread_id) {
        try {
          const thread = await interaction.client.channels.fetch(order.checkout_thread_id).catch(() => null);
          if (thread && thread.isThread()) {
            channelClosed = true;
            await thread.setLocked(true).catch(() => {});
            await thread.setArchived(true).catch(() => {});
          }
        } catch (err) {
          // ignore errors
        }
      }

      // 3. Fallback: close the interaction channel if it's a thread/ticket and nothing was closed yet
      if (!channelClosed && interaction.channel) {
        try {
          const ch = interaction.channel;
          if (ch.isThread?.()) {
            await ch.setLocked(true).catch(() => {});
            await ch.setArchived(true).catch(() => {});
          } else if (ch.deletable) {
            await ch.delete("Entrega confirmada - ticket fechado automaticamente").catch(() => {});
          }
        } catch (err) {
          // ignore errors
        }
      }
    } catch (err) {
      // ignore errors
    }
  }, 10000);

  // Send closing notice in the checkout thread (if interaction came from a different channel like logs)
  if (order.checkout_thread_id && interaction.channel?.id !== order.checkout_thread_id) {
    try {
      const checkoutThread = await interaction.client.channels.fetch(order.checkout_thread_id).catch(() => null);
      if (checkoutThread) {
        await sendV2ViaChannel(
          checkoutThread,
          buildStatusCardPayload({
            title: "✅ Pedido Entregue",
            description: `Pedido **#${order.order_number}** (${order.product_name}) entregue.\nEste carrinho será fechado em 10 segundos.`,
          })
        ).catch(() => {});
      }
    } catch (err) {
      // ignore
    }
  }

  // Log: Entrega manual confirmada
  const buyerObj = await interaction.client.users.fetch(order.discord_user_id).catch(() => null);
  await sendLog(interaction.guild, tenant, {
    title: "📦 Entrega manual confirmada",
    description: `Pedido **#${order.order_number}** marcado como entregue por <@${interaction.user.id}>.`,
    color: 0x57F287,
    fields: [
      { name: "**Detalhes**", value: `\`${order.product_name} | ${formatBRL(order.total_cents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
      { name: "**Comprador**", value: `<@${order.discord_user_id}>`, inline: false },
    ],
    user: buyerObj || interaction.user,
    order: order,
    productName: order.product_name,
    totalCents: order.total_cents,
    labelTotal: "VALOR PAGO"
  });
}

// ── Cancel Manual ──
async function cancelManual(interaction, tenant, orderId) {
  await interaction.deferUpdate();
  const order = await getOrder(orderId);
  if (!order) return;

  await updateOrderStatus(orderId, "canceled");

  try {
    const storeName = tenant?.bot_name || tenant?.name || "Loja";
    const storeAvatar = tenant?.bot_avatar_url || tenant?.logo_url || null;

    await sendDmV2(
      interaction.client,
      order.discord_user_id,
      buildStatusCardPayload({
        title: `❌ Pedido Cancelado • ${storeName}`,
        description: `Seu pedido **#${order.order_number}** (${order.product_name}) em **${storeName}** foi cancelado.`,
        thumbnailUrl: storeAvatar || null,
        footer: storeName,
      })
    );
  } catch {}

  await sendInteractionV2(
    interaction,
    "editReply",
    buildStatusCardPayload({
      title: "❌ Pedido Cancelado",
      description: `Pedido **#${order.order_number}** cancelado por <@${interaction.user.id}>.`,
      components: [],
    }),
    { ephemeral: false }
  );

  // Log: Cancelamento manual pelo admin
  const buyerObj2 = await interaction.client.users.fetch(order.discord_user_id).catch(() => null);
  await sendLog(interaction.guild, tenant, {
    title: "⛔ Cancelamento manual",
    description: `Pedido **#${order.order_number}** cancelado manualmente por <@${interaction.user.id}>.`,
    color: 0xED4245,
    fields: [
      { name: "**Detalhes**", value: `\`${order.product_name} | ${formatBRL(order.total_cents)}\``, inline: false },
      { name: "**ID do Pedido**", value: `\`${order.id}\``, inline: false },
      { name: "**Comprador**", value: `<@${order.discord_user_id}>`, inline: false },
    ],
    user: buyerObj2 || interaction.user,
    order: order,
    productName: order.product_name,
    totalCents: order.total_cents,
    labelTotal: "VALOR"
  });
}

// ── Copy Delivered ──
async function copyDelivered(interaction, tenant, orderId) {
  // Defer immediately to avoid Discord's 3s timeout while Supabase queries run
  await interaction.deferReply({ ephemeral: true });

  const order = await getOrder(orderId);
  if (!order) return interaction.editReply({ content: "❌ Pedido não encontrado." });

  const { data: items } = await supabase.from("product_stock_items").select("content")
    .eq("product_id", order.product_id).eq("tenant_id", order.tenant_id)
    .eq("delivered_to", order.discord_user_id).eq("delivered", true)
    .order("delivered_at", { ascending: false }).limit(10);

  if (!items?.length) return interaction.editReply({ content: "❌ Nenhum conteúdo entregue encontrado." });

  const TXT_PREFIX = "__TXT_FILE__:";
  const files = [];
  const plainLines = [];

  for (let idx = 0; idx < items.length; idx++) {
    const raw = String(items[idx].content || "");
    if (raw.startsWith(TXT_PREFIX)) {
      try {
        const parsed = JSON.parse(raw.slice(TXT_PREFIX.length));
        if (parsed && typeof parsed.content === "string") {
          const fname = String(parsed.filename || `arquivo-${idx + 1}.txt`).replace(/[^a-zA-Z0-9._-]/g, "_");
          files.push(new AttachmentBuilder(Buffer.from(parsed.content, "utf-8"), { name: fname.endsWith(".txt") ? fname : `${fname}.txt` }));
          continue;
        }
      } catch {}
    }
    plainLines.push(raw);
  }

  if (files.length > 0 && plainLines.length === 0) {
    return interaction.editReply({
      content: "📄 **Arquivo(s) TXT entregue(s):**",
      files,
    });
  }

  const content = plainLines.join("\n");
  return interaction.editReply({
    content: `📋 **Produto entregue:**\n\`\`\`\n${content.slice(0, 1850)}\n\`\`\``,
    files: files.length > 0 ? files : undefined,
  });
}

// ── View Variations ──
async function viewVariations(interaction, tenant, productId) {
  const { data: product } = await supabase.from("products").select("name, tenant_id").eq("id", productId).single();
  if (!product) return interaction.reply({ content: "❌ Produto não encontrado.", ephemeral: true });

  const fields = await getProductFields(productId, product.tenant_id);
  if (!fields.length) return interaction.reply({ content: "Este produto não tem variações.", ephemeral: true });

  const fieldLines = fields.map((f) => {
    const emoji = f.emoji || "•";
    const desc = f.description ? ` - ${f.description}` : "";
    return `${emoji} **${f.name}** — ${formatBRL(f.price_cents)}${desc}`;
  });

  return sendInteractionV2(
    interaction,
    "reply",
    buildStatusCardPayload({
      title: `📋 Variações de ${product.name}`,
      description: fieldLines.join("\n"),
      ephemeral: true,
    }),
    { ephemeral: true }
  );
}

// ── View Details ──
async function viewDetails(interaction, tenant, productId) {
  const products = await getProducts(tenant.id, false);
  const product = products.find((p) => p.id === productId);
  if (!product) return interaction.reply({ content: "❌ Produto não encontrado.", ephemeral: true });

  const fields = await getProductFields(productId, tenant.id);

  const autoDeliveryText = product.auto_delivery ? "⚡ **Entrega Automática!**\n\n" : "";
  const detailLines = [
    `**💰 Preço:** \`${formatBRL(product.price_cents)}\` · **📦 Tipo:** \`${product.type === "digital_auto" ? "Digital" : product.type === "service" ? "Serviço" : "Híbrido"}\``,
  ];

  if (product.show_stock && product.stock !== null) {
    detailLines.push(`**📊 Estoque:** \`${product.stock} disponíveis\``);
  }
  if (fields.length > 0) {
    detailLines.push(`**📋 Variações:** \`${fields.length} opções disponíveis\``);
  }

  return sendInteractionV2(
    interaction,
    "reply",
    buildStatusCardPayload({
      title: `ℹ️ ${product.name}`,
      description: `${autoDeliveryText}${product.description || "Sem descrição."}`,
      detailLines,
      imageUrl: product.banner_url ? applyCdn(product.banner_url) : null,
      thumbnailUrl: product.icon_url ? applyCdn(product.icon_url) : null,
      ephemeral: true,
    }),
    { ephemeral: true }
  );
}

module.exports = {
  startCheckout, selectVariation, processPurchase,
  goToPayment, approveOrder, rejectOrder, cancelOrder,
  copyPix, showCouponModal, handleCouponModal,
  showQuantityModal, handleQuantityModal,
  markDelivered, handleMarkDeliveredModal, cancelManual, copyDelivered,
  viewVariations, viewDetails,
};
