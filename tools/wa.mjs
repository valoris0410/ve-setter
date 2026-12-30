#!/usr/bin/env node
// WhatsApp de VE (vía el puente tools/bridge.mjs, que tiene que estar corriendo)
//   node tools/wa.mjs send <numero> "<texto>"
//   node tools/wa.mjs read <numero> <message_id> [más ids]
//   node tools/wa.mjs forward-image <numero> <archivo en tmp/> "<texto>"
//   node tools/wa.mjs forward-audio <numero> <archivo .ogg en tmp/>
//   node tools/wa.mjs react <numero> <message_id> <emoji>
import { logMessage } from "./chatlog.mjs";
const clean = n => String(n).replace(/\D/g, "");
async function api(route, body) {
  const r = await fetch(`http://127.0.0.1:7777${route}`, { method: "POST", body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) { console.error("ERROR:", j.error); process.exit(1); }
  return j;
}
const [cmd, ...a] = process.argv.slice(2);
if (cmd === "send") {
  const [to, ...rest] = a; const text = rest.join(" ");
  const j = await api("/send", { to: clean(to), text });
  logMessage(clean(to), "nosotros", text, j.id); console.log("enviado", j.id);
} else if (cmd === "read") {
  const [to, ...ids] = a; await api("/read", { to: clean(to), ids }); console.log("leído");
} else if (cmd === "forward-image") {
  const [to, file, ...rest] = a; const caption = rest.join(" ");
  const j = await api("/image", { to: clean(to), path: file, caption });
  logMessage(clean(to), "nosotros", `[imagen ${file}] ${caption}`, j.id); console.log("imagen enviada", j.id);
} else if (cmd === "forward-audio") {
  const [to, file] = a;
  const j = await api("/audio", { to: clean(to), path: file });
  logMessage(clean(to), "nosotros", `[audio reenviado ${file}]`, j.id); console.log("audio enviado", j.id);
} else if (cmd === "react") {
  const [to, id, emoji] = a; await api("/react", { to: clean(to), id, emoji }); console.log("ok");
} else { console.error("comando desconocido"); process.exit(1); }
