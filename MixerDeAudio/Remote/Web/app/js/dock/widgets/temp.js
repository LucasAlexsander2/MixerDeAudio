// Widget Temperatura (D36): GPU em °C pela mensagem `info` (campo tgpu). CPU não é lida (precisa de driver de kernel).
import { no, usarInfo } from './base.js';
import { faixaTemperatura } from './logica.js';

export function criarTemp(controle, tctx) {
  const el = no('div', 'dkw dkw-temp');
  const rot = no('div', 'dkw-rotulo', 'GPU');
  const valor = no('div', 'dkw-grande mono', '—');
  const cpu = no('div', 'dkw-extra', 'CPU: indisponível');
  cpu.title = 'A temperatura da CPU exige um driver de sistema e não é lida';
  cpu.hidden = controle.w < 2;
  const motivo = no('div', 'dkw-motivo-w', '');
  motivo.hidden = true;
  el.append(rot, valor, cpu, motivo);

  let ligado = false;
  let tgpu = null;
  let tcpu = null;
  function pintar() {
    const faixa = ligado ? faixaTemperatura(tgpu) : 'nd';
    el.dataset.faixa = faixa;
    valor.hidden = !(ligado && faixa !== 'nd'); // sem leitura: só o rótulo e o motivo (cabe no 1x1)
    if (!ligado) { motivo.textContent = 'Ligue "Estado do PC" nas Configurações do PC'; el.title = motivo.textContent; motivo.hidden = false; cpu.hidden = true; return; }
    cpu.hidden = controle.w < 2;
    cpu.textContent = typeof tcpu === 'number' ? 'CPU: ' + Math.round(tcpu) + '°' : 'CPU: indisponível';
    if (faixa === 'nd') { valor.textContent = '—'; motivo.textContent = 'Indisponível'; el.title = 'Sem GPU NVIDIA com leitura de temperatura'; motivo.hidden = false; el.setAttribute('aria-label', 'Temperatura da GPU indisponível'); return; }
    motivo.hidden = true;
    el.title = '';
    valor.textContent = Math.round(tgpu) + '°';
    el.setAttribute('aria-label', 'Temperatura da GPU: ' + Math.round(tgpu) + ' graus');
  }
  const info = usarInfo(tctx, (m) => { tgpu = m && typeof m.tgpu === 'number' ? m.tgpu : null; tcpu = m && typeof m.tcpu === 'number' ? m.tcpu : null; pintar(); },
    (ok) => { ligado = ok; pintar(); });
  return { el, atualizar: (e) => info.atualizar(e), habilitar() {}, destruir: () => info.destruir() };
}
