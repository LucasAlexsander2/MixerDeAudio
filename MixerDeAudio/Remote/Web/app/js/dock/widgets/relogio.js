// Widget Relógio (D34): hora e data do celular, atualizados a cada segundo só com o dock no topo.
import { no } from './base.js';

export function criarRelogio(controle, tctx) {
  const el = no('div', 'dkw dkw-relogio');
  const hora = no('div', 'dkw-hora mono');
  const data = no('div', 'dkw-data');
  el.append(hora, data);
  const pequeno = controle.w === 1 && controle.h === 1;
  let fmtHora = null;
  let fmtData = null;
  try {
    fmtHora = new Intl.DateTimeFormat(undefined, pequeno ? { hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtData = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
  } catch { /* sem Intl: usa o formato padrão */ }
  let timer = 0;
  function pintar() {
    const d = new Date();
    hora.textContent = fmtHora ? fmtHora.format(d) : d.toLocaleTimeString();
    data.textContent = fmtData ? fmtData.format(d) : d.toLocaleDateString();
    el.setAttribute('aria-label', hora.textContent + ', ' + data.textContent);
  }
  function parar() { clearInterval(timer); timer = 0; }
  function sync(topo) {
    if (topo && !timer) { pintar(); timer = setInterval(pintar, 1000); }
    else if (!topo) parar();
  }
  el.setAttribute('role', 'timer');
  pintar();
  const cancelar = tctx.aoTopo(sync);
  sync(tctx.topo());
  return { el, atualizar() {}, habilitar() {}, destruir() { parar(); cancelar(); } };
}
