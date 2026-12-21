// Konfigurasi PM2 untuk VPS: pm2 start ecosystem.config.js
module.exports = {
  apps: [
    {
      name: "payqris-webhook",
      script: "server.js",
      instances: 1, // satu proses: pencegah duplikat bawaan disimpan di memori
      autorestart: true,
      max_memory_restart: "200M",
      env: { NODE_ENV: "production" },
    },
  ],
};
