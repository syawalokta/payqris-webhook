"use strict";

// Vercel Serverless Function. Body mentah dibaca sendiri supaya signature
// dicek dari teks yang persis dikirim PayQRIS.

const { handleWebhook } = require("../lib/webhook");
const { readBody } = require("../lib/body");

module.exports = async function handler(req, res) {
  let rawBody = null;
  let body = null;
  if (req.method === "POST") {
    try {
      // Baca stream mentah kalau belum dibaca platform. Kalau sudah (stream
      // selesai) atau kosong, pakai body hasil parse dari platform.
      if (!req.readableEnded) rawBody = await readBody(req);
      if (!rawBody) (rawBody = null), (body = req.body ?? null);
    } catch (err) {
      return send(res, { status: err.status || 400, body: { success: false, error: err.message } });
    }
    if (typeof body === "string") (rawBody = body), (body = null);
    else if (Buffer.isBuffer(body)) (rawBody = body.toString("utf8")), (body = null);
  }
  let result;
  try {
    result = await handleWebhook({ method: req.method, headers: req.headers, rawBody, body });
  } catch (err) {
    console.error("[Webhook] Error:", err);
    result = { status: 500, body: { success: false, error: "Terjadi kesalahan internal" } };
  }
  return send(res, result);
};

function send(res, { status, body }) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
