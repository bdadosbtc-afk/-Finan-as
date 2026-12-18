// Cálculos puros do app (sem DOM, sem Firebase) — testáveis em Node.
//
// Tipos de lançamento (t.type):
//   'out'   despesa minha (amount < 0 = estorno, abate a despesa)
//   'in'    receita
//   'roll'  rolagem de dívida: cartão usado para pagar fatura/boleto de dívida.
//           amount = valor cobrado no cartão; fee = custo (taxa/juros).
//           Só o fee conta como gasto; o resto é dívida mudando de lugar.
//   'third' gasto de terceiro no meu cartão (person). Não é gasto meu.
//   'recv'  recebimento de terceiro (person). Não é receita.
// Datas: t.date = data da compra (competência); t.payDate = quando o dinheiro
// sai/entra da conta (para cartão, o vencimento da fatura).

export const pad = n => String(n).padStart(2, '0');
export const ymOf = d => d.slice(0, 7);
export const r2 = n => Math.round(n * 100) / 100;
export const lastDay = (y, m) => new Date(y, m, 0).getDate(); // m: 1..12

export function addMonths(ym, k) {
  let [y, m] = ym.split('-').map(Number);
  m += k;
  y += Math.floor((m - 1) / 12);
  m = ((m - 1) % 12 + 12) % 12 + 1;
  return y + '-' + pad(m);
}
export function dayIn(ym, day) {
  const [y, m] = ym.split('-').map(Number);
  return ym + '-' + pad(Math.min(day, lastDay(y, m)));
}
export function todayStr(d = new Date()) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
export function addDays(date, k) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + k);
  return todayStr(d);
}

export const isCard = a => !!a && a.type === 'card';

// Vencimento da fatura em que uma compra feita em `date` vai cair.
export function dueFor(acct, date) {
  if (!isCard(acct)) return date;
  const y = +date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10);
  const closeDay = acct.closeDay || 30, dueDay = acct.dueDay || 10;
  let closeYm = ymOf(date);
  if (d > Math.min(closeDay, lastDay(y, m))) closeYm = addMonths(closeYm, 1);
  const dueYm = dueDay > closeDay ? closeYm : addMonths(closeYm, 1);
  return dayIn(dueYm, dueDay);
}
// Próximo vencimento do cartão a partir de `date` (para saber qual fatura uma rolagem pagou).
export function nextDue(acct, date) {
  if (!isCard(acct)) return date;
  const ym = ymOf(date), cand = dayIn(ym, acct.dueDay || 10);
  return cand >= date ? cand : dayIn(addMonths(ym, 1), acct.dueDay || 10);
}

// Efeito de um lançamento, visão "por compra" (competência).
export function effect(t) {
  const a = +t.amount || 0, fee = +t.fee || 0;
  switch (t.type) {
    case 'in': return { inc: a };
    case 'out': return { exp: a };
    case 'roll': return { exp: fee, fee, roll: a - fee };
    case 'third': return { third: a };
    case 'recv': return { recv: a };
    case 'pay': return { pay: a };
    default: return {};
  }
}

export function summarize(list) {
  const s = { inc: 0, exp: 0, fee: 0, roll: 0, third: 0, recv: 0, pay: 0 };
  for (const t of list) { const e = effect(t); for (const k in e) s[k] += e[k]; }
  for (const k in s) s[k] = r2(s[k]);
  s.net = r2(s.inc - s.exp);
  return s;
}

const inMonth = (d, ym) => !!d && d.startsWith(ym);

// Visão "por compra": lançamentos com data da compra no mês.
export function compMonth(txs, ym) {
  const list = txs.filter(t => inMonth(t.date, ym));
  return { list, ...summarize(list) };
}

// Valor que um lançamento pesa na fatura do cartão.
export function billAmount(t) {
  return t.type === 'out' || t.type === 'roll' || t.type === 'third' ? +t.amount || 0 : 0;
}

// Visão "por pagamento" (caixa): o que entra e sai da conta no mês.
export function cashMonth(txs, accts, ym) {
  const byId = Object.fromEntries(accts.map(a => [a.id, a]));
  const list = txs.filter(t => inMonth(t.payDate || t.date, ym));
  const fat = {};
  let inflow = 0, recv = 0, direct = 0, thirdInBills = 0;
  for (const t of list) {
    const a = byId[t.acct];
    if (t.type === 'in') { inflow += +t.amount; continue; }
    if (t.type === 'recv') { recv += +t.amount; continue; }
    if (t.type === 'pay') { direct += +t.amount; continue; }
    const v = billAmount(t);
    if (isCard(a)) {
      const due = t.payDate;
      const k = a.id + '|' + due;
      fat[k] = fat[k] || { acct: a.id, name: a.name, due, total: 0, rolled: 0, paid: 0, third: 0, planned: 0 };
      fat[k].total += v;
      if (t.type === 'third') fat[k].third += v;
      if (t.planned) fat[k].planned += v;
    } else {
      direct += v;
    }
  }
  // Rolagens e adiantamentos que pagaram faturas que vencem neste mês: esse pedaço não sai da conta no vencimento.
  for (const t of txs) {
    if ((t.type !== 'roll' && t.type !== 'pay') || !t.target || t.target.kind !== 'fatura' || !inMonth(t.target.due, ym)) continue;
    const a = byId[t.target.acct];
    const k = t.target.acct + '|' + t.target.due;
    fat[k] = fat[k] || { acct: t.target.acct, name: a ? a.name : t.target.acct, due: t.target.due, total: 0, rolled: 0, paid: 0, third: 0, planned: 0 };
    if (t.type === 'pay') fat[k].paid += +t.amount || 0;
    else fat[k].rolled += (+t.amount || 0) - (+t.fee || 0);
  }
  const faturas = Object.values(fat).map(f => {
    for (const k of ['total', 'rolled', 'paid', 'third', 'planned']) f[k] = r2(f[k]);
    f.cash = r2(Math.max(0, f.total - f.rolled - f.paid));
    return f;
  }).sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  const outFat = faturas.reduce((s, f) => s + f.cash, 0);
  const out = r2(outFat + direct);
  const inTotal = r2(inflow + recv);
  return { list, faturas, inflow: r2(inflow), recv: r2(recv), direct: r2(direct), outFat: r2(outFat), out, inTotal, net: r2(inTotal - out) };
}

// Gastos fixos que se repetem: projeta nos meses seguintes os fixos do último mês em que aparecem.
export function fixedTemplates(txs) {
  const fixed = txs.filter(t => t.fixed && !t.planned && (t.type === 'in' || t.type === 'out'));
  const series = {};
  for (const t of fixed) {
    const k = t.series || t.id;
    if (!series[k] || series[k].date < t.date) series[k] = t;
  }
  return Object.values(series);
}
export function projectFixed(txs, accts, ym) {
  const byId = Object.fromEntries(accts.map(a => [a.id, a]));
  const have = new Set(txs.filter(t => inMonth(t.date, ym)).map(t => t.series || t.id));
  const out = [];
  for (const f of fixedTemplates(txs)) {
    const k = f.series || f.id;
    if (ymOf(f.date) >= ym || have.has(k)) continue;
    const date = dayIn(ym, +f.date.slice(8, 10));
    out.push({ ...f, id: 'proj_' + k + '_' + ym, date, payDate: dueFor(byId[f.acct], date), projected: true, series: k });
  }
  return out;
}

// Média dos gastos variáveis (não fixos, não parcelados) dos últimos `n` meses completos.
export function avgVariable(txs, ym, n = 3) {
  let s = 0, c = 0;
  for (let k = 1; k <= n; k++) {
    const m = addMonths(ym, -k);
    const list = txs.filter(t => inMonth(t.date, m));
    if (!list.length) continue;
    c++;
    for (const t of list) if (t.type === 'out' && !t.fixed && !t.inst && !t.planned) s += +t.amount;
  }
  return c ? r2(s / c) : 0;
}

// Próximos meses, visão caixa, com fixos projetados.
export function forecast(txs, accts, fromYm, months = 6) {
  const avg = avgVariable(txs, fromYm);
  const rows = [];
  for (let k = 0; k < months; k++) {
    const ym = addMonths(fromYm, k);
    // fixos projetados de todos os meses até este (um fixo de cartão do mês anterior vence neste mês)
    const proj = [];
    for (let j = -1; j <= k; j++) proj.push(...projectFixed(txs, accts, addMonths(fromYm, j)));
    const all = txs.concat(proj);
    const c = cashMonth(all, accts, ym);
    const planned = r2(all.filter(t => t.planned && inMonth(t.payDate, ym)).reduce((s, t) => s + billAmount(t), 0));
    const fixedOut = r2(proj.filter(t => t.type === 'out' && inMonth(t.payDate, ym)).reduce((s, t) => s + (+t.amount), 0));
    const fixedIn = r2(proj.filter(t => t.type === 'in' && inMonth(t.payDate, ym)).reduce((s, t) => s + (+t.amount), 0));
    rows.push({ ym, inTotal: c.inTotal, out: c.out, net: c.net, planned, fixedOut, fixedIn, faturas: c.faturas, estimate: r2(c.net - (k === 0 ? 0 : avg)) });
  }
  return { avg, rows };
}

// Limite usado por cartão: tudo que está em faturas ainda não vencidas (inclui parcelas futuras).
export function limitUse(txs, accts, today) {
  return accts.filter(a => isCard(a) && a.limit > 0).map(a => {
    const paid = txs.filter(t => t.type === 'pay' && t.target && t.target.acct === a.id && t.target.due >= today).reduce((s, t) => s + (+t.amount || 0), 0);
    const used = r2(txs.filter(t => t.acct === a.id && (t.payDate || t.date) >= today).reduce((s, t) => s + billAmount(t), 0) - paid);
    return { acct: a.id, name: a.name, limit: +a.limit, used, pct: used / a.limit };
  });
}

// Rolagem por mês (pela data em que foi feita).
export function rollStats(txs, ym, months = 6) {
  const rows = [];
  for (let k = months - 1; k >= 0; k--) {
    const m = addMonths(ym, -k);
    // Rolagem parcelada conta inteira no mês em que foi feita (parcela 1); as demais parcelas não são rolagem nova.
    const list = txs.filter(t => t.type === 'roll' && !t.planned && (!t.inst || t.inst.n === 1) && inMonth(t.date, m));
    const mult = t => (t.inst ? t.inst.t : 1);
    const fee = list.reduce((s, t) => s + (+t.fee || 0) * mult(t), 0);
    const total = list.reduce((s, t) => s + (+t.amount || 0) * mult(t), 0);
    rows.push({ ym: m, total: r2(total), fee: r2(fee), rolled: r2(total - fee), n: list.length });
  }
  const year = ym.slice(0, 4);
  const yr = txs.filter(t => t.type === 'roll' && !t.planned && (!t.inst || t.inst.n === 1) && t.date.startsWith(year)).map(t => (t.inst ? { ...t, amount: t.amount * t.inst.t, fee: (+t.fee || 0) * t.inst.t } : t));
  let i = rows.length - 1, streak = 0;
  if (rows[i].total === 0) i--; // mês atual ainda pode não ter rolagem
  while (i >= 0 && rows[i].total > 0) { streak++; i--; }
  const withFee = txs.filter(t => t.type === 'roll' && +t.fee > 0);
  const rate = withFee.length ? withFee.reduce((s, t) => s + (+t.fee) / ((+t.amount) - (+t.fee)), 0) / withFee.length : null;
  return {
    rows,
    yearTotal: r2(yr.reduce((s, t) => s + (+t.amount || 0), 0)),
    yearFee: r2(yr.reduce((s, t) => s + (+t.fee || 0), 0)),
    streak,
    feeRate: rate,
  };
}

// Quem me deve: por pessoa.
export function people(txs, today) {
  const p = {};
  const get = n => (p[n] = p[n] || { name: n, charged: 0, planned: 0, received: 0, next: [], pendingDue: [] });
  for (const t of txs) {
    if (t.type === 'third' && t.person) {
      const x = get(t.person);
      if (t.planned) { x.planned += +t.amount; x.next.push(t); }
      else x.charged += +t.amount;
      if ((t.payDate || t.date) >= today) x.pendingDue.push(t);
    } else if (t.type === 'recv' && t.person) {
      get(t.person).received += +t.amount;
    }
  }
  return Object.values(p).map(x => {
    x.charged = r2(x.charged); x.planned = r2(x.planned); x.received = r2(x.received);
    x.owes = r2(x.charged - x.received);
    x.total = r2(x.charged + x.planned);
    x.next.sort((a, b) => a.payDate.localeCompare(b.payDate));
    x.pendingDue.sort((a, b) => (a.payDate || a.date).localeCompare(b.payDate || b.date));
    return x;
  }).sort((a, b) => b.owes - a.owes);
}

// Alertas.
export function alerts(txs, accts, cfg, today, horizon = 15) {
  const out = [];
  const end = addDays(today, horizon);
  const byId = Object.fromEntries(accts.map(a => [a.id, a]));
  const ym = ymOf(today);
  const proj = [...projectFixed(txs, accts, ym), ...projectFixed(txs, accts, addMonths(ym, 1))];
  const all = txs.concat(proj);
  // 1. Faturas que vencem logo x dinheiro previsto
  const bills = {};
  for (const t of all) {
    const a = byId[t.acct];
    if (!isCard(a)) continue;
    const d = t.payDate;
    if (!d || d < today || d > end) continue;
    const k = a.id + '|' + d;
    bills[k] = bills[k] || { acct: a.id, name: a.name, due: d, total: 0, rolled: 0 };
    bills[k].total += billAmount(t);
  }
  for (const t of txs) {
    if ((t.type === 'roll' || t.type === 'pay') && t.target && t.target.kind === 'fatura') {
      const k = t.target.acct + '|' + t.target.due;
      if (bills[k]) bills[k].rolled += (+t.amount || 0) - (+t.fee || 0);
    }
  }
  const billList = Object.values(bills).map(b => ({ ...b, cash: r2(Math.max(0, b.total - b.rolled)) })).filter(b => b.cash > 0);
  const need = r2(billList.reduce((s, b) => s + b.cash, 0));
  if (need > 0) {
    const income = r2(all.filter(t => (t.type === 'in' || t.type === 'recv') && !(byId[t.acct] && byId[t.acct].type === 'voucher') && t.date >= today && t.date <= end).reduce((s, t) => s + (+t.amount), 0));
    const bal = cfg.cash && cfg.cash.date && cfg.cash.date >= addDays(today, -7) ? +cfg.cash.value || 0 : null;
    const have = r2(income + (bal || 0));
    const gap = r2(need - have);
    out.push({ kind: 'bills', level: gap > 0 ? 'warn' : 'ok', bills: billList.sort((a, b) => a.due.localeCompare(b.due)), need, income, bal, gap });
  }
  // 2. Limite
  for (const l of limitUse(txs, accts, today)) if (l.pct >= 0.9) out.push({ kind: 'limit', level: 'warn', ...l });
  // 3. Rolagem seguida
  const rs = rollStats(txs, ym, 6);
  if (rs.streak >= 2) out.push({ kind: 'streak', level: 'warn', streak: rs.streak });
  // 4. Terceiros com parcela vencendo e saldo devedor
  for (const p of people(txs, today)) {
    const soon = p.pendingDue.filter(t => (t.payDate || t.date) <= end);
    if (p.owes > 0 && soon.length) out.push({ kind: 'third', level: 'warn', person: p.name, owes: p.owes, amount: r2(soon.reduce((s, t) => s + (+t.amount), 0)), due: soon[0].payDate || soon[0].date });
  }
  return out;
}

// Opções para cobrir falta de dinheiro, mais barata primeiro (taxas % ao mês).
export function payOptions(accts, rollRate) {
  const o = [];
  for (const a of accts) {
    if (!isCard(a)) continue;
    if (+a.rateParc > 0) o.push({ label: 'Parcelar a fatura do ' + a.name, rate: +a.rateParc });
    if (+a.rateRot > 0) o.push({ label: 'Pagar o mínimo do ' + a.name + ' (rotativo)', rate: +a.rateRot });
  }
  if (rollRate != null) o.push({ label: 'Rolar com Pix no cartão (sua taxa média)', rate: r2(rollRate * 100) });
  return o.sort((a, b) => a.rate - b.rate);
}

// Hash curto e estável para ids determinísticos (evita duplicar ao reimportar).
export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function parseVal(s) {
  s = String(s ?? '').replace(/[^\d,.\-−]/g, '').replace('−', '-');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.000 = mil
  const n = parseFloat(s);
  return isFinite(n) ? r2(n) : NaN;
}
