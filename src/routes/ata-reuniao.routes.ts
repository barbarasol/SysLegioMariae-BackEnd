import { Router, type Request, type Response, type NextFunction } from 'express';
import { criarRascunho, listarAtas, obterAta, salvarAta, sobreporTextosDaAgenda } from '../services/ata-reuniao.service.js';
import { HttpError } from '../utils/http-error.js';
import { authMiddleware, type AuthenticatedRequest } from '../middlewares/auth.middleware.js';

/**
 * Monte o router DEPOIS do middleware JWT já existente.
 * Adaptador explícito para não pressupor qual propriedade o AuthMiddleware preenche.
 * Ex.: app.use('/api/atas-reuniao', middlewareAutenticacao, criarAtaReuniaoRouter(req => req.usuario!.id));
 */
export function criarAtaReuniaoRouter(obterUsuarioId:(req:Request)=>string|null|undefined):Router{
 const router=Router();
 const envolver=(fn:(req:Request,usuarioId:string)=>Promise<unknown>)=>async(req:Request,res:Response,next:NextFunction)=>{
   try{
     const usuarioId=obterUsuarioId(req);
     if(!usuarioId)throw new HttpError(401,'Usuário não autenticado.');
     res.json(await fn(req,usuarioId));
   }catch(e){next(e);}
 };
 router.get('/',envolver((req,u)=>listarAtas(u,String(req.query.unidadeId??''))));
 router.get('/:id',envolver((req,u)=>obterAta(u,String(req.params.id))));
 router.post('/:id/sobrepor-agenda',envolver((req,u)=>sobreporTextosDaAgenda(u,String(req.params.id),req.body?.versao)));
 router.post('/gerar',envolver((req,u)=>criarRascunho(u,String(req.body?.agendaId??''),req.body?.numeroAta)));
 router.put('/:id',envolver((req,u)=>salvarAta(u,String(req.params.id),req.body??{})));
 return router;
}

/** Router autenticado, montado em /api/atas-reuniao pelo server.ts. */
const ataReuniaoRoutes = Router();
ataReuniaoRoutes.use(authMiddleware);
ataReuniaoRoutes.use(criarAtaReuniaoRouter((req) =>
  (req as AuthenticatedRequest).auth?.usuarioId
));

export default ataReuniaoRoutes;
