import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';
import { unidadesPermitidas } from './hierarquia-acesso.service.js';

export const ASSINATURA_ANIVERSARIO = 'SysLegiomariae - Sistema da Legião de Maria';

export const MENSAGEM_PADRAO_ANIVERSARIO =
  'Feliz aniversário, {nome}! 🎉\n\n' +
  'Em nome de toda a família legionária da unidade {unidade}, ' +
  'desejamos a você um dia abençoado e um novo ano de graças.\n\n' +
  'Que Nossa Senhora o(a) acompanhe sempre.\n\n' +
  'Com carinho, Salve Maria!\n\n' +
  ASSINATURA_ANIVERSARIO;

export type MensagemAniversarioUnidade = {
  id: string | null;
  unidadeId: string;
  mensagem: string;
  personalizada: boolean;
  podeEditar: boolean;
  usuarioCadastroId: string | null;
  usuarioAtualizacaoId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

type Registro = {
  id: string;
  unidadeId: string;
  mensagem: string;
  usuarioCadastroId: string;
  usuarioAtualizacaoId: string;
  createdAt: string;
  updatedAt: string;
};

const SUFIXO = /(?:\r?\n|^)[ \t]*SysLegiomariae\s*[-–—]\s*Sistema da Legião de Maria\s*$/iu;

/** Assinatura obrigatória, imutável, com apenas uma ocorrência ao final. */
export function mensagemComAssinatura(valor: unknown): string {
  const original = typeof valor === 'string' ? valor.replace(/\r\n/g, '\n') : '';
  const corpo = original.trim().replace(SUFIXO, '').trim();
  if (!corpo) return MENSAGEM_PADRAO_ANIVERSARIO;
  return `${corpo}\n\n${ASSINATURA_ANIVERSARIO}`;
}

function idsValidos(valor: unknown): string[] {
  if (!Array.isArray(valor) || valor.length > 500) {
    throw new HttpError(400, 'Informe até 500 unidades por consulta.');
  }
  const ids = [...new Set(valor.map(x => String(x).trim()))];
  if (ids.some(x => !/^[1-9]\d*$/.test(x))) throw new HttpError(400, 'Identificador de unidade inválido.');
  return ids;
}

/** GET /api/membros/mensagens-aniversario?unidades=1,2,3 */
export async function listarMensagens(
  usuarioId: string, unidadesSolicitadas: unknown
): Promise<MensagemAniversarioUnidade[]> {
  const ids = idsValidos(unidadesSolicitadas);
  if (!ids.length) return [];

  const permitidas = await unidadesPermitidas(usuarioId);
  const autorizadas = new Map(permitidas.map(unidade => [unidade.id, unidade]));
  if (ids.some(id => !autorizadas.has(id))) {
    throw new HttpError(403, 'Sem permissão para consultar uma ou mais unidades.');
  }

  const registros = await sequelize.query<Registro>(`
    SELECT id::text AS id, unidade_id::text AS "unidadeId", mensagem,
      usuario_cadastro_id::text AS "usuarioCadastroId",
      usuario_atualizacao_id::text AS "usuarioAtualizacaoId",
      created_at::text AS "createdAt", updated_at::text AS "updatedAt"
    FROM legio.mensagem_aniversario_unidade
    WHERE unidade_id IN (:ids)
  `, { replacements: { ids }, type: QueryTypes.SELECT });

  const porUnidade = new Map(registros.map(registro => [registro.unidadeId, registro]));
  return ids.map(id => {
    const registro = porUnidade.get(id);
    return {
      id: registro?.id ?? null,
      unidadeId: id,
      mensagem: mensagemComAssinatura(registro?.mensagem),
      personalizada: !!registro,
      podeEditar: autorizadas.get(id)?.podeEditar === true,
      usuarioCadastroId: registro?.usuarioCadastroId ?? null,
      usuarioAtualizacaoId: registro?.usuarioAtualizacaoId ?? null,
      createdAt: registro?.createdAt ?? null,
      updatedAt: registro?.updatedAt ?? null
    };
  });
}

/** PUT /api/membros/mensagens-aniversario/:unidadeId */
export async function salvarMensagem(
  usuarioId: string, unidadeId: string, valor: unknown
): Promise<MensagemAniversarioUnidade> {
  if (!/^[1-9]\d*$/.test(unidadeId)) throw new HttpError(400, 'Unidade inválida.');
  const unidade = (await unidadesPermitidas(usuarioId)).find(x => x.id === unidadeId);
  if (!unidade?.podeEditar) throw new HttpError(403, 'Sem permissão para editar a mensagem desta unidade.');
  if (typeof valor !== 'string' || !valor.trim()) throw new HttpError(400, 'Informe uma mensagem.');
  if (valor.length > 10000) throw new HttpError(400, 'A mensagem deve ter até 10.000 caracteres.');
  const mensagem = mensagemComAssinatura(valor);
  if (mensagem.length > 11000) throw new HttpError(400, 'A mensagem é muito longa.');

  await sequelize.query(`
    INSERT INTO legio.mensagem_aniversario_unidade
      (unidade_id, mensagem, usuario_cadastro_id, usuario_atualizacao_id)
    VALUES (CAST(:unidadeId AS bigint), :mensagem, CAST(:usuarioId AS bigint), CAST(:usuarioId AS bigint))
    ON CONFLICT (unidade_id) DO UPDATE SET
      mensagem = EXCLUDED.mensagem,
      usuario_atualizacao_id = EXCLUDED.usuario_atualizacao_id,
      updated_at = CURRENT_TIMESTAMP
  `, { replacements: { unidadeId, mensagem, usuarioId } });

  const [registro] = await listarMensagens(usuarioId, [unidadeId]);
  return registro;
}
