import { Router } from 'express';
import { listar as listarMensagensAniversario, salvar as salvarMensagemAniversario } from '../controllers/mensagem-aniversario.controller.js';
import {
  catalogos,
  criar,
  listar,
  resumo,
  aniversariantes,
  meuCadastro,
  atualizarMeuCadastro,
  listarPendentes,
  validarPendente,
  obterParaEdicao,
  atualizarCadastro
} from '../controllers/membro.controller.js';
import {
  authMiddleware
} from '../middlewares/auth.middleware.js';

const router = Router();

router.use(authMiddleware);

router.get('/', listar);

router.get('/resumo', resumo);

router.get('/aniversariantes', aniversariantes);

// Mensagem por unidade, compartilhada pelos modulos Membros e Oficiais.
router.get('/mensagens-aniversario', listarMensagensAniversario);
router.put('/mensagens-aniversario/:unidadeId', salvarMensagemAniversario);

router.get('/catalogos', catalogos);

// Rotas fixas antes das parametrizadas. Validação de acesso feita no service.
router.get('/pendentes', listarPendentes);
router.post('/pendentes/:usuarioId/validar', validarPendente);

router.get('/me', meuCadastro);

router.patch('/me', atualizarMeuCadastro);

router.post('/', criar);

router.get('/:id', obterParaEdicao);
router.patch('/:id', atualizarCadastro);

export default router;