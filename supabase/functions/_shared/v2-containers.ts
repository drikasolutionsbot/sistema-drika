export const DISCORD_IS_COMPONENTS_V2_FLAG = 32768;
export const DISCORD_EPHEMERAL_FLAG = 64;

function formatHeading(title?: string | null): string {
  const clean = String(title || "").trim();
  if (!clean) return "";
  return /^#{1,3}\s/.test(clean) ? clean : `### ${clean}`;
}

function isValidMediaUrl(url?: string | null): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith("attachment://");
}

export interface RoundedContainerInput {
  title?: string | null;
  subtitle?: string | null;
  bodyLines?: Array<string | null | undefined>;
  detailLines?: Array<string | null | undefined>;
  imageUrl?: string | null;
  imageDescription?: string | null;
  thumbnailUrl?: string | null;
  footer?: string | null;
  accentColor?: number;
}

/**
 * Builds a Discord Components V2 rounded dark Container (`type: 17`)
 * omitting `accent_color` by default so all 4 corners keep subtle rounded borders.
 */
export function buildRoundedContainer(input: RoundedContainerInput = {}): Record<string, unknown> {
  const containerComponents: Record<string, unknown>[] = [];

  const headerLines: string[] = [];
  const heading = formatHeading(input.title);
  if (heading) headerLines.push(heading);

  if (input.subtitle && String(input.subtitle).trim()) {
    const cleanSub = String(input.subtitle).trim();
    headerLines.push(/^[>»]/.test(cleanSub) ? cleanSub : `» ${cleanSub}`);
  }

  const bodyBlock = (input.bodyLines || [])
    .filter((l): l is string => l !== null && l !== undefined)
    .map((l) => String(l))
    .join("\n")
    .trim();

  const introBlock = [headerLines.join("\n"), bodyBlock].filter(Boolean).join("\n\n").trim();
  const safeThumbUrl = isValidMediaUrl(input.thumbnailUrl) ? String(input.thumbnailUrl).trim() : null;
  const safeImageUrl = isValidMediaUrl(input.imageUrl) ? String(input.imageUrl).trim() : null;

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

  const cleanDetails = (input.detailLines || [])
    .filter((l): l is string => l !== null && l !== undefined)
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
          ...(input.imageDescription ? { description: String(input.imageDescription).slice(0, 256) } : {}),
        },
      ],
    });
  }

  if (input.footer && String(input.footer).trim()) {
    containerComponents.push({
      type: 10,
      content: `-# ${String(input.footer).trim()}`.slice(0, 1000),
    });
  }

  if (containerComponents.length === 0) {
    containerComponents.push({ type: 10, content: "\u200b" });
  }

  const container: Record<string, unknown> = {
    type: 17,
    components: containerComponents,
  };

  if (typeof input.accentColor === "number" && Number.isFinite(input.accentColor)) {
    container.accent_color = input.accentColor;
  }

  return container;
}

export function buildV2Payload(
  container: Record<string, unknown>,
  options: {
    components?: Record<string, unknown>[];
    ephemeral?: boolean;
    allowed_mentions?: Record<string, unknown>;
  } = {}
): Record<string, unknown> {
  const flags = options.ephemeral
    ? DISCORD_IS_COMPONENTS_V2_FLAG | DISCORD_EPHEMERAL_FLAG
    : DISCORD_IS_COMPONENTS_V2_FLAG;

  const payload: Record<string, unknown> = {
    flags,
    components: [container, ...(options.components || [])],
  };

  if (options.allowed_mentions !== undefined) {
    payload.allowed_mentions = options.allowed_mentions;
  }

  return payload;
}

export function buildStatusCardPayload(
  input: RoundedContainerInput & {
    description?: string | null;
    components?: Record<string, unknown>[];
    ephemeral?: boolean;
    allowed_mentions?: Record<string, unknown>;
  }
): Record<string, unknown> {
  const bodyLines = input.description ? [input.description] : (input.bodyLines || []);
  const container = buildRoundedContainer({
    ...input,
    bodyLines,
  });
  return buildV2Payload(container, {
    components: input.components,
    ephemeral: input.ephemeral,
    allowed_mentions: input.allowed_mentions,
  });
}

export function buildCartReviewPayload(input: {
  title?: string | null;
  subtitle?: string | null;
  productName: string;
  fieldName?: string | null;
  quantity?: number;
  unitPriceFormatted: string;
  totalFormatted: string;
  subtotalFormatted?: string;
  paymentMethod?: string;
  extraDescription?: string | null;
  stockCount?: string | null;
  footer?: string | null;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
  components?: Record<string, unknown>[];
  allowed_mentions?: Record<string, unknown>;
}): Record<string, unknown> {
  const safeQty = Math.max(1, Number(input.quantity) || 1);
  const itemLine = input.fieldName
    ? `• ${safeQty}x **${input.productName}** — \`${input.fieldName}\``
    : `• ${safeQty}x **${input.productName}**`;

  const metaParts = [
    `**Itens:** \`${safeQty}\``,
    `**Subtotal:** \`${input.subtotalFormatted || input.totalFormatted}\``,
    `**Total:** \`${input.totalFormatted}\``,
  ];
  const secondParts = [
    `**Preço unitário:** \`${input.unitPriceFormatted}\``,
    input.paymentMethod ? `**Pagamento:** \`${input.paymentMethod}\`` : null,
    input.stockCount ? `**Estoque:** \`${input.stockCount}\`` : null,
  ].filter(Boolean);

  const detailLines: string[] = [
    metaParts.join(" · "),
    secondParts.join(" · "),
    "",
    "### Itens no carrinho",
    itemLine,
  ];

  const rawTitle = String(input.title || "Carrinho de Compras").trim();
  const displayTitle = rawTitle.startsWith("🛒") ? rawTitle : `🛒 ${rawTitle}`;

  const container = buildRoundedContainer({
    title: displayTitle,
    subtitle: input.subtitle || "Revise os itens do seu pedido antes de prosseguir.",
    bodyLines: input.extraDescription ? [input.extraDescription] : [],
    detailLines,
    imageUrl: input.imageUrl,
    thumbnailUrl: input.thumbnailUrl,
    footer: input.footer,
  });

  return buildV2Payload(container, {
    components: input.components,
    allowed_mentions: input.allowed_mentions,
  });
}

export function buildPixPaymentPayload(input: {
  title?: string | null;
  statusText?: string | null;
  productName: string;
  quantity?: number;
  subtotalFormatted?: string | null;
  totalFormatted: string;
  summaryText?: string | null;
  copyHint?: string | null;
  expiryText?: string | null;
  qrImageUrl?: string | null;
  thumbnailUrl?: string | null;
  footer?: string | null;
  components?: Record<string, unknown>[];
}): Record<string, unknown> {
  const safeQty = Math.max(1, Number(input.quantity) || 1);
  const detailLines: string[] = [];

  if (input.subtotalFormatted) {
    detailLines.push(`**Subtotal:** \`${input.subtotalFormatted}\` · **Total a Pagar:** \`${input.totalFormatted}\``);
  } else {
    detailLines.push(`**Total a Pagar:** \`${input.totalFormatted}\``);
  }

  detailLines.push("", "### Pedido", `• ${safeQty}x **${input.productName}**`);

  if (input.summaryText) {
    detailLines.push("", input.summaryText);
  }
  if (input.copyHint) {
    detailLines.push("", input.copyHint);
  }
  if (input.expiryText) {
    detailLines.push(input.expiryText);
  }

  const container = buildRoundedContainer({
    title: input.title || "💠 Pagamento PIX",
    subtitle: input.statusText || "Aguardando confirmação de pagamento.",
    detailLines,
    imageUrl: input.qrImageUrl,
    imageDescription: input.qrImageUrl ? "QR Code PIX" : null,
    thumbnailUrl: input.thumbnailUrl,
    footer: input.footer,
  });

  return buildV2Payload(container, {
    components: input.components,
  });
}
