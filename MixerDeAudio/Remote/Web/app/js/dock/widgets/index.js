// Stream Dock: registro dos widgets (Fase 19c, D19/D33). Um widget novo = uma entrada nova aqui e em meta.js; a tela não muda.
// Cada entrada: { id, nome, icone, tamanhos, padrao, criar(controle, tctx) -> { el, atualizar(estado), habilitar(bool), destruir() } }.
import { WIDGETS_META } from './meta.js';
import { criarRelogio } from './relogio.js';
import { criarPc } from './pc.js';
import { criarTemp } from './temp.js';
import { criarMusica } from './musica.js';

const CRIADORES = { 'w:relogio': criarRelogio, 'w:pc': criarPc, 'w:temp': criarTemp, 'w:musica': criarMusica };

export const WIDGETS = Object.fromEntries(Object.entries(WIDGETS_META).map(([id, m]) => [id, { id, ...m, criar: CRIADORES[id] }]));
