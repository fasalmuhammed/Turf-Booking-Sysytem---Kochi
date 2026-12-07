// Finds this computer's Wi-Fi/LAN IP and writes owner-app/.env so the phone app
// can reach the backend.   Usage: npm run app:env [-- --port 3000]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portArg = process.argv.indexOf('--port');
const port = portArg > 0 ? process.argv[portArg + 1] : '3000';

const candidates = Object.entries(os.networkInterfaces())
  .flatMap(([name, addrs]) => (addrs ?? []).map((a) => ({ name, ...a })))
  .filter((a) => a.family === 'IPv4' && !a.internal && !/^169\.254\./.test(a.address))
  // prefer typical home/office ranges and Wi-Fi/Ethernet adapters over VPN/virtual ones
  .sort((a, b) => score(b) - score(a));

function score(a) {
  let s = 0;
  if (/^192\.168\./.test(a.address)) s += 3;
  if (/^10\./.test(a.address) || /^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) s += 2;
  if (/wi-?fi|wlan|en0|eth|ethernet/i.test(a.name)) s += 2;
  if (/vethernet|virtual|vmware|vbox|docker|wsl|tailscale|zerotier/i.test(a.name)) s -= 5;
  return s;
}

if (!candidates.length) {
  console.error('No LAN address found. Connect to Wi-Fi and try again.');
  process.exit(1);
}
const ip = candidates[0].address;
const url = `http://${ip}:${port}`;
const file = path.join(root, 'owner-app', '.env');
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const set = (key, value) => {
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
};
set('EXPO_PUBLIC_API_URL', url);
set('EXPO_PUBLIC_SOCKET_URL', url);
fs.writeFileSync(file, text);
console.log(`owner-app/.env → EXPO_PUBLIC_API_URL=${url}`);
if (candidates.length > 1) console.log(`(other addresses: ${candidates.slice(1).map((c) => `${c.address} [${c.name}]`).join(', ')})`);
console.log('Restart "npm run app" so Expo picks it up. The phone must be on the same Wi-Fi.');
