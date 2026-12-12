import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';
import * as service from '../services/estrutura-eclesiastica.service.js';
import * as pendenciasService from '../services/pendencias-eclesiasticas.service.js';

/** Autoriza alterações exclusivamente para perfil global ativo PLATFORM_OWNER.
 *  Não utiliza informações de perfil vindas do Frontend ou do JWT.
 */
async function podeEditarEstrutura(req: AuthenticatedRequest): Promise<boolean> {
  const usuarioId = req.auth?.usuarioId;
  if (!usuarioId) throw new HttpError(401, 'Usuário não autenticado.');

  const perfis = await sequelize.query<{ autorizado: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM legio.usuario_perfil_global upg
         JOIN legio.perfil_acesso pa ON pa.id = upg.perfil_id
        WHERE upg.usuario_id = :usuarioId
          AND pa.ativo = TRUE
          AND pa.escopo = 'GLOBAL'
          AND pa.codigo = 'PLATFORM_OWNER'
     ) AS autorizado`,
    { replacements: { usuarioId }, type: QueryTypes.SELECT }
  );
  return perfis[0]?.autorizado === true;
}

async function exigirPermissao(req: AuthenticatedRequest): Promise<void> {
  if (!(await podeEditarEstrutura(req))) {
    throw new HttpError(403, 'Somente PLATFORM_OWNER pode cadastrar ou editar a Estrutura Eclesiástica.');
  }
}

export async function permissoes(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ editar: await podeEditarEstrutura(req) });
  } catch (erro) { next(erro); }
}

export async function listarTipos(_req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try { res.json(await service.listarTipos()); } catch (erro) { next(erro); }
}

export async function listar(_req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try { res.json(await service.listar()); } catch (erro) { next(erro); }
}

export async function criar(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    await exigirPermissao(req);
    const resultado = await service.criar(req.body);
    res.status(201).json(resultado);
  } catch (erro) { next(erro); }
}

export async function atualizar(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    await exigirPermissao(req);
    res.json(await service.atualizar(req.params.id, req.body));
  } catch (erro) { next(erro); }
}

/** Caixa de entrada administrativa: apenas PLATFORM_OWNER pode consultar dados de todas as igrejas. */
export async function pendenciasPlatformOwner(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    await exigirPermissao(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json(await pendenciasService.listarPendencias());
  } catch (erro) { next(erro); }
}
