"use strict";

// Server Node mandiri: untuk VPS, Railway, Render, Docker, atau lokal.
// Vercel biasanya memakai api/webhook.js, tapi preset "Node" di Vercel memakai
// file ini. Di sana file ini di-import, bukan dijalankan, jadi yang diekspor
// harus fungsi (req, res).

try {
  require("dotenv").config();
} catch {
  // dotenv opsional: di Railway/Docker variabel diisi dari platform.
}

const http = require("http");
const { handleWebhook } = require("./lib/webhook");
const { readBody } = require("./lib/body");
const { config } = require("./lib/config");

// URL webhook yang diterima. "/" juga diterima supaya cukup memasukkan
// domain saja di dashboard PayQRIS.
const WEBHOOK_PATHS = new Set(["/", "/api/webhook", "/webhook"]);

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

async function handler(req, res) {
  const path = (req.url || "/").split("?")[0].replace(/\/+$/, "") || "/";
  try {
    if (path === "/health" || path === "/healthz") return send(res, 200, { ok: true });
    if (!WEBHOOK_PATHS.has(path)) return send(res, 404, { success: false, error: "Tidak ditemukan" });
    let rawBody = null;
    if (req.method === "POST") {
      const declared = Number(req.headers["content-length"] || 0);
      if (declared > config().maxBodyBytes) {
        req.resume();
        return send(res, 413, { success: false, error: "Body terlalu besar" });
      }
      rawBody = await readBody(req);
    }
    const result = await handleWebhook({ method: req.method, headers: req.headers, rawBody });
    return send(res, result.status, result.body);
  } catch (err) {
    if (err.status === 413) return send(res, 413, { success: false, error: "Body terlalu besar" });
    console.error("[Server] Error:", err);
    return send(res, 500, { success: false, error: "Terjadi kesalahan internal" });
  }
}

const createServer = () => http.createServer(handler);

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  // 0.0.0.0 supaya bisa diakses dari luar container (Railway, Docker, VPS).
  const host = process.env.HOST || "0.0.0.0";
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`PayQRIS Webhook Receiver jalan di http://${host}:${port}`);
    console.log(`  Webhook : POST /api/webhook (atau /)`);
    console.log(`  Health  : GET /health`);
    console.log(`  Secret  : ${config().secret ? "terpasang" : "BELUM DIISI (WEBHOOK_SECRET)"}`);
  });
  // Berhenti dengan rapi saat platform/systemd/pm2 mengirim SIGTERM.
  const stop = (sig) => {
    console.log(`${sig} diterima, menutup server...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

module.exports = handler;
module.exports.createServer = createServer;
