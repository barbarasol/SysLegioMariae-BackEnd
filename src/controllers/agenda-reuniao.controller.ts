import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { HttpError } from '../utils/http-error.js';
import * as agendas from '../services/agenda-reuniao.service.js';
const auth=(req:AuthenticatedRequest)=>{if(!req.auth?.usuarioId)throw new HttpError(401,'Sessão não autenticada.');return req.auth.usuarioId;};
const id=(req:AuthenticatedRequest)=>String(req.params.id??'');
const executar=(fn:(req:AuthenticatedRequest)=>Promise<unknown>)=>(req:AuthenticatedRequest,res:Response,next:NextFunction)=>{fn(req).then(result=>res.json(result)).catch(next);};
export const listar=executar(req=>agendas.listar(auth(req),String(req.query.idUnidade??'')));
export const obter=executar(req=>agendas.obter(auth(req),id(req)));
export const modelo=executar(req=>agendas.modelos(auth(req),String(req.query.idUnidade??'')));
export const criar=executar(req=>agendas.criar(auth(req),req.body??{}));
export const atualizar=executar(req=>agendas.atualizar(auth(req),id(req),req.body??{}));
export const duplicar=executar(req=>agendas.duplicar(auth(req),id(req),req.body?.dataReuniao,req.body?.horaReuniao));
export const fechar=executar(req=>agendas.fechar(auth(req),id(req),Number(req.body?.versao)));

export const unidades=executar(req=>agendas.unidades(auth(req)));

export const sugestao=executar(req=>agendas.sugestao(auth(req),String(req.query.idUnidade??''),typeof req.query.mesReferencia==='string'?req.query.mesReferencia:undefined));
