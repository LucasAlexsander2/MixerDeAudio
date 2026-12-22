// Testes da lógica sem DOM do Stream Dock (Fase 19b): operações de layout, histórico, validação e resumo de import.
// Rodar: node --test tools/testes/
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const base = path.resolve(import.meta.dirname, '../../MixerDeAudio/Remote/Web/app/js/dock');
const L = await import(pathToFileURL(path.join(base, 'layout.js')).href);
const H = await import(pathToFileURL(path.join(base, 'historico.js')).href);

function congelar(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(congelar); }
  return o;
}
// Os testes da 19b usam só a página "Geral" do layout padrão (a página "Painel" da 19c tem teste próprio em dock-widgets.test.mjs).
const padrao = () => {
  const l = L.layoutPadrao();
  return congelar({ ...l, paginas: l.paginas.filter((p) => p.id === 'p1'), controles: l.controles.filter((c) => c.pagina === 'p1') });
};
const ids = (l, p = 'p1') => L.controlesDaPagina(l, p).map((c) => c.id);
const ordens = (l, p) => L.controlesDaPagina(l, p).map((c) => c.ordem);

test('adicionar: tecla no fim da página, slider 2x1, nome da lista cadastrada, sem mutar', () => {
  const l = padrao();
  const n = L.adicionar(l, 'p1', 'pp', [], 'c-novo');
  assert.equal(l.controles.length, 8);
  assert.equal(n.controles.length, 9);
  const c = n.controles.find((x) => x.id === 'c-novo');
  assert.deepEqual([c.tipo, c.w, c.h, c.ordem, c.icone], ['acao', 1, 1, 8, 'play']);
  const s = L.adicionar(l, 'p1', 'vol', [], 'c-s');
  assert.deepEqual([s.controles.at(-1).w, s.controles.at(-1).tipo], [2, 'slider']);
  const a = L.adicionar(l, 'p1', 'app:1', [{ id: 'app:1', tipo: 'app', nome: 'Spotify' }], 'c-a');
  assert.equal(a.controles.at(-1).nome, 'Spotify');
  assert.equal(a.controles.at(-1).icone, 'app');
  assert.equal(L.adicionar(l, 'inexistente', 'pp'), l);
  assert.equal(L.adicionar(l, 'p1', 'Ação Inválida!'), l);
});

test('adicionar: limite de 60 controles por página', () => {
  let l = padrao();
  while (l.controles.length < 60) l = L.adicionar(l, 'p1', 'pp');
  assert.equal(l.controles.length, 60);
  congelar(l);
  assert.equal(L.adicionar(l, 'p1', 'pp'), l);
  // outra página ainda aceita
  const l2 = L.adicionarPagina(l, 'Outra', 'p2');
  assert.equal(L.adicionar(l2, 'p2', 'pp').controles.length, 61);
});

test('remover: tira e renumera; id inexistente não muda', () => {
  const l = padrao();
  const n = L.remover(l, 'c-brilho');
  assert.equal(n.controles.length, 7);
  assert.deepEqual(ordens(n, 'p1'), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(l.controles.length, 8);
  assert.equal(L.remover(l, 'nao-existe'), l);
});

test('duplicar: logo após o original, id novo, ordem renumerada', () => {
  const l = padrao();
  const n = L.duplicar(l, 'c-vol', 'c-copia');
  assert.deepEqual(ids(n).slice(0, 3), ['c-vol', 'c-copia', 'c-brilho']);
  assert.deepEqual(ordens(n, 'p1'), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const copia = n.controles.find((c) => c.id === 'c-copia');
  assert.equal(copia.acao, 'vol');
  assert.equal(L.duplicar(l, 'nao-existe'), l);
  // id gerado é válido para o `validar`
  const g = L.duplicar(l, 'c-vol');
  assert.equal(L.validar(g).controles.length, 9);
});

test('mover: reordena só na página e renumera 0..n', () => {
  const l = padrao();
  const n = L.mover(l, 'c-vol', 3);
  assert.deepEqual(ids(n).slice(0, 4), ['c-brilho', 'c-mudo', 'c-mic', 'c-vol']);
  assert.deepEqual(ordens(n, 'p1'), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(ids(L.mover(l, 'c-bloq', 0)).slice(0, 2), ['c-bloq', 'c-vol']);
  assert.equal(L.mover(l, 'c-vol', 0), l); // mesma posição
  assert.deepEqual(ids(L.mover(l, 'c-vol', 99)).at(-1), 'c-vol'); // limitado ao fim
  // outra página não é afetada
  let m = L.adicionarPagina(l, 'B', 'p2');
  m = L.adicionar(m, 'p2', 'pp', [], 'x1');
  m = L.adicionar(m, 'p2', 'ant', [], 'x2');
  const r = L.mover(m, 'x2', 0);
  assert.deepEqual(ids(r, 'p2'), ['x2', 'x1']);
  assert.deepEqual(ids(r, 'p1'), ids(m, 'p1'));
});

test('editar: campos passam pela normalização; id, pagina e ordem não mudam', () => {
  const l = padrao();
  const n = L.editar(l, 'c-pp', { nome: '  Tocar  ', cor: 'c3', w: 2, h: 2, id: 'hack', pagina: 'px', ordem: 99 });
  const c = n.controles.find((x) => x.id === 'c-pp');
  assert.deepEqual([c.nome, c.cor, c.w, c.h, c.pagina, c.ordem], ['Tocar', 'c3', 2, 2, 'p1', 4]);
  const d = L.editar(l, 'c-pp', { nome: 'x'.repeat(40), cor: '#ff0000', w: 7 });
  const c2 = d.controles.find((x) => x.id === 'c-pp');
  assert.equal(c2.nome.length, 24);
  assert.equal(c2.cor, '');
  assert.equal(c2.w, 1);
  assert.equal(L.editar(l, 'c-pp', { nome: 'Play' }), l); // sem mudança real
  assert.equal(L.editar(l, 'nao-existe', { nome: 'a' }), l);
  assert.equal(L.editar(l, 'c-pp', { acao: 'MAIÚSCULA' }), l);
});

test('editar: trocar ação troca tipo e o ícone/nome padrão; ícone escolhido fica', () => {
  const l = padrao();
  const n = L.editar(l, 'c-pp', { acao: 'mic' });
  const c = n.controles.find((x) => x.id === 'c-pp');
  assert.deepEqual([c.acao, c.tipo, c.icone, c.nome], ['mic', 'toggle', 'mic', 'Mic']);
  const p = L.editar(L.editar(l, 'c-pp', { icone: 'gear' }), 'c-pp', { acao: 'vol' });
  const c2 = p.controles.find((x) => x.id === 'c-pp');
  assert.deepEqual([c2.tipo, c2.icone], ['slider', 'gear']);
  const cad = L.editar(l, 'c-pp', { acao: 'site:2' });
  assert.deepEqual([cad.controles.find((x) => x.id === 'c-pp').tipo, cad.controles.find((x) => x.id === 'c-pp').icone], ['acao', 'globe']);
});

test('editar: vertical só vale em slider', () => {
  const l = padrao();
  assert.equal(L.editar(l, 'c-vol', { vertical: true }).controles.find((c) => c.id === 'c-vol').vertical, true);
  assert.equal(L.editar(l, 'c-pp', { vertical: true }), l);
  // trocar um slider vertical para ação apaga a orientação
  const v = L.editar(l, 'c-vol', { vertical: true });
  assert.equal(L.editar(v, 'c-vol', { acao: 'pp' }).controles.find((c) => c.id === 'c-vol').vertical, false);
});

test('páginas: adicionar, limite de 8, renomear, mover', () => {
  let l = padrao();
  l = L.adicionarPagina(l, 'Jogos', 'p2');
  assert.deepEqual(l.paginas.map((p) => p.nome), ['Geral', 'Jogos']);
  assert.equal(L.adicionarPagina(padrao(), '').paginas[1].nome, 'Página 2');
  let cheio = padrao();
  for (let i = 0; i < 10; i++) cheio = L.adicionarPagina(cheio, 'P' + i);
  assert.equal(cheio.paginas.length, 8);
  assert.equal(L.adicionarPagina(cheio, 'x'), cheio);
  const r = L.renomearPagina(l, 'p2', 'y'.repeat(50));
  assert.equal(r.paginas[1].nome.length, 24);
  assert.equal(L.renomearPagina(l, 'p2', '   '), l);
  assert.deepEqual(L.moverPagina(l, 'p2', 0).paginas.map((p) => p.id), ['p2', 'p1']);
  assert.equal(L.moverPagina(l, 'p1', 0), l);
  assert.equal(l.paginas.length, 2);
});

test('removerPagina: leva os controles e nunca remove a última', () => {
  let l = L.adicionarPagina(padrao(), 'B', 'p2');
  l = L.adicionar(l, 'p2', 'pp', [], 'x1');
  const n = L.removerPagina(l, 'p2');
  assert.deepEqual(n.paginas.map((p) => p.id), ['p1']);
  assert.equal(n.controles.some((c) => c.pagina === 'p2'), false);
  assert.equal(n.controles.length, 8);
  assert.equal(L.removerPagina(n, 'p1'), n);
  assert.equal(L.removerPagina(l, 'nao-existe'), l);
  assert.equal(l.controles.length, 9);
});

test('validar: cor #ff0000 é descartada; só c0 a c7 passam; ordem é renumerada', () => {
  const bruto = {
    v: 1, paginas: [{ id: 'p1', nome: 'G' }],
    controles: [
      { id: 'a', acao: 'pp', pagina: 'p1', ordem: 7, cor: '#ff0000' },
      { id: 'b', acao: 'ant', pagina: 'p1', ordem: 2, cor: 'c5', extra: 'x' },
      { id: 'c', acao: 'prox', pagina: 'p1', ordem: 2, cor: 'c9' },
    ],
  };
  const v = L.validar(bruto);
  assert.equal(v.controles.find((c) => c.id === 'a').cor, '');
  assert.equal(v.controles.find((c) => c.id === 'b').cor, 'c5');
  assert.equal(v.controles.find((c) => c.id === 'c').cor, '');
  assert.deepEqual(L.controlesDaPagina(v, 'p1').map((c) => c.id), ['b', 'c', 'a']);
  assert.deepEqual(ordens(v, 'p1'), [0, 1, 2]);
  assert.equal('extra' in v.controles[0], false);
});

test('validar: tamanhos, textos, limites e rejeições', () => {
  assert.equal(L.validar(null), null);
  assert.equal(L.validar([]), null);
  assert.equal(L.validar({ v: 2, paginas: [], controles: [] }), null);
  assert.equal(L.validar({ v: 1, paginas: [], controles: [] }), null);
  const paginas = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, nome: 'n' }));
  const controles = Array.from({ length: 80 }, (_, i) => ({ id: 'c' + i, acao: 'pp', pagina: 'p0', w: 5, h: 0, nome: 'z'.repeat(60) }));
  const v = L.validar({ v: 1, paginas, controles });
  assert.equal(v.paginas.length, 8);
  assert.equal(v.controles.length, 60);
  assert.deepEqual([v.controles[0].w, v.controles[0].h, v.controles[0].nome.length], [1, 1, 24]);
});

test('exportar e importar: ida e volta; arquivo de outro app é recusado', () => {
  const l = L.adicionar(padrao(), 'p1', 'app:99', [], 'c-x');
  const json = JSON.parse(JSON.stringify(L.paraExportar(l), null, 2));
  assert.deepEqual([json.app, json.v], ['stream-dock', 1]);
  assert.deepEqual(L.validarImport(json), L.validar(l));
  assert.equal(L.validarImport({ ...json, app: 'outro' }), null);
  assert.equal(L.validarImport({ v: 1, paginas: json.paginas, controles: json.controles }), null);
});

test('resumoImport: descartados e indisponíveis; nunca depende de criar ação', () => {
  const bruto = {
    app: 'stream-dock', v: 1,
    paginas: [{ id: 'p1', nome: 'A' }, { id: 'p1', nome: 'repetida' }, { id: 'p2', nome: 'B' }],
    controles: [
      { id: 'a', acao: 'pp', pagina: 'p1' },
      { id: 'b', acao: 'app:99', pagina: 'p1' },
      { id: 'c', acao: 'site:1', pagina: 'p2' },
      { id: 'd', acao: 'INVALIDA', pagina: 'p1' },
      { id: 'e', acao: 'xyz', pagina: 'p2' },
    ],
  };
  const v = L.validarImport(bruto);
  const r = L.resumoImport(bruto, v, [{ id: 'site:1', tipo: 'site', nome: 'Site' }]);
  assert.deepEqual(r, { paginas: 2, controles: 4, descartados: 2, indisponiveis: 2 }); // app:99 e xyz
  assert.equal(L.resumoImport(bruto, v, null).indisponiveis, 3);
  assert.equal(L.resumoImport({}, { paginas: [], controles: [] }, []).controles, 0);
});

test('histórico: empilha, desfaz em ordem e não muda o anterior', () => {
  const h0 = H.vazio();
  assert.equal(H.podeDesfazer(h0), false);
  assert.deepEqual(H.desfazer(h0), { hist: h0, layout: null });
  const h1 = H.empilhar(h0, 'A');
  const h2 = H.empilhar(h1, 'B');
  assert.equal(h0.pilha.length, 0);
  assert.equal(h1.pilha.length, 1);
  const r = H.desfazer(h2);
  assert.equal(r.layout, 'B');
  assert.equal(H.desfazer(r.hist).layout, 'A');
  assert.equal(h2.pilha.length, 2);
});

test('histórico: limite de 20 descarta os mais antigos', () => {
  let h = H.vazio();
  for (let i = 0; i < 30; i++) h = H.empilhar(h, i);
  assert.equal(h.pilha.length, 20);
  assert.equal(H.desfazer(h).layout, 29);
  let r = h; let ultimo;
  while (H.podeDesfazer(r)) { const d = H.desfazer(r); r = d.hist; ultimo = d.layout; }
  assert.equal(ultimo, 10);
});

test('histórico: digitar o nome conta como uma operação só', () => {
  let h = H.vazio();
  h = H.empilhar(h, 'L0', 'nome:c1');
  h = H.empilhar(h, 'L1', 'nome:c1');
  h = H.empilhar(h, 'L2', 'nome:c1');
  assert.equal(h.pilha.length, 1);
  assert.equal(H.desfazer(h).layout, 'L0');
  // outro controle, ou grupo encerrado, abre outra operação
  assert.equal(H.empilhar(h, 'L3', 'nome:c2').pilha.length, 2);
  assert.equal(H.empilhar(H.encerrarGrupo(h), 'L3', 'nome:c1').pilha.length, 2);
  // uma operação sem grupo no meio também encerra o grupo
  assert.equal(H.empilhar(H.empilhar(h, 'X'), 'L4', 'nome:c1').pilha.length, 3);
  // desfazer encerra o grupo
  assert.equal(H.desfazer(h).hist.grupo, null);
});
