// Leitura de imagens (print de notificação, foto de nota fiscal), feita no próprio aparelho.
// Usa o Tesseract local em /vendor: nada é enviado para fora.
import { r2 } from './calc.js';
import { catFromText } from './pdf.js';

const BASE = new URL('../vendor/tesseract/', import.meta.url).href;

function loadScript(src) {
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => no(new Error('load'));
    document.head.appendChild(s);
  });
}

let worker, progress = () => {};
function getWorker() {
  return worker || (worker = loadScript(BASE + 'tesseract.min.js')
    .then(() => window.Tesseract.createWorker('por', 1, {
      workerPath: BASE + 'worker.min.js', corePath: BASE, langPath: BASE + 'lang',
      logger: m => progress(m),
    }))
    .catch(e => { worker = null; throw e; }));
}

// Reduz fotos grandes e clareia prints em modo escuro (texto claro em fundo escuro lê mal).
async function prepare(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(Math.sqrt(6e6 / (bmp.width * bmp.height)), Math.max(1, 1600 / bmp.width), 2);
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = y; sum += y; }
  const dark = sum / (d.length / 4) < 110;
  if (dark) for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
  g.putImageData(img, 0, 0);
  return cv;
}

// psm '4' = "coluna de texto": mantém nome e valor na mesma linha em telas com valor à direita.
// psm '3' = automático: separa as colunas, mas lê melhor valores ao lado de ícones.
async function ocr(cv, psm, onProgress, label = '') {
  progress = m => {
    if (m.status === 'recognizing text') onProgress('Lendo o texto' + label + '… ' + Math.round(m.progress * 100) + '%');
    else if (/loading|initializ/.test(m.status)) onProgress('Preparando o leitor (só demora na primeira vez)…');
  };
  const w = await getWorker();
  await w.setParameters({ tessedit_pageseg_mode: psm });
  const { data } = await w.recognize(cv);
  // posição (altura) de cada linha na tela: usada para juntar nome e valor quando o leitor separa as colunas
  const boxes = (data.lines || []).map(l => ({ t: String(l.text || '').replace(/\s+/g, ' ').trim(), y: (l.bbox.y0 + l.bbox.y1) / 2, h: l.bbox.y1 - l.bbox.y0 }));
  return { text: data.text || '', boxes };
}
export async function readImage(file, onProgress = () => {}, psm = '4') {
  return (await ocr(await prepare(file), psm, onProgress)).text;
}
// Lê e interpreta. Se a lista parecer incompleta (menos compras que valores na tela, ou sem nome), lê de novo no modo automático e fica com a melhor.
export async function readAndParse(file, ctx, onProgress = () => {}) {
  const cv = await prepare(file);
  const o4 = await ocr(cv, '4', onProgress), t4 = o4.text;
  const r4 = parseImageText(t4, ctx, o4.boxes);
  const ls = t4.split('\n');
  const vals = Math.max(ls.filter(l => MONEY.test(l)).length, (t4.match(/R\s?[$S§5]\s?[-\d]/g) || []).length, ls.filter(l => /(^|\s)\d{1,2}\/\d{1,2}(\/\d{2,4})?\s*$/.test(l)).length);
  const good = r => r.kind === 'lista' ? r.items.filter(x => x.desc).length : 0;
  if (vals < 2 || (r4.kind === 'lista' && good(r4) >= vals - 1)) return r4;
  const o3 = await ocr(cv, '3', onProgress, ' de novo');
  const r3 = parseImageText(o3.text, ctx, o3.boxes);
  return good(r3) > good(r4) ? r3 : r4;
}

/* ---------------- Interpretação do texto ---------------- */
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MONEY = /(?:R\s?[$S§5]\s?)(-?\d{1,3}(?:[.\s]\d{3})*,\s?\d{2}|-?\d+,\s?\d{2})/i;
const MONEY_G = new RegExp(MONEY.source, 'gi');
const NUM_G = /(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?![\d%])/g;
const val = s => +s.replace(/[.\s]/g, '').replace(',', '.');
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function findDate(text, today) {
  const t = new Date(today + 'T12:00:00');
  let m = text.match(/\b(\d{1,2})\s?\/\s?(\d{1,2})\s?\/\s?(\d{4}|\d{2})\b/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; const d = new Date(y, m[2] - 1, +m[1], 12); if (d.getMonth() === m[2] - 1 && Math.abs(d - t) < 4e8 * 100) return iso(d); }
  m = text.match(/\b(\d{1,2})\s?\/\s?(\d{1,2})\b(?!\s?\/)/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
    let d = new Date(t.getFullYear(), m[2] - 1, +m[1], 12);
    if (d - t > 864e5 * 2) d = new Date(t.getFullYear() - 1, m[2] - 1, +m[1], 12);
    return iso(d);
  }
  const n = norm(text);
  if (/\bontem\b/.test(n)) { t.setDate(t.getDate() - 1); return iso(t); }
  m = n.match(/\b(\d{1,2}) de (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?(?: de (\d{4}))?/);
  if (m) {
    const mo = 'jan fev mar abr mai jun jul ago set out nov dez'.split(' ').indexOf(m[2]);
    let d = new Date(m[3] ? +m[3] : t.getFullYear(), mo, +m[1], 12);
    if (!m[3] && d - t > 864e5 * 2) d.setFullYear(d.getFullYear() - 1);
    return iso(d);
  }
  return null;
}

const STOPDESC = /\s+(?:para o|para seu|para sua|com o|com seu|com cart|no cart|no seu|na sua|no valor|valor|foi|esta|está|às|as \d|em \d|com final|final \d|cart[aã]o|no cr[eé]d|no d[eé]b|via|usando|aprovad|realizad|\d{1,2}:\d{2}|R\s?\$)/i;
function cleanDesc(s) {
  s = String(s || '').split(STOPDESC)[0].replace(/[|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–:.,"'*]+|[\s\-–:.,;!"'*]+$/g, '').trim();
  if (s.length > 42) s = s.slice(0, 42).replace(/\s\S*$/, '');
  return /[a-z]{2}/i.test(s) ? s : '';
}

const RECEIPT = /CNPJ|CUPOM|NFC-?E|DOCUMENTO AUXILIAR|VALOR A PAGAR|VALOR TOTAL|QTD\.? ?TOTAL|CONSUMIDOR|SAT N/i;
const GENERIC = /^(nubank|nu|ita[uú]|inter|banco inter|mercado ?pago|alelo|caixa|bradesco|santander|c6|c6 bank|picpay|pagbank|google|google wallet|carteira|wallet|samsung|samsung wallet|agora|hoje|ontem|notifica[cç][aã]o|compra aprovada|compra realizada|compra no cr[eé]dito|compra no d[eé]bito|voc[eê] pagou|pix|pix enviado|pix recebido|transa[cç][aã]o aprovada)\b/i;

function guessAcct(text, accounts, type) {
  const n = norm(text);
  const flat = n.replace(/\s/g, '');
  const key = x => norm(x).replace(/\b(cartao|conta|credito|debito|corrente|de|do|da|vale|beneficio)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const has = k => k.length >= 2 && (new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(n) || (k.length >= 5 && flat.includes(k.replace(/\s/g, ''))));
  const hits = accounts.filter(a => [key(a.name), key(a.bank || '')].some(k => has(k) || (k === 'nubank' && /\bnu\b/.test(n))));
  if (!hits.length) return null;
  const isCard = a => a.type === 'card' || a.type === 'meal';
  const wantCard = /credito|cartao|compra aprovada|compra realizada|parcela/.test(n) && !/debito|pix/.test(n);
  const wantBank = /\bpix\b|debito|transferencia|recebeu|recebido/.test(n);
  return (hits.find(a => wantCard ? isCard(a) : wantBank ? a.type === 'bank' : false) || hits[0]).id;
}

// Data escrita sozinha numa linha de lista: Hoje, Ontem, Sábado, 01/12/2026, 5 de dez…
const WD = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
function lineDate(l, today) {
  const n = norm(l).replace(/[^a-z0-9/ :,-]/g, ' ').trim();
  const t = new Date(today + 'T12:00:00');
  if (/^hoje\b/.test(n) || /^\d{1,2}:\d{2}$/.test(n) || /^(ha|agora)\b/.test(n)) return today;
  if (/^ontem\b/.test(n)) { t.setDate(t.getDate() - 1); return iso(t); }
  const w = n.match(/^(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/);
  if (w && !/\d{1,2}\/\d{1,2}/.test(n)) { const k = WD.indexOf(w[1]); let back = (t.getDay() - k + 7) % 7 || 7; t.setDate(t.getDate() - back); return iso(t); }
  if (/^(\w+[ ,-]*)?\d{1,2}\s?\/\s?\d{1,2}|^\d{1,2} de [a-z]{3}/.test(n) && n.length < 30) return findDate(l, today);
  return null;
}

// Print com várias compras (histórico da Carteira, extrato do app do banco, várias notificações).
// Data no começo da linha, como na fatura do app do banco: "10 DEZ Loja R$ 10,00", "09/12 Loja…"
const MON = 'jan fev mar abr mai jun jul ago set out nov dez'.split(' ');
function leadDate(s, today) {
  const t = new Date(today + 'T12:00:00');
  const fit = (mo, d, y) => { let x = new Date(y || t.getFullYear(), mo, d, 12); if (!y && x - t > 864e5 * 2) x = new Date(t.getFullYear() - 1, mo, d, 12); return x.getMonth() === mo ? iso(x) : null; };
  let m = norm(s).match(/^\s*(\d{1,2})\s?["'”.]?\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?["'”]?(?:\s+(\d{4}))?\s*[—–-]?\s*/);
  if (m && +m[1] >= 1 && +m[1] <= 31) return { date: fit(MON.indexOf(m[2]), +m[1], m[3] ? +m[3] : 0), len: m[0].length };
  m = s.match(/^\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*[—–-]?\s+/);
  if (m && +m[2] >= 1 && +m[2] <= 12) { const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0; return { date: fit(+m[2] - 1, +m[1], y), len: m[0].length }; }
  return null;
}

const NOTITEM = /limite|saldo|dispon[ií]vel|total|fatura atual|fatura fechada|\bfatura\b|pagamento m[ií]nimo|valor m[ií]nimo|vencimento|fechamento/i;
const PAYMENT = /pagamento (recebido|efetuado|realizado|da fatura|on ?line)|pagto fatura|pag fatura/i;
// rabiscos dos ícones no começo da linha: "ra", "&&", "63", "..«"
const stripJunk = s => String(s || '').replace(/^(?:\s*(?:[^A-Za-zÀ-ú0-9\s]+|[a-z]{1,2}|\d{1,3})(?=\s))+\s*/, '').trim();
const isUpperName = l => { const t = stripJunk(l), up = (t.match(/[A-ZÀ-Ý]/g) || []).length, all = (t.match(/[A-Za-zÀ-ú]/g) || []).length; return all >= 3 && up / all >= 0.7; };
// Print com várias compras (histórico da Carteira, fatura no app do banco, várias notificações).
function parseList(lines, ctx) {
  const items = []; let pending = null, paid = 0;
  const used = new Set();
  lines.forEach((l, i) => {
    const m = l.match(MONEY);
    if (m) {
      let before = l.slice(0, m.index).replace(/[+\-–—]\s*$/, '');
      const px = before.match(/\b(\d{1,2})\s?x\s*de\s*$/i); if (px) before = before.slice(0, px.index);
      const ld = leadDate(before, ctx.today);
      if (ld) before = before.slice(ld.len);
      if (PAYMENT.test(before)) { paid++; pending = null; return; }
      let desc = cleanDesc(stripJunk(before));
      const prev = i > 0 ? lines[i - 1] : '';
      if (!ld && prev && !used.has(i - 1) && !lineDate(prev, ctx.today) && !MONEY.test(prev) && !NOTITEM.test(prev) && !isHead(prev)) {
        // nome da loja em duas linhas (ex.: "CASCOL COMBUSTIVEIS" / "BRASILIA BRA  -R$ 191,58")
        if (!desc) desc = cleanDesc(prev);
        else if (isUpperName(prev) && !BANKCAT[norm(prev).trim()] && norm(prev).trim() !== 'outros') { desc = cleanDesc(stripJunk(prev) + ' ' + stripJunk(before).replace(/^[A-Z]{1,2}\s+(?=[A-ZÀ-Ý]{3})/, '')); used.add(i - 1); }
      }
      desc = desc.replace(/\s+BRA$/, '');
      const ref = /\+\s*R|estorno|reembolso|devolu|cancelad/i.test(l);
      if (NOTITEM.test(before) || (!ld && i > 0 && NOTITEM.test(lines[i - 1]) && !desc)) { pending = null; return; }
      pending = { desc, amount: r2(val(m[1]) * (ref ? -1 : 1)), date: ld ? ld.date : null, cat: null, line: i };
      const p = l.match(/parcela\s*(\d{1,2})\s*\/\s*(\d{1,2})/i);
      if (p) pending.parc = `${p[1]}/${p[2]}`;
      else if (px && +px[1] > 1) { pending.parc = `1/${px[1]}`; pending.px = +px[1]; }
      items.push(pending); used.add(i);
      return;
    }
    if (pending && !pending.bcat) { const w = norm(l).replace(/\d{1,2}\/\d{1,2}(\/\d{2,4})?/g, '').replace(/[^a-z ]/g, '').trim(); if (BANKCAT[w]) pending.bcat = BANKCAT[w]; }
    if (pending && !pending.date) { const d = lineDate(l, ctx.today); if (d) { pending.date = d; used.add(i); } }
  });
  // sem data: só conta como "cortada" se estiver no fim do print
  let lastDated = -1; items.forEach((x, k) => { if (x.date) lastDated = k; });
  const cut = items.filter((x, k) => !x.date && k > lastDated).length;
  const out = items.filter(x => x.date && x.amount);
  for (const x of out) { x.cat = x.amount > 0 ? (catFromText(x.desc) || x.bcat || null) : null; delete x.bcat; }
  return { items: out, cut, paid };
}

// O leitor às vezes separa as colunas: primeiro todos os nomes e datas, depois todos os valores.
// Aí junta na ordem: 1º nome com 1º valor, 2º com 2º…
const MONEY_ONLY = /^[^A-Za-z0-9]*[-+–]?\s*R\s?[$S§5]\s?-?[\d.,\s]+,\s?\d{2}[^A-Za-z0-9]*$/;
function zipColumns(lines, ctx) {
  const vals = lines.filter(l => MONEY_ONLY.test(l));
  if (vals.length < 2 || lines.some(l => MONEY.test(l) && !MONEY_ONLY.test(l))) return null;
  const rest = lines.filter(l => !MONEY_ONLY.test(l)), entries = [];
  let group = [];
  for (const l of rest) {
    const d = lineDate(l, ctx.today);
    if (d) { const g = group.filter(x => (x.match(/[a-zà-ú]/gi) || []).length >= 3 && !NOTITEM.test(x) && !/transa[cç][oõ]es|recentes|movimenta/i.test(x)); if (g.length) entries.push({ name: g.length >= 2 ? g[g.length - 2] : g[0], date: d }); group = []; }
    else group.push(l);
  }
  const n = Math.min(entries.length, vals.length);
  if (n < 2) return null;
  const items = [];
  for (let k = 0; k < n; k++) {
    const m = vals[k].match(MONEY), ref = /\+\s*R/.test(vals[k]);
    const desc = cleanDesc(entries[k].name) || entries[k].name;
    if (PAYMENT.test(desc)) continue;
    items.push({ desc, amount: r2(val(m[1]) * (ref ? -1 : 1)), date: entries[k].date, cat: ref ? null : catFromText(desc), line: k });
  }
  return { items, cut: Math.max(0, vals.length - n), paid: 0 };
}

// Fatura com a data como cabeçalho do grupo ("Quinta, 10 de dez") e a loja embaixo do valor (app do Inter).
const HEAD_RE = /^(domingo|segunda|terca|quarta|quinta|sexta|sabado)[a-z-]*,?\s+(\d{1,2}) de (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/;
const isHead = l => HEAD_RE.test(norm(l).replace(/[^a-z0-9, -]/g, ' ').trim());
const BANKCAT = { vestuario: 'Compras', compras: 'Compras', restaurantes: 'Restaurantes', restaurante: 'Restaurantes', supermercado: 'Mercado', mercado: 'Mercado', drogaria: 'Saúde', farmacia: 'Saúde', saude: 'Saúde', transporte: 'Transporte', viagem: 'Lazer', lazer: 'Lazer', entretenimento: 'Lazer', educacao: 'Educação', servicos: 'Contas da casa', assinaturas: 'Assinaturas' };
function plusMonths(d, k) {
  const [y, m, dd] = d.split('-').map(Number), last = new Date(y, m - 1 + k + 1, 0).getDate();
  return iso(new Date(y, m - 1 + k, Math.min(dd, last), 12));
}
function parseHeaderList(lines, ctx) {
  const items = []; let cur = null, paid = 0, top = 0;
  const letters = l => (l.match(/[a-zà-ú]/gi) || []).length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (isHead(l)) { cur = findDate(l, ctx.today); continue; }
    const m = l.match(MONEY); if (!m) continue;
    // loja: próxima linha com texto de verdade (pula rabiscos dos ícones)
    let j = i + 1, desc = '';
    while (j < lines.length && j <= i + 3 && !MONEY.test(lines[j]) && !isHead(lines[j])) {
      const c = lines[j].replace(/^(?:[^A-Za-z0-9]+|[a-z]{1,2}\b[^\s]*)\s+/, '').replace(/^(?:[^A-Za-z0-9]+|[a-z]{1,2}\b[^\s]*)\s+/, '');
      if (letters(c) >= 3 && !/^parcela/i.test(c)) { desc = c; break; }
      j++;
    }
    let parc = null;
    for (let k = i + 1; k <= i + 4 && k < lines.length && !MONEY.test(lines[k]) && !isHead(lines[k]); k++) { const p = lines[k].match(/parcela\s*(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})/i); if (p) { parc = [+p[1], +p[2]]; break; } }
    if (!cur) { if (/[-+]\s*R/.test(l)) top++; continue; } // acima do primeiro cabeçalho: total da fatura ou compra sem data
    const plus = /\+\s*R/.test(l);
    if (PAYMENT.test(desc) || /pagamento on ?line|pagamento recebido/i.test(desc)) { paid++; continue; }
    desc = desc.replace(/\s*[—–-]?\s*\bBRA$/, '').replace(/\s+[—–]\s+/g, ' ').trim();
    const prev = i > 0 ? norm(lines[i - 1]).replace(/[^a-z ]/g, '').trim() : '';
    const x = { desc: cleanDesc(desc) || desc, amount: r2(val(m[1]) * (plus ? -1 : 1)), date: cur, cat: null, line: i };
    if (parc) { x.parc = parc.join('/'); x.desc += ` - Parcela ${parc[0]}/${parc[1]}`; if (parc[0] > 1) x.date = plusMonths(cur, parc[0] - 1); }
    x.cat = x.amount > 0 ? (catFromText(x.desc) || BANKCAT[prev] || null) : null;
    items.push(x);
  }
  return { items, cut: top, paid };
}

// Colunas separadas (app do Inter lido no modo automático): primeiro os nomes, cada um terminando
// na linha de categoria ("Restaurantes", "Outros"…), depois os valores com as datas. Junta na ordem.
const SCREEN = /movimenta|todos|parcelamentos|[àa] vista|^\S*\s*\d{1,2}:\d{2}/i;
function fillNames(lines, items, ys) {
  const first = lines.findIndex(l => MONEY.test(l)); if (first < 1) return [];
  const blocks = []; let cur = [], y0 = null;
  lines.slice(0, first).forEach((l, i) => {
    const w = norm(stripJunk(l)).replace(/[^a-z ]/g, '').trim(), y = ys && ys[i];
    if (BANKCAT[w] || w === 'outros') { if (cur.length) blocks.push({ name: cur.join(' '), bcat: BANKCAT[w] || null, y0, y1: y ? y.y + y.h / 2 : null }); cur = []; y0 = null; return; }
    if (SCREEN.test(l) || lineDate(l, '2000-01-01')) return;
    const c = stripJunk(l).replace(/\s*[—–-]?\s*\bBRA\b.*$/, '').trim();
    if ((c.match(/[a-zà-ú]/gi) || []).length >= 3) { if (!cur.length) y0 = y ? y.y - y.h / 2 : null; cur.push(c); }
  });
  const set = (x, b, force) => { if (!x.desc || force) x.desc = cleanDesc(b.name) || b.name; if (x.amount > 0 && !x.cat) x.cat = catFromText(x.desc) || b.bcat || null; b.used = true; };
  // com posições: cada valor fica com o nome que está na mesma altura da tela (não escorrega se o leitor perder um valor)
  const pos = ys && blocks.every(b => b.y0 != null && b.y1 != null) && items.every(x => ys[x.line]);
  if (pos) {
    for (const x of items) {
      const y = ys[x.line].y;
      const b = blocks.filter(b => !b.used && y >= b.y0 - 15 && y <= b.y1 + 15).sort((p, q) => Math.abs((p.y0 + p.y1) / 2 - y) - Math.abs((q.y0 + q.y1) / 2 - y))[0];
      if (b) set(x, b, true);
    }
    return blocks.filter(b => !b.used && b.name.length > 3).map(b => cleanDesc(b.name) || b.name);
  }
  const n = Math.min(blocks.length, items.length);
  for (let k = 0; k < n; k++) set(items[k], blocks[k]);
  return [];
}
// Lista em ordem de data (mais nova em cima): "1/12" entre 12/12 e 10/12 era "11/12" com um dígito perdido.
function fixDays(items, today) {
  for (let k = 0; k < items.length - 1; k++) {
    const x = items[k], a = k ? items[k - 1].date : today, nx = items.slice(k + 1).find(y => y.date && y.date !== x.date && y.date <= a), b = nx && nx.date;
    if (!a || !b || !x.date || a < b || (x.date <= a && x.date >= b)) continue;
    const d = +x.date.slice(8, 10); if (d > 3) continue;
    const c = x.date.slice(0, 8) + (d + 10); if (c <= a && c >= b) x.date = c;
  }
}

// text: o que o leitor achou; ctx: { today, accounts }
export function parseImageText(text, ctx, boxes) {
  const raw = String(text || '').replace(/\r/g, '');
  const lines = raw.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // altura de cada linha (se o leitor informou): procura a mesma linha na lista de posições
  let ys = null;
  if (boxes && boxes.length) { const used = new Set(); ys = lines.map(l => { const k = boxes.findIndex((b, j) => !used.has(j) && b.t === l); if (k < 0) return null; used.add(k); return boxes[k]; }); }
  // "-R" numa linha e "$ 30,00" na de baixo: junta
  for (let i = 0; i < lines.length - 1; i++) if (/^[-+–]?\s*R$/.test(lines[i]) && /\$\s*\d/.test(lines[i + 1])) {
    lines[i + 1] = lines[i + 1].replace(/\$\s*(?=\d)/, (/^[-–]/.test(lines[i]) ? '-' : /^\+/.test(lines[i]) ? '+' : '') + 'R$ '); lines.splice(i, 1); if (ys) ys.splice(i, 1);
  }
  const s = lines.join(' ');
  if (!RECEIPT.test(s) && lines.filter(l => MONEY.test(l)).length >= 2) {
    let L = lines.some(isHead) ? parseHeaderList(lines, ctx) : parseList(lines, ctx);
    if (L.items.length < 2) { const Z = zipColumns(lines, ctx); if (Z && Z.items.length > L.items.length) L = Z; }
    if (L.items.length >= 2 && L.items.filter(x => !x.desc).length * 2 >= L.items.length) L.miss = fillNames(lines, L.items, ys);
    fixDays(L.items, ctx.today);
    for (const x of L.items) if (x.px) { if (!/parcela/i.test(x.desc)) x.desc = (x.desc ? x.desc + ' - ' : '') + `Parcela 1/${x.px}`; delete x.px; }
    if (L.items.length >= 2) return { kind: 'lista', items: L.items, cut: L.cut, paid: L.paid, miss: L.miss || [], acct: guessAcct(s, ctx.accounts || [], 'out') };
  }
  const out = { kind: RECEIPT.test(s) ? 'nota' : 'aviso', type: 'out', amount: null, date: null, desc: '', cat: null, acct: null, inst: 1 };

  if (out.kind === 'nota') {
    // nota fiscal: total da compra e nome da loja (primeira linha "de texto" antes do CNPJ)
    const pri = [/VALOR\s*A\s*PAGAR/i, /VALOR\s*(?:TOTAL|PAGO)/i, /^TOTAL\b(?!.*ITE)/i, /\bTOTAL\b(?!.*ITE)(?!.*TRIB)(?!.*DESC)/i];
    for (const re of pri) {
      const i = lines.findIndex(l => re.test(l));
      if (i < 0) continue;
      const nums = [...(lines[i] + ' ' + (lines[i + 1] || '')).matchAll(NUM_G)].map(m => val(m[1])).filter(v => v > 0);
      const here = [...lines[i].matchAll(NUM_G)].map(m => val(m[1])).filter(v => v > 0);
      const v = here.length ? here[here.length - 1] : nums[0];
      if (v) { out.amount = v; break; }
    }
    const ci = lines.findIndex(l => /CNPJ/i.test(l));
    const head = (ci > 0 ? lines.slice(0, ci) : lines.slice(0, 4));
    const name = head.find(l => (l.match(/[a-zà-ú]/gi) || []).length >= 4 && !/DOCUMENTO|CUPOM|NFC|CONSUMIDOR|ELETR/i.test(l));
    out.desc = cleanDesc(name);
    out.date = findDate(s, ctx.today);
    out.cat = catFromText(out.desc) || 'Mercado';
  } else {
    const n = norm(s);
    if (/voce recebeu|recebeu um pix|pix recebido|transferencia recebida|recebimento|caiu na (sua )?conta|deposito recebido/.test(n)) out.type = 'in';
    const am = s.match(MONEY) || s.match(/(\d{1,3}(?:\.\d{3})*,\d{2})/);
    if (am) out.amount = Math.abs(val(am[1]));
    // loja/pessoa: geralmente logo depois do valor ("R$ 25,90 em PADARIA X") ou depois de "em/a/para"
    const pats = [
      /compra(?:\s+de\s+R\s?[$S§5]\s?[\d.,\s]+)?\s+(?:aprovada|realizada|efetuada|autorizada)?\s*(?:no\s+cr[eé]dito\s+|no\s+d[eé]bito\s+)?(?:em|no|na)\s+(.+)/i,
      new RegExp(MONEY.source + String.raw`\s*(?:,\s*)?(?:aprovad[ao]\s+)?(?:em|no|na|a|ao|para|com|de)\s+(.+)`, 'i'),
      /(?:pagou|pagamento|enviado|enviou|transferiu|recebeu)[^\n]*?\s(?:a|ao|para|de|em)\s+(.+)/i,
      /(?:estabelecimento|loja|local|favorecido|destinat[aá]rio|recebedor|pagador)\s*:?\s+(.+)/i,
      /final\s*\d{4}\s*[-–:]\s*(.+)/i,
    ];
    const BAD = /^(o|a|os|as|seu|sua|um|uma|valor|cr[eé]dito|d[eé]bito|cart[aã]o|conta|visa|master|mastercard|elo|hipercard|amex)\b|•|\*{3}|\bfinal\b|\bvisa\b|\bmaster/i;
    for (const re of pats) {
      const m = s.match(re);
      const d = m && cleanDesc(m[m.length - 1]);
      if (d && !BAD.test(d) && !GENERIC.test(d)) { out.desc = d; break; }
    }
    if (!out.desc) {
      // estilo carteira digital: nome da loja numa linha, valor na linha de baixo
      const i = lines.findIndex(l => MONEY.test(l));
      const cand = (i > 0 ? lines.slice(0, i).reverse() : lines).find(l => (l.match(/[a-zà-ú]/gi) || []).length >= 3 && !GENERIC.test(l) && !MONEY.test(l) && !/\d{1,2}:\d{2}/.test(l));
      out.desc = cleanDesc(cand);
    }
    const p = n.match(/\b(\d{1,2})\s?x\b|em (\d{1,2}) parcelas/);
    if (p) { const k = +(p[1] || p[2]); if (k > 1 && k <= 24) out.inst = k; }
    out.date = findDate(s, ctx.today) || ctx.today;
    out.cat = out.type === 'out' ? catFromText(out.desc) : null;
  }
  if (out.amount != null) out.amount = r2(out.amount);
  out.acct = guessAcct(s, ctx.accounts || [], out.type);
  return out;
}
