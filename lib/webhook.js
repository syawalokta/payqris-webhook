"use strict";

// Inti penerima webhook, tidak bergantung platform. Vercel (api/webhook.js)
// dan server Node (server.js, untuk VPS/Railway/lokal) sama-sama memanggil
// handleWebhook() lalu mengirim { status, body } yang dikembalikan.

const { config } = require("./config");
const { verifySignature } = require("./signature");
const { getStore } = require("./dedupe");
const { sendTelegram, forwardWebhook } = require("./notify");
const handlers = require("../handlers");

const EVENTS = {
  "payment.paid": "onPaymentPaid",
  "payment.pending": "onPaymentPending",
  "payment.expired": "onPaymentExpired",
  "payment.failed": "onPaymentFailed",
  "payment.cancelled": "onPaymentFailed",
  "webhook.test": "onWebhookTest",
};

const json = (status, body) => ({ status, body });

function header(headers, name) {
  const v = headers?.[name] ?? headers?.[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v || "";
}

function info() {
  return json(200, {
    name: "PayQRIS Webhook Receiver",
    status: "online",
    configured: Boolean(config().secret),
  });
}

/**
 * @param {object} req
 * @param {string} req.method
 * @param {object} req.headers  header (nama huruf kecil)
 * @param {string|null} req.rawBody  body mentah (utf8), bila tersedia
 * @param {object|null} req.body  body hasil parse, bila rawBody tidak ada
 */
async function handleWebhook({ method, headers = {}, rawBody = null, body = null }) {
  if (method === "GET" || method === "HEAD") return info();
  if (method !== "POST") return json(405, { success: false, error: "Gunakan POST" });

  const cfg = config();
  if (!cfg.secret) {
    console.error("[Config] WEBHOOK_SECRET belum diisi");
    return json(500, { success: false, error: "Receiver belum dikonfigurasi" });
  }

  let payload = body;
  if (rawBody != null) {
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json(400, { success: false, error: "Body harus JSON" });
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return json(400, { success: false, error: "Payload tidak valid" });

  const signature = header(headers, "x-signature");
  if (!verifySignature(rawBody ?? payload, signature, cfg.secret)) {
    console.warn("[Keamanan] Signature tidak valid, permintaan ditolak");
    return json(401, { success: false, error: "Signature tidak valid" });
  }

  const event = String(header(headers, "x-event") || payload.event || "").toLowerCase();
  const isTest = event === "webhook.test";
  const key = `${event}:${payload.invoice_id || ""}`;
  const store = getStore();

  // Tes dari dashboard selalu diproses; event lain hanya sekali.
  if (!isTest && payload.invoice_id) {
    const state = await store.begin(key, cfg.dedupeTtlMs);
    if (state === "done") return json(200, { success: true, duplicate: true, invoice_id: payload.invoice_id, event });
    // Masih diproses oleh permintaan lain: minta PayQRIS mencoba lagi nanti.
    if (state === "processing") return json(409, { success: false, error: "Event sedang diproses" });
  }

  try {
    const fn = handlers[EVENTS[event]];
    if (typeof fn === "function") await fn(payload, { event });
    else console.log(`[Event] ${event || "(tanpa nama)"} diterima, tidak ada handler`);
  } catch (err) {
    // Gagal di logika aplikasi: jangan tandai selesai, supaya kiriman ulang
    // PayQRIS diproses lagi.
    if (!isTest && payload.invoice_id) await store.release(key);
    console.error(`[Handler] ${event} gagal:`, err);
    return json(500, { success: false, error: "Gagal memproses event" });
  }
  if (!isTest && payload.invoice_id) await store.finish(key, cfg.dedupeTtlMs);

  // Notifikasi & forward berjalan bersamaan dan dibatasi waktunya. Gagal di
  // sini tidak membuat PayQRIS mengirim ulang (event sudah diproses).
  const notifyTelegram = event === "payment.paid" || isTest;
  await Promise.all([
    notifyTelegram ? sendTelegram(payload, event, cfg) : null,
    forwardWebhook(rawBody ?? JSON.stringify(payload), event, signature, cfg),
  ]);

  return json(200, { success: true, invoice_id: payload.invoice_id || null, event });
}

module.exports = { handleWebhook, EVENTS };
