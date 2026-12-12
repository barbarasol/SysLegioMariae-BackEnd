import { Router } from 'express';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import * as controller from '../controllers/estrutura-eclesiastica.controller.js';

const router = Router();
router.use(authMiddleware);
router.get('/permissoes', controller.permissoes);
router.get('/pendencias-platform-owner', controller.pendenciasPlatformOwner);
router.get('/tipos', controller.listarTipos);
router.get('/', controller.listar);
router.post('/', controller.criar);
router.put('/:id', controller.atualizar);
export default router;
