import { describe, expect, it } from "vitest";
import botV2 from "../../bot-externo/handlers/v2Containers.js";
import {
  DISCORD_EPHEMERAL_FLAG,
  DISCORD_IS_COMPONENTS_V2_FLAG,
  buildCartReviewPayload as edgeBuildCartReviewPayload,
  buildPixPaymentPayload as edgeBuildPixPaymentPayload,
  buildRoundedContainer as edgeBuildRoundedContainer,
  buildStatusCardPayload as edgeBuildStatusCardPayload,
} from "../../supabase/functions/_shared/v2-containers";

describe("Checkout & Payment Components V2 Rounded Containers", () => {
  it("builds borderless rounded Containers (type 17 without accent_color) in both bot-externo and edge helpers", () => {
    const botContainer = botV2.buildRoundedContainer({
      title: "💠 Pagamento PIX",
      subtitle: "Aguardando confirmação",
      detailLines: ["**Total:** `R$ 10,00`"],
      footer: "Loja Teste",
    });

    const edgeContainer = edgeBuildRoundedContainer({
      title: "💠 Pagamento PIX",
      subtitle: "Aguardando confirmação",
      detailLines: ["**Total:** `R$ 10,00`"],
      footer: "Loja Teste",
    });

    for (const container of [botContainer, edgeContainer]) {
      expect(container.type).toBe(17);
      expect("accent_color" in container).toBe(false);
      expect(container.components[0]).toEqual({
        type: 10,
        content: "### 💠 Pagamento PIX\n» Aguardando confirmação",
      });
      expect(container.components[1]).toEqual({
        type: 14,
        divider: true,
        spacing: 1,
      });
      expect(container.components[2]).toEqual({
        type: 10,
        content: "**Total:** `R$ 10,00`",
      });
      expect(container.components[3]).toEqual({
        type: 10,
        content: "-# Loja Teste",
      });
    }
  });

  it("places cart review details inside the rounded Container and ActionRows cleanly below", () => {
    const fakeBuilderRow = {
      toJSON: () => ({
        type: 1,
        components: [{ type: 2, style: 3, label: "Ir para o Pagamento", custom_id: "checkout_pay:1" }],
      }),
    };

    const botPayload = botV2.buildCartReviewPayload({
      title: "Carrinho de Compras",
      productName: "CAPA HOME",
      quantity: 1,
      unitPriceFormatted: "R$ 3,00",
      subtotalFormatted: "R$ 3,00",
      totalFormatted: "R$ 3,00",
      paymentMethod: "PIX",
      footer: "Atlas Store • 21:00",
      components: [fakeBuilderRow],
      allowedMentions: { parse: [] },
    });

    expect(botPayload.flags).toBe(32768);
    expect("embeds" in botPayload).toBe(false);
    expect("content" in botPayload).toBe(false);
    expect(botPayload.components).toHaveLength(2);
    expect(botPayload.components[0].type).toBe(17);
    expect(botPayload.components[0].accent_color).toBeUndefined();
    expect(botPayload.components[1]).toEqual({
      type: 1,
      components: [{ type: 2, style: 3, label: "Ir para o Pagamento", custom_id: "checkout_pay:1" }],
    });

    const edgePayload = edgeBuildCartReviewPayload({
      title: "Revisão do pedido",
      productName: "CAPA HOME",
      quantity: 2,
      unitPriceFormatted: "R$ 3,00",
      totalFormatted: "R$ 6,00",
      stockCount: "12",
      components: [fakeBuilderRow.toJSON()],
    });

    expect(edgePayload.flags).toBe(DISCORD_IS_COMPONENTS_V2_FLAG);
    expect((edgePayload.components as any[])[0].type).toBe(17);
    expect((edgePayload.components as any[])[0].accent_color).toBeUndefined();
    expect((edgePayload.components as any[])[1].type).toBe(1);
  });

  it("embeds QR code inside MediaGallery within the rounded PIX Container and preserves action buttons below", () => {
    const botPix = botV2.buildPixPaymentPayload({
      productName: "VIP Mensal",
      quantity: 1,
      subtotalFormatted: "R$ 15,00",
      totalFormatted: "R$ 15,00",
      timeoutMin: 30,
      qrImageUrl: "attachment://qrcode.png",
      footer: "Loja • Hoje às 21:00",
      components: [{ type: 1, components: [{ type: 2, style: 2, label: "Copiar código pix", custom_id: "copy_pix:123" }] }],
    });

    const container = botPix.components[0];
    expect(botPix.flags).toBe(32768);
    expect(container.type).toBe(17);
    const gallery = container.components.find((c: any) => c.type === 12);
    expect(gallery).toEqual({
      type: 12,
      items: [{ media: { url: "attachment://qrcode.png" }, description: "QR Code PIX" }],
    });
    expect(botPix.components[1].type).toBe(1);

    const edgePix = edgeBuildPixPaymentPayload({
      productName: "VIP Mensal",
      totalFormatted: "R$ 15,00",
      qrImageUrl: "https://api.qrserver.com/v1/create-qr-code/?data=abc",
    });
    expect((edgePix.components as any[])[0].components.some((c: any) => c.type === 12)).toBe(true);
  });

  it("combines ephemeral + IS_COMPONENTS_V2 flags and safely ignores invalid media URLs", () => {
    const botStatus = botV2.buildStatusCardPayload({
      title: "✅ Carrinho criado",
      description: "Clique abaixo para abrir.",
      imageUrl: "not-a-valid-url",
      thumbnailUrl: "https://cdn.example.com/icon.png",
      ephemeral: true,
    });

    expect(botStatus.flags).toBe(32768 | 64);
    const container = botStatus.components[0];
    expect(container.components[0].type).toBe(9);
    expect(container.components[0].accessory).toEqual({
      type: 11,
      media: { url: "https://cdn.example.com/icon.png" },
    });
    expect(container.components.some((c: any) => c.type === 12)).toBe(false);

    const edgeStatus = edgeBuildStatusCardPayload({
      title: "Teste",
      description: "Corpo",
      ephemeral: true,
    });
    expect(edgeStatus.flags).toBe(DISCORD_IS_COMPONENTS_V2_FLAG | DISCORD_EPHEMERAL_FLAG);
  });
});
