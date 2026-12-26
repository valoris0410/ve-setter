#!/usr/bin/env node
// Google Calendar + Planilla (vía Apps Script de la cuenta de Elvira). Env: GAS_URL, GAS_KEY
// Calendar (hora Argentina, formato 2026-12-15T15:00):
//   node tools/google.mjs cal-list <desde YYYY-MM-DD> <hasta YYYY-MM-DD>
//   node tools/google.mjs cal-create '<título>' <inicio> <fin> '<descripción>' [color 1-11]
//   node tools/google.mjs cal-title <eventId> '<nuevo título>'
//   node tools/google.mjs cal-delete <eventId>
//   node tools/google.mjs cal-full <desde> <hasta>     (JSON con color y descripción)
//   node tools/google.mjs cal-set <eventId> '<título o vacío>' '<descripción completa o vacío>' [color]
//   Colores: 3 violeta 35.000 · 2 lima 42.000 · 10 albahaca 45.000 · 7 turquesa 50.000 · 11 rojo no se sabe · 5 amarillo especial
// Planilla:
//   node tools/google.mjs sheet-get '<rango>'          ej. 'Clientas!A1:Q200'
//   node tools/google.mjs sheet-find '<texto>'         busca número o nombre en Clientas
//   node tools/google.mjs sheet-set '<rango>' '<json [[...]]>'
//   node tools/google.mjs sheet-append 'Clientas' '<json [[...]]>'
// AGENDAR SIN CRUCES (Valentín, 26-12-2026: "hay que evitar a toda costa que se superpongan dos turnos"):
//   node tools/google.mjs cal-check <inicio> <fin>      → LIBRE, o OCUPADO + con qué choca (usar antes de ofrecer)
//   node tools/google.mjs cal-book '<título>' <inicio> <fin> '<descripción>' [color]
//      → chequea, crea la tarjeta y vuelve a chequear. Si otra tarjeta se cruza, borra la suya y dice OCUPADO (salida 2).
//   Cuenta la duración real de cada tarjeta (1 h 30; 3 h si el título tiene "+" o "2x1"), NO OFRECER bloquea, nunca lunes ni 31/12.
const [cmd, ...args] = process.argv.slice(2);
async function call(c, a) {
  const r = await fetch(process.env.GAS_URL, { method: "POST", body: JSON.stringify({ key: process.env.GAS_KEY, cmd: c, args: a }), redirect: "follow" });
  const t = await r.text();
  if (t.startsWith("ERROR") || !r.ok) { console.log(t); process.exit(1); }
  return t;
}
const min = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
async function choques(inicio, fin, ignorarId) {
  const dia = inicio.slice(0, 10);
  const t = await call("cal-full", [dia, dia]);
  const evs = t.split("\n").filter(l => l.trim().startsWith("{")).map(l => JSON.parse(l));
  const a = min(inicio.slice(11, 16)), b = min(fin.slice(-5));
  // Tarjetas rojas de [NO ASISTIÓ] o [CANCELÓ] quedan en el Calendar como registro, pero el horario está libre (Valentín, 26-12-2026).
  return evs.filter(e => e.id !== ignorarId && e.inicio.slice(0, 10) === dia && !/NO ASISTI|CANCEL/i.test(e.titulo)).filter(e => {
    const s = min(e.inicio.slice(11, 16)); let f = min(e.fin.slice(-5));
    if (!/NO OFRECER/i.test(e.titulo)) f = Math.max(f, s + (/\+|2x1/i.test(e.titulo) ? 180 : 90));
    return s < b && a < f;
  });
}
function diaProhibido(inicio) {
  const d = new Date(inicio.slice(0, 10) + "T12:00:00");
  if (d.getDay() === 1) return "es lunes (cerrado)";
  if (inicio.slice(5, 10) === "12-31") return "31/12 Elvira no atiende";
  return "";
}
const fmt = e => `${e.inicio.slice(11, 16)}-${e.fin.slice(-5)} ${e.titulo}`;
if (cmd === "cal-check" || cmd === "cal-book") {
  const [inicio, fin] = cmd === "cal-check" ? args : [args[1], args[2]];
  const no = diaProhibido(inicio);
  if (no) { console.log(`OCUPADO: ${no}`); process.exit(2); }
  const antes = await choques(inicio, fin);
  if (antes.length) { console.log("OCUPADO, choca con: " + antes.map(fmt).join(" | ")); process.exit(2); }
  if (cmd === "cal-check") { console.log("LIBRE"); process.exit(0); }
  const t = await call("cal-create", args);
  const id = (t.match(/[a-z0-9]+@google\.com/) || [])[0];
  // Si dos agendan a la vez: se queda la tarjeta con id menor; la otra se borra sola (2 chequeos, el 2do a los 7 s).
  const ceder = async lista => {
    if (!lista.length) return;
    if (id) await call("cal-delete", [id]);
    console.log("OCUPADO (se agendó otra en el medio, borré la mía): " + lista.map(fmt).join(" | "));
    process.exit(2);
  };
  await ceder((await choques(inicio, fin, id)).filter(e => e.id < id));
  await new Promise(r => setTimeout(r, 7000));
  await ceder(await choques(inicio, fin, id));
  console.log(t);
  process.exit(0);
}
const t = await call(cmd, args);
console.log(t);
