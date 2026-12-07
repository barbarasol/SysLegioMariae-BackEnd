import { Router } from 'express';
import frequenciaViceRouter from './frequencia-vice.routes.js';
import {
  buscarToken,
  gerarToken,
  unidadesRecepcao,
  consultarHistorico,
  salvarHistorico,
  listarPresencas,
  reemitirToken,
  registrarPresenca,
  revogarToken,
  sugerirMembros,
  tokenDoDia
} from '../controllers/frequencia.controller.js';
import {
  authMiddleware
} from '../middlewares/auth.middleware.js';

const router = Router();

/* ============================================================
   ROTAS PUBLICAS
   Quem chega nao tem login: le o QR e informa o nome.
   A protecao e o proprio token, que expira no fim do dia.
   ============================================================ */

router.get('/token/:token', buscarToken);
router.get('/token/:token/membros', sugerirMembros);
router.post('/token/:token/presenca', registrarPresenca);

/* ============================================================
   ROTAS DA RECEPCAO
   A tela que exibe o QR roda no computador, com login.
   ============================================================ */

router.use('/vice-presidente', authMiddleware, frequenciaViceRouter);

router.get('/unidades-recepcao', authMiddleware, unidadesRecepcao);

// Lancamentos retroativos: somente usuarios autenticados e autorizados a unidade.
router.get('/historico', authMiddleware, consultarHistorico);
router.post('/historico', authMiddleware, salvarHistorico);
router.post('/token', authMiddleware, gerarToken);

router.get('/token-do-dia', authMiddleware, tokenDoDia);

router.post(
  '/token/reemitir',
  authMiddleware,
  reemitirToken
);
router.get(
  '/token/:token/presencas',
  authMiddleware,
  listarPresencas
);
router.delete('/token/:id', authMiddleware, revogarToken);

export default router;
