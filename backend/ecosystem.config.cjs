// PM2 process file for a Linux VPS:  pm2 start ecosystem.config.cjs && pm2 save
// The backend reads backend/.env itself (node --env-file-if-exists=.env).
module.exports = {
  apps: [
    {
      name: 'claudex-backend',
      cwd: __dirname,
      script: 'dist/src/server.js',
      node_args: '--env-file-if-exists=.env',
      instances: 1, // SQLite: keep a single instance
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '300M',
      kill_timeout: 6000,
      env: { NODE_ENV: 'production' },
    },
  ],
};
