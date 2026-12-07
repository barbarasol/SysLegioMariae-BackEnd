import type {
  NextFunction,
  Request,
  Response
} from 'express';
import * as frequenciaService from '../services/frequencia.service.js';
import type {
  AuthenticatedRequest
} from '../middlewares/auth.middleware.js';
import { HttpError } from '../utils/http-error.js';

function queryString(valor: unknown): string | null {
  if (typeof valor === 'string') {
    const limpo = valor.trim();
    return limpo === '' ? null : limpo;
  }

  return null;
}

function usuarioAutenticado(req: AuthenticatedRequest): string {
  const usuarioId = req.auth?.usuarioId;

  if (!usuarioId) {
    throw new HttpError(401, 'Sessao nao autenticada.');
  }

  return String(usuarioId);
}

/**
 * GET /api/frequencia/unidades-recepcao
 * Informa unidades autorizadas e confirma o papel PLATFORM_OWNER no banco.
 */
export async function unidadesRecepcao(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.json(await frequenciaService.unidadesRecepcao(usuarioAutenticado(req)));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/frequencia/token
 * Gera (ou reaproveita) o QR do dia para uma unidade.
 * Requer login: e a tela da recepcao.
 */
export async function gerarToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const corpo = req.body ?? {};

    const dados = await frequenciaService.gerarToken(
      String(corpo.unidadeReuniaoId ?? ''),
      String(corpo.dataReuniao ?? ''),
      usuarioAutenticado(req)
    );

    res.status(201).json(dados);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/frequencia/token/:token
 * Contexto da reuniao a partir do token. Publico: e o que o
 * celular de quem chega consulta.
 */
export async function buscarToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = String(req.params.token ?? '');

    res.json(await frequenciaService.buscarToken(token));
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/frequencia/token/:token/membros?busca=
 * Sugestoes de membros da unidade para a pessoa se identificar.
 * Publico.
 */
export async function sugerirMembros(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = String(req.params.token ?? '');
    const busca = queryString(req.query.busca) ?? '';

    res.json(
      await frequenciaService.sugerirMembros(token, busca)
    );
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/frequencia/token/:token/presenca
 * Registra a presenca de quem leu o QR. Publico.
 */
export async function registrarPresenca(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = String(req.params.token ?? '');
    const corpo = req.body ?? {};

    const dados = await frequenciaService.registrarPresenca(
      token,
      {
        membroId: corpo.membroId ?? null,
        nome: corpo.nome ?? null,
        chamada: corpo.chamada ?? null,
        observacao: corpo.observacao ?? null
      }
    );

    res.status(201).json(dados);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/frequencia/token/:token/presencas
 * Lista de quem ja respondeu. Requer login: e a tela da recepcao,
 * que atualiza em tempo real.
 */
export async function listarPresencas(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = String(req.params.token ?? '');

    res.json(await frequenciaService.listarPresencas(token, usuarioAutenticado(req)));
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/frequencia/token/:id
 * Revoga o QR exibido, invalidando o link. Requer login.
 */
export async function revogarToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = String(req.params.id ?? '');

    await frequenciaService.revogarToken(
      id,
      usuarioAutenticado(req)
    );

    res.status(204).send();
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/frequencia/token-do-dia?unidadeReuniaoId=&data=
 * Devolve o QR valido do dia, ou 204 quando nao existe.
 * A tela da recepcao chama isso ao abrir.
 */
export async function tokenDoDia(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const unidadeReuniaoId =
      queryString(req.query.unidadeReuniaoId) ?? '';
    const data = queryString(req.query.data) ?? '';

    const token = await frequenciaService.tokenDoDia(
      unidadeReuniaoId,
      data,
      usuarioAutenticado(req)
    );

    if (!token) {
      res.status(204).send();
      return;
    }

    res.json(token);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/frequencia/token/reemitir
 * Revoga o QR atual e emite um novo para o mesmo dia.
 */
export async function reemitirToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const corpo = req.body ?? {};

    const dados = await frequenciaService.reemitirToken(
      String(corpo.unidadeReuniaoId ?? ''),
      String(corpo.dataReuniao ?? ''),
      usuarioAutenticado(req)
    );

    res.status(201).json(dados);
  } catch (error) {
    next(error);
  }
}

/** GET /api/frequencia/historico - listagem autenticada de reuniao anterior. */
export async function consultarHistorico(
  req: AuthenticatedRequest, res: Response, next: NextFunction
): Promise<void> {
  try {
    const unidadeReuniaoId = queryString(req.query.unidadeReuniaoId) ?? '';
    const dataReuniao = queryString(req.query.data) ?? '';
    res.json(await frequenciaService.consultarFrequenciaHistorica(
      unidadeReuniaoId, dataReuniao, usuarioAutenticado(req)
    ));
  } catch (error) { next(error); }
}

/** POST /api/frequencia/historico - gravacao autenticada de frequencia passada. */
export async function salvarHistorico(
  req: AuthenticatedRequest, res: Response, next: NextFunction
): Promise<void> {
  try {
    const corpo = req.body ?? {};
    res.json(await frequenciaService.salvarFrequenciaHistorica(
      String(corpo.unidadeReuniaoId ?? ''),
      String(corpo.dataReuniao ?? ''),
      usuarioAutenticado(req),
      corpo.lancamentos
    ));
  } catch (error) { next(error); }
}
