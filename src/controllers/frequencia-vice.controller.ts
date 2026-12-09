import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { HttpError } from '../utils/http-error.js';
import * as servico from '../services/frequencia-vice.service.js';

function usuario(req: AuthenticatedRequest): string {
  const id = req.auth?.usuarioId;
  if (!id) throw new HttpError(401, 'Sessao nao autenticada.');
  return String(id);
}
function parametro(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

export async function unidades(req: AuthenticatedRequest,res:Response,next:NextFunction):Promise<void> {
  try { res.json(await servico.listarUnidades(usuario(req))); } catch(e) { next(e); }
}
/** Historico anual das chamadas acessiveis ao usuario autenticado. */
export async function historico(req: AuthenticatedRequest,res:Response,next:NextFunction):Promise<void> {
  try {
    res.json(await servico.listarChamadasAno(usuario(req), parametro(req.query.ano)));
  } catch(e) { next(e); }
}

export async function chamada(req: AuthenticatedRequest,res:Response,next:NextFunction):Promise<void> {
  try {
    res.json(await servico.consultarChamada(usuario(req),
      parametro(req.query.unidadeId), parametro(req.query.dataReuniao)));
  } catch(e) { next(e); }
}
export async function salvar(req: AuthenticatedRequest,res:Response,next:NextFunction):Promise<void> {
  try { res.json(await servico.salvarChamada(usuario(req),req.body??{})); } catch(e) { next(e); }
}
export async function reabrir(req: AuthenticatedRequest,res:Response,next:NextFunction):Promise<void> {
  try { res.json(await servico.reabrirChamada(usuario(req),req.body??{})); } catch(e) { next(e); }
}
