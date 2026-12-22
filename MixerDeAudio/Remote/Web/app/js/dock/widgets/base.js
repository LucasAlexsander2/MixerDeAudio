// Stream Dock (Fase 19c): auxiliares dos widgets. `tctx` é o contexto da tela do dock:
// { comandos, vibrar, avisar, enviar, aoMensagem(tipo, fn), assinar(grupo), topo() -> bool, aoTopo(fn(bool)) -> cancelar }.

export function no(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

// Assinatura do grupo `info` (D35): só enquanto o widget existe, o dock está no topo e o grupo "estado" está ligado no PC.
// aoInfo(msg) recebe cada mensagem `info`; aoLigado(bool) avisa quando o grupo liga ou desliga (inclusive na primeira vez).
export function usarInfo(tctx, aoInfo, aoLigado) {
  let soltar = null;
  let ligado = null;
  const sync = () => {
    const quer = !!(tctx.topo() && ligado && tctx.assinar);
    if (quer && !soltar) soltar = tctx.assinar('info');
    else if (!quer && soltar) { soltar(); soltar = null; }
  };
  const cancelarMsg = tctx.aoMensagem ? tctx.aoMensagem('info', aoInfo) : () => {};
  const cancelarTopo = tctx.aoTopo(sync);
  return {
    atualizar(estado) {
      const ok = !!(estado && estado.ferr && estado.ferr.estado);
      if (ok !== ligado) { ligado = ok; aoLigado(ok); }
      sync();
    },
    destruir() { cancelarMsg(); cancelarTopo(); if (soltar) { soltar(); soltar = null; } },
  };
}
