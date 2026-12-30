#!/usr/bin/env node
// Puente WhatsApp (dispositivo vinculado) para el setter de VE.
//   node tools/bridge.mjs link   -> pide código de vinculación para el número de VE y guarda la sesión en auth/
//   node tools/bridge.mjs run    -> queda escuchando; cuando entra un mensaje despierta a Claude
// Variables: VE_NUM (549...), ELVIRA_NUM, SOLO_NUMEROS, RUN_MINUTES, CLAUDE_CODE_OAUTH_TOKEN
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import makeWASocket, { useMultiFileAuthState, DisconnectReason, downloadMediaMessage, Browsers, fetchLatestBaileysVersion } from "@whiskeysockets/baileys";
import pino from "pino";
import { fileURLToPath } from "node:url";
import { logMessage } from "./chatlog.mjs";

const MODE = process.argv[2] || "run";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUTH = path.join(ROOT, "auth");
const TMP = path.join(ROOT, "tmp"); fs.mkdirSync(TMP, { recursive: true });
const VE_NUM = (process.env.VE_NUM || "5491178149754").replace(/\D/g, "");
const ELVIRA = (process.env.ELVIRA_NUM || "").replace(/\D/g, "");
const ONLY = (process.env.SOLO_NUMEROS || "").split(",").map(s => s.replace(/\D/g, "")).filter(Boolean);
const RUN_MS = (Number(process.env.RUN_MINUTES) || 340) * 60000;
const START = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a); // nunca contenido de chats

const LAST = path.join(ROOT, "data", "last.txt"); fs.mkdirSync(path.dirname(LAST), { recursive: true });
let lastSeen = fs.existsSync(LAST) ? Number(fs.readFileSync(LAST, "utf8")) : Math.floor(Date.now() / 1000);
const jidOf = new Map();      // numero -> jid para responder
const sentIds = new Set();    // ids de mensajes que mandamos nosotros
const pending = new Map();    // numero -> [resumen]
let timer = null, busy = false, sock;

const arHour = () => Number(new Date().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires", hour: "numeric", hour12: false })) % 24;
// NO CONTESTAR NUNCA (Valentín, 16-12-2026): ni el bot ni nadie le escribe. Solo últimos 4 dígitos.
const BLOQUEADOS = ["8833", "33420983"]; // 8833 Mirta (duelo) · 33420983 Virginia (esperar respuesta de Elvira, 17-12)
const bloqueado = n => BLOQUEADOS.some(b => String(n).endsWith(b));
const silence = () => false; // contesta 24 h (Valentín, 11-12-2026)
const numOf = key => {
  const alt = key.remoteJidAlt || key.senderPn || key.participantAlt;
  const j = (alt && alt.includes("@s.whatsapp.net")) ? alt : key.remoteJid;
  return j.split("@")[0].split(":")[0];
};

// Código del anuncio de Meta del que vino la clienta (tarjeta "Anuncio" del 1er mensaje)
function adOf(inner) {
  const ci = Object.values(inner || {}).find(v => v && typeof v === "object" && v.contextInfo)?.contextInfo;
  const ad = ci?.externalAdReply; if (!ad) return null;
  const txt = [ad.title, ad.body, ad.sourceUrl].filter(Boolean).join(" | ");
  const t = txt.toLowerCase();
  // Promo de verano $55.000 (desde 21-12-2026): por ID del anuncio primero, después por el título. Va antes que "pdrn", porque su texto también lo nombra.
  const id = String(ad.sourceId || "");
  const codigo = id === "52568591492862" ? "F6-55" : id === "52568591493262" ? "V1-55"
    : id === "52569469871262" ? "V3-55"
    : id === "52570137130862" ? "F7-55"   // flyer video masaje facial gratis (29-12-2026), misma promo $55.000
    : /masajes de regalo|facial de verano|\$?55\.?000/.test(t) ? "F6/V1-55 (promo verano)"
    : /pdrn/.test(t) ? "F1-42" : /2\s*x\s*1|vienen dos|pagan una/.test(t) ? "F3-42" : /limpieza/.test(t) ? "F2-42" : "anuncio sin identificar";
  return { codigo, txt: txt.slice(0, 200), id: ad.sourceId || ad.ctwaClid || "" };
}

async function textOf(m, num) {
  const c = m.message || {};
  const inner = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c;
  const t = await textOf0(m, num, inner);
  const ad = adOf(inner);
  if (t != null && ad) return `[VINO DEL ANUNCIO ${ad.codigo}: ${ad.txt}${ad.id ? " · id " + ad.id : ""}] ${t}`;
  return t;
}

async function textOf0(m, num, inner) {
  if (inner.conversation) return inner.conversation;
  if (inner.extendedTextMessage) return inner.extendedTextMessage.text;
  if (inner.reactionMessage) return `[reaccionó ${inner.reactionMessage.text || "(quitó)"}]`;
  if (inner.stickerMessage) return "[sticker]";
  if (inner.imageMessage || inner.documentMessage) {
    try {
      const buf = await downloadMediaMessage(m, "buffer", {});
      const ext = inner.imageMessage ? "jpg" : (inner.documentMessage.fileName || "doc").split(".").pop();
      const f = path.join(TMP, `${num}-${m.key.id}.${ext}`); fs.writeFileSync(f, buf);
      const cap = inner.imageMessage?.caption || inner.documentMessage?.caption || "";
      return `[${inner.imageMessage ? "imagen" : "documento"} guardado en tmp/${path.basename(f)}] ${cap}`.trim();
    } catch { return "[imagen/documento que no se pudo descargar]"; }
  }
  if (inner.audioMessage) {
    try {
      const buf = await downloadMediaMessage(m, "buffer", {});
      const f = path.join(TMP, `${num}-${m.key.id}.ogg`); fs.writeFileSync(f, buf);
      const r = spawnSync("python3", [path.join(ROOT, "tools/transcribe.py"), f], { encoding: "utf8", timeout: 240000 });
      const t = (r.stdout || "").trim();
      if (!t) log(`transcripción falló …${num.slice(-4)}: ${r.error ? r.error.message : ""} ${(r.stderr || "").trim().split("\n").slice(-3).join(" | ")}`);
      return t ? `[audio guardado en tmp/${path.basename(f)}] ${t}` : `[audio sin transcribir, guardado en tmp/${path.basename(f)}]`;
    } catch { return "[audio que no se pudo descargar]"; }
  }
  if (inner.videoMessage) return `[video] ${inner.videoMessage.caption || ""}`;
  if (inner.locationMessage) return "[ubicación]";
  if (inner.contactMessage) return `[contacto] ${inner.contactMessage.displayName || ""}`;
  return null;
}

async function onMessage(m, live) {
  const jid = m.key.remoteJid || "";
  if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast" || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) return;
  let num = numOf(m.key);
  if (jid.endsWith("@lid") && num === jid.split("@")[0]) {
    try { const pn = await sock.signalRepository?.lidMapping?.getPNForLID(jid); if (pn) num = pn.split("@")[0].split(":")[0]; } catch {}
  }
  if (live && process.env.DEBUG_KEYS) log(JSON.stringify(m.key));
  if (live) log(`entró ${m.key.fromMe ? "(nuestro) " : ""}…${num.slice(-4)} ${jid.split("@")[1]} ${m.message ? Object.keys(m.message)[0] : "SIN CONTENIDO stub=" + m.messageStubType}`);
  if (num === VE_NUM) return;
  jidOf.set(num, jid);
  const text = await textOf(m, num);
  if (text == null) return;
  if (m.key.fromMe) {
    if (sentIds.has(m.key.id)) return;
    logMessage(num, "elvira-app", text, m.key.id, { ts: Number(m.messageTimestamp) || 0 });           // Elvira contestó desde el celu
    return;
  }
  logMessage(num, num === ELVIRA ? "elvira" : "clienta", text, m.key.id, { nombre: m.pushName || "", ts: Number(m.messageTimestamp) || 0 });
  if (!live) return;
  if (ONLY.length && !ONLY.includes(num) && num !== ELVIRA) return;
  if (bloqueado(num)) { log(`bloqueado …${num.slice(-4)} (no se contesta)`); return; }
  await traerHistorial(num, m);
  const arr = pending.get(num) || []; arr.push(text.slice(0, 300)); pending.set(num, arr);
  schedule();
}

// La primera vez que escribe alguien, pedirle a WhatsApp la conversación anterior (para no repetir nada)
const HIST = path.join(ROOT, "data", "historial-ok.json");
const histOk = new Set(fs.existsSync(HIST) ? JSON.parse(fs.readFileSync(HIST, "utf8")) : []);
async function traerHistorial(num, m) {
  if (histOk.has(num)) return;
  try {
    await sock.fetchMessageHistory(50, m.key, m.messageTimestamp);
    await new Promise(r => setTimeout(r, 12000));   // llega por messaging-history.set
    log(`historial pedido …${num.slice(-4)}`);
  } catch (e) { log("historial falló:", String(e.message || e).slice(0, 80)); }
  histOk.add(num); fs.writeFileSync(HIST, JSON.stringify([...histOk]));
}

function schedule(ms = 30000) {
  clearTimeout(timer);
  timer = setTimeout(processQueue, ms);
}

function runClaude(prompt) {
  return new Promise(res => {
    const p = spawn("claude", ["-p", prompt, "--allowedTools", "Bash,Read,Grep,Glob,Edit,Write", "--max-turns", "80"],
      { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"], env: process.env });
    let err = ""; p.stderr.on("data", d => err += d);
    const k = setTimeout(() => p.kill("SIGTERM"), 20 * 60000);
    p.on("error", e => log("claude no arrancó:", e.message));
    p.on("exit", code => { clearTimeout(k); if (code) log("claude error:", err.slice(-400).replace(/\s+/g, " ")); res(code); });
  });
}

async function processQueue() {
  if (busy) return schedule(30000);
  if (!pending.size) return;
  if (silence()) return schedule(10 * 60000);
  busy = true;
  const items = [...pending.entries()]; pending.clear();
  const resumen = items.map(([n, a]) => `- ${n === ELVIRA ? "ELVIRA (tu jefa)" : n}: ${a.join(" | ")}`).join("\n");
  log(`despierto a Claude por ${items.length} chat(s)`);
  const code = await runClaude(`Entraron estos mensajes de WhatsApp (ya están guardados en el historial):\n\n${resumen}\n\nSeguí CLAUDE.md: leé el manual, leé cada chat entero y contestá como Valentina. Actualizá lo que corresponda.`);
  log(`Claude terminó (${code})`);
  busy = false;
  saveState();
  if (pending.size) schedule(5000);
}

// Rondas de SEGUIMIENTO (Valentín, 24-12-2026: "que el bot lo siga haciendo, no de forma masiva, así se hace con la compu apagada").
// A las 10, 12, 14, 16 y 18 (hora AR), una ronda chica. No domingos, ni 25/12 ni 1/1. Recordatorios de turno: siguen sin ser del bot.
const RONDAS = [10, 12, 14, 16, 18];
const hechas = new Set();
function arDate() { return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" })); }
async function rondaSeguimientos() {
  const d = arDate(), h = d.getHours(), key = `${d.toDateString()} ${h}`;
  if (!RONDAS.includes(h) || hechas.has(key) || busy || pending.size || ONLY.length) return;
  if (d.getDay() === 0 || (d.getMonth() === 11 && d.getDate() === 25) || (d.getMonth() === 0 && d.getDate() === 1)) return;
  hechas.add(key); busy = true; log(`ronda de seguimientos ${h}hs`);
  await runClaude("RONDA DE SEGUIMIENTOS. Seguí la sección 'RONDAS DE SEGUIMIENTO' de CLAUDE.md al pie de la letra: corré `node tools/seg.mjs hoy` y `node tools/seg.mjs candidatos`, elegí como máximo 3 chats, leé cada chat ENTERO, chequeá la planilla y mandá un seguimiento distinto y adaptado a cada una. Anotá cada uno con `node tools/seg.mjs marcar`. Si dudás con alguna, salteala.");
  busy = false; saveState();
  if (pending.size) schedule(5000);
}

// MENSAJES PROGRAMADOS desde la compu (Valentín, 29-12-2026). state/programados.enc = JSON cifrado con STATE_KEY:
// [{ "id": "...", "to": "549..." | "elvira", "at": "ISO con -03:00", "texts": ["...", "..."] }]. Cada id sale UNA vez, cuando llega su hora.
const HECHOS = path.join(ROOT, "data", "programados-hechos.json");
async function programados() {
  if (!sock?.user) return;
  const r = spawnSync("bash", ["-c", "git fetch -q origin main && git show origin/main:state/programados.enc | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:STATE_KEY"], { cwd: ROOT, encoding: "utf8" });
  if (r.status) return;
  let lista; try { lista = JSON.parse(r.stdout); } catch { return; }
  let hechos = []; try { hechos = JSON.parse(fs.readFileSync(HECHOS, "utf8")); } catch {}
  for (const p of lista) {
    if (!p.id || hechos.includes(p.id) || Date.now() < new Date(p.at).getTime()) continue;
    hechos.push(p.id); fs.writeFileSync(HECHOS, JSON.stringify(hechos));
    const num = p.to === "elvira" ? ELVIRA : String(p.to || "").replace(/\D/g, "");
    if (!num || bloqueado(num)) { log("programado sin destino o bloqueado:", p.id); continue; }
    const jid = jidOf.get(num) || `${num}@s.whatsapp.net`;
    for (const t of p.texts || []) {
      await sock.sendPresenceUpdate("composing", jid);
      await new Promise(r => setTimeout(r, Math.min(8000, 1500 + t.length * 40)));
      await sock.sendMessage(jid, { text: t });   // no va a sentIds: queda registrado como "elvira-app" (mandado por nosotros)
      await new Promise(r => setTimeout(r, 2500));
    }
    await sock.sendPresenceUpdate("paused", jid);
    log("programado enviado:", p.id);
  }
}

function saveState() {
  if (!process.env.STATE_KEY) return log("sin STATE_KEY: no guardo");
  const r = spawnSync("bash", [path.join(ROOT, "tools/state.sh"), "save"], { cwd: ROOT, encoding: "utf8" });
  log("estado guardado", r.status);
  if (r.status) log("guardado falló:", String(r.stderr || "").trim().split("\n").slice(-3).join(" | ").slice(0, 300));
}

// API local para tools/wa.mjs
function startApi() {
  http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d);
    req.on("end", async () => {
      try {
        const q = JSON.parse(b || "{}");
        const num = String(q.to || "").replace(/\D/g, "");
        if (bloqueado(num)) throw new Error("número bloqueado: no se le escribe");
        const jid = jidOf.get(num) || `${num}@s.whatsapp.net`;
        let sent;
        if (req.url === "/send") {
          await sock.sendPresenceUpdate("composing", jid);
          await new Promise(r => setTimeout(r, Math.min(8000, 1500 + q.text.length * 40)));
          sent = await sock.sendMessage(jid, { text: q.text });
          await sock.sendPresenceUpdate("paused", jid);
        } else if (req.url === "/image") {
          sent = await sock.sendMessage(jid, { image: fs.readFileSync(path.resolve(ROOT, q.path)), caption: q.caption || "" });
        } else if (req.url === "/audio") {
          sent = await sock.sendMessage(jid, { audio: fs.readFileSync(path.resolve(ROOT, q.path)), mimetype: "audio/ogg; codecs=opus", ptt: true });
        } else if (req.url === "/read") {
          const keys = (q.ids || []).map(id => ({ remoteJid: jid, id, fromMe: false }));
          if (keys.length) await sock.readMessages(keys);
        } else if (req.url === "/react") {
          sent = await sock.sendMessage(jid, { react: { text: q.emoji, key: { remoteJid: jid, id: q.id, fromMe: false } } });
        } else throw new Error("ruta");
        if (sent?.key?.id) sentIds.add(sent.key.id);
        res.end(JSON.stringify({ ok: true, id: sent?.key?.id }));
      } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e.message || e) })); }
    });
  }).listen(7777, "127.0.0.1");
}

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH);
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({ version, auth: state, logger: pino({ level: "silent" }), browser: Browsers.macOS("Chrome"), markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on("creds.update", saveCreds);

  let pidio = false;

  sock.ev.on("messaging-history.set", async ({ messages }) => {
    const desde = Date.now() / 1000 - 120 * 86400;
    let n = 0;
    for (const m of messages || []) if (Number(m.messageTimestamp) > desde) { await onMessage(m, false); n++; }
    log(`historial recibido: ${n} mensajes`);
  });
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    for (const m of messages) {
      const ts = Number(m.messageTimestamp) || 0;
      await onMessage(m, type === "notify" || ts > lastSeen);
      if (ts > lastSeen) { lastSeen = ts; fs.writeFileSync(LAST, String(ts)); }
    }
  });
  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr && MODE === "link" && process.env.USE_QR) {
      const QR = (await import("qrcode")).default;
      const img = await QR.toDataURL(qr, { width: 420, margin: 2 });
      fs.writeFileSync(path.join(ROOT, "vincular-qr.html"), `<html><head><meta http-equiv="refresh" content="4"></head><body style="text-align:center;font-family:sans-serif"><h2>Escanear con el WhatsApp de Elvira</h2><p>Dispositivos vinculados → Vincular un dispositivo</p><img src="${img}"><p>Se actualiza solo</p></body></html>`);
      log("QR nuevo");
    }
    if (qr && MODE === "link" && !process.env.USE_QR && !pidio && !sock.authState.creds.registered) {
      pidio = true;
      const code = await sock.requestPairingCode(VE_NUM);
      // El repo es público: el código NO va al log. Se sube cifrado con STATE_KEY a state/codigo.enc para leerlo desde la compu (27-12-2026).
      log("código de vinculación generado (cifrado en state/codigo.enc)");
      fs.writeFileSync(path.join(TMP, "codigo.txt"), `${code.slice(0, 4)}-${code.slice(4)} ${new Date().toISOString()}`);
      const r = spawnSync("bash", ["-c", `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:STATE_KEY -in tmp/codigo.txt -out state/codigo.enc && git add state/codigo.enc && git -c user.name=ve-bot -c user.email=ve-bot@users.noreply.github.com commit -qm codigo && (git push -q || (git pull -q --rebase -X theirs && git push -q))`], { cwd: ROOT, encoding: "utf8" });
      log("código subido", r.status);
    }
    if (qr && MODE === "run") { log("SIN SESION: hay que vincular"); process.exit(3); }
    if (connection === "open") {
      log("conectado");
      if (MODE === "link") fs.writeFileSync(path.join(ROOT, "vincular-qr.html"), "<h1 style='font-family:sans-serif;text-align:center;margin-top:80px'>✅ Vinculado. Ya podés cerrar esto</h1>");
      if (MODE === "link") setTimeout(() => { saveState(); process.exit(0); }, 90000); // espera el historial
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      log("desconectado", code);
      if (MODE === "link" && code !== DisconnectReason.restartRequired && !sock.authState.creds.registered) { pidio = false; // requestPairingCode ya llena creds.me: mirar registered (27-12-2026)
        fs.rmSync(AUTH, { recursive: true, force: true }); log("código vencido, pido otro"); return setTimeout(connect, 3000); }
      if (code === DisconnectReason.loggedOut) { log("SESION CERRADA: hay que vincular de nuevo"); process.exit(3); }
      setTimeout(connect, 5000);
    }
  });
}

process.on("unhandledRejection", e => log("error ignorado:", String(e?.message || e).slice(0, 120)));
process.on("uncaughtException", e => log("excepción ignorada:", String(e?.message || e).slice(0, 120)));
if (MODE === "run") {
  setInterval(() => { if (!busy) saveState(); }, 10 * 60000);
  setInterval(() => { programados().catch(e => log("programados falló:", String(e?.message || e).slice(0, 80))); }, 60000);
  setInterval(() => { rondaSeguimientos().catch(e => { busy = false; log("ronda falló:", String(e?.message || e).slice(0, 80)); }); }, 5 * 60000);
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { log("corte: guardo"); saveState(); process.exit(0); });
  startApi();
  // al arrancar: contestar lo que haya quedado sin respuesta durante el reinicio
  setTimeout(async () => {
    while (busy) await new Promise(r => setTimeout(r, 5000));
    if (ONLY.length) return;
    busy = true; log("revisión de arranque");
    await runClaude("Revisión de arranque (el sistema estuvo reiniciándose). Corré `node tools/chatlog.mjs list` y contestá SOLO los chats de las últimas 24 h donde la clienta (o Elvira) habló último con algo que pide respuesta (pregunta, pedido, comprobante) y quedó sin respuesta nuestra ni de elvira-app. Leé cada chat entero antes. No mandes nada repetido.");
    busy = false; saveState();
  }, 90000);
  setTimeout(async () => { log("fin del turno"); while (busy) await new Promise(r => setTimeout(r, 5000)); saveState(); process.exit(0); }, RUN_MS);
}
if (MODE === "link") setTimeout(() => { log("no se vinculó a tiempo"); process.exit(2); }, (Number(process.env.LINK_MINUTES) || 10) * 60000);
// Vincular siempre arranca de cero: la sesión vieja (cerrada por WhatsApp) impide pedir código nuevo (27-12-2026).
if (MODE === "link") fs.rmSync(AUTH, { recursive: true, force: true });
connect();
