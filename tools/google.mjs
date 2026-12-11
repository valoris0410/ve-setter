#!/usr/bin/env node
// Google Calendar + Sheets con cuenta de servicio. Env: GOOGLE_SA_JSON, CAL_ID, SHEET_ID
// Calendar (hora Argentina, formato 2026-12-15T15:00):
//   node tools/google.mjs cal-list <desde YYYY-MM-DD> <hasta YYYY-MM-DD>
//   node tools/google.mjs cal-create "<título>" <inicio> <fin> "<descripción>" [colorId]
//   node tools/google.mjs cal-title <eventId> "<nuevo título>"
//   node tools/google.mjs cal-delete <eventId>
// Sheets:
//   node tools/google.mjs sheet-get "<rango>"                 ej. "Clientas!A1:Q200"
//   node tools/google.mjs sheet-find "<texto>"                busca un número o nombre en Clientas y devuelve la fila
//   node tools/google.mjs sheet-set "<rango>" '<json [[...]]>'
//   node tools/google.mjs sheet-append "<rango>" '<json [[...]]>'
import { google } from "googleapis";

const sa = JSON.parse(process.env.GOOGLE_SA_JSON || "{}");
const auth = new google.auth.JWT({
  email: sa.client_email, key: sa.private_key,
  scopes: ["https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/spreadsheets"],
});
const cal = google.calendar({ version: "v3", auth });
const sheets = google.sheets({ version: "v4", auth });
const CAL = process.env.CAL_ID, SHEET = process.env.SHEET_ID, TZ = "America/Argentina/Buenos_Aires";
const [cmd, ...a] = process.argv.slice(2);

if (cmd === "cal-list") {
  const r = await cal.events.list({ calendarId: CAL, timeMin: `${a[0]}T00:00:00-03:00`, timeMax: `${a[1]}T23:59:59-03:00`, singleEvents: true, orderBy: "startTime", timeZone: TZ });
  for (const e of r.data.items || []) {
    const s = (e.start.dateTime || e.start.date).slice(0, 16), f = (e.end.dateTime || e.end.date).slice(11, 16);
    console.log(`${s}-${f} | ${e.summary} | id=${e.id}`);
  }
} else if (cmd === "cal-create") {
  const [title, start, end, desc = "", color] = a;
  const r = await cal.events.insert({ calendarId: CAL, requestBody: {
    summary: title, description: desc, location: "Moreno 2103, Villa Ballester",
    start: { dateTime: `${start}:00`, timeZone: TZ }, end: { dateTime: `${end}:00`, timeZone: TZ },
    ...(color ? { colorId: color } : {}) } });
  console.log("creado", r.data.id, r.data.htmlLink);
} else if (cmd === "cal-title") {
  await cal.events.patch({ calendarId: CAL, eventId: a[0], requestBody: { summary: a[1] } });
  console.log("ok");
} else if (cmd === "cal-delete") {
  await cal.events.delete({ calendarId: CAL, eventId: a[0] });
  console.log("borrado");
} else if (cmd === "sheet-get") {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET, range: a[0] });
  (r.data.values || []).forEach((row, i) => console.log(i, JSON.stringify(row)));
} else if (cmd === "sheet-find") {
  const r = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET, range: "Clientas!A1:Q1000" });
  const q = a[0].replace(/\D/g, "").slice(-8) || a[0].toLowerCase();
  (r.data.values || []).forEach((row, i) => {
    const txt = row.join(" ");
    if (txt.replace(/\D/g, "").includes(q) || txt.toLowerCase().includes(q)) console.log(`fila ${i + 1}:`, JSON.stringify(row));
  });
} else if (cmd === "sheet-set") {
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET, range: a[0], valueInputOption: "USER_ENTERED", requestBody: { values: JSON.parse(a[1]) } });
  console.log("ok");
} else if (cmd === "sheet-append") {
  const r = await sheets.spreadsheets.values.append({ spreadsheetId: SHEET, range: a[0], valueInputOption: "USER_ENTERED", requestBody: { values: JSON.parse(a[1]) } });
  console.log("ok", r.data.updates?.updatedRange);
} else {
  console.error("comando desconocido"); process.exit(1);
}
