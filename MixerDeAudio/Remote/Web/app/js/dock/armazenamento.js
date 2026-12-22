// Stream Dock: armazenamento do layout e das configurações no localStorage (via preferencias.js, já com try/catch).
// Chaves: dock.layout, dock.pagina, dock.modo, dock.destaque, dock.tema, dock.colunas, dock.tela-ligada, dock.escurecer.
import { ler, gravar } from '../preferencias.js';
import { layoutPadrao, migrar, RE_COR } from './layout.js';

export const CHAVES = {
  layout: 'dock.layout', modo: 'dock.modo', destaque: 'dock.destaque', tema: 'dock.tema',
  colunas: 'dock.colunas', telaLigada: 'dock.tela-ligada', escurecer: 'dock.escurecer', pagina: 'dock.pagina',
};

// As 8 cores de destaque configuráveis.
export const CORES = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']; // cores em css/tokens.css (--dock-c0 ...)
export const TEMAS = ['auto', 'claro', 'escuro'];
export const TEMPOS_ESCURECER = [30, 60, 120, 300, 0]; // segundos; 0 = nunca

export function lerModo() { return ler(CHAVES.modo, 'padrao') === 'dock' ? 'dock' : 'padrao'; }
export function gravarModo(modo) { gravar(CHAVES.modo, modo === 'dock' ? 'dock' : 'padrao'); }

// Última página vista (D29); o chamador confere se ela ainda existe no layout.
export function lerPagina() { const p = ler(CHAVES.pagina, ''); return typeof p === 'string' ? p : ''; }
export function gravarPagina(id) { gravar(CHAVES.pagina, String(id)); }

// Configurações com valores padrão e validação.
export function lerConfig() {
  const destaque = ler(CHAVES.destaque, CORES[0]);
  const tema = ler(CHAVES.tema, 'auto');
  const colunas = ler(CHAVES.colunas, 0);
  const esc = ler(CHAVES.escurecer, 60);
  const tela = ler(CHAVES.telaLigada, true);
  return {
    destaque: typeof destaque === 'string' && RE_COR.test(destaque) ? destaque : CORES[0],
    tema: TEMAS.includes(tema) ? tema : 'auto',
    colunas: Number.isInteger(colunas) && colunas >= 3 && colunas <= 6 ? colunas : 0, // 0 = automático (4 em pé, 6 deitado)
    escurecer: TEMPOS_ESCURECER.includes(esc) ? esc : 60,
    telaLigada: tela !== false,
  };
}
export function gravarConfig(parcial) {
  if ('destaque' in parcial) gravar(CHAVES.destaque, parcial.destaque);
  if ('tema' in parcial) gravar(CHAVES.tema, parcial.tema);
  if ('colunas' in parcial) gravar(CHAVES.colunas, parcial.colunas);
  if ('escurecer' in parcial) gravar(CHAVES.escurecer, parcial.escurecer);
  if ('telaLigada' in parcial) gravar(CHAVES.telaLigada, !!parcial.telaLigada);
}

// Layout guardado (validado); se não houver ou estiver estragado, o padrão (D11).
export function carregarLayout() {
  return migrar(ler(CHAVES.layout, null)) || layoutPadrao();
}

// Grava o layout depois de 300 ms sem novas alterações (D3). `agora()` grava na hora.
let timer = 0;
let pendente = null;
export function salvarLayout(layout) {
  pendente = layout;
  clearTimeout(timer);
  timer = setTimeout(agora, 300);
}
export function agora() {
  clearTimeout(timer);
  timer = 0;
  if (pendente) { gravar(CHAVES.layout, pendente); pendente = null; }
}
