// Widget Infos do PC (D35): CPU, memória, GPU e (2x2) tempo ligado, pela assinatura `info`.
import { no, usarInfo } from './base.js';
import { pctMemoria, ligadoCurto } from './logica.js';

export function criarPc(controle, tctx) {
  const el = no('div', 'dkw dkw-pc');
  const completo = controle.h === 2;
  const linhas = {};
  const lista = no('div', 'dkw-linhas');
  for (const [k, rotulo] of [['cpu', 'CPU'], ['mem', 'Memória'], ['gpu', 'GPU']]) {
    const l = no('div', 'dkw-linha');
    const r = no('span', 'dkw-rotulo', rotulo);
    const v = no('span', 'dkw-num mono', '—');
    const barra = no('div', 'dkw-medida');
    const enche = no('i');
    barra.append(enche);
    l.append(r, v, barra);
    lista.append(l);
    linhas[k] = { v, enche };
  }
  const ligado = no('div', 'dkw-extra', '');
  ligado.hidden = !completo;
  const motivo = no('div', 'dkw-motivo-w', 'Ligue "Estado do PC" nas Configurações do PC');
  motivo.hidden = true;
  el.append(lista, ligado, motivo);

  function def(k, pct) {
    const l = linhas[k];
    if (typeof pct !== 'number') { l.v.textContent = '—'; l.enche.style.width = '0%'; return; }
    l.v.textContent = pct + '%';
    l.enche.style.width = Math.min(100, Math.max(0, pct)) + '%';
  }
  function pintar(m) {
    if (!m) return;
    def('cpu', typeof m.cpu === 'number' ? Math.round(m.cpu) : null);
    def('mem', m.mem ? pctMemoria(m.mem) : null);
    def('gpu', typeof m.gpu === 'number' ? Math.round(m.gpu) : null);
    ligado.textContent = 'Ligado há ' + ligadoCurto(m.ligado);
  }
  const info = usarInfo(tctx, pintar, (ok) => { lista.hidden = !ok; ligado.hidden = !ok || !completo; motivo.hidden = ok; });
  return { el, atualizar: (e) => info.atualizar(e), habilitar() {}, destruir: () => info.destruir() };
}
