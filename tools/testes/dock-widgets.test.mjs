// Testes da lógica sem DOM dos widgets do Stream Dock (Fase 19c): validação, layout padrão com a página Painel,
// formatação de tempo, posição extrapolada, escolha do app de mídia e faixas de temperatura.
// Rodar: node --test "tools/testes/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const base = path.resolve(import.meta.dirname, '../../MixerDeAudio/Remote/Web/app/js/dock');
const L = await import(pathToFileURL(path.join(base, 'layout.js')).href);
const W = await import(pathToFileURL(path.join(base, 'widgets/logica.js')).href);
const M = await import(pathToFileURL(path.join(base, 'widgets/meta.js')).href);
const T = await import(pathToFileURL(path.join(base, 'tela-ligada.js')).href).catch(() => null);

const bruto = (controles) => ({ v: 1, paginas: [{ id: 'p1', nome: 'A' }], controles });
const ctl = (extra) => ({ id: 'c-1', pagina: 'p1', ordem: 0, w: 1, h: 1, nome: 'X', icone: '', cor: '', ...extra });

test('validar: widget conhecido vira tipo widget; desconhecido é descartado', () => {
  const l = L.validar(bruto([ctl({ id: 'a', tipo: 'acao', acao: 'w:musica', w: 2, h: 2 }), ctl({ id: 'b', acao: 'w:nada' }), ctl({ id: 'c', acao: 'pp' })]));
  assert.deepEqual(l.controles.map((c) => [c.acao, c.tipo]), [['w:musica', 'widget'], ['pp', 'acao']]);
  assert.deepEqual(l.controles.map((c) => c.ordem), [0, 1]);
});

test('validar: tamanho fora dos aceitos vira o padrão do widget', () => {
  const l = L.validar(bruto([ctl({ id: 'a', acao: 'w:pc', w: 1, h: 1 }), ctl({ id: 'b', acao: 'w:temp', w: 2, h: 2 }), ctl({ id: 'c', acao: 'w:relogio', w: 2, h: 2 }), ctl({ id: 'd', acao: 'w:musica', w: 1, h: 2 })]));
  assert.deepEqual(l.controles.map((c) => [c.w, c.h]), [[2, 2], [1, 1], [2, 2], [2, 2]]);
});

test('validar: widget não é vertical e não herda nome vazio', () => {
  const l = L.validar(bruto([ctl({ id: 'a', acao: 'w:relogio', nome: '  ', vertical: true })]));
  assert.equal(l.controles[0].vertical, false);
  assert.equal(l.controles[0].nome, 'Relógio');
  assert.equal(l.controles[0].icone, 'clock');
});

test('layout padrão: página Painel com relógio 2x1, temperatura 1x1, PC 2x2 e música 2x2; passa pelo validar sem mudar', () => {
  const l = L.layoutPadrao();
  assert.deepEqual(l.paginas.map((p) => p.nome), ['Geral', 'Painel']);
  const p2 = L.controlesDaPagina(l, 'p2');
  assert.deepEqual(p2.map((c) => [c.acao, c.w, c.h]), [['w:relogio', 2, 1], ['w:temp', 1, 1], ['w:pc', 2, 2], ['w:musica', 2, 2]]);
  assert.equal(L.controlesDaPagina(l, 'p1').length, 8);
  assert.deepEqual(L.validar(l), l);
});

test('adicionar widget usa o tamanho padrão; editar troca de ação e ajusta o tamanho', () => {
  const l = L.layoutPadrao();
  const n = L.adicionar(l, 'p1', 'w:pc', [], 'c-novo');
  const c = n.controles.find((x) => x.id === 'c-novo');
  assert.deepEqual([c.tipo, c.w, c.h, c.nome], ['widget', 2, 2, 'PC']);
  assert.equal(L.adicionar(l, 'p1', 'w:xx', [], 'c-y'), l);
  const e = L.editar(n, 'c-novo', { acao: 'w:temp' });
  const t = e.controles.find((x) => x.id === 'c-novo');
  assert.deepEqual([t.acao, t.w, t.h, t.nome, t.icone], ['w:temp', 1, 1, 'Temperatura', 'thermo']);
  assert.equal(L.editar(n, 'c-novo', { acao: 'w:xx' }), n);
});

test('resumoImport: widget conhecido não conta como indisponível', () => {
  const b = { app: 'stream-dock', v: 1, paginas: [{ id: 'p1', nome: 'A' }], controles: [ctl({ id: 'a', acao: 'w:pc', w: 2, h: 2 }), ctl({ id: 'b', acao: 'w:fantasma' }), ctl({ id: 'c', acao: 'app:9' })] };
  const v = L.validarImport(b);
  const r = L.resumoImport(b, v, []);
  assert.deepEqual([r.controles, r.descartados, r.indisponiveis], [2, 1, 1]);
});

test('meta: ids e tamanhos', () => {
  assert.equal(M.ehWidget('w:pc'), true);
  assert.equal(M.ehWidget('pp'), false);
  assert.equal(M.metaDoWidget('w:constructor'), null);
  assert.deepEqual(M.tamanhoDoWidget('w:relogio', 1, 1), [1, 1]);
  assert.deepEqual(M.tamanhoDoWidget('w:desconhecido', 2, 2), [1, 1]);
});

test('formatarTempo: m:ss e h:mm:ss', () => {
  assert.equal(W.formatarTempo(0), '0:00');
  assert.equal(W.formatarTempo(5.9), '0:05');
  assert.equal(W.formatarTempo(65), '1:05');
  assert.equal(W.formatarTempo(600), '10:00');
  assert.equal(W.formatarTempo(3725), '1:02:05');
  assert.equal(W.formatarTempo(-3), '0:00');
  assert.equal(W.formatarTempo(NaN), '0:00');
  assert.equal(W.formatarTempo(undefined), '0:00');
});

test('posicaoAtual: tocando avança, pausado não, corta em dur', () => {
  assert.equal(W.posicaoAtual(10, 200, true, 1000, 4000), 13);
  assert.equal(W.posicaoAtual(10, 200, false, 1000, 4000), 10);
  assert.equal(W.posicaoAtual(198, 200, true, 1000, 9000), 200);
  assert.equal(W.posicaoAtual(10, 0, true, 1000, 3000), 12); // sem duração: não corta
  assert.equal(W.posicaoAtual(10, 200, true, 5000, 1000), 10); // relógio andou para trás: não regride
  assert.equal(W.posicaoAtual(undefined, 200, false, 0, 0), 0);
});

test('fracaoNaBarra: limita em 0 e 1', () => {
  assert.equal(W.fracaoNaBarra(150, 100, 100), 0.5);
  assert.equal(W.fracaoNaBarra(50, 100, 100), 0);
  assert.equal(W.fracaoNaBarra(500, 100, 100), 1);
  assert.equal(W.fracaoNaBarra(5, 0, 0), 0);
});

test('escolherApp: tocando primeiro, senão o primeiro com mídia, senão null', () => {
  const a = { chave: 'a', midia: { tocando: false } };
  const b = { chave: 'b', midia: { tocando: true } };
  const c = { chave: 'c' };
  assert.equal(W.escolherApp({ apps: [c, a, b] }).chave, 'b');
  assert.equal(W.escolherApp({ apps: [c, a] }).chave, 'a');
  assert.equal(W.escolherApp({ apps: [c] }), null);
  assert.equal(W.escolherApp(null), null);
});

test('podeBuscar: exige buscar e duração', () => {
  assert.equal(W.podeBuscar({ buscar: true, dur: 100 }), true);
  assert.equal(W.podeBuscar({ buscar: false, dur: 100 }), false);
  assert.equal(W.podeBuscar({ buscar: true, dur: 0 }), false);
  assert.equal(W.podeBuscar(null), false);
});

test('faixaTemperatura: 60 normal, 70 e 84 quente, 85 e 90 crítica, sem número nd', () => {
  assert.deepEqual([60, 69, 70, 75, 84, 85, 90].map(W.faixaTemperatura), ['normal', 'normal', 'quente', 'quente', 'quente', 'critica', 'critica']);
  assert.equal(W.faixaTemperatura(null), 'nd');
  assert.equal(W.faixaTemperatura(undefined), 'nd');
});

test('pctMemoria e ligadoCurto', () => {
  assert.equal(W.pctMemoria({ usada: 8, total: 32 }), 25);
  assert.equal(W.pctMemoria({ usada: 1, total: 0 }), 0);
  assert.equal(W.ligadoCurto(93784), '1 d 2 h');
  assert.equal(W.ligadoCurto(7380), '2 h 3 min');
});

test('tela-ligada: textos do diagnóstico', { skip: !T }, () => {
  assert.equal(T.textoDiagnostico({ metodo: 'wakelock' }), 'Wake Lock');
  assert.equal(T.textoDiagnostico({ metodo: 'video' }), 'vídeo');
  assert.equal(T.textoDiagnostico({ metodo: 'nenhum', motivo: 'o navegador não permitiu' }), 'não funcionou (o navegador não permitiu)');
  assert.equal(T.textoDiagnostico({ metodo: 'nenhum', aguardando: true }), 'aguardando o primeiro toque');
  assert.equal(T.motivoDoErro({ name: 'NotAllowedError' }), 'o navegador não permitiu');
});

test('video-acordado: data URIs de MP4 e WebM com base64 válido', async () => {
  const V = await import(pathToFileURL(path.join(base, 'video-acordado.js')).href);
  assert.match(V.VIDEO_MP4, /^data:video\/mp4;base64,[A-Za-z0-9+/]+=*$/);
  assert.match(V.VIDEO_WEBM, /^data:video\/webm;base64,[A-Za-z0-9+/]+=*$/);
  const mp4 = Buffer.from(V.VIDEO_MP4.split(',')[1], 'base64');
  assert.equal(mp4.subarray(4, 8).toString(), 'ftyp');
  const webm = Buffer.from(V.VIDEO_WEBM.split(',')[1], 'base64');
  assert.deepEqual([...webm.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
});
