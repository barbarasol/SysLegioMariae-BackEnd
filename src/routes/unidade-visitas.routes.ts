import { Router } from 'express';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import * as controller from '../controllers/unidade-visitas.controller.js';

const router = Router();
router.use(authMiddleware);
// Rotas de gestão do Conselho: superior + unidade filiada (vínculo validado no serviço).
router.get('/:unidadeId/filiadas', controller.listarFiliadas);
router.post('/:unidadeId/filiadas/:filiadaId', controller.criarFiliada);
router.put('/:unidadeId/filiadas/:filiadaId/:visitaId', controller.atualizarFiliada);
router.delete('/:unidadeId/filiadas/:filiadaId/:visitaId', controller.excluirFiliada);

// Rotas originais mantidas por compatibilidade.
router.get('/:unidadeId', controller.listar);
router.post('/:unidadeId', controller.criar);
router.put('/:unidadeId/:visitaId', controller.atualizar);
router.delete('/:unidadeId/:visitaId', controller.excluir);
export default router;
