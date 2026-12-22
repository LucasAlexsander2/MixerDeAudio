// Stream Dock (Fase 19c, D33): dados fixos dos widgets, sem DOM. Usado pelo layout.js (validação) e pelo registro em index.js.
// Widget é uma ação com prefixo `w:`; `tamanhos` lista os [w, h] aceitos e `padrao` é o tamanho de um widget novo.
export const WIDGETS_META = {
  'w:relogio': { nome: 'Relógio', icone: 'clock', tamanhos: [[1, 1], [2, 1], [2, 2]], padrao: [2, 1] },
  'w:pc': { nome: 'PC', icone: 'cpu', tamanhos: [[2, 1], [2, 2]], padrao: [2, 2] },
  'w:temp': { nome: 'Temperatura', icone: 'thermo', tamanhos: [[1, 1], [2, 1]], padrao: [1, 1] },
  'w:musica': { nome: 'Música', icone: 'music', tamanhos: [[2, 1], [2, 2]], padrao: [2, 2] },
};

export const ehWidget = (acao) => typeof acao === 'string' && acao.startsWith('w:');
export const metaDoWidget = (acao) => (Object.hasOwn(WIDGETS_META, acao) ? WIDGETS_META[acao] : null);

// Tamanho aceito pelo widget; fora da lista vira o padrão (D33).
export function tamanhoDoWidget(acao, w, h) {
  const m = metaDoWidget(acao);
  if (!m) return [1, 1];
  return m.tamanhos.some(([a, b]) => a === w && b === h) ? [w, h] : [...m.padrao];
}
