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
const [cmd, ...args] = process.argv.slice(2);
const r = await fetch(process.env.GAS_URL, { method: "POST", body: JSON.stringify({ key: process.env.GAS_KEY, cmd, args }), redirect: "follow" });
const t = await r.text();
console.log(t);
if (t.startsWith("ERROR") || !r.ok) process.exit(1);
