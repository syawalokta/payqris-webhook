"use strict";

// Konfigurasi dari environment variable. Di Vercel/Railway diisi lewat
// dashboard; di lokal/VPS lewat file .env (dibaca server.js).

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

function config() {
  return {
    secret: String(process.env.WEBHOOK_SECRET || "").trim(),
    forwardUrl: String(process.env.FORWARD_URL || "").trim(),
    telegramToken: String(process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    telegramChatId: String(process.env.TELEGRAM_CHAT_ID || "").trim(),
    // PayQRIS menunggu balasan maksimal 10 detik. Pemanggilan keluar dibatasi
    // lebih pendek supaya balasan tetap terkirim tepat waktu.
    outboundTimeoutMs: num(process.env.OUTBOUND_TIMEOUT_MS, 4000),
    // Batas ukuran body (PayQRIS juga membatasi 64 KB).
    maxBodyBytes: num(process.env.MAX_BODY_BYTES, 64 * 1024),
    // Berapa lama event yang sudah diproses diingat untuk menolak duplikat.
    dedupeTtlMs: num(process.env.DEDUPE_TTL_HOURS, 24) * 60 * 60 * 1000,
  };
}

module.exports = { config };
