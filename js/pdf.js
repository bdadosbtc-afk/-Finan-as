// Leitura de faturas em PDF, feita inteiramente no navegador (pdf.js local em /vendor).
import { parseVal, pad, r2, addMonths, dayIn } from './calc.js';

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;

function loadScript(src) {
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => no(new Error('load'));
    document.head.appendChild(s);
  });
}
let ready;
function lib() {
  // Carregar o worker antes faz o pdf.js rodar na própria página (sem Worker separado).
  return ready || (ready = loadScript(BASE + 'pdf.worker.min.js')
    .then(() => loadScript(BASE + 'pdf.min.js'))
    .then(() => { const L = window.pdfjsLib; L.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.js'; return L; })
    .catch(e => { ready = null; throw e; }));
}

// Texto do PDF em linhas, respeitando faturas com duas colunas.
export async function pdfLines(buf, password) {
  const L = await lib();
  let data = new Uint8Array(buf.slice(0));
  // alguns celulares salvam o arquivo com lixo antes do PDF: começa do "%PDF"
  if (!(data[0] === 37 && data[1] === 80)) { for (let i = 0; i < data.length - 4; i++) if (data[i] === 37 && data[i + 1] === 80 && data[i + 2] === 68 && data[i + 3] === 70) { data = data.slice(i); break; } }
  const doc = await L.getDocument({ data, password, isEvalSupported: false }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const W = pg.getViewport({ scale: 1 }).width;
    const tc = await pg.getTextContent();
    const dx = tc.items.filter(it => /^DATA$/i.test(it.str.replace(/\s/g, ''))).map(it => it.transform[4]);
    const B = dx.length && Math.max(...dx) - Math.min(...dx) > W / 4 ? Math.max(...dx) - 5 : Infinity;
    const cols = [[], []];
    for (const it of tc.items) {
      if (!it.str) continue;
      cols[it.transform[4] < B ? 0 : 1].push({ x: it.transform[4], y: it.transform[5], w: it.width || 0, s: it.str });
    }
    for (const c of cols) {
      c.sort((a, b) => b.y - a.y || a.x - b.x);
      let ln = null;
      for (const it of c) {
        if (!ln || Math.abs(ln.y - it.y) > 2) { if (ln) out.push(ln); ln = { y: it.y, items: [] }; }
        ln.items.push(it);
      }
      if (ln) out.push(ln);
    }
  }
  const texts = [], raw = [];
  for (const l of out) {
    l.items.sort((a, b) => a.x - b.x);
    let s = '', end = -1e9;
    const parts = [];
    for (const it of l.items) {
      if (s && it.x - end > 1.2 && !/\s$/.test(s)) s += ' ';
      s += it.s;
      // partes = blocos de texto separados por espaço largo (colunas)
      end = it.x + it.w;
      if (!it.s.trim()) continue;
      const pl = parts[parts.length - 1];
      if (pl && it.x - pl.r < 4) { pl.s += (it.x - pl.r > 1.2 && !/\s$/.test(pl.s) ? ' ' : '') + it.s; pl.r = it.x + it.w; }
      else parts.push({ x: it.x, r: it.x + it.w, s: it.s });
      end = it.x + it.w;
    }
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    for (const p of parts) p.s = p.s.replace(/\s+/g, ' ').trim();
    texts.push(s); raw.push(parts.filter(p => p.s));
  }
  texts.raw = raw;
  return texts;
}

const clean = s => s.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
const yearFor = (mm, cY, cM) => (mm > cM ? cY - 1 : cY);

// Faturas antigas do Itaú trazem espaços no meio das palavras e números ("594 ,00", "08/ 07").
const ns = s => s.replace(/[ \t]/g, '');
function itauLine(l, parts) {
  if (parts && parts.length >= 3) {
    const d = ns(parts[0].s), k = parts.findIndex((p, i) => i >= 2 && /^-?[\d.]+,\d{2}$/.test(ns(p.s)));
    if (/^\d{2}\/\d{2}$/.test(d) && k > 0) l = d + ' ' + parts.slice(1, k).map(p => p.s).join(' ') + ' ' + ns(parts[k].s);
  }
  return l.replace(/\s(\d)\s?(\d)\s?\/\s?(\d)\s?(\d)(\s+-?[\d.]+,\d{2})$/, ' $1$2/$3$4$5');
}

export function parseItau(lines) {
  const txt = lines.join('\n'), tns = ns(txt);
  const m = txt.match(/Emiss[aã]o:\s*(\d{2})\/(\d{2})\/(\d{4})/) || txt.match(/Postagem:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const v = txt.match(/Vencimento:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m || !v) return null;
  const cY = +m[3], cM = +m[2], close = `${m[3]}-${m[2]}-${m[1]}`, due = `${v[3]}-${v[2]}-${v[1]}`;
  const tm = tns.match(/Totaldoslan[cç]amentosatuais([\d.]+,\d{2})/i);
  const card = (tns.match(/Cart[aã]o\d{4}\.X{4}\.X{4}\.(\d{4})/) || [])[1] || '';
  let md = null, last = null;
  const items = [];
  for (let li = 0; li < lines.length; li++) {
    const l = itauLine(lines[li], lines.raw && lines.raw[li]), h = ns(l);
    if (/^Lan[cç]amentos:comprasesaques/i.test(h)) { md = 'buy'; last = null; continue; }
    if (/^Lan[cç]amentos:produtoseservi[cç]os/i.test(h)) { md = 'svc'; last = null; continue; }
    if (/^(Pagamentosefetuados|Comprasparceladas|Lan[cç]amentosnocart|Lan[cç]amentosprodutos|Totald|Limitesdecr|Encargos|Pr[oó]ximafatura)/i.test(h)) { md = null; last = null; continue; }
    if (!md) continue;
    const r = l.match(/^(\d{2})\/(\d{2})\s+(.+?)\s+(-?[\d.]+,\d{2})$/);
    if (r) {
      let orig = r[3].trim(), inst = null;
      const pdate = yearFor(+r[2], cY, cM) + '-' + r[2] + '-' + r[1];
      const p = orig.match(/\s(\d{2})\/(\d{2})$/);
      if (p) { inst = [+p[1], +p[2]]; orig = orig.slice(0, p.index).trim(); }
      const val = parseVal(r[4]);
      last = { pdate, date: inst && inst[0] > 1 ? close : pdate, orig, desc: (val < 0 ? 'Estorno: ' : '') + clean(orig), amount: val, inst, info: '', md };
      items.push(last);
      continue;
    }
    if (last && !last.info) {
      last.info = l;
      const j = md === 'svc' && l.match(/Principal \(R\$\s*([\d.]+,\d{2})\)\s*\+\s*Juros \(R\$\s*([\d.]+,\d{2})\)/i);
      if (j) {
        const pr = parseVal(j[1]), ju = parseVal(j[2]);
        if (Math.abs(pr + ju - last.amount) < 0.02) {
          last.amount = pr;
          items.push({ pdate: last.pdate, date: last.date, orig: 'JUROS ' + last.orig, desc: 'Juros: ' + last.desc, amount: ju, inst: null, info: '', md, juros: true });
        }
      }
    }
  }
  // Pagou mais que a fatura anterior: a diferença é adiantamento desta fatura.
  const ant = tns.match(/Totaldafaturaanterior([\d.]+,\d{2})/i), pg = tns.match(/Totaldospagamentos-?([\d.]+,\d{2})/i);
  let prepaid = null;
  if (ant && pg) {
    const v = r2(parseVal(pg[1]) - parseVal(ant[1]));
    const ds = [...tns.matchAll(/(\d{2})\/(\d{2})Pagamento/gi)].pop();
    if (v > 0.01) prepaid = { amount: v, date: ds ? yearFor(+ds[2], cY, cM) + '-' + ds[2] + '-' + ds[1] : close };
  }
  const pay = tns.match(/Totaldestafatura([\d.]+,\d{2})/i);
  return { bank: 'Itaú', card, close, due, total: tm ? parseVal(tm[1]) : null, toPay: pay ? parseVal(pay[1]) : null, prepaid, items };
}

const MON = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };

export function parseNubank(lines) {
  const txt = lines.join('\n');
  if (!/Nu Pagamentos|Nubank/i.test(txt)) return null;
  const m = txt.match(/FATURA (\d{2}) ([A-Z]{3}) (\d{4}) EMISS[AÃ]O E ENVIO (\d{2}) ([A-Z]{3}) (\d{4})/);
  if (!m || !MON[m[2]] || !MON[m[5]]) return null;
  const due = m[3] + '-' + pad(MON[m[2]]) + '-' + m[1];
  const cY = +m[6], cM = MON[m[5]], close = m[6] + '-' + pad(cM) + '-' + m[4];
  let md = false, sub = 0, hasSub = false, card = '';
  const items = [];
  for (const l of lines) {
    if (/^TRANSA[CÇ][OÕ]ES DE/i.test(l)) { md = true; continue; }
    if (/^Pagamentos( [−-]?R\$ ?[\d.,]+)?$/i.test(l)) { md = false; continue; }
    if (/ Pagamento em \d{2} [A-Z]{3}/i.test(l)) continue;
    if (!md) continue;
    const r = l.match(/^(\d{2}) ([A-Z]{3}) (?:•+ ?(\d{4}) )?(.+?) ([−-])?R\$ ([\d.]+,\d{2})$/);
    if (r && MON[r[2]]) {
      const mm = MON[r[2]];
      if (r[3]) card = r[3];
      const pdate = yearFor(mm, cY, cM) + '-' + pad(mm) + '-' + r[1];
      let orig = r[4].trim(), inst = null;
      const p = orig.match(/\s*-\s*Parcela (\d+)\/(\d+)$/i);
      if (p) { inst = [+p[1], +p[2]]; orig = orig.slice(0, p.index).trim(); }
      const neg = !!r[5], val = parseVal(r[6]);
      const est = orig.match(/^Estorno de "(.*)"$/i);
      items.push({ pdate, date: inst && inst[0] > 1 ? close : pdate, orig, desc: est ? 'Estorno: ' + clean(est[1]) : clean(orig), amount: neg ? -val : val, inst, info: '', md: 'buy', estOf: est ? est[1] : null });
      continue;
    }
    const h = l.match(/^([A-Za-zÀ-ú .]+) R\$ ([\d.]+,\d{2})$/);
    if (h) { sub += parseVal(h[2]); hasSub = true; }
  }
  // Estorno de compra parcelada: a compra foi cancelada, então não haverá próximas parcelas.
  for (const e of items.filter(i => i.estOf)) {
    const c = items.find(i => i.inst && i.orig === e.estOf && Math.abs(i.amount + e.amount) < 0.02);
    if (c) c.cancelled = true;
  }
  // Pagou mais que a fatura anterior: a diferença é adiantamento desta fatura.
  const ant = txt.match(/Fatura anterior\s*R\$ ?([\d.]+,\d{2})/i), pg = txt.match(/Pagamento recebido\s*[−-]?R\$ ?([\d.]+,\d{2})/i);
  let prepaid = null;
  if (ant && pg) {
    const v = r2(parseVal(pg[1]) - parseVal(ant[1]));
    const ds = [...txt.matchAll(/Pagamento em (\d{2}) ([A-Z]{3})/g)].pop();
    if (v > 0.01) prepaid = { amount: v, date: ds && MON[ds[2]] ? yearFor(MON[ds[2]], cY, cM) + '-' + pad(MON[ds[2]]) + '-' + ds[1] : close };
  }
  const pay = txt.match(/Total a pagar\s*R\$ ?([\d.]+,\d{2})/i);
  return { bank: 'Nubank', card, close, due, total: hasSub ? r2(sub) : null, toPay: pay ? parseVal(pay[1]) : null, prepaid, items };
}

// Extrato Alelo (vale-alimentação/refeição). Cada mês começa com "Período: <Mês> <ano>".
const MESES = { janeiro: 1, fevereiro: 2, 'março': 3, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const TRANS = /(COMPRA\b|DISPONIBILIZA|ESTORNO|CANCELAMENTO|TRANSFER|RECARGA|CARGA\b|SAQUE|PAGAMENTO|TARIFA|AJUSTE)/i;
const CONT = /(ALIMENTA|REFEI|DE CR[ÉE]DITO|COMPRA\/|^- |\s- )/i;
export function parseAlelo(lines) {
  const txt = lines.join('\n');
  if (!/EXTRATO ALELO/i.test(txt) && !(/alelo/i.test(txt) && /Per[ií]odo:/i.test(txt))) return null;
  const card = (txt.match(/Cart[aã]o:?\s*(\d{4})/) || [])[1] || '';
  let pY = null, pM = null, last = null;
  const items = [];
  for (const l of lines) {
    const p = l.match(/Per[ií]odo:\s*([A-Za-zçÇ]+)\s+(\d{4})/i);
    if (p && MESES[p[1].toLowerCase()]) { pM = MESES[p[1].toLowerCase()]; pY = +p[2]; last = null; continue; }
    if (!pY) continue;
    const r = l.match(/^(\d{2})\/(\d{2})\s+(.*?)\s*(D[ÉE]BITO|CR[ÉE]DITO)\s+R\$\s*([\d.]+,\d{2})$/i);
    if (r) {
      const mm = +r[2], y = mm > pM + 1 ? pY - 1 : (pM === 12 && mm === 1 ? pY + 1 : pY);
      const mid = r[3], k = mid.search(TRANS);
      const est = (k >= 0 ? mid.slice(0, k) : mid).trim(), tr = (k >= 0 ? mid.slice(k) : '').trim();
      const credit = /CR/i.test(r[4]), val = parseVal(r[5]);
      const date = y + '-' + r[2] + '-' + r[1];
      last = { pdate: date, date, orig: est || tr, est, tr, amount: credit ? -val : val, inst: null, info: '', md: 'buy', def: 'Restaurantes' };
      if (credit && /DISPONIBILIZA|RECARGA|CARGA/i.test(tr)) { last.choice = 'i:Benefício'; last.desc = 'Recarga Alelo'; last.orig = 'RECARGA ALELO'; }
      else if (credit) { last.refund = true; last.desc = 'Estorno Alelo'; last.orig = 'ESTORNO ALELO'; }
      else last.desc = clean(est || tr);
      items.push(last);
      continue;
    }
    // continuação do nome do estabelecimento (antes do texto da coluna Transação)
    if (last && !last.more && last.est) {
      last.more = true;
      const k = l.search(CONT), extra = (k >= 0 ? l.slice(0, k) : l).trim();
      if (extra && !/^(Data|Estabelecimento|MATHEUS|Final)/i.test(extra) && extra.length < 30) { last.orig = (last.est + ' ' + extra).trim(); last.desc = clean(last.orig); }
    } else if (last) last.more = true;
  }
  // Estorno: procura a compra de mesmo valor (mesmo dia ou antes) para dar nome e categoria.
  for (const e of items.filter(i => i.refund)) {
    const c = items.filter(i => !i.refund && !i.choice && Math.abs(i.amount + e.amount) < 0.005 && i.date <= e.date).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (c) { e.desc = 'Estorno: ' + c.desc; e.orig = 'ESTORNO ' + c.orig; e.estOf = c.orig; }
  }
  if (!items.length) return null;
  const ds = items.map(i => i.date).sort();
  return { bank: 'Alelo', acctType: 'voucher', statement: true, card, close: null, due: null, from: ds[0], to: ds[ds.length - 1], total: null, items };
}

// Extrato de conta corrente Itaú (colunas: Data, Lançamentos, Descrição, Valor, Saldo).
const AMT = /^-?[\d.]+,\d{2}$/;
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
export function parseItauConta(lines) {
  const txt = lines.join('\n'), raw = lines.raw;
  if (!raw || !/Extrato conta corrente/i.test(txt) || !/ag[eê]ncia/i.test(txt)) return null;
  const name = norm((lines[0] || '').replace(/CPF.*$/, '')).trim();
  const nameKey = name.split(' ').slice(0, 3).join(' ');
  let col = null, last = null;
  const items = [];
  const add = (it, parts) => {
    for (const p of parts) {
      if (AMT.test(p.s)) continue;
      if (p.x >= col.L - 2 && p.x < col.D - 2) it.lanc = (it.lanc + ' ' + p.s).trim();
      else if (p.x >= col.D - 2 && p.x < col.V - 40) it.who = (it.who + ' ' + p.s).trim();
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], parts = raw[i];
    if (/^Posi[cç][aã]o consolidada/i.test(l)) break;
    if (/^Data Lan[cç]amentos/i.test(l)) {
      const f = re => (parts.find(p => re.test(p.s)) || {}).x;
      col = { L: f(/^Lan/), D: f(/^Descri/), V: f(/^Valor/), S: f(/^Saldo/) };
      if (!col.L || !col.D || !col.S) col = null;
      last = null; continue;
    }
    if (!col) continue;
    const d = parts[0] && parts[0].s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (d) {
      const amts = parts.filter(p => AMT.test(p.s) && p.r < col.S + 5);
      if (!amts.length) { last = null; continue; } // linha só de saldo
      last = { pdate: `${d[3]}-${d[2]}-${d[1]}`, lanc: '', who: '', v: parseVal(amts[0].s) };
      last.date = last.pdate;
      add(last, parts.slice(1));
      items.push(last);
    } else if (last) add(last, parts);
  }
  if (!items.length) return null;
  // Valor igual que entra em mais de um mês, vindo do seu nome = provável salário (portabilidade).
  const ownIn = {};
  const own = it => nameKey && norm(it.who).startsWith(nameKey);
  for (const it of items) if (it.v > 0 && own(it) && /TED/i.test(it.lanc)) (ownIn[it.v.toFixed(2)] = ownIn[it.v.toFixed(2)] || new Set()).add(it.date.slice(0, 7));
  const out = items.map(it => {
    const L = norm(it.lanc), W = norm(it.who);
    const r = { pdate: it.pdate, date: it.date, amount: -it.v, inst: null, info: '', md: 'bank', bank: true, def: 'Outros' };
    r.orig = (it.who + ' ' + it.lanc).trim() || it.lanc;
    const cap = s => s.charAt(0) + s.slice(1).toLowerCase();
    r.desc = clean(it.lanc ? cap(it.lanc) + (it.who && !/NOME_CLIENTE/.test(it.who) ? ': ' + it.who : '') : it.who);
    if (/PAGAMENTO DE FATURA/.test(L) || (/BOLETO/.test(L) && /ITAU|NUBANK|NU PAGAMENTOS|BANCO INTER|MERCADO ?PAGO/.test(W))) r.choice = 'x:Pagamento de cartão';
    else if (own(it) && /PIX|TED|TRANSF|DOC/.test(L)) { const sal = it.v > 0 && /TED/.test(L) && ownIn[it.v.toFixed(2)].size > 1; r.choice = sal ? 'i:Salário' : 'x:Entre minhas contas'; if (sal) r.fixed = true; }
    else if (/RENDIMENTO/.test(L)) r.choice = 'i:Investimentos';
    else if (it.v > 0) r.choice = 'i:Outros';
    else if (/JUROS|IOF|IMPOSTO|TARIFA|ENCARGO/.test(L + ' ' + W)) r.choice = 'c:Juros, taxas e impostos';
    else if (/FINANC/.test(L + ' ' + W)) { r.def = /VEIC/.test(W) ? 'Financiamento do veículo' : 'Outros'; r.fixed = true; }
    else if (/SAQUE/.test(L)) r.desc = 'Saque';
    return r;
  });
  const sal = txt.match(/Saldo em conta\s*R\$\s*(-?[\d.]+,\d{2})/i), em = txt.match(/Emitido em:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const ds = out.map(i => i.date).sort();
  return { bank: 'Itaú', acctType: 'bank', statement: true, close: null, due: null, from: ds[0], to: ds[ds.length - 1], total: null,
    balance: sal ? { value: parseVal(sal[1]), date: em ? `${em[3]}-${em[2]}-${em[1]}` : ds[ds.length - 1] } : null, items: out };
}

// Extrato da conta Nubank: dias com blocos "Total de entradas" / "Total de saídas".
export function parseNubankConta(lines) {
  const txt = lines.join('\n'), raw = lines.raw;
  if (!raw || !/Movimenta[cç][oõ]es/.test(txt) || !/VALORES EM R\$/i.test(txt) || !/Saldo final do per[ií]odo/i.test(txt)) return null;
  const name = norm(lines[0] || '').trim(), nameKey = name.split(' ').slice(0, 3).join(' ');
  let on = false, date = null, sign = 0, last = null;
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = raw[i], l = lines[i];
    if (/^Movimenta[cç][oõ]es$/i.test(l)) { on = true; continue; }
    if (!on) continue;
    if (/^O saldo l[ií]quido corresponde/i.test(l)) break;
    let ps = parts;
    const d = ps[0] && ps[0].s.match(/^(\d{2}) ([A-Z]{3}) (\d{4})$/);
    if (d && MON[d[2]]) { date = d[3] + '-' + pad(MON[d[2]]) + '-' + d[1]; ps = ps.slice(1); last = null; }
    if (!ps.length) continue;
    if (/^Total de entradas/i.test(ps[0].s)) { sign = -1; last = null; continue; }
    if (/^Total de sa[ií]das/i.test(ps[0].s)) { sign = 1; last = null; continue; }
    const amt = ps.length >= 2 && AMT.test(ps[ps.length - 1].s.replace(/^[+-] ?/, '')) ? ps[ps.length - 1] : null;
    if (amt && date && sign && ps[0].x < 200) {
      last = { date, pdate: date, kind: ps[0].s, who: ps.slice(1, -1).map(p => p.s).join(' '), v: parseVal(amt.s) * sign };
      items.push(last); continue;
    }
    // continuação da descrição (só texto na coluna do meio)
    if (last && ps.every(p => p.x > 200 && p.x < 460)) last.who = (last.who + ' ' + ps.map(p => p.s).join(' ')).trim();
    else last = null;
  }
  if (!items.length) return null;
  const out = items.map(it => {
    const who = clean(it.who.split(/ - (?:•|\d{2}\.\d{3}|\d{3}\.)/)[0].replace(/\(Transfer[êe]ncia (enviada|recebida)\)/i, '')).replace(/\s*-\s*$/, '');
    const K = norm(it.kind), W = norm(it.who), own = nameKey && norm(who).startsWith(nameKey);
    const r = { pdate: it.date, date: it.date, amount: it.v, inst: null, info: '', md: 'bank', bank: true, def: 'Outros' };
    r.orig = who || it.kind;
    r.desc = clean(it.kind + (who ? ': ' + who : ''));
    if (/PAGAMENTO DE FATURA/.test(K) || (it.v > 0 && /MERCADO PAGO INSTITUICAO|NU PAGAMENTOS S\.?A|BANCO INTER S\.?A/.test(W) && /PIX|BOLETO/.test(K))) r.choice = 'x:Pagamento de cartão';
    else if (own && /TRANSFER|PIX|TED/.test(K)) r.choice = 'x:Entre minhas contas';
    else if (/RENDIMENTO/.test(K)) r.choice = 'i:Investimentos';
    else if (it.v < 0) r.choice = 'i:Outros';
    return r;
  });
  const per = txt.match(/(\d{2}) DE ([A-ZÇ]+) DE (\d{4}) a (\d{2}) DE ([A-ZÇ]+) DE (\d{4})/i);
  const fim = per && MESES[per[5].toLowerCase()] ? `${per[6]}-${pad(MESES[per[5].toLowerCase()])}-${per[4]}` : null;
  const sal = txt.match(/Saldo final do per[ií]odo\s+(-?[\d.]+,\d{2})/i);
  const ti = txt.match(/Total de entradas\s+\+?([\d.]+,\d{2})/i), to = txt.match(/Total de sa[ií]das\s+-?([\d.]+,\d{2})/i);
  const check = ti && to ? { in: parseVal(ti[1]), out: parseVal(to[1]) } : null;
  const ds = out.map(i => i.date).sort();
  return { bank: 'Nubank', acctType: 'bank', statement: true, close: null, due: null, from: ds[0], to: ds[ds.length - 1], total: null,
    balance: sal ? { value: parseVal(sal[1]), date: fim || ds[ds.length - 1] } : null, check, items: out };
}

// Demonstrativo de parcelas de financiamento (Itaú veículos).
export function parseFinanc(lines) {
  const txt = lines.join('\n');
  if (!/Demonstrativo de Parcelas/i.test(txt) || !/Financiamento/i.test(txt)) return null;
  const g = re => (txt.match(re) || [])[1];
  const contrato = g(/contrato\s+(\d+)/i) || '';
  const total = +g(/Total de Parcelas:\s*(\d+)/i), paid = +g(/Parcelas Pagas:\s*(\d+)/i);
  const pct = re => { const v = g(re); return v ? parseFloat(v.replace(',', '.')) : null; };
  const saldoM = txt.match(/saldo em aberto em (\d{2})\/(\d{2})\/(\d{4}).*?R\$\s*([\d.]+,\d{2})/i);
  const NUM = /[\d.]+,\d{2}/g;
  const rows = [];
  let on = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^SALDO EM ABERTO/i.test(l)) { on = true; continue; }
    if (!on) continue;
    if (/^Resumo/i.test(l)) break;
    const r = l.match(/^(\d{1,3})\s+(\d{2})\/(\d{2})\/(\d{2})\s+\d{2}\/\d{2}\/\d{2}\s/);
    if (!r) continue;
    const n1 = (l.slice(r[0].length).match(NUM) || []).map(parseVal);
    const n2 = ((lines[i + 1] || '').match(NUM) || []).map(parseVal);
    if (n1.length < 3) continue;
    const parc = r2(n1[0] + n1[1]);
    const k = n2.findIndex(v => Math.abs(v - parc) < 0.02);
    if (k >= 0) n2.splice(k, 1);
    const rest = n1.slice(3).concat(n2);
    rows.push({ n: +r[1], due: '20' + r[4] + '-' + r[3] + '-' + r[2], parc, amort: n1[0], juros: n1[1], vp: rest[0] ?? null });
  }
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  return {
    loan: true, bank: 'Itaú', name: 'Financiamento do veículo', contrato, total, paid, parcela: rows[0].parc,
    rateM: pct(/Contratual Mensal[^\d]*([\d.,]+)%/i), rateA: pct(/Contratual Anual[^\d]*([\d.,]+)%/i), rateEff: pct(/Anual efetiva[^\d]*([\d.,]+)%/i),
    saldo: saldoM ? parseVal(saldoM[4]) : r2(rows.reduce((x, r) => x + (r.vp || 0), 0)),
    date: saldoM ? `${saldoM[3]}-${saldoM[2]}-${saldoM[1]}` : null, end: last.due, dueDay: +rows[0].due.slice(8, 10),
    rows: rows.map(r => ({ n: r.n, due: r.due, vp: r.vp })), items: [],
  };
}

// Fatura do cartão Inter.
const MES3 = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
export function parseInter(lines) {
  const txt = lines.join('\n');
  if (!/Despesas da fatura/i.test(txt) || !/bancointer|inter\.co|Super App/i.test(txt)) return null;
  const v = txt.match(/\d{4}\*{4}(\d{4})\s+(\d{2})\/(\d{2})\/(\d{4})/);
  if (!v) return null;
  const due = `${v[4]}-${v[3]}-${v[2]}`;
  const nc = txt.match(/Data de corte:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const close = nc ? dayIn(addMonths(`${nc[3]}-${nc[2]}`, -1), +nc[1]) : dayIn(due.slice(0, 7), Math.max(1, +due.slice(8) - 7));
  const money = s => { const m = String(s).replace(/\s/g, '').match(/(\+|-)?R\$([\d.]+,\d{2})/); return m ? (m[1] === '+' ? -1 : 1) * parseVal(m[2]) : null; };
  const items = [];
  let on = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^Despesas da fatura/i.test(l)) { on = true; continue; }
    if (/^Pr[oó]xima fatura/i.test(l)) on = false;
    if (!on) continue;
    const m = l.match(/^(\d{1,2}) de ([a-zç]{3})\.? (\d{4}) (.+) (\+ ?)?R\$ ?([\d.]+,\d{2})$/i);
    if (!m || !MES3[m[2].toLowerCase()]) continue;
    const parts = lines.raw && lines.raw[i];
    let orig = parts && parts.length >= 3 ? parts[1].s : m[4].replace(/\s+-$/, '');
    if (/^PAGAMENTO DE FATURA/i.test(orig)) continue;
    const pdate = `${m[3]}-${pad(MES3[m[2].toLowerCase()])}-${pad(+m[1])}`;
    let inst = null;
    const p = orig.match(/\s*\(Parcela (\d+) de (\d+)\)/i);
    if (p) { inst = [+p[1], +p[2]]; orig = orig.slice(0, p.index).trim(); }
    const val = (m[5] ? -1 : 1) * parseVal(m[6]);
    items.push({ pdate, date: inst && inst[0] > 1 ? close : pdate, orig, desc: (val < 0 ? 'Estorno: ' : '') + clean(orig), amount: val, inst, info: '', md: 'buy' });
  }
  const tot = txt.match(/Despesas do m[eê]s\s*(R\$\s*[\d.]+,\s*\d{2})/i), ant = txt.match(/Valor antecipado\s*(R\$\s*[\d.]+,\s*\d{2})/i), pay = txt.match(/Fatura atual\s*(R\$\s*[\d.]+,\s*\d{2})/i);
  const pre = ant ? money(ant[1]) : 0;
  const card = (txt.match(/CART[AÃ]O \d{4}\*{4}(\d{4})/) || [])[1] || v[1];
  return { bank: 'Inter', card, close, due, total: tot ? money(tot[1]) : null, toPay: pay ? money(pay[1]) : null, prepaid: pre > 0 ? { amount: pre, date: close } : null, items };
}

// Fatura do cartão Mercado Pago.
export function parseMercadoPago(lines) {
  const txt = lines.join('\n');
  if (!/Mercado Pago/i.test(txt) || !/Movimenta[cç][oõ]es na fatura/i.test(txt)) return null;
  const v = txt.match(/Vencimento:\s*(\d{2})\/(\d{2})\/(\d{4})/), c = txt.match(/Fechamento da fatura\s*(\d{2})\/(\d{2})\/(\d{4})/);
  if (!v || !c) return null;
  const due = `${v[3]}-${v[2]}-${v[1]}`, close = `${c[3]}-${c[2]}-${c[1]}`, cY = +c[3], cM = +c[2];
  const items = [];
  let md = null;
  for (const l of lines) {
    if (/^Movimenta[cç][oõ]es na fatura/i.test(l)) { md = 'cred'; continue; }
    if (/^Cart[aã]o .*\[\**\d{4}\]/i.test(l)) { md = 'buy'; continue; }
    if (/^Total\b/i.test(l)) { md = null; continue; }
    if (!md) continue;
    const m = l.match(/^(\d{2})\/(\d{2})\s+(.+?)\s+R\$\s*(-?[\d.]+,\d{2})$/);
    if (!m) continue;
    let orig = m[3].trim(), inst = null;
    const p = orig.match(/\s+Parcela (\d+) de (\d+)$/i);
    if (p) { inst = [+p[1], +p[2]]; orig = orig.slice(0, p.index).trim(); }
    const pdate = yearFor(+m[2], cY, cM) + '-' + m[2] + '-' + m[1];
    let val = parseVal(m[4]), estOf = null;
    if (md === 'cred') {
      if (/^Pagamento/i.test(orig)) continue;
      val = -Math.abs(val);
      const e = orig.match(/^(?:Reembolso|Estorno|Devolu[cç][aã]o|Cr[eé]dito)\s+(?:de\s+)?(.+)$/i);
      estOf = e ? e[1].trim() : orig;
    }
    // parcela de compra feita dentro deste ciclo (adiantada) fica na data da compra
    const old = pdate <= dayIn(addMonths(close.slice(0, 7), -1), +close.slice(8));
    items.push({ pdate, date: inst && inst[0] > 1 && old ? close : pdate, orig, desc: (val < 0 ? 'Estorno: ' + clean(estOf || orig) : clean(orig)), amount: val, inst, info: '', md: 'buy', estOf });
  }
  const tot = txt.match(/Consumos de [\d/]+ a [\d/]+\s*R\$\s*([\d.]+,\d{2})/i), pay = (lines.find(l => /^R\$\s*[\d.]+,\d{2}$/.test(l)) || '').match(/([\d.]+,\d{2})/);
  const card = (txt.match(/\[\**(\d{4})\]/) || [])[1] || '';
  const cred = items.filter(i => i.amount < 0).reduce((x, i) => x + i.amount, 0);
  return { bank: 'Mercado Pago', card, close, due, total: tot ? r2(parseVal(tot[1]) + cred) : null, toPay: pay ? parseVal(pay[1]) : null, prepaid: null, items };
}

export const PARSERS = [parseInter, parseMercadoPago, parseFinanc, parseNubankConta, parseNubank, parseItauConta, parseItau, parseAlelo];

export function parseAny(lines) {
  for (const P of PARSERS) { const r = P(lines); if (r && (r.items.length || r.loan)) return r; }
  return null;
}

// Sugestão de categoria / tipo.
const KW = [
  [/RECARGAPAY|BANCO ?INTER|PICPAY|\bPIX\b/i, 'Pix no cartão'],
  [/COMBUST|POSTO|SHELL|IPIRANGA|PETROBRAS|CASCOL|GASOLIN|ETANOL|AUTO ?POSTO/i, 'Combustível'],
  [/FINANC.{0,30}VEIC|VEIC.{0,30}FINANC/i, 'Financiamento do veículo'],
  [/DETRAN|IPVA|LICENCIAMENTO|SEGURO ?AUTO|PORTO ?SEGURO|AZUL ?SEGURO|MULTA/i, 'Documentos e seguro'],
  [/AUTOCENTER|AUTO ?CENTER|AUTO ?PECAS|PNEU|OFICINA|MECANIC|LAVA ?JATO|LAV\.?ME|ESTETICA AUTO|MOTO ?PECAS|BORRACHAR|FUNILAR|TROCA DE OLEO|LUBRIFIC/i, 'Manutenção'],
  [/ALLPARK|ESTACION|UBER|99 ?APP|99POP|METRO|ONIBUS|PASSAGEM/i, 'Transporte'],
  [/SMARTFIT|SMART FIT|ACADEMIA|ODONTO|DROGA|FARMA|PANVEL|HOSPITAL|CLINIC|LABORAT|UNIMED/i, 'Saúde'],
  [/APPLE\.COM|NETFLIX|SPOTIFY|DISNEY|PRIME ?VIDEO|GOOGLE|YOUTUBE|HBO|DEEZER|ICLOUD/i, 'Assinaturas'],
  [/IFOOD|IFD\*|RESTAUR|LANCH|BURGER|PIZZ|PADARIA/i, 'Restaurantes'],
  [/SUPERMERC|ATACAD|ASSAI|CARREFOUR|HORTI|DISTRIBUIDORA/i, 'Mercado'],
  [/VIVO|CLARO|ENEL|NEOENERGIA|CAESB|SABESP|CEMIG/i, 'Contas da casa'],
  [/SHOPEE|AMAZON|MAGALU|MERCADOLIVRE|ALIEXPRESS|SHEIN/i, 'Compras'],
];
const ITAU = { supermercado: 'Mercado', restaurante: 'Restaurantes', 'vestuário': 'Compras', vestuario: 'Compras', health: 'Saúde', 'saúde': 'Saúde', saude: 'Saúde', eletronics: 'Compras', 'eletrônicos': 'Compras', viagem: 'Lazer', turismo: 'Lazer', 'educação': 'Educação', hobby: 'Lazer', 'veículos': 'Manutenção', veiculos: 'Manutenção' };
export const mkey = s => String(s).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12);

// Devolve a escolha inicial no formato do seletor: 'c:Categoria' | 'r:?' | 't:Pessoa' | 'i:Reembolso'
// Categoria só pelo texto (usada para reclassificar lançamentos antigos).
export function catFromText(s) { s = String(s || ''); const t = s + ' ' + s.replace(/\s/g, ''); for (const [re, c] of KW.slice(1)) if (re.test(t)) return c; return null; }

export function guessChoice(it, rules) {
  if (it.choice) return it.choice;
  if (it.juros) return 'c:Juros, taxas e impostos';
  let w = (it.info.split(' ')[0] || '').toLowerCase();
  if (!ITAU[w]) { const i = ns(it.info).toLowerCase(); w = Object.keys(ITAU).filter(k => i.startsWith(k)).sort((a, b) => b.length - a.length)[0] || w; }
  const learned = rules && rules[mkey(it.orig)];
  if (learned) return learned;
  if (!it.bank && (w === 'money' || KW[0][0].test(it.orig) || KW[0][0].test(ns(it.orig)))) return 'r:?';
  const base = (it.estOf || it.orig) + ' ' + ns(it.estOf || it.orig);
  for (const [re, c] of KW.slice(1)) if (re.test(base)) return 'c:' + c;
  if (ITAU[w]) return 'c:' + ITAU[w];
  return 'c:' + (it.def || (it.md === 'svc' ? 'Contas da casa' : 'Outros'));
}
