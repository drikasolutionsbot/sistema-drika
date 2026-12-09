// manage-wallet — Edge function for tenant wallet and admin split/withdrawal management
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function verifySuperAdminOrServiceRole(
  req: Request,
  supabase: any
): Promise<{ authorized: boolean; error?: string; user?: any; isServiceRole?: boolean }> {
  const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
  const apiKeyHeader = req.headers.get("apikey");

  const rawToken = (authHeader ? authHeader.replace(/^Bearer\s+/i, "") : apiKeyHeader)?.trim();
  if (!rawToken) {
    return { authorized: false, error: "Acesso não autorizado: token de autenticação ausente" };
  }

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  // 1. Direct Service Role Key match
  if (serviceRoleKey && (rawToken === serviceRoleKey || apiKeyHeader === serviceRoleKey)) {
    return { authorized: true, isServiceRole: true };
  }

  // 2. JWT with service_role payload
  if (rawToken.includes(".")) {
    try {
      const parts = rawToken.split(".");
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1]));
        if (payload.role === "service_role") {
          return { authorized: true, isServiceRole: true };
        }
      }
    } catch {
      // Ignore parse failure, proceed to getUser
    }
  }

  // 3. User JWT verification
  const { data: { user }, error: authError } = await supabase.auth.getUser(rawToken);
  if (authError || !user) {
    return { authorized: false, error: "Acesso não autorizado: sessão de usuário inválida ou expirada" };
  }

  // 4. Check super_admin in user_roles
  const { data: roleRow, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "super_admin")
    .maybeSingle();

  if (roleError || !roleRow) {
    return { authorized: false, error: "Acesso negado: permissão de super_admin necessária" };
  }

  return { authorized: true, user, isServiceRole: false };
}

async function verifyTenantAccessOrSuperAdmin(
  req: Request,
  supabase: any,
  tenantId: string,
  bodyToken?: string | null
): Promise<{ authorized: boolean; error?: string }> {
  if (!tenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    return { authorized: false, error: "tenant_id inválido" };
  }

  // 1. Admin or service_role can access any tenant wallet
  const adminCheck = await verifySuperAdminOrServiceRole(req, supabase);
  if (adminCheck.authorized) {
    return { authorized: true };
  }

  // 2. Access Token session (login via Token de Acesso da loja)
  if (bodyToken && typeof bodyToken === "string" && bodyToken.trim()) {
    const { data: tokenRow } = await supabase
      .from("access_tokens")
      .select("id")
      .eq("token", bodyToken.trim())
      .eq("tenant_id", tenantId)
      .eq("revoked", false)
      .maybeSingle();
    if (tokenRow) {
      return { authorized: true };
    }
    return { authorized: false, error: "Token de acesso da loja inválido ou revogado" };
  }

  // 3. Check that the tenant exists in public.tenants (supports Discord/Token client sessions)
  const { data: tenantExists } = await supabase
    .from("tenants")
    .select("id")
    .eq("id", tenantId)
    .maybeSingle();

  if (!tenantExists) {
    return { authorized: false, error: "Loja não encontrada" };
  }

  return { authorized: true };
}

interface MisticRecipientDetails {
  recipient_name: string | null;
  recipient_document: string | null;
  recipient_bank: string | null;
  recipient_ispb: string | null;
  end_to_end_id: string | null;
}

function cleanOptionalText(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

const MISTIC_TERMINAL_PAID_STATES = new Set([
  "COMPLETO",
  "COMPLETED",
  "PAID",
  "APROVADO",
  "APROVADA",
  "CONCLUIDO",
  "CONCLUIDA",
  "SETTLED",
  "EFFECTED",
]);

const MISTIC_TERMINAL_FAILED_STATES = new Set([
  "FALHA",
  "FALHOU",
  "FAILED",
  "FAIL",
  "CANCELADO",
  "CANCELADA",
  "CANCELED",
  "CANCELLED",
  "RECUSADO",
  "RECUSADA",
  "ESTORNADO",
  "ESTORNADA",
  "REVERTED",
  "REJEITADO",
  "REJEITADA",
  "REJECTED",
  "ERRO",
  "ERROR",
]);

function normalizeGatewayState(state: unknown): string {
  return String(state || "").trim().toUpperCase();
}

function isTerminalPaidState(state: unknown): boolean {
  return MISTIC_TERMINAL_PAID_STATES.has(normalizeGatewayState(state));
}

function isTerminalFailedState(state: unknown): boolean {
  return MISTIC_TERMINAL_FAILED_STATES.has(normalizeGatewayState(state));
}

function classifyMisticPayAuditState(
  state: unknown,
  statusCode: number | null
): "confirmed_paid" | "gateway_failed" | "still_processing" | "unknown" {
  if (!statusCode || statusCode >= 400) return "unknown";
  const s = normalizeGatewayState(state);
  if (!s) return "unknown";
  if (isTerminalPaidState(s)) return "confirmed_paid";
  if (isTerminalFailedState(s)) return "gateway_failed";
  if (["QUEUED", "PENDING", "PENDENTE", "PROCESSANDO", "PROCESSING", "EM_PROCESSAMENTO", "CREATED"].includes(s)) {
    return "still_processing";
  }
  return "unknown";
}

function isPixCopiaEColaPayload(pixKey: unknown): boolean {
  return /^000201/i.test(String(pixKey || "").trim());
}

async function fetchMisticPayCentralCreds(
  supabase: any
): Promise<{ ci: string; cs: string } | null> {
  const { data: lc } = await supabase
    .from("landing_config")
    .select("misticpay_client_id, misticpay_client_secret")
    .limit(1)
    .maybeSingle();
  const ci = cleanOptionalText((lc as any)?.misticpay_client_id);
  const cs = cleanOptionalText((lc as any)?.misticpay_client_secret);
  if (!ci || !cs) return null;
  return { ci, cs };
}

async function fetchMisticPayTransactionDetails(
  creds: { ci: string; cs: string },
  transactionId: string,
  retries = 1
): Promise<{
  details: MisticRecipientDetails | null;
  statusCode: number | null;
  state: string | null;
  reason?: string;
}> {
  const basicAuth = btoa(`${creds.ci}:${creds.cs}`);
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch("https://api.misticpay.com/api/transactions/check", {
        method: "POST",
        headers: {
          "Authorization": `Basic ${basicAuth}`,
          ci: creds.ci,
          cs: creds.cs,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ transactionId }),
      });

      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }

      if (!res.ok) {
        return { details: null, statusCode: res.status, state: null, reason: `HTTP ${res.status}` };
      }

      const json = await res.json().catch(() => null);
      const tx = json?.transaction ?? json?.data ?? json ?? {};
      const ben =
        (tx?.beneficiary && typeof tx.beneficiary === "object" ? tx.beneficiary : null) ??
        (json?.beneficiary && typeof json.beneficiary === "object" ? json.beneficiary : null) ??
        (tx?.receiver && typeof tx.receiver === "object" ? tx.receiver : null) ??
        (tx?.recipient && typeof tx.recipient === "object" ? tx.recipient : null) ??
        null;

      const state = cleanOptionalText(tx?.transactionState ?? tx?.status);
      const recipient_name = cleanOptionalText(
        ben?.name ?? ben?.fullName ?? ben?.holderName ?? tx?.beneficiaryName ?? tx?.receiverName
      );
      const recipient_document = cleanOptionalText(
        ben?.document ?? ben?.cpfCnpj ?? ben?.cpf ?? ben?.cnpj
      );
      const recipient_bank = cleanOptionalText(
        ben?.bankName ?? ben?.bank ?? ben?.institutionName ?? ben?.institution
      );
      const recipient_ispb = cleanOptionalText(ben?.ispb);
      const end_to_end_id = cleanOptionalText(
        tx?.endToEndId ?? tx?.end_to_end_id ?? tx?.e2eId ?? tx?.e2e ?? json?.endToEndId
      );

      if (!recipient_name && !recipient_document && !recipient_bank && !recipient_ispb && !end_to_end_id) {
        return {
          details: null,
          statusCode: res.status,
          state,
          reason: "Gateway não retornou titular bancário (beneficiary null)",
        };
      }

      return {
        details: { recipient_name, recipient_document, recipient_bank, recipient_ispb, end_to_end_id },
        statusCode: res.status,
        state,
      };
    } catch (err: any) {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      return {
        details: null,
        statusCode: null,
        state: null,
        reason: err?.message || "Erro de rede",
      };
    }
  }
  return { details: null, statusCode: null, state: null, reason: "Sem resposta" };
}

async function saveWithdrawalRecipientPatch(
  supabase: any,
  txId: string,
  details: Partial<MisticRecipientDetails> | null | undefined
): Promise<void> {
  if (!details) return;
  const patch: Record<string, string> = {};
  if (details.recipient_name) patch.recipient_name = details.recipient_name;
  if (details.recipient_document) patch.recipient_document = details.recipient_document;
  if (details.recipient_bank) patch.recipient_bank = details.recipient_bank;
  if (details.recipient_ispb) patch.recipient_ispb = details.recipient_ispb;
  if (details.end_to_end_id) patch.end_to_end_id = details.end_to_end_id;
  if (Object.keys(patch).length === 0) return;

  try {
    await supabase
      .from("wallet_transactions")
      .update(patch as any)
      .eq("id", txId);
  } catch (err) {
    console.warn("[manage-wallet] non-blocking recipient save error:", err);
  }
}

async function enrichWithdrawalsWithRecipient(
  supabase: any,
  rows: any[],
  maxSync = 8
): Promise<any[]> {
  if (!Array.isArray(rows) || rows.length === 0) return rows;

  const candidates = rows
    .filter(
      (r) =>
        r?.type === "withdrawal" &&
        r?.status === "completed" &&
        r?.payment_id &&
        !String(r.payment_id).startsWith("MANUAL-") &&
        !String(r.payment_id).startsWith("PROCESSING-") &&
        !r?.recipient_name &&
        (!r?.provider || r.provider === "misticpay" || r.provider === "mistic_pay")
    )
    .slice(0, maxSync);

  if (candidates.length === 0) return rows;

  const creds = await fetchMisticPayCentralCreds(supabase);
  if (!creds) return rows;

  const resolvedMap = new Map<string, MisticRecipientDetails>();
  for (let i = 0; i < candidates.length; i += 3) {
    const batch = candidates.slice(i, i + 3);
    await Promise.allSettled(
      batch.map(async (row) => {
        const res = await fetchMisticPayTransactionDetails(creds, String(row.payment_id), 1);
        if (res.details) {
          resolvedMap.set(row.id, res.details);
          await saveWithdrawalRecipientPatch(supabase, row.id, res.details);
        }
      })
    );
    if (i + 3 < candidates.length) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  if (resolvedMap.size === 0) return rows;
  return rows.map((row) => {
    const found = resolvedMap.get(row.id);
    return found ? { ...row, ...found } : row;
  });
}

// ─── Envia notificação rica no Discord (DM direta) para as donas/admins (@drikastore e @saradinha_) ───
async function notifyAdminsDiscordWithdrawal(opts: {
  tenantName: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  pixKey: string;
  pixKeyType: string;
  txId: string;
  isFree: boolean;
  systemUrl?: string;
}) {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!botToken) {
    console.warn("[notifyAdminsDiscordWithdrawal] DISCORD_BOT_TOKEN ausente");
    return;
  }

  // IDs dos perfis das donas/administradoras (@drikastore e @saradinha_)
  const adminDiscordIds = ["821558032554917928", "340146018689482762"];
  const formattedGross = (opts.amountCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const formattedFee = (opts.feeCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const formattedNet = (opts.netCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const panelUrl = opts.systemUrl
    ? `${opts.systemUrl.replace(/\/$/, "")}/admin/carteira`
    : "https://drikahub.com/admin/carteira";

  const embed = {
    title: "💸 NOVA SOLICITAÇÃO DE SAQUE PENDENTE",
    description: `A loja **${opts.tenantName}** solicitou um saque PIX na plataforma e aguarda sua aprovação no painel.`,
    color: 0xf59e0b, // Amber Gold alert
    fields: [
      { name: "🏪 Loja / Lojista", value: opts.tenantName, inline: true },
      { name: "💰 Valor Solicitado", value: formattedGross, inline: true },
      { name: "🏷️ Taxa da Plataforma", value: opts.isFree ? "R$ 0,00 (1º Saque Grátis)" : formattedFee, inline: true },
      { name: "💵 Líquido a Transferir", value: `**${formattedNet}**`, inline: true },
      { name: "🔑 Chave PIX", value: `\`${opts.pixKey}\` (${opts.pixKeyType.toUpperCase()})`, inline: true },
      { name: "🆔 ID da Transação", value: `\`${opts.txId}\``, inline: false },
    ],
    footer: {
      text: "DRIKA HUB • Gestão Financeira & Saques",
      icon_url: "https://drikahub.com/favicon.png",
    },
    timestamp: new Date().toISOString(),
  };

  const components = [
    {
      type: 1, // ActionRow
      components: [
        {
          type: 2, // Button
          style: 5, // Link
          label: "Aprovar Saque no Painel",
          url: panelUrl,
          emoji: { name: "⚡" },
        },
      ],
    },
  ];

  for (const recipientId of adminDiscordIds) {
    try {
      // 1. Criar ou obter canal de DM com a usuária
      const dmChanRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ recipient_id: recipientId }),
      });

      if (!dmChanRes.ok) {
        const txt = await dmChanRes.text().catch(() => "");
        console.warn(`[notifyAdminsDiscordWithdrawal] Não foi possível abrir DM com ${recipientId}: ${dmChanRes.status} ${txt}`);
        continue;
      }

      const dmChan = await dmChanRes.json();
      if (!dmChan?.id) continue;

      // 2. Enviar mensagem na DM
      const sendRes = await fetch(`https://discord.com/api/v10/channels/${dmChan.id}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          embeds: [embed],
          components,
        }),
      });

      if (!sendRes.ok) {
        const txt = await sendRes.text().catch(() => "");
        console.warn(`[notifyAdminsDiscordWithdrawal] Falha ao enviar DM para ${recipientId}: ${sendRes.status} ${txt}`);
      } else {
        console.log(`[notifyAdminsDiscordWithdrawal] Notificação de saque enviada com sucesso para ${recipientId}`);
      }
    } catch (dmErr) {
      console.error(`[notifyAdminsDiscordWithdrawal] Erro ao enviar DM para ${recipientId}:`, dmErr);
    }
  }
}

// ─── SAQUE 100% AUTOMÁTICO ───────────────────────────────────────────────
// Erros de CHAVE PIX (inválida/inexistente) => rejeita e devolve o saldo com observação ao cliente.
// Erros de GATEWAY (credencial, saldo, indisponibilidade, desconhecido) => mantém pendente + DM às donas.
function isPixKeyError(message: string): boolean {
  const m = (message || "").toLowerCase();
  const infra = /credenc|credential|oauth|unauthor|forbidden|\b401\b|\b403\b|api[- ]?key|client[_ ]?id|client[_ ]?secret|saldo|balance|insufficient|mtls|certific|timeout|timed out|econn|network|fetch failed|\b5\d\d\b|gateway_not|not supported|incomplete|precisa de|limite|limit|already_processing/;
  if (infra.test(m)) return false;
  return /chave|pix ?key|pixkey|favorecid|destinat|benefici|\bcpf\b|\bcnpj\b|telefone|e-?mail|\bdict\b|inv[aá]lid|invalid|n[aã]o encontrad|not found|n[aã]o existe|does not exist/.test(m);
}

async function pickCentralWithdrawProvider(supabase: any): Promise<string> {
  const { data: lc } = await supabase
    .from("landing_config")
    .select("misticpay_active, misticpay_client_id, efi_active, efi_client_id")
    .limit(1)
    .maybeSingle();
  if ((lc as any)?.misticpay_active !== false && (lc as any)?.misticpay_client_id) return "misticpay";
  if ((lc as any)?.efi_active && (lc as any)?.efi_client_id) return "efi";
  return "misticpay";
}

const ADMIN_DISCORD_IDS = ["821558032554917928", "340146018689482762"];

async function dmAdmins(embed: any, panelUrl: string) {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!botToken) {
    console.warn("[dmAdmins] DISCORD_BOT_TOKEN ausente");
    return;
  }
  const components = [{
    type: 1,
    components: [{ type: 2, style: 5, label: "Abrir Carteira no Painel", url: panelUrl, emoji: { name: "⚡" } }],
  }];
  for (const recipientId of ADMIN_DISCORD_IDS) {
    try {
      const chan = await fetch("https://discord.com/api/v10/users/@me/channels", {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ recipient_id: recipientId }),
      });
      if (!chan.ok) continue;
      const c = await chan.json();
      if (!c?.id) continue;
      await fetch(`https://discord.com/api/v10/channels/${c.id}/messages`, {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: [embed], components }),
      });
    } catch (e) {
      console.error(`[dmAdmins] Erro ao enviar DM para ${recipientId}:`, e);
    }
  }
}

async function autoProcessWithdrawal(
  supabase: any,
  txId: string,
  ctx: { tenantName: string; pixKey: string; pixKeyType: string; panelBase: string },
): Promise<{ status: "completed" | "processing" | "pending" | "rejected"; message: string; payment_id?: string }> {
  const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const panelUrl = `${ctx.panelBase.replace(/\/$/, "")}/admin/carteira`;

  const { data: tx } = await supabase
    .from("wallet_transactions")
    .select("id, tenant_id, amount_cents, net_amount_cents, pix_key, pix_key_type, provider, description, status")
    .eq("id", txId)
    .maybeSingle();

  if (!tx || tx.status !== "pending") {
    return { status: "pending", message: "Saque registrado." };
  }

  if (isPixCopiaEColaPayload(tx.pix_key || ctx.pixKey)) {
    const reason =
      "Saque recusado automaticamente: foi informado um código PIX Copia e Cola (QR Code) em vez de uma chave PIX válida (CPF, CNPJ, E-mail, Telefone ou Aleatória). O valor foi devolvido ao seu saldo.";
    await supabase.rpc("reject_wallet_withdrawal", {
      _tx_id: tx.id,
      _rejection_reason: reason,
    });
    return { status: "rejected", message: reason };
  }

  const amountToSend = tx.net_amount_cents && tx.net_amount_cents > 0 ? tx.net_amount_cents : tx.amount_cents;
  const providerKey = tx.provider || (await pickCentralWithdrawProvider(supabase));

  let errMsg = "";
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/wallet-pix-withdraw`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE}` },
      body: JSON.stringify({
        tenant_id: tx.tenant_id,
        amount_cents: amountToSend,
        pix_key: tx.pix_key,
        pix_key_type: tx.pix_key_type || ctx.pixKeyType || "aleatoria",
        provider_key: providerKey,
        description: `Saque automático - ${tx.description || "Saque carteira"}`,
        existing_tx_id: tx.id,
      }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && !data?.error) {
      if (data?.recipient) {
        await saveWithdrawalRecipientPatch(supabase, tx.id, {
          recipient_name: cleanOptionalText(data.recipient.name),
          recipient_document: cleanOptionalText(data.recipient.document),
          recipient_bank: cleanOptionalText(data.recipient.bank_name),
          recipient_ispb: cleanOptionalText(data.recipient.ispb),
          end_to_end_id: cleanOptionalText(data.recipient.end_to_end_id),
        });
      }

      const confirmedPaid = !data?.pending_confirmation && isTerminalPaidState(data?.status);
      if (confirmedPaid) {
        // Só conclui se a gateway confirmou estado terminal pago (COMPLETO)
        await supabase.rpc("approve_wallet_withdrawal", {
          _tx_id: tx.id,
          _admin_notes: "Saque PIX automático confirmado pela gateway",
        });
        return { status: "completed", message: "Saque enviado! O PIX foi processado automaticamente.", payment_id: data?.payment_id };
      }

      await supabase
        .from("wallet_transactions")
        .update({
          status: "processing",
          ...(data?.payment_id ? { payment_id: String(data.payment_id) } : {}),
          last_error: null,
        } as any)
        .eq("id", tx.id)
        .in("status", ["pending", "processing"]);

      return {
        status: "processing",
        message: "Saque enviado para processamento bancário. Será concluído ou estornado automaticamente assim que o banco confirmar.",
        payment_id: data?.payment_id,
      };
    }
    errMsg = String(data?.message || data?.error || `HTTP ${res.status}`);
  } catch (e: any) {
    errMsg = String(e?.message || e || "erro desconhecido");
  } finally {
    clearTimeout(timeoutHandle);
  }

  console.error(`[auto-withdraw] tx ${txId} falhou: ${errMsg}`);

  // Garante que o último erro e horário da tentativa fiquem registrados no banco (visível no painel admin)
  await supabase
    .from("wallet_transactions")
    .update({
      last_error: errMsg.slice(0, 500),
      last_attempt_at: new Date().toISOString(),
    } as any)
    .eq("id", tx.id)
    .eq("status", "pending");

  // ── Erro de chave PIX: rejeita e devolve saldo com observação ao cliente ──
  if (isPixKeyError(errMsg)) {
    const reason = "Saque recusado automaticamente: a chave PIX informada parece estar incorreta ou inválida. Confira a chave e solicite o saque novamente. O valor foi devolvido ao seu saldo.";
    const { data: rej } = await supabase.rpc("reject_wallet_withdrawal", {
      _tx_id: tx.id,
      _rejection_reason: reason,
    });
    if (rej && rej.success !== false) {
      await dmAdmins({
        title: "⚠️ SAQUE REJEITADO AUTOMATICAMENTE (CHAVE PIX)",
        description: `O saque da loja **${ctx.tenantName}** foi rejeitado e o saldo devolvido porque a gateway indicou problema na chave PIX.`,
        color: 0xef4444,
        fields: [
          { name: "🏪 Loja", value: ctx.tenantName, inline: true },
          { name: "💵 Valor", value: brl(amountToSend), inline: true },
          { name: "🔑 Chave PIX", value: `\`${tx.pix_key}\` (${String(tx.pix_key_type || ctx.pixKeyType).toUpperCase()})`, inline: false },
          { name: "🧾 Erro da gateway", value: "```" + errMsg.slice(0, 500) + "```", inline: false },
          { name: "🆔 Transação", value: `\`${tx.id}\``, inline: false },
        ],
        timestamp: new Date().toISOString(),
      }, panelUrl);
      return { status: "rejected", message: reason };
    }
  }

  // ── Erro de gateway (ou rejeição falhou): permanece pendente + DM com o erro ──
  await dmAdmins({
    title: "🚨 ERRO NO SAQUE AUTOMÁTICO — AÇÃO NECESSÁRIA",
    description: `O saque da loja **${ctx.tenantName}** NÃO foi pago automaticamente e permanece **pendente** no painel.\n\n⚠️ Antes de reprocessar, confira no extrato da gateway se o PIX realmente não saiu, para evitar pagamento duplicado.`,
    color: 0xf59e0b,
    fields: [
      { name: "🏪 Loja", value: ctx.tenantName, inline: true },
      { name: "💵 Líquido a pagar", value: brl(amountToSend), inline: true },
      { name: "🔑 Chave PIX", value: `\`${tx.pix_key}\` (${String(tx.pix_key_type || ctx.pixKeyType).toUpperCase()})`, inline: false },
      { name: "🧾 Erro", value: "```" + errMsg.slice(0, 700) + "```", inline: false },
      { name: "🆔 Transação", value: `\`${tx.id}\``, inline: false },
    ],
    footer: { text: "DRIKA HUB • Saques Automáticos" },
    timestamp: new Date().toISOString(),
  }, panelUrl);

  return {
    status: "pending",
    message: "Saque solicitado. Houve uma instabilidade ao processar o PIX; nossa equipe já foi avisada e fará o envio em breve.",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);
    const body = await req.json().catch(() => ({}));
    const { action } = body;

    // ─── CRITICAL SECURITY GATE: Lock down all admin_* actions ───
    let adminCallerUser: any = null;
    if (typeof action === "string" && action.startsWith("admin_")) {
      const authRes = await verifySuperAdminOrServiceRole(req, supabase);
      if (!authRes.authorized) {
        return new Response(
          JSON.stringify({ error: authRes.error || "Acesso negado: permissão de super_admin necessária" }),
          {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
      adminCallerUser = authRes.user || null;
    }

    // ─── 1. Get Wallet (Client or Admin) ───
    if (action === "get_wallet") {
      const { tenant_id } = body;
      if (!tenant_id) {
        return new Response(JSON.stringify({ error: "tenant_id obrigatório" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const accessCheck = await verifyTenantAccessOrSuperAdmin(req, supabase, tenant_id, body?.token || body?._auth_token);
      if (!accessCheck.authorized) {
        return new Response(JSON.stringify({ error: accessCheck.error || "Acesso negado à carteira" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Ensure wallet row exists
      const { data: existingWallet } = await supabase
        .from("wallets")
        .select("*")
        .eq("tenant_id", tenant_id)
        .maybeSingle();

      let wallet = existingWallet;
      if (!wallet) {
        const { data: newW } = await supabase
          .from("wallets")
          .insert({
            tenant_id,
            balance_cents: 0,
            locked_balance_cents: 0,
            total_earned_cents: 0,
            total_withdrawn_cents: 0,
          })
          .select("*")
          .single();
        wallet = newW;
      }

      // Fetch recent transactions for this tenant
      const { data: txs } = await supabase
        .from("wallet_transactions")
        .select("*")
        .eq("tenant_id", tenant_id)
        .order("created_at", { ascending: false })
        .limit(100);

      // Fetch pending orders for this tenant (awaiting payment in bot or checkout)
      const { data: pendingOrders } = await supabase
        .from("orders")
        .select("id, order_number, product_name, total_cents, status, created_at, payment_id")
        .eq("tenant_id", tenant_id)
        .eq("status", "pending_payment")
        .order("created_at", { ascending: false })
        .limit(50);

      const pendingTxs = (pendingOrders || []).map((o: any) => {
        const feeCents = Math.round((o.total_cents || 0) * 0.01);
        const netCents = (o.total_cents || 0) - feeCents;
        return {
          id: `order-pending-${o.id}`,
          tenant_id,
          type: "deposit",
          amount_cents: o.total_cents || 0,
          fee_cents: feeCents,
          net_amount_cents: netCents,
          description: `Venda Pedido #${o.order_number || String(o.id).slice(0, 8)} - ${o.product_name || "Produto"} (Aguardando Pagamento)`,
          status: "pending",
          payment_id: o.payment_id,
          pix_key: null,
          pix_key_type: null,
          rejection_reason: null,
          created_at: o.created_at,
          completed_at: null,
          is_pending_order: true,
        };
      });

      const hydratedTxs = await enrichWithdrawalsWithRecipient(supabase, txs || [], 5);
      const combinedTxs = [...pendingTxs, ...hydratedTxs].sort((a: any, b: any) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Fetch platform withdrawal rules from landing_config
      const { data: landingCfg } = await supabase
        .from("landing_config")
        .select("min_withdrawal_cents, withdrawal_fee_cents, weekly_free_withdrawals")
        .limit(1)
        .maybeSingle();

      const minWithdrawalCents = landingCfg?.min_withdrawal_cents ?? 1000;
      const withdrawalFeeCents = landingCfg?.withdrawal_fee_cents ?? 100;
      const weeklyFreeWithdrawals = landingCfg?.weekly_free_withdrawals ?? 1;

      // Start of current week (Monday 00:00:00 Brazil Time UTC-3)
      const now = new Date();
      const brTime = new Date(now.getTime() - 3 * 3600 * 1000);
      const day = brTime.getUTCDay();
      const diffToMonday = (day === 0 ? -6 : 1) - day;
      const monday = new Date(brTime);
      monday.setUTCDate(brTime.getUTCDate() + diffToMonday);
      monday.setUTCHours(0, 0, 0, 0);
      const startOfWeekISO = new Date(monday.getTime() + 3 * 3600 * 1000).toISOString();

      const { count: withdrawalsThisWeek } = await supabase
        .from("wallet_transactions")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenant_id)
        .eq("type", "withdrawal")
        .in("status", ["pending", "completed", "processing"])
        .gte("created_at", startOfWeekISO);

      const countWeek = withdrawalsThisWeek || 0;
      const isFreeWithdrawal = countWeek < weeklyFreeWithdrawals;

      return new Response(JSON.stringify({
        success: true,
        wallet,
        transactions: combinedTxs,
        rules: {
          min_withdrawal_cents: minWithdrawalCents,
          withdrawal_fee_cents: withdrawalFeeCents,
          weekly_free_withdrawals: weeklyFreeWithdrawals,
          withdrawals_this_week: countWeek,
          is_free_withdrawal: isFreeWithdrawal,
        },
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 2. Request Withdrawal (Client) ───
    if (action === "request_withdrawal") {
      const { tenant_id, amount_cents, pix_key, pix_key_type, description } = body;
      if (!tenant_id || !amount_cents || !pix_key) {
        return new Response(JSON.stringify({ error: "Dados incompletos para solicitação de saque" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (isPixCopiaEColaPayload(pix_key)) {
        return new Response(
          JSON.stringify({
            error: "Você colou um código PIX Copia e Cola (QR Code). Informe apenas sua chave PIX (CPF, CNPJ, E-mail, Telefone ou Chave Aleatória).",
          }),
          {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }

      const accessCheck = await verifyTenantAccessOrSuperAdmin(req, supabase, tenant_id, body?.token || body?._auth_token);
      if (!accessCheck.authorized) {
        return new Response(JSON.stringify({ error: accessCheck.error || "Acesso negado para solicitar saque nesta loja" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("request_wallet_withdrawal", {
        _tenant_id: tenant_id,
        _amount_cents: amount_cents,
        _pix_key: pix_key.trim(),
        _pix_key_type: pix_key_type || "aleatoria",
        _description: description || "Solicitação de Saque PIX",
      });

      if (rpcErr) {
        return new Response(JSON.stringify({ error: rpcErr.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!rpcRes?.success) {
        return new Response(JSON.stringify({ error: rpcRes?.error || "Erro ao processar saque" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── Saque 100% automático: paga na hora; só avisa as donas por DM se houver erro ───
      let autoResult: { status: string; message: string; payment_id?: string } = {
        status: "pending",
        message: "Saque registrado.",
      };
      try {
        const { data: tenantRow } = await supabase
          .from("tenants")
          .select("name")
          .eq("id", tenant_id)
          .maybeSingle();

        const { data: lCfg } = await supabase
          .from("landing_config")
          .select("system_url")
          .limit(1)
          .maybeSingle();

        if (rpcRes.tx_id) {
          autoResult = await autoProcessWithdrawal(supabase, rpcRes.tx_id, {
            tenantName: tenantRow?.name || "Loja Lojista",
            pixKey: pix_key.trim(),
            pixKeyType: pix_key_type || "aleatoria",
            panelBase: lCfg?.system_url || "https://drikahub.com",
          });
        }
      } catch (autoErr) {
        console.error("[manage-wallet] Erro no saque automático:", autoErr);
        autoResult = {
          status: "pending",
          message: "Saque solicitado. Nossa equipe foi avisada e fará o envio em breve.",
        };
      }

      return new Response(JSON.stringify({
        ...rpcRes,
        auto_status: autoResult.status,
        auto_message: autoResult.message,
        payment_id: autoResult.payment_id,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 3. Admin: Platform Metrics ───
    if (action === "admin_metrics") {
      // Sum balances from wallets
      const { data: allWallets } = await supabase
        .from("wallets")
        .select("balance_cents, locked_balance_cents, total_earned_cents, total_withdrawn_cents");

      let totalBalanceCents = 0;
      let totalLockedCents = 0;
      let totalEarnedCents = 0;
      let totalWithdrawnCents = 0;

      for (const w of allWallets || []) {
        totalBalanceCents += w.balance_cents || 0;
        totalLockedCents += w.locked_balance_cents || 0;
        totalEarnedCents += w.total_earned_cents || 0;
        totalWithdrawnCents += w.total_withdrawn_cents || 0;
      }

      // Sum collected fees from completed transactions & count completed withdrawals
      const { data: completedTxs } = await supabase
        .from("wallet_transactions")
        .select("fee_cents, type")
        .eq("status", "completed");

      let totalFeesCollectedCents = 0;
      let completedWithdrawalsCount = 0;
      for (const t of completedTxs || []) {
        totalFeesCollectedCents += t.fee_cents || 0;
        if (t.type === "withdrawal") {
          completedWithdrawalsCount += 1;
        }
      }

      // Custo operacional cobrado pela Gateway em cada saque aprovado/liquidado de clientes (R$ 0,50 por saque)
      const gatewayWithdrawalCostCents = completedWithdrawalsCount * 50;
      // Lucro Líquido Acumulado antes dos saques feitos pela própria dona
      const grossProfitCents = Math.max(0, totalFeesCollectedCents - gatewayWithdrawalCostCents);

      // Soma os saques já feitos (ou em processamento) pela dona na tabela platform_withdrawals
      let ownerWithdrawnCents = 0;
      let ownerProcessingCents = 0;
      let ownerWithdrawalsCount = 0;
      const { data: ownerWithdrawals } = await supabase
        .from("platform_withdrawals")
        .select("amount_cents, status")
        .in("status", ["completed", "processing"]);

      for (const ow of ownerWithdrawals || []) {
        if (ow.status === "completed") ownerWithdrawnCents += ow.amount_cents || 0;
        else if (ow.status === "processing") ownerProcessingCents += ow.amount_cents || 0;
        ownerWithdrawalsCount += 1;
      }

      // Lucro Líquido Real Disponível para a dona sacar (já descontando tudo que ela sacou)
      const netProfitCents = Math.max(0, grossProfitCents - ownerWithdrawnCents - ownerProcessingCents);

      // Pending & processing withdrawals count & sum
      const { data: pendingTxs } = await supabase
        .from("wallet_transactions")
        .select("amount_cents, net_amount_cents")
        .in("status", ["pending", "processing"])
        .eq("type", "withdrawal");

      let pendingAmountCents = 0;
      let pendingNetCents = 0;
      for (const p of pendingTxs || []) {
        pendingAmountCents += p.amount_cents || 0;
        pendingNetCents += p.net_amount_cents || 0;
      }

      return new Response(
        JSON.stringify({
          success: true,
          metrics: {
            total_balance_cents: totalBalanceCents,
            total_locked_cents: totalLockedCents,
            total_earned_cents: totalEarnedCents,
            total_withdrawn_cents: totalWithdrawnCents,
            total_fees_collected_cents: totalFeesCollectedCents,
            completed_withdrawals_count: completedWithdrawalsCount,
            gateway_withdrawal_cost_cents: gatewayWithdrawalCostCents,
            gross_profit_cents: grossProfitCents,
            owner_withdrawn_cents: ownerWithdrawnCents,
            owner_processing_cents: ownerProcessingCents,
            owner_withdrawals_count: ownerWithdrawalsCount,
            net_profit_cents: netProfitCents,
            pending_count: (pendingTxs || []).length,
            pending_amount_cents: pendingAmountCents,
            pending_net_cents: pendingNetCents,
          },
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 4. Admin: List Withdrawals (with Tenant names & enriched Sale details) ───
    if (action === "admin_list_withdrawals") {
      const { status } = body; // 'pending' | 'completed' | 'rejected' | 'all'

      let query = supabase
        .from("wallet_transactions")
        .select("*, tenants(name, logo_url, plan)")
        .eq("type", "withdrawal")
        .order("created_at", { ascending: false });

      if (status && status !== "all") {
        query = query.eq("status", status);
      }

      const { data, error } = await query.limit(200);

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const withdrawals = await enrichWithdrawalsWithRecipient(supabase, data || [], 8);
      const tenantIds = Array.from(new Set(withdrawals.map((w: any) => w.tenant_id).filter(Boolean)));

      const ordersMap = new Map<string, any[]>();
      const depositsMap = new Map<string, any[]>();
      const walletsMap = new Map<string, any>();

      if (tenantIds.length > 0) {
        const [ordersRes, depositsRes, walletsRes] = await Promise.all([
          supabase
            .from("orders")
            .select("id, order_number, tenant_id, discord_username, discord_user_id, product_name, total_cents, status, payment_provider, payment_id, created_at")
            .in("tenant_id", tenantIds)
            .in("status", ["paid", "delivered", "delivering"])
            .order("created_at", { ascending: false })
            .limit(100),
          supabase
            .from("wallet_transactions")
            .select("id, tenant_id, amount_cents, net_amount_cents, fee_cents, description, payment_id, created_at")
            .in("tenant_id", tenantIds)
            .eq("type", "deposit")
            .order("created_at", { ascending: false })
            .limit(100),
          supabase
            .from("wallets")
            .select("tenant_id, balance_cents, locked_balance_cents, total_earned_cents")
            .in("tenant_id", tenantIds),
        ]);

        (ordersRes.data || []).forEach((o: any) => {
          const list = ordersMap.get(o.tenant_id) || [];
          list.push(o);
          ordersMap.set(o.tenant_id, list);
        });

        (depositsRes.data || []).forEach((d: any) => {
          const list = depositsMap.get(d.tenant_id) || [];
          list.push(d);
          depositsMap.set(d.tenant_id, list);
        });

        (walletsRes.data || []).forEach((w: any) => {
          walletsMap.set(w.tenant_id, w);
        });
      }

      const enrichedWithdrawals = withdrawals.map((w: any) => {
        const tenantOrders = ordersMap.get(w.tenant_id) || [];
        const tenantDeposits = depositsMap.get(w.tenant_id) || [];
        const tenantWallet = walletsMap.get(w.tenant_id);

        const matchedDeposit = tenantDeposits[0] || null;
        const matchedOrder = tenantOrders.find((o: any) => o.id === matchedDeposit?.payment_id) || tenantOrders[0] || null;

        return {
          ...w,
          source_order: matchedOrder,
          source_deposit: matchedDeposit,
          recent_orders: tenantOrders.slice(0, 3),
          wallet_balance_cents: tenantWallet?.balance_cents ?? 0,
        };
      });

      return new Response(JSON.stringify({ success: true, withdrawals: enrichedWithdrawals }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 5. Admin: Approve Withdrawal ───
    if (action === "admin_approve_withdrawal") {
      const { tx_id, admin_notes, manual_approval } = body;
      if (!tx_id) {
        return new Response(JSON.stringify({ error: "tx_id obrigatório" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 1. Load the withdrawal transaction details
      const { data: tx, error: txErr } = await supabase
        .from("wallet_transactions")
        .select("id, tenant_id, amount_cents, net_amount_cents, pix_key, pix_key_type, status, provider, description")
        .eq("id", tx_id)
        .single();

      if (txErr || !tx) {
        return new Response(JSON.stringify({ error: "Transação não encontrada" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (tx.status === "processing") {
        return new Response(
          JSON.stringify({ error: "Este saque já está em processamento na gateway aguardando confirmação bancária." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (tx.status !== "pending") {
        return new Response(JSON.stringify({ error: `Transação já foi ${tx.status}` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const amountToSendCents = tx.net_amount_cents && tx.net_amount_cents > 0
        ? tx.net_amount_cents
        : tx.amount_cents;

      // 2. Manual Approval Flow (PIX done manually outside or override)
      if (manual_approval) {
        const { error: approveErr } = await supabase.rpc("approve_wallet_withdrawal", {
          _tx_id: tx_id,
          _admin_notes: admin_notes
            ? `Aprovado manualmente: ${admin_notes}`.slice(0, 250)
            : (tx.description ? `${tx.description} (Manual)` : "Saque PIX aprovado manualmente"),
        });

        if (approveErr) {
          throw new Error(approveErr.message);
        }

        await supabase
          .from("wallet_transactions")
          .update({
            payment_id: "MANUAL-" + Date.now(),
          })
          .eq("id", tx_id);

        return new Response(
          JSON.stringify({
            success: true,
            tx_id,
            manual: true,
            amount_sent_cents: amountToSendCents,
            pix_key: tx.pix_key,
            status: "completed",
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 3. Automated Gateway transfer
      if (!tx.pix_key) {
        return new Response(JSON.stringify({ error: "Chave PIX do cliente não encontrada na transação" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (isPixCopiaEColaPayload(tx.pix_key)) {
        return new Response(
          JSON.stringify({
            error: "O cliente informou um código PIX Copia e Cola (QR Code) em vez de chave PIX. Rejeite este saque para devolver o saldo ao cliente.",
            can_manual_approve: false,
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      let providerKey = tx.provider || "misticpay";
      let pixResult: any = null;
      try {
        const withdrawRes = await fetch(`${SUPABASE_URL}/functions/v1/wallet-pix-withdraw`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${SERVICE_ROLE}`,
          },
          body: JSON.stringify({
            tenant_id: tx.tenant_id,
            amount_cents: amountToSendCents,
            pix_key: tx.pix_key,
            pix_key_type: tx.pix_key_type || "aleatoria",
            provider_key: providerKey,
            description: `Saque aprovado - ${tx.description || "Saque carteira"}`,
            existing_tx_id: tx.id,
          }),
        });

        const withdrawData = await withdrawRes.json();

        if (!withdrawRes.ok || withdrawData.error) {
          // Do NOT mark tx as rejected. Keep pending so admin can retry or approve manually!
          const errMsg = withdrawData.message || withdrawData.error || "Erro ao processar PIX no gateway";
          return new Response(
            JSON.stringify({
              error: "gateway_error",
              message: errMsg,
              can_manual_approve: true,
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        pixResult = withdrawData;
      } catch (gatewayErr: any) {
        return new Response(
          JSON.stringify({
            error: "gateway_error",
            message: gatewayErr.message,
            can_manual_approve: true,
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (pixResult?.recipient) {
        await saveWithdrawalRecipientPatch(supabase, tx_id, {
          recipient_name: cleanOptionalText(pixResult.recipient.name),
          recipient_document: cleanOptionalText(pixResult.recipient.document),
          recipient_bank: cleanOptionalText(pixResult.recipient.bank_name),
          recipient_ispb: cleanOptionalText(pixResult.recipient.ispb),
          end_to_end_id: cleanOptionalText(pixResult.recipient.end_to_end_id),
        });
      }

      const confirmedPaid = !pixResult?.pending_confirmation && isTerminalPaidState(pixResult?.status);
      if (!confirmedPaid) {
        await supabase
          .from("wallet_transactions")
          .update({
            status: "processing",
            ...(pixResult?.payment_id ? { payment_id: String(pixResult.payment_id) } : {}),
            last_error: null,
          } as any)
          .eq("id", tx_id)
          .in("status", ["pending", "processing"]);

        return new Response(
          JSON.stringify({
            success: true,
            tx_id,
            pix_payment_id: pixResult?.payment_id,
            amount_sent_cents: amountToSendCents,
            pix_key: tx.pix_key,
            status: "processing",
            pending_confirmation: true,
            gateway_state: pixResult?.gateway_state || pixResult?.status || "QUEUED",
            recipient: pixResult?.recipient || null,
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 4. Atomically release locked balance and complete transaction (apenas após confirmação terminal da gateway)
      await supabase.rpc("approve_wallet_withdrawal", {
        _tx_id: tx_id,
        _admin_notes: admin_notes
          ? `Aprovado: ${admin_notes}`.slice(0, 250)
          : (tx.description || "Saque PIX aprovado"),
      });

      if (pixResult?.payment_id) {
        await supabase
          .from("wallet_transactions")
          .update({
            payment_id: pixResult.payment_id,
          })
          .eq("id", tx_id);
      }

      return new Response(
        JSON.stringify({
          success: true,
          tx_id,
          pix_payment_id: pixResult?.payment_id,
          amount_sent_cents: amountToSendCents,
          pix_key: tx.pix_key,
          status: "completed",
          recipient: pixResult?.recipient || null,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 5b. Sync Withdrawal Recipient from MisticPay (/transactions/check) ───
    if (action === "sync_withdrawal_recipient") {
      const { tx_id } = body;
      if (!tx_id) {
        return new Response(JSON.stringify({ error: "tx_id obrigatório" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: tx, error: txErr } = await supabase
        .from("wallet_transactions")
        .select("*")
        .eq("id", tx_id)
        .maybeSingle();

      if (txErr || !tx) {
        return new Response(JSON.stringify({ error: "Transação não encontrada" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const accessCheck = await verifyTenantAccessOrSuperAdmin(
        req,
        supabase,
        tx.tenant_id,
        body?.token || body?._auth_token
      );
      if (!accessCheck.authorized) {
        return new Response(JSON.stringify({ error: accessCheck.error || "Acesso negado" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const existing: MisticRecipientDetails = {
        recipient_name: cleanOptionalText((tx as any).recipient_name),
        recipient_document: cleanOptionalText((tx as any).recipient_document),
        recipient_bank: cleanOptionalText((tx as any).recipient_bank),
        recipient_ispb: cleanOptionalText((tx as any).recipient_ispb),
        end_to_end_id: cleanOptionalText((tx as any).end_to_end_id),
      };

      if (existing.recipient_name || !tx.payment_id || String(tx.payment_id).startsWith("MANUAL-") || String(tx.payment_id).startsWith("PROCESSING-")) {
        return new Response(
          JSON.stringify({ success: true, cached: Boolean(existing.recipient_name), recipient: existing }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const creds = await fetchMisticPayCentralCreds(supabase);
      if (!creds) {
        return new Response(JSON.stringify({ success: true, cached: false, recipient: existing }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const checkRes = await fetchMisticPayTransactionDetails(creds, String(tx.payment_id), 2);
      if (checkRes.details) {
        await saveWithdrawalRecipientPatch(supabase, tx.id, checkRes.details);
      }

      return new Response(
        JSON.stringify({
          success: true,
          synced: Boolean(checkRes.details),
          gateway_state: checkRes.state,
          gateway_status: checkRes.statusCode,
          gateway_reason: checkRes.reason || null,
          recipient: checkRes.details || existing,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 6. Admin: Reject Withdrawal ───
    if (action === "admin_reject_withdrawal") {
      const { tx_id, rejection_reason } = body;
      if (!tx_id) {
        return new Response(JSON.stringify({ error: "tx_id obrigatório" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: res, error } = await supabase.rpc("reject_wallet_withdrawal", {
        _tx_id: tx_id,
        _rejection_reason: rejection_reason || "Saque recusado pela administração",
      });

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // RPC returns { success, error, refunded_cents, ... }
      if (res && !res.success) {
        return new Response(JSON.stringify({ error: res.error || "Erro ao rejeitar saque" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ...res, success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 7. Admin: List All Wallets ───
    if (action === "admin_list_wallets") {
      // 1. Fetch all tenants so every client is visible in admin
      const { data: allTenants, error: tenantsErr } = await supabase
        .from("tenants")
        .select("id, name, logo_url, plan")
        .order("created_at", { ascending: false });

      if (tenantsErr) {
        console.error("Error fetching tenants:", tenantsErr);
      }

      // 2. Fetch existing wallets
      const { data: existingWallets, error } = await supabase
        .from("wallets")
        .select("*, tenants(name, logo_url, plan)")
        .order("balance_cents", { ascending: false })
        .limit(1000);

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 3. Map existing wallets by tenant_id
      const existingMap = new Map<string, any>();
      (existingWallets || []).forEach((w: any) => {
        existingMap.set(w.tenant_id, w);
      });

      // 4. Combine: ensure every registered tenant has a wallet item
      const combinedWallets = (allTenants || []).map((t: any) => {
        const existing = existingMap.get(t.id);
        if (existing) {
          return existing;
        }
        return {
          id: `w-${t.id}`,
          tenant_id: t.id,
          balance_cents: 0,
          locked_balance_cents: 0,
          total_earned_cents: 0,
          total_withdrawn_cents: 0,
          created_at: new Date().toISOString(),
          tenants: {
            name: t.name,
            logo_url: t.logo_url,
            plan: t.plan,
          },
        };
      });

      // Sort: wallets with positive balance first, then alphabetically
      combinedWallets.sort((a: any, b: any) => {
        if (b.balance_cents !== a.balance_cents) {
          return b.balance_cents - a.balance_cents;
        }
        return (a.tenants?.name || "").localeCompare(b.tenants?.name || "");
      });

      return new Response(JSON.stringify({ success: true, wallets: combinedWallets }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 8. Admin: Adjust Balance ───
    if (action === "admin_adjust_balance") {
      const { tenant_id, amount_cents, reason } = body;
      if (!tenant_id || amount_cents === undefined) {
        return new Response(JSON.stringify({ error: "tenant_id e amount_cents obrigatórios" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: res, error } = await supabase.rpc("admin_adjust_wallet", {
        _tenant_id: tenant_id,
        _amount_cents: amount_cents,
        _reason: reason || "Ajuste manual pelo administrador",
      });

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify(res), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 9. Admin: Audit Sales & Inflows ───
    if (action === "admin_audit_sales") {
      const { tenant_id, search, limit = 500 } = body;

      // 1. Fetch all orders (paid, delivered, delivering AND pending — so admin sees everything in flight)
      let ordersQuery = supabase
        .from("orders")
        .select(`
          id,
          order_number,
          tenant_id,
          discord_username,
          discord_user_id,
          product_name,
          total_cents,
          status,
          payment_provider,
          payment_id,
          commission_cents,
          seller_received_cents,
          created_at,
          updated_at,
          tenants (
            id,
            name,
            logo_url,
            plan
          )
        `)
        .eq("payment_provider", "misticpay")
        .gte("created_at", "2026-11-01T00:00:00.000Z")
        .in("status", ["paid", "delivering", "delivered", "pending_payment"])
        .order("created_at", { ascending: false })
        .limit(limit);

      if (tenant_id && tenant_id !== "all") {
        ordersQuery = ordersQuery.eq("tenant_id", tenant_id);
      }

      if (search && typeof search === "string" && search.trim()) {
        const s = search.trim();
        ordersQuery = ordersQuery.or(
          `product_name.ilike.%${s}%,discord_username.ilike.%${s}%,discord_user_id.ilike.%${s}%,payment_id.ilike.%${s}%`
        );
      }

      const { data: salesOrders, error: ordersErr } = await ordersQuery;
      if (ordersErr) {
        console.error("Error fetching sales orders:", ordersErr);
      }

      // 2. Fetch wallet deposits (money credited into store balances)
      let depositsQuery = supabase
        .from("wallet_transactions")
        .select(`
          id,
          tenant_id,
          type,
          amount_cents,
          fee_cents,
          net_amount_cents,
          description,
          status,
          payment_id,
          created_at,
          completed_at,
          tenants (
            id,
            name,
            logo_url,
            plan
          )
        `)
        .eq("type", "deposit")
        .order("created_at", { ascending: false })
        .limit(limit);

      if (tenant_id && tenant_id !== "all") {
        depositsQuery = depositsQuery.eq("tenant_id", tenant_id);
      }

      const { data: walletDeposits, error: depErr } = await depositsQuery;
      if (depErr) {
        console.error("Error fetching wallet deposits:", depErr);
      }

      // Calculate audit totals
      let totalSalesCents = 0;
      let totalSalesCount = 0;

      for (const o of salesOrders || []) {
        totalSalesCents += o.total_cents || 0;
        totalSalesCount += 1;
      }

      // If no orders yet but wallet has deposits
      if (totalSalesCents === 0 && (walletDeposits || []).length > 0) {
        for (const d of walletDeposits || []) {
          totalSalesCents += d.amount_cents || 0;
          totalSalesCount += 1;
        }
      }

      return new Response(
        JSON.stringify({
          success: true,
          sales: salesOrders || [],
          deposits: walletDeposits || [],
          summary: {
            total_sales_cents: totalSalesCents,
            total_sales_count: totalSalesCount,
            total_platform_fees_cents: Math.round(totalSalesCents * 0.01),
            average_ticket_cents: totalSalesCount > 0 ? Math.round(totalSalesCents / totalSalesCount) : 0,
          },
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 8. Admin: Update Withdrawal Rules ───
    if (action === "admin_update_withdrawal_rules") {
      const { min_withdrawal_cents, withdrawal_fee_cents, weekly_free_withdrawals } = body;

      const updateData: any = {};
      if (typeof min_withdrawal_cents === "number" && min_withdrawal_cents >= 100) {
        updateData.min_withdrawal_cents = min_withdrawal_cents;
      }
      if (typeof withdrawal_fee_cents === "number" && withdrawal_fee_cents >= 0) {
        updateData.withdrawal_fee_cents = withdrawal_fee_cents;
      }
      if (typeof weekly_free_withdrawals === "number" && weekly_free_withdrawals >= 0) {
        updateData.weekly_free_withdrawals = weekly_free_withdrawals;
      }

      const { data: lcRow } = await supabase.from("landing_config").select("id").limit(1).single();
      if (!lcRow) {
        return new Response(JSON.stringify({ error: "landing_config não encontrada" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: updated, error: updateErr } = await supabase
        .from("landing_config")
        .update(updateData)
        .eq("id", lcRow.id)
        .select()
        .single();

      if (updateErr) {
        return new Response(JSON.stringify({ error: updateErr.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ success: true, updated }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── 10. Admin: Audit MisticPay Withdrawals vs Database ───
    if (action === "admin_audit_misticpay_withdrawals") {
      const limit = Math.min(Math.max(Number(body?.limit) || 100, 1), 150);
      const creds = await fetchMisticPayCentralCreds(supabase);
      if (!creds) {
        return new Response(
          JSON.stringify({ error: "Credenciais da MisticPay central não configuradas em landing_config" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: rows, error: rowsErr } = await supabase
        .from("wallet_transactions")
        .select(
          "id, tenant_id, amount_cents, fee_cents, net_amount_cents, pix_key, pix_key_type, payment_id, provider, status, description, created_at, completed_at, recipient_name, tenants(name)"
        )
        .eq("type", "withdrawal")
        .in("status", ["completed", "processing"])
        .not("payment_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(limit);

      if (rowsErr) {
        return new Response(JSON.stringify({ error: rowsErr.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const candidates = (rows || []).filter((r: any) => {
        const pid = String(r.payment_id || "");
        if (!pid || pid.startsWith("MANUAL-") || pid.startsWith("PROCESSING-")) return false;
        const prov = String(r.provider || "").toLowerCase();
        if (prov && prov !== "misticpay" && prov !== "mistic_pay") return false;
        return true;
      });

      const items: any[] = [];
      let confirmed_paid = 0;
      let gateway_failed = 0;
      let still_processing = 0;
      let unknown = 0;
      let total_failed_net_cents = 0;

      for (let i = 0; i < candidates.length; i += 3) {
        const chunk = candidates.slice(i, i + 3);
        const checkedChunk = await Promise.all(
          chunk.map(async (r: any) => {
            const checkRes = await fetchMisticPayTransactionDetails(creds, String(r.payment_id), 1);
            const auditStatus = classifyMisticPayAuditState(checkRes.state, checkRes.statusCode);
            if (auditStatus === "confirmed_paid" && !r.recipient_name && checkRes.details) {
              await saveWithdrawalRecipientPatch(supabase, r.id, checkRes.details);
            }
            return { row: r, checkRes, auditStatus };
          })
        );

        for (const entry of checkedChunk) {
          const { row: r, checkRes, auditStatus } = entry;
          if (auditStatus === "confirmed_paid") confirmed_paid += 1;
          else if (auditStatus === "gateway_failed") {
            gateway_failed += 1;
            total_failed_net_cents += Number(r.net_amount_cents || r.amount_cents || 0);
          } else if (auditStatus === "still_processing") still_processing += 1;
          else unknown += 1;

          items.push({
            id: r.id,
            tenant_id: r.tenant_id,
            tenant_name: (r as any)?.tenants?.name || "Loja",
            amount_cents: r.amount_cents,
            net_amount_cents: r.net_amount_cents,
            fee_cents: r.fee_cents,
            pix_key: r.pix_key,
            pix_key_type: r.pix_key_type,
            payment_id: r.payment_id,
            db_status: r.status,
            gateway_state: checkRes.state,
            gateway_status_code: checkRes.statusCode,
            audit_status: auditStatus,
            gateway_reason: checkRes.reason || null,
            created_at: r.created_at,
            completed_at: r.completed_at,
            beneficiary_name: checkRes.details?.recipient_name || r.recipient_name || null,
          });
        }
      }

      const priority: Record<string, number> = {
        gateway_failed: 0,
        still_processing: 1,
        unknown: 2,
        confirmed_paid: 3,
      };
      items.sort((a, b) => (priority[a.audit_status] ?? 9) - (priority[b.audit_status] ?? 9));

      return new Response(
        JSON.stringify({
          success: true,
          summary: {
            total_checked: items.length,
            confirmed_paid,
            gateway_failed,
            still_processing,
            unknown,
            total_failed_net_cents,
          },
          items,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 11. Admin: Safe Refund of Failed Completed/Processing Withdrawal ───
    if (action === "admin_refund_failed_withdrawal") {
      const { tx_id, rejection_reason, force } = body;
      if (!tx_id) {
        return new Response(JSON.stringify({ error: "tx_id obrigatório" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: tx, error: txErr } = await supabase
        .from("wallet_transactions")
        .select("id, tenant_id, type, status, amount_cents, net_amount_cents, payment_id, provider")
        .eq("id", tx_id)
        .maybeSingle();

      if (txErr || !tx) {
        return new Response(JSON.stringify({ error: "Transação não encontrada" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (tx.type !== "withdrawal") {
        return new Response(JSON.stringify({ error: "Transação não é um saque" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (tx.status === "rejected") {
        return new Response(JSON.stringify({ error: "Este saque já foi rejeitado e estornado anteriormente" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const pid = String(tx.payment_id || "");
      const hasMisticId = Boolean(pid && !pid.startsWith("MANUAL-") && !pid.startsWith("PROCESSING-"));
      let gatewayState: string | null = null;

      if (hasMisticId) {
        const creds = await fetchMisticPayCentralCreds(supabase);
        if (!creds) {
          return new Response(
            JSON.stringify({ error: "Credenciais da MisticPay não encontradas para validar o estorno" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const checkRes = await fetchMisticPayTransactionDetails(creds, pid, 2);
        gatewayState = checkRes.state;

        if (isTerminalPaidState(checkRes.state)) {
          return new Response(
            JSON.stringify({
              error: `A MisticPay confirma que este PIX foi CONCLUÍDO (${checkRes.state}). Estorno bloqueado para evitar duplicidade.`,
              gateway_state: checkRes.state,
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        if (!isTerminalFailedState(checkRes.state) && !force) {
          return new Response(
            JSON.stringify({
              error: `A MisticPay reportou status '${checkRes.state || checkRes.reason || "desconhecido"}' (HTTP ${checkRes.statusCode ?? "?"}). Apenas saques com FALHA confirmada podem ser estornados automaticamente.`,
              gateway_state: checkRes.state,
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else if (tx.status === "completed" && !force) {
        return new Response(
          JSON.stringify({ error: "Saque concluído sem ID MisticPay válido (ex.: aprovação manual)." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const reason =
        cleanOptionalText(rejection_reason) ||
        `Estorno administrativo: transferência PIX falhou na MisticPay (${gatewayState || "FALHA"}). O saldo foi devolvido para a carteira.`;

      const rpcName =
        tx.status === "completed" ? "refund_failed_completed_withdrawal" : "reject_wallet_withdrawal";
      const { data: rpcData, error: rpcErr } = await supabase.rpc(rpcName, {
        _tx_id: tx_id,
        _rejection_reason: reason,
      });

      if (rpcErr) {
        return new Response(JSON.stringify({ error: rpcErr.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (rpcData && rpcData.success === false) {
        return new Response(JSON.stringify({ error: rpcData.error || "Erro ao estornar saque" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(
        JSON.stringify({
          ...(rpcData || {}),
          success: true,
          gateway_state: gatewayState,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 12. Reprocess Pending & Reconcile Processing Withdrawals (cron / admin) ───
    if (action === "retry_pending_withdrawals" || action === "admin_retry_pending_withdrawals") {
      if (action === "retry_pending_withdrawals") {
        const authRes = await verifySuperAdminOrServiceRole(req, supabase);
        if (!authRes.authorized) {
          return new Response(
            JSON.stringify({ error: authRes.error || "Acesso negado" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const force = Boolean(body?.force);
      const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();

      const { data: lCfg } = await supabase
        .from("landing_config")
        .select("system_url")
        .limit(1)
        .maybeSingle();

      const panelUrl = `${String(lCfg?.system_url || "https://drikahub.com").replace(/\/$/, "")}/admin/carteira`;

      // Fase 1: Reconciliar saques em status "processing" consultando /api/transactions/check na MisticPay
      const reconciledResults: any[] = [];
      const { data: processingRows } = await supabase
        .from("wallet_transactions")
        .select("id, tenant_id, amount_cents, net_amount_cents, pix_key, pix_key_type, payment_id, provider, created_at, tenants(name)")
        .eq("type", "withdrawal")
        .eq("status", "processing")
        .not("payment_id", "is", null)
        .order("created_at", { ascending: true })
        .limit(20);

      const misticProcessing = (processingRows || []).filter((r: any) => {
        const pid = String(r.payment_id || "");
        if (!pid || pid.startsWith("MANUAL-") || pid.startsWith("PROCESSING-")) return false;
        const prov = String(r.provider || "").toLowerCase();
        return !prov || prov === "misticpay" || prov === "mistic_pay";
      });

      if (misticProcessing.length > 0) {
        const creds = await fetchMisticPayCentralCreds(supabase);
        if (creds) {
          for (const row of misticProcessing) {
            const checkRes = await fetchMisticPayTransactionDetails(creds, String(row.payment_id), 1);
            if (isTerminalPaidState(checkRes.state)) {
              await supabase.rpc("approve_wallet_withdrawal", {
                _tx_id: row.id,
                _admin_notes: `Saque PIX confirmado automaticamente via conciliação (${checkRes.state})`,
              });
              if (checkRes.details) {
                await saveWithdrawalRecipientPatch(supabase, row.id, checkRes.details);
              }
              reconciledResults.push({
                id: row.id,
                status: "completed",
                reconciled_from: "processing",
                gateway_state: checkRes.state,
              });
            } else if (isTerminalFailedState(checkRes.state)) {
              const reason = `Transferência PIX falhou na gateway (${checkRes.state}). O valor foi devolvido automaticamente ao seu saldo.`;
              const { data: rej } = await supabase.rpc("reject_wallet_withdrawal", {
                _tx_id: row.id,
                _rejection_reason: reason,
              });
              if (rej && rej.success !== false) {
                const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
                const sendCents = row.net_amount_cents && row.net_amount_cents > 0 ? row.net_amount_cents : row.amount_cents;
                await dmAdmins({
                  title: "⚠️ SAQUE FALHOU NO BANCO — ESTORNADO AUTOMATICAMENTE",
                  description: `O saque da loja **${(row as any)?.tenants?.name || "Loja Lojista"}** entrou em processamento mas retornou **${checkRes.state}** na MisticPay. O saldo foi devolvido ao cliente automaticamente.`,
                  color: 0xef4444,
                  fields: [
                    { name: "🏪 Loja", value: (row as any)?.tenants?.name || "Loja Lojista", inline: true },
                    { name: "💵 Líquido", value: brl(sendCents), inline: true },
                    { name: "🔑 Chave PIX", value: `\`${row.pix_key}\``, inline: false },
                    { name: "🆔 Gateway ID", value: `\`${row.payment_id}\``, inline: false },
                  ],
                  timestamp: new Date().toISOString(),
                }, panelUrl);
              }
              reconciledResults.push({
                id: row.id,
                status: "rejected",
                reconciled_from: "processing",
                gateway_state: checkRes.state,
              });
            } else {
              reconciledResults.push({
                id: row.id,
                status: "processing",
                reconciled_from: "processing",
                gateway_state: checkRes.state || "PENDING",
              });
            }
          }
        }
      }

      // Fase 2: Reprocessar saques em "pending" ainda sem payment_id
      let q = supabase
        .from("wallet_transactions")
        .select("id, tenant_id, pix_key, pix_key_type, last_attempt_at, retry_count, tenants(name)")
        .eq("type", "withdrawal")
        .eq("status", "pending")
        .is("payment_id", null)
        .lt("retry_count", 24)
        .order("created_at", { ascending: true })
        .limit(5);

      if (!force) {
        q = q.or(`last_attempt_at.is.null,last_attempt_at.lt.${twoMinAgo}`);
      }

      const { data: pendingRows, error: qErr } = await q;
      if (qErr) throw new Error(qErr.message);

      const results: any[] = [];
      for (const row of pendingRows || []) {
        const r = await autoProcessWithdrawal(supabase, row.id, {
          tenantName: (row as any)?.tenants?.name || "Loja Lojista",
          pixKey: row.pix_key || "",
          pixKeyType: row.pix_key_type || "aleatoria",
          panelBase: lCfg?.system_url || "https://drikahub.com",
        });
        results.push({ id: row.id, ...r });
      }

      const allResults = [...reconciledResults, ...results];
      return new Response(
        JSON.stringify({
          success: true,
          processed: allResults.length,
          reconciled_processing: reconciledResults.length,
          retried_pending: results.length,
          results: allResults,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 13. Admin Owner Profit Withdrawal (Taxa Zero via MisticPay Central) ───
    if (action === "admin_owner_withdraw") {
      const amountCents = Math.round(Number(body?.amount_cents || 0));
      const pixKey = String(body?.pix_key || "").trim();
      const pixKeyType = String(body?.pix_key_type || "aleatoria").trim().toLowerCase();
      const description = cleanOptionalText(body?.description) || "Saque lucro plataforma (Taxa Zero)";

      if (!amountCents || amountCents < 100) {
        return new Response(
          JSON.stringify({ error: "Valor mínimo para saque é de R$ 1,00." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!pixKey) {
        return new Response(
          JSON.stringify({ error: "Informe a chave PIX de destino." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (isPixCopiaEColaPayload(pixKey)) {
        return new Response(
          JSON.stringify({ error: "Você colou um código PIX Copia e Cola. Informe apenas a chave PIX (CPF, CNPJ, E-mail, Telefone ou Chave Aleatória)." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: reserved, error: reserveErr } = await supabase.rpc("reserve_platform_withdrawal", {
        _admin_user_id: adminCallerUser?.id || null,
        _amount_cents: amountCents,
        _pix_key: pixKey,
        _pix_key_type: pixKeyType,
        _description: description,
      });

      if (reserveErr) {
        return new Response(
          JSON.stringify({ error: reserveErr.message }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!reserved || reserved.success === false) {
        return new Response(
          JSON.stringify({
            error: reserved?.error || "Não foi possível reservar o saque de lucro.",
            available_profit_cents: reserved?.available_profit_cents ?? 0,
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const ownerTxId = reserved.id;
      let pixResult: any = null;
      try {
        const withdrawRes = await fetch(`${SUPABASE_URL}/functions/v1/wallet-pix-withdraw`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${SERVICE_ROLE}`,
            apikey: SERVICE_ROLE,
          },
          body: JSON.stringify({
            tenant_id: "central",
            is_platform_withdrawal: true,
            amount_cents: amountCents,
            pix_key: pixKey,
            pix_key_type: pixKeyType,
            provider_key: "misticpay",
            description,
          }),
        });

        const withdrawData = await withdrawRes.json().catch(() => ({}));
        if (!withdrawRes.ok || withdrawData.error) {
          const errMsg = withdrawData?.message || withdrawData?.error || `Erro HTTP ${withdrawRes.status} ao enviar PIX pela MisticPay`;
          await supabase
            .from("platform_withdrawals")
            .update({
              status: "failed",
              last_error: String(errMsg).slice(0, 500),
              updated_at: new Date().toISOString(),
            } as any)
            .eq("id", ownerTxId);

          return new Response(
            JSON.stringify({ error: errMsg }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        pixResult = withdrawData;
      } catch (gwErr: any) {
        const errMsg = String(gwErr?.message || gwErr || "Falha de comunicação com a MisticPay");
        await supabase
          .from("platform_withdrawals")
          .update({
            status: "failed",
            last_error: errMsg.slice(0, 500),
            updated_at: new Date().toISOString(),
          } as any)
          .eq("id", ownerTxId);

        return new Response(
          JSON.stringify({ error: errMsg }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const confirmedPaid = !pixResult?.pending_confirmation && isTerminalPaidState(pixResult?.status);
      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, any> = {
        status: confirmedPaid ? "completed" : "processing",
        payment_id: pixResult?.payment_id ? String(pixResult.payment_id) : null,
        completed_at: confirmedPaid ? nowIso : null,
        updated_at: nowIso,
        last_error: null,
      };

      if (pixResult?.recipient) {
        if (cleanOptionalText(pixResult.recipient.name)) updatePayload.recipient_name = cleanOptionalText(pixResult.recipient.name);
        if (cleanOptionalText(pixResult.recipient.document)) updatePayload.recipient_document = cleanOptionalText(pixResult.recipient.document);
        if (cleanOptionalText(pixResult.recipient.bank_name)) updatePayload.recipient_bank = cleanOptionalText(pixResult.recipient.bank_name);
        if (cleanOptionalText(pixResult.recipient.ispb)) updatePayload.recipient_ispb = cleanOptionalText(pixResult.recipient.ispb);
        if (cleanOptionalText(pixResult.recipient.end_to_end_id)) updatePayload.end_to_end_id = cleanOptionalText(pixResult.recipient.end_to_end_id);
      }

      const { data: updatedWithdrawal } = await supabase
        .from("platform_withdrawals")
        .update(updatePayload)
        .eq("id", ownerTxId)
        .select("*")
        .single();

      return new Response(
        JSON.stringify({
          success: true,
          withdrawal: updatedWithdrawal,
          payment_id: pixResult?.payment_id || null,
          status: updatePayload.status,
          pending_confirmation: !confirmedPaid,
          gateway_state: pixResult?.gateway_state || pixResult?.status || "QUEUED",
          available_profit_after_cents: reserved.available_profit_after_cents ?? 0,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── 14. Admin List & Reconcile Owner Withdrawals ───
    if (action === "admin_list_owner_withdrawals" || action === "admin_reconcile_owner_withdrawals") {
      const { data: rows, error: listErr } = await supabase
        .from("platform_withdrawals")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);

      if (listErr) {
        return new Response(
          JSON.stringify({ error: listErr.message }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const list = rows || [];
      const processingItems = list.filter((r: any) => r.status === "processing" && r.payment_id);

      if (processingItems.length > 0) {
        const creds = await fetchMisticPayCentralCreds(supabase);
        if (creds) {
          for (const item of processingItems) {
            const checkRes = await fetchMisticPayTransactionDetails(creds, String(item.payment_id), 1);
            const nowIso = new Date().toISOString();
            if (isTerminalPaidState(checkRes.state)) {
              const patch: Record<string, any> = {
                status: "completed",
                completed_at: nowIso,
                updated_at: nowIso,
                last_error: null,
              };
              if (checkRes.details) {
                Object.assign(patch, checkRes.details);
              }
              const { data: updated } = await supabase
                .from("platform_withdrawals")
                .update(patch)
                .eq("id", item.id)
                .select("*")
                .single();
              if (updated) Object.assign(item, updated);
            } else if (isTerminalFailedState(checkRes.state)) {
              const patch: Record<string, any> = {
                status: "failed",
                last_error: `Transferência falhou na MisticPay (${checkRes.state}) — lucro retornado para saque`,
                updated_at: nowIso,
              };
              const { data: updated } = await supabase
                .from("platform_withdrawals")
                .update(patch)
                .eq("id", item.id)
                .select("*")
                .single();
              if (updated) Object.assign(item, updated);
            }
          }
        }
      }

      return new Response(
        JSON.stringify({ success: true, withdrawals: list }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ error: "Ação não reconhecida" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[manage-wallet] error:", err);
    return new Response(JSON.stringify({ error: err.message || "Erro interno" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
