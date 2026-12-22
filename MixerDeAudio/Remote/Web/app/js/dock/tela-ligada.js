// Stream Dock: manter a tela ligada (D15, corrigido na 19c, D41/D42) e escurecer a interface (D16).
// 1) Screen Wake Lock API quando existir (só em HTTPS/localhost); 2) senão, um vídeo real, mudo e quase invisível em loop
// (técnica NoSleep), embutido em base64 (js/dock/video-acordado.js, sem pedido de rede).
// O vídeo é criado e carregado ao abrir o dock; o play() é chamado de forma SÍNCRONA dentro do toque (nunca depois de um await).
import { VIDEO_MP4, VIDEO_WEBM } from './video-acordado.js';

function criarVideo() {
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.loop = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.setAttribute('muted', '');
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.setAttribute('aria-hidden', 'true');
  v.tabIndex = -1;
  // 16x16, no canto inferior, dentro da área visível e com opacidade > 0 (display:none ou fora da tela não seguram a tela)
  v.style.cssText = 'position:fixed;left:0;bottom:0;width:16px;height:16px;opacity:.01;pointer-events:none;z-index:2147483000';
  const mp4 = !!(v.canPlayType && v.canPlayType('video/mp4'));
  v.src = mp4 ? VIDEO_MP4 : VIDEO_WEBM;
  v.dataset.formato = mp4 ? 'mp4' : 'webm';
  return v;
}

// Texto curto do motivo de uma falha (nome do erro do play/wake lock).
export function motivoDoErro(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError') return 'o navegador não permitiu';
  if (n === 'NotSupportedError') return 'formato de vídeo não suportado';
  if (n === 'AbortError') return 'interrompido';
  return n || 'erro desconhecido';
}

// Texto do diagnóstico (D42). `d` = { metodo: 'wakelock'|'video'|'nenhum', aguardando, motivo, http }.
export function textoDiagnostico(d) {
  if (d.metodo === 'wakelock') return 'Wake Lock';
  if (d.metodo === 'video') return 'vídeo';
  if (d.aguardando) return 'aguardando o primeiro toque';
  return 'não funcionou' + (d.motivo ? ' (' + d.motivo + ')' : '');
}
export const DICA_FLAGS = 'No Android com Chrome: abra chrome://flags, procure "Insecure origins treated as secure", ative e informe o endereço deste dock (http, IP do PC e porta).';

// opções: { aoFalhar(texto) } (aviso discreto, no máximo uma vez), { aoMudar(diagnostico) }.
// Devolve { ativar(), retomar(), desativar(), ativa(), diagnostico(), destruir() }.
//  - ativar(): o dock abriu (e a opção está ligada): carrega o vídeo, tenta o Wake Lock e tenta tocar.
//  - retomar(): CHAME DENTRO DO HANDLER DO TOQUE, de forma síncrona. Toca o vídeo se ainda não estiver tocando.
//  - desativar(): solta tudo (sair do dock, opção desligada, app minimizado).
export function criarTelaLigada({ aoFalhar, aoMudar } = {}) {
  let querendo = false;
  let sentinela = null;
  let video = null;
  let avisou = false;
  let pedindoLock = false;
  let usarVideo = false; // true quando não há Wake Lock (ou ele foi negado)
  let motivo = '';
  let aguardando = false;

  const videoTocando = () => !!(video && !video.paused && !video.ended && video.readyState >= 2);
  const ativa = () => !!sentinela || (usarVideo && videoTocando());
  const http = () => typeof location !== 'undefined' && location.protocol === 'http:';
  function diagnostico() {
    const metodo = sentinela ? 'wakelock' : (usarVideo && videoTocando() ? 'video' : 'nenhum');
    const d = { metodo, aguardando: querendo && aguardando && metodo === 'nenhum', motivo, http: http(), formato: video ? video.dataset.formato : '' };
    d.texto = textoDiagnostico(d);
    return d;
  }
  const mudou = () => { if (aoMudar) aoMudar(diagnostico()); };

  function falhou(m) {
    motivo = m;
    aguardando = false;
    if (!avisou && aoFalhar) { avisou = true; aoFalhar('Não foi possível manter a tela ligada neste aparelho'); }
    mudou();
  }

  function garantirVideo() {
    if (video) return;
    video = criarVideo();
    for (const t of ['playing', 'pause', 'emptied', 'ended', 'error']) video.addEventListener(t, mudou);
    video.addEventListener('error', () => { motivo = 'vídeo não carregou'; mudou(); });
    document.body.append(video);
    try { video.load(); } catch { /* ok */ }
  }

  // SÍNCRONO: play() direto, sem await antes. `doToque` marca que a tentativa nasceu de um toque (falha vira diagnóstico).
  function tocarVideo(doToque) {
    garantirVideo();
    if (videoTocando()) { motivo = ''; aguardando = false; mudou(); return; }
    let p;
    try { p = video.play(); } catch (e) { if (doToque) falhou(motivoDoErro(e)); return; }
    if (p && p.then) {
      p.then(() => { motivo = ''; aguardando = false; mudou(); },
        (e) => { if (doToque) falhou(motivoDoErro(e)); else { aguardando = true; mudou(); } });
    }
  }

  async function pedirWakeLock() {
    if (pedindoLock || sentinela || !querendo || document.visibilityState !== 'visible') return;
    pedindoLock = true;
    try {
      const s = await navigator.wakeLock.request('screen');
      if (!querendo) { try { await s.release(); } catch { /* já solto */ } return; }
      sentinela = s;
      usarVideo = false;
      motivo = '';
      s.addEventListener('release', () => { if (sentinela === s) { sentinela = null; mudou(); } });
    } catch (e) {
      usarVideo = true; // Wake Lock negado: cai para o vídeo
      motivo = motivoDoErro(e);
      aguardando = true;
    } finally { pedindoLock = false; mudou(); }
  }

  function soltar() {
    if (sentinela) { const s = sentinela; sentinela = null; try { s.release(); } catch { /* ok */ } }
    if (video) { try { video.pause(); } catch { /* ok */ } }
  }

  function aoVisivel() {
    if (!querendo) return;
    if (document.visibilityState === 'visible') {
      if (navigator.wakeLock && navigator.wakeLock.request && !usarVideo) pedirWakeLock();
      else { aguardando = true; mudou(); } // o vídeo volta a tocar no próximo toque
    } else soltar(); // minimizado: volta ao comportamento normal do celular
  }
  document.addEventListener('visibilitychange', aoVisivel);

  return {
    ativar() {
      querendo = true;
      aguardando = true;
      if (navigator.wakeLock && navigator.wakeLock.request) { pedirWakeLock(); usarVideo = false; }
      else usarVideo = true;
      garantirVideo(); // carrega já: o primeiro toque só precisa chamar play()
      if (usarVideo) tocarVideo(false);
      mudou();
    },
    retomar() {
      if (!querendo || ativa()) return;
      if (navigator.wakeLock && navigator.wakeLock.request && !usarVideo) { pedirWakeLock(); return; }
      usarVideo = true;
      tocarVideo(true);
    },
    desativar() { querendo = false; aguardando = false; soltar(); mudou(); },
    ativa,
    diagnostico,
    destruir() {
      querendo = false;
      soltar();
      document.removeEventListener('visibilitychange', aoVisivel);
      if (video) { video.removeAttribute('src'); try { video.load(); } catch { /* ok */ } video.remove(); video = null; }
    },
  };
}

// Escurecer (D16): camada sobre `raiz` depois de `segundos` sem toque. O primeiro toque só a remove; não chega aos controles.
// Devolve { definirTempo(s), reiniciar(), escuro(), destruir() }. 0 segundos = nunca.
export function criarEscurecer({ raiz, segundos = 60, aoMudar } = {}) {
  let tempo = segundos;
  let timer = 0;
  let camada = null;

  function escurecer() {
    timer = 0;
    if (camada || !tempo) return;
    camada = document.createElement('div');
    camada.className = 'dk-escuro';
    camada.setAttribute('data-sem-gesto', '');
    const comer = (e) => { e.preventDefault(); e.stopPropagation(); };
    for (const t of ['pointerdown', 'pointermove', 'click', 'touchstart', 'touchmove', 'contextmenu']) camada.addEventListener(t, comer, { passive: false });
    // só sai quando o dedo levanta: o clique que vem junto morre na camada
    const sair = (e) => { comer(e); setTimeout(retirar, 30); };
    camada.addEventListener('pointerup', sair);
    camada.addEventListener('pointercancel', sair);
    raiz.append(camada);
    if (aoMudar) aoMudar(true);
  }
  function retirar() {
    if (!camada) return;
    camada.remove();
    camada = null;
    if (aoMudar) aoMudar(false);
    reiniciar();
  }
  function reiniciar() {
    clearTimeout(timer);
    timer = 0;
    if (tempo && !camada) timer = setTimeout(escurecer, tempo * 1000);
  }
  // qualquer toque ou tecla na tela do dock zera a contagem
  const eventos = ['pointerdown', 'keydown'];
  const ouvir = () => { if (!camada) reiniciar(); };
  eventos.forEach((t) => raiz.addEventListener(t, ouvir, true));
  reiniciar();

  return {
    definirTempo(s) { tempo = s; if (!tempo) { clearTimeout(timer); timer = 0; if (camada) retirar(); } else reiniciar(); },
    reiniciar,
    escuro: () => !!camada,
    destruir() {
      clearTimeout(timer);
      eventos.forEach((t) => raiz.removeEventListener(t, ouvir, true));
      if (camada) { camada.remove(); camada = null; }
    },
  };
}
