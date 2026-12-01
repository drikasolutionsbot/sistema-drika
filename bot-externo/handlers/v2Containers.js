const IS_COMPONENTS_V2_FLAG = 32768;
const EPHEMERAL_FLAG = 64;

function normalizeComponent(comp) {
  if (!comp) return comp;
  return typeof comp.toJSON === "function" ? comp.toJSON() : comp;
}

function normalizeComponents(components) {
  if (!Array.isArray(components)) return [];
  return components.filter(Boolean).map(normalizeComponent);
}

function formatHeading(title) {
  const clean = String(title || "").trim();
  if (!clean) return "";
  return /^#{1,3}\s/.test(clean) ? clean : `### ${clean}`;
}

function isValidMediaUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith("attachment://");
}

/**
 * Builds a Discord Components V2 rounded dark Container (`type: 17`)
 * omitting `accent_color` by default so all 4 corners keep subtle rounded borders.
 */
function buildRoundedContainer({
  title,
  subtitle,
  bodyLines = [],
  detailLines = [],
  imageUrl = null,
  imageDescription = null,
  thumbnailUrl = null,
  footer = null,
  accentColor = undefined,
} = {}) {
  const containerComponents = [];

  const headerLines = [];
  const heading = formatHeading(title);
  if (heading) headerLines.push(heading);
  if (subtitle && String(subtitle).trim()) {
    const cleanSub = String(subtitle).trim();
    headerLines.push(/^[>»]/.test(cleanSub) ? cleanSub : `» ${cleanSub}`);
  }
  const cleanBody = (bodyLines || []).map((l) => (l === null || l === undefined ? "" : String(l))).filter((l) => l !== null);
  const bodyBlock = cleanBody.join("\n").trim();

  const introBlock = [headerLines.join("\n"), bodyBlock].filter(Boolean).join("\n\n").trim();

  const safeThumbUrl = isValidMediaUrl(thumbnailUrl) ? String(thumbnailUrl).trim() : null;
  const safeImageUrl = isValidMediaUrl(imageUrl) ? String(imageUrl).trim() : null;

  if (introBlock) {
    const textComp = { type: 10, content: introBlock.slice(0, 3900) };
    if (safeThumbUrl) {
      containerComponents.push({
        type: 9,
        components: [textComp],
        accessory: { type: 11, media: { url: safeThumbUrl } },
      });
    } else {
      containerComponents.push(textComp);
    }
  } else if (safeThumbUrl) {
    containerComponents.push({
      type: 12,
      items: [{ media: { url: safeThumbUrl } }],
    });
  }

  const cleanDetails = (detailLines || [])
    .filter((l) => l !== null && l !== undefined)
    .map((l) => String(l))
    .join("\n")
    .trim();

  if (cleanDetails) {
    if (containerComponents.length > 0) {
      containerComponents.push({ type: 14, divider: true, spacing: 1 });
    }
    containerComponents.push({
      type: 10,
      content: cleanDetails.slice(0, 3900),
    });
  }

  if (safeImageUrl) {
    containerComponents.push({
      type: 12,
      items: [
        {
          media: { url: safeImageUrl },
          ...(imageDescription ? { description: String(imageDescription).slice(0, 256) } : {}),
        },
      ],
    });
  }

  if (footer && String(footer).trim()) {
    containerComponents.push({
      type: 10,
      content: `-# ${String(footer).trim()}`.slice(0, 1000),
    });
  }

  // Fallback safeguard: Discord requires at least one child inside a Container
  if (containerComponents.length === 0) {
    containerComponents.push({ type: 10, content: "\u200b" });
  }

  const container = {
    type: 17,
    components: containerComponents,
  };

  if (typeof accentColor === "number" && Number.isFinite(accentColor)) {
    container.accent_color = accentColor;
  }

  return container;
}

/**
 * Wraps a rounded Container and external ActionRows in a Components V2 payload.
 */
function buildV2Payload(container, { components = [], ephemeral = false, allowedMentions, files } = {}) {
  const flags = ephemeral ? IS_COMPONENTS_V2_FLAG | EPHEMERAL_FLAG : IS_COMPONENTS_V2_FLAG;
  const payload = {
    flags,
    components: [container, ...normalizeComponents(components)],
  };
  if (allowedMentions !== undefined) {
    payload.allowedMentions = allowedMentions;
    payload.allowed_mentions = allowedMentions;
  }
  if (files !== undefined) {
    payload.files = files;
  }
  return payload;
}

/**
 * Builds the checkout cart review message payload with rounded container and action buttons below.
 */
function buildCartReviewPayload({
  title = "Carrinho de Compras",
  subtitle = "Revise os itens do seu pedido antes de prosseguir.",
  productName,
  fieldName = null,
  quantity = 1,
  unitPriceFormatted,
  totalFormatted,
  subtotalFormatted,
  paymentMethod = "PIX",
  footer = null,
  components = [],
  allowedMentions = { parse: [] },
} = {}) {
  const safeQty = Math.max(1, Number(quantity) || 1);
  const itemLine = fieldName
    ? `• ${safeQty}x **${productName}** — \`${fieldName}\``
    : `• ${safeQty}x **${productName}**`;

  const detailLines = [
    `**Itens:** \`${safeQty}\` · **Subtotal:** \`${subtotalFormatted || totalFormatted}\` · **Total:** \`${totalFormatted}\``,
    `**Preço unitário:** \`${unitPriceFormatted}\` · **Pagamento:** \`${paymentMethod}\``,
    "",
    "### Itens no carrinho",
    itemLine,
  ];

  const container = buildRoundedContainer({
    title: title.startsWith("🛒") ? title : `🛒 ${title}`,
    subtitle,
    detailLines,
    footer,
  });

  return buildV2Payload(container, { components, allowedMentions });
}

/**
 * Builds the PIX payment message payload with rounded container, summary, optional QR gallery, and action rows below.
 */
function buildPixPaymentPayload({
  title = "💠 Pagamento PIX",
  statusText = "Aguardando confirmação de pagamento.",
  productName,
  quantity = 1,
  subtotalFormatted,
  totalFormatted,
  timeoutMin = 30,
  qrImageUrl = null,
  footer = null,
  components = [],
} = {}) {
  const safeQty = Math.max(1, Number(quantity) || 1);
  const detailLines = [
    `**Subtotal:** \`${subtotalFormatted || totalFormatted}\` · **Total a Pagar:** \`${totalFormatted}\``,
    "",
    "### Pedido",
    `• ${safeQty}x **${productName}**`,
    "",
    "💠 **PIX Copia e Cola:** use o botão **Copiar código pix** abaixo.",
    `⚠️ *O código expira em ${timeoutMin} minutos.*`,
  ];

  const container = buildRoundedContainer({
    title,
    subtitle: statusText,
    detailLines,
    imageUrl: qrImageUrl,
    imageDescription: qrImageUrl ? "QR Code PIX" : null,
    footer,
  });

  return buildV2Payload(container, { components });
}

/**
 * Builds a general status/confirmation/error rounded V2 Container message.
 */
function buildStatusCardPayload({
  title,
  subtitle,
  description,
  detailLines = [],
  imageUrl = null,
  thumbnailUrl = null,
  footer = null,
  components = [],
  ephemeral = false,
  allowedMentions,
} = {}) {
  const bodyLines = description ? [description] : [];
  const container = buildRoundedContainer({
    title,
    subtitle,
    bodyLines,
    detailLines,
    imageUrl,
    thumbnailUrl,
    footer,
  });

  return buildV2Payload(container, { components, ephemeral, allowedMentions });
}

module.exports = {
  IS_COMPONENTS_V2_FLAG,
  EPHEMERAL_FLAG,
  normalizeComponent,
  normalizeComponents,
  buildRoundedContainer,
  buildV2Payload,
  buildCartReviewPayload,
  buildPixPaymentPayload,
  buildStatusCardPayload,
};
