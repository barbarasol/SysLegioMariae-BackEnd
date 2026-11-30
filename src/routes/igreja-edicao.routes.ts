import { Router } from 'express';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { atualizarIgreja, permissaoEdicaoIgreja, listarUnidadesIgreja } from '../controllers/igreja-edicao.controller.js';
const router = Router();
router.use(authMiddleware);
router.get('/:id/permissao', permissaoEdicaoIgreja);
router.get('/:id/unidades', listarUnidadesIgreja);
router.put('/:id', atualizarIgreja);
export default router;
