#!/usr/bin/env node
// Historial de chats (la API de WhatsApp no guarda historial: lo guardamos acá, en data/chats/<numero>.jsonl)
// Uso:
//   node tools/chatlog.mjs show <numero> [cantidad]   -> últimos mensajes del chat
//   node tools/chatlog.mjs list                       -> todos los chats con último mensaje y quién habló último
//   node tools/chatlog.mjs add <numero> <clienta|nosotros|elvira-app> "<texto>"
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "chats");
fs.mkdirSync(DIR, { recursive: true });
const file = n => path.join(DIR, `${String(n).replace(/\D/g, "")}.jsonl`);
const nowAR = () => new Date().toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour12: false });

export function logMessage(num, who, text, id = "", extra = {}) {
  const row = { t: new Date().toISOString(), hora: nowAR(), de: who, texto: text, id, ...extra };
  fs.appendFileSync(file(num), JSON.stringify(row) + "\n");
}

function read(num) {
  if (!fs.existsSync(file(num))) return [];
  return fs.readFileSync(file(num), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("chatlog.mjs")) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "show") {
    const rows = read(a[0]).slice(-(Number(a[1]) || 40));
    if (!rows.length) console.log("(chat nuevo, sin historial)");
    for (const r of rows) console.log(`[${r.hora}] ${r.de}: ${r.texto}`);
  } else if (cmd === "list") {
    for (const f of fs.readdirSync(DIR).filter(f => f.endsWith(".jsonl"))) {
      const rows = read(f.replace(".jsonl", "")); const last = rows.at(-1);
      if (last) console.log(`${f.replace(".jsonl", "")} | último: ${last.de} ${last.hora} | ${last.texto.slice(0, 80)}`);
    }
  } else if (cmd === "add") {
    logMessage(a[0], a[1], a.slice(2).join(" "));
    console.log("ok");
  }
}
