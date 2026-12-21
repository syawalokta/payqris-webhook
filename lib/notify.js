"use strict";

// Notifikasi Telegram dan forward webhook (keduanya opsional).

const escapeHtml = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function formatRupiah(value) {
  const n = Number(value);
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0 }).format(
    Number.isFinite(n) ? n : 0,
  );
}

function telegramText(data, event) {
  const status = String(data.status || event || "").toUpperCase();
  const icon = event === "payment.paid" || data.status === "paid" ? "✅" : event === "webhook.test" ? "🔔" : "ℹ️";
  const rows = [
    [`Status`, `<code>${escapeHtml(status)}</code>`],
    [`Invoice`, `<code>${escapeHtml(data.invoice_id || "-")}</code>`],
    [`Referensi`, data.reference_id ? `<code>${escapeHtml(data.reference_id)}</code>` : ""],
    [`Ref. merchant`, data.merchant_reference_id ? `<code>${escapeHtml(data.merchant_reference_id)}</code>` : ""],
    [`Merchant`, escapeHtml(data.merchant_name || "")],
    [`Total bayar`, data.pay_amount != null ? `<b>${formatRupiah(data.pay_amount)}</b>` : ""],
    [`Fee`, data.fee_amount != null && Number(data.fee_amount) ? formatRupiah(data.fee_amount) : ""],
    [`Diterima`, data.net_amount != null && Number(data.net_amount) ? formatRupiah(data.net_amount) : ""],
    [`Waktu`, escapeHtml(data.paid_at || data.created_at || "")],
  ].filter(([, v]) => v);
  return [`${icon} <b>PayQRIS · ${escapeHtml(event || "webhook")}</b>`, "", ...rows.map(([k, v]) => `${k}: ${v}`)].join("\n");
}

async function postJson(url, body, { headers = {}, timeoutMs }) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Kirim notifikasi ke Telegram. Tidak melempar error; hasilnya dicatat di log. */
async function sendTelegram(data, event, cfg) {
  if (!cfg.telegramToken || !cfg.telegramChatId) return { skipped: true };
  try {
    const res = await postJson(
      `https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`,
      { chat_id: cfg.telegramChatId, text: telegramText(data, event), parse_mode: "HTML", disable_web_page_preview: true },
      { timeoutMs: cfg.outboundTimeoutMs },
    );
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      console.error(`[Telegram] Gagal (${res.status}): ${detail.description || "tanpa keterangan"}`);
      return { ok: false, status: res.status };
    }
    return { ok: true };
  } catch (err) {
    console.error(`[Telegram] Gagal: ${err.name === "TimeoutError" ? "timeout" : err.message}`);
    return { ok: false };
  }
}

/** Teruskan webhook apa adanya (body + signature asli) ke FORWARD_URL. */
async function forwardWebhook(rawBody, event, signature, cfg) {
  if (!cfg.forwardUrl) return { skipped: true };
  try {
    const res = await postJson(cfg.forwardUrl, rawBody, {
      timeoutMs: cfg.outboundTimeoutMs,
      headers: { "X-Event": event || "", "X-Signature": signature || "", "X-Forwarded-By": "PayQRIS-Webhook-Receiver" },
    });
    if (!res.ok) console.error(`[Forward] ${cfg.forwardUrl} membalas HTTP ${res.status}`);
    return { ok: res.ok, status: res.status };
  } catch (err) {
    console.error(`[Forward] Gagal ke ${cfg.forwardUrl}: ${err.name === "TimeoutError" ? "timeout" : err.message}`);
    return { ok: false };
  }
}

module.exports = { escapeHtml, formatRupiah, telegramText, sendTelegram, forwardWebhook };
