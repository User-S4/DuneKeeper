#!/usr/bin/env node
/**
 * Open a temporary public HTTPS link to the local web app, so a phone can run the field test.
 * Phones only allow camera, compass and GPS on HTTPS pages, which is why a plain LAN address will not do.
 *
 *   npm run tunnel            # tunnels http://localhost:5173
 *   npm run tunnel -- 4173    # another port
 *
 * Uses Cloudflare's quick tunnel when `cloudflared` is installed (no time limit, handles large uploads well),
 * otherwise Pinggy over plain SSH (nothing to install, but free links close after 60 minutes).
 * Anyone with the link can open the app while the tunnel runs: set STAFF_TOKEN in .env first.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const port = Number(process.argv[2] ?? 5173);

function envHasStaffToken() {
  if (!existsSync('.env')) return false;
  return /^STAFF_TOKEN=.{12,}$/m.test(readFileSync('.env', 'utf8'));
}

function has(cmd) {
  return spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;
}

async function showLink(url, note) {
  console.log(`\n  Open on your phone:  ${url}\n`);
  try {
    const { default: QRCode } = await import('qrcode');
    console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
  } catch {
    /* QR printing is optional */
  }
  if (note) console.log(`  ${note}\n`);
  console.log('  Press Ctrl+C to close the link.\n');
}

function run(cmd, args, pattern, note) {
  console.log(`[tunnel] starting ${cmd} for http://localhost:${port} …`);
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let shown = false;
  const onData = (buf) => {
    const text = buf.toString();
    if (process.env.TUNNEL_DEBUG) process.stderr.write(text);
    const m = !shown && text.match(pattern);
    if (m) {
      shown = true;
      void showLink(m[0], note);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => {
    console.log(`[tunnel] closed${code ? ` (exit ${code})` : ''}. Run npm run tunnel again for a new link.`);
    process.exit(code ?? 0);
  });
  process.on('SIGINT', () => child.kill('SIGINT'));
}

if (!envHasStaffToken()) {
  console.warn('[tunnel] STAFF_TOKEN is not set in .env: the staff dashboard (and the paid photo test) would be open to anyone with the link.');
  console.warn('[tunnel] Set STAFF_TOKEN (12+ characters) and restart the API first.');
  process.exit(1);
}

if (has('cloudflared')) {
  run('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], /https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
} else if (has('ssh') || spawnSync('ssh', ['-V'], { stdio: 'ignore' }).status === 0) {
  run(
    'ssh',
    ['-T', '-p', '443', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', `-R0:localhost:${port}`, 'a.pinggy.io'],
    /https:\/\/[a-z0-9.-]+\.free\.pinggy\.net/,
    'Pinggy shows a warning page first: tap "Enter site". Free links close after 60 minutes.',
  );
} else {
  console.error('[tunnel] neither cloudflared nor ssh is available.');
  process.exit(1);
}
