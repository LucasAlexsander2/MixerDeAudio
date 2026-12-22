// Stream Dock: único ponto que fala com o PC (Fase 19, D4, D5 e seção 7). Cada ação vira { t:'dock', acao, v }.
// O PC só executa IDs do catálogo dele; aqui nunca vai texto livre. A resposta { t:'dock-ok', acao, ok, erro } chega por aoMensagem.

const RE_ACAO = /^[a-z0-9:_-]{1,40}$/;
const ESPERA_RESPOSTA_MS = 3000;
export const ERROS = {
  desconhecida: 'Ação não cadastrada no PC',
  indisponivel: 'Indisponível no PC',
  falhou: 'Não foi possível executar',
  limite: 'Aguarde um instante',
  sem_resposta: 'O PC não respondeu',
};

// opções: { enviar(obj), aoMensagem(tipo, fn) }. Devolve { acionar(acao, v), aoResultado(acao, fn), destruir() }.
//  - acionar: manda o comando (v inteiro 0 a 100 opcional); devolve false se a ação for inválida.
//  - aoResultado(acao, fn(ok, erro)): resposta das ações de um toque; devolve a função que cancela.
//  - esperar(acao): marca que uma resposta é esperada; sem resposta em 3 s o ouvinte recebe sem_resposta.
export function criarComandos({ enviar, aoMensagem }) {
  const ouvintes = new Map(); // acao -> Set<fn>
  const esperas = new Map();  // acao -> timer

  function avisar(acao, ok, erro) {
    clearTimeout(esperas.get(acao));
    esperas.delete(acao);
    for (const fn of [...(ouvintes.get(acao) || [])]) { try { fn(ok, erro); } catch (e) { console.error(e); } }
  }
  const cancelar = aoMensagem('dock-ok', (m) => {
    if (m && typeof m.acao === 'string') avisar(m.acao, m.ok === true, typeof m.erro === 'string' ? m.erro : '');
  });

  return {
    acionar(acao, v, { esperarResposta = false } = {}) {
      if (typeof acao !== 'string' || !RE_ACAO.test(acao)) return false;
      const msg = { t: 'dock', acao };
      if (v !== undefined) msg.v = Math.min(100, Math.max(0, Math.round(+v) || 0));
      if (esperarResposta) {
        clearTimeout(esperas.get(acao));
        esperas.set(acao, setTimeout(() => avisar(acao, false, 'sem_resposta'), ESPERA_RESPOSTA_MS));
      }
      enviar(msg);
      return true;
    },
    aoResultado(acao, fn) {
      let conj = ouvintes.get(acao);
      if (!conj) { conj = new Set(); ouvintes.set(acao, conj); }
      conj.add(fn);
      return () => conj.delete(fn);
    },
    destruir() { cancelar(); for (const t of esperas.values()) clearTimeout(t); esperas.clear(); ouvintes.clear(); },
  };
}
