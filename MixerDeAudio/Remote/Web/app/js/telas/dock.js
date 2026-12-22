// Tela Stream Dock (Fase 19a): grade de controles definida por dados (js/dock/layout.js), um tipo por entrada de js/dock/tipos.js.
// Separação: interface (aqui), armazenamento (dock/armazenamento.js), envio de comandos (dock/comandos.js), tela ligada (dock/tela-ligada.js).
// 19b: modo Editar (adicionar, remover, duplicar, reordenar, editor), páginas (abas e deslize), desfazer, restaurar, exportar e importar JSON.
import { icone } from '../icones.js';
import { vibrar } from '../util.js';
import { criarChip, criarGrupoChips } from '../componentes/chip.js';
import { criarInterruptor } from '../componentes/interruptor.js';
import { criarBotao } from '../componentes/botao.js';
import { criarAviso } from '../componentes/aviso.js';
import { criarFolha } from '../componentes/folha.js';
import { criarComandos, ERROS } from '../dock/comandos.js';
import { carregarLayout, salvarLayout, agora, lerPagina, gravarPagina, lerConfig, gravarConfig, gravarModo, CORES, TEMPOS_ESCURECER } from '../dock/armazenamento.js';
import * as Lay from '../dock/layout.js';
import * as Hist from '../dock/historico.js';
import { criarControle } from '../dock/tipos.js';
import { criarTelaLigada, criarEscurecer, DICA_FLAGS } from '../dock/tela-ligada.js';

const GAP = 10;
const LADO_MAX = 150;
const ICONES_EDITOR = ['volume', 'mute', 'mic', 'micoff', 'sun', 'moon', 'lock', 'play', 'pause', 'prev', 'next', 'globe', 'app', 'keyboard', 'shortcut', 'power',
  'monitor', 'headphones', 'speaker', 'windows', 'send', 'music', 'gamepad', 'gear', 'eye', 'pointer', 'note', 'calc', 'file', 'clip', 'download', 'link'];
const TAMANHOS = ['1x1', '2x1', '1x2', '2x2'];
const LIMITE_ARQUIVO = 200 * 1024;
const TEXTO_TEMPO = { 30: '30 s', 60: '1 min', 120: '2 min', 300: '5 min', 0: 'Nunca' };

function botaoIcone(nome, rotulo, aoClicar, extra = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dk-btn' + (extra ? ' ' + extra : '');
  b.setAttribute('aria-label', rotulo);
  const i = document.createElement('i');
  i.className = 'ic';
  i.innerHTML = icone(nome);
  b.append(i);
  b.addEventListener('click', aoClicar);
  return { el: b, definirIcone(n) { i.innerHTML = icone(n); } };
}

// ctx: o das outras áreas. conexao (do app.js): { conectado(), aoConexao(fn(conectado, texto)), emReinicio() }.
export function criarTela(ctx, conexao = {}) {
  const el = document.createElement('section');
  el.className = 'tela dock';
  el.dataset.tela = 'dock';

  let config = lerConfig();
  let layout = carregarLayout();
  let paginaAtual = lerPagina();
  if (!layout.paginas.some((p) => p.id === paginaAtual)) paginaAtual = layout.paginas[0].id;
  let editando = false;
  let hist = Hist.vazio();
  const comandos = criarComandos({ enviar: ctx.enviar, aoMensagem: ctx.aoMensagem });
  const avisar = (t) => { if (ctx.toast) ctx.toast(t); };
  // contexto dos controles; os widgets (19c) também usam enviar/aoMensagem/assinar e sabem quando o dock está no topo
  const ouvintesTopo = new Set();
  let noTopo = false;
  const tctx = {
    comandos, vibrar, avisar, textoErro: (e) => ERROS[e] || ERROS.falhou,
    enviar: ctx.enviar, aoMensagem: ctx.aoMensagem, assinar: ctx.assinar,
    topo: () => noTopo,
    aoTopo(fn) { ouvintesTopo.add(fn); return () => ouvintesTopo.delete(fn); },
  };

  // ----- topo -----
  const topo = document.createElement('header');
  topo.className = 'dk-topo';
  const voltar = botaoIcone('back', 'Voltar ao layout padrão', () => ctx.voltar(), 'dk-so-normal');
  const faixa = document.createElement('div');
  faixa.className = 'dk-faixa';
  faixa.setAttribute('role', 'status');
  faixa.hidden = true;
  const temTelaCheia = !!(document.documentElement.requestFullscreen);
  const editar = botaoIcone('edit', 'Editar', () => entrarEdicao(), 'dk-so-normal');
  const cheia = botaoIcone('full', 'Tela cheia', alternarTelaCheia, 'dk-so-normal');
  const ajustes = botaoIcone('sliders', 'Configurações do Stream Dock', abrirConfig, 'dk-so-normal');
  const desfazerBtn = botaoIcone('undo', 'Desfazer', () => desfazerUltimo(), 'dk-so-edicao');
  const mais = botaoIcone('mais', 'Mais', () => abrirMais(), 'dk-so-edicao');
  const concluir = document.createElement('button');
  concluir.type = 'button';
  concluir.className = 'dk-btn dk-texto dk-so-edicao';
  concluir.textContent = 'Concluir';
  concluir.addEventListener('click', () => sairEdicao());
  topo.append(voltar.el, faixa, desfazerBtn.el, mais.el, concluir, editar.el, cheia.el, ajustes.el);

  // abas das páginas (D29): visíveis com mais de uma página ou em edição
  const abas = document.createElement('div');
  abas.className = 'dk-abas';
  abas.setAttribute('role', 'tablist');
  abas.setAttribute('data-sem-gesto', '');
  abas.hidden = true;

  const caixa = document.createElement('div');
  caixa.className = 'dk-caixa';
  caixa.setAttribute('data-sem-gesto', ''); // o deslize horizontal troca de página; voltar fica no botão do topo (D29)
  const grade = document.createElement('div');
  grade.className = 'dk-grade';
  caixa.append(grade);
  const avisoDesfazer = document.createElement('div');
  avisoDesfazer.className = 'dk-desfazer';
  avisoDesfazer.hidden = true;
  avisoDesfazer.setAttribute('role', 'status');
  const arquivo = document.createElement('input');
  arquivo.type = 'file';
  arquivo.accept = 'application/json,.json';
  arquivo.hidden = true;
  arquivo.className = 'dk-arquivo';
  el.append(topo, abas, caixa, avisoDesfazer, arquivo);

  // ----- aparência -----
  function aplicarAparencia() {
    el.dataset.tema = config.tema;
    el.style.setProperty('--destaque', 'var(--dock-' + config.destaque + ')');
    medir();
  }
  function medir() {
    const larg = caixa.clientWidth;
    const alt = caixa.clientHeight;
    if (!larg) return;
    const col = config.colunas || (larg >= 700 || larg > alt ? 6 : 4);
    const lado = Math.max(44, Math.min(LADO_MAX, Math.floor((larg - GAP * (col - 1)) / col)));
    grade.style.setProperty('--col', String(col));
    grade.style.setProperty('--lado', lado + 'px');
  }
  const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
  if (obs) obs.observe(caixa);
  window.addEventListener('orientationchange', medir);

  // ----- controles -----
  let instancias = [];
  const acoesPc = () => {
    const e = ctx.obterEstado();
    return e && e.pc && e.pc.dock && Array.isArray(e.pc.dock.acoes) ? e.pc.dock.acoes : null;
  };
  function desenhar() {
    instancias.forEach((i) => i.destruir());
    const lista = Lay.controlesDaPagina(layout, paginaAtual);
    instancias = lista.map((c) => {
      const inst = criarControle(c, tctx);
      if (editando) prepararEdicao(inst.el, c);
      return inst;
    });
    const filhos = instancias.map((i) => i.el);
    if (editando) filhos.push(criarMais());
    grade.replaceChildren(...filhos);
    desenharAbas();
    atualizarTopo();
    sincronizar(ctx.obterEstado());
  }
  function sincronizar(estado) {
    const on = conexao.conectado ? conexao.conectado() : true;
    for (const i of instancias) { i.atualizar(estado); i.habilitar(on); }
  }
  const soltarEstado = ctx.aoMudar((estado) => sincronizar(estado));

  // aplica um layout novo: histórico (D25), gravação com atraso (300 ms) e redesenho. `grupo` junta alterações de digitação.
  function aplicar(novo, grupo = null) {
    if (novo === layout) return false;
    hist = Hist.empilhar(hist, layout, grupo);
    layout = novo;
    salvarLayout(layout);
    garantirPagina();
    desenhar();
    return true;
  }
  function garantirPagina() {
    if (!layout.paginas.some((p) => p.id === paginaAtual)) { paginaAtual = layout.paginas[0].id; gravarPagina(paginaAtual); }
  }
  function atualizarTopo() {
    el.classList.toggle('editando', editando);
    desfazerBtn.el.disabled = !Hist.podeDesfazer(hist);
  }
  function desfazerUltimo() {
    const r = Hist.desfazer(hist);
    if (!r.layout) return;
    hist = r.hist;
    layout = r.layout;
    salvarLayout(layout);
    garantirPagina();
    fecharEditor();
    fecharPagina();
    esconderDesfazer();
    desenhar();
  }
  let timerDesfazer = 0;
  function esconderDesfazer() { clearTimeout(timerDesfazer); avisoDesfazer.hidden = true; }
  function mostrarDesfazer(texto) {
    const t = document.createElement('span');
    t.textContent = texto + ' · ';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Desfazer';
    b.addEventListener('click', () => desfazerUltimo());
    avisoDesfazer.replaceChildren(t, b);
    avisoDesfazer.hidden = false;
    clearTimeout(timerDesfazer);
    timerDesfazer = setTimeout(esconderDesfazer, 4000);
  }

  // ----- modo Editar (D26) -----
  function entrarEdicao() { editando = true; desenhar(); }
  function sairEdicao() {
    editando = false;
    fecharEditor();
    fecharPagina();
    esconderDesfazer();
    hist = Hist.encerrarGrupo(hist);
    agora(); // grava na hora o que estiver pendente
    desenhar();
  }
  function criarMais() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dk-mais';
    b.setAttribute('aria-label', 'Adicionar controle');
    const i = document.createElement('i');
    i.className = 'ic';
    i.innerHTML = icone('plus');
    b.append(i);
    b.addEventListener('click', () => {
      const id = Lay.novoId('c');
      if (!aplicar(Lay.adicionar(layout, paginaAtual, 'pp', acoesPc(), id))) { avisar('Limite de ' + Lay.MAX_CONTROLES_PAGINA + ' controles nesta página'); return; }
      abrirEditor(id);
    });
    return b;
  }
  // Camada que captura o toque sobre a tecla: nenhum controle aciona e o slider não muda; segurar 250 ms e arrastar reordena (D27).
  let suprimirClique = false;
  function prepararEdicao(tecla, c) {
    tecla.classList.add('edita');
    tecla.tabIndex = -1;
    const capa = document.createElement('div');
    capa.className = 'dk-capa';
    capa.setAttribute('role', 'button');
    capa.tabIndex = 0;
    capa.setAttribute('aria-label', 'Editar ' + c.nome);
    tecla.append(capa);
    capa.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suprimirClique) return;
      abrirEditor(c.id);
    });
    capa.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirEditor(c.id); }
    });
    ligarArrasto(capa, tecla, c);
  }
  function ligarArrasto(capa, tecla, c) {
    let timer = 0;
    let ini = null;
    let ativo = false;
    let pid = 0;
    let tx = 0;
    let ty = 0;
    let grab = { dx: 0, dy: 0 };
    const todas = () => [...grade.querySelectorAll('.dk-tecla')];

    function posicionar(e) {
      const r = tecla.getBoundingClientRect();
      const nx = r.left - tx;
      const ny = r.top - ty;
      tx = e.clientX - grab.dx - nx;
      ty = e.clientY - grab.dy - ny;
      tecla.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(1.04)';
    }
    function reordenar(alvo, e) {
      const outras = todas().filter((x) => x !== tecla);
      const antes = new Map(outras.map((x) => [x, x.getBoundingClientRect()]));
      const lista = todas();
      if (lista.indexOf(alvo) > lista.indexOf(tecla)) alvo.after(tecla); else alvo.before(tecla);
      for (const x of outras) {
        const a = antes.get(x);
        const d = x.getBoundingClientRect();
        const dx = a.left - d.left;
        const dy = a.top - d.top;
        if (!dx && !dy) continue;
        x.style.transition = 'none';
        x.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
        void x.offsetWidth;
        x.style.transition = 'transform 150ms';
        x.style.transform = '';
        setTimeout(() => { x.style.transition = ''; }, 170);
      }
      posicionar(e); // a tecla arrastada continua sob o dedo depois de a posição natural mudar
    }
    function comecar() {
      ativo = true;
      try { capa.setPointerCapture(pid); } catch { /* sem captura */ }
      vibrar();
      tecla.classList.add('arrastando');
      tecla.style.transition = 'none';
      const r = tecla.getBoundingClientRect();
      grab = { dx: ini.x - r.left, dy: ini.y - r.top };
      tx = 0;
      ty = 0;
    }
    function limpar() {
      clearTimeout(timer);
      timer = 0;
      ini = null;
      ativo = false;
    }
    capa.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!e.isPrimary || e.button > 0) return;
      ini = { x: e.clientX, y: e.clientY };
      pid = e.pointerId;
      clearTimeout(timer);
      timer = setTimeout(comecar, 250);
    });
    capa.addEventListener('pointermove', (e) => {
      e.stopPropagation();
      if (!ini) return;
      if (!ativo) {
        if (Math.hypot(e.clientX - ini.x, e.clientY - ini.y) > 10) { clearTimeout(timer); ini = null; } // rolar a grade
        return;
      }
      posicionar(e);
      // posição natural (sem transform) de cada tecla: offset*, relativo à grade (position:relative); evita vai e volta durante a animação
      const g = grade.getBoundingClientRect();
      const px = e.clientX - g.left;
      const py = e.clientY - g.top;
      const alvo = todas().find((x) => x !== tecla && px >= x.offsetLeft && px <= x.offsetLeft + x.offsetWidth && py >= x.offsetTop && py <= x.offsetTop + x.offsetHeight);
      if (alvo) reordenar(alvo, e);
    });
    capa.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      if (ativo) {
        const idx = todas().indexOf(tecla);
        limpar();
        suprimirClique = true;
        setTimeout(() => { suprimirClique = false; }, 60);
        if (!aplicar(Lay.mover(layout, c.id, idx))) desenhar(); // sem mudança: só volta a tecla ao lugar
      } else limpar();
    });
    const cancelar = (e) => {
      e.stopPropagation();
      if (ativo) { limpar(); desenhar(); } else limpar();
    };
    capa.addEventListener('pointercancel', cancelar);
    capa.addEventListener('touchmove', (e) => { if (ativo && e.cancelable) e.preventDefault(); }, { passive: false });
    capa.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ----- editor de um controle (D28) -----
  let editor = null; // { id, el, atualizar() }
  function fecharEditor() {
    if (!editor) return;
    hist = Hist.encerrarGrupo(hist);
    editor.el.remove();
    editor = null;
  }
  const rotuloDe = (t) => Object.assign(document.createElement('div'), { className: 'rotulo', textContent: t });
  function abrirEditor(id) {
    fecharEditor();
    const c0 = layout.controles.find((c) => c.id === id);
    if (!c0) return;
    const raiz = document.createElement('div');
    raiz.className = 'aviso folha dk-config dk-editor';
    raiz.setAttribute('data-sem-gesto', '');
    const cartao = document.createElement('div');
    cartao.className = 'cartao';
    cartao.setAttribute('role', 'dialog');
    cartao.setAttribute('aria-modal', 'true');
    const h2 = document.createElement('h2');
    h2.textContent = 'Editar controle';

    const nome = document.createElement('input');
    nome.type = 'text';
    nome.className = 'dk-campo';
    nome.maxLength = Lay.MAX_TEXTO;
    nome.setAttribute('aria-label', 'Nome');
    nome.value = c0.nome;
    nome.addEventListener('input', () => aplicar(Lay.editar(layout, id, { nome: nome.value }, acoesPc()), 'nome:' + id));
    nome.addEventListener('change', () => { hist = Hist.encerrarGrupo(hist); });
    nome.addEventListener('blur', () => { hist = Hist.encerrarGrupo(hist); });

    const acao = document.createElement('select');
    acao.className = 'dk-campo';
    acao.setAttribute('aria-label', 'Ação');
    acao.addEventListener('change', () => { aplicar(Lay.editar(layout, id, { acao: acao.value }, acoesPc())); atualizar(); });
    const dica = document.createElement('p');
    dica.className = 'dk-dica';
    dica.textContent = 'Cadastre mais em Configurações > Stream Dock no PC.';
    function preencherAcoes(atual) {
      const grupoPc = document.createElement('optgroup');
      grupoPc.label = 'Do aplicativo';
      for (const [k, v] of Object.entries(Lay.CATALOGO)) grupoPc.append(new Option(v.nome + (v.tipo === 'slider' ? ' (barra)' : ''), k));
      const grupoW = document.createElement('optgroup');
      grupoW.label = 'Widgets';
      for (const [k, v] of Object.entries(Lay.WIDGETS_META)) grupoW.append(new Option(v.nome, k));
      acao.replaceChildren(grupoPc, grupoW);
      const cad = acoesPc() || [];
      if (cad.length) {
        const g = document.createElement('optgroup');
        g.label = 'Cadastradas no PC';
        for (const a of cad) if (a && Lay.RE_ACAO.test(a.id)) g.append(new Option(String(a.nome || a.id).slice(0, 40), a.id));
        acao.append(g);
      }
      if (![...acao.options].some((o) => o.value === atual)) acao.append(new Option(atual + ' (indisponível)', atual));
    }

    const icones = document.createElement('div');
    icones.className = 'dk-icones';
    const botoesIc = ICONES_EDITOR.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dk-ic';
      b.dataset.icone = n;
      b.setAttribute('aria-label', 'Ícone ' + n);
      const i = document.createElement('i');
      i.className = 'ic';
      i.innerHTML = icone(n);
      b.append(i);
      b.addEventListener('click', () => { aplicar(Lay.editar(layout, id, { icone: n })); atualizar(); });
      return b;
    });
    icones.append(...botoesIc);

    const cores = document.createElement('div');
    cores.className = 'dk-cores';
    const chipPadrao = criarChip({ texto: 'Destaque', marcado: false, grande: true, aoClicar: () => { aplicar(Lay.editar(layout, id, { cor: '' })); atualizar(); } });
    const botoesCor = CORES.map((cor) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dk-cor';
      b.dataset.cor = cor;
      b.style.setProperty('--c', 'var(--dock-' + cor + ')');
      b.setAttribute('aria-label', 'Cor ' + (CORES.indexOf(cor) + 1));
      b.addEventListener('click', () => { aplicar(Lay.editar(layout, id, { cor })); atualizar(); });
      return b;
    });
    cores.append(chipPadrao.el, ...botoesCor);

    // tamanhos: os 4 de sempre; widget só oferece os que aceita (D33). O grupo é refeito quando a lista muda.
    const tamanhoBox = document.createElement('div');
    let tamanho = null;
    let tamanhoChave = '';
    function montarTamanhos(c) {
      const meta = Lay.metaDoWidget(c.acao);
      const lista = meta ? meta.tamanhos.map(([w, h]) => w + 'x' + h) : TAMANHOS;
      const chave = lista.join(',');
      if (chave !== tamanhoChave) {
        tamanhoChave = chave;
        tamanho = criarGrupoChips({
          opcoes: lista.map((t) => ({ valor: t, texto: t })),
          valor: c.w + 'x' + c.h,
          aoEscolher: (v) => { const [w, h] = v.split('x').map(Number); aplicar(Lay.editar(layout, id, { w, h })); atualizar(); },
        });
        tamanhoBox.replaceChildren(tamanho.el);
      }
      tamanho.marcar(c.w + 'x' + c.h);
    }
    const orient = criarGrupoChips({
      opcoes: [{ valor: 'h', texto: 'Horizontal' }, { valor: 'v', texto: 'Vertical' }],
      valor: c0.vertical ? 'v' : 'h',
      aoEscolher: (v) => { aplicar(Lay.editar(layout, id, { vertical: v === 'v' })); atualizar(); },
    });
    const blocoOrient = document.createElement('div');
    blocoOrient.append(rotuloDe('Orientação'), orient.el);

    const dup = criarBotao({ texto: 'Duplicar', icone: 'copy', aoClicar: () => {
      const novo = Lay.novoId('c');
      if (!aplicar(Lay.duplicar(layout, id, novo))) { avisar('Limite de ' + Lay.MAX_CONTROLES_PAGINA + ' controles nesta página'); return; }
      abrirEditor(novo);
    } });
    const rem = criarBotao({ texto: 'Remover', icone: 'trash', variante: 'perigo', aoClicar: () => {
      aplicar(Lay.remover(layout, id));
      fecharEditor();
      mostrarDesfazer('Removido');
    } });
    const linha = document.createElement('div');
    linha.className = 'linha';
    linha.append(dup.el, rem.el);
    const ok = criarBotao({ texto: 'Concluir', variante: 'principal', aoClicar: () => fecharEditor() });
    ok.el.classList.add('dk-cheio');

    cartao.append(h2, rotuloDe('Nome'), nome, rotuloDe('Ação'), acao, dica, rotuloDe('Ícone'), icones, rotuloDe('Cor'), cores,
      rotuloDe('Tamanho'), tamanhoBox, blocoOrient, linha, ok.el);
    raiz.append(cartao);
    raiz.addEventListener('click', (e) => { if (e.target === raiz) fecharEditor(); });
    raiz.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharEditor(); });

    function atualizar() {
      const c = layout.controles.find((x) => x.id === id);
      if (!c) { fecharEditor(); return; }
      if (document.activeElement !== nome) nome.value = c.nome;
      preencherAcoes(c.acao);
      acao.value = c.acao;
      botoesIc.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.icone === c.icone)));
      chipPadrao.marcar(c.cor === '');
      botoesCor.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cor === c.cor)));
      montarTamanhos(c);
      orient.marcar(c.vertical ? 'v' : 'h');
      blocoOrient.hidden = c.tipo !== 'slider';
    }
    editor = { id, el: raiz, atualizar };
    atualizar();
    (ctx.camadas || document.body).append(raiz);
    nome.focus();
  }

  // ----- páginas (D29) -----
  function desenharAbas() {
    abas.hidden = !(layout.paginas.length > 1 || editando);
    const itens = layout.paginas.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dk-aba';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(p.id === paginaAtual));
      b.dataset.pagina = p.id;
      b.textContent = p.nome;
      b.addEventListener('click', () => {
        if (p.id !== paginaAtual) irPara(p.id);
        else if (editando) abrirPagina(p.id);
      });
      return b;
    });
    if (editando && layout.paginas.length < Lay.MAX_PAGINAS) {
      const mais = document.createElement('button');
      mais.type = 'button';
      mais.className = 'dk-aba dk-aba-mais';
      mais.setAttribute('aria-label', 'Adicionar página');
      const i = document.createElement('i');
      i.className = 'ic';
      i.innerHTML = icone('plus');
      mais.append(i);
      mais.addEventListener('click', () => {
        const id = Lay.novoId('p');
        if (aplicar(Lay.adicionarPagina(layout, '', id))) irPara(id);
      });
      itens.push(mais);
    }
    abas.replaceChildren(...itens);
    const ativa = abas.querySelector('[aria-selected="true"]');
    if (ativa && ativa.scrollIntoView) ativa.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }
  function irPara(id, direcao = 0) {
    if (id === paginaAtual || !layout.paginas.some((p) => p.id === id)) return;
    if (!direcao) direcao = layout.paginas.findIndex((p) => p.id === id) > layout.paginas.findIndex((p) => p.id === paginaAtual) ? 1 : -1;
    paginaAtual = id;
    gravarPagina(id);
    desenhar();
    if (grade.animate) grade.animate([{ transform: 'translateX(' + direcao * 40 + 'px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 150, easing: 'ease-out' });
  }
  function vizinha(delta) {
    const i = layout.paginas.findIndex((p) => p.id === paginaAtual) + delta;
    return i >= 0 && i < layout.paginas.length ? layout.paginas[i].id : null;
  }
  // deslize horizontal: começa fora de slider, > 60 px e mais horizontal que vertical (fora de edição)
  let sw = null;
  let suprimirSwipe = false;
  caixa.addEventListener('pointerdown', (e) => {
    sw = editando || !e.isPrimary || e.target.closest('.dk-slider, .dkm-barra') ? null : { x: e.clientX, y: e.clientY };
  });
  caixa.addEventListener('pointerup', (e) => {
    if (!sw) return;
    const dx = e.clientX - sw.x;
    const dy = e.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      const alvo = vizinha(dx < 0 ? 1 : -1);
      suprimirSwipe = true;
      setTimeout(() => { suprimirSwipe = false; }, 60);
      if (alvo) irPara(alvo, dx < 0 ? 1 : -1);
    }
  });
  caixa.addEventListener('pointercancel', () => { sw = null; });
  caixa.addEventListener('click', (e) => { if (suprimirSwipe) { e.stopPropagation(); e.preventDefault(); } }, true);

  let folhaPagina = null;
  function fecharPagina() {
    if (!folhaPagina) return;
    hist = Hist.encerrarGrupo(hist);
    folhaPagina.remove();
    folhaPagina = null;
  }
  function abrirPagina(id) {
    fecharPagina();
    const p = layout.paginas.find((x) => x.id === id);
    if (!p) return;
    const raiz = document.createElement('div');
    raiz.className = 'aviso folha dk-config';
    raiz.setAttribute('data-sem-gesto', '');
    const cartao = document.createElement('div');
    cartao.className = 'cartao';
    cartao.setAttribute('role', 'dialog');
    cartao.setAttribute('aria-modal', 'true');
    const h2 = document.createElement('h2');
    h2.textContent = 'Página';
    const nome = document.createElement('input');
    nome.type = 'text';
    nome.className = 'dk-campo';
    nome.maxLength = Lay.MAX_TEXTO;
    nome.setAttribute('aria-label', 'Nome da página');
    nome.value = p.nome;
    nome.addEventListener('input', () => aplicar(Lay.renomearPagina(layout, id, nome.value), 'pagina:' + id));
    nome.addEventListener('change', () => { hist = Hist.encerrarGrupo(hist); });
    const indice = () => layout.paginas.findIndex((x) => x.id === id);
    const esq = criarBotao({ texto: 'Mover', icone: 'left', aoClicar: () => { aplicar(Lay.moverPagina(layout, id, indice() - 1)); estado(); } });
    const dir = criarBotao({ texto: 'Mover', icone: 'right', aoClicar: () => { aplicar(Lay.moverPagina(layout, id, indice() + 1)); estado(); } });
    const linhaMover = document.createElement('div');
    linhaMover.className = 'linha';
    linhaMover.append(esq.el, dir.el);
    const excluir = criarBotao({ texto: 'Excluir página', icone: 'trash', variante: 'perigo', aoClicar: () => {
      const tem = layout.controles.some((c) => c.pagina === id);
      const fazer = () => { fecharPagina(); aplicar(Lay.removerPagina(layout, id)); mostrarDesfazer('Página excluída'); };
      if (!tem) { fazer(); return; }
      criarAviso({
        container: ctx.camadas || document.body, titulo: 'Excluir página?',
        texto: 'Os controles dela também serão excluídos. Dá para desfazer logo depois.', rotuloAcao: 'Excluir', perigo: true,
        aoConfirmar: fazer,
      }).abrir();
    } });
    excluir.el.classList.add('dk-cheio');
    const ok = criarBotao({ texto: 'Concluir', variante: 'principal', aoClicar: () => fecharPagina() });
    ok.el.classList.add('dk-cheio');
    function estado() {
      const i = indice();
      esq.habilitar(i > 0);
      dir.habilitar(i >= 0 && i < layout.paginas.length - 1);
      excluir.habilitar(layout.paginas.length > 1);
    }
    cartao.append(h2, rotuloDe('Nome'), nome, rotuloDe('Posição'), linhaMover, excluir.el, ok.el);
    raiz.append(cartao);
    raiz.addEventListener('click', (e) => { if (e.target === raiz) fecharPagina(); });
    raiz.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharPagina(); });
    folhaPagina = raiz;
    estado();
    (ctx.camadas || document.body).append(raiz);
    nome.focus();
  }

  // ----- menu Mais, exportar e importar (D30 a D32) -----
  function abrirMais() {
    const f = criarFolha({
      container: ctx.camadas || document.body,
      titulo: 'Stream Dock',
      opcoes: [
        { valor: 'exportar', texto: 'Exportar JSON', icone: 'download' },
        { valor: 'importar', texto: 'Importar JSON', icone: 'file' },
        { valor: 'restaurar', texto: 'Restaurar padrão', icone: 'restart' },
        { valor: 'config', texto: 'Configurações', icone: 'sliders' },
      ],
      aoEscolher: (v) => {
        if (v === 'exportar') exportarJson();
        else if (v === 'importar') arquivo.click();
        else if (v === 'restaurar') restaurar();
        else abrirConfig();
      },
      aoFechar: () => f.destruir(),
    });
    f.abrir();
  }
  function restaurar() {
    criarAviso({
      container: ctx.camadas || document.body, titulo: 'Restaurar padrão?',
      texto: 'O layout atual será substituído pelo padrão. Dá para desfazer logo depois.', rotuloAcao: 'Restaurar', perigo: true,
      aoConfirmar: () => { aplicar(Lay.layoutPadrao()); mostrarDesfazer('Padrão restaurado'); },
    }).abrir();
  }
  async function exportarJson() {
    const texto = JSON.stringify(Lay.paraExportar(layout), null, 2);
    try {
      const arq = new File([texto], 'stream-dock.json', { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [arq] })) {
        try { await navigator.share({ files: [arq], title: 'Stream Dock' }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'stream-dock.json';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { avisar('Não foi possível exportar'); }
  }
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files && arquivo.files[0];
    if (!f) return;
    if (f.size > LIMITE_ARQUIVO) { arquivo.value = ''; avisar('Arquivo muito grande'); return; }
    let bruto;
    let novo = null;
    try { bruto = JSON.parse(await f.text()); novo = Lay.validarImport(bruto); } catch { novo = null; }
    arquivo.value = '';
    if (!novo) { avisar('Arquivo inválido'); return; }
    const r = Lay.resumoImport(bruto, novo, acoesPc());
    let texto = plural(r.paginas, 'página', 'páginas') + ', ' + plural(r.controles, 'controle', 'controles') + '.';
    if (r.indisponiveis) texto += ' ' + plural(r.indisponiveis, 'ficará indisponível', 'ficarão indisponíveis') + ': ação não cadastrada no PC.';
    if (r.descartados) texto += ' ' + plural(r.descartados, 'item inválido foi descartado', 'itens inválidos foram descartados') + '.';
    criarAviso({
      container: ctx.camadas || document.body, titulo: 'Importar layout?', texto: texto + ' O layout atual será substituído.', rotuloAcao: 'Importar',
      aoConfirmar: () => {
        paginaAtual = novo.paginas[0].id;
        gravarPagina(paginaAtual);
        aplicar(novo);
        mostrarDesfazer('Layout importado');
      },
    }).abrir();
  });

  // ----- conexão (D17) -----
  function aoConexao(conectado, texto) {
    faixa.hidden = conectado;
    faixa.textContent = conectado ? '' : (texto || 'Reconectando…');
    for (const i of instancias) i.habilitar(conectado);
  }
  const soltarConexao = conexao.aoConexao ? conexao.aoConexao(aoConexao) : () => {};

  // ----- tela cheia -----
  function alternarTelaCheia() {
    if (!temTelaCheia) { avisar('Neste aparelho, use "Adicionar à tela de início" no menu do navegador'); return; }
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => avisar('Tela cheia indisponível'));
    } catch { avisar('Tela cheia indisponível'); }
  }
  const aoTelaCheia = () => cheia.definirIcone(document.fullscreenElement ? 'fullexit' : 'full');
  document.addEventListener('fullscreenchange', aoTelaCheia);

  // ----- tela ligada e escurecer -----
  let aoDiagnostico = null; // linha do diagnóstico na folha de configurações (D42), enquanto estiver aberta
  const telaLigada = criarTelaLigada({ aoFalhar: avisar, aoMudar: (d) => { if (aoDiagnostico) aoDiagnostico(d); } });
  let escurecer = null;
  function aplicarTelaLigada() {
    if (!noTopo) { telaLigada.desativar(); return; }
    if (config.telaLigada) telaLigada.ativar(); else telaLigada.desativar();
  }
  // play() do vídeo precisa nascer DENTRO do gesto do usuário: chamado direto no handler (captura), sem await. O toque no celular só
  // conta como ativação ao levantar o dedo (pointerup/touchend/click), por isso os três; `retomar` ignora quando já está ativo.
  for (const t of ['pointerup', 'touchend', 'click']) el.addEventListener(t, () => { if (noTopo && config.telaLigada) telaLigada.retomar(); }, true);

  // ----- configurações -----
  let folha = null;
  function fecharConfig() { if (folha) { folha.remove(); folha = null; aoDiagnostico = null; } }
  function abrirConfig() {
    if (folha) return;
    folha = document.createElement('div');
    folha.className = 'aviso folha dk-config';
    folha.setAttribute('data-sem-gesto', '');
    const cartao = document.createElement('div');
    cartao.className = 'cartao';
    cartao.setAttribute('role', 'dialog');
    cartao.setAttribute('aria-modal', 'true');
    const h2 = document.createElement('h2');
    h2.textContent = 'Stream Dock';

    const rotulo = (t) => Object.assign(document.createElement('div'), { className: 'rotulo', textContent: t });
    const cores = document.createElement('div');
    cores.className = 'dk-cores';
    const botoesCor = CORES.map((cor) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dk-cor';
      b.style.setProperty('--c', 'var(--dock-' + cor + ')');
      b.setAttribute('aria-label', 'Cor ' + (CORES.indexOf(cor) + 1));
      b.setAttribute('aria-pressed', String(cor === config.destaque));
      b.addEventListener('click', () => {
        config.destaque = cor;
        gravarConfig({ destaque: cor });
        botoesCor.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        aplicarAparencia();
      });
      return b;
    });
    cores.append(...botoesCor);

    const tema = criarGrupoChips({
      opcoes: [{ valor: 'auto', texto: 'Auto' }, { valor: 'claro', texto: 'Claro' }, { valor: 'escuro', texto: 'Escuro' }],
      valor: config.tema,
      aoEscolher: (v) => { config.tema = v; gravarConfig({ tema: v }); aplicarAparencia(); },
    });
    const colunas = criarGrupoChips({
      opcoes: [{ valor: 0, texto: 'Auto' }, ...[3, 4, 5, 6].map((n) => ({ valor: n, texto: String(n) }))],
      valor: config.colunas,
      aoEscolher: (v) => { config.colunas = v; gravarConfig({ colunas: v }); medir(); },
    });
    const manter = criarInterruptor({
      rotulo: 'Manter tela ligada',
      ligado: config.telaLigada,
      aoMudar: (v) => { config.telaLigada = v; gravarConfig({ telaLigada: v }); aplicarTelaLigada(); if (aoDiagnostico) aoDiagnostico(telaLigada.diagnostico()); },
    });
    // diagnóstico (D42): qual método segura a tela e, em http sem Wake Lock, a dica do chrome://flags
    const diag = document.createElement('div');
    diag.className = 'dk-diag';
    diag.setAttribute('role', 'status');
    const diagTexto = document.createElement('div');
    diagTexto.className = 'dk-diag-texto';
    const diagDica = document.createElement('p');
    diagDica.className = 'dk-dica';
    diagDica.textContent = DICA_FLAGS;
    diag.append(diagTexto, diagDica);
    aoDiagnostico = (d) => {
      diagTexto.textContent = 'Tela ligada: ' + (config.telaLigada ? d.texto : 'desligada');
      diag.dataset.metodo = d.metodo;
      diagDica.hidden = !(config.telaLigada && d.http && d.metodo !== 'wakelock' && (d.metodo === 'nenhum' && !d.aguardando));
    };
    aoDiagnostico(telaLigada.diagnostico());
    const tempo = criarGrupoChips({
      opcoes: TEMPOS_ESCURECER.map((s) => ({ valor: s, texto: TEXTO_TEMPO[s] })),
      valor: config.escurecer,
      aoEscolher: (v) => { config.escurecer = v; gravarConfig({ escurecer: v }); if (escurecer) escurecer.definirTempo(v); },
    });
    const fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'botao principal';
    fechar.textContent = 'Concluir';
    fechar.addEventListener('click', fecharConfig);

    cartao.append(h2, rotulo('Cor de destaque'), cores, rotulo('Tema'), tema.el, rotulo('Colunas'), colunas.el, manter.el, diag, rotulo('Escurecer após'), tempo.el, fechar);
    folha.append(cartao);
    folha.addEventListener('click', (e) => { if (e.target === folha) fecharConfig(); });
    folha.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharConfig(); });
    (ctx.camadas || document.body).append(folha);
    fechar.focus();
  }

  // ----- ciclo de vida -----
  aplicarAparencia();
  desenhar();

  return {
    el,
    aoTopo(sim) {
      noTopo = !!sim;
      for (const fn of [...ouvintesTopo]) { try { fn(noTopo); } catch (e) { console.error(e); } }
      document.documentElement.classList.toggle('dock-aberto', noTopo);
      if (noTopo) {
        medir();
        if (!escurecer) escurecer = criarEscurecer({ raiz: el, segundos: config.escurecer });
      } else if (escurecer) { escurecer.destruir(); escurecer = null; fecharConfig(); fecharEditor(); fecharPagina(); }
      aplicarTelaLigada();
    },
    destruir() {
      // sair do dock (voltar, gesto) volta ao modo padrão; um reinício da pilha por queda de conexão mantém o modo
      if (!(conexao.emReinicio && conexao.emReinicio())) gravarModo('padrao');
      fecharConfig();
      fecharEditor();
      fecharPagina();
      clearTimeout(timerDesfazer);
      agora(); // não perde a última alteração
      soltarEstado();
      soltarConexao();
      if (obs) obs.disconnect();
      window.removeEventListener('orientationchange', medir);
      document.removeEventListener('fullscreenchange', aoTelaCheia);
      if (escurecer) escurecer.destruir();
      telaLigada.destruir();
      instancias.forEach((i) => i.destruir());
      comandos.destruir();
      document.documentElement.classList.remove('dock-aberto');
    },
  };
}
