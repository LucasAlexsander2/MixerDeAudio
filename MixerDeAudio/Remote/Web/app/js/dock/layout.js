// Stream Dock: modelo do layout (Fase 19, D2, D10, D11). Só dados e funções puras: sem DOM, sem rede, sem armazenamento.
// Controle: { id, tipo:'slider'|'toggle'|'acao', acao, pagina, ordem, w, h, nome, icone, cor ('' ou 'c0'..'c7'), vertical }.
// Widgets (19c, D33): acao `w:<id>` com tipo 'widget'; ids e tamanhos aceitos em widgets/meta.js.
// Layout:   { v:1, paginas:[{ id, nome }], controles:[Controle] }.

export const VERSAO = 1;
export const TIPOS_VALIDOS = ['slider', 'toggle', 'acao', 'widget'];
import { metaDoWidget, ehWidget, tamanhoDoWidget } from './widgets/meta.js';

export { WIDGETS_META, metaDoWidget, ehWidget } from './widgets/meta.js';
export const MAX_PAGINAS = 8;
export const MAX_CONTROLES_PAGINA = 60;
export const MAX_TEXTO = 24;
export const RE_ACAO = /^[a-z0-9:_-]{1,40}$/;
// cor = id da paleta do tokens.css (c0 a c7); vazio usa o destaque do dock
export const RE_COR = /^c[0-7]$/;

// Ações embutidas no PC (D4): tipo, nome curto e ícones. `iconeOn` é o ícone do toggle ativo.
export const CATALOGO = {
  vol: { tipo: 'slider', nome: 'Volume', icone: 'volume' },
  brilho: { tipo: 'slider', nome: 'Brilho', icone: 'sun' },
  mudo: { tipo: 'toggle', nome: 'Mudo', icone: 'volume', iconeOn: 'mute' },
  mic: { tipo: 'toggle', nome: 'Mic', icone: 'mic', iconeOn: 'micoff' },
  pp: { tipo: 'acao', nome: 'Play', icone: 'play' },
  prox: { tipo: 'acao', nome: 'Próxima', icone: 'next' },
  ant: { tipo: 'acao', nome: 'Anterior', icone: 'prev' },
  bloquear: { tipo: 'acao', nome: 'Bloquear', icone: 'lock' },
  navegador: { tipo: 'acao', nome: 'Navegar', icone: 'globe' },
};

// Ações cadastradas no PC (D8) têm prefixo: app:<n>, site:<n>, tecla:<n>.
export function prefixoDaAcao(acao) {
  const i = String(acao).indexOf(':');
  return i > 0 ? acao.slice(0, i) : null;
}
export function ehCadastrada(acao) {
  return ['app', 'site', 'tecla'].includes(prefixoDaAcao(acao));
}
const ICONE_CADASTRADA = { app: 'app', site: 'globe', tecla: 'keyboard' };
export function iconePadrao(acao) {
  const wm = metaDoWidget(acao);
  if (wm) return wm.icone;
  if (CATALOGO[acao]) return CATALOGO[acao].icone;
  return ICONE_CADASTRADA[prefixoDaAcao(acao)] || 'shortcut';
}

export function layoutPadrao() {
  const c = (id, acao, w, h) => ({
    id, tipo: CATALOGO[acao].tipo, acao, pagina: 'p1', ordem: 0, w, h,
    nome: CATALOGO[acao].nome, icone: CATALOGO[acao].icone, cor: '', vertical: false,
  });
  const controles = [
    c('c-vol', 'vol', 2, 1), c('c-brilho', 'brilho', 2, 1), c('c-mudo', 'mudo', 1, 1), c('c-mic', 'mic', 1, 1),
    c('c-pp', 'pp', 1, 1), c('c-prox', 'prox', 1, 1), c('c-nav', 'navegador', 1, 1), c('c-bloq', 'bloquear', 1, 1),
  ];
  controles.forEach((x, i) => { x.ordem = i; });
  // página "Painel" (D43): widgets
  const w = (id, acao) => {
    const m = metaDoWidget(acao);
    return { id, tipo: 'widget', acao, pagina: 'p2', ordem: 0, w: m.padrao[0], h: m.padrao[1], nome: m.nome, icone: m.icone, cor: '', vertical: false };
  };
  const widgets = [w('c-w-relogio', 'w:relogio'), w('c-w-temp', 'w:temp'), w('c-w-pc', 'w:pc'), w('c-w-musica', 'w:musica')];
  widgets.forEach((x, i) => { x.ordem = i; });
  return { v: VERSAO, paginas: [{ id: 'p1', nome: 'Geral' }, { id: 'p2', nome: 'Painel' }], controles: [...controles, ...widgets] };
}

const texto = (v, max, padrao) => {
  if (typeof v !== 'string') return padrao;
  const t = v.trim().slice(0, max);
  return t || padrao;
};
const tamanho = (v) => (v === 2 ? 2 : 1);

// Normaliza um controle (D10, D24): só os campos conhecidos, com tipos e tamanhos forçados. `c.acao` já deve ser um id válido.
// O tipo vem do catálogo; ações cadastradas no PC são sempre de um toque.
// Devolve null para widget `w:` desconhecido (D33).
function normalizarControle(c, id, pagina, ordem) {
  if (ehWidget(c.acao)) {
    const wm = metaDoWidget(c.acao);
    if (!wm) return null;
    const [w, h] = tamanhoDoWidget(c.acao, c.w, c.h);
    return {
      id, tipo: 'widget', acao: c.acao, pagina, ordem, w, h,
      nome: texto(c.nome, MAX_TEXTO, wm.nome),
      icone: texto(c.icone, 20, wm.icone),
      cor: typeof c.cor === 'string' && RE_COR.test(c.cor) ? c.cor : '',
      vertical: false,
    };
  }
  const cat = CATALOGO[c.acao];
  const tipo = cat ? cat.tipo : 'acao';
  return {
    id, tipo, acao: c.acao, pagina, ordem,
    w: tamanho(c.w), h: tamanho(c.h),
    nome: texto(c.nome, MAX_TEXTO, cat ? cat.nome : 'Ação'),
    icone: texto(c.icone, 20, iconePadrao(c.acao)),
    cor: typeof c.cor === 'string' && RE_COR.test(c.cor) ? c.cor : '',
    vertical: tipo === 'slider' && c.vertical === true,
  };
}

// Reordena cada página por `ordem` e renumera 0..n (estável).
function renumerar(layout) {
  const idx = new Map(layout.controles.map((c, i) => [c.id, i]));
  const porPagina = new Map();
  for (const c of layout.controles) {
    if (!porPagina.has(c.pagina)) porPagina.set(c.pagina, []);
    porPagina.get(c.pagina).push(c);
  }
  const nova = new Map();
  for (const lista of porPagina.values()) {
    lista.sort((a, b) => a.ordem - b.ordem || idx.get(a.id) - idx.get(b.id)).forEach((c, i) => nova.set(c.id, i));
  }
  return { ...layout, controles: layout.controles.map((c) => ({ ...c, ordem: nova.get(c.id) })) };
}

// Valida e normaliza um layout vindo do armazenamento ou de um JSON importado (D10): descarta campos desconhecidos,
// corta textos, força tipos e tamanhos. Devolve `null` se não houver nada aproveitável. Nunca cria ações no PC:
// a `acao` é só um texto que o PC confere no catálogo dele.
export function validar(bruto) {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return null;
  const v = bruto.v === undefined ? VERSAO : bruto.v;
  if (!Number.isInteger(v) || v < 1 || v > VERSAO) return null;
  if (!Array.isArray(bruto.paginas) || !Array.isArray(bruto.controles)) return null;

  const paginas = [];
  const ids = new Set();
  for (const p of bruto.paginas.slice(0, MAX_PAGINAS)) {
    if (!p || typeof p !== 'object') continue;
    const id = typeof p.id === 'string' && /^[A-Za-z0-9_-]{1,20}$/.test(p.id) ? p.id : null;
    if (!id || ids.has(id)) continue;
    ids.add(id);
    paginas.push({ id, nome: texto(p.nome, MAX_TEXTO, 'Página ' + (paginas.length + 1)) });
  }
  if (!paginas.length) return null;

  const controles = [];
  const idsC = new Set();
  const porPagina = new Map();
  for (const c of bruto.controles) {
    if (!c || typeof c !== 'object') continue;
    if (typeof c.acao !== 'string' || !RE_ACAO.test(c.acao)) continue;
    const id = typeof c.id === 'string' && /^[A-Za-z0-9_-]{1,30}$/.test(c.id) && !idsC.has(c.id) ? c.id : null;
    if (!id) continue;
    const pagina = ids.has(c.pagina) ? c.pagina : paginas[0].id;
    const n = porPagina.get(pagina) || 0;
    if (n >= MAX_CONTROLES_PAGINA) continue;
    const novo = normalizarControle(c, id, pagina, Number.isFinite(c.ordem) ? Math.trunc(c.ordem) : controles.length);
    if (!novo) continue; // widget desconhecido
    porPagina.set(pagina, n + 1);
    idsC.add(id);
    controles.push(novo);
  }
  return renumerar({ v: VERSAO, paginas, controles });
}

// Migração de versões antigas: hoje só existe a 1; o ponto de entrada fica pronto para as próximas.
export function migrar(bruto) {
  return validar(bruto);
}

// Controles de uma página, na ordem de exibição.
export function controlesDaPagina(layout, paginaId) {
  return layout.controles.filter((c) => c.pagina === paginaId).sort((a, b) => a.ordem - b.ordem);
}

// Assinatura para saber se o desenho precisa ser refeito.
export function assinatura(layout, paginaId) {
  return JSON.stringify(controlesDaPagina(layout, paginaId));
}

// ---------------------------------------------------------------------------------------------------------------
// Operações de edição (19b, D24). Puras: recebem um layout e devolvem outro, sem mutar o recebido. Quando a operação
// não é possível (limite, id inexistente, última página) devolvem o MESMO objeto recebido: quem chama compara com `===`.
// ---------------------------------------------------------------------------------------------------------------
let contador = 0;
// Id novo: prefixo + base36 do tempo + contador (único na sessão). Ids de controle `c-...` (até 30), de página `p-...` (até 20).
export function novoId(prefixo = 'c') {
  contador = (contador + 1) % 1296;
  return prefixo + '-' + Date.now().toString(36) + contador.toString(36);
}

const acaoSegura = (a) => (typeof a === 'string' && RE_ACAO.test(a) ? a : null);
const achar = (layout, id) => layout.controles.find((c) => c.id === id);
const doIndice = (lista) => lista.map((c, i) => ({ ...c, ordem: i }));

// Nome padrão de uma ação: do catálogo embutido ou da lista cadastrada no PC (`estadoAcoes` = pc.dock.acoes).
export function nomePadrao(acao, estadoAcoes) {
  const wm = metaDoWidget(acao);
  if (wm) return wm.nome;
  if (CATALOGO[acao]) return CATALOGO[acao].nome;
  const a = Array.isArray(estadoAcoes) ? estadoAcoes.find((x) => x && x.id === acao) : null;
  return texto(a && a.nome, MAX_TEXTO, 'Ação');
}

// Acrescenta um controle no fim da página. Slider nasce 2x1; os demais 1x1.
export function adicionar(layout, pagina, acao, estadoAcoes, id = novoId('c')) {
  const a = acaoSegura(acao);
  if (!a || !layout.paginas.some((p) => p.id === pagina)) return layout;
  const naPagina = layout.controles.filter((c) => c.pagina === pagina);
  if (naPagina.length >= MAX_CONTROLES_PAGINA) return layout;
  const slider = CATALOGO[a] && CATALOGO[a].tipo === 'slider';
  const wm = metaDoWidget(a);
  if (ehWidget(a) && !wm) return layout;
  const novo = normalizarControle(
    { acao: a, w: wm ? wm.padrao[0] : slider ? 2 : 1, h: wm ? wm.padrao[1] : 1, nome: nomePadrao(a, estadoAcoes), icone: iconePadrao(a) },
    id, pagina, naPagina.length);
  return { ...layout, controles: [...layout.controles, novo] };
}

export function remover(layout, id) {
  const c = achar(layout, id);
  if (!c) return layout;
  const resto = layout.controles.filter((x) => x.id !== id);
  return renumerar({ ...layout, controles: resto });
}

// Copia o controle logo depois do original (mesma página).
export function duplicar(layout, id, idNovo = novoId('c')) {
  const c = achar(layout, id);
  if (!c) return layout;
  if (layout.controles.filter((x) => x.pagina === c.pagina).length >= MAX_CONTROLES_PAGINA) return layout;
  const lista = layout.controles.filter((x) => x.pagina === c.pagina).sort((a, b) => a.ordem - b.ordem);
  const i = lista.findIndex((x) => x.id === id);
  lista.splice(i + 1, 0, { ...c, id: idNovo });
  const outros = layout.controles.filter((x) => x.pagina !== c.pagina);
  return { ...layout, controles: [...outros, ...doIndice(lista)] };
}

// Reordena só dentro da página do controle; `novaPosicao` é o índice final (0..n-1, limitado) na página.
export function mover(layout, id, novaPosicao) {
  const c = achar(layout, id);
  if (!c || !Number.isFinite(novaPosicao)) return layout;
  const lista = layout.controles.filter((x) => x.pagina === c.pagina).sort((a, b) => a.ordem - b.ordem);
  const de = lista.findIndex((x) => x.id === id);
  const para = Math.min(lista.length - 1, Math.max(0, Math.trunc(novaPosicao)));
  if (de === para) return layout;
  const [item] = lista.splice(de, 1);
  lista.splice(para, 0, item);
  const outros = layout.controles.filter((x) => x.pagina !== c.pagina);
  return { ...layout, controles: [...outros, ...doIndice(lista)] };
}

const CAMPOS_EDITAVEIS = ['nome', 'acao', 'icone', 'cor', 'w', 'h', 'vertical'];
// Altera campos de um controle passando pela mesma normalização do `validar`. Campos fora da lista (id, pagina, ordem, tipo) são ignorados.
// Trocar a `acao` troca o `tipo` e, se o ícone (ou o nome) ainda era o padrão da ação antiga, passa ao padrão da nova.
export function editar(layout, id, campos, estadoAcoes) {
  const c = achar(layout, id);
  if (!c || !campos || typeof campos !== 'object') return layout;
  const mudancas = {};
  for (const k of CAMPOS_EDITAVEIS) if (k in campos) mudancas[k] = campos[k];
  if ('acao' in mudancas && !acaoSegura(mudancas.acao)) return layout;
  const mesclado = { ...c, ...mudancas };
  if (mudancas.acao && mudancas.acao !== c.acao) {
    if (!('icone' in mudancas) && c.icone === iconePadrao(c.acao)) mesclado.icone = iconePadrao(mudancas.acao);
    if (!('nome' in mudancas) && c.nome === nomePadrao(c.acao, estadoAcoes)) mesclado.nome = nomePadrao(mudancas.acao, estadoAcoes);
  }
  const novo = normalizarControle(mesclado, c.id, c.pagina, c.ordem);
  if (!novo) return layout;
  if (JSON.stringify(novo) === JSON.stringify(c)) return layout;
  return { ...layout, controles: layout.controles.map((x) => (x.id === id ? novo : x)) };
}

export function adicionarPagina(layout, nome, id = novoId('p')) {
  if (layout.paginas.length >= MAX_PAGINAS) return layout;
  const n = texto(nome, MAX_TEXTO, 'Página ' + (layout.paginas.length + 1));
  return { ...layout, paginas: [...layout.paginas, { id, nome: n }] };
}

export function renomearPagina(layout, id, nome) {
  const p = layout.paginas.find((x) => x.id === id);
  if (!p) return layout;
  const n = texto(nome, MAX_TEXTO, p.nome);
  if (n === p.nome) return layout;
  return { ...layout, paginas: layout.paginas.map((x) => (x.id === id ? { ...x, nome: n } : x)) };
}

// Remove a página e os controles dela. Nunca remove a última.
export function removerPagina(layout, id) {
  if (layout.paginas.length <= 1 || !layout.paginas.some((p) => p.id === id)) return layout;
  return renumerar({ ...layout, paginas: layout.paginas.filter((p) => p.id !== id), controles: layout.controles.filter((c) => c.pagina !== id) });
}

export function moverPagina(layout, id, novaPosicao) {
  const de = layout.paginas.findIndex((p) => p.id === id);
  if (de < 0 || !Number.isFinite(novaPosicao)) return layout;
  const para = Math.min(layout.paginas.length - 1, Math.max(0, Math.trunc(novaPosicao)));
  if (de === para) return layout;
  const paginas = [...layout.paginas];
  const [p] = paginas.splice(de, 1);
  paginas.splice(para, 0, p);
  return { ...layout, paginas };
}

// ---------- exportar e importar (D31, D32) ----------
export function paraExportar(layout) {
  return { app: 'stream-dock', v: VERSAO, paginas: layout.paginas, controles: layout.controles };
}

// Import: só aceita arquivos do Stream Dock (`app` igual) e passa pelo `validar` (D10). Devolve o layout ou null.
export function validarImport(bruto) {
  if (!bruto || typeof bruto !== 'object' || bruto.app !== 'stream-dock') return null;
  return validar(bruto);
}

// Resumo para a confirmação (D32). `acoesPc` = pc.dock.acoes (ou null). Indisponível = ação que o PC não tem
// (cadastrada que não está na lista, ou id fora do catálogo embutido). Nunca cria nada no PC.
export function resumoImport(bruto, validado, acoesPc) {
  const lista = Array.isArray(acoesPc) ? acoesPc : [];
  const brutos = bruto && Array.isArray(bruto.controles) ? bruto.controles.length : 0;
  const brutasP = bruto && Array.isArray(bruto.paginas) ? bruto.paginas.length : 0;
  const indisp = validado.controles.filter((c) => (ehCadastrada(c.acao) ? !lista.some((a) => a && a.id === c.acao) : !(CATALOGO[c.acao] || metaDoWidget(c.acao)))).length;
  return {
    paginas: validado.paginas.length,
    controles: validado.controles.length,
    descartados: Math.max(0, brutos - validado.controles.length) + Math.max(0, brutasP - validado.paginas.length),
    indisponiveis: indisp,
  };
}
