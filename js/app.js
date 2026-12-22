import * as C from './calc.js';
import { pdfLines, parseAny, guessChoice, mkey, catFromText } from './pdf.js';
import { answer as askAnswer, EXAMPLES as ASK_EX } from './ask.js';
import { readAndParse } from './ocr.js';

const FIREBASE = {
  apiKey: 'AIzaSyB12tbMR-MrdJ8VJDxqHAYm6SxwJdoIQ8E',
  authDomain: 'financas-ab457.firebaseapp.com',
  projectId: 'financas-ab457',
  storageBucket: 'financas-ab457.firebasestorage.app',
  messagingSenderId: '230165941257',
  appId: '1:230165941257:web:a31a889cb1a533a69efcd8',
};

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (+n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt0 = n => Math.round(+n || 0).toLocaleString('pt-BR');
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const cap = s => s[0].toUpperCase() + s.slice(1);
const mName = ym => MES[+ym.slice(5, 7) - 1];
const dBr = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
const dBrY = d => d ? d.split('-').reverse().join('/') : '';
const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const DEF_OUT = ['Moradia', 'Mercado', 'Contas da casa', 'Combustível', 'Manutenção do veículo', 'Transporte', 'Saúde', 'Restaurantes', 'Lazer', 'Educação', 'Compras', 'Assinaturas', 'Juros, taxas e impostos', 'Outros'];
const DEF_IN = ['Salário', 'Benefício', 'Freelance', 'Investimentos', 'Reembolso', 'Outros'];
const DEF_GROUPS = { 'Alimentação': ['Mercado', 'Restaurantes'] };
// Categorias editáveis (Mais → Categorias); sem nada salvo, valem as padrão.
const catsOut = () => (S.cfg && S.cfg.catsOut) || DEF_OUT;
const catsIn = () => (S.cfg && S.cfg.catsIn) || DEF_IN;
const fixChoice = c => c.startsWith('c:') ? 'c:' + resolveCat(c.slice(2)) : c.startsWith('i:') ? 'i:' + resolveCat(c.slice(2), catsIn()) : c;
function catGroups() {
  const g = (S.cfg && S.cfg.groups) || DEF_GROUPS, out = {}, ok = catsOut();
  for (const [k, v] of Object.entries(g)) { const m = v.filter(c => ok.includes(c)); if (m.length > 1) out[k] = m; }
  return out;
}
const vehCats = () => ['Combustível', 'Manutenção do veículo'].filter(c => catsOut().includes(c));
// Categoria sugerida (leitor de fatura, de imagem…) que foi renomeada ou excluída: segue para a nova.
function resolveCat(c, list = catsOut()) {
  const map = (S.cfg && S.cfg.catMap) || {};
  for (let i = 0; i < 6 && c && !list.includes(c) && map[c]; i++) c = map[c];
  return c && list.includes(c) ? c : (list.includes('Outros') ? 'Outros' : list[list.length - 1]);
}
const catIn = (t, fc) => !fc || (catGroups()[fc] ? catGroups()[fc].includes(catOf(t)) : catOf(t) === fc);
const TYPE_LABEL = { out: 'Despesa', in: 'Receita', roll: 'Rolagem', third: 'Gasto de outra pessoa', recv: 'Outra pessoa me pagou', pay: 'Adiantamento de fatura' };
// Nome da conta com o tipo ao lado, para não confundir cartão com conta do mesmo banco.
const ACCT_KIND = { card: 'cartão de crédito', bank: 'conta (débito/Pix)', voucher: 'vale', meal: 'vale', cash: 'dinheiro' };
function acctLabel(a) {
  const n = a.name || '', k = ACCT_KIND[a.type] || '';
  const plain = x => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const bank = a.bank && !plain(n).includes(plain(a.bank)) ? ' ' + a.bank : '';
  return k && k.toLowerCase() !== n.toLowerCase() ? `${n}${bank} · ${k}` : n + bank;
}
const DEFAULT_ACCTS = [
  { id: 'itau', name: 'Itaú', type: 'card', closeDay: 30, dueDay: 7, limit: 13670, rateRot: 16.52, rateParc: null },
  { id: 'nubank', name: 'Nubank', type: 'card', closeDay: 30, dueDay: 7, limit: 2300, rateRot: 16.1, rateParc: 12.46 },
  { id: 'conta', name: 'Conta corrente', type: 'bank' },
  { id: 'dinheiro', name: 'Dinheiro', type: 'cash' },
];

/* ---------------- Armazenamento ---------------- */
const S = {
  user: null, txs: new Map(), cfg: null, ready: false,
  view: 'mes', mode: 'comp', cur: null, q: '', ft: '', fc: '', fa: '', imp: null,
};
let store = null;
let txArr = [];
const accts = () => (S.cfg && S.cfg.accounts) || DEFAULT_ACCTS;
const acct = id => accts().find(a => a.id === id);
const cleanObj = o => JSON.parse(JSON.stringify(o));

function normCfg(c) {
  return {
    accounts: Array.isArray(c && c.accounts) && c.accounts.length ? c.accounts : DEFAULT_ACCTS,
    budgets: (c && c.budgets) || {}, rules: (c && c.rules) || {}, cash: (c && c.cash) || null, balances: (c && c.balances) || {}, loans: (c && c.loans) || [], migVeic: !!(c && c.migVeic), migVeic3: !!(c && c.migVeic3),
    ...(c && Array.isArray(c.catsOut) && c.catsOut.length ? { catsOut: c.catsOut } : {}), ...(c && Array.isArray(c.catsIn) && c.catsIn.length ? { catsIn: c.catsIn } : {}),
    ...(c && c.groups ? { groups: c.groups } : {}), ...(c && c.catMap ? { catMap: c.catMap } : {}), ...(c && c.impSkip ? { impSkip: c.impSkip } : {}), ...(c && c.ilAcct ? { ilAcct: c.ilAcct } : {}), ...(c && Array.isArray(c.mesOrder) ? { mesOrder: c.mesOrder } : {}), ...(c && Array.isArray(c.mesHide) ? { mesHide: c.mesHide } : {}), ...(c && c.plan ? { plan: c.plan } : {}),
  };
}

// Modo local (?local=1): só no aparelho, para testes.
function localStore() {
  const KEY = 'financas.local.v1';
  let subs = [];
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const save = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { } };
  const emit = () => { const o = load(); for (const f of subs) f(o); };
  return {
    kind: 'local',
    async start(onUser) { onUser({ email: 'local', uid: 'local', displayName: 'Modo local' }); },
    subscribe(onTx, onCfg) {
      subs.push(o => { onTx(new Map((o.txs || []).map(t => [t.id, t])), { fromCache: false, pending: false }); onCfg(o.cfg ? normCfg(o.cfg) : null, false); onLog((o.log || []).slice().sort((a, b) => b.ts - a.ts)); });
      setTimeout(emit, 0);
    },
    async batch(puts = [], dels = []) {
      const o = load(); const m = new Map((o.txs || []).map(t => [t.id, t]));
      for (const t of puts) m.set(t.id, cleanObj(t));
      for (const id of dels) m.delete(id);
      o.txs = [...m.values()]; save(o); emit();
    },
    async putCfg(c) { const o = load(); o.cfg = cleanObj(c); save(o); emit(); },
    async putLog(e) { const o = load(); o.log = [...(o.log || []).filter(x => x.id !== e.id), cleanObj(e)].slice(-500); save(o); emit(); },
    async logout() { location.search = ''; },
  };
}

function fireStore() {
  let A, F, auth, db, uid;
  return {
    kind: 'firebase',
    async start(onUser, onErr) {
      const { initializeApp } = await import('../vendor/firebase/firebase-app.js');
      A = await import('../vendor/firebase/firebase-auth.js');
      F = await import('../vendor/firebase/firebase-firestore.js');
      const app = initializeApp(FIREBASE);
      auth = A.getAuth(app);
      try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
      catch { db = F.getFirestore(app); }
      A.getRedirectResult(auth).catch(onErr);
      A.onAuthStateChanged(auth, u => { uid = u ? u.uid : null; onUser(u); });
    },
    async login() {
      const p = new A.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      try { await A.signInWithPopup(auth, p); }
      catch (e) {
        if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) return A.signInWithRedirect(auth, p);
        throw e;
      }
    },
    subscribe(onTx, onCfg, onErr) {
      F.onSnapshot(F.collection(db, 'users', uid, 'tx'), { includeMetadataChanges: true }, snap => {
        onTx(new Map(snap.docs.map(d => [d.id, { ...d.data(), id: d.id }])), { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
      }, onErr);
      F.onSnapshot(F.doc(db, 'users', uid, 'meta', 'cfg'), d => {
        onCfg(d.exists() ? normCfg(d.data()) : null, d.metadata.fromCache);
      }, onErr);
      F.onSnapshot(F.query(F.collection(db, 'users', uid, 'log'), F.orderBy('ts', 'desc'), F.limit(500)), snap => {
        onLog(snap.docs.map(d => ({ ...d.data(), id: d.id })));
      }, e => console.error(e));
    },
    async batch(puts = [], dels = []) {
      const ops = [...puts.map(t => ['p', t]), ...dels.map(id => ['d', id])];
      for (let i = 0; i < ops.length; i += 400) {
        const b = F.writeBatch(db);
        for (const [k, v] of ops.slice(i, i + 400)) {
          if (k === 'p') b.set(F.doc(db, 'users', uid, 'tx', v.id), cleanObj(v));
          else b.delete(F.doc(db, 'users', uid, 'tx', v));
        }
        b.commit().catch(writeFail);
      }
    },
    async putCfg(c) { F.setDoc(F.doc(db, 'users', uid, 'meta', 'cfg'), cleanObj(c)).catch(writeFail); },
    async putLog(e) { F.setDoc(F.doc(db, 'users', uid, 'log', e.id), cleanObj(e)).catch(e => console.error(e)); },
    async logout() { await A.signOut(auth); location.reload(); },
  };
}
function writeFail(e) { status('Não consegui salvar (' + (e && e.code || 'erro') + ').'); toast('Erro ao salvar: ' + (e && e.code || 'tente de novo')); }

const put = (...t) => store.batch(t, []);
const del = (...ids) => store.batch([], ids);
let cfgT;
function saveCfg(now) { clearTimeout(cfgT); cfgT = setTimeout(() => store.putCfg(S.cfg), now ? 0 : 400); }

/* ---------------- Histórico de ações: o que foi feito, com data e hora ---------------- */
// Cada gravação (lançamentos ou configurações) vira uma ação. Gravações próximas (< 1,5 s) se juntam numa só.
let logPend = null, logT, lastCfg = null, noLog = 0;
const why = text => { if (!logPend) logPend = { lines: [], add: [], edit: [], del: [], plan: 0, cfg: [] }; logPend.why = logPend.why || text; };
const txShort = t => `${t.desc || catOf(t)} · ${fmt(Math.abs(t.amount || 0))} · ${dBr(t.date)} · ${(acct(t.acct) || {}).name || '—'}`;
const TX_F = [['amount', 'valor', v => fmt(Math.abs(v || 0))], ['date', 'data', v => v ? dBr(v) : '—'], ['desc', 'descrição', v => v || '—'], ['cat', 'categoria', v => v || '—'], ['acct', 'conta', v => (acct(v) || {}).name || v || '—'], ['type', 'tipo', v => TYPE_LABEL[v] || v], ['person', 'pessoa', v => v || '—']];
function txDiff(a, b) { return TX_F.filter(([k]) => (a[k] ?? '') !== (b[k] ?? '')).map(([k, n, f]) => `${n}: ${f(a[k])} → ${f(b[k])}`); }
function logTx(puts, dels) {
  if (noLog) return;
  why(null);
  const L = logPend;
  for (const t of puts) {
    const o = S.txs.get(t.id);
    if (!o) { if (t.planned) L.plan++; else L.add.push(t); continue; }
    const d = txDiff(o, t); if (d.length) L.edit.push([o, t, d]);
  }
  for (const id of dels) { const o = S.txs.get(id); if (o) L.del.push(o); }
  schedLog();
}
function cfgDiff(a, b) {
  const out = [];
  if (!a || !b) return out;
  const A = a.accounts || [], B = b.accounts || [];
  for (const x of B) { const y = A.find(z => z.id === x.id);
    if (!y) out.push(`Criou ${acctLabel(x)}`);
    else { if (y.name !== x.name) out.push(`Renomeou "${y.name}" → "${x.name}"`);
      const ch = [['type', 'tipo'], ['closeDay', 'fechamento'], ['dueDay', 'vencimento'], ['limit', 'limite'], ['rateRot', 'juros rotativo'], ['rateParc', 'juros parcelamento']].filter(([k]) => (y[k] ?? null) !== (x[k] ?? null)).map(([k, n]) => `${n}: ${y[k] ?? '—'} → ${x[k] ?? '—'}`);
      if (ch.length) out.push(`Alterou ${x.name}: ${ch.join(', ')}`); } }
  for (const y of A) if (!B.find(z => z.id === y.id)) out.push(`Excluiu ${acctLabel(y)}`);
  const ba = a.budgets || {}, bb = b.budgets || {};
  for (const k of new Set([...Object.keys(ba), ...Object.keys(bb)])) if (ba[k] !== bb[k]) out.push(bb[k] == null ? `Tirou o limite de ${k}` : `Limite de ${k}: ${ba[k] == null ? 'sem limite' : fmt(ba[k])} → ${fmt(bb[k])}`);
  for (const [k, n] of [['catsOut', 'de gasto'], ['catsIn', 'de receita']]) {
    const ca = a[k] || (k === 'catsOut' ? DEF_OUT : DEF_IN), cb = b[k] || (k === 'catsOut' ? DEF_OUT : DEF_IN);
    const rem = ca.filter(c => !cb.includes(c)), add = cb.filter(c => !ca.includes(c));
    if (rem.length === 1 && add.length === 1 && ca.length === cb.length) out.push(`Renomeou a categoria ${n} "${rem[0]}" → "${add[0]}"`);
    else { for (const c of add) out.push(`Criou a categoria ${n} "${c}"`); for (const c of rem) out.push(`Excluiu a categoria ${n} "${c}"`); }
  }
  const J = v => JSON.stringify(v ?? null);
  if (J(a.cash) !== J(b.cash)) out.push(b.cash ? `Saldo atual: ${fmt(b.cash.value)}` : 'Apagou o saldo atual');
  if (J(a.loans) !== J(b.loans)) out.push('Alterou financiamentos');
  if (J(a.mesOrder) !== J(b.mesOrder) || J(a.mesHide) !== J(b.mesHide)) out.push('Mudou a ordem ou as seções da tela do mês');
  if (J(a.groups) !== J(b.groups) && J(a.catsOut) === J(b.catsOut)) out.push('Alterou os grupos de categorias');
  if (J(a.impSkip) !== J(b.impSkip)) for (const [id, due] of Object.entries(b.impSkip || {})) if ((a.impSkip || {})[id] !== due) out.push(`Dispensou o lembrete de importar a fatura ${(acct(id) || {}).name || ''} de ${dBr(due)}`);
  return out;
}
function logCfg(c) {
  const prev = lastCfg; lastCfg = cleanObj(c);
  if (noLog || !prev) return;
  const d = cfgDiff(prev, c); if (!d.length) return;
  why(null); logPend.cfg.push(...d); schedLog();
}
function schedLog() { clearTimeout(logT); logT = setTimeout(flushLog, 1500); }
function flushLog() {
  const L = logPend; logPend = null; if (!L || !store.putLog) return;
  const lines = [...L.cfg, ...L.add.map(t => 'Lançou: ' + txShort(t)), ...L.edit.map(([o, t, d]) => `Editou ${o.desc || catOf(o)}: ${d.join('; ')}`), ...L.del.map(t => 'Excluiu: ' + txShort(t))];
  if (L.plan) lines.push(`${L.plan} ${L.plan === 1 ? 'parcela futura prevista' : 'parcelas futuras previstas'}`);
  if (!lines.length) return;
  let text = L.why;
  if (!text) {
    const one = lines.length === 1 || (lines.length === 2 && L.plan);
    if (one && L.add.length === 1) text = 'Lançou ' + txShort(L.add[0]) + (L.plan ? ` (em ${L.add[0].inst ? L.add[0].inst.t + 'x' : 'parcelas'})` : '');
    else if (one && L.edit.length === 1) text = `Editou ${L.edit[0][0].desc || catOf(L.edit[0][0])}: ${L.edit[0][2].join('; ')}`;
    else if (one && L.del.length === 1) text = 'Excluiu ' + txShort(L.del[0]);
    else if (L.cfg.length && !L.add.length && !L.edit.length && !L.del.length) text = L.cfg.length === 1 ? L.cfg[0] : L.cfg[0] + ` e mais ${L.cfg.length - 1}`;
    else text = [L.add.length && `Lançou ${L.add.length}`, L.edit.length && `editou ${L.edit.length}`, L.del.length && `excluiu ${L.del.length}`, L.cfg.length && 'alterou configurações'].filter(Boolean).join(', ').replace(/^./, m => m.toUpperCase());
  }
  const ts = Date.now();
  const e = { id: ts.toString(36) + Math.random().toString(36).slice(2, 6), ts, text, lines: lines.length > 1 || (L.why && lines[0] !== text) ? lines.slice(0, 80) : [] };
  if (lines.length > 80) e.lines.push(`… e mais ${lines.length - 80}`);
  const ids = [...L.add.map(t => t.id), ...L.edit.map(x => x[1].id)].slice(0, 200); if (ids.length) e.ids = ids;
  store.putLog(e);
}
window.addEventListener('pagehide', () => { if (logPend) { clearTimeout(logT); flushLog(); } });
function onLog(list) { S.log = list; if (S.view === 'hist') render(); }

/* ---------------- Utilidades de UI ---------------- */
function status(t) { $('#status').textContent = t; $('#status').hidden = t === 'Sincronizado'; }
let tT, undoFn = null;
function toast(m, undo) {
  $('#toastTxt').textContent = m; undoFn = undo || null; $('#undo').hidden = !undo;
  $('#toast').style.display = 'flex'; clearTimeout(tT); tT = setTimeout(() => $('#toast').style.display = 'none', 7000);
}
$('#undo').addEventListener('click', () => { if (undoFn) undoFn(); undoFn = null; $('#toast').style.display = 'none'; });

const curYm = () => S.cur;
const today = () => C.todayStr();
function money(t, signed = true) {
  const a = +t.amount || 0;
  if (t.type === 'in' || t.type === 'recv') return `<span class="pos">+ ${fmt(a)}</span>`;
  if (t.type === 'out' && a < 0) return `<span class="pos">+ ${fmt(-a)}</span>`;
  return `<span class="neg">${signed ? '− ' : ''}${fmt(a)}</span>`;
}
function txTags(t) {
  const g = [];
  if (t.planned) g.push('<span class="tag">previsto</span>');
  if (t.projected) g.push('<span class="tag">fixo previsto</span>');
  else if (t.fixed) g.push('<span class="tag">fixo</span>');
  if (t.inst) g.push(`<span class="tag">${t.inst.n}/${t.inst.t}</span>`);
  if (t.type === 'out' && t.amount < 0) g.push('<span class="tag">estorno</span>');
  if (t.type === 'roll') g.push(`<span class="tag o">rolagem${t.target && t.target.kind === 'fatura' ? ' → ' + esc((acct(t.target.acct) || {}).name || '') : t.target && t.target.kind === 'divida' ? ' → dívida' : ' · definir destino'}</span>`);
  if (t.type === 'third') g.push(`<span class="tag o">de ${esc(t.person)}</span>`);
  if (t.type === 'recv') g.push(`<span class="tag">de ${esc(t.person)}</span>`);
  return g.join('');
}
function catOf(t) {
  if (t.type === 'roll') return 'Rolagem de dívida';
  if (t.type === 'third') return 'Gastos de terceiros';
  if (t.type === 'recv') return 'Recebimento';
  if (t.type === 'pay') return 'Adiantamento de fatura';
  return t.cat || '';
}

/* ---------------- Gráficos ---------------- */
let drawFn = null;
const ro = new ResizeObserver(() => drawFn && drawFn());
function chart(fn) { drawFn = fn; const box = $('#chartBox'); if (box) { ro.disconnect(); ro.observe(box); fn(); } }
function svgColors(svg) {
  const cs = getComputedStyle(svg);
  return { ink: cs.getPropertyValue('--bink').trim(), mute: cs.getPropertyValue('--bmute').trim(), inc: cs.getPropertyValue('--inc').trim(), acc: cs.getPropertyValue('--acc').trim() || '#ffd000' };
}
// Barras agrupadas (a = entradas, b = saídas) com linha opcional (net).
function bars(svg, rows, { line = true, labels } = {}) {
  const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const c = svgColors(svg), small = W < 520;
  const L = small ? 8 : 64, R = 8, T = 12, B = 26, iw = W - L - R, ih = H - T - B;
  const vals = rows.flatMap(r => [r.a || 0, r.b || 0, line ? r.n || 0 : 0]);
  const hi = Math.max(1, ...vals), lo = Math.min(0, ...vals), span = hi - lo || 1;
  const Y = v => T + ih - (v - lo) / span * ih, slot = iw / rows.length, X = i => L + slot * (i + .5);
  const bw = Math.max(3, Math.min(22, slot * .32));
  let s = '';
  if (!small) [lo, (lo + hi) / 2, hi].forEach(v => s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${c.mute}" stroke-opacity=".25"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="${c.mute}">${fmt0(v)}</text>`);
  s += `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="${c.ink}" stroke-opacity=".45"/>`;
  rows.forEach((r, i) => {
    if (r.a) s += `<rect x="${X(i) - bw - 1}" y="${Y(Math.max(0, r.a))}" width="${bw}" height="${Math.abs(Y(r.a) - Y(0))}" rx="2" fill="${c.ink}" opacity=".8"><title>${esc(r.label)}: entra ${esc(fmt(r.a))}</title></rect>`;
    if (r.b) s += `<rect x="${X(i) + 1}" y="${Y(Math.max(0, r.b))}" width="${bw}" height="${Math.abs(Y(r.b) - Y(0))}" rx="2" fill="${c.acc}"><title>${esc(r.label)}: sai ${esc(fmt(r.b))}</title></rect>`;
    const step = small && rows.length > 6 ? 2 : 1;
    if (i % step === 0) s += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="12" fill="${c.mute}">${esc(labels ? labels[i] : r.label)}</text>`;
  });
  if (line && rows.length > 1) s += `<polyline points="${rows.map((r, i) => X(i).toFixed(1) + ',' + Y(r.n || 0).toFixed(1)).join(' ')}" fill="none" stroke="${c.ink}" stroke-width="2.5" stroke-dasharray="5 4"/>`;
  svg.innerHTML = s;
}
// Saldo acumulado dia a dia + gastos do dia.
function daily(svg, list, ym) {
  const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const c = svgColors(svg);
  const [y, m] = ym.split('-').map(Number), days = C.lastDay(y, m);
  const net = Array(days).fill(0), outD = Array(days).fill(0);
  for (const t of list) {
    const d = +t.date.slice(8, 10) - 1, e = C.effect(t);
    net[d] += (e.inc || 0) - (e.exp || 0); outD[d] += Math.max(0, e.exp || 0);
  }
  let acc = 0; const cum = net.map(v => acc += v);
  const L = W < 520 ? 8 : 64, R = 10, T = 14, B = 26, iw = W - L - R, ih = H - T - B;
  const hi = Math.max(0, ...cum, ...outD), lo = Math.min(0, ...cum), span = (hi - lo) || 1;
  const Y = v => T + ih - (v - lo) / span * ih, X = i => L + (i + .5) * iw / days, bw = Math.max(2, iw / days * .55);
  let s = '';
  if (W >= 520) [lo, (lo + hi) / 2, hi].forEach(v => s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${c.mute}" stroke-opacity=".25"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="${c.mute}">${fmt0(v)}</text>`);
  s += `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="${c.ink}" stroke-opacity=".45"/>`;
  outD.forEach((v, i) => { if (v > 0) s += `<rect x="${X(i) - bw / 2}" y="${Y(v)}" width="${bw}" height="${Y(0) - Y(v)}" rx="2" fill="${c.acc}" opacity=".85"><title>Dia ${i + 1}: ${esc(fmt(v))}</title></rect>`; });
  if (list.length) {
    s += `<polyline points="${cum.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" fill="none" stroke="${c.ink}" stroke-width="3" stroke-linejoin="round"/>`;
  }
  const step = W < 520 ? 10 : 5;
  for (let i = 0; i < days; i++) if (i === 0 || (i + 1) % step === 0) s += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="12" fill="${c.mute}">${i + 1}</text>`;
  svg.innerHTML = s;
}

/* ---------------- Alertas ---------------- */
// Lembrete: a fatura do cartão já fechou e ainda não foi importada.
function importReminders() {
  const td = today(), out = [], skip = S.cfg.impSkip || {};
  const recent = C.addDays(td, -120);
  for (const a of accts().filter(x => x.type === 'card')) {
    if (!txArr.some(t => t.acct === a.id && t.date >= recent)) continue;
    const cd = a.closeDay || 30, c1 = C.dayIn(td.slice(0, 7), cd);
    const close = td > c1 ? c1 : C.dayIn(C.addMonths(td.slice(0, 7), -1), cd);
    const due = C.dueFor(a, close);
    if (skip[a.id] === due) continue;
    const near = d => d && Math.abs(new Date(d) - new Date(due)) <= 6 * 864e5;
    if (txArr.some(t => t.acct === a.id && t.src && near(t.payDate))) continue;
    out.push({ a, close, due });
  }
  return out;
}
function alertsHtml(only) {
  const h0 = (!only || only.includes('imp')) ? importReminders().map(r => `<div class="alert info"><b class="t">Importe a fatura de ${mName(r.due.slice(0, 7))} do ${esc(r.a.name)}</b><span class="note">Fechou em ${dBr(r.close)} e vence ${dBr(r.due)}. Importando o PDF, os valores ficam certinhos e o app avisa o que já foi lançado.</span>
    <div class="tools" style="margin:8px 0 0"><button class="go" data-act="pdf">Importar fatura (PDF)</button><button data-act="impskip" data-aid="${esc(r.a.id)}" data-due="${r.due}">Agora não</button></div></div>`) : [];
  const al = C.alerts(txArr, accts(), S.cfg, today());
  const rs = C.rollStats(txArr, today().slice(0, 7));
  const opts = C.payOptions(accts(), rs.feeRate);
  const h = [];
  for (const a of al) {
    if (only && !only.includes(a.kind)) continue;
    if (a.kind === 'bills') {
      const have = a.bal == null
        ? `<p class="note">Receitas previstas até lá: ${fmt(a.income)}. <button class="link" data-act="cash">Informar saldo em conta</button> para o cálculo ficar completo.</p>`
        : `<p class="note">Receitas previstas: ${fmt(a.income)} + saldo em conta ${fmt(a.bal)} (<button class="link" data-act="cash">atualizar</button>).</p>`;
      h.push(`<div class="alert ${a.level}"><b class="t">${a.gap > 0 ? `Faltam ${fmt(a.gap)} para as faturas dos próximos dias` : `Faturas dos próximos dias: ${fmt(a.need)} — dá para pagar`}</b>
        <ul>${a.bills.map(b => `<li>${esc(b.name)} vence ${dBr(b.due)}: ${fmt(b.cash)}${b.rolled > 0 ? ` (${fmt(b.rolled)} já pagos antes)` : ''}</li>`).join('')}</ul>${have}
        ${a.gap > 0 && opts.length ? `<p class="note" style="margin-bottom:0">Se não der para pagar tudo, as opções da mais barata para a mais cara (juros ao mês): ${opts.map(o => `${esc(o.label)} ${o.rate.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`).join(' · ')}.</p>` : ''}</div>`);
    } else if (a.kind === 'limit') {
      h.push(`<div class="alert warn"><b class="t">${esc(a.name)} com ${Math.round(a.pct * 100)}% do limite usado</b><span class="note">${fmt(a.used)} de ${fmt(a.limit)}, contando parcelas futuras. Quase sem espaço para novas compras ou rolagens.</span></div>`);
    } else if (a.kind === 'streak') {
      h.push(`<div class="alert warn"><b class="t">Você rolou dívida ${a.streak} meses seguidos</b><span class="note">Cada rolagem custa taxa e empurra a dívida para o mês seguinte. Veja o painel em Dívidas.</span></div>`);
    } else if (a.kind === 'third') {
      h.push(`<div class="alert warn"><b class="t">${esc(a.person)}: ${fmt(a.amount)} na fatura de ${dBr(a.due)}</b><span class="note">Ainda te deve ${fmt(a.owes)} no total. <button class="link" data-recv="${esc(a.person)}">Registrar recebimento</button></span></div>`);
    }
  }
  return h0.join('') + h.join('');
}

/* ---------------- Detalhe dos quadros ---------------- */
// Lançamentos do mês + fixos previstos (mês atual em diante) que ainda não foram lançados.
function txFor(ym) {
  const cur = today().slice(0, 7);
  if (ym < cur) return txArr;
  const proj = [];
  for (let m = cur; m <= ym; m = C.addMonths(m, 1)) proj.push(...C.projectFixed(txArr, accts(), m));
  const lend = (S.cfg.loans || []).map(l => l.end).sort().pop();
  const ok = proj.filter(t => !(lend && t.date > lend && /FINANC/i.test((t.orig || '') + ' ' + (t.desc || ''))));
  return ok.length ? txArr.concat(ok) : txArr;
}
const sumAmt = l => C.r2(l.reduce((x, t) => x + (+t.amount || 0), 0));
function detLink(label, v, cls, fig) { return `<div class="row" data-fig="${fig}" role="button" tabindex="0" style="cursor:pointer"><span style="text-decoration:underline dotted;text-underline-offset:3px">${label} ›</span><span class="vl ${cls}">${fmt(v)}</span></div>`; }
function detRow(label, v, cls = '', strong) { return `<div class="row"><span>${strong ? '<b>' + label + '</b>' : label}</span><span class="vl ${cls}">${strong ? '<b>' + fmt(v) + '</b>' : fmt(v)}</span></div>`; }
function detGroup(title, v, list, dateKey, cls = '') {
  return `<details class="dg"><summary><span>${title}</span><span class="vl ${cls}">${fmt(v)}</span></summary>${txTable(list, dateKey)}</details>`;
}
function faturaParts(f, list) {
  const items = list.filter(t => t.acct === f.acct && t.payDate === f.due && C.billAmount(t));
  const ded = txArr.filter(t => (t.type === 'roll' || t.type === 'pay') && t.target && t.target.acct === f.acct && t.target.due === f.due);
  return { items, ded };
}
function openDet(key, back) {
  const ym = curYm(), mn = mName(ym);
  let title = '', body = '';
  if (key.startsWith('r-') || key.startsWith('d-')) {
    const l = C.compMonth(txFor(ym), ym).list.filter(t => !S.fa || t.acct === S.fa);
    const an = S.fa ? ' · ' + esc((acct(S.fa) || {}).name || '') : '';
    const byCat = (ts, cls) => { const g = {}; for (const t of ts) (g[t.cat || 'Outros'] = g[t.cat || 'Outros'] || []).push(t); return Object.entries(g).sort((a, b) => Math.abs(sumAmt(b[1])) - Math.abs(sumAmt(a[1]))).map(([c, x]) => detGroup(esc(c) + ` <small class="note">${x.length}</small>`, Math.abs(sumAmt(x)), x, 'date', cls)).join(''); };
    const one = (t, list, cls, tot, note = '') => { title = t + an; body = (list.length ? txTable(list, 'date') : '<div class="empty">Nada neste mês.</div>') + detRow('Total', tot, cls, true) + note; };
    if (key === 'd-parc') {
      const ts = filterCal(l).filter(t => oldInst(t) && C.effect(t).exp);
      one(`Parcelas antigas em ${mn}`, ts, 'neg', C.r2(ts.reduce((x, t) => x + (C.effect(t).exp || 0), 0)), '<p class="note">Parcela 2 em diante de compras feitas em meses anteriores. A data mostrada é a do fechamento da fatura.</p>');
    } else if (key.startsWith('d-')) {
      const d = key.slice(2), ts = filterCal(l).filter(t => t.date === d && !oldInst(t));
      const exp = C.r2(ts.reduce((x, t) => x + (C.effect(t).exp || 0), 0));
      title = `${dBr(d)} · ${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(d + 'T12:00:00').getDay()]}${an}`;
      body = (ts.length ? txTable(ts, 'date') : '<div class="empty">Nenhum lançamento neste dia.</div>') + detRow('Gasto no dia', exp, 'neg', true)
        + (S.fc ? `<p class="note">Mostrando só ${esc(S.fc)}.</p>` : '');
    } else if (key === 'r-gross') {
      const ts = l.filter(t => t.type === 'out' && t.amount > 0);
      title = `Compras e contas de ${mn}${an}`; body = (byCat(ts, 'neg') || '<div class="empty">Nada neste mês.</div>') + detRow('Total', sumAmt(ts), 'neg', true);
    } else if (key === 'r-est') {
      const ts = l.filter(t => t.type === 'out' && t.amount < 0);
      one(`Estornos de ${mn}`, ts, 'pos', -sumAmt(ts), '<p class="note">Dinheiro devolvido em compras. Ele abate dos seus gastos.</p>');
    } else if (key === 'r-exp') {
      const ts = l.filter(t => t.type === 'out');
      title = `Meus gastos de ${mn}${an}`; body = (byCat(ts, 'neg') || '<div class="empty">Nada neste mês.</div>') + detRow('Total (compras − estornos)', sumAmt(ts), 'neg', true);
    } else if (key === 'r-fee') {
      const ts = l.filter(t => t.type === 'roll' && +t.fee > 0).map(t => ({ ...t, amount: +t.fee, desc: 'Taxa da rolagem: ' + (t.desc || '') }));
      one(`Custo de rolagem em ${mn}`, ts, 'neg', sumAmt(ts));
    } else if (key === 'r-roll') {
      const ts = l.filter(t => t.type === 'roll');
      one(`Dívida rolada em ${mn}`, ts, '', sumAmt(ts), '<p class="note">Rolar dívida troca uma dívida por outra. Só a taxa conta como gasto.</p>');
    } else if (key === 'r-third') {
      const ts = l.filter(t => t.type === 'third');
      title = `Gastos de terceiros em ${mn}${an}`;
      const g = {}; for (const t of ts) (g[t.person || '?'] = g[t.person || '?'] || []).push(t);
      body = Object.entries(g).map(([n, x]) => detGroup(esc(n), sumAmt(x), x, 'date')).join('') || '<div class="empty">Nada neste mês.</div>';
      body += detRow('Total', sumAmt(ts), '', true);
    } else {
      const ts = l.filter(t => t.type === 'recv');
      one(`Recebido de terceiros em ${mn}`, ts, 'pos', sumAmt(ts));
    }
  } else if (key.startsWith('c-')) {
    const s = C.compMonth(txFor(ym), ym), l = s.list;
    if (key === 'c-inc') {
      const ins = l.filter(t => t.type === 'in');
      title = `Entradas de ${mn}`;
      const byCat = {}; for (const t of ins) (byCat[t.cat || 'Outros'] = byCat[t.cat || 'Outros'] || []).push(t);
      body = Object.entries(byCat).sort((a, b) => sumAmt(b[1]) - sumAmt(a[1])).map(([c, ts]) => detGroup(esc(c), sumAmt(ts), ts, 'date', 'pos')).join('') || '<div class="empty">Nenhuma receita neste mês.</div>';
      body += detRow('Total', s.inc, 'pos', true);
    } else if (key === 'c-exp') {
      title = `Meus gastos de ${mn}`;
      const byCat = {};
      for (const t of l) { if (t.type === 'out') (byCat[t.cat || 'Outros'] = byCat[t.cat || 'Outros'] || []).push(t); else if (t.type === 'roll' && +t.fee > 0) (byCat['Juros, taxas e impostos'] = byCat['Juros, taxas e impostos'] || []).push({ ...t, amount: +t.fee, desc: 'Taxa da rolagem: ' + (t.desc || '') }); }
      body = Object.entries(byCat).sort((a, b) => sumAmt(b[1]) - sumAmt(a[1])).map(([c, ts]) => detGroup(esc(c) + ` <small class="note">${ts.length}</small>`, sumAmt(ts), ts, 'date', 'neg')).join('') || '<div class="empty">Nenhum gasto neste mês.</div>';
      body += detRow('Total', s.exp, 'neg', true) + '<p class="note">Não entram aqui: rolagem de dívida e gastos de terceiros no seu cartão.</p>';
    } else if (key === 'c-net') {
      title = `Sobra de ${mn}`;
      body = detLink('Entradas', s.inc, 'pos', 'c-inc') + detLink('− Meus gastos', s.exp, 'neg', 'c-exp') + detRow(s.net >= 0 ? 'Sobrou' : 'Faltou', s.net, s.net >= 0 ? 'pos' : 'neg', true)
        + '<p class="note">Visão por data da compra. Para saber quanto sai da conta e quando, use "Por pagamento".</p>';
    } else {
      title = `Fora dos seus gastos em ${mn}`;
      const rolls = l.filter(t => t.type === 'roll'), th = l.filter(t => t.type === 'third');
      body = (rolls.length ? detGroup('Rolagem de dívida', C.r2(s.roll), rolls, 'date') : '') + (th.length ? detGroup('Gastos de terceiros no seu cartão', s.third, th, 'date') : '') || '<div class="empty">Nada neste mês.</div>';
      body += '<p class="note">Esses valores passam pelo cartão mas não são gasto seu: a rolagem só troca uma dívida por outra (a taxa conta como gasto) e o de terceiro alguém vai te pagar.</p>';
    }
  } else {
    const c = C.cashMonth(txFor(ym), accts(), ym), l = c.list;
    const fatHtml = () => c.faturas.map(f => {
      const { items, ded } = faturaParts(f, l);
      return `<details class="dg"><summary><span>${esc(f.name)} · vence ${dBr(f.due)}</span><span class="vl neg">${fmt(f.cash)}</span></summary>
        ${detRow('Total da fatura', f.total)}${f.third ? detRow('· inclui de terceiros', f.third) : ''}${f.planned ? detRow('· inclui parcelas previstas', f.planned) : ''}
        ${ded.map(t => detRow(`− ${t.type === 'pay' ? 'Adiantado em' : 'Pago com rolagem em'} ${dBr(t.date)}`, t.type === 'pay' ? t.amount : t.amount - (+t.fee || 0), 'pos')).join('')}
        ${detRow('A pagar no vencimento', f.cash, 'neg', true)}
        <p class="note" style="margin:10px 0 4px">${items.length} lançamentos na fatura:</p>${txTable(items, 'date')}</details>`;
    }).join('');
    const direct = l.filter(t => !C.isCard(acct(t.acct)) && (t.type === 'pay' || C.billAmount(t)));
    if (key === 'k-in') {
      title = `Entra na conta em ${mn}`;
      const ins = l.filter(t => t.type === 'in'), rc = l.filter(t => t.type === 'recv');
      body = (ins.length ? detGroup('Receitas', c.inflow, ins, 'date', 'pos') : '') + (rc.length ? detGroup('Recebido de terceiros', c.recv, rc, 'date', 'pos') : '') || '<div class="empty">Nada entra neste mês ainda.</div>';
      body += detRow('Total', c.inTotal, 'pos', true);
    } else if (key === 'k-dir') {
      title = `Débito, Pix e dinheiro em ${mn}`;
      body = direct.length ? txTable(direct, 'date') : '<div class="empty">Nada neste mês.</div>';
      body += detRow('Total', c.direct, 'neg', true);
    } else if (key === 'k-out' || key === 'k-fat') {
      title = key === 'k-fat' ? `Faturas que vencem em ${mn}` : `Sai da conta em ${mn}`;
      body = fatHtml() || '<div class="empty">Nenhuma fatura vence neste mês.</div>';
      if (key === 'k-out') body += direct.length ? detGroup('Débito, Pix e dinheiro', c.direct, direct, 'date', 'neg') : '';
      body += detRow('Total', key === 'k-fat' ? c.outFat : c.out, 'neg', true);
    } else {
      title = `Sobra na conta em ${mn}`;
      body = detLink('Entra na conta', c.inTotal, 'pos', 'k-in') + detLink('− Faturas', c.outFat, 'neg', 'k-fat') + detLink('− Débito, Pix e dinheiro', c.direct, 'neg', 'k-dir') + detRow(c.net >= 0 ? 'Sobra' : 'Falta', c.net, c.net >= 0 ? 'pos' : 'neg', true)
        + (S.cfg.cash ? `<p class="note">Saldo em conta informado: ${fmt(S.cfg.cash.value)} em ${dBr(S.cfg.cash.date)}. Ele não entra nesta conta do mês, só no alerta das faturas.</p>` : '');
    }
  }
  const d0 = $('#det');
  if (back || !d0.open) S.detBack = null; else if (S.detKey && S.detKey !== key) S.detBack = S.detKey;
  S.detKey = key;
  if (S.detBack) body = `<button class="link" data-fig="${S.detBack}" data-back="1" style="padding:0 0 10px;min-height:0">‹ Voltar</button>` + body;
  $('#detT').textContent = title; $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
$('#detX').addEventListener('click', () => $('#det').close());

/* ---------------- Perguntas ---------------- */
function askBox(v = '') {
  return `<form class="ask" autocomplete="off"><input name="q" value="${esc(v)}" placeholder="Pergunte sobre seus gastos" enterkeyhint="search" aria-label="Pergunte sobre seus gastos"><button class="go" type="submit">Perguntar</button></form>`;
}
function openAsk(q) {
  q = (q || '').trim(); if (!q) return;
  const ctx = { txs: txArr, accounts: accts(), cats: [...new Set([...catsOut(), ...catsIn(), ...txArr.map(catOf)])], groups: catGroups(), today: today(), catOf, effect: C.effect, people: C.people(txArr, today()), fmt };
  let r = null;
  try { r = askAnswer(q, ctx); } catch (e) { console.error(e); }
  const chips = ASK_EX.filter(x => x !== q).slice(0, 6).map(x => `<button type="button" class="chip" data-ask="${esc(x)}">${esc(x)}</button>`).join('');
  let body = askBox(q);
  if (!r) body += `<p class="ans">Não entendi essa pergunta.</p><p class="note">Pergunte sobre um período (hoje, essa semana, esse mês, novembro), uma categoria (combustível, mercado, restaurante…), uma conta (Alelo, Nubank…) ou o nome de uma loja. Exemplos:</p><div class="chips">${chips}</div>`;
  else {
    body += `<p class="ans">${esc(r.head)}</p>${r.sub ? `<p class="note">${esc(r.sub)}</p>` : ''}`;
    if (r.rows && r.rows.length) body += `${r.rowsTitle ? `<h3 class="askh">${esc(r.rowsTitle)}</h3>` : ''}${r.rows.map(([n, v, x]) => `<div class="row"><span>${esc(n)}${x ? `<br><small class="note">${esc(x)}</small>` : ''}</span><span class="vl">${fmt(v)}</span></div>`).join('')}`;
    if (r.list && r.list.length) body += `${r.listTitle || (r.rows && r.rows.length) ? `<h3 class="askh">${esc(r.listTitle || 'Lançamentos')}</h3>` : ''}${txTable(r.list, 'date')}`;
    if (r.note) body += `<p class="note">${esc(r.note)}</p>`;
    body += `<p class="note" style="margin-top:14px">Outras perguntas:</p><div class="chips">${chips}</div>`;
  }
  S.detKey = null; S.detBack = null;
  $('#detT').textContent = 'Pergunta'; $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
document.addEventListener('submit', e => { if (e.target.matches('form.ask')) { e.preventDefault(); const v = e.target.q.value; e.target.q.blur(); openAsk(v); } });
document.addEventListener('click', e => { const a = e.target.closest('[data-ask]'); if (a) { e.preventDefault(); openAsk(a.dataset.ask); } });
$('#det').addEventListener('click', e => { if (e.target.id === 'det') $('#det').close(); });

/* ---------------- Telas ---------------- */
function setHeader() {
  const v = S.view, ym = curYm();
  $('#monthNav').hidden = v !== 'mes';
  $('#now').hidden = ym === today().slice(0, 7);
  $('#period').textContent = cap(mName(ym)) + (ym.slice(0, 4) === today().slice(0, 4) ? '' : ' ' + ym.slice(0, 4)) + ' ▾';
  document.querySelectorAll('#tabs a').forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + v) || a.setAttribute('aria-current', a.getAttribute('href') === '#' + v ? 'page' : 'false'));
  document.querySelectorAll('#tabs a').forEach(a => { if (a.getAttribute('href') === '#' + v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#add').hidden = v === 'mais' || v === 'hist' || !!S.imp;
}

function render() {
  if (!S.ready) return;
  txArr = [...S.txs.values()].filter(t => t && t.date && typeof t.amount === 'number');
  setHeader();
  drawFn = null;
  if (S.imp) return renderImport();
  ({ mes: renderMes, fat: renderFat, hist: renderHist, mais: renderMais }[S.view] || renderMes)();
}

function filterList(list) {
  const q = S.q.trim().toLowerCase(), ft = S.ft;
  return list.filter(t => (!S.fa || t.acct === S.fa) && catIn(t, S.fc) && (!ft || t.type === ft || (ft === 'est' && t.type === 'out' && t.amount < 0) || (ft === 'card' && C.isCard(acct(t.acct))) || (ft === 'parc' && t.inst && t.inst.t > 1)) && (!q || ((t.desc || '') + ' ' + catOf(t) + ' ' + (t.person || '')).toLowerCase().includes(q)));
}
function listHtml(list, dateKey) {
  const f = filterList(list);
  const filtered = S.q.trim() || S.ft || S.fc || S.fa;
  let tot = '';
  if (filtered && f.length) {
    const sm = C.summarize(f);
    const est = C.r2(-f.filter(t => t.type === 'out' && t.amount < 0).reduce((x, t) => x + t.amount, 0));
    tot = `<p class="note"><b>${f.length} lançamento${f.length > 1 ? 's' : ''}</b>${est ? ` · estornos <b class="pos">${fmt(est)}</b>` : ''}${sm.exp + est > 0 ? ` · gastos <b>${fmt(sm.exp + est)}</b>` : ''}${est && sm.exp + est > 0 ? ` · líquido <b>${fmt(sm.exp)}</b>` : ''}${sm.inc ? ` · entradas <b>${fmt(sm.inc)}</b>` : ''}${sm.third ? ` · terceiros ${fmt(sm.third)}` : ''}${sm.roll ? ` · rolagem ${fmt(sm.roll)}` : ''}</p>`;
  }
  return tot + txTable(f, dateKey);
}
function filterBar() {
  const used = [...new Set(txArr.map(catOf).filter(Boolean))];
  const cats = [...Object.keys(catGroups()), ...catsOut().filter(c => used.includes(c)), ...used.filter(c => !catsOut().includes(c))];
  const o = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  return `<div class="tools filt"><select id="fc" aria-label="Categoria">${o('', 'Todas as categorias', S.fc)}${cats.map(c => o(c, catGroups()[c] ? c + ' (' + catGroups()[c].join(' + ') + ')' : c, S.fc)).join('')}</select>
    <select id="fa" aria-label="Conta">${o('', 'Todas as contas', S.fa)}${accts().map(a => o(a.id, a.name, S.fa)).join('')}</select>
    ${S.fc || S.fa ? '<button data-act="clearf">Limpar filtro</button>' : ''}</div>`;
}
function txTable(list) {
  return list.length ? itemsHtml(list) : '<div class="empty">Nada aqui.</div>';
}

/* ---------------- Histórico: ações feitas no app, da mais recente para a mais antiga ---------------- */
function renderHist() {
  const all = S.log || [];
  const lim = 80 + (S.hn || 0) * 80, shown = all.slice(0, lim);
  const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const dayName = k => { const t = today();
    if (k === t) return 'Hoje'; const d = new Date(k + 'T12:00:00'), td = new Date(t + 'T12:00:00'), diff = Math.round((td - d) / 864e5);
    if (diff === 1) return 'Ontem'; const w = d.toLocaleDateString('pt-BR', { weekday: 'long' }); return (diff < 7 ? cap(w) + ', ' : '') + dBrY(k); };
  const hm = ts => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  let html = '', cur = null;
  for (const e of shown) {
    const k = dayKey(e.ts);
    if (k !== cur) { if (cur) html += '</div>'; html += `<h3 class="askh">${esc(dayName(k))}</h3><div class="hlog">`; cur = k; }
    const ls = e.lines || [], live = (e.ids || []).some(id => S.txs.has(id));
    html += live ? `<div class="hact" data-hlog="${esc(e.id)}" role="button" tabindex="0" style="cursor:pointer"><span class="d">${hm(e.ts)}</span><span>${esc(e.text)} ›</span></div>`
      : ls.length
      ? `<details class="hact"><summary><span class="d">${hm(e.ts)}</span><span>${esc(e.text)}<br><small class="note">${ls.length} ${ls.length === 1 ? 'detalhe' : 'detalhes'} · toque para ver</small></span></summary><ul>${ls.map(l => `<li>${esc(l)}</li>`).join('')}</ul></details>`
      : `<div class="hact"><span class="d">${hm(e.ts)}</span><span>${esc(e.text)}</span></div>`;
  }
  if (cur) html += '</div>';
  $('#hero').innerHTML = `<h1>Histórico</h1><p class="sub">O que foi feito no app, com data e hora, do mais recente para o mais antigo.</p>`;
  $('#main').innerHTML = all.length ? html + (all.length > lim ? `<div class="tools" style="margin-top:14px"><button data-act="histmore">Mostrar mais</button></div>` : '') : '<div class="empty">Nenhuma ação registrada ainda. A partir de agora, tudo o que você lançar, editar, excluir, importar ou mudar nas configurações aparece aqui, com data e hora.</div>';
}

function itemsHtml(list) {
  if (!list.length) return '<div class="empty">Nada lançado neste mês ainda. Toque no + para lançar.</div>';
  const v = t => Math.abs(+t.amount || 0), byDate = (a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0);
  const rows = list.slice().sort(S.sort === 'big' ? (a, b) => v(b) - v(a) || byDate(a, b) : S.sort === 'small' ? (a, b) => v(a) - v(b) || byDate(a, b) : byDate);
  return `<div class="its">${rows.map(t => {
    const a = acct(t.acct), extra = [dBr(t.date), a ? a.name : '', t.inst ? `parcela ${t.inst.n}/${t.inst.t}` : '', t.planned || t.projected ? 'previsto' : '', t.type === 'third' ? 'de ' + (t.person || 'outra pessoa') : '', t.type === 'roll' ? 'rolagem' : '', t.type === 'out' && t.amount < 0 ? 'estorno' : ''].filter(Boolean).join(' · ');
    return `<div class="it${t.planned || t.projected ? ' plan' : ''}" data-id="${esc(t.id)}" role="button" tabindex="0"><div><b>${esc(t.desc || catOf(t))}</b><small>${esc(extra)}</small></div>${money(t, false)}</div>`;
  }).join('')}</div>`;
}
// Toque nos números do topo do Mês: mostra de onde vem cada um.
function openSum(kind) {
  const { ym, s, k } = S.sum || {}; if (!ym) return;
  const mn = mName(ym), tot = (l, v, cls = '') => `<div class="row"><span><b>${l}</b></span><span class="vl ${cls}"><b>${fmt(v)}</b></span></div>`;
  const ins = k.list.filter(t => t.type === 'in' || t.type === 'recv');
  const direct = k.list.filter(t => !C.isCard(acct(t.acct)) && t.type !== 'in' && t.type !== 'recv' && (t.type === 'pay' ? +t.amount : C.billAmount(t)));
  const dirTot = C.r2(direct.reduce((x, t) => x + (t.type === 'pay' ? +t.amount || 0 : C.billAmount(t)), 0));
  const inHtml = () => `<h3 class="askh">O que entrou</h3>${itemsHtml(ins)}${tot('Total que entrou', k.inTotal, 'pos')}`;
  const outHtml = () => `<h3 class="askh">Faturas que vencem em ${mn}</h3>
    ${k.faturas.length ? `<div class="its">${k.faturas.map(f => `<div class="it" data-bill="${esc(f.acct + '|' + f.due)}" role="button" tabindex="0"><div><b>${esc(f.name)}</b><small>vence ${dBr(f.due)} · toque para ver as compras</small></div><span>${fmt(f.cash)}</span></div>`).join('')}</div>` : '<div class="empty">Nenhuma fatura vence neste mês.</div>'}
    <h3 class="askh">Débito, Pix e boletos</h3>${direct.length ? itemsHtml(direct) : '<div class="empty">Nada neste mês.</div>'}
    ${tot('Total de contas do mês', k.out, 'neg')}`;
  let title, body;
  if (kind === 'gasto') {
    const l = s.list.filter(t => C.effect(t).exp);
    title = `Seus gastos em ${mn}`;
    body = `<p class="note">Compras feitas no mês (pela data da compra), incluindo parcelas que caem nele.</p>${itemsHtml(l)}${tot('Total', s.exp, 'neg')}`;
  } else if (kind === 'in') { title = `Entrou em ${mn}`; body = inHtml(); }
  else if (kind === 'out') { title = `Contas de ${mn}`; body = outHtml(); }
  else { title = `${k.net >= 0 ? 'Sobrou' : 'Faltou'} em ${mn}`;
    body = `<div class="sumc" style="margin-top:0"><div><span>Entrou</span><b class="pos">${fmt(k.inTotal)}</b></div><div><span>Contas do mês</span><b>− ${fmt(k.out)}</b></div><div class="tot"><span>${k.net >= 0 ? 'Sobrou' : 'Faltou'}</span><b class="${k.net >= 0 ? 'pos' : 'neg'}">${fmt(Math.abs(k.net))}</b></div></div>${inHtml()}${outHtml()}`; }
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = title; $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
function showDet(title, body) {
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = title; $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
// Toque no nome do mês: escolhe o mês, vendo quanto gastou em cada um.
function openMonths(y) {
  const rows = [];
  for (let m = 1; m <= 12; m++) { const ym = y + '-' + C.pad(m); rows.push({ ym, v: C.compMonth(txFor(ym), ym).exp }); }
  const mx = Math.max(1, ...rows.map(r => r.v));
  showDet('Escolha o mês', `<div class="tools" style="justify-content:space-between"><button data-myear="${+y - 1}">‹ ${+y - 1}</button><b>${y}</b><button data-myear="${+y + 1}">${+y + 1} ›</button></div>
    <div class="its">${rows.map(r => `<div class="it${r.ym === curYm() ? ' cur' : ''}" data-ym="${r.ym}" role="button" tabindex="0"><div><b>${cap(mName(r.ym))}</b><div class="mt" style="width:min(160px,40vw);height:6px;margin-top:6px"><i style="width:${(r.v / mx * 100).toFixed(1)}%"></i></div></div><span>${r.v ? fmt(r.v) : '—'}</span></div>`).join('')}</div>
    <p class="note">Quanto você gastou em cada mês. Toque para abrir.</p>`);
}
// Toque no nome do cartão (Faturas): compras dele no mês e os dias de fechamento/vencimento.
function openCard(id) {
  const a = acct(id), ym = today().slice(0, 7); if (!a) return;
  const l = C.compMonth(txFor(ym), ym).list.filter(t => t.acct === id && C.effect(t).exp);
  showDet(a.name, `<div class="sumc" style="margin-top:0"><div><span>Fecha todo dia</span><b>${a.closeDay || 30}</b></div><div><span>Vence todo dia</span><b>${a.dueDay || 10}</b></div></div>
    <div class="tools"><button data-act="editcard">Mudar esses dias</button></div>
    <h3 class="askh">Compras de ${mName(ym)} neste cartão</h3>${txTable(l)}`);
}
// Empréstimo: entra o dinheiro na conta e as parcelas ficam previstas nos meses seguintes.
function openLoan() {
  const banks = accts().filter(a => !C.isCard(a));
  showDet('Empréstimo', `<div style="display:grid;gap:10px">
    <label>Quanto caiu na conta (R$)<input id="lVal" inputmode="decimal" placeholder="0,00"></label>
    <div class="two"><label>Número de parcelas<input id="lN" type="number" min="1" max="96" value="10"></label><label>Valor da parcela (R$)<input id="lP" inputmode="decimal" placeholder="0,00"></label></div>
    <div class="two"><label>Data que caiu o dinheiro<input id="lD" type="date" value="${today()}"></label><label>Data da 1ª parcela<input id="lD1" type="date"></label></div>
    <div class="two"><label>Banco<input id="lB" maxlength="30" placeholder="Ex.: Nubank"></label><label>Conta onde caiu e de onde sai a parcela<select id="lA">${banks.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label></div>
    <p class="note" id="lMsg" style="margin:0">As parcelas entram como previstas, uma por mês, no mesmo dia da 1ª.</p>
    <button class="go" data-act="loansave2">Salvar empréstimo</button></div>`);
}
function saveLoan() {
  const v = C.parseVal($('#lVal').value), n = +$('#lN').value, pv = C.parseVal($('#lP').value), d = $('#lD').value, d1 = $('#lD1').value, a = $('#lA').value, bank = $('#lB').value.trim() || 'banco';
  if (!(v > 0) || !(n >= 1) || !(pv > 0) || !d || !d1) { $('#lMsg').textContent = 'Preencha o valor, as parcelas, o valor da parcela e as datas.'; return; }
  const g = 'emp' + Date.now().toString(36), day = +d1.slice(8, 10), puts = [{ id: g, type: 'in', acct: a, amount: v, date: d, payDate: d, cat: catsIn().includes('Outros') ? 'Outros' : catsIn()[0], desc: `Empréstimo ${bank}`, ts: Date.now() }];
  for (let k = 1; k <= n; k++) { const dt = C.dayIn(C.addMonths(d1.slice(0, 7), k - 1), day); puts.push({ id: g + '_' + k, type: 'out', acct: a, amount: pv, date: dt, payDate: dt, cat: 'Outros', desc: `Parcela do empréstimo ${bank}`, inst: { n: k, t: n, g: C.hash(g) }, planned: true, ts: Date.now() }); }
  why(`Lançou empréstimo ${bank}: ${fmt(v)} em ${n}x de ${fmt(pv)}`);
  store.batch(puts, []); $('#det').close(); toast(`Empréstimo lançado: ${n} parcelas de ${fmt(pv)}`);
}
function renderMes() {
  const ym = curYm(), mn = mName(ym);
  const s = C.compMonth(txFor(ym), ym), list = s.list;
  // Sobrou/faltou pelo caixa: faturas pelo valor cheio (o resto empurrado para o mês seguinte conta aqui, não lá)
  const k = C.cashMonth(txFor(ym).filter(t => !t.rest), accts(), ym);
  S.sum = { ym, s, k };
  $('#hero').innerHTML = `${S.cfg.plan ? '<button class="planbtn" data-act="plan">📋 Meu plano ›</button>' : ''}<div class="tapc" data-sum="gasto" role="button" tabindex="0"><p class="hl">Você gastou em ${mn} ›</p><div class="hbig">${fmt(s.exp)}</div></div>
    ${k.inTotal || k.out ? `<div class="sumc">
      <div data-sum="in" role="button" tabindex="0"><span>Entrou ›</span><b class="pos">${fmt(k.inTotal)}</b></div>
      <div data-sum="out" role="button" tabindex="0"><span>Contas do mês ›</span><b>− ${fmt(k.out)}</b></div>
      <div class="tot" data-sum="net" role="button" tabindex="0"><span>${k.net >= 0 ? 'Sobrou' : 'Faltou'} ›</span><b class="${k.net >= 0 ? 'pos' : 'neg'}">${fmt(Math.abs(k.net))}</b></div>
    </div>` : ''}`;
  const fix = pendingFixed(ym);
  $('#main').innerHTML = calHtml(list, ym)
    + `<section><h2>Lançamentos de ${mn}</h2>
    <div class="seg sortseg" role="group" aria-label="Ordenar">${[['', 'Mais recentes'], ['big', 'Maior valor'], ['small', 'Menor valor']].map(([k, l]) => `<button data-sort="${k}" aria-pressed="${(S.sort || '') === k}">${l}</button>`).join('')}</div>
    ${fix.length ? `<div class="fixbar"><span>${fix.length} conta${fix.length > 1 ? 's' : ''} fixa${fix.length > 1 ? 's' : ''} do mês passado ainda não lançada${fix.length > 1 ? 's' : ''} (${esc(fix.slice(0, 3).map(t => t.desc || t.cat).join(', '))}${fix.length > 3 ? '…' : ''}).</span><button data-act="fixed">Lançar</button></div>` : ''}
    ${itemsHtml(list)}</section>`;
}
// Faturas dos cartões: fechada (valor final), aberta (ainda entram compras) ou futura (por enquanto só parcelas).
// Para aberta e futura, estima o valor final somando a média de compras novas das últimas faturas.
function closeOf(a, due) {
  const cd = a.closeDay || 30, dd = a.dueDay || 10;
  return C.dayIn(dd > cd ? due.slice(0, 7) : C.addMonths(due.slice(0, 7), -1), cd);
}
const isNewBuy = t => (t.type === 'out' || t.type === 'third') && !t.planned && !t.projected && (!t.inst || t.inst.n === 1);
function avgNew(a, td) {
  const vals = [];
  for (let k = 0; k <= 4 && vals.length < 3; k++) {
    const due = C.dayIn(C.addMonths(td.slice(0, 7), -k), a.dueDay || 10);
    if (closeOf(a, due) >= td) continue;
    const v = txArr.filter(t => t.acct === a.id && t.payDate === due && isNewBuy(t)).reduce((x, t) => x + C.billAmount(t), 0);
    if (v > 0) vals.push(v);
  }
  return vals.length ? C.r2(vals.reduce((x, v) => x + v, 0) / vals.length) : 0;
}
// Compras parceladas que ainda têm parcelas para pagar, por cartão.
function openParc() {
  const td = today(), g = {};
  for (const t of txArr) {
    if (!t.inst || t.inst.t < 2 || !C.billAmount(t)) continue;
    const k = t.acct + '|' + (t.inst.g || ((t.desc || '').replace(/\s*-?\s*parcela.*$/i, '') + '|' + t.inst.t + '|' + Math.round(t.amount)));
    (g[k] = g[k] || []).push(t);
  }
  const rows = Object.values(g).map(l => {
    const left = l.filter(t => (t.payDate || t.date) >= td).sort((a, b) => a.inst.n - b.inst.n);
    if (!left.length) return null;
    const last = left[left.length - 1], t0 = left[0];
    return { t: t0, acct: t0.acct, desc: (t0.desc || catOf(t0)).replace(/\s*-?\s*parcela\s*\d+\/\d+$/i, ''), n: t0.inst.n, tt: t0.inst.t, left: left.length, per: t0.amount, rest: C.r2(left.reduce((x, t) => x + C.billAmount(t), 0)), end: last.payDate || last.date };
  }).filter(Boolean);
  const total = C.r2(rows.reduce((x, r) => x + r.rest, 0));
  const by = {}; for (const r of rows) (by[r.acct] = by[r.acct] || []).push(r);
  const body = rows.length ? `<div class="sumc" style="margin-top:0"><div class="tot"><span>Falta pagar em parcelas</span><b class="neg">${fmt(total)}</b></div></div>
    ${accts().filter(a => by[a.id]).map(a => { const l = by[a.id].sort((x, y) => y.rest - x.rest), st = C.r2(l.reduce((x, r) => x + r.rest, 0));
      return `<h3 class="askh">${esc(a.name)} · ${fmt(st)}</h3><div class="its">${l.map(r => `<div class="it" data-id="${esc(r.t.id)}" role="button" tabindex="0"><div><b>${esc(r.desc)}</b><small>faltam ${r.left} de ${r.tt} · ${fmt(r.per)} por mês · última em ${MES3[+r.end.slice(5, 7) - 1]}/${r.end.slice(2, 4)}</small></div><span>${fmt(r.rest)}</span></div>`).join('')}</div>`; }).join('')}
    <p class="note">Só aparecem as parcelas que o app conhece: as que vieram das faturas importadas ou que você lançou parcelado.</p>`
    : '<div class="empty">Nenhuma compra parcelada com parcelas a pagar.</div>';
  showDet('Parcelados', body);
}
function renderFat() {
  const td = today(), from = td.slice(0, 7), f = C.forecast(txArr, accts(), from, 7);
  const by = {};
  for (const r of f.rows) for (const x of r.faturas) if (x.due >= C.addDays(td, -40) && (x.cash > 0 || x.total > 0)) (by[x.acct] = by[x.acct] || []).push(x);
  const cards = accts().filter(a => C.isCard(a) && by[a.id]);
  for (const a of cards) {
    const avg = avgNew(a, td);
    for (const x of by[a.id]) {
      const close = closeOf(a, x.due), start = C.addDays(closeOf(a, C.dayIn(C.addMonths(x.due.slice(0, 7), -1), a.dueDay || 10)), 1);
      x.state = x.due < td ? 'past' : close < td ? 'closed' : start <= td ? 'open' : 'future'; x.close = close;
      if ((x.state === 'open' || x.state === 'future') && avg) {
        const sofar = txArr.filter(t => t.acct === a.id && t.payDate === x.due && isNewBuy(t)).reduce((s, t) => s + C.billAmount(t), 0);
        x.est = C.r2(x.cash + Math.max(0, avg - sofar));
      }
    }
  }
  const all = cards.flatMap(a => by[a.id]).sort((a, b) => a.due.localeCompare(b.due));
  const next = all.find(x => x.state !== 'past');
  const more = x => x.est && x.est > x.cash + 1;
  const val = x => x.state === 'past' ? `<span>${fmt(x.total)}</span>` : more(x) ? `<span class="neg vv">${fmt(x.cash)}<small>deve chegar a ${fmt(x.est)}</small></span>` : `<span class="neg">${fmt(x.cash)}</span>`;
  const st = x => x.state === 'past' ? (S.txs.get(restId(x.acct, x.due)) ? `venceu ${dBr(x.due)} · pagou só uma parte` : `venceu ${dBr(x.due)} · toque se pagou só uma parte`) : x.state === 'closed' ? 'fechada · valor final' : x.state === 'open' ? `aberta · fecha ${dBr(x.close)}` : 'por enquanto só parcelas';
  $('#hero').innerHTML = next ? `<div class="tapc" data-bill="${esc(next.acct + '|' + next.due)}" role="button" tabindex="0"><p class="hl">Próxima fatura: ${esc(next.name)}, vence ${dBr(next.due)} ›</p><div class="hbig">${fmt(next.cash)}</div></div>
    <p class="sub">${next.state === 'closed' ? 'Já fechou: esse é o valor final.' : more(next) ? `Ainda está aberta: deve fechar perto de ${fmt(next.est)}.` : 'Ainda está aberta: o valor pode subir.'}</p>` : `<h1>Faturas</h1>`;
  $('#main').innerHTML = alertsHtml(['imp']) + `<div class="its" style="margin-bottom:28px"><div class="it" data-act="parc" role="button" tabindex="0"><div><b>Parcelados ›</b><small>O que falta pagar das compras parceladas</small></div></div></div>` + (cards.length ? cards.map(a => `<section><h2 class="tapc" data-card="${esc(a.id)}" role="button" tabindex="0">${esc(a.name)} ›</h2><div class="its">${by[a.id].map(x => `<div class="it${x.state === 'past' ? ' plan' : ''}" data-bill="${esc(x.acct + '|' + x.due)}" role="button" tabindex="0"><div><b>${cap(mName(x.due.slice(0, 7)))} · vence ${dBr(x.due)}</b><small>${st(x)}</small></div>${val(x)}</div>`).join('')}</div></section>`).join('')
    + `<p class="note">Para a fatura aberta ficar em dia, lance as compras pelo + → <b>Por print</b> (print da fatura aberta no app do banco), sem esperar ela fechar. O "deve chegar a" usa a média das compras novas das últimas 3 faturas.</p>`
    : '<div class="empty">Nenhuma fatura de cartão nos próximos meses.</div>');
}
// Visão por pagamento: quanto sai em cada cartão (fatura) e em cada conta (débito/Pix) no mês.
function cashAcctHtml(c) {
  const by = {};
  for (const f of c.faturas) by[f.acct] = (by[f.acct] || 0) + f.cash;
  for (const t of c.list) { const a = acct(t.acct); if (!a || C.isCard(a) || t.type === 'in' || t.type === 'recv') continue; by[a.id] = (by[a.id] || 0) + (t.type === 'pay' ? +t.amount || 0 : C.billAmount(t)); }
  const rows = accts().filter(a => by[a.id] > 0).map(a => ({ a, v: C.r2(by[a.id]) })).sort((x, y) => (C.isCard(y.a) - C.isCard(x.a)) || (y.v - x.v));
  if (!rows.length) return '';
  const mx = Math.max(1, ...rows.map(r => r.v));
  return `<section><h2>Sai da conta por cartão e conta</h2>
    <p class="note" style="margin-top:-6px">Cartão: o que falta pagar da fatura que vence no mês. Conta: débito, Pix e boletos. Toque para ver os lançamentos.</p>
    ${rows.map(r => `<div class="row${S.fa === r.a.id ? ' sel' : ''}"><button class="link" data-cacct="${esc(r.a.id)}" style="padding:0;text-align:left;color:inherit;font:inherit;text-decoration:underline dotted;text-underline-offset:3px;min-height:0;justify-self:start">${esc(acctLabel(r.a))}</button><span class="vl">${fmt(r.v)}</span><div class="mt"><i style="width:${(r.v / mx * 100).toFixed(1)}%"></i></div></div>`).join('')}
  </section>`;
}
// Por compra: o que foi comprado no mês nesse cartão/conta (pela data da compra)
function openSpendAcct(id) {
  const a = acct(id), list = S.compList || []; if (!a) return;
  const items = list.filter(t => t.acct === id && (t.type === 'out' || t.type === 'third' || (t.type === 'roll' && C.effect(t).fee)));
  const mine = items.reduce((s, t) => s + (t.type === 'out' ? C.effect(t).exp : t.type === 'roll' ? C.effect(t).fee : 0), 0);
  const third = items.filter(t => t.type === 'third').reduce((s, t) => s + t.amount, 0);
  const body = `<div class="row"><span><b>Seus gastos no mês</b></span><span class="vl neg"><b>${fmt(mine)}</b></span></div>
    ${third ? `<div class="row"><span>De terceiros</span><span class="vl">${fmt(third)}</span></div>` : ''}
    <p class="note">Pela data da compra (inclui parcelas de compras antigas que caem neste mês). Toque num lançamento para editar.</p>
    <h3 class="askh">Lançamentos (${items.length})</h3>${txTable(items)}
    <button class="link" data-facct="${esc(id)}" style="margin-top:12px">${S.fa === id ? 'Ver todos os cartões e contas no mês' : 'Filtrar a tela do mês só por este'}</button>`;
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = acctLabel(a) + ' · ' + mName(curYm()); $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
function openCashAcct(id) {
  const c = S.cash, a = acct(id); if (!c || !a) return;
  const f = c.faturas.find(x => x.acct === id);
  if (C.isCard(a) && f) return openBill(id + '|' + f.due);
  const items = c.list.filter(t => t.acct === id && t.type !== 'in' && t.type !== 'recv');
  const tot = items.reduce((s, t) => s + (t.type === 'pay' ? +t.amount || 0 : C.billAmount(t)), 0);
  const body = `<div class="row"><span><b>Sai da conta no mês</b></span><span class="vl neg"><b>${fmt(tot)}</b></span></div>
    <h3 class="askh">Lançamentos (${items.length})</h3>${txTable(items, 'payDate')}
    <button class="link" data-facct="${esc(id)}" style="margin-top:12px">${S.fa === id ? 'Ver todas as contas no mês' : 'Ver só esta conta no mês'}</button>`;
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = acctLabel(a); $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
// Pagou só parte da fatura: o resto vai para a fatura seguinte (como rolagem: não é gasto novo).
const restId = (id, due) => 'rest_' + id + '_' + due;
function restForm(key, total) {
  $('#restBox').outerHTML = `<div id="restBox" class="card" style="margin-top:12px;display:grid;gap:10px">
    <label>Valor da fatura (como está no app do banco)<input id="rTot" inputmode="decimal" value="${(+total).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}"></label>
    <label>Quanto você pagou<input id="rPaid" inputmode="decimal" placeholder="0,00"></label>
    <p class="note" id="rMsg" style="margin:0">O que faltou vai para a próxima fatura. O banco ainda cobra juros sobre isso; eles aparecem quando você importar a próxima fatura.</p>
    <button class="go" data-act="restsave" data-k="${esc(key)}">Salvar</button></div>`;
  $('#rPaid').focus();
}
// Igualar ao banco: a diferença entre o valor do app do banco e o do app vira um ajuste nesta fatura
// (some sozinho quando a fatura for importada em PDF).
const adjId = (id, due) => 'adj_' + id + '_' + due;
function billTotal(id, due) {
  const c = C.cashMonth(txFor(due.slice(0, 7)), accts(), due.slice(0, 7)), f = c.faturas.find(x => x.acct === id && x.due === due);
  return f ? f.total : 0;
}
function syncForm(key) {
  const [id, due] = key.split('|'), a = acct(id), cur = S.txs.get(adjId(id, due));
  $('#restBox').outerHTML = `<div id="restBox" class="card" style="margin-top:12px;display:grid;gap:10px">
    <label>Valor desta fatura agora no app do ${esc(a.name)}<input id="sVal" inputmode="decimal" placeholder="0,00"></label>
    <p class="note" id="sMsg" style="margin:0">Abra o app do banco e copie o valor da fatura que vence ${dBr(due)} (aberta ou fechada). O que faltar aqui vira "compras ainda não lançadas". Quando você importar o PDF dessa fatura, esse ajuste é trocado pelas compras de verdade.${cur ? ` Ajuste atual: ${fmt(cur.amount)}.` : ''}</p>
    <button class="go" data-act="syncsave" data-k="${esc(key)}">Igualar</button></div>`;
  $('#sVal').focus();
}
function syncSave(key) {
  const [id, due] = key.split('|'), a = acct(id), bank = C.parseVal($('#sVal').value);
  if (!(bank >= 0)) { $('#sMsg').textContent = 'Digite o valor que aparece no app do banco.'; return; }
  const old = S.txs.get(adjId(id, due)), base = C.r2(billTotal(id, due) - (old ? old.amount : 0)), diff = C.r2(bank - base);
  if (diff < -0.01) { $('#sMsg').innerHTML = `<b>O app está com ${fmt(-diff)} a mais que o banco.</b> Veja as compras desta fatura logo abaixo: pode ter algo lançado duas vezes, no cartão errado ou ainda não processado pelo banco.`; if (old) del(old.id); return; }
  why(`Igualou a fatura ${a.name} de ${dBr(due)} ao app do banco: ${fmt(bank)}`);
  if (diff <= 0.01) { if (old) del(old.id); toast('A fatura já estava igual ao banco'); }
  else { put({ id: adjId(id, due), type: 'out', acct: id, amount: diff, date: today() < due ? today() : due, payDate: due, cat: 'Outros', desc: 'Compras ainda não lançadas (ajuste pelo app do banco)', adj: true, ts: Date.now() }); toast(`Fatura igualada: ${fmt(diff)} de compras ainda não lançadas`); }
  setTimeout(() => openBill(key), 50);
}
function restSave(key) {
  const [id, due] = key.split('|'), a = acct(id), tot = C.parseVal($('#rTot').value), paid = C.parseVal($('#rPaid').value);
  const rest = C.r2(tot - paid);
  if (!(tot > 0) || !(paid >= 0) || !(rest > 0)) { $('#rMsg').textContent = 'Confira os valores: o que você pagou tem que ser menor que o valor da fatura.'; return; }
  const next = C.dayIn(C.addMonths(due.slice(0, 7), 1), a.dueDay || 10);
  why(`Pagou só parte da fatura de ${mName(due.slice(0, 7))} do ${a.name}: ${fmt(paid)}; ${fmt(rest)} ficaram para a próxima`);
  put({ id: restId(id, due), type: 'roll', acct: id, amount: rest, fee: 0, date: due, payDate: next, target: { kind: 'fatura', acct: id, due }, desc: `Resto da fatura de ${mName(due.slice(0, 7))} (pagou só uma parte)`, rest: true, paidPart: paid, ts: Date.now() });
  toast(`${fmt(rest)} foram para a fatura de ${mName(next.slice(0, 7))}`);
  setTimeout(() => openBill(key), 50);
}
function openBill(key) {
  const [id, due] = key.split('|'), c = C.cashMonth(txFor(due.slice(0, 7)), accts(), due.slice(0, 7));
  const f = c.faturas.find(x => x.acct === id && x.due === due); if (!f) return;
  const items = c.list.filter(t => t.acct === id && t.payDate === due);
  const pays = txArr.filter(t => (t.type === 'roll' || t.type === 'pay') && t.target && t.target.kind === 'fatura' && t.target.acct === id && t.target.due === due);
  const line = (l, v, cls = '') => v ? `<div class="row"><span>${l}</span><span class="vl ${cls}">${fmt(v)}</span></div>` : '';
  const rest = S.txs.get(restId(id, due));
  const body = `${line('Total da fatura', f.total, 'neg')}${rest ? '' : line('Já pago com rolagem', f.rolled)}${line('Adiantado', f.paid)}${line('De terceiros (dentro do total)', f.third)}${line('Parcelas previstas (dentro do total)', f.planned)}
    ${rest ? `<div class="row"><span>Você pagou</span><span class="vl">${fmt(rest.paidPart)}</span></div><div class="row"><span><b>Ficou para a fatura de ${mName(rest.payDate.slice(0, 7))}</b></span><span class="vl neg"><b>${fmt(rest.amount)}</b></span></div>
      <div class="tools" style="margin-top:10px"><button data-act="restdel" data-k="${esc(rest.id)}">Desfazer: paguei tudo</button></div>`
    : `<div class="row"><span><b>Falta pagar</b></span><span class="vl neg"><b>${fmt(f.cash)}</b></span></div>
      <div id="restBox" class="tools" style="margin-top:10px">${due >= today() ? `<button class="go" data-act="syncform" data-k="${esc(key)}">Igualar ao app do banco</button>` : ''}<button data-act="restform" data-k="${esc(key)}" data-total="${f.total}">Paguei só uma parte</button></div>`}
    <h3 class="askh">Compras desta fatura (${items.length})</h3>${txTable(items, 'date')}
    ${pays.length ? `<h3 class="askh">Pagamentos antecipados e rolagens</h3>${txTable(pays, 'date')}` : ''}
`;
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = `Fatura ${f.name} · vence ${dBr(due)}`; $('#detB').innerHTML = body; $('#detB').scrollTop = 0; $('.detw').scrollTop = 0;
  const d = $('#det'); if (!d.open) d.showModal();
}
function filterCal(list) { return list.filter(t => (!S.fa || t.acct === S.fa) && catIn(t, S.fc)); }
// parcela 2/x em diante não tem dia de compra no mês: o banco cobra no fechamento da fatura
const oldInst = t => t.inst && t.inst.n > 1 && !(t.pdate && t.pdate === t.date);
const kfmt = v => { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1).replace('.', ',') + 'k' : Math.round(a)); };
// Gastos do mês por cartão/conta; tocar filtra o mês (categorias, resumo e lista) por ela.
// Ordem das partes da aba Mês (editável em Mais); categoria e resumo lado a lado no computador quando seguidos.
const MES_BLOCKS = [['cal', 'Calendário de gastos'], ['acct', 'Gastos por cartão e conta'], ['cat', 'Gastos por categoria'], ['res', 'Resumo'], ['list', 'Lançamentos do mês']];
function mesOrder() {
  const keys = MES_BLOCKS.map(b => b[0]), o = ((S.cfg && S.cfg.mesOrder) || []).filter(k => keys.includes(k));
  return [...o, ...keys.filter(k => !o.includes(k))];
}
const mesHidden = () => (S.cfg && S.cfg.mesHide) || [];
function mesBlocks(B) {
  const ord = mesOrder().filter(k => !mesHidden().includes(k)), out = [];
  for (let i = 0; i < ord.length; i++) {
    const k = ord[i], n = ord[i + 1];
    if ((k === 'cat' && n === 'res') || (k === 'res' && n === 'cat')) { out.push(`<div class="grid">${B[k]()}${B[n]()}</div>`); i++; }
    else out.push(B[k]());
  }
  return out.join('');
}
function mesOrderHtml() {
  const ord = mesOrder(), hid = mesHidden(), name = Object.fromEntries(MES_BLOCKS);
  return `<h2 style="margin-top:28px">Ordem da aba Mês</h2>
    <p class="note">Use as setas para mudar a ordem. Desmarque para esconder uma parte.</p>
    ${ord.map((k, i) => `<div class="catr ordr"><label class="chk"><input type="checkbox" data-mshow="${k}"${hid.includes(k) ? '' : ' checked'}> ${esc(name[k])}</label><button type="button" data-act="mup" data-k="${k}" aria-label="Subir"${i ? '' : ' disabled'}>↑</button><button type="button" data-act="mdown" data-k="${k}" aria-label="Descer"${i < ord.length - 1 ? '' : ' disabled'}>↓</button></div>`).join('')}
    <div class="tools"><button data-act="mreset">Voltar ao padrão</button></div>`;
}
function moveMes(k, d) {
  const o = mesOrder(), i = o.indexOf(k), j = i + d;
  if (i < 0 || j < 0 || j >= o.length) return;
  [o[i], o[j]] = [o[j], o[i]]; S.cfg.mesOrder = o; store.putCfg(S.cfg); render();
}
function acctSpendHtml(list) {
  const by = {}; S.compList = list;
  for (const t of list) {
    const e = C.effect(t), o = by[t.acct] || (by[t.acct] = { exp: 0, third: 0, n: 0 });
    if (t.type === 'out') { o.exp += e.exp; o.n++; } else if (t.type === 'roll' && e.fee) { o.exp += e.fee; o.n++; } else if (t.type === 'third') { o.third += t.amount; o.n++; }
  }
  const rows = accts().filter(a => by[a.id] && by[a.id].n).map(a => ({ a, ...by[a.id] })).sort((x, y) => (C.isCard(y.a) - C.isCard(x.a)) || (y.exp - x.exp));
  if (!rows.length) return '';
  const mx = Math.max(1, ...rows.map(r => r.exp + r.third));
  return `<section><h2>Gastos por cartão e conta</h2>
    <p class="note" style="margin-top:-6px">Toque para ver as compras do mês nesse cartão ou conta.</p>
    ${rows.map(r => `<div class="row${S.fa === r.a.id ? ' sel' : ''}"><button class="link" data-sacct="${esc(r.a.id)}" style="padding:0;text-align:left;color:inherit;font:inherit;text-decoration:underline dotted;text-underline-offset:3px;min-height:0;justify-self:start">${esc(acctLabel(r.a))}</button><span class="vl">${fmt(r.exp)}</span>
      <div class="mt"><i style="width:${Math.max(0, r.exp / mx * 100).toFixed(1)}%"></i></div>${r.third ? `<div class="parts">+ ${fmt(r.third)} de terceiros nesse ${C.isCard(r.a) ? 'cartão' : 'meio'}</div>` : ''}</div>`).join('')}
  </section>`;
}
function calHtml(list, ym) {
  const day = {};
  let parc = 0;
  for (const t of filterCal(list)) { if (!t.date.startsWith(ym)) continue; const e = C.effect(t).exp || 0; if (!e) continue; if (oldInst(t)) parc += e; else day[t.date] = (day[t.date] || 0) + e; }
  const [y, m] = ym.split('-').map(Number), n = new Date(y, m, 0).getDate(), first = new Date(y, m - 1, 1).getDay();
  const mx = Math.max(1, ...Object.values(day)), td = today();
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= n; d++) {
    const ds = `${ym}-${String(d).padStart(2, '0')}`, v = C.r2(day[ds] || 0), a = v > 0 ? 0.12 + 0.55 * v / mx : 0;
    cells += `<div class="cd${ds === td ? ' hoje' : ''}${ds > td ? ' fut' : ''}" data-fig="d-${ds}" role="button" tabindex="0" aria-label="${dBr(ds)}: ${fmt(v)}"${a ? ` style="background:rgba(255,208,0,${(a * 0.75).toFixed(2)})"` : ''}><b>${d}</b>${v ? `<span>${kfmt(v)}</span>` : ''}</div>`;
  }
  const tot = C.r2(Object.values(day).reduce((x, v) => x + v, 0));
  return `<section><h2>Calendário</h2>
    <p class="note" style="margin-top:-6px">Quanto você gastou em cada dia. Toque no dia para ver o que foi.</p>
    <div class="cal">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(w => `<i>${w}</i>`).join('')}${cells}</div>
    ${parc ? detLink('Parcelas de compras antigas', C.r2(parc), 'neg', 'd-parc') : ''}</section>`;
}
function filterTools() {
  return `<div class="tools"><input type="search" id="q" placeholder="Buscar" value="${esc(S.q)}" aria-label="Buscar">
    <select id="ft" aria-label="Filtrar"><option value="">Tudo</option>${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}"${S.ft === k ? ' selected' : ''}>${v}</option>`).join('')}<option value="card"${S.ft === 'card' ? ' selected' : ''}>Só cartão</option><option value="parc"${S.ft === 'parc' ? ' selected' : ''}>Só parcelados</option><option value="est"${S.ft === 'est' ? ' selected' : ''}>Só estornos</option></select></div>`;
}
function pendingFixed(ym) {
  const prev = C.addMonths(ym, -1);
  const have = new Set(txArr.filter(t => t.date.startsWith(ym)).map(t => t.series || t.id));
  return txArr.filter(t => t.fixed && !t.planned && t.date.startsWith(prev) && !have.has(t.series || t.id));
}

function loanSim(L, cash) {
  // antecipar das últimas parcelas para trás (as mais baratas)
  const open = L.rows.filter(r => r.due > today() && r.vp != null).slice().reverse();
  let used = 0, n = 0, saved = 0;
  for (const r of open) { if (used + r.vp > cash + 0.005) break; used += r.vp; n++; saved += L.parcela - r.vp; }
  return { n, used: C.r2(used), saved: C.r2(saved), endNew: open[n] ? open[n].due : null };
}
function loansHtml() {
  const ls = S.cfg.loans || [];
  if (!ls.length) return '';
  return `<section><h2>Financiamentos</h2>${ls.map(L => {
    const left = L.rows.filter(r => r.due > today()), rest = C.r2(left.length * L.parcela);
    const saldo = C.r2(left.reduce((x, r) => x + (r.vp || 0), 0));
    const tail = left.slice(-4).reverse();
    const v = S.loanCash && S.loanCash[L.id];
    const sim = v ? loanSim(L, v) : null;
    const cards = (S.cfg.accounts || []).filter(a => C.isCard(a) && a.rateRot).map(a => a.rateRot);
    return `<div class="card"><h3>${esc(L.name)}</h3>
      ${detRow('Saldo para quitar', saldo, 'neg', true)}
      ${detRow(`Faltam ${left.length} parcelas de ${fmt(L.parcela)}`, rest)}
      ${detRow('Juros embutidos que você ainda vai pagar', C.r2(rest - saldo), 'neg')}
      <p class="note">Última parcela em ${dBrY(L.end)} · juros ${String(L.rateM).replace('.', ',')}% ao mês. Saldo calculado em ${L.date ? dBr(L.date) : 'importação'}; importe o demonstrativo de novo de vez em quando para atualizar.</p>
      <h3 style="margin-top:14px">Antecipar parcelas</h3>
      <p class="note">Antecipando as últimas parcelas você paga bem menos que o valor delas:</p>
      ${tail.map(r => `<div class="row"><span>Parcela ${r.n} (${dBr(r.due)}/${r.due.slice(2, 4)})</span><span class="vl">paga <b>${fmt(r.vp)}</b> em vez de ${fmt(L.parcela)}</span></div>`).join('')}
      <div class="tools" style="margin-top:10px"><label style="flex:1">Quanto você teria para antecipar?<input data-loancash="${esc(L.id)}" inputmode="decimal" placeholder="ex.: 2.000" value="${v ? esc(v.toLocaleString('pt-BR')) : ''}"></label></div>
      ${sim ? (sim.n ? `<p><b>Com ${fmt(v)}:</b> quita ${sim.n} parcela${sim.n > 1 ? 's' : ''} do fim pagando ${fmt(sim.used)} e economiza <b class="pos">${fmt(sim.saved)}</b> de juros. O financiamento termina ${sim.endNew ? 'em ' + dBrY(sim.endNew) : 'hoje'} em vez de ${dBrY(L.end)}.</p>` : `<p class="note">Esse valor não cobre nem a última parcela (${fmt(tail[0] ? tail[0].vp : 0)}).</p>`) : ''}
      ${cards.length && Math.max(...cards) > L.rateM ? `<p class="note">Atenção: o rotativo do cartão (${Math.max(...cards).toLocaleString('pt-BR')}% ao mês) é bem mais caro que este financiamento (${String(L.rateM).replace('.', ',')}%). Se tiver dívida no cartão ou rolagem, quite isso antes de antecipar o carro.</p>` : ''}
    </div>`;
  }).join('')}</section>`;
}

function renderMais() {
  const u = S.user || {};
  $('#hero').innerHTML = `<h1>Ajustes</h1><p class="sub">${store.kind === 'local' ? 'Modo local: dados só neste aparelho.' : 'Conectado como ' + esc(u.email || '')}</p>`;
  $('#main').innerHTML = `<section><h2>Cartões e contas</h2>
    <p class="note">No cartão, o dia do fechamento e do vencimento dizem em qual fatura cada compra cai.</p>
    ${accts().map(a => acctForm(a)).join('')}
    <div class="tools"><button data-act="newacct">Adicionar cartão ou conta</button></div></section>
    <section><details><summary class="sumh">Categorias</summary>${catsHtml()}</details></section>
    <section><h2>Meu plano</h2>
    <p class="note">Escreva aqui o seu plano. Ele aparece no topo da tela do Mês e fica salvo só na sua conta.</p>
    <textarea id="planTxt" rows="10" aria-label="Meu plano">${esc(S.cfg.plan || '')}</textarea>
    <div class="tools" style="margin-top:8px"><button class="go" data-act="plansave">Salvar plano</button></div></section>
    <section><h2>Cópia de segurança</h2>
    <div class="tools"><button data-act="csvexp">Baixar planilha com tudo</button></div>
    <p class="note">Abre no Excel ou no Google Planilhas.</p></section>
    <section><h2>Conta</h2><div class="tools"><button data-act="logout">Sair</button></div>
    <p class="note" id="appVer" style="margin-top:20px">${S.swv ? 'Versão ' + S.swv : ''}</p></section>`;
}
/* ---------------- Categorias e contas: editar, excluir ---------------- */
const catList = k => k === 'in' ? catsIn() : catsOut();
const catTxs = (k, c) => txArr.filter(t => t.cat === c && (k === 'in' ? t.type === 'in' : t.type !== 'in'));
function catsHtml() {
  const row = (k, c) => { const n = catTxs(k, c).length, fixed = c === 'Outros';
    return `<div class="catr"><input data-catren="${k}" data-old="${esc(c)}" value="${esc(c)}" maxlength="30" aria-label="Nome da categoria"${fixed ? ' disabled' : ''}><span class="note">${n} lanç.</span>${fixed ? '<span></span>' : `<button type="button" data-catdel="${k}" data-name="${esc(c)}">Excluir</button>`}</div>`; };
  const grp = Object.entries(catGroups()).map(([g, m]) => `${m.join(' e ')} aparecem juntas como ${g}`).join('; ');
  return `<h2 style="margin-top:28px">Categorias</h2>
    <p class="note">Para renomear, mude o nome e toque fora. Ao excluir, você escolhe para qual categoria vão os lançamentos. "Outros" não pode ser excluída.${grp ? ' ' + esc(grp) + '.' : ''}</p>
    <h3 class="askh">De gastos</h3>${catsOut().map(c => row('out', c)).join('')}
    <div class="tools"><input id="newCat_out" placeholder="Nova categoria de gasto" maxlength="30"><button data-act="addcat" data-k="out">Adicionar</button></div>
    <h3 class="askh">De receitas</h3>${catsIn().map(c => row('in', c)).join('')}
    <div class="tools"><input id="newCat_in" placeholder="Nova categoria de receita" maxlength="30"><button data-act="addcat" data-k="in">Adicionar</button></div>`;
}
function catNameErr(k, name, old) {
  if (!name) return 'Digite um nome.';
  const low = name.toLowerCase();
  if (catList(k).some(c => c !== old && c.toLowerCase() === low)) return 'Já existe uma categoria com esse nome.';
  if (Object.keys(catGroups()).some(g => g.toLowerCase() === low) || low === 'gastos de terceiros') return 'Esse nome já é usado pelo app.';
  return '';
}
function setCats(k, list) { if (k === 'in') S.cfg.catsIn = list; else S.cfg.catsOut = list; }
function addCat(k) {
  const inp = $('#newCat_' + k), name = inp.value.trim().replace(/\s+/g, ' '), err = catNameErr(k, name);
  if (err) { toast(err); return; }
  const l = catList(k).filter(c => c !== 'Outros');
  setCats(k, [...l, name, ...(catList(k).includes('Outros') ? ['Outros'] : [])]);
  store.putCfg(S.cfg); toast('Categoria criada: ' + name); render();
}
// troca o nome (ou funde em outra) em tudo: lançamentos, limites, regras aprendidas, grupos
function moveCat(k, from, to, removeFrom) {
  const list = catList(k);
  setCats(k, removeFrom ? list.filter(c => c !== from) : list.map(c => c === from ? to : c));
  const pre = k === 'in' ? 'i:' : 'c:';
  if (k !== 'in') {
    const b = S.cfg.budgets || {}; if (b[from] != null) { if (!removeFrom || !b[to]) b[to] = b[from]; delete b[from]; }
    const g = JSON.parse(JSON.stringify((S.cfg.groups) || DEF_GROUPS));
    for (const m of Object.values(g)) { const i = m.indexOf(from); if (i >= 0) { if (removeFrom || m.includes(to)) m.splice(i, 1); else m[i] = to; } }
    S.cfg.groups = g;
  }
  for (const r of Object.keys(S.cfg.rules || {})) if (S.cfg.rules[r] === pre + from) S.cfg.rules[r] = pre + to;
  S.cfg.catMap = { ...(S.cfg.catMap || {}), [from]: to }; delete S.cfg.catMap[to];
  store.putCfg(S.cfg);
  const puts = catTxs(k, from).map(t => ({ ...t, cat: to }));
  if (puts.length) store.batch(puts, []);
  return puts.length;
}
function renameCat(k, old, inp) {
  const name = inp.value.trim().replace(/\s+/g, ' ');
  if (name === old) return;
  const err = catNameErr(k, name, old);
  if (err) { toast(err); inp.value = old; return; }
  why(`Renomeou a categoria "${old}" → "${name}"`);
  const n = moveCat(k, old, name, false);
  toast(`"${old}" agora é "${name}"` + (n ? ` (${n} lançamentos)` : '')); render();
}
function askDel(title, html) {
  S.detKey = null; S.detBack = null; S.il = null;
  $('#detT').textContent = title; $('#detB').innerHTML = html;
  const d = $('#det'); if (!d.open) d.showModal();
}
function askDelCat(k, name) {
  const n = catTxs(k, name).length, others = catList(k).filter(c => c !== name);
  askDel('Excluir categoria', `<p>Excluir <b>${esc(name)}</b>?</p>
    ${n ? `<label>${n === 1 ? 'O lançamento dela vai' : `Os ${n} lançamentos dela vão`} para<select id="delTo">${others.map(c => `<option${c === 'Outros' ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : '<p class="note">Ela não tem lançamentos.</p><input type="hidden" id="delTo" value="Outros">'}
    <p class="note">Compras novas que o app reconheceria como "${esc(name)}" também vão para a categoria escolhida.</p>
    <button class="go" data-act="delcatok" data-k="${k}" data-name="${esc(name)}" style="width:100%;margin-top:12px">Excluir</button>`);
}
function doDelCat(k, name, to) {
  if (!to || to === name || !catList(k).includes(to)) to = resolveCat('Outros', catList(k).filter(c => c !== name));
  why(`Excluiu a categoria "${name}" (lançamentos foram para ${to})`);
  const n = moveCat(k, name, to, true);
  $('#det').close(); toast(`Categoria "${name}" excluída` + (n ? `; ${n === 1 ? '1 lançamento foi' : n + ' lançamentos foram'} para ${to}` : '')); render();
}
function askDelAcct(id) {
  const a = acct(id); if (!a) return;
  const n = txArr.filter(t => t.acct === id).length, others = accts().filter(x => x.id !== id);
  const pref = others.find(x => x.type === a.type) || others[0];
  askDel('Excluir conta ou cartão', `<p>Excluir <b>${esc(acctLabel(a))}</b>?</p>
    ${n ? `<label>${n === 1 ? 'O lançamento dela vai' : `Os ${n} lançamentos dela vão`} para<select id="delTo">${others.map(x => `<option value="${esc(x.id)}"${x === pref ? ' selected' : ''}>${esc(acctLabel(x))}</option>`).join('')}</select></label>
    <p class="note">Se quiser apagar os lançamentos em vez de mover, apague-os antes na lista do mês.</p>` : '<p class="note">Ela não tem lançamentos.</p><input type="hidden" id="delTo" value="">'}
    <button class="go" data-act="delacctok" data-aid="${esc(id)}" style="width:100%;margin-top:12px">Excluir</button>`);
}
function doDelAcct(id, to) {
  const dest = acct(to);
  const mine = txArr.filter(t => t.acct === id);
  if (mine.length && !dest) return;
  const puts = mine.map(t => { const x = { ...t, acct: dest.id }; if (!t.src || C.isCard(dest) !== C.isCard(acct(id))) x.payDate = C.dueFor(dest, t.date); return x; });
  for (const t of txArr) if (t.target && t.target.acct === id && t.acct !== id) puts.push({ ...t, target: C.isCard(dest || {}) ? { ...t.target, acct: dest.id } : { kind: '?' } });
  why(`Excluiu ${acctLabel(acct(id))}` + (mine.length ? ` (${mine.length} lançamentos foram para ${dest.name})` : ''));
  S.cfg.accounts = accts().filter(a => a.id !== id);
  if (S.cfg.balances) delete S.cfg.balances[id];
  store.putCfg(S.cfg);
  if (puts.length) store.batch(puts, []);
  if (S.fa === id) S.fa = '';
  $('#det').close(); toast('Conta excluída' + (mine.length ? `; ${mine.length === 1 ? '1 lançamento foi' : mine.length + ' lançamentos foram'} para ${dest.name}` : '')); render();
}

function acctForm(a) {
  const card = a.type === 'card';
  return `<form class="card acct" data-acct="${esc(a.id)}" style="margin-bottom:12px">
    <div class="two"><label>Nome<input name="name" value="${esc(a.name)}" maxlength="30" required></label>
    <label>Tipo<select name="type"><option value="card"${card ? ' selected' : ''}>Cartão de crédito</option><option value="bank"${a.type === 'bank' ? ' selected' : ''}>Conta (débito/Pix)</option><option value="cash"${a.type === 'cash' ? ' selected' : ''}>Dinheiro</option><option value="voucher"${a.type === 'voucher' ? ' selected' : ''}>Vale (Alelo, VR…)</option></select></label></div>
    ${card ? `<div class="two"><label>Dia do fechamento<input name="closeDay" type="number" min="1" max="31" value="${esc(a.closeDay || '')}"></label><label>Dia do vencimento<input name="dueDay" type="number" min="1" max="31" value="${esc(a.dueDay || '')}"></label></div>
` : ''}
    <div class="tools" style="margin:0"><button type="submit">Salvar</button>${accts().length > 1 ? '<button type="button" data-delacct="' + esc(a.id) + '">Excluir</button>' : ''}</div></form>`;
}

/* ---------------- Importação de fatura ---------------- */
let pdfBuf = null;
async function openPdf(password) {
  S.imp = { loading: true, msg: 'Lendo a fatura…' }; render();
  try {
    const lines = await pdfLines(pdfBuf, password);
    const f = parseAny(lines);
    if (!f) { S.imp = { error: 'Não reconheci lançamentos neste PDF. Por enquanto a leitura funciona com faturas do Itaú e do Nubank, extratos das contas Itaú e Nubank e do Alelo.' }; return render(); }
    const match = accts().find(a => (f.acctType ? a.type === f.acctType : C.isCard(a)) && a.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(f.bank.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')));
    if (f.loan) { S.imp = { loan: f }; return render(); }
    const byBank = accts().find(a => a.bank === f.bank && (f.acctType ? a.type === f.acctType : C.isCard(a)));
    const same = f.acctType ? accts().filter(a => a.type === f.acctType && !a.bank) : [];
    S.imp = { f, acct: byBank ? byBank.id : match ? match.id : same.length === 1 ? same[0].id : '', items: [] };
    buildImportItems();
    render();
  } catch (e) {
    if (e && e.name === 'PasswordException') { S.imp = { password: true, wrong: !!password }; return render(); }
    S.imp = { error: e && e.message === 'load' ? 'Não consegui carregar o leitor de PDF. Verifique a internet e tente de novo.' : 'Não consegui ler este PDF.' };
    render();
  }
}
function buildImportItems() {
  const { f } = S.imp, acctId = S.imp.acct;
  const seen = {}, used = new Set();
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  const isIn = t => t.type === 'in' || t.type === 'recv' || (t.type === 'out' && t.amount < 0);
  S.imp.items = f.items.map(it => {
    const base = acctId + '|' + it.orig + '|' + it.amount.toFixed(2);
    let id, g = null;
    if (it.inst) {
      // mesma compra parcelada já vista em outra fatura (o Itaú às vezes escreve o nome com espaços diferentes)
      const on = it.orig.replace(/\s/g, '');
      const same = txArr.find(t => t.acct === acctId && t.inst && t.inst.g && t.inst.t === it.inst[1] && Math.abs(t.amount - it.amount) <= Math.max(0.02, it.amount * 0.01) && (t.orig || '').replace(/\s/g, '') === on && t.src === 'fatura');
      g = same ? same.inst.g : C.hash(acctId + '|' + it.orig + '|' + it.inst[1] + '|' + it.amount.toFixed(2)); id = 'i_' + g + '_' + it.inst[0];
    }
    else { const k = base + '|' + it.pdate; seen[k] = (seen[k] || 0) + 1; id = 'f_' + C.hash(k + '|' + seen[k]); }
    const existing = S.txs.get(id);
    let choice = existing && !existing.planned ? choiceOf(existing) : existing && existing.planned ? choiceOf(existing) : fixChoice(guessChoice(it, S.cfg.rules));
    // lançamento manual parecido (mesma conta, mesmo vencimento, mesmo valor) = provável duplicado
    // fatura: mesmo vencimento; extrato: até 3 dias de diferença. Cada lançamento manual casa com uma linha só.
    let manual = null;
    if (!existing) {
      const cands = txArr.filter(t => t.acct === acctId && !t.src && !used.has(t.id) && isIn(t) === (it.amount < 0) && Math.abs(Math.abs(t.amount) - Math.abs(it.amount)) < (t.planned && t.inst ? 0.025 : 0.005)
        && (f.due ? t.payDate === f.due : days(t.payDate || t.date, it.date) <= 3));
      cands.sort((a, b) => f.due ? days(a.date, it.date) - days(b.date, it.date) : days(a.payDate || a.date, it.date) - days(b.payDate || b.date, it.date));
      manual = cands[0] || null;
      if (manual) used.add(manual.id);
    }
    const dup = (existing && !existing.planned) || !!(manual && !manual.planned);
    return { ...it, id, g, choice, auto: choice, on: !dup && !choice.startsWith('x:'), dup, replace: manual && manual.planned ? manual.id : null, person: '' };
  });
}
function choiceOf(t) {
  if (t.type === 'roll') return t.target && t.target.kind === 'fatura' ? 'r:f:' + t.target.acct : t.target && t.target.kind === 'divida' ? 'r:d' : 'r:?';
  if (t.type === 'third' || t.type === 'recv') return 't:' + t.person;
  if (t.type === 'in') return 'i:' + (t.cat || 'Outros');
  if (t.type === 'out' && t.amount < 0 && t.src === 'fatura' && t.acct && !C.isCard(acct(t.acct))) return 'e:';
  return 'c:' + (t.cat || 'Outros');
}
function choiceOptions(sel, acctId, incoming) {
  const pp = [...new Set(txArr.filter(t => t.person).map(t => t.person))];
  if (sel && sel.startsWith('t:') && sel !== 't:+' && !pp.includes(sel.slice(2))) pp.unshift(sel.slice(2));
  const opt = (v, l) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`;
  const ent = `<optgroup label="Entrada (receita)">${catsIn().map(c => opt('i:' + c, c)).join('')}</optgroup>`;
  const skip = `<optgroup label="Não importar">${opt('x:Entre minhas contas', 'Transferência entre minhas contas')}${opt('x:Pagamento de cartão', 'Pagamento de fatura de cartão')}</optgroup>`;
  if (incoming) {
    // dinheiro que entrou: receita, alguém te pagando de volta, estorno de compra ou transferência sua
    return ent + `<optgroup label="Alguém me pagando (não é receita)">${pp.map(p => opt('t:' + p, 'Recebido de ' + p)).join('')}${opt('t:+', 'Outra pessoa…')}</optgroup>`
      + `<optgroup label="Outros">${sel && sel.startsWith('c:') ? opt(sel, 'Estorno de compra (' + sel.slice(2) + ')') : opt('e:', 'Estorno de compra (loja devolveu)')}</optgroup>` + skip;
  }
  let h = `<optgroup label="Gasto meu">${catsOut().map(c => opt('c:' + c, c)).join('')}</optgroup>`;
  h += `<optgroup label="Rolagem (pagou dívida)">${accts().filter(a => C.isCard(a) && a.id !== acctId).map(a => opt('r:f:' + a.id, 'Pagou fatura do ' + a.name)).join('')}${opt('r:d', 'Pagou boleto de dívida')}${opt('r:?', 'Rolagem (definir depois)')}</optgroup>`;
  h += `<optgroup label="Gasto de terceiro">${pp.map(p => opt('t:' + p, 'De ' + p)).join('')}${opt('t:+', 'Outra pessoa…')}</optgroup>`;
  return h + ent + skip;
}
function renderImport() {
  const I = S.imp;
  $('#hero').innerHTML = `<h1>Importar fatura</h1><p class="sub">${I.f ? (I.f.statement ? `Extrato ${esc(I.f.bank)} · ${dBrY(I.f.from)} a ${dBrY(I.f.to)}` : `${esc(I.f.bank)} · vence ${dBrY(I.f.due)}`) : 'PDF do Itaú, Nubank ou Alelo'}</p>`;
  if (I.loading) { $('#main').innerHTML = `<p>${esc(I.msg)}</p>`; return; }
  if (I.error) { $('#main').innerHTML = `<div class="alert warn"><b class="t">${esc(I.error)}</b></div><div class="tools"><button data-act="impclose">Voltar</button><button data-act="pdf">Escolher outro PDF</button></div>`; return; }
  if (I.loan) {
    const L = I.loan, rest = C.r2(L.rows.length * L.parcela);
    $('#hero').innerHTML = `<h1>Importar financiamento</h1><p class="sub">${esc(L.name)} · contrato ${esc(L.contrato)}</p>`;
    $('#main').innerHTML = `<div class="card">
      ${detRow('Saldo para quitar hoje', L.saldo, 'neg', true)}
      ${detRow(`Faltam ${L.rows.length} parcelas de ${fmt(L.parcela)} (até ${dBrY(L.end)})`, rest)}
      ${detRow('Juros que ainda vai pagar se for até o fim', C.r2(rest - L.saldo), 'neg')}
      <p class="note">Juros de ${String(L.rateM).replace('.', ',')}% ao mês (${String(L.rateA).replace('.', ',')}% ao ano). Pagas: ${L.paid} de ${L.total}.</p></div>
      <div class="tools" style="margin-top:16px"><button class="go" data-act="loansave">Salvar financiamento</button><button data-act="impclose">Cancelar</button></div>
      <p class="note">As parcelas mensais continuam vindo do extrato do banco (débito automático). Isto aqui guarda o saldo devedor e o quanto custa antecipar cada parcela.</p>`;
    return;
  }
  if (I.password) {
    $('#main').innerHTML = `<div class="card"><h3>Este PDF tem senha</h3><p class="note">Digite a senha da fatura. Ela é usada só aqui no seu aparelho.</p>
      <div class="tools"><input id="pw" type="password" placeholder="Senha" style="width:14em"><button class="go" data-act="pw">Abrir</button><button data-act="impclose">Cancelar</button></div>${I.wrong ? '<p class="neg">Senha incorreta.</p>' : ''}</div>`;
    setTimeout(() => $('#pw') && $('#pw').focus(), 0); return;
  }
  const items = I.items, sel = items.filter(i => i.on);
  const net = C.r2(I.f.items.reduce((s, i) => s + i.amount, 0));
  const ins = C.r2(-I.f.items.filter(i => i.amount < 0).reduce((x, i) => x + i.amount, 0)), outs = C.r2(I.f.items.filter(i => i.amount > 0).reduce((x, i) => x + i.amount, 0));
  const ok = I.f.check ? (Math.abs(ins - I.f.check.in) < 0.02 && Math.abs(outs - I.f.check.out) < 0.02 ? `<span class="pos">Entradas (${fmt(ins)}) e saídas (${fmt(outs)}) conferem com o extrato.</span>` : `<span class="neg">Lido: entradas ${fmt(ins)}, saídas ${fmt(outs)}; o extrato diz ${fmt(I.f.check.in)} e ${fmt(I.f.check.out)}. Confira.</span>`) : I.f.total == null ? '' : Math.abs(net - I.f.total) < 0.02 ? `<span class="pos">A soma confere com o total da fatura (${fmt(I.f.total)}).</span>` : `<span class="neg">A soma lida (${fmt(net)}) difere do total da fatura (${fmt(I.f.total)}). Confira.</span>`;
  const xs = items.filter(i => i.choice.startsWith('x:')).length;
  const rolls = items.filter(i => i.choice.startsWith('r:')), dups = items.filter(i => i.dup).length;
  const fut = new Set(items.filter(i => i.inst && i.inst[0] < i.inst[1] && !i.cancelled).flatMap(i => Array.from({ length: i.inst[1] - i.inst[0] }, (_, j) => i.g + '_' + (i.inst[0] + j + 1))).filter(k => !items.some(o => o.inst && o.g + '_' + o.inst[0] === k))).size;
  $('#main').innerHTML = `<div class="card" style="margin-bottom:16px">
      <label>${I.f.statement ? 'Conta deste extrato' : 'Cartão desta fatura'}<select id="impAcct"><option value="">Escolha…</option>${accts().filter(a => I.f.acctType ? a.type === I.f.acctType : C.isCard(a)).map(a => `<option value="${esc(a.id)}"${a.id === I.acct ? ' selected' : ''}>${esc(acctLabel(a))}</option>`).join('')}<option value="+">${I.f.statement ? 'Nova conta' : 'Novo cartão'}: ${esc(I.f.bank)}</option></select></label>
      <p class="note" style="margin-bottom:0">${items.length} lançamentos. ${ok}${I.f.prepaid ? `<br>Você adiantou ${fmt(I.f.prepaid.amount)} desta fatura em ${dBr(I.f.prepaid.date)}; o app desconta do valor a pagar${I.f.toPay ? ` (${fmt(I.f.toPay)})` : ''}.` : ''}${xs ? `<br>${xs} ficaram desmarcados por serem transferência entre suas contas ou pagamento de fatura (o cartão já conta esses gastos).` : ''}${I.f.balance ? `<br>Saldo em conta em ${dBr(I.f.balance.date)}: ${fmt(I.f.balance.value)}. Vai ser usado nos alertas.` : ''}${rolls.length ? `<br>${rolls.length} parecem rolagem (Pix no cartão), em laranja: diga o que cada um pagou.` : ''}${dups ? `<br>${dups} já ${dups > 1 ? 'estavam lançados e ficaram' : 'estava lançado e ficou'} desmarcado${dups > 1 ? 's' : ''}.` : ''}${fut ? `<br>As compras parceladas vão gerar ${fut} parcela${fut > 1 ? 's' : ''} prevista${fut > 1 ? 's' : ''} nas próximas faturas.` : ''}</p></div>
    <div class="scroll imp"><table><thead><tr><th></th><th>Lançamento e o que é</th><th class="num">Valor</th></tr></thead><tbody>
    ${items.map((it, i) => `<tr class="${it.choice.startsWith('r:') ? 'r' : ''}${it.dup || it.choice.startsWith('x:') ? ' dup' : ''}"><td><input type="checkbox" data-pi="${i}"${it.on ? ' checked' : ''} aria-label="Importar"></td><td><span class="note">${dBr(it.pdate)}</span> ${esc(it.desc)}${it.inst ? ` <span class="tag">${it.inst[0]}/${it.inst[1]}</span>` : ''}${it.dup ? ' <span class="tag">já lançado</span>' : ''}
      <select style="margin-top:6px;min-height:38px;width:100%;max-width:320px" data-pc="${i}" aria-label="O que é">${choiceOptions(it.choice, I.acct, it.amount < 0)}</select>${it.choice === 't:+' ? `<input data-pp="${i}" placeholder="Nome da pessoa" value="${esc(it.person)}" style="margin-top:6px;min-height:38px;width:100%;max-width:320px">` : ''}</td>
      <td class="num">${it.amount < 0 ? `<span class="pos">+ ${fmt(-it.amount)}</span>` : `<span class="neg">${fmt(it.amount)}</span>`}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="tools" style="margin-top:16px"><button class="go" data-act="impgo"${!sel.length || !I.acct ? ' disabled' : ''}>Importar ${sel.length} lançamento${sel.length === 1 ? '' : 's'}</button><button data-act="impclose">Cancelar</button></div>
    ${!I.acct ? '<p class="neg">Escolha o cartão desta fatura.</p>' : ''}`;
}
function txFromChoice(base, choice, person) {
  const t = { ...base };
  delete t.cat; delete t.target; delete t.person;
  if (choice.startsWith('c:')) { t.type = 'out'; t.cat = choice.slice(2); }
  else if (choice.startsWith('i:')) { t.type = 'in'; t.cat = choice.slice(2); t.amount = Math.abs(t.amount); }
  else if (choice.startsWith('r:')) {
    t.type = 'roll'; t.fee = +base.fee || 0;
    if (choice.startsWith('r:f:')) { const a = acct(choice.slice(4)); t.target = { kind: 'fatura', acct: choice.slice(4), due: C.nextDue(a, base.pdate || base.date) }; }
    else t.target = { kind: choice === 'r:d' ? 'divida' : '?' };
  } else if (choice.startsWith('t:')) {
    // entrada vinda de alguém = recebimento (abate o que a pessoa deve); saída = gasto de terceiro no seu cartão
    t.person = choice === 't:+' ? (person || 'Sem nome').trim() : choice.slice(2);
    if (t.amount < 0) { t.type = 'recv'; t.amount = -t.amount; } else t.type = 'third';
  }
  return t;
}
function doImport() {
  const I = S.imp, f = I.f, a = acct(I.acct);
  const puts = [], dels = [];
  let learned = false;
  for (const it of I.items.filter(i => i.on && !i.choice.startsWith('x:'))) {
    if (it.choice === 't:+' && !it.person.trim()) { toast('Digite o nome da pessoa em "Outra pessoa".'); return; }
    if (it.choice !== it.auto && it.choice.startsWith('c:') && !it.auto.startsWith('r:') && !it.juros && it.amount > 0) { S.cfg.rules[mkey(it.orig)] = it.choice; learned = true; }
    const existing = S.txs.get(it.id);
    const base = { id: it.id, amount: it.amount, date: it.date, pdate: it.pdate, payDate: f.due || it.date, desc: it.desc.slice(0, 80), acct: a.id, orig: it.orig.slice(0, 80), src: 'fatura', ts: Date.now(), planned: false };
    if (existing && existing.fee) base.fee = existing.fee;
    if (it.inst) { base.inst = { n: it.inst[0], t: it.inst[1], g: it.g }; }
    if (it.fixed) { base.fixed = true; base.series = 's_' + C.hash(a.id + '|' + it.orig.replace(/\d+\/\d+/g, '')); }
    let ch = it.choice;
    if (ch === 'e:') {
      // estorno: usa a categoria da compra parecida já lançada, ou a sugestão pelo nome
      const prev = txArr.find(x => x.type === 'out' && x.amount > 0 && x.orig && C.hash(mkey(x.orig)) === C.hash(mkey(it.orig)));
      const g = guessChoice({ ...it, choice: null }, S.cfg.rules);
      ch = 'c:' + (prev ? prev.cat : g.startsWith('c:') ? g.slice(2) : 'Outros');
    }
    const t = txFromChoice(base, ch, it.person);
    puts.push(t);
    if (it.replace) {
      dels.push(it.replace);
      // parcelada lançada à mão ou por print: a fatura cria as próximas previstas dela, então tira as antigas
      const m = S.txs.get(it.replace);
      if (m && m.inst && m.inst.g && it.inst && !it.cancelled) for (const x of txArr) if (x.planned && !x.src && x.inst && x.inst.g === m.inst.g && x.inst.n > it.inst[0]) dels.push(x.id);
    }
    // parcelas futuras previstas
    if (it.inst && !it.cancelled) {
      // fatura mais antiga que uma já importada: só completa o que falta, não mexe nas previstas da mais nova
      const newer = txArr.some(x => x.inst && x.inst.g === it.g && !x.planned && x.inst.n > it.inst[0]);
      for (let k = it.inst[0] + 1; k <= it.inst[1]; k++) {
        const id = 'i_' + it.g + '_' + k;
        const ex = S.txs.get(id);
        if (ex && (!ex.planned || newer)) continue;
        if (I.items.some(o => o.g === it.g && o.inst && o.inst[0] === k)) continue; // parcela já veio nesta mesma fatura
        const off = k - it.inst[0];
        puts.push({ ...t, id, date: C.dayIn(C.addMonths(f.close.slice(0, 7), off), +f.close.slice(8, 10)), payDate: C.dayIn(C.addMonths(f.due.slice(0, 7), off), +f.due.slice(8, 10)), inst: { n: k, t: it.inst[1], g: it.g }, planned: true, ts: Date.now() });
      }
    }
  }
  // compra parcelada estornada: remove parcelas previstas dela
  for (const it of I.items.filter(i => i.cancelled)) for (const t of txArr) if (t.planned && t.inst && t.inst.g === it.g) dels.push(t.id);
  if (f.prepaid) {
    const bank = (accts().find(x => x.type === 'bank') || accts()[0]).id;
    puts.push({ id: 'p_' + C.hash(a.id + '|' + f.due), type: 'pay', amount: f.prepaid.amount, date: f.prepaid.date, payDate: f.prepaid.date, acct: bank, desc: 'Adiantamento da fatura ' + a.name + ' de ' + dBr(f.due), target: { kind: 'fatura', acct: a.id, due: f.due }, src: 'fatura', ts: Date.now() });
  }
  // a fatura importada substitui o ajuste feito à mão pelo valor do banco
  if (!f.statement && f.due) for (const t of txArr) if (t.adj && t.acct === a.id && t.payDate && Math.abs(new Date(t.payDate) - new Date(f.due)) <= 6 * 864e5) dels.push(t.id);
  why(f.statement ? `Importou o extrato ${a.name}` : `Importou a fatura ${a.name} (vencimento ${dBr(f.due)})`);
  store.batch(puts, dels);
  if (f.statement && !a.bank) { S.cfg.accounts = accts().map(x => x.id === a.id ? { ...x, bank: f.bank } : x); learned = true; }
  if (f.balance) {
    // saldo por conta; o alerta usa a soma
    const bal = S.cfg.balances || (S.cfg.balances = {});
    if (!bal[a.id] || bal[a.id].date <= f.balance.date) bal[a.id] = { ...f.balance };
    const vs = Object.values(bal);
    S.cfg.cash = { value: C.r2(vs.reduce((x, b) => x + b.value, 0)), date: vs.map(b => b.date).sort()[0] };
    learned = true;
  }
  if (learned) saveCfg();
  const months = {}; for (const t of puts.filter(t => !t.planned)) months[t.date.slice(0, 7)] = (months[t.date.slice(0, 7)] || 0) + 1;
  const best = Object.entries(months).sort((x, y) => y[1] - x[1])[0];
  if (best) S.cur = best[0];
  S.imp = null; pdfBuf = null; S.view = 'mes'; S.mode = 'comp'; location.hash = '#mes';
  render();
  toast(`${puts.filter(t => !t.planned).length} lançamentos importados`);
}

/* ---------------- CSV ---------------- */
function csvRows() {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const rows = txArr.slice().sort((a, b) => a.date.localeCompare(b.date));
  return ['data;pagamento;tipo;descrição;categoria;conta;pessoa;valor;taxa;parcela;previsto;fixo']
    .concat(rows.map(t => [dBrY(t.date), dBrY(t.payDate), TYPE_LABEL[t.type] || t.type, q(t.desc), q(catOf(t)), q((acct(t.acct) || {}).name || ''), q(t.person || ''), String(t.amount.toFixed(2)).replace('.', ','), t.fee ? String((+t.fee).toFixed(2)).replace('.', ',') : '', t.inst ? t.inst.n + '/' + t.inst.t : '', t.planned ? 'sim' : '', t.fixed ? 'sim' : ''].join(';'))).join('\n');
}
function importCsv() {
  const txt = $('#csvTxt').value, card = $('#csvCard').value;
  let ok = 0, bad = 0; const puts = [];
  const bank = (accts().find(a => a.type === 'bank') || accts()[0]).id;
  for (const ln of txt.split(/\r?\n/)) {
    if (!ln.trim() || /^data;/i.test(ln)) continue;
    const p = ln.split(/[;\t]/).map(s => s.trim().replace(/^"|"$/g, '').replace(/""/g, '"'));
    let d = p[0] || '', m;
    if ((m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) d = m[3] + '-' + C.pad(m[2]) + '-' + C.pad(m[1]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { bad++; continue; }
    let t;
    if (/^(receita|despesa)$/i.test(p[1] || '')) {
      // formato da página antiga: data;tipo;descrição;categoria;forma;valor;fixo
      const v = C.parseVal(p[5]); if (!v && v !== 0) { bad++; continue; }
      const a = /cr[eé]dito/i.test(p[4]) ? card : bank, isIn = /receita/i.test(p[1]);
      t = { id: newId(), type: isIn ? 'in' : 'out', amount: isIn ? v : -v, date: d, desc: p[2] || '', cat: p[3] || 'Outros', acct: a, fixed: /sim/i.test(p[6] || ''), ts: Date.now() };
      if (!isIn && t.cat === 'Pix no cartão') { t.type = 'roll'; t.target = { kind: '?' }; t.fee = 0; delete t.cat; }
    } else {
      const v = C.parseVal(p[2]); if (!v) { bad++; continue; }
      t = { id: newId(), type: v < 0 ? 'out' : 'in', amount: Math.abs(v), date: d, desc: p[1] || '', cat: p[3] || 'Outros', acct: /cr[eé]dito/i.test(p[4] || '') ? card : bank, ts: Date.now() };
    }
    if (t.fixed) t.series = t.id;
    t.payDate = C.dueFor(acct(t.acct), d);
    puts.push(t); ok++;
  }
  if (puts.length) { why(`Importou planilha (${puts.length} lançamentos)`); store.batch(puts, []); }
  $('#csvMsg').textContent = `${ok} importados${bad ? `, ${bad} linhas ignoradas` : ''}.`;
  if (ok) $('#csvTxt').value = '';
}

/* ---------------- Formulário ---------------- */
const dlg = $('#dlg');
let F = { type: 'out', editing: null };
function fillSelect(sel, opts, val) { sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(l)}</option>`).join(''); }
function formSync() {
  const t = F.type, a = acct($('#fAcct').value), card = C.isCard(a);
  document.querySelectorAll('#fType button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.t === t); if (!['out', 'in'].includes(b.dataset.t)) b.hidden = !F.more && t !== b.dataset.t; });
  $('#fMore').hidden = !!F.more || !['out', 'in'].includes(t);
  $('#lCat').hidden = !(t === 'out' || t === 'in');
  if (!$('#lCat').hidden) { const cur = $('#fCat').value; const list = t === 'in' ? catsIn() : catsOut(); fillSelect($('#fCat'), list.map(c => [c, c]), list.includes(cur) ? cur : F.cat && list.includes(F.cat) ? F.cat : list[0]); }
  $('#gRoll').hidden = t !== 'roll';
  $('#lPerson').hidden = !(t === 'third' || t === 'recv');
  $('#gInst').hidden = !(card && (t === 'out' || t === 'third') && !F.editing);
  $('#lFixed').hidden = !(t === 'out' || t === 'in');
  $('#lApply').hidden = !(F.editing && F.editing.inst);
  $('#fHelp').textContent = {
    out: '',
    in: '',
    roll: 'Cartão usado para pagar fatura de outro cartão ou boleto de dívida. Só a taxa conta como gasto.',
    third: 'Alguém usou seu cartão. Conta na fatura e no limite, mas não nos seus gastos.',
    recv: 'A pessoa te pagou de volta. Não conta como receita; abate o que ela deve.',
  }[t];
  $('#fHelp').hidden = !$('#fHelp').textContent;
  const n = +$('#fInst').value || 1, v = C.parseVal($('#fVal').value);
  $('#fInstTxt').textContent = n > 1 && v > 0 ? `${n}x de ${fmt(C.r2(v / n))} (valor total)` : '';
  const d = $('#fDate').value;
  $('#fDue').textContent = card && d ? `Entra na fatura do ${a.name} que vence ${dBrY(C.dueFor(a, d))}.` : '';
}
function openForm(t, preset = {}) {
  F = { type: t ? t.type : preset.type || 'out', editing: t || null, cat: t ? t.cat : preset.cat, more: false };
  $('#fTitle').textContent = t ? 'Editar lançamento' : 'Novo lançamento';
  fillSelect($('#fAcct'), accts().map(a => [a.id, acctLabel(a)]), t ? t.acct : preset.acct || (accts().find(a => a.type === 'bank') || accts()[0]).id);
  fillSelect($('#fTarget'), [...accts().filter(C.isCard).map(a => ['f:' + a.id, 'Fatura do ' + a.name]), ['d', 'Boleto de dívida'], ['?', 'Definir depois']],
    t && t.target ? (t.target.kind === 'fatura' ? 'f:' + t.target.acct : t.target.kind === 'divida' ? 'd' : '?') : 'f:' + ((accts().find(C.isCard) || {}).id || ''));
  fillSelect($('#fInst'), Array.from({ length: 24 }, (_, i) => [String(i + 1), i ? (i + 1) + 'x' : 'À vista']), '1');
  $('#peopleList').innerHTML = [...new Set(txArr.filter(x => x.person).map(x => x.person))].map(p => `<option value="${esc(p)}">`).join('');
  $('#fVal').value = t ? t.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : preset.amount ? preset.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  $('#fDate').value = t ? t.date : preset.date || (today().startsWith(curYm()) ? today() : curYm() + '-01');
  $('#fDesc').value = t ? t.desc || '' : preset.desc || '';
  $('#fPerson').value = t ? t.person || '' : preset.person || '';
  $('#fGot').value = t && t.type === 'roll' && +t.fee > 0 ? (t.amount - t.fee).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  $('#fFixed').checked = !!(t && t.fixed);
  $('#fDel').hidden = !t; $('#fMsg').textContent = ''; $('#fImg').hidden = true; $('#fImg').disabled = false; $('#fImgMsg').hidden = true;
  formSync();
  if (t && t.cat) $('#fCat').value = t.cat;
  dlg.showModal();
  if (!t) $('#fVal').focus();
}
document.querySelectorAll('#fType button').forEach(b => b.addEventListener('click', () => { F.type = b.dataset.t; formSync(); }));
$('#fMore').addEventListener('click', () => { F.more = true; formSync(); });
['#fAcct', '#fDate', '#fInst', '#fVal'].forEach(s => $(s).addEventListener('input', formSync));
$('#fCancel').addEventListener('click', () => dlg.close());
// Preencher por imagem: lê o texto no aparelho e preenche o que achar; a pessoa confere e salva.
$('#fImg').addEventListener('click', () => { $('#fFile').value = ''; $('#fFile').click(); });
$('#fFile').addEventListener('change', async () => {
  const file = $('#fFile').files[0]; if (!file) return;
  const msg = $('#fImgMsg'), btn = $('#fImg'); msg.hidden = false;
  btn.disabled = true; msg.textContent = 'Preparando o leitor…';
  let r;
  try {
    r = await readAndParse(file, { today: today(), accounts: accts() }, m => { msg.textContent = m; });
  } catch (e) { console.error(e); btn.disabled = false; msg.textContent = 'Não consegui abrir o leitor. Verifique a internet na primeira vez e tente de novo.'; return; }
  btn.disabled = false;
  if (r.kind === 'lista') { msg.hidden = true; dlg.close(); openImgList(r); return; }
  if (!r.amount && !r.desc) { msg.textContent = 'Não consegui ler essa imagem. Tente um print mais nítido ou preencha à mão.'; return; }
  F.type = r.type; F.via = 'img';
  const learned = r.desc && (S.cfg.rules || {})[mkey(r.desc)];
  F.cat = learned && learned.startsWith('c:') ? resolveCat(learned.slice(2)) : r.cat ? resolveCat(r.cat) : F.cat;
  if (r.acct) $('#fAcct').value = r.acct;
  if (r.amount) $('#fVal').value = r.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  if (r.date) $('#fDate').value = r.date;
  if (r.desc) $('#fDesc').value = r.desc;
  formSync();
  if (F.cat && [...$('#fCat').options].some(o => o.value === F.cat)) $('#fCat').value = F.cat;
  if (r.inst > 1 && !$('#gInst').hidden) { $('#fInst').value = String(r.inst); formSync(); }
  const miss = [!r.amount && 'valor', !r.desc && 'descrição', !r.date && 'data', !r.acct && 'conta', r.type === 'out' && !F.cat && 'categoria'].filter(Boolean);
  const a = $('#fAcct').value, d0 = $('#fDate').value;
  const dup = r.amount && txArr.find(x => x.acct === a && Math.abs(Math.abs(x.amount) - r.amount) < 0.01 && Math.abs(new Date(x.date) - new Date(d0)) <= 864e5 * 2);
  msg.textContent = (dup ? `Atenção: já existe ${fmt(dup.amount)} em ${dBr(dup.date)} (${dup.desc || 'sem descrição'}) nessa conta. Pode ser repetido. ` : '')
    + 'Confira os dados e toque em Salvar.' + (miss.length ? ' Não achei: ' + miss.join(', ') + '.' : '');
});
$('#fDel').addEventListener('click', () => {
  const t = F.editing; if (!t) return;
  del(t.id); dlg.close(); toast('Lançamento excluído', () => { why('Desfez a exclusão de ' + txShort(t)); put(t); });
});
$('#form').addEventListener('submit', e => {
  e.preventDefault();
  const type = F.type, v = C.parseVal($('#fVal').value), date = $('#fDate').value, a = acct($('#fAcct').value);
  if (!v || (type !== 'out' && v < 0)) { $('#fMsg').textContent = type === 'out' ? 'Informe o valor (negativo se for estorno).' : 'Informe um valor maior que zero.'; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { $('#fMsg').textContent = 'Escolha a data.'; return; }
  const person = $('#fPerson').value.trim();
  if ((type === 'third' || type === 'recv') && !person) { $('#fMsg').textContent = 'Digite o nome da pessoa.'; return; }
  const old = F.editing || {};
  const t = { ...old, id: old.id || newId(), type, amount: v, date, desc: $('#fDesc').value.trim(), acct: a.id, ts: old.ts || Date.now() };
  for (const k of ['cat', 'target', 'person', 'fee', 'fixed']) delete t[k];
  if (type === 'out' || type === 'in') { t.cat = $('#fCat').value; if ($('#fFixed').checked) { t.fixed = true; t.series = old.series || t.id; } }
  if (type === 'roll') {
    const tv = $('#fTarget').value;
    if (tv.startsWith('f:')) { const ta = acct(tv.slice(2)); t.target = { kind: 'fatura', acct: ta.id, due: old.target && old.target.acct === ta.id && old.target.due ? old.target.due : C.nextDue(ta, date) }; }
    else t.target = { kind: tv === 'd' ? 'divida' : '?' };
    const got = C.parseVal($('#fGot').value);
    t.fee = got > 0 && got <= v ? C.r2(v - got) : 0;
  }
  if (type === 'third' || type === 'recv') t.person = person;
  if (F.via && !F.editing) t.via = F.via;
  // a data de pagamento só muda se mudou a data, a conta ou se não havia (fatura importada mantém o vencimento real)
  if (!old.payDate || old.date !== date || old.acct !== a.id || !old.src) t.payDate = C.dueFor(a, date);
  if (old.planned && (old.date !== date)) t.payDate = C.dueFor(a, date);
  const puts = [];
  const n = !F.editing && C.isCard(a) && (type === 'out' || type === 'third') ? +$('#fInst').value || 1 : 1;
  if (n > 1) {
    const g = C.hash(t.id), per = C.r2(v / n);
    for (let k = 1; k <= n; k++) {
      const d = C.dayIn(C.addMonths(date.slice(0, 7), k - 1), +date.slice(8, 10));
      puts.push({ ...t, id: k === 1 ? t.id : t.id + '_' + k, amount: k === n ? C.r2(v - per * (n - 1)) : per, date: k === 1 ? date : d, payDate: C.dueFor(a, k === 1 ? date : d), inst: { n: k, t: n, g }, planned: k > 1 });
    }
  } else puts.push(t);
  // aplicar tipo/categoria/pessoa às próximas parcelas
  if (F.editing && old.inst && $('#fApply').checked) {
    for (const x of txArr) if (x.planned && x.inst && x.inst.g === old.inst.g && x.id !== t.id) {
      const y = { ...x, type: t.type }; for (const k of ['cat', 'target', 'person']) { delete y[k]; if (t[k] !== undefined) y[k] = t[k]; }
      puts.push(y);
    }
  }
  store.batch(puts, []);
  dlg.close();
  if (!F.editing && !date.startsWith(curYm()) && S.view === 'mes' && S.mode === 'comp') S.cur = date.slice(0, 7);
  toast(F.editing ? 'Alterado' : n > 1 ? `Lançado em ${n} parcelas` : 'Lançado');
});

/* ---------------- Várias compras num print ---------------- */
const parcOf = x => { const m = String(x.parc || '').match(/^(\d+)\/(\d+)$/); return m && +m[2] > 1 && +m[1] < +m[2] ? [+m[1], +m[2]] : null; };
// compra parcelada vista no print: a parcela do print + as próximas como previstas (a importação da fatura troca pelas reais)
function ilInst(x, t, a) {
  const p = parcOf(x); if (!p || !C.isCard(a)) return [t];
  const [n, tt] = p, g = C.hash(t.id);
  t = { ...t, desc: String(t.desc || '').replace(/\s*-?\s*parcela\s*\d+\s*\/\s*\d+\s*$/i, '') };
  const out = [{ ...t, inst: { n, t: tt, g } }];
  for (let k = n + 1; k <= tt; k++) {
    const d = C.dayIn(C.addMonths(t.date.slice(0, 7), k - n), +t.date.slice(8, 10)), pd = C.dueFor(a, d);
    if (txArr.some(y => y.acct === a.id && y.payDate === pd && y.inst && y.inst.t === tt && Math.abs(y.amount - t.amount) < 0.025)) continue;
    out.push({ ...t, id: t.id + '_' + k, date: d, payDate: pd, inst: { n: k, t: tt, g }, planned: true });
  }
  return out;
}
function openImgList(r) {
  const rules = S.cfg.rules || {};
  const cardId = r.acct || (acct(S.cfg.ilAcct) ? S.cfg.ilAcct : (accts().find(C.isCard) || accts()[0]).id);
  S.il = { acct: cardId, cut: r.cut, paid: r.paid || 0, miss: r.miss || [], items: r.items.map(x => { const l = rules[mkey(x.desc)]; return { ...x, cat: resolveCat(l && l.startsWith('c:') ? l.slice(2) : x.cat || 'Outros'), ok: true, touched: false }; }) };
  renderImgList(true);
  const d = $('#det'); if (!d.open) d.showModal();
}
// Cada lançamento existente casa com uma compra só, a de data mais próxima
// (ex.: 3 marmitas iguais em dias seguidos e só 1 lançada → só 1 aparece como repetida).
function ilDups(items) {
  const day = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;
  const pairs = [];
  items.forEach((x, i) => { for (const t of txArr) if (t.acct === S.il.acct && Math.abs(Math.abs(t.amount) - Math.abs(x.amount)) < 0.01 && day(t.date, x.date) <= 3) pairs.push([day(t.date, x.date), i, t]); });
  pairs.sort((a, b) => a[0] - b[0]);
  const out = new Map(), usedT = new Set();
  for (const [d, i, t] of pairs) if (!out.has(i) && !usedT.has(t.id)) { out.set(i, { t, exact: d < 0.5 }); usedT.add(t.id); }
  // mesma compra (mesmo valor e dia) lançada à mão em OUTRO cartão/conta: provável conta errada → oferece mover
  items.forEach((x, i) => {
    if (out.has(i)) return;
    const t = txArr.find(t => t.acct !== S.il.acct && !t.src && !t.planned && t.type === 'out' && !usedT.has(t.id) && Math.abs(Math.abs(t.amount) - Math.abs(x.amount)) < 0.01 && day(t.date, x.date) < 0.5);
    if (t) { out.set(i, { t, other: true }); usedT.add(t.id); }
  });
  return out;
}
function renderImgList(first) {
  const I = S.il;
  const dups = ilDups(I.items);
  // mesma data = quase certeza de repetida (vem desmarcada); 1 a 3 dias = só um aviso (vem marcada)
  I.items.forEach((x, i) => { const m = dups.get(i); x.dup = m ? m.t : null; x.exact = !!(m && m.exact); x.other = !!(m && m.other); if (!x.touched) x.ok = !x.exact; });
  const n = I.items.filter(x => x.ok && !x.other).length, mv = I.items.filter(x => x.ok && x.other).length;
  const selName = (acct(I.acct) || {}).name || '';
  const body = `<label>Conta ou cartão<select id="ilAcct">${accts().map(a => `<option value="${esc(a.id)}"${a.id === I.acct ? ' selected' : ''}>${esc(acctLabel(a))}</option>`).join('')}</select></label>
    <p class="note">Achei ${I.items.length} compras. Confira as datas: "Ontem", "Sábado" etc. foram contadas a partir de hoje.${I.cut ? ` ${I.cut === 1 ? '1 compra cortada ou sem data no print ficou de fora' : I.cut + ' compras cortadas ou sem data no print ficaram de fora'}.` : ''}${I.paid ? ` ${I.paid === 1 ? '1 pagamento de fatura foi ignorado' : I.paid + ' pagamentos de fatura foram ignorados'} (não é gasto).` : ''}</p>${I.miss && I.miss.length ? `<p class="note" style="color:var(--acc)">Não consegui ler o valor de: <b>${I.miss.map(esc).join('</b>, <b>')}</b>. Lance ${I.miss.length === 1 ? 'essa' : 'essas'} à mão pelo +.</p>` : ''}
    ${I.items.map((x, i) => `<div class="il${x.ok ? '' : ' off'}"><label class="chk"><input type="checkbox" data-il="${i}"${x.ok ? ' checked' : ''}><span class="vl">${fmt(x.amount)}${x.amount < 0 ? ' (estorno)' : ''}${parcOf(x) && !x.dup && C.isCard(acct(I.acct) || {}) ? `<br><small>Parcela ${parcOf(x)[0]} de ${parcOf(x)[1]}: ${parcOf(x)[1] - parcOf(x)[0] === 1 ? 'a última também vai' : `as próximas ${parcOf(x)[1] - parcOf(x)[0]} também vão`} como previstas</small>` : ''}${x.dup ? `<br><small>${x.other ? `Já lançada no ${esc((acct(x.dup.acct) || {}).name || '?')} (${esc(x.dup.desc || 'sem descrição')}). ${x.ok ? `Vai ser movida para o ${esc(selName)}.` : 'Desmarcada: fica onde está.'}` : x.exact ? `Parece já lançada: ${esc(x.dup.desc || 'sem descrição')}` : `Tem uma parecida em ${dBr(x.dup.date)} (${esc(x.dup.desc || 'sem descrição')}), confira`}</small>` : ''}</span></label>
      <div class="g"><input data-ilt="${i}" value="${esc(x.desc)}" placeholder="Descrição" maxlength="80" aria-label="Descrição" style="grid-column:1/-1"><input type="date" data-ild="${i}" value="${x.date}" aria-label="Data"><select data-ilc="${i}" aria-label="Categoria">${catsOut().map(c => `<option${c === x.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div></div>`).join('')}
    <button class="go" id="ilSave" style="width:100%;margin-top:14px"${n || mv ? '' : ' disabled'}>${[n ? `Lançar ${n} ${n === 1 ? 'compra' : 'compras'}` : '', mv ? `${n ? 'mover' : 'Mover'} ${mv} para o ${esc(selName)}` : ''].filter(Boolean).join(' e ') || 'Nenhuma marcada'}</button>`;
  S.detKey = null; S.detBack = null;
  const top = $('.detw').scrollTop;
  $('#detT').textContent = 'Compras do print'; $('#detB').innerHTML = body;
  if (first) { $('#detB').scrollTop = 0; $('.detw').scrollTop = 0; } else $('.detw').scrollTop = top;
}
$('#detB').addEventListener('change', e => {
  const el = e.target, I = S.il; if (!I) return;
  if (el.id === 'ilAcct') { I.acct = el.value; renderImgList(); return; }
  if (el.dataset.il) { const x = I.items[+el.dataset.il]; x.ok = el.checked; x.touched = true; renderImgList(); return; }
  if (el.dataset.ild) { const x = I.items[+el.dataset.ild]; if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) { x.date = el.value; renderImgList(); } return; }
  if (el.dataset.ilc) { I.items[+el.dataset.ilc].cat = el.value; }
  if (el.dataset.ilt) { I.items[+el.dataset.ilt].desc = el.value.trim(); }
});
$('#detB').addEventListener('click', e => {
  if (e.target.id !== 'ilSave' || !S.il) return;
  const I = S.il, a = acct(I.acct), now = Date.now();
  const puts = I.items.filter(x => x.ok && !x.other).flatMap((x, k) => ilInst(x, { id: newId() + k, type: 'out', amount: x.amount, date: x.date, desc: x.desc, acct: a.id, cat: x.cat, ts: now + k, via: 'img', payDate: C.dueFor(a, x.date) }, a));
  const moved = I.items.filter(x => x.ok && x.other && x.dup).map(x => ({ ...x.dup, acct: a.id, payDate: C.dueFor(a, x.dup.date) }));
  puts.push(...moved);
  if (!puts.length) return;
  const nn0 = puts.filter(t => !t.planned).length - moved.length;
  why([nn0 ? `Lançou ${nn0} ${nn0 === 1 ? 'compra' : 'compras'} por print no ${a.name}` : '', moved.length ? `moveu ${moved.length} de outro cartão para o ${a.name}` : ''].filter(Boolean).join(' e ').replace(/^./, m => m.toUpperCase()));
  if (S.cfg.ilAcct !== a.id) { S.cfg.ilAcct = a.id; store.putCfg(S.cfg); }
  store.batch(puts, []);
  S.il = null; $('#det').close();
  const nn = puts.filter(t => !t.planned).length - moved.length;
  toast([nn ? `Lançadas ${nn} ${nn === 1 ? 'compra' : 'compras'}` : '', moved.length ? `${moved.length} ${moved.length === 1 ? 'movida' : 'movidas'} para o ${a.name}` : ''].filter(Boolean).join(' e '));
});

/* ---------------- Eventos ---------------- */
$('#add').addEventListener('click', () => $('#addm').showModal());
$('#addm').addEventListener('click', e => {
  const b = e.target.closest('[data-add]'); if (e.target === $('#addm')) { $('#addm').close(); return; } if (!b) return;
  $('#addm').close();
  if (b.dataset.add === 'hand') openForm();
  else if (b.dataset.add === 'img') { openForm(); $('#fFile').value = ''; $('#fFile').click(); }
  else if (b.dataset.add === 'pdf') $('#pdfIn').click();
  else if (b.dataset.add === 'loan') openLoan();
});
$('#prev').addEventListener('click', () => { S.cur = C.addMonths(S.cur, -1); render(); });
$('#next').addEventListener('click', () => { S.cur = C.addMonths(S.cur, 1); render(); });
$('#now').addEventListener('click', () => { S.cur = today().slice(0, 7); render(); });
window.addEventListener('hashchange', route);
function route() {
  const v = location.hash.slice(1);
  S.view = ['mes', 'fat', 'hist', 'mais'].includes(v) ? v : 'mes';
  if (S.view !== 'hist') S.hn = 0;
  if (S.imp && !S.imp.loading) S.imp = null;
  render(); window.scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const fg = e.target.closest('[data-fig]'); if (fg) { openDet(fg.dataset.fig, !!fg.dataset.back); return; }
  const so = e.target.closest('[data-sort]'); if (so) { S.sort = so.dataset.sort; try { localStorage.setItem('financas.sort', S.sort); } catch (_) { } render(); return; }
  const sm = e.target.closest('[data-sum]'); if (sm) { openSum(sm.dataset.sum); return; }
  const hl = e.target.closest('[data-hlog]'); if (hl) { const en = (S.log || []).find(x => x.id === hl.dataset.hlog); if (en) { const l = en.ids.map(id => S.txs.get(id)).filter(Boolean); showDet(en.text, `${(en.lines || []).length > 1 ? `<details class="dg"><summary><span>O que mudou (${en.lines.length})</span></summary><ul>${en.lines.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}<h3 class="askh">Lançamentos (toque para editar)</h3>${txTable(l)}`); } return; }
  const cd = e.target.closest('[data-card]'); if (cd) { openCard(cd.dataset.card); return; }
  const my = e.target.closest('[data-myear]'); if (my) { openMonths(my.dataset.myear); return; }
  if (e.target.closest('#period')) { openMonths(curYm().slice(0, 4)); return; }
  const el = e.target.closest('[data-act],[data-cat],[data-id],[data-ym],[data-recv],[data-edit],[data-delacct],[data-catdel],[data-facct],[data-bill],[data-cacct],[data-sacct]');
  if (!el) return;
  if (el.dataset.facct) { S.fa = S.fa === el.dataset.facct ? '' : el.dataset.facct; if ($('#det').open) $('#det').close(); render(); return; }
  if (el.dataset.bill) { openBill(el.dataset.bill); return; }
  if (el.dataset.cacct) { openCashAcct(el.dataset.cacct); return; }
  if (el.dataset.sacct) { openSpendAcct(el.dataset.sacct); return; }
  if (el.dataset.cat) { S.fc = S.fc === el.dataset.cat ? '' : el.dataset.cat; render(); const l = $('#list'); if (l && S.fc) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (el.dataset.id && el.dataset.id.startsWith('proj_')) {
    const t = txFor(curYm()).find(x => x.id === el.dataset.id); if (!t) return;
    if (confirm(`Lançar agora "${t.desc || t.cat}" de ${fmt(t.amount)} em ${dBr(t.date)}? (Use quando já tiver acontecido.)`)) {
      const n = { ...t, id: newId(), ts: Date.now() }; delete n.projected; delete n.src; put(n); toast('Fixo lançado');
    }
    return;
  }
  if (el.dataset.id) {
    const t = S.txs.get(el.dataset.id); if (!t) return;
    if ($('#det').open) $('#det').close();
    if (t.type === 'pay') { if (confirm('Excluir este adiantamento de fatura?')) { del(t.id); toast('Excluído', () => { why('Desfez a exclusão de ' + txShort(t)); put(t); }); } return; }
    openForm(t); return;
  }
  if (el.dataset.edit) { const t = S.txs.get(el.dataset.edit); if (t) openForm(t); return; }
  if (el.dataset.ym) { S.cur = el.dataset.ym; if ($('#det').open) $('#det').close(); if (location.hash === '#mes') render(); else location.hash = '#mes'; return; }
  if (el.dataset.recv) { openForm(null, { type: 'recv', person: el.dataset.recv }); return; }
  if (el.dataset.delacct) { askDelAcct(el.dataset.delacct); return; }
  if (el.dataset.catdel) { askDelCat(el.dataset.catdel, el.dataset.name); return; }
  const act = el.dataset.act;
  if (act === 'pdf') $('#pdfIn').click();
  else if (act === 'estornos') { S.ft = 'est'; render(); const l = $('#list'); if (l) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (act === 'clearf') { S.fc = ''; S.fa = ''; render(); }
  else if (act === 'loansave') {
    const L = S.imp.loan, id = 'l_' + (L.contrato || C.hash(L.name));
    const { items, loan, ...rest } = L;
    S.cfg.loans = [...(S.cfg.loans || []).filter(x => x.id !== id), { ...rest, id }];
    saveCfg(true); S.imp = null; location.hash = '#mes'; toast('Financiamento salvo'); render();
  }
  else if (act === 'impclose') { S.imp = null; pdfBuf = null; render(); }
  else if (act === 'impgo') doImport();
  else if (act === 'pw') openPdf($('#pw').value);
  else if (act === 'fixed') {
    const ym = curYm(), fx = pendingFixed(ym);
    why(`Lançou ${fx.length} fixos de ${mName(ym)}`);
    store.batch(fx.map(f => { const d = C.dayIn(ym, +f.date.slice(8, 10)); return { ...f, id: newId(), date: d, payDate: C.dueFor(acct(f.acct), d), series: f.series || f.id, ts: Date.now(), src: undefined }; }), []);
    toast(fx.length + ' fixos lançados');
  }
  else if (act === 'cash') { location.hash = '#mais'; setTimeout(() => $('#cashVal') && $('#cashVal').focus(), 50); }
  else if (act === 'savecash') { const v = C.parseVal($('#cashVal').value); S.cfg.cash = isFinite(v) ? { value: v, date: today() } : null; S.cfg.balances = {}; saveCfg(true); toast('Saldo salvo'); render(); }
  else if (act === 'newacct') { S.cfg.accounts = [...accts(), { id: 'a' + Date.now().toString(36), name: 'Novo cartão', type: 'card', closeDay: 30, dueDay: 10, limit: 0 }]; saveCfg(true); render(); }
  else if (act === 'mup') moveMes(el.dataset.k, -1);
  else if (act === 'mdown') moveMes(el.dataset.k, 1);
  else if (act === 'mreset') { delete S.cfg.mesOrder; delete S.cfg.mesHide; store.putCfg(S.cfg); toast('Ordem padrão'); render(); }
  else if (act === 'impskip') { S.cfg.impSkip = { ...(S.cfg.impSkip || {}), [el.dataset.aid]: el.dataset.due }; store.putCfg(S.cfg); toast('Lembrete dispensado até a próxima fatura'); render(); }
  else if (act === 'parc') openParc();
  else if (act === 'plan') showDet('Meu plano', `<div class="plantxt">${esc(S.cfg.plan || '')}</div><div class="tools" style="margin-top:14px"><button data-act="planedit">Editar o plano</button></div>`);
  else if (act === 'planedit') { $('#det').close(); location.hash = '#mais'; setTimeout(() => $('#planTxt') && $('#planTxt').focus(), 80); }
  else if (act === 'plansave') { S.cfg.plan = $('#planTxt').value.trim(); why('Atualizou o plano'); saveCfg(true); toast('Plano salvo'); }
  else if (act === 'loansave2') saveLoan();
  else if (act === 'syncform') syncForm(el.dataset.k);
  else if (act === 'syncsave') syncSave(el.dataset.k);
  else if (act === 'restform') restForm(el.dataset.k, el.dataset.total);
  else if (act === 'restsave') restSave(el.dataset.k);
  else if (act === 'restdel') { const t = S.txs.get(el.dataset.k); if (t) { why('Desfez o pagamento parcial: ' + t.desc); del(t.id); const k = t.target.acct + '|' + t.target.due; toast('Desfeito'); setTimeout(() => openBill(k), 50); } }
  else if (act === 'editcard') { $('#det').close(); location.hash = '#mais'; }
  else if (act === 'histmore') { S.hn = (S.hn || 0) + 1; render(); }
  else if (act === 'addcat') addCat(el.dataset.k);
  else if (act === 'delcatok') doDelCat(el.dataset.k, el.dataset.name, $('#delTo').value);
  else if (act === 'delacctok') doDelAcct(el.dataset.aid, $('#delTo').value);
  else if (act === 'csvimp') importCsv();
  else if (act === 'csvexp') { const b = new Blob(['﻿' + csvRows()], { type: 'text/csv;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'financas-' + today() + '.csv'; document.body.appendChild(a); a.click(); a.remove(); }
  else if (act === 'csvcopy') navigator.clipboard.writeText(csvRows()).then(() => toast('CSV copiado'), () => toast('Não deu para copiar; use Baixar CSV.'));
  else if (act === 'logout') store.logout();
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr.tx,[data-fig],.it,[data-sum],[data-card],#period,.tapc,[data-hlog]')) e.target.click(); if (e.key === 'Enter' && e.target.id === 'pw') openPdf(e.target.value); });
document.addEventListener('input', e => {
  if (e.target.id === 'q') { S.q = e.target.value; const l = $('#list'); if (l) l.innerHTML = listHtml(S.mode === 'comp' ? C.compMonth(txFor(curYm()), curYm()).list : C.cashMonth(txFor(curYm()), accts(), curYm()).list, S.mode === 'cash' ? 'payDate' : 'date'); }
  if (e.target.dataset.pp) S.imp.items[+e.target.dataset.pp].person = e.target.value;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'ft') { S.ft = t.value; render(); }
  else if (t.id === 'fc') { S.fc = t.value; render(); }
  else if (t.id === 'fa') { S.fa = t.value; render(); }
  else if (t.dataset.mshow) { const h = new Set(mesHidden()); if (t.checked) h.delete(t.dataset.mshow); else h.add(t.dataset.mshow); S.cfg.mesHide = [...h]; store.putCfg(S.cfg); render(); }
  else if (t.dataset.catren) renameCat(t.dataset.catren, t.dataset.old, t);
  else if (t.dataset.bud) { const v = C.parseVal(t.value); if (v > 0) S.cfg.budgets[t.dataset.bud] = v; else delete S.cfg.budgets[t.dataset.bud]; saveCfg(); render(); }
  else if (t.dataset.loancash) { const v = C.parseVal(t.value); S.loanCash = { ...(S.loanCash || {}), [t.dataset.loancash]: v > 0 ? v : 0 }; render(); }
  else if (t.dataset.pi) { S.imp.items[+t.dataset.pi].on = t.checked; renderImport(); }
  else if (t.dataset.pc) { const it = S.imp.items[+t.dataset.pc], wasX = it.choice.startsWith('x:'), isX = t.value.startsWith('x:'); it.choice = t.value; if (isX) it.on = false; else if (wasX && !it.dup) it.on = true; renderImport(); }
  else if (t.id === 'impAcct') {
    if (t.value === '+') { const id = 'a' + Date.now().toString(36); const F0 = S.imp.f; S.cfg.accounts = [...accts(), F0.acctType ? { id, name: F0.acctType === 'bank' ? 'Conta ' + F0.bank : F0.bank, type: F0.acctType, bank: F0.bank } : { id, name: F0.bank, type: 'card', closeDay: +F0.close.slice(8, 10), dueDay: +F0.due.slice(8, 10), limit: 0 }]; saveCfg(true); S.imp.acct = id; }
    else S.imp.acct = t.value;
    buildImportItems(); renderImport();
  }
});
$('#pdfIn').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; pdfBuf = new Uint8Array(await f.arrayBuffer()); openPdf(); });
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-acct]'); if (!f) return;
  e.preventDefault();
  const fd = new FormData(f), id = f.dataset.acct;
  const num = k => { const v = C.parseVal(fd.get(k)); return isFinite(v) && v > 0 ? v : null; };
  S.cfg.accounts = accts().map(a => a.id !== id ? a : cleanObj({ id, bank: a.bank, name: String(fd.get('name') || a.name).trim(), type: fd.get('type'), closeDay: num('closeDay') || a.closeDay || 30, dueDay: num('dueDay') || a.dueDay || 10, limit: a.limit || 0, rateRot: a.rateRot, rateParc: a.rateParc }));
  saveCfg(true); toast('Conta salva'); render();
});

/* ---------------- Início ---------------- */
// Uma vez só: ajusta categorias antigas do veículo (Transporte, Carro/Moto, Manutenção, Financiamento…).
let migDone = false;
function vehCat(txt, fallback) { const c = catFromText(txt); return vehCats().includes(c) ? c : fallback; }
const OLD_VEH = { 'Carro/Moto': 'm', 'Manutenção': 'Manutenção do veículo', 'Financiamento do veículo': 'Transporte', 'Documentos e seguro': 'Transporte' };
function newVehCat(cat, txt, old1) {
  if (cat === 'Carro/Moto') return /FINANC|DETRAN|IPVA|LICENCIAMENTO|SEGURO/i.test(txt) ? 'Transporte' : vehCat(txt, 'Manutenção do veículo');
  if (OLD_VEH[cat]) return OLD_VEH[cat];
  if (cat === 'Transporte' && old1) return vehCat(txt, null);
  return null;
}
function migrateVeic() {
  if (migDone || !S.cfg || S.cfg.migVeic3 || !S.txLive || !S.cfgLive || !S.txs.size) return;
  migDone = true;
  const old1 = !S.cfg.migVeic, puts = [];
  for (const t of S.txs.values()) {
    if (t.type !== 'out' && t.type !== 'third') continue;
    const c = newVehCat(t.cat, (t.orig || '') + ' ' + (t.desc || ''), old1);
    if (c && c !== t.cat) puts.push({ ...t, cat: c });
  }
  const rules = { ...(S.cfg.rules || {}) };
  for (const k of Object.keys(rules)) { const c = rules[k].startsWith('c:') && newVehCat(rules[k].slice(2), k, old1); if (c) rules[k] = 'c:' + c; }
  const budgets = { ...(S.cfg.budgets || {}) };
  for (const k of ['Carro/Moto', 'Manutenção']) if (budgets[k]) { budgets['Veículo'] = (budgets['Veículo'] || 0) + budgets[k]; delete budgets[k]; }
  for (const k of ['Financiamento do veículo', 'Documentos e seguro']) delete budgets[k];
  S.cfg = { ...S.cfg, rules, budgets, migVeic: true, migVeic3: true };
  noLog++; store.putCfg(S.cfg);
  if (puts.length) store.batch(puts);
  noLog--;
}
function onTx(map, meta) {
  S.txs = map; S.txLive = !meta.fromCache; setTimeout(migrateVeic, 0);
  if (store.kind === 'firebase') status(!navigator.onLine ? 'Sem internet · salvo no aparelho' : meta.pending ? 'Salvando…' : meta.fromCache ? 'Sincronizando…' : 'Sincronizado');
  else status('Modo local (só neste aparelho)');
  S.ready = !!S.cfg; render();
}
function onCfg(c, fromCache) {
  if (!fromCache) { S.cfgLive = true; setTimeout(migrateVeic, 0); }
  if (c) { S.cfg = c; lastCfg = cleanObj(c); }
  else if (!fromCache) { S.cfg = normCfg(null); store.putCfg(S.cfg); }
  else if (!S.cfg) S.cfg = normCfg(null);
  S.ready = true; render();
}
function onErr(e) {
  console.error(e);
  if (e && e.code === 'permission-denied') { $('#login').hidden = false; $('#loginMsg').textContent = 'Esta conta Google não tem acesso a estes dados. Entre com a conta dona do app.'; }
  else status('Erro de sincronização (' + (e && e.code || 'erro') + ')');
}
function loginError(e) {
  if (!e) return;
  const m = { 'auth/unauthorized-domain': 'Este endereço ainda não foi autorizado no Firebase (Authentication → Configurações → Domínios autorizados).', 'auth/popup-closed-by-user': 'Login cancelado.', 'auth/network-request-failed': 'Sem conexão com a internet.' }[e.code];
  $('#loginMsg').textContent = m || 'Não consegui entrar (' + (e.code || e.message) + ').';
}
window.addEventListener('online', () => status('Sincronizando…'));
window.addEventListener('offline', () => status('Sem internet · salvo no aparelho'));

S.cur = today().slice(0, 7);
try { S.sort = localStorage.getItem('financas.sort') || ''; } catch (_) { }
store = new URLSearchParams(location.search).has('local') ? localStore() : fireStore();
{ const b = store.batch, c = store.putCfg;
  store.batch = (puts = [], dels = []) => { logTx(puts, dels); return b(puts, dels); };
  store.putCfg = cfg => { logCfg(cfg); return c(cfg); }; }
let started = false;
store.start(u => {
  S.user = u;
  if (!u) { $('#login').hidden = false; return; }
  $('#login').hidden = true;
  if (started) return; started = true;
  store.subscribe(onTx, onCfg, onErr);
  route();
}, loginError).catch(e => { console.error(e); $('#login').hidden = false; $('#loginMsg').textContent = 'Não consegui carregar o app. Verifique a internet.'; });
$('#loginBtn').addEventListener('click', () => { $('#loginMsg').textContent = 'Abrindo o Google…'; store.login().catch(loginError); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Versão nova publicada: o app procura ao abrir/voltar e recarrega sozinho quando ela chega.
  const hadCtrl = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => { });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => { }); });
  }).catch(() => { });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.version) { S.swv = e.data.version.replace(/\D+/g, ''); const el = $('#appVer'); if (el) el.textContent = 'Versão ' + S.swv; } });
  navigator.serviceWorker.ready.then(r => r.active && r.active.postMessage('version')).catch(() => { });
}
