// NFL History for Football GM: launcher with automatic updates. Install_and_Play (.bat / .sh) downloads a private
// Node 24 and runs this script, which:
//   1. checks GitHub for a newer release; if there is one, downloads NFL_History_Mod.zip, copies it over this folder
//      and shows what's new (here, and in the game when it opens)
//   2. sets up Football GM's source with the mod applied, whenever the installed mod version isn't the current one
//   3. starts the game
// Offline, or if GitHub can't be reached, it skips the check and starts what's installed.
// Testing: NFL_RELEASE_API points the update check at another URL; NFL_NO_START=1 stops before starting the game.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MOD = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.dirname(MOD);
const GAME = path.join(DIR, 'football-gm');
const LOG = path.join(DIR, 'install_log.txt');
const MARKER = path.join(GAME, '.nfl-installed');
// The game is built once per mod update and served from its build folder (Football GM's own "preview" server), instead
// of its developer server, which rebuilt and watched the source the whole time you played: about 1.3 GB at build time
// and almost nothing after, instead of the build tools staying in memory all session. Weak laptops and Chromebook
// Linux can run it this way.
const BUILD = path.join(GAME, 'build'), BUILT = path.join(GAME, '.nfl-built');
process.env.SPORT = 'football';
// pnpm install would download Playwright's test browsers (hundreds of MB) that only Football GM's own tests use
process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1';
const API = process.env.NFL_RELEASE_API || 'https://api.github.com/repos/JenZiMiBruh/nfl-history-fbgm/releases/latest';
const WIN = process.platform === 'win32';
// NFL History.exe runs this hidden (NFL_APP=1) and shows its own window: lines starting with @@ are for that window
// (@@STEP n|text, @@READY local|phone, @@QR rows, @@FAIL text); everything else is shown there as progress text.
const APP = !!process.env.NFL_APP;
const RERUN = APP ? 'Open NFL History again' : 'Run Install_and_Play again';
const app = (s) => { if (APP) console.log('@@' + s); };
const step = (n, text) => { app(`STEP ${n}|${text}`); log(`step ${n}/5: ${text}`); };
// Live Football alpha: channel.txt in this folder says "alpha" to run the newest live-alpha prerelease instead of the
// latest release. The game's announcement switches it with one click (POST /channel), and "Back to the regular mod" undoes it.
const CHANNEL_FILE = path.join(DIR, 'channel.txt');
// Testing: NFL_RELEASES_API points the alpha channel's release list at another URL (with it, NFL_RELEASE_API is only
// used for the regular channel)
const RELEASES_API = process.env.NFL_RELEASES_API || 'https://api.github.com/repos/JenZiMiBruh/nfl-history-fbgm/releases?per_page=30';
const channel = () => { try { return fs.readFileSync(CHANNEL_FILE, 'utf8').trim() === 'alpha' ? 'alpha' : 'stable'; } catch { return 'stable'; } };
async function fetchRelease() {
  const headers = { 'User-Agent': 'nfl-history-fbgm-launcher' };
  if (channel() !== 'alpha' || (process.env.NFL_RELEASE_API && !process.env.NFL_RELEASES_API)) {
    const res = await fetch(API, { headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  const res = await fetch(RELEASES_API, { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const rel = (await res.json()).find(r => r.prerelease && !r.draft && /^live-alpha/.test(r.tag_name));
  if (!rel) throw new Error('no Live Football alpha is out yet');
  return rel;
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const log = (s) => fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${s}\n`);
const say = (s = '') => { console.log(s); log(s); };
const run = (cmd, args, opts = {}) => {
  log(`$ ${cmd} ${args.join(' ')}`);
  // corepack is a .cmd script on Windows, so it goes through cmd /c (its arguments never contain spaces)
  if (WIN && opts.shell) [cmd, args] = ['cmd', ['/c', cmd, ...args]];
  let out;
  // HUSKY=0: Football GM's husky git hooks never run for the launcher's own git commands (a failing post-checkout
  // hook makes the whole checkout fail, silently, as in issues #6 and #8)
  const env = { ...process.env, HUSKY: '0', ...(opts.env || {}) };
  try { out = execFileSync(cmd, args, { cwd: opts.cwd || DIR, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); } catch (e) {
    // say why: "Command failed: git checkout" alone gave no reason in player reports. stderr was empty there too,
    // so stdout (hook messages go there), the exit code and any signal are logged as well
    const tail = (s) => String(s || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' / ');
    const why = [tail(e.stderr), tail(e.stdout), e.status != null ? 'exit code ' + e.status : '', e.signal ? 'signal ' + e.signal : ''].filter(Boolean).join(' / ');
    if (why) { log(why); e.message += ' (' + why + ')'; }
    throw e;
  }
  if (out) log(out.trim());
  return out;
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Copy a folder over another, file by file. fs.cpSync is native code that can crash the whole launcher (Windows code
// 0xC0000409) on drives that refuse some file operations, like a non-NTFS D: drive; this uses plain file copies.
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyTree(a, b);
    else {
      try { fs.copyFileSync(a, b); } catch (err) {
        // a read-only leftover: clear it and try once more
        try { fs.chmodSync(b, 0o666); fs.copyFileSync(a, b); } catch { throw new Error('could not copy ' + b + ': ' + err.message); }
      }
    }
  }
}
const newer = (a, b) => { // is version a newer than b? ("v1.10" > "1.9")
  const pa = String(a).replace(/^v/, '').split('.').map(Number), pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
const openUrl = (url) => {
  try {
    if (WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch { /* no browser: the address is printed anyway */ }
};

// One anonymous count per start, so the dashboard shows how many people play and on which version: just the mod version,
// nothing about the player or their computer. Skipped with a no-stats.txt file in this folder. Never delays the game:
// at most 3 seconds, and any failure is ignored.
async function countStart(version) {
  if (fs.existsSync(path.join(DIR, 'no-stats.txt')) || process.env.NFL_NO_START) return;
  const url = 'https://galloade.goatcounter.com/count?' + new URLSearchParams({ p: '/mod/start/v' + version, t: 'Mod started', e: 'true', rnd: Math.random().toString(36).slice(2) });
  try { await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 NFLHistoryMod/' + version }, signal: AbortSignal.timeout(3000) }); } catch { /* offline: no count */ }
}

// "Playing now": while the game is open, a check-in every 4 minutes under the current 10-minute window
// (/mod/live/20261103-0510). GoatCounter counts each computer once per path, so the site shows how many computers
// checked in during this window or the last one. Same opt-out and same nothing-personal rule as countStart.
function heartbeat(version) {
  if (fs.existsSync(path.join(DIR, 'no-stats.txt')) || process.env.NFL_NO_START) return;
  const ping = () => {
    const d = new Date(Math.floor(Date.now() / 600000) * 600000).toISOString();
    const bucket = d.slice(0, 10).replace(/-/g, '') + '-' + d.slice(11, 16).replace(':', '');
    const url = 'https://galloade.goatcounter.com/count?' + new URLSearchParams({ p: '/mod/live/' + bucket, t: 'Playing now', e: 'true', rnd: Math.random().toString(36).slice(2) });
    fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 NFLHistoryMod/' + version }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  };
  ping();
  setInterval(ping, 4 * 60000);
}

async function checkForUpdate(current, force = false) {
  let rel;
  try {
    rel = await fetchRelease();
  } catch (e) {
    say(`  (Couldn't check for updates: ${e.message}. Starting what's installed.)`);
    if (force) throw e;
    return null;
  }
  // On the alpha channel any other alpha build is the update (alpha versions like 1.25.0-alpha.2 don't compare as numbers);
  // a channel switch (force) always installs
  const isAlpha = channel() === 'alpha';
  // the alpha's number: 3 in both live-alpha-3 (the tag) and 1.26.0-alpha.3 (the installed version). Comparing the whole
  // texts never matched, so every start downloaded the alpha again. A regular version on the alpha channel (no number) differs.
  const alphaNo = (s) => (String(s).match(/alpha[.-](\d+)$/) || [])[1];
  const differs = isAlpha ? alphaNo(rel.tag_name) !== alphaNo(current) || !alphaNo(current) : newer(rel.tag_name, current);
  if (!force && !differs) { say(`  Up to date (v${current}).`); return null; }
  const asset = (rel.assets || []).find(a => a.name === 'NFL_History_Mod.zip');
  if (!asset) return null;
  // The mod's own source folder (a git repository: where releases are built) is never updated from a download: on the
  // alpha that unpacked the alpha's patch and version over the files the next regular release is built from
  if (fs.existsSync(path.join(DIR, '.git'))) { say(`  (This is the mod's source folder, so it isn't updated from downloads. Play from an installed copy.)`); return null; }
  say(`  Updating the mod: v${current} -> ${rel.tag_name}...`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nfl-update-'));
  const zip = path.join(tmp, 'mod.zip');
  const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'nfl-history-fbgm-launcher' } });
  if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  const out = path.join(tmp, 'x');
  fs.mkdirSync(out);
  if (WIN) {
    // tar copes with long paths better than Expand-Archive
    try { run('tar', ['-xf', zip, '-C', out]); } catch { run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${out}' -Force`]); }
  }
  else run('unzip', ['-q', '-o', zip, '-d', out]);
  // The app (NFL History.exe) is swapped on its own, never half-written: the new copy goes in as .new first, then a
  // rename puts it in place. A running exe can't be overwritten but can be renamed, so the old one becomes .old
  // (the app deletes that when it next starts). If anything fails, the old exe goes back.
  const newExe = path.join(out, 'NFL History.exe');
  if (WIN && fs.existsSync(newExe)) {
    const exe = path.join(DIR, 'NFL History.exe');
    try {
      fs.copyFileSync(newExe, exe + '.new');
      if (fs.existsSync(exe)) {
        // .old is the running app itself after a second update in one session (it can't be deleted): use a new name
        let old = exe + '.old';
        try { fs.rmSync(old, { force: true }); } catch { old = exe + '.old-' + Date.now(); }
        fs.renameSync(exe, old);
      }
      fs.renameSync(exe + '.new', exe);
    } catch (e) {
      log('could not update the app: ' + e.message);
      if (!fs.existsSync(exe) && fs.existsSync(exe + '.old')) try { fs.renameSync(exe + '.old', exe); } catch { /* the .bat still works */ }
      fs.rmSync(exe + '.new', { force: true });
    }
    fs.rmSync(newExe, { force: true }); // already handled: keep it out of the copy below
  }
  log('copying the update into ' + DIR);
  copyTree(out, DIR);
  log('update copied');
  fs.rmSync(tmp, { recursive: true, force: true });
  return rel;
}

function showWhatsNew(rel) {
  say();
  say(`  What's new in ${rel.tag_name}`);
  say('  ' + '-'.repeat(40));
  const body = String(rel.body || '').split('| File |')[0]; // the notes, without the file table
  for (const line of body.split(/\r?\n/)) {
    const t = line.replace(/\*\*/g, '').replace(/^#+\s*/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trimEnd();
    if (t && !t.startsWith('Every NFL season') && !/^What's new in/.test(t)) say('  ' + t);
  }
  say();
}

// The master file (every season, for the NFL History box on New League) is too big for the mod zip: it comes from the
// release once, is kept with the mod (so a reinstall keeps it), and is fetched again only when a release has a newer one
async function ensureMaster() {
  const dest = path.join(MOD, 'public', 'nfl', 'NFL_Master_1966_2026.json.gz');
  const game = path.join(GAME, 'public', 'football', 'nfl');
  const tagFile = dest + '.release';
  const intoGame = () => { if (fs.existsSync(dest) && fs.existsSync(game)) fs.copyFileSync(dest, path.join(game, path.basename(dest))); };
  let rel;
  try {
    const res = await fetch(API, { headers: { 'User-Agent': 'nfl-history-fbgm-launcher' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    rel = await res.json();
  } catch { intoGame(); return; } // offline: use the copy we have
  const asset = (rel.assets || []).find(a => a.name === 'NFL_Master_1966_2026.json.gz');
  if (!asset) { intoGame(); return; }
  const want = String(asset.updated_at || rel.tag_name);
  // (the release zip carries the file: only a copy that is missing, or older than the release's, is downloaded)
  if (fs.existsSync(dest) && !fs.existsSync(tagFile)) fs.writeFileSync(tagFile, want);
  const have = fs.existsSync(dest) && fs.existsSync(tagFile) ? fs.readFileSync(tagFile, 'utf8').trim() : '';
  if (have !== want) {
    say('  Downloading every NFL season for the NFL History box (about 18 MB, only when it changes)...');
    try {
      const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'nfl-history-fbgm-launcher' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest + '.part', Buffer.from(await res.arrayBuffer()));
      fs.renameSync(dest + '.part', dest);
      fs.writeFileSync(tagFile, want);
    } catch (e) {
      say('  (Could not download the seasons file: ' + e.message + '. The NFL History box will ask for it; it tries again next time.)');
    }
  }
  intoGame();
}

function install(cfg) {
  if (!fs.existsSync(path.join(GAME, '.git'))) {
    step(2, 'Downloading Football GM');
    say('Downloading Football GM source...');
    run('git', ['clone', 'https://github.com/zengm-games/zengm.git', GAME]);
  }
  // A clean copy every time the mod changes, so a run that stopped halfway can't block the next one
  // A copy cloned for an older mod version doesn't have a newer base yet: fetch it first
  try { run('git', ['cat-file', '-e', cfg.base + '^{commit}'], { cwd: GAME }); } catch {
    say('Updating Football GM source...');
    run('git', ['fetch', '-q', 'origin'], { cwd: GAME });
  }
  // Right after the game is stopped, Windows can still hold some of its files for a moment (or antivirus scans them),
  // and the checkout fails on a locked file: wait and try again a few times
  // A git that crashed earlier leaves index.lock behind, and every later checkout fails on it: a lock older than
  // a minute belongs to no running git
  const lock = path.join(GAME, '.git', 'index.lock');
  try { if (Date.now() - fs.statSync(lock).mtimeMs > 60000) { fs.rmSync(lock, { force: true }); log('removed a stale .git/index.lock'); } } catch { /* no lock */ }
  // core.hooksPath= : no git hooks at all for this checkout (husky's or any other)
  const checkout = () => run('git', ['-c', 'core.hooksPath=', 'checkout', '-q', '-f', cfg.base], { cwd: GAME });
  // Is the copy already at the base with no changed tracked files? (a checkout can report failure after doing its work)
  const atBase = () => {
    try {
      const head = run('git', ['rev-parse', 'HEAD'], { cwd: GAME }).trim();
      const want = run('git', ['rev-parse', cfg.base + '^{commit}'], { cwd: GAME }).trim();
      return head === want && !run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: GAME }).trim();
    } catch { return false; }
  };
  for (let i = 1; ; i++) {
    try { checkout(); break; } catch (e) {
      if (atBase()) { log('checkout reported a failure but the copy is at the base: carrying on'); break; }
      if (i >= 5) {
        // last resort: reset --hard puts the same files in place by another route (no checkout hooks, rewrites the index)
        log('checkout failed 5 times, trying git reset --hard');
        try { run('git', ['-c', 'core.hooksPath=', 'reset', '-q', '--hard', cfg.base], { cwd: GAME }); } catch { /* checked below */ }
        if (atBase()) break;
        throw e;
      }
      log(`checkout failed (try ${i} of 5), waiting ${i * 2} s`);
      sleep(i * 2000);
    }
  }
  // OneDrive (and some antivirus) can hold a folder open so Windows won't delete it even after git emptied it. An empty
  // leftover folder doesn't hurt the install, so only a failure that isn't just "failed to remove" stops it
  try { run('git', ['clean', '-q', '-fd', '-e', 'node_modules'], { cwd: GAME }); } catch (e) {
    const lines = String(e.stderr || '').split(/\r?\n/).filter(l => l.trim());
    const stuck = lines.filter(l => /^warning: failed to remove (.+?): /.test(l)).map(l => l.match(/^warning: failed to remove (.+?): /)[1]);
    if (!lines.length || stuck.length !== lines.length) throw e;
    for (const p of stuck) { try { fs.rmSync(path.join(GAME, p), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left behind, harmless */ } }
    log(`Couldn't remove ${stuck.length} folder(s) (likely OneDrive holding them open): ${stuck.join(', ')}. Carrying on.`);
  }
  step(3, 'Applying the NFL History mod');
  say('Applying the NFL History mod...');
  run('git', ['apply', '--whitespace=nowarn', path.join(MOD, 'nfl-history-mod.patch')], { cwd: GAME });
  // The picker's script, the master file (any season, loaded on its own) and the week-by-week games (mid-season starts)
  fs.mkdirSync(path.join(GAME, 'public', 'football', 'nfl'), { recursive: true });
  copyTree(path.join(MOD, 'public', 'nfl'), path.join(GAME, 'public', 'football', 'nfl'));
  // The game's What's new, update notice and alpha card need these two. The release zip has them in mod/public/nfl;
  // a copy run straight from the GitHub folder doesn't, and without them none of that shows up.
  const NFLPUB = path.join(GAME, 'public', 'football', 'nfl');
  if (!fs.existsSync(path.join(MOD, 'public', 'nfl', 'version.json'))) fs.copyFileSync(path.join(MOD, 'version.json'), path.join(NFLPUB, 'version.json'));
  if (!fs.existsSync(path.join(MOD, 'public', 'nfl', 'CHANGELOG.md')) && fs.existsSync(path.join(DIR, 'CHANGELOG.md'))) fs.copyFileSync(path.join(DIR, 'CHANGELOG.md'), path.join(NFLPUB, 'CHANGELOG.md'));
  step(4, 'Installing packages (the longest step)');
  say('Installing packages, the longest step...');
  try { run('corepack', ['enable'], { cwd: GAME, shell: true }); } catch { /* not needed when pnpm is reachable */ }
  run('corepack', ['pnpm', 'install'], { cwd: GAME, shell: true });
  fs.writeFileSync(MARKER, cfg.version);
}

async function main() {
  console.log('\n  NFL History for Football GM\n  ---------------------------');
  let cfg = readJson(path.join(MOD, 'version.json'));
  step(1, 'Checking for updates');
  // A failed update (a bad download, a full disk) never stops the game: it starts what's installed
  let rel = null;
  try { rel = await checkForUpdate(cfg.version); } catch (e) {
    log(String(e && e.stack || e));
    say(`  (The update didn't work: ${e.message}. Starting what's installed; it tries again next time.)`);
  }
  if (rel) cfg = readJson(path.join(MOD, 'version.json'));

  const installed = fs.existsSync(MARKER) ? fs.readFileSync(MARKER, 'utf8').trim() : '';
  if (installed !== cfg.version) {
    if (!installed) say('  The first run sets everything up (about 5-10 minutes). After that it starts in seconds.');
    install(cfg);
  }
  if (rel) showWhatsNew(rel);
  await ensureMaster();
  step(5, 'Starting the game');
  if (process.env.NFL_NO_START) { say('INSTALL_OK v' + cfg.version); return; }
  await countStart(cfg.version);
  heartbeat(cfg.version);

  const ip = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal)?.address;
  say('\n  Ready. Opening http://localhost:3000');
  if (ip && APP) {
    try { const { qrMatrix } = await import('./qr.mjs'); app('QR ' + qrMatrix(`http://${ip}:3000`).map(r => r.join('')).join(',')); } catch (e) { log(String(e)); }
  }
  // Build once for each installed version; a failed build (not enough memory) falls back to the developer server
  const buildGame = () => {
    const want = fs.existsSync(MARKER) ? fs.readFileSync(MARKER, 'utf8').trim() : '';
    if (fs.existsSync(path.join(BUILD, 'index.html')) && fs.existsSync(BUILT) && fs.readFileSync(BUILT, 'utf8').trim() === want) return true;
    say('  Building the game (once per update, about a minute)...');
    app('STEP 5|Building the game (once per update, about a minute)');
    try { run(WIN ? 'node.exe' : 'node', ['--run', 'build'], { cwd: GAME }); fs.writeFileSync(BUILT, want); return true; }
    catch (e) { log('build failed, using the developer server: ' + (e.stderr || e.message)); return false; }
  };
  // the NFL data (weekly files, the seasons file) goes into the build as it changes, so a data update needs no rebuild
  const syncData = () => {
    const from = path.join(GAME, 'public', 'football', 'nfl'), to = path.join(BUILD, 'nfl');
    if (!fs.existsSync(from)) return;
    const walk = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const x = path.join(a, e.name), y = path.join(b, e.name); if (e.isDirectory()) walk(x, y); else { const sx = fs.statSync(x); let sy = null; try { sy = fs.statSync(y); } catch {} if (!sy || sy.size !== sx.size || sy.mtimeMs < sx.mtimeMs) fs.copyFileSync(x, y); } } };
    try { walk(from, to); } catch (e) { log('data copy into the build failed: ' + e.message); }
  };
  // build before telling the app the game is ready: the app gives a ready game 3 minutes to answer, and a slow
  // computer's first build can take longer than that
  buildGame();
  app(`READY http://localhost:3000|${ip ? `http://${ip}:3000` : ''}`);
  if (ip && !APP) {
    say(`  On your phone (same Wi-Fi): http://${ip}:3000`);
    // A QR code to scan instead of typing it. Never let a problem here stop the game from starting.
    try {
      const { qrLines } = await import('./qr.mjs');
      console.log('\n  Or scan this with your phone\'s camera:\n');
      for (const line of qrLines(`http://${ip}:3000`)) console.log(line);
      console.log('');
    } catch (e) { log(String(e)); }
    // Newer Android blocks Chrome from home-network addresses until it's allowed, with "This site can't be reached"
    say("  Phone says \"This site can't be reached\"? Check these in order:");
    say('    1. Phone and computer are on the same Wi-Fi (not mobile data or a guest network).');
    say('    2. Android: Settings > Apps > Chrome > Permissions > Nearby devices (or Local network) > Allow,');
    say('       then force stop Chrome (Settings > Apps > Chrome > Force stop) and try again.');
    say('    3. Windows asked about the firewall? Allow Node.js on private networks.');
    say('    4. Still no? A VPN on either device can block it. Turn it off and try again.');
    say('  After a mod update, force stop Chrome on your phone so it loads the new version.');
  }
  if (!APP) {
    say('  Keep this window open while you play.\n');
    setTimeout(() => openUrl('http://localhost:3000'), 4000);
  }
  let child;
  let updating = false;
  const startGame = () => {
    const built = buildGame();
    if (built) syncData();
    // In the app the game server's own output goes to the log instead of the window
    const out = APP ? fs.openSync(LOG, 'a') : 'inherit';
    const me = spawn(WIN ? 'node.exe' : 'node', ['--run', built ? 'preview' : 'dev', '--', '--host'], { cwd: GAME, stdio: APP ? ['ignore', out, out] : 'inherit', env: { ...process.env, SPORT: 'football' } });
    child = me;
    // Only the game that's running now ends the launcher. The old game stopped for an update reports its exit late
    // (after the update, when updating is false again), and used to close everything right after an update or alpha switch.
    me.on('exit', (code) => { if (child === me && !updating) process.exit(code ?? 0); });
  };
  const stopGame = () => {
    if (WIN) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } }
    else child.kill();
  };
  startGame();
  // The game's Update now button, the Live Football alpha switch, and its fan poll: only these requests, and only from the game's own page
  http.createServer(async (req, res) => {
    const origin = req.headers.origin || '';
    // The game's own page: this computer or the home network, on any port (the game moves to 3001+ when 3000 is taken,
    // e.g. by an old copy still open), never a website
    const ours = /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+):\d+$/.test(origin);
    if (ours) res.setHeader('Access-Control-Allow-Origin', origin);
    // A vote from the What's new poll. GoatCounter drops counts sent from a local page (the game runs on localhost or
    // the home network), so the launcher sends it, the same way as its other counts. Only short ids go through
    const vote = req.method === 'POST' && ours && /^\/vote\?/.test(req.url || '') ? new URLSearchParams(req.url.slice(6)) : undefined;
    if (vote) {
      const poll = vote.get('poll') || '', option = vote.get('option') || '';
      if (!/^[a-z0-9-]{1,40}$/.test(poll) || !/^[a-z0-9-]{1,40}$/.test(option)) { res.writeHead(400); res.end(); return; }
      const v = readJson(path.join(MOD, 'version.json')).version;
      const url = 'https://galloade.goatcounter.com/count?' + new URLSearchParams({ p: `vote/${poll}/${option}`, t: `Vote: ${poll} ${option}`, e: 'true', rnd: Math.random().toString(36).slice(2) });
      try { await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 NFLHistoryMod/' + v }, signal: AbortSignal.timeout(5000) }); res.writeHead(204); } catch { res.writeHead(502); }
      res.end();
      return;
    }
    // Live Football alpha: switch channel (alpha or stable) and install that build right away
    const to = req.method === 'POST' && ours && /^\/channel\?/.test(req.url || '') ? new URLSearchParams(req.url.slice(9)).get('to') : undefined;
    const isUpdate = req.method === 'POST' && req.url === '/update' && ours;
    if (!isUpdate && to !== 'alpha' && to !== 'stable') { res.writeHead(404); res.end(); return; }
    if (updating) { res.writeHead(409); res.end(); return; }
    updating = true;
    const before = channel();
    if (to) {
      if (to === 'alpha') fs.writeFileSync(CHANNEL_FILE, 'alpha\n'); else fs.rmSync(CHANNEL_FILE, { force: true });
      say(to === 'alpha' ? '\n  Switching to the Live Football alpha...' : '\n  Switching back to the regular mod...');
    }
    res.writeHead(202); res.end('updating');
    // The game keeps running until the update is ready, so a failed download changes nothing
    try {
      const current = readJson(path.join(MOD, 'version.json'));
      const update = await checkForUpdate(current.version, !!to && to !== before);
      if (update) {
        app('STEP 4|Installing the update');
        stopGame();
        install(readJson(path.join(MOD, 'version.json')));
        showWhatsNew(update);
        startGame();
        app('STEP 5|Starting the game');
        app('READY http://localhost:3000|');
      }
    } catch (e) {
      log(String(e && e.stack || e));
      // a channel switch that failed goes back to the channel it came from
      if (to) { if (before === 'alpha') fs.writeFileSync(CHANNEL_FILE, 'alpha\n'); else fs.rmSync(CHANNEL_FILE, { force: true }); }
      say('  (The update did not work: ' + e.message + '. ' + RERUN + ' to try once more.)');
      app('UPDATE_FAILED ' + e.message);
      if (child.exitCode !== null) startGame();
    }
    updating = false;
    app('IDLE'); // the app goes back to its "running" screen (an update that found nothing new ends here too)
  }).listen(3099).on('error', (e) => log('update button unavailable: ' + e.message));
}

main().catch((e) => {
  log(String(e && e.stack || e));
  app('FAIL ' + (e && e.message || e));
  console.log('\nSomething went wrong. ' + RERUN + ' first (it picks up where it stopped).');
  console.log('If it still fails, open an issue on GitHub and attach install_log.txt from this folder:');
  console.log('  https://github.com/JenZiMiBruh/nfl-history-fbgm/issues');
  process.exit(1);
});
