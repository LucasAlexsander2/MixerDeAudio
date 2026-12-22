// Widget Música (D37): título, artista, anterior/play-pause/próxima, tempo e barra de busca.
// O celular avança a posição sozinho enquanto toca; arrastar a barra só envia `buscar` ao soltar.
import { icone } from '../../icones.js';
import { no } from './base.js';
import { formatarTempo, posicaoAtual, fracaoNaBarra, escolherApp, podeBuscar } from './logica.js';

const ESPERA_ECO_MS = 800;
const TICK_MS = 500;
const MOTIVO_SEM_BUSCA = 'Este app não permite pular';

function botao(nome, rotulo, classe) {
  const b = no('button', 'dkm-btn ' + classe);
  b.type = 'button';
  b.setAttribute('aria-label', rotulo);
  const i = no('i', 'ic');
  i.innerHTML = icone(nome);
  b.append(i);
  return { el: b, definirIcone(n) { i.innerHTML = icone(n); } };
}

export function criarMusica(controle, tctx) {
  const el = no('div', 'dkw dkw-musica sz-' + controle.w + 'x' + controle.h);
  const titulo = no('div', 'dkm-titulo', 'Nada tocando');
  const artista = no('div', 'dkm-artista');
  artista.hidden = controle.h < 2;
  const ant = botao('prev', 'Anterior', 'dkm-ant');
  const pp = botao('play', 'Tocar ou pausar', 'dkm-pp');
  const prox = botao('next', 'Próxima', 'dkm-prox');
  const controles = no('div', 'dkm-controles');
  controles.append(ant.el, pp.el, prox.el);
  const barra = no('div', 'dkm-barra');
  barra.setAttribute('role', 'slider');
  barra.setAttribute('aria-label', 'Posição da música');
  barra.setAttribute('aria-valuemin', '0');
  barra.setAttribute('data-sem-gesto', '');
  barra.tabIndex = 0;
  const trilho = no('div', 'dkm-trilho');
  const enche = no('i', 'dkm-enche');
  const ponto = no('i', 'dkm-ponto');
  trilho.append(enche, ponto);
  barra.append(trilho);
  const tempo = no('div', 'dkm-tempo mono', '0:00 / 0:00');
  const motivo = no('div', 'dkm-motivo', MOTIVO_SEM_BUSCA);
  motivo.hidden = true;
  const linhaBarra = no('div', 'dkm-linha');
  linhaBarra.append(barra, tempo);
  el.append(titulo, artista, controles, linhaBarra, motivo);

  // dados do último estado
  let app = null; // { chave }
  let md = null;
  let marca = { pos: 0, dur: 0, tocando: false, titulo: '' };
  let recebidoEm = Date.now();
  let ligado = true;
  let arrastando = false;
  let fracDrag = 0;
  let retidoAte = 0;
  const retida = () => arrastando || Date.now() < retidoAte;
  const buscavel = () => ligado && podeBuscar(md);

  function pintarPos(seg, dur) {
    const f = dur > 0 ? Math.min(1, Math.max(0, seg / dur)) : 0;
    el.style.setProperty('--f', (f * 100).toFixed(2) + '%');
    tempo.textContent = formatarTempo(seg) + ' / ' + formatarTempo(dur);
    barra.setAttribute('aria-valuemax', String(Math.round(dur)));
    barra.setAttribute('aria-valuenow', String(Math.round(seg)));
    barra.setAttribute('aria-valuetext', formatarTempo(seg) + ' de ' + formatarTempo(dur));
  }
  function pintar() {
    if (!md) { pintarPos(0, 0); return; }
    if (arrastando) { pintarPos(fracDrag * md.dur, md.dur); return; }
    if (retida()) return;
    pintarPos(posicaoAtual(marca.pos, marca.dur, marca.tocando, recebidoEm, Date.now()), marca.dur);
  }
  const tick = setInterval(() => { if (tctx.topo()) pintar(); }, TICK_MS);

  function enviarMidia(acao) {
    if (!app || !ligado) return;
    tctx.vibrar();
    tctx.enviar({ t: 'midia', app: app.chave, acao });
  }
  ant.el.addEventListener('click', () => enviarMidia('ant'));
  pp.el.addEventListener('click', () => enviarMidia('pp'));
  prox.el.addEventListener('click', () => enviarMidia('prox'));

  function enviarBusca(seg) {
    if (!app) return;
    tctx.enviar({ t: 'buscar', app: app.chave, s: Math.round(seg) });
  }
  const fracDoEvento = (e) => { const r = barra.getBoundingClientRect(); return fracaoNaBarra(e.clientX, r.left, r.width); };
  barra.addEventListener('pointerdown', (e) => {
    if (!buscavel() || !e.isPrimary || e.button > 0) return;
    arrastando = true;
    try { barra.setPointerCapture(e.pointerId); } catch { /* sem captura */ }
    tctx.vibrar();
    fracDrag = fracDoEvento(e);
    barra.classList.add('arrastando');
    pintar();
  });
  barra.addEventListener('pointermove', (e) => {
    if (!arrastando || !e.isPrimary) return;
    fracDrag = fracDoEvento(e);
    pintar();
  });
  function fim(e, enviar) {
    if (!arrastando) return;
    if (enviar) fracDrag = fracDoEvento(e);
    arrastando = false;
    barra.classList.remove('arrastando');
    retidoAte = Date.now() + ESPERA_ECO_MS;
    if (enviar && md) {
      const s = fracDrag * md.dur;
      // mostra o ponto escolhido até o eco do PC chegar
      marca = { ...marca, pos: s };
      recebidoEm = Date.now();
      enviarBusca(s); // um único envio, ao soltar
    }
    pintar();
  }
  barra.addEventListener('pointerup', (e) => fim(e, true));
  barra.addEventListener('pointercancel', (e) => fim(e, false));
  barra.addEventListener('lostpointercapture', (e) => { if (arrastando) fim(e, false); });
  barra.addEventListener('keydown', (e) => {
    if (!buscavel()) return;
    const passo = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : 0;
    if (!passo) return;
    e.preventDefault();
    const atual = posicaoAtual(marca.pos, marca.dur, marca.tocando, recebidoEm, Date.now());
    const s = Math.min(md.dur, Math.max(0, atual + passo));
    marca = { ...marca, pos: s };
    recebidoEm = Date.now();
    retidoAte = Date.now() + ESPERA_ECO_MS;
    enviarBusca(s);
    pintar();
  });

  function aplicar() {
    const tem = !!md;
    el.classList.toggle('vazio', !tem);
    titulo.textContent = tem ? (md.titulo || 'Sem título') : 'Nada tocando';
    artista.textContent = tem ? (md.artista || '') : '';
    pp.definirIcone(tem && md.tocando ? 'pause' : 'play');
    ant.el.disabled = !ligado || !tem || !md.ant;
    pp.el.disabled = !ligado || !tem || !md.pp;
    prox.el.disabled = !ligado || !tem || !md.prox;
    const pode = buscavel();
    barra.setAttribute('aria-disabled', String(!pode));
    barra.classList.toggle('desativada', !pode);
    motivo.hidden = !(tem && !podeBuscar(md));
    barra.title = tem && !podeBuscar(md) ? MOTIVO_SEM_BUSCA : '';
    tempo.hidden = !tem;
    pintar();
  }

  return {
    el,
    atualizar(estado) {
      const a = escolherApp(estado);
      app = a ? { chave: a.chave } : null;
      md = a ? a.midia : null;
      if (md) {
        const novo = { pos: +md.pos || 0, dur: +md.dur || 0, tocando: !!md.tocando, titulo: md.titulo || '' };
        // só renova o instante de recebimento quando o PC mandou algo novo (o mesmo estado reaplicado não zera a contagem);
        // durante e logo depois do arrasto a tela não usa este valor (retida()), mas ele fica guardado para quando a espera acabar
        if (novo.pos !== marca.pos || novo.dur !== marca.dur || novo.tocando !== marca.tocando || novo.titulo !== marca.titulo) { marca = novo; recebidoEm = Date.now(); }
      }
      aplicar();
    },
    habilitar(v) { ligado = v; aplicar(); },
    destruir() { clearInterval(tick); },
  };
}
