#!/usr/bin/env node
// Seguimientos del bot (Valentín, 24-12-2026: "que el bot lo siga haciendo, no de forma masiva").
//   node tools/seg.mjs candidatos   -> chats donde hablamos último hace +24 h y la clienta no contestó
//   node tools/seg.mjs hoy          -> cuántos seguimientos se mandaron hoy (tope diario)
//   node tools/seg.mjs marcar <numero> <tipo>   -> anotar un seguimiento mandado (después de mandarlo)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, "data", "chats");
const LOG = path.join(ROOT, "data", "seguimientos.jsonl");
const ELVIRA = (process.env.ELVIRA_NUM || "").replace(/\D/g, "");
// Nunca seguimiento (solo últimos dígitos). Mirta, Virginia, Lili; viajan (24-12); …6210 tiene turno en enero.
const EXCLUIR = ["8833", "0983", "0765", "0406", "8089", "4716", "4903", "6210"];
const dayAR = d => new Date(d).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const hoy = dayAR(Date.now());

function read(f) {
  return fs.readFileSync(path.join(DIR, f), "utf8").trim().split("\n").filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).sort((a, b) => a.t.localeCompare(b.t));
}
const logRows = () => fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "candidatos") {
  const out = [];
  for (const f of fs.readdirSync(DIR).filter(f => f.endsWith(".jsonl"))) {
    const num = f.replace(".jsonl", "");
    if (num.length < 10 || num === ELVIRA || EXCLUIR.some(e => num.endsWith(e))) continue;
    const rows = read(f); if (!rows.length) continue;
    const nuestro = r => r.de !== "clienta";
    const last = rows.at(-1);
    if (!nuestro(last) || last.de === "elvira-app") continue;            // si habló ella último, eso no es seguimiento
    const horas = (Date.now() - new Date(last.t)) / 36e5;
    if (horas < 24) continue;
    const iCli = rows.map(r => r.de).lastIndexOf("clienta");
    const primero = rows.findIndex(nuestro);
    const contesto = rows.slice(primero + 1).some(r => r.de === "clienta");
    const desde = contesto ? iCli + 1 : primero;
    const dias = new Set(rows.slice(desde).filter(nuestro).map(r => dayAR(r.t)));
    dias.delete(dayAR(rows[desde].t));                                    // el día de nuestra respuesta no cuenta
    const tipo = contesto ? "se frenó en la charla" : "no contestó la bienvenida";
    const ella = iCli >= 0 ? rows[iCli].texto.replace(/\s+/g, " ").slice(0, 70) : "(solo el mensaje del anuncio)";
    out.push({ num, tipo, seg: dias.size, horas: Math.round(horas), ella });
  }
  out.sort((x, y) => x.seg - y.seg || x.horas - y.horas);
  for (const o of out) console.log(`${o.num} | ${o.tipo} | seguimientos ya hechos: ${o.seg} | hace ${o.horas} h | ella: ${o.ella}`);
  if (!out.length) console.log("(sin candidatos)");
} else if (cmd === "hoy") {
  console.log(logRows().filter(r => r.dia === hoy).length);
} else if (cmd === "marcar") {
  const [num, ...t] = a;
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, JSON.stringify({ dia: hoy, t: new Date().toISOString(), num: String(num).replace(/\D/g, ""), tipo: t.join(" ") }) + "\n");
  console.log("anotado");
} else { console.error("uso: candidatos | hoy | marcar <numero> <tipo>"); process.exit(1); }
