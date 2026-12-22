// Stream Dock: registro dos tipos de controle (Fase 19, D2). Um tipo novo = uma entrada nova em TIPOS; a tela não muda.
// Cada tipo: { criar(controle, ctx) -> { el, atualizar(estado), habilitar(bool), destruir() } }.
// ctx: { comandos, vibrar() }. `estado` é o estado completo do PC (ou null).
import { icone } from '../icones.js';
import { CATALOGO, ehCadastrada } from './layout.js';
import { WIDGETS } from './widgets/index.js';

const INTERVALO_MS = 50;  // no máximo um envio a cada 50 ms enquanto arrasta
const ESPERA_ECO_MS = 500; // ignora o valor vindo do PC enquanto arrasta e logo depois de soltar
const FEEDBACK_MS = 600;

// O que o estado do PC diz sobre uma ação: { disp, motivo, valor (slider), ativo (toggle) }.
export function lerEstado(acao, estado) {
  const g = (estado && estado.geral) || {};
  const pc = (estado && estado.pc) || {};
  switch (acao) {
    case 'vol': return { disp: !!g.disponivel, motivo: 'Sem saída de áudio', valor: Math.round(+g.volume || 0) };
    case 'mudo': return { disp: !!g.disponivel, motivo: 'Sem saída de áudio', ativo: !!g.mudo };
    case 'brilho': {
      const lista = Array.isArray(pc.brilho) ? pc.brilho : [];
      const b = lista.find((x) => x && x.tela === 0) || lista[0];
      if (!b || b.valor == null) return { disp: false, motivo: 'Monitor sem ajuste de brilho', valor: 0 };
      return { disp: true, motivo: '', valor: Math.round(+b.valor || 0) };
    }
    case 'mic': {
      const m = pc.dock && pc.dock.mic;
      if (!m) return { disp: true, motivo: '', ativo: false, semDado: true };
      return { disp: m.disp !== false, motivo: 'Sem microfone no PC', ativo: !!m.mudo };
    }
    default:
      if (ehCadastrada(acao)) {
        const lista = pc.dock && Array.isArray(pc.dock.acoes) ? pc.dock.acoes : null;
        const ok = !!(lista && lista.some((a) => a && a.id === acao));
        return { disp: ok, motivo: 'Ação não cadastrada no PC' };
      }
      return { disp: !!CATALOGO[acao], motivo: 'Ação desconhecida' };
  }
}

function montarTecla(controle, classe) {
  const el = document.createElement('div');
  el.className = 'dk-tecla ' + classe;
  el.dataset.id = controle.id;
  el.dataset.acao = controle.acao;
  el.style.gridColumn = 'span ' + controle.w;
  el.style.gridRow = 'span ' + controle.h;
  if (controle.cor) el.style.setProperty('--cor', 'var(--dock-' + controle.cor + ')');
  return el;
}
const ic = () => { const i = document.createElement('i'); i.className = 'ic'; return i; };
const rot = (cls, t) => { const s = document.createElement('span'); s.className = cls; s.textContent = t; return s; };

// ---------- slider: arrastar em qualquer ponto; valor em % ----------
function criarSlider(controle, ctx) {
  const vertical = !!controle.vertical;
  const el = montarTecla(controle, 'dk-slider ' + (vertical ? 'vertical' : 'horizontal'));
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', controle.nome);
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.tabIndex = 0;
  el.setAttribute('data-sem-gesto', ''); // arrastar o slider nunca volta a tela nem troca de página
  const enchimento = document.createElement('div');
  enchimento.className = 'dk-enchimento';
  const icone1 = ic();
  icone1.innerHTML = icone(controle.icone);
  const nome = rot('dk-nome', controle.nome);
  const num = rot('dk-valor mono', '0%');
  const aviso = rot('dk-motivo', '');
  aviso.hidden = true;
  el.append(enchimento, icone1, nome, num, aviso);

  let valor = 0;
  let disp = true;
  let ligado = true;
  let arrastando = false;
  let retidoAte = 0;
  let adiado = null;
  let timerAdiado = 0;
  let ultimoEnvio = 0;
  let pendente = null;
  let timerEnvio = 0;

  function pintar(v) {
    valor = v;
    el.style.setProperty('--p', v + '%');
    num.textContent = v + '%';
    el.setAttribute('aria-valuenow', String(v));
  }
  const retida = () => arrastando || Date.now() < retidoAte;
  function enviar(v) {
    clearTimeout(timerEnvio);
    timerEnvio = 0;
    ultimoEnvio = Date.now();
    pendente = null;
    ctx.comandos.acionar(controle.acao, v);
  }
  function emitir(v, final) {
    pintar(v); // a tela responde na hora
    if (final) { enviar(v); return; }
    pendente = v;
    const espera = INTERVALO_MS - (Date.now() - ultimoEnvio);
    if (espera <= 0) enviar(v);
    else if (!timerEnvio) timerEnvio = setTimeout(() => { if (pendente !== null) enviar(pendente, false); }, espera);
  }
  function valorDoPonto(e) {
    const r = el.getBoundingClientRect();
    const f = vertical ? 1 - (e.clientY - r.top) / (r.height || 1) : (e.clientX - r.left) / (r.width || 1);
    return Math.min(100, Math.max(0, Math.round(f * 100)));
  }
  function soltar() {
    arrastando = false;
    retidoAte = Date.now() + ESPERA_ECO_MS;
    clearTimeout(timerAdiado);
    timerAdiado = setTimeout(() => { if (!retida() && adiado !== null) { const v = adiado; adiado = null; pintar(v); } }, ESPERA_ECO_MS + 20);
  }

  el.addEventListener('pointerdown', (e) => {
    if (!ligado || !disp || !e.isPrimary || e.button > 0) return;
    arrastando = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* sem captura */ }
    ctx.vibrar();
    emitir(valorDoPonto(e), false);
  });
  el.addEventListener('pointermove', (e) => { if (arrastando && e.isPrimary) emitir(valorDoPonto(e), false); });
  const fim = (e) => {
    if (!arrastando) return;
    if (e.type === 'pointerup') emitir(valorDoPonto(e), true);
    else emitir(valor, true); // cancelado: manda o último valor mostrado
    soltar();
  };
  el.addEventListener('pointerup', fim);
  el.addEventListener('pointercancel', fim);
  el.addEventListener('lostpointercapture', (e) => { if (arrastando) fim({ type: 'pointercancel', pointerId: e.pointerId }); });
  el.addEventListener('keydown', (e) => {
    if (!ligado || !disp) return;
    const passo = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!passo) return;
    e.preventDefault();
    retidoAte = Date.now() + ESPERA_ECO_MS;
    emitir(Math.min(100, Math.max(0, valor + passo * 5)), true);
  });

  pintar(0);
  return {
    el,
    atualizar(estado) {
      const s = lerEstado(controle.acao, estado);
      disp = s.disp;
      el.classList.toggle('indisp', !disp);
      aviso.hidden = disp;
      aviso.textContent = disp ? '' : s.motivo;
      num.hidden = !disp;
      el.setAttribute('aria-disabled', String(!disp || !ligado));
      if (!disp) { pintar(0); return; }
      if (retida()) { adiado = s.valor; return; }
      adiado = null;
      if (s.valor !== valor) pintar(s.valor);
    },
    habilitar(v) { ligado = v; el.classList.toggle('off', !v); el.setAttribute('aria-disabled', String(!v || !disp)); },
    destruir() { clearTimeout(timerEnvio); clearTimeout(timerAdiado); },
  };
}

// ---------- alternância: ativo e inativo distintos por cor e por ícone ----------
function criarToggle(controle, ctx) {
  const el = montarTecla(controle, 'dk-toggle');
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  const cat = CATALOGO[controle.acao] || {};
  const iconeOff = controle.icone || cat.icone || 'volume';
  const iconeOn = cat.iconeOn || iconeOff;
  const icone1 = ic();
  const nome = rot('dk-nome', controle.nome);
  const aviso = rot('dk-motivo', '');
  aviso.hidden = true;
  el.append(icone1, nome, aviso);

  let ativo = false;
  let disp = true;
  let ligado = true;
  function pintar() {
    el.classList.toggle('ativo', ativo);
    el.setAttribute('aria-pressed', String(ativo));
    // o ícone "ativo" só troca se o controle mantiver o ícone padrão; um ícone escolhido pelo usuário fica e a cor mostra o estado
    icone1.innerHTML = icone(ativo && iconeOff === cat.icone ? iconeOn : iconeOff);
  }
  function tocar() {
    if (!ligado || !disp) return;
    ctx.vibrar();
    ctx.comandos.acionar(controle.acao, ativo ? 0 : 1); // pede o contrário; a tela só muda quando o PC confirmar
  }
  el.addEventListener('click', tocar);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tocar(); } });
  pintar();
  return {
    el,
    atualizar(estado) {
      const s = lerEstado(controle.acao, estado);
      disp = s.disp;
      el.classList.toggle('indisp', !disp);
      aviso.hidden = disp;
      aviso.textContent = disp ? '' : s.motivo;
      el.setAttribute('aria-disabled', String(!disp || !ligado));
      ativo = disp && !!s.ativo;
      pintar();
    },
    habilitar(v) { ligado = v; el.classList.toggle('off', !v); el.setAttribute('aria-disabled', String(!v || !disp)); },
    destruir() {},
  };
}

// ---------- ação de um toque: feedback ao tocar e sucesso/erro ----------
function criarAcao(controle, ctx) {
  const el = montarTecla(controle, 'dk-acao');
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  const icone1 = ic();
  icone1.innerHTML = icone(controle.icone);
  const nome = rot('dk-nome', controle.nome);
  const aviso = rot('dk-motivo', '');
  aviso.hidden = true;
  el.append(icone1, nome, aviso);

  let disp = true;
  let ligado = true;
  let timerFim = 0;
  function mostrar(ok, erro) {
    clearTimeout(timerFim);
    el.classList.remove('enviando');
    el.classList.toggle('ok', ok);
    el.classList.toggle('erro', !ok);
    icone1.innerHTML = icone(ok ? 'check' : 'alerta');
    if (!ok) ctx.avisar(ctx.textoErro(erro));
    timerFim = setTimeout(() => {
      el.classList.remove('ok', 'erro');
      icone1.innerHTML = icone(controle.icone);
    }, FEEDBACK_MS);
  }
  const cancelar = ctx.comandos.aoResultado(controle.acao, (ok, erro) => { if (el.classList.contains('enviando')) mostrar(ok, erro); });

  function tocar() {
    if (!ligado || !disp) return;
    ctx.vibrar();
    el.classList.add('enviando');
    ctx.comandos.acionar(controle.acao, undefined, { esperarResposta: true });
  }
  el.addEventListener('click', tocar);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tocar(); } });
  return {
    el,
    atualizar(estado) {
      const s = lerEstado(controle.acao, estado);
      disp = s.disp;
      el.classList.toggle('indisp', !disp);
      aviso.hidden = disp;
      aviso.textContent = disp ? '' : s.motivo;
      el.setAttribute('aria-disabled', String(!disp || !ligado));
      // play/pausa mostra o ícone do que o toque fará, se o estado souber (mantém o escolhido pelo usuário)
    },
    habilitar(v) { ligado = v; el.classList.toggle('off', !v); el.setAttribute('aria-disabled', String(!v || !disp)); },
    destruir() { clearTimeout(timerFim); cancelar(); },
  };
}

// ---------- widget (19c, D33): o `controle.acao` (`w:...`) escolhe a entrada de WIDGETS ----------
function criarWidget(controle, ctx) {
  const w = WIDGETS[controle.acao];
  const el = montarTecla(controle, 'dk-widget');
  el.dataset.widget = controle.acao;
  el.classList.add('dkz-' + controle.w + 'x' + controle.h);
  if (!w) {
    el.classList.add('indisp');
    el.append(rot('dk-nome', controle.nome), rot('dk-motivo', 'Widget desconhecido'));
    return { el, atualizar() {}, habilitar() {}, destruir() {} };
  }
  const interno = w.criar(controle, ctx);
  el.append(interno.el);
  return {
    el,
    atualizar(estado) { interno.atualizar(estado); },
    habilitar(v) { el.classList.toggle('off', !v); interno.habilitar(v); },
    destruir() { interno.destruir(); },
  };
}

export const TIPOS = {
  widget: { criar: criarWidget },
  slider: { criar: criarSlider },
  toggle: { criar: criarToggle },
  acao: { criar: criarAcao },
};

// Cria o controle pelo registro; tipo desconhecido vira ação (nunca derruba a tela).
export function criarControle(controle, ctx) {
  const t = TIPOS[controle.tipo] || TIPOS.acao;
  return t.criar(controle, ctx);
}
