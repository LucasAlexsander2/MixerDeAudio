// Stream Dock: histórico de desfazer (Fase 19b, D25). Funções puras e imutáveis, sem DOM: cada função devolve um histórico novo.
// Histórico: { pilha: [layout anterior, ...] (o último é o mais recente), grupo: string|null }.
// `grupo` junta várias alterações numa só (digitar o nome): só a primeira empilha o layout anterior.

export const MAX_HISTORICO = 20;

export const vazio = () => ({ pilha: [], grupo: null });

// Guarda o layout ANTERIOR à operação. Com `grupo` igual ao do último empilhamento, não empilha de novo.
export function empilhar(hist, anterior, grupo = null) {
  if (grupo && hist.grupo === grupo) return hist;
  const pilha = [...hist.pilha, anterior];
  while (pilha.length > MAX_HISTORICO) pilha.shift();
  return { pilha, grupo: grupo || null };
}

// Fecha o grupo atual (a próxima digitação conta como outra operação).
export function encerrarGrupo(hist) {
  return hist.grupo === null ? hist : { pilha: hist.pilha, grupo: null };
}

export const podeDesfazer = (hist) => hist.pilha.length > 0;

// Devolve { hist, layout }; sem histórico, `layout` é null e o histórico não muda.
export function desfazer(hist) {
  if (!hist.pilha.length) return { hist, layout: null };
  return { hist: { pilha: hist.pilha.slice(0, -1), grupo: null }, layout: hist.pilha[hist.pilha.length - 1] };
}
