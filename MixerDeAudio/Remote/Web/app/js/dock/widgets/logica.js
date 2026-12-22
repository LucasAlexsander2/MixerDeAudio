// Stream Dock (Fase 19c): lógica pura dos widgets, sem DOM (testada em tools/testes/dock-widgets.test.mjs).

// 65 -> "1:05"; 3725 -> "1:02:05". Valores inválidos ou negativos viram "0:00".
export function formatarTempo(seg) {
  const s = Number.isFinite(+seg) && +seg > 0 ? Math.floor(+seg) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const dois = (n) => String(n).padStart(2, '0');
  return h ? h + ':' + dois(m) + ':' + dois(r) : m + ':' + dois(r);
}

// Posição estimada: o PC manda `pos` já atualizado na hora do envio; o celular avança sozinho enquanto toca.
// `recebidoEm` e `agora` em milissegundos (mesmo relógio). Cortada em [0, dur] quando há duração.
export function posicaoAtual(pos, dur, tocando, recebidoEm, agora) {
  let p = Number.isFinite(+pos) ? +pos : 0;
  if (tocando) p += Math.max(0, (agora - recebidoEm) / 1000);
  if (Number.isFinite(+dur) && dur > 0) p = Math.min(p, dur);
  return Math.max(0, p);
}

// Fração 0..1 de um ponto numa barra [inicio, inicio+largura].
export function fracaoNaBarra(x, inicio, largura) {
  if (!(largura > 0)) return 0;
  return Math.min(1, Math.max(0, (x - inicio) / largura));
}

// App de mídia do widget (D37): o primeiro com `midia.tocando`; senão o primeiro com `midia`; senão null.
export function escolherApp(estado) {
  const apps = estado && Array.isArray(estado.apps) ? estado.apps : [];
  return apps.find((a) => a && a.midia && a.midia.tocando) || apps.find((a) => a && a.midia) || null;
}

// A barra de busca só vale com `buscar` e duração positiva.
export function podeBuscar(midia) {
  return !!(midia && midia.buscar === true && Number.isFinite(+midia.dur) && midia.dur > 0);
}

// Faixa da temperatura (D36): normal < 70, quente 70 a 84, crítica >= 85. Sem número: 'nd'.
export function faixaTemperatura(c) {
  if (typeof c !== 'number' || !Number.isFinite(c)) return 'nd';
  if (c >= 85) return 'critica';
  if (c >= 70) return 'quente';
  return 'normal';
}

// Porcentagem de memória a partir de { usada, total }.
export function pctMemoria(mem) {
  return mem && mem.total > 0 ? Math.round((mem.usada / mem.total) * 100) : 0;
}

// 93784 -> "1 d 2 h"; abaixo de um dia "2 h 3 min".
export function ligadoCurto(seg) {
  const s = Math.max(0, Math.floor(+seg || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? d + ' d ' + h + ' h' : h + ' h ' + m + ' min';
}
