import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { HttpError } from '../utils/http-error.js';
import * as service from '../services/mensagem-aniversario.service.js';

function usuarioId(req: AuthenticatedRequest): string {
  if (!req.auth?.usuarioId) throw new HttpError(401, 'Sessão não autenticada.');
  return req.auth.usuarioId;
}

export async function listar(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const unidades = typeof req.query.unidades === 'string' && req.query.unidades.trim()
      ? req.query.unidades.split(',') : [];
    res.json(await service.listarMensagens(usuarioId(req), unidades));
  } catch (error) { next(error); }
}

export async function salvar(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = String(req.params.unidadeId ?? '');
    res.json(await service.salvarMensagem(usuarioId(req), id, req.body?.mensagem));
  } catch (error) { next(error); }
}
