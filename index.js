// AoTR Values Bot — consulta los values de aotrevolution.com/values desde Discord
const http = require('http');
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, EmbedBuilder, SlashCommandBuilder,
  REST, Routes, PermissionFlagsBits,
} = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN || '';
const VALUES_URL = process.env.VALUES_URL || '';
const PREFIX = (process.env.PREFIX || 'a.').toLowerCase();
const REFRESH_MIN = Math.max(1, Number(process.env.REFRESH_MIN) || 15);
const PORT = Number(process.env.PORT) || 3000;
const SITE = 'https://aotrevolution.com';
const VERSION = 'a.V1.0.0';
const CACHE = path.join(__dirname, 'cache.json');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

if (!TOKEN) { console.error('Falta DISCORD_TOKEN'); process.exit(1); }

// ───────────── datos ─────────────
let ITEMS = [];
let UPDATED = null;

const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’'`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Busca un campo por varios nombres posibles (sin importar mayúsculas ni símbolos)
function pick(o, names) {
  const map = {};
  for (const k of Object.keys(o)) map[norm(k).replace(/ /g, '')] = o[k];
  for (const n of names) {
    const v = map[n];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}
const num = v => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return NaN;
  const m = v.replace(/,/g, '').match(/-?\d+(\.\d+)?\s*([kmb])?/i);
  if (!m) return NaN;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return parseFloat(m[0]) * mult;
};

function toArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const arrs = Object.values(raw).filter(v => Array.isArray(v) && v.length && typeof v[0] === 'object');
    if (arrs.length) return arrs.sort((a, b) => b.length - a.length)[0];
    const vals = Object.entries(raw);
    if (vals.length && vals.every(([, v]) => v && typeof v === 'object' && !Array.isArray(v)))
      return vals.map(([k, v]) => ({ name: k, ...v }));
    for (const v of Object.values(raw)) if (v && typeof v === 'object') { const r = toArray(v); if (r.length) return r; }
  }
  return [];
}

function normalize(raw) {
  const out = [];
  for (const o of toArray(raw)) {
    if (!o || typeof o !== 'object') continue;
    const name = pick(o, ['name', 'item', 'itemname', 'title', 'id']);
    if (!name) continue;
    out.push({
      name: String(name),
      desc: pick(o, ['blurb', 'description', 'desc', 'info', 'about', 'details']),
      keys: pick(o, ['keys', 'key', 'value', 'values', 'valuekeys']),
      scrolls: pick(o, ['scrolls', 'scroll', 'memoryscroll', 'memoryscrolls', 'valuescrolls']),
      viz: pick(o, ['viz', 'vizard', 'vizards', 'vizardmask', 'valuevizards', 'valueviz']),
      demand: pick(o, ['demand']),
      trend: pick(o, ['trend', 'tendency', 'change', 'direction']),
      rarity: pick(o, ['rarity', 'tier', 'grade']),
      category: pick(o, ['category', 'type', 'cat', 'section']),
      tax: pick(o, ['tax', 'taxamount']),
      taxType: pick(o, ['taxtype', 'taxcurrency', 'currency']),
      image: pick(o, ['img', 'image', 'icon', 'thumbnail', 'imageurl']),
      valueText: pick(o, ['valuetext']),
      oc: pick(o, ['oc']) === true,
      na: pick(o, ['na']) === true,
      tier: pick(o, ['tier']),
      obtain: pick(o, ['obtain']),
      subcat: pick(o, ['subcat']),
    });
  }
  return out;
}

async function refresh() {
  if (!VALUES_URL) { log('VALUES_URL no está definida'); return false; }
  try {
    const r = await fetch(VALUES_URL, { headers: { Accept: 'application/json', 'User-Agent': 'aotr-values-bot' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const raw = await r.json();
    const items = normalize(raw);
    if (!items.length) throw new Error('El JSON no tiene items reconocibles');
    ITEMS = items; UPDATED = new Date();
    fs.writeFileSync(CACHE, JSON.stringify({ at: UPDATED, items }));
    log(`Datos cargados: ${items.length} items`);
    const first = toArray(raw)[0];
    if (first) log('Claves del primer item:', Object.keys(first).join(', '));
    return true;
  } catch (e) {
    log('Error al cargar datos:', e.message);
    if (!ITEMS.length && fs.existsSync(CACHE)) {
      try { const c = JSON.parse(fs.readFileSync(CACHE, 'utf8')); ITEMS = c.items; UPDATED = new Date(c.at); log('Usando caché:', ITEMS.length); } catch {}
    }
    return false;
  }
}

// ───────────── búsqueda ─────────────
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function score(q, name) {
  const n = norm(name), nc = n.replace(/ /g, ''), qc = q.replace(/ /g, '');
  if (n === q || nc === qc) return 100;
  if (n.startsWith(q) || nc.startsWith(qc)) return 90;
  const qt = q.split(' '), nt = n.split(' ');
  if (qt.every(t => nt.some(w => w.startsWith(t)))) return 80;
  if (n.includes(q) || nc.includes(qc)) return 70;
  const d = lev(qc, nc.slice(0, Math.max(qc.length, 1) + 2));
  const sim = 1 - d / Math.max(qc.length, 1);
  return sim > 0.55 ? Math.round(sim * 60) : 0;
}
function search(query, limit = 5) {
  const q = norm(query); if (!q) return [];
  return ITEMS.map(i => ({ i, s: score(q, i.name) })).filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i.name.length - b.i.name.length).slice(0, limit).map(x => x.i);
}

// ───────────── embed ─────────────
const fmt = v => {
  if (v === undefined || v === null || v === '') return '—';
  const n = typeof v === 'number' ? v : (/^[\d.,]+$/.test(String(v)) ? Number(String(v).replace(/,/g, '')) : NaN);
  if (!Number.isNaN(n)) return n >= 1000 ? n.toLocaleString('en-US') : String(Math.round(n * 100) / 100);
  return String(v);
};
const findItem = n => ITEMS.find(i => norm(i.name) === norm(n));
function derived(item) {
  const k = num(item.keys);
  let sc = item.scrolls, vz = item.viz;
  if (sc === undefined && !Number.isNaN(k)) { const s = findItem('Memory Scroll'); const sv = s && num(s.keys); if (sv) sc = k / sv; }
  if (vz === undefined && !Number.isNaN(k)) { const v = findItem("Vizard's Mask"); const vv = v && num(v.keys); if (vv) vz = k / vv; }
  return { sc, vz };
}
const trendIcon = t => { const s = norm(t); return /up|rising|sub|alza/.test(s) ? '📈' : /down|fall|baj/.test(s) ? '📉' : '〰️'; };
const RARITY_COLOR = { divine: 0xffcf3f, mythic: 0xe74c3c, legendary: 0xf1c40f, epic: 0x9b59b6, rare: 0x3498db, uncommon: 0x2ecc71, common: 0x95a5a6 };
const colorOf = r => RARITY_COLOR[norm(r)] || 0xe74c3c;
const TXT = { divine: 'Divino', stable: 'Estable', rising: 'Subiendo', up: 'Subiendo', falling: 'Bajando', down: 'Bajando', mythic: 'Mítico',
  legendary: 'Legendario', epic: 'Épico', rare: 'Raro', uncommon: 'Poco común', common: 'Común' };
const tr = v => (v === undefined ? '—' : TXT[norm(v)] || String(v));

function itemEmbed(it) {
  const { sc, vz } = derived(it);
  const base = it.image ? String(it.image).replace(/\.[a-z0-9]+$/i, '') : it.name;
  const imgUrl = `${SITE}/originals/webp/${encodeURIComponent(base)}.webp`;
  const e = new EmbedBuilder()
    .setColor(colorOf(it.rarity))
    .setTitle(it.name)
    .setURL(`${SITE}/values`)
    .setThumbnail(imgUrl)
    .setFooter({ text: `AOTR VALUES • ${VERSION}` });
  if (it.desc) e.setDescription(String(it.desc).slice(0, 300));
  const special = it.oc || it.na || it.keys === undefined || it.keys === null;
  const demand = it.demand === undefined ? '—' : (/\//.test(String(it.demand)) ? String(it.demand) : `${it.demand}/10`);
  e.addFields(
    { name: '⚖️ Valor actual', value: special ? `👑 ${it.valueText || 'N/A'}` : `🗝️ ${fmt(it.keys)} · 📜 ${fmt(sc)}`, inline: false },
    { name: '🔥 Demanda', value: demand, inline: true },
    { name: '📊 Tendencia', value: `${trendIcon(it.trend)} ${tr(it.trend)}`, inline: true },
    { name: '💎 Rareza', value: tr(it.rarity), inline: true },
    { name: '📦 Categoría', value: it.category ? String(it.category) + (it.subcat ? ` · ${it.subcat}` : '') : '—', inline: true },
    { name: '🧾 Impuesto', value: it.tax === undefined ? '—' : `${fmt(it.tax)}${it.taxType ? ' ' + it.taxType : ''}`, inline: true },
    { name: '🎭 VIZ', value: special ? '—' : `${fmt(vz)} VIZ`, inline: true },
  );
  return e;
}
const notFound = (q, sugg) => new EmbedBuilder().setColor(0x95a5a6).setTitle('No encontré ese item')
  .setDescription(`No hay resultados para **${q.slice(0, 60)}**.` + (sugg.length ? '\n¿Quisiste decir?\n' + sugg.map(s => `• ${s.name}`).join('\n') : ''))
  .setFooter({ text: `AOTR VALUES • ${VERSION}` });
const helpEmbed = () => new EmbedBuilder().setColor(0x7c5cff).setTitle('AoTR Values')
  .setDescription([`\`${PREFIX}angel wing\` — ficha de un item (acepta nombres parciales)`, `\`${PREFIX}top\` — los 10 más valiosos`,
    `\`${PREFIX}refresh\` — recargar datos (Gestionar servidor)`, '`/value` — igual, con autocompletado', '', `Datos de ${SITE}/values`].join('\n'))
  .setFooter({ text: `AOTR VALUES • ${VERSION}` });
function topEmbed() {
  const top = [...ITEMS].filter(i => !Number.isNaN(num(i.keys))).sort((a, b) => num(b.keys) - num(a.keys)).slice(0, 10);
  return new EmbedBuilder().setColor(0xf1c40f).setTitle('🏆 Top 10 items')
    .setDescription(top.map((i, n) => `**${n + 1}.** ${i.name} — 🗝️ ${fmt(i.keys)}`).join('\n') || 'Sin datos')
    .setFooter({ text: `AOTR VALUES • ${VERSION}` });
}
function answer(query) {
  if (!ITEMS.length) return new EmbedBuilder().setColor(0xff5c70).setDescription('Aún no hay datos cargados. Revisa `VALUES_URL`.');
  const res = search(query, 6);
  if (!res.length) return notFound(query, []);
  const top = res[0];
  if (norm(top.name) !== norm(query) && res.length > 1 && score(norm(query), res[1].name) === score(norm(query), top.name)) {
    // empate: muestra el primero y avisa
    return itemEmbed(top).addFields({ name: 'Otras coincidencias', value: res.slice(1, 5).map(r => r.name).join(' · ') });
  }
  return itemEmbed(top);
}

// ───────────── Discord ─────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.once(Events.ClientReady, async c => {
  log('Conectado como', c.user.tag);
  try {
    const cmd = new SlashCommandBuilder().setName('value').setDescription('Consulta el value de un item de AoTR')
      .addStringOption(o => o.setName('item').setDescription('Nombre del item').setRequired(true).setAutocomplete(true));
    await new REST().setToken(TOKEN).put(Routes.applicationCommands(c.user.id), { body: [cmd.toJSON()] });
  } catch (e) { log('No pude registrar /value:', e.message); }
});

client.on(Events.MessageCreate, async m => {
  if (m.author.bot || !m.content) return;
  const text = m.content.trim();
  if (!text.toLowerCase().startsWith(PREFIX)) return;
  const q = text.slice(PREFIX.length).trim();
  if (!q) return;
  const opts = { allowedMentions: { repliedUser: false } };
  try {
    const cmd = q.toLowerCase();
    if (cmd === 'help' || cmd === 'ayuda') return void await m.reply({ embeds: [helpEmbed()], ...opts });
    if (cmd === 'top') return void await m.reply({ embeds: [topEmbed()], ...opts });
    if (cmd === 'refresh') {
      if (!m.member?.permissions.has(PermissionFlagsBits.ManageGuild)) return;
      const ok = await refresh();
      return void await m.reply({ content: ok ? `✅ ${ITEMS.length} items actualizados` : '❌ No se pudo actualizar', ...opts });
    }
    await m.reply({ embeds: [answer(q)], ...opts });
  } catch (e) { log('Error mensaje:', e.message); }
});

client.on(Events.InteractionCreate, async i => {
  try {
    if (i.isAutocomplete() && i.commandName === 'value') {
      const q = i.options.getFocused();
      const list = q ? search(q, 25) : ITEMS.slice(0, 25);
      return void await i.respond(list.map(x => ({ name: x.name.slice(0, 100), value: x.name.slice(0, 100) })));
    }
    if (i.isChatInputCommand() && i.commandName === 'value')
      await i.reply({ embeds: [answer(i.options.getString('item'))] });
  } catch (e) { log('Error interacción:', e.message); }
});

// servidor mínimo para que Render lo mantenga activo
http.createServer((req, res) => { res.end(`AoTR Values Bot · ${ITEMS.length} items`); }).listen(PORT);

(async () => {
  await refresh();
  setInterval(refresh, REFRESH_MIN * 60 * 1000);
  await client.login(TOKEN);
})();
