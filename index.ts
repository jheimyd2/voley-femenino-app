const DIVISOR = "────────────────────────";
const TIMEOUT_TELEGRAM_MS = 8000;
const TIMEOUT_DB_MS = 5000;
const DEDUP_TTL_MS = 5 * 60 * 1000;

interface EquipoRating {
  nombre: string;
  elo: number;
  factorTieBreak: number;
  conocido: boolean;
}

interface OpcionesPrediccion {
  neutral: boolean;
  cuotaA: number | null;
  cuotaB: number | null;
}

interface RegistroBitacora {
  fecha: string;
  telegram_id: number | string;
  partido: string;
  ganador_predicho: string;
  probabilidad: number;
  marcador_top: string;
  created_at: string;
}

const RATINGS_BASE: Record<string, Omit<EquipoRating, "conocido">> = {
  "italia": { nombre: "Italia", elo: 2145, factorTieBreak: 0.03 },
  "brasil": { nombre: "Brasil", elo: 2095, factorTieBreak: 0.02 },
  "estados unidos": { nombre: "Estados Unidos", elo: 2060, factorTieBreak: 0.01 },
  "usa": { nombre: "Estados Unidos", elo: 2060, factorTieBreak: 0.01 },
  "turquia": { nombre: "Turquía", elo: 2050, factorTieBreak: 0.02 },
  "polonia": { nombre: "Polonia", elo: 2025, factorTieBreak: 0.01 },
  "china": { nombre: "China", elo: 2010, factorTieBreak: 0.01 },
  "japon": { nombre: "Japón", elo: 1985, factorTieBreak: 0.02 },
  "serbia": { nombre: "Serbia", elo: 1970, factorTieBreak: 0.00 },
  "paises bajos": { nombre: "Países Bajos", elo: 1920, factorTieBreak: 0.00 },
  "holanda": { nombre: "Países Bajos", elo: 1920, factorTieBreak: 0.00 },
  "canada": { nombre: "Canadá", elo: 1895, factorTieBreak: 0.01 },
  "republica dominicana": { nombre: "Rep. Dominicana", elo: 1885, factorTieBreak: 0.02 },
  "dominicana": { nombre: "Rep. Dominicana", elo: 1885, factorTieBreak: 0.02 },
  "alemania": { nombre: "Alemania", elo: 1850, factorTieBreak: -0.01 },
  "tailandia": { nombre: "Tailandia", elo: 1825, factorTieBreak: 0.01 },
  "francia": { nombre: "Francia", elo: 1810, factorTieBreak: 0.00 },
  "belgica": { nombre: "Bélgica", elo: 1795, factorTieBreak: 0.00 },
  "argentina": { nombre: "Argentina", elo: 1765, factorTieBreak: 0.00 },
  "colombia": { nombre: "Colombia", elo: 1740, factorTieBreak: 0.00 },
  "puerto rico": { nombre: "Puerto Rico", elo: 1730, factorTieBreak: 0.00 },
  "corea del sur": { nombre: "Corea del Sur", elo: 1690, factorTieBreak: -0.01 },
  "conegliano": { nombre: "Imoco Conegliano", elo: 2180, factorTieBreak: 0.03 },
  "imoco conegliano": { nombre: "Imoco Conegliano", elo: 2180, factorTieBreak: 0.03 },
  "milano": { nombre: "Numia Vero Volley Milano", elo: 2090, factorTieBreak: 0.01 },
  "scandicci": { nombre: "Savino Del Bene Scandicci", elo: 2075, factorTieBreak: 0.02 },
  "vakifbank": { nombre: "VakıfBank", elo: 2105, factorTieBreak: 0.02 },
  "fenerbahce": { nombre: "Fenerbahçe Medicana", elo: 2095, factorTieBreak: 0.02 },
  "eczacibasi": { nombre: "Eczacıbaşı Dynavit", elo: 2065, factorTieBreak: 0.01 },
  "praia clube": { nombre: "Dentil Praia Clube", elo: 2015, factorTieBreak: 0.01 },
  "minas": { nombre: "Gerdau Minas", elo: 2005, factorTieBreak: 0.01 },
};

const bitacoraMemoria: RegistroBitacora[] = [];
const ratingsMemoria: Record<string, EquipoRating> = {};
const eventosVistos = new Map<string, number>();

function normalizarClave(texto: string): string {
  return String(texto ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function buscarEquipo(rawNombre: string): EquipoRating {
  const limpio = String(rawNombre ?? "").trim();
  const clave = normalizarClave(limpio);
  if (ratingsMemoria[clave]) return { ...ratingsMemoria[clave], conocido: true };
  if (RATINGS_BASE[clave]) return { ...RATINGS_BASE[clave], conocido: true };
  const nombre = limpio.length > 0 ? limpio.charAt(0).toUpperCase() + limpio.slice(1) : "Equipo";
  return { nombre, elo: 1800, factorTieBreak: 0, conocido: false };
}

function gananciaNetaSolo(prob: number, stake: number): number {
  const p = Math.min(0.95, Math.max(0.05, prob));
  const gananciaBruta = stake * ((1 / p) - 1);
  return gananciaBruta * (1 - 0.009);
}

function fmtGanancia(valor: number): string {
  if (valor < 1) {
    return `${Math.round(valor * 100)}¢`;
  }
  return `$${valor.toFixed(2)}`;
}

function calcularDistribucionSets(pSet: number, pSet5: number) {
  const q = 1 - pSet;
  const q5 = 1 - pSet5;
  const p3_0 = Math.pow(pSet, 3);
  const p3_1 = 3 * Math.pow(pSet, 3) * q;
  const p2_2 = 6 * Math.pow(pSet, 2) * Math.pow(q, 2);
  const p3_2 = p2_2 * pSet5;
  const p0_3 = Math.pow(q, 3);
  const p1_3 = 3 * Math.pow(q, 3) * pSet;
  const p2_3 = p2_2 * q5;

  return {
    probA: p3_0 + p3_1 + p3_2,
    probB: p0_3 + p1_3 + p2_3,
    marcadores: { "3-0": p3_0, "3-1": p3_1, "3-2": p3_2, "2-3": p2_3, "1-3": p1_3, "0-3": p0_3 },
    over35Sets: 1 - (p3_0 + p0_3),
    tieBreakProb: p2_2,
  };
}

function predecirPartido(equipoAStr: string, equipoBStr: string, opciones: OpcionesPrediccion) {
  const eqA = buscarEquipo(equipoAStr);
  const eqB = buscarEquipo(equipoBStr);
  const ventajaLocal = opciones.neutral ? 0 : 35;
  const diffElo = (eqA.elo + ventajaLocal) - eqB.elo;
  const pSet = Math.min(0.92, Math.max(0.08, 1 / (1 + Math.pow(10, -diffElo / 520))));
  const pSet5 = Math.min(0.90, Math.max(0.10, 0.5 + (pSet - 0.5) * 0.82 + (eqA.factorTieBreak - eqB.factorTieBreak)));
  const dist = calcularDistribucionSets(pSet, pSet5);
  const topMarcadores = Object.entries(dist.marcadores).sort((a, b) => b[1] - a[1]);
  const ganador = dist.probA >= dist.probB ? eqA.nombre : eqB.nombre;
  const probGanador = Math.max(dist.probA, dist.probB);

  let analisisCuotas = null;
  if (opciones.cuotaA && opciones.cuotaB && opciones.cuotaA > 1 && opciones.cuotaB > 1) {
    analisisCuotas = {
      cuotaA: opciones.cuotaA,
      cuotaB: opciones.cuotaB,
      impA: 1 / opciones.cuotaA,
      impB: 1 / opciones.cuotaB,
      edgeA: (dist.probA * opciones.cuotaA) - 1,
      edgeB: (dist.probB * opciones.cuotaB) - 1,
    };
  }

  return { eqA, eqB, neutral: opciones.neutral, ganador, probGanador, ...dist, topMarcadores, analisisCuotas };
}

function parsearEntradaPrediccion(argsTexto: string) {
  let limpio = argsTexto.trim();
  if (!limpio) return null;
  const neutral = /\bneutral\b/i.test(limpio);
  limpio = limpio.replace(/\bneutral\b/ig, "").trim();

  let cuotaA: number | null = null;
  let cuotaB: number | null = null;
  const matchCuotas = limpio.match(/(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*$/);
  if (matchCuotas) {
    cuotaA = Number(matchCuotas[1].replace(",", "."));
    cuotaB = Number(matchCuotas[2].replace(",", "."));
    limpio = limpio.slice(0, matchCuotas.index).trim();
  }

  const partes = limpio.split(/\s+(?:vs\.?|contra|-|–)\s+/i);
  if (partes.length !== 2 || !partes[0].trim() || !partes[1].trim()) return null;
  return { equipoA: partes[0].trim(), equipoB: partes[1].trim(), opciones: { neutral, cuotaA, cuotaB } };
}

function envGet(nombre: string): string | undefined {
  try {
    return Deno.env.get(nombre);
  } catch {
    return undefined;
  }
}

async function fetchConTimeout(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_DB_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function supabaseConfig() {
  const url = envGet("SUPABASE_URL");
  const key = envGet("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return {
    url: url.replace(/\/$/, ""),
    headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
  };
}

async function guardarBitacora(userId: number | string, pred: ReturnType<typeof predecirPartido>) {
  const registro: RegistroBitacora = {
    fecha: new Date().toISOString().slice(0, 10),
    telegram_id: userId,
    partido: `${pred.eqA.nombre} vs ${pred.eqB.nombre}`,
    ganador_predicho: pred.ganador,
    probabilidad: Number((pred.probGanador * 100).toFixed(1)),
    marcador_top: pred.topMarcadores[0][0],
    created_at: new Date().toISOString(),
  };
  bitacoraMemoria.unshift(registro);
  if (bitacoraMemoria.length > 50) bitacoraMemoria.pop();
  const sb = supabaseConfig();
  if (!sb) return;
  try {
    await fetchConTimeout(`${sb.url}/rest/v1/voley_predicciones`, {
      method: "POST",
      headers: sb.headers,
      body: JSON.stringify(registro),
    });
  } catch (err) {
    console.error("Error guardando bitácora:", (err as Error)?.message || err);
  }
}

async function listarBitacora(userId: number | string): Promise<RegistroBitacora[]> {
  const sb = supabaseConfig();
  if (sb) {
    try {
      const url = `${sb.url}/rest/v1/voley_predicciones?telegram_id=eq.${encodeURIComponent(String(userId))}&order=created_at.desc&limit=10`;
      const res = await fetchConTimeout(url, { headers: sb.headers });
      if (res.ok) {
        const rows = await res.json().catch(() => []);
        if (Array.isArray(rows) && rows.length > 0) return rows;
      }
    } catch (err) {
      console.error("Error leyendo bitácora:", (err as Error)?.message || err);
    }
  }
  return bitacoraMemoria.slice(0, 10);
}

function esDuplicado(clave: string): boolean {
  if (!clave) return false;
  const ahora = Date.now();
  for (const [k, exp] of eventosVistos.entries()) {
    if (exp <= ahora) eventosVistos.delete(k);
  }
  if (eventosVistos.has(clave)) return true;
  eventosVistos.set(clave, ahora + DEDUP_TTL_MS);
  return false;
}

async function telegram(method: string, payload: Record<string, unknown>) {
  const token = envGet("BOT_TOKEN");
  if (!token) throw new Error("Falta BOT_TOKEN");
  const res = await fetchConTimeout(
    `https://api.telegram.org/bot${token}/${method}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
    TIMEOUT_TELEGRAM_MS,
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}

function tecladoPrincipal() {
  const miniAppUrl = envGet("MINI_APP_URL");
  const filas: Array<Array<Record<string, unknown>>> = [];
  if (miniAppUrl && miniAppUrl.startsWith("https://")) {
    filas.push([{ text: "🔮 Abrir Liquid Glass", web_app: { url: miniAppUrl } }]);
  }
  filas.push(
    [
      { text: "🇮🇹 Italia vs Brasil 🇧🇷", callback_data: "pred:Italia vs Brasil neutral" },
      { text: "🇹🇷 Turquía vs Japón 🇯🇵", callback_data: "pred:Turquía vs Japón neutral" },
    ],
    [
      { text: "🏆 Ranking Elo", callback_data: "cmd:/ranking" },
      { text: "📓 Bitácora", callback_data: "cmd:/bitacora" },
    ],
  );
  return { inline_keyboard: filas };
}

function formatearPrediccion(pred: ReturnType<typeof predecirPartido>): string {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const [m1, m2, m3] = pred.topMarcadores;
  const g1 = fmtGanancia(gananciaNetaSolo(pred.probGanador, 1));
  const g5 = fmtGanancia(gananciaNetaSolo(pred.probGanador, 5));
  const g10 = fmtGanancia(gananciaNetaSolo(pred.probGanador, 10));

  const lineas = [
    `🏐 ${pred.eqA.nombre} vs ${pred.eqB.nombre}`,
    `📍 ${pred.neutral ? "Sede neutral" : `Localía ${pred.eqA.nombre}`}`,
    DIVISOR,
    `🏆 Ganador probable: ${pred.ganador} (${pct(pred.probGanador)})`,
    `💵 Ganancia neta (-0.9%, sin stake): $1 → ${g1} · $5 → ${g5} · $10 → ${g10}`,
    DIVISOR,
    `• ${pred.eqA.nombre}: ${pct(pred.probA)} · ${pred.eqB.nombre}: ${pct(pred.probB)}`,
    `📊 Sets: ${m1[0]} (${pct(m1[1])}) · ${m2[0]} (${pct(m2[1])}) · ${m3[0]} (${pct(m3[1])})`,
    `🎯 +3.5 sets: ${pct(pred.over35Sets)} · 5º set: ${pct(pred.tieBreakProb)}`,
  ];

  if (pred.analisisCuotas) {
    const c = pred.analisisCuotas;
    const fmtEdge = (e: number) => `${e >= 0 ? "+" : ""}${(e * 100).toFixed(1)}%`;
    lineas.push(DIVISOR);
    lineas.push(`💹 ${pred.eqA.nombre} @${c.cuotaA.toFixed(2)} (Edge ${fmtEdge(c.edgeA)}) · ${pred.eqB.nombre} @${c.cuotaB.toFixed(2)} (Edge ${fmtEdge(c.edgeB)})`);
  }

  return lineas.join("\n");
}

function formatearRanking(): string {
  const mapa = new Map<string, number>();
  for (const item of Object.values(RATINGS_BASE)) mapa.set(item.nombre, item.elo);
  for (const item of Object.values(ratingsMemoria)) mapa.set(item.nombre, item.elo);
  const orden = [...mapa.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  return ["🏆 Ranking Elo", DIVISOR, ...orden.map(([n, e], i) => `${i + 1}. ${n} — ${Math.round(e)}`)].join("\n");
}

async function manejarComando(chatId: number | string, userId: number | string, texto: string) {
  const limpio = texto.trim();
  const espacio = limpio.indexOf(" ");
  const cmdRaw = espacio === -1 ? limpio : limpio.slice(0, espacio);
  const comando = cmdRaw.split("@")[0].toLowerCase();
  const args = espacio === -1 ? "" : limpio.slice(espacio + 1).trim();

  if (comando === "/start") {
    await telegram("sendMessage", {
      chat_id: chatId,
      text: "🏐 @voley_femenino_bot\n/predecir Italia vs Brasil neutral\n/ranking · /resultado · /bitacora",
      reply_markup: tecladoPrincipal(),
    });
    return;
  }
  if (comando === "/predecir") {
    const parsed = parsearEntradaPrediccion(args);
    if (!parsed) {
      await telegram("sendMessage", { chat_id: chatId, text: "Uso: /predecir Italia vs Brasil neutral" });
      return;
    }
    const pred = predecirPartido(parsed.equipoA, parsed.equipoB, parsed.opciones);
    await guardarBitacora(userId, pred);
    await telegram("sendMessage", { chat_id: chatId, text: formatearPrediccion(pred), reply_markup: tecladoPrincipal() });
    return;
  }
  if (comando === "/ranking") {
    await telegram("sendMessage", { chat_id: chatId, text: formatearRanking() });
    return;
  }
  if (comando === "/resultado") {
    const match = args.match(/^(.+?)\s+([0-3])-([0-3])\s+(.+)$/);
    if (!match) {
      await telegram("sendMessage", { chat_id: chatId, text: "Uso: /resultado Italia 3-1 Brasil" });
      return;
    }
    const setsA = Number(match[2]);
    const setsB = Number(match[3]);
    if ((setsA !== 3 && setsB !== 3) || setsA === setsB) {
      await telegram("sendMessage", { chat_id: chatId, text: "Marcador inválido." });
      return;
    }
    const eqA = buscarEquipo(match[1]);
    const eqB = buscarEquipo(match[4]);
    const ganoA = setsA === 3 ? 1 : 0;
    const esperadoA = 1 / (1 + Math.pow(10, (eqB.elo - eqA.elo) / 400));
    const delta = Math.round(24 * (ganoA - esperadoA));
    ratingsMemoria[normalizarClave(eqA.nombre)] = { ...eqA, elo: eqA.elo + delta, conocido: true };
    ratingsMemoria[normalizarClave(eqB.nombre)] = { ...eqB, elo: eqB.elo - delta, conocido: true };
    await telegram("sendMessage", {
      chat_id: chatId,
      text: `✅ ${eqA.nombre} ${setsA}-${setsB} ${eqB.nombre}\n${eqA.nombre}: ${Math.round(eqA.elo + delta)} · ${eqB.nombre}: ${Math.round(eqB.elo - delta)}`,
    });
    return;
  }
  if (comando === "/bitacora") {
    const filas = await listarBitacora(userId);
    if (!filas.length) {
      await telegram("sendMessage", { chat_id: chatId, text: "Sin registros aún." });
      return;
    }
    await telegram("sendMessage", {
      chat_id: chatId,
      text: ["📓 Bitácora", DIVISOR, ...filas.map((f) => `${f.fecha} · ${f.partido} → ${f.ganador_predicho} (${f.probabilidad}%) · ${f.marcador_top}`)].join("\n"),
    });
  }
}

async function manejarCallback(cb: Record<string, any>) {
  const chatId = cb.message?.chat?.id;
  const userId = cb.from?.id;
  try { await telegram("answerCallbackQuery", { callback_query_id: cb.id }); } catch {}
  if (!chatId || !userId) return;
  if (cb.id && esDuplicado(`cb-${cb.id}`)) return;
  const data = String(cb.data || "");
  if (data.startsWith("pred:")) await manejarComando(chatId, userId, `/predecir ${data.slice(5)}`);
  else if (data.startsWith("cmd:")) await manejarComando(chatId, userId, data.slice(4));
}

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "GET") return Response.json({ ok: true, bot: "@voley_femenino_bot" });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  const secret = envGet("TELEGRAM_WEBHOOK_SECRET");
  if (secret && (req.headers.get("x-telegram-bot-api-secret-token") ?? "") !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }
  let update: Record<string, any>;
  try { update = await req.json(); } catch { return Response.json({ ok: true }); }
  if (update?.update_id !== undefined && esDuplicado(`upd-${update.update_id}`)) return Response.json({ ok: true });
  try {
    if (update.callback_query) await manejarCallback(update.callback_query);
    else if (typeof update.message?.text === "string" && update.message.text.startsWith("/")) {
      await manejarComando(update.message.chat.id, update.message.from?.id ?? update.message.chat.id, update.message.text);
    }
  } catch (err) {
    console.error("Error:", (err as Error)?.message || err);
  }
  return Response.json({ ok: true });
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve(handleRequest);
}
