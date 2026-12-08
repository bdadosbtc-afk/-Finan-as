// Assistente de perguntas: entende perguntas simples em português e responde com os lançamentos.
// Roda tudo no aparelho, sem enviar dados para lugar nenhum.

export const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES_NOME = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const pad = n => String(n).padStart(2, '0');
const addDays = (d, k) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + k); return x.toISOString().slice(0, 10); };
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const monthRange = (y, m) => [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(lastDay(y, m))}`];
const br = d => d.slice(8, 10) + '/' + d.slice(5, 7);

// Palavras que apontam para uma categoria.
const SYN = [
  [/\b(combustivel|combustiveis|gasolina|etanol|diesel|abastec\w*|postos?)\b/, 'Combustível'],
  [/\b(manutencao|oficina|mecanic\w*|pneus?|revisao|lava ?jato|lavagem|borracharia|troca de oleo)\b/, 'Manutenção do veículo'],
  [/\b(alimentacao)\b/, 'Alimentação'],
  [/\b(supermercados?|mercados?|feira)\b/, 'Mercado'],
  [/\b(restaurantes?|lanches?|lanchonete|comida|delivery|marmitas?)\b/, 'Restaurantes'],
  [/\b(transporte)\b/, 'Transporte'],
  [/\b(saude|farmacias?|remedios?|medicos?|dentista|consultas?)\b/, 'Saúde'],
  [/\b(assinaturas?|streaming)\b/, 'Assinaturas'],
  [/\b(lazer|viage(m|ns)|passeios?)\b/, 'Lazer'],
  [/\b(educacao|cursos?|faculdade|escola)\b/, 'Educação'],
  [/\b(moradia|aluguel|condominio)\b/, 'Moradia'],
  [/\b(contas da casa|luz|energia|agua|internet|telefone)\b/, 'Contas da casa'],
  [/\b(juros|taxas|impostos?|iof|tarifas?)\b/, 'Juros, taxas e impostos'],
  [/\b(terceiros?)\b/, 'Gastos de terceiros'],
];

const STOP = new Set(('quanto quanta quantos quantas quando qual quais que quem onde como ' +
  'gastei gastou gasto gastos gastar gastando comprei comprou compra comprar comprando paguei pagou pago pagar pagando ' +
  'foi foram fiz tive tenho eu meu minha meus minhas me mim voce ' +
  'com no na nos nas em de do da dos das o a os as um uma uns umas por pra para pro ao aos e ou ' +
  'ultima ultimo vez vezes total valor ate desde agora ja ' +
  'mostra mostre mostrar lista liste listar ver veja todos todas tudo isso isto ' +
  'dinheiro reais real r$ ai la aqui ate hoje ontem semana mes ano dia dias ultimos ultimas passado passada ' +
  'esse essa este esta nesse nessa neste nesta atual cada ' +
  'mais menos muito pouco fui ir vou vai deve devem devendo pra mim ' +
  'recebi ganhei entrou entrada entradas receita receitas maior maiores caro caros').split(' '));

function parsePeriod(q, td) {
  const [Y, M] = td.split('-').map(Number);
  const tests = [
    [/\bhoje\b/, () => ({ from: td, to: td, label: 'hoje' })],
    [/\bontem\b/, () => { const d = addDays(td, -1); return { from: d, to: d, label: 'ontem' }; }],
    [/\bsemana passada\b/, () => { const s = addDays(td, -new Date(td + 'T12:00:00').getDay() - 7); return { from: s, to: addDays(s, 6), label: `na semana passada (${br(s)} a ${br(addDays(s, 6))})` }; }],
    [/\b(ess?a|est?a|ness?a|nest?a) semana\b|\bsemana atual\b|\bna semana\b/, () => { const s = addDays(td, -new Date(td + 'T12:00:00').getDay()); return { from: s, to: td, label: `nesta semana (${br(s)} a ${br(td)})` }; }],
    [/\bultim[oa]s? (\d{1,3}) dias\b/, m => { const s = addDays(td, -(+m[1] - 1)); return { from: s, to: td, label: `nos últimos ${m[1]} dias` }; }],
    [/\bmes passado\b/, () => { const y = M === 1 ? Y - 1 : Y, m = M === 1 ? 12 : M - 1; const [a, b] = monthRange(y, m); return { from: a, to: b, label: `em ${MES_NOME[m - 1]}` }; }],
    [/\b(ess?e|est?e|ness?e|nest?e) mes\b|\bmes atual\b|\bno mes\b/, () => { const [a, b] = monthRange(Y, M); return { from: a, to: b, label: `em ${MES_NOME[M - 1]}` }; }],
    [/\bano passado\b/, () => ({ from: `${Y - 1}-01-01`, to: `${Y - 1}-12-31`, label: `em ${Y - 1}` })],
    [/\b(ess?e|est?e|ness?e|nest?e) ano\b|\bno ano\b/, () => ({ from: `${Y}-01-01`, to: `${Y}-12-31`, label: `em ${Y}` })],
    [new RegExp(`\\b(${MESES.join('|')})(?: de (\\d{4}))?\\b`), m => { const mm = MESES.indexOf(m[1]) + 1; const y = m[2] ? +m[2] : mm > M ? Y - 1 : Y; const [a, b] = monthRange(y, mm); return { from: a, to: b, label: `em ${MES_NOME[mm - 1]}${y !== Y ? ' de ' + y : ''}` }; }],
    [/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, m => { let y = m[3] ? +m[3] : Y; if (y < 100) y += 2000; const d = `${y}-${pad(m[2])}-${pad(m[1])}`; return { from: d, to: d, label: `em ${br(d)}` }; }],
    [/\bdia (\d{1,2})\b/, m => { const d = `${Y}-${pad(M)}-${pad(m[1])}`; return { from: d, to: d, label: `no dia ${br(d)}` }; }],
    [/\b(20\d\d)\b/, m => ({ from: `${m[1]}-01-01`, to: `${m[1]}-12-31`, label: `em ${m[1]}` })],
  ];
  for (const [re, f] of tests) { const m = q.match(re); if (m) return { ...f(m), text: m[0] }; }
  return null;
}

// ctx: { txs, accounts, cats, groups, today, catOf, effect, people }
export function understand(raw, ctx) {
  let q = ' ' + norm(raw).replace(/[?!.,;:]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const out = { raw };
  out.period = parsePeriod(q, ctx.today);
  if (out.period) q = q.replace(out.period.text, ' ');
  // conta / cartão (antes das categorias: "mercado pago" não é "mercado")
  for (const a of ctx.accounts.slice().sort((x, y) => y.name.length - x.name.length)) {
    const n = norm(a.name);
    if (n.length < 3 || (a.type === 'cash' && !/\b(em|no) dinheiro\b/.test(q))) continue;
    const re = new RegExp(`\\b(no |na |do |da |pelo |pela |cartao |conta )?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(q)) { out.acct = a; q = q.replace(re, ' '); break; }
  }
  // categoria
  for (const [re, c] of SYN) { const m = q.match(re); if (m) { out.cat = c; out.catWord = m[0].trim(); q = q.replace(re, ' '); break; } }
  if (!out.cat) for (const c of ctx.cats) { const n = norm(c); if (n.length > 3 && q.includes(' ' + n + ' ')) { out.cat = c; out.catWord = n; q = q.replace(' ' + n + ' ', ' '); break; } }
  // intenção
  const Q = ' ' + norm(raw) + ' ';
  out.intent = /\b(quem me deve|me deve|me devem|deve pra mim|devendo)\b/.test(Q) ? 'owe'
    : /\b(quando|ultima vez|que dia)\b/.test(Q) ? 'when'
    : /\b(recebi|ganhei|entrou|entrada|entradas|receita|receitas|salario)\b/.test(Q) ? 'income'
    : /\b(maior|maiores|mais caro|mais caros|onde (eu )?(mais )?gastei|com o que (eu )?(mais )?gastei|gastei mais|mais gastei)\b/.test(Q) ? 'top'
    : /\bquantas vezes\b/.test(Q) ? 'count'
    : /\b(quanto|total|gastei|gasto|gastos|paguei)\b/.test(Q) ? 'spend' : null;
  // termo livre (nome de loja, produto…)
  out.words = q.split(' ').filter(w => w && !STOP.has(w) && !/^\d+$/.test(w));
  if (!out.intent) out.intent = out.words.length || out.cat ? 'when' : null;
  return out;
}

function matchWords(t, words) {
  if (!words.length) return true;
  const hay = norm((t.desc || '') + ' ' + (t.orig || '') + ' ' + (t.person || '') + ' ' + (t.cat || ''));
  const flat = hay.replace(/\s/g, '');
  return words.every(w => { const s = w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w; return hay.includes(s) || flat.includes(s); });
}

// Devolve { title, head, list, extra, note }
export function answer(raw, ctx) {
  const u = understand(raw, ctx);
  const { fmt } = ctx;
  if (!u.intent) return null;
  const [Y, M] = ctx.today.split('-').map(Number);
  const curMonth = () => { const [a, b] = monthRange(Y, M); return { from: a, to: b, label: `em ${MES_NOME[M - 1]}` }; };
  const P = u.period || (['spend', 'income', 'top'].includes(u.intent) ? curMonth() : null);
  const inP = t => !P || (t.date >= P.from && t.date <= P.to);
  const isThird = u.cat === 'Gastos de terceiros';
  const catOk = t => !u.cat || isThird ? (!isThird || t.type === 'third') : (ctx.groups[u.cat] ? ctx.groups[u.cat].includes(ctx.catOf(t)) : ctx.catOf(t) === u.cat);
  const base = ctx.txs.filter(t => !t.planned && inP(t) && (!u.acct || t.acct === u.acct.id) && catOk(t) && matchWords(t, u.words));
  const what = [u.cat ? `com ${u.cat}` : '', u.words.length ? `com "${u.words.join(' ')}"` : '', u.acct ? `no ${u.acct.name}` : ''].filter(Boolean).join(' ');
  const per = P ? ' ' + P.label : '';
  const exp = t => (ctx.effect(t).exp || 0);

  if (u.intent === 'owe') {
    let ppl = ctx.people.filter(p => p.owes > 0.005 || p.planned > 0.005);
    if (u.words.length) ppl = ctx.people.filter(p => u.words.some(w => norm(p.name).includes(w)));
    if (!ppl.length) return { head: u.words.length ? 'Não encontrei ninguém com esse nome nos gastos de terceiros.' : 'Ninguém te deve nada agora.' };
    const tot = ppl.reduce((s, p) => s + p.owes, 0);
    return {
      head: ppl.length === 1 ? `${ppl[0].name} te deve ${fmt(ppl[0].owes)}.` : `Te devem ${fmt(tot)} no total.`,
      rows: ppl.map(p => [p.name, p.owes, p.planned > 0.005 ? `+ ${fmt(p.planned)} em parcelas futuras` : '']),
      note: 'Conta o que foi lançado como "Gasto de outra pessoa" menos o que a pessoa já te pagou.',
    };
  }

  if (u.intent === 'income') {
    const list = ctx.txs.filter(t => !t.planned && inP(t) && (t.type === 'in' || t.type === 'recv') && (!u.acct || t.acct === u.acct.id) && (!u.cat || ctx.catOf(t) === u.cat) && matchWords(t, u.words));
    const v = list.reduce((s, t) => s + +t.amount, 0);
    return { head: list.length ? `Entrou ${fmt(v)}${per}.` : `Não encontrei entradas${per}.`, list };
  }

  const buys = base.filter(t => (t.type === 'out' || t.type === 'third' || (t.type === 'roll' && u.words.length)));

  if (u.intent === 'when' || u.intent === 'count') {
    let src = buys, viaCat = false;
    if (u.catWord && !isThird) {
      const lit = ctx.txs.filter(t => !t.planned && inP(t) && (!u.acct || t.acct === u.acct.id) && (t.type === 'out' || t.type === 'third') && matchWords(t, [...u.words, u.catWord]));
      if (lit.length) src = lit; else viaCat = u.catWord !== norm(u.cat);
    }
    const list = src.filter(t => t.amount > 0).sort((a, b) => b.date.localeCompare(a.date));
    if (!list.length) return { head: `Não encontrei nenhuma compra ${what || ''}${per}.`.replace(/\s+\./, '.'), note: 'Tente com outra palavra, como o nome da loja do jeito que aparece na fatura.' };
    const last = list[0], tot = list.reduce((s, t) => s + +t.amount, 0);
    const accName = (ctx.accounts.find(a => a.id === last.acct) || {}).name;
    return {
      head: u.intent === 'count' ? `Foram ${list.length} compra${list.length > 1 ? 's' : ''} ${what}${per}, somando ${fmt(tot)}.`
        : `${viaCat ? `Não achei "${u.catWord}" escrito nas compras. Na categoria ${u.cat}, a última` : 'A última'} foi em ${last.date.split('-').reverse().join('/')}: ${last.desc}, ${fmt(last.amount)}${accName ? ' no ' + accName : ''}.`,
      sub: u.intent === 'count' ? '' : list.length > 1 ? `Encontrei ${list.length} compras ${what}${per}, somando ${fmt(tot)}.` : '',
      list: list.slice(0, 60),
    };
  }

  const mine = isThird ? buys : buys.filter(t => t.type !== 'third');
  const val = isThird ? mine.reduce((s, t) => s + +t.amount, 0) : mine.reduce((s, t) => s + exp(t), 0);
  const byCat = {};
  if (!u.cat && !isThird) for (const t of mine) { const c = ctx.catOf(t); byCat[c] = (byCat[c] || 0) + exp(t); }
  const rows = Object.entries(byCat).filter(([, v]) => Math.abs(v) > 0.005).sort((a, b) => b[1] - a[1]).map(([c, v]) => [c, v]);

  if (u.intent === 'top') {
    const list = mine.filter(t => t.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 10);
    return {
      head: rows.length ? `${per.trim() ? cap(per.trim()) + ', o' : 'O'} que mais pesou foi ${rows[0][0]}: ${fmt(rows[0][1])}.` : list.length ? `Sua maior compra${per} foi ${list[0].desc}: ${fmt(list[0].amount)}.` : `Não encontrei gastos${per}.`,
      rows, rowsTitle: 'Por categoria', list, listTitle: 'Maiores compras',
    };
  }

  return {
    head: mine.length ? `Você gastou ${fmt(val)} ${what}${per}.`.replace(/\s+/g, ' ') : `Não encontrei gastos ${what}${per}.`.replace(/\s+/g, ' '),
    sub: mine.length ? `${mine.length} lançamento${mine.length > 1 ? 's' : ''}.${isThird ? ' Esse valor não entra nos seus gastos.' : ''}` : '',
    rows, rowsTitle: 'Por categoria', list: mine,
  };
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export const EXAMPLES = ['Quanto gastei essa semana?', 'Quanto gastei com combustível esse mês?', 'Quando comprei pneu?', 'Quanto gastei no iFood em novembro?', 'Onde eu mais gastei esse mês?', 'Quanto gastei no Alelo hoje?', 'Quem me deve?', 'Quanto entrou esse mês?'];
