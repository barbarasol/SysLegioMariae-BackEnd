import { Router } from 'express';
import * as c from '../controllers/frequencia-vice.controller.js';

// Recebe authMiddleware do router pai de Frequencia.
const router = Router();
router.get('/unidades', c.unidades);
router.get('/historico', c.historico);
router.get('/chamada', c.chamada);
router.put('/chamada', c.salvar);
router.post('/reabrir', c.reabrir);
export default router;
