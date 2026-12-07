# Deploying to a Linux VPS (later)

Everything runs on one small VPS (1 vCPU / 1 GB RAM is plenty). Each turf business can run its own server, with its own WhatsApp credentials.

## 1. Server setup (Ubuntu 24.04)

```bash
sudo apt update && sudo apt install -y nginx git
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm install -g pm2
sudo adduser --disabled-password claudex && sudo su - claudex
git clone <your-repo-url> claudex && cd claudex/backend
npm ci && npm run build
cp .env.example .env && nano .env      # NODE_ENV=production, JWT_SECRET, PUBLIC_BASE_URL=https://your-domain, WhatsApp keys
chmod 600 .env
```

The backend refuses to start in production with a weak `JWT_SECRET`, or with missing WhatsApp secrets in cloud mode.

## 2. Run with PM2

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup        # run the printed command so it starts on boot
pm2 logs claudex-backend
```

Keep a single instance: SQLite has one writer, and bookings rely on its transactions to stop double booking.

## 3. Nginx + HTTPS

`/etc/nginx/sites-available/claudex`:

```nginx
server {
    server_name your-domain.example;
    client_max_body_size 10m;

    location /socket.io/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 75s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/claudex /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d your-domain.example   # free HTTPS
```

Then set the Meta webhook to `https://your-domain.example/webhook/whatsapp`, and build the app with `EXPO_PUBLIC_API_URL=https://your-domain.example`.

## 4. Data and backups

- The database is `backend/data/turf.sqlite` (WAL mode). Payment screenshots are in `backend/data/media/`.
- The scheduler writes a daily snapshot to `backend/data/backups/` and keeps `BACKUP_KEEP_DAYS`. Take an extra one any time with `npm run backup`.
- Before every schema migration, a backup is written automatically.
- Copy the backups off the server. For example, a nightly cron job:
  ```
  0 3 * * * rsync -a /home/claudex/claudex/backend/data/backups/ backup-host:claudex/
  ```

## 5. Updating

```bash
cd ~/claudex && git pull && cd backend && npm ci && npm run build && pm2 restart claudex-backend
```

## 6. Release APK for owners

From `owner-app/`, with `EXPO_PUBLIC_API_URL` pointing at the server:

```bash
npx eas-cli@latest build -p android --profile preview
```

This produces an installable APK. Use `--profile production` for a Play Store bundle; the Play Store needs a one-time developer fee, so it is optional.

## Secrets checklist

- `backend/.env` is mode 600, never committed, never copied into the app.
- The app only contains the public API URL.
- Rotate `WHATSAPP_ACCESS_TOKEN` if it leaks, from Meta Business Settings → System users.
- Changing `JWT_SECRET` signs everyone out.
