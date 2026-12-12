import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';

export interface IgrejaPendenteEclesiastica {
  id: string; nome: string; municipioNome: string; ufSigla: string | null;
  subdivisaoLocalNome: string | null; logradouro: string | null; numeroLogradouro: string | null;
  bairro: string | null; codigoPostal: string | null; criadoEm: string;
}

export interface EstruturaRecenteEclesiastica {
  id: string; nome: string; tipoNome: string; ufSigla: string | null;
  municipioNome: string | null; criadoEm: string;
}

/**
 * A caixa de entrada é calculada diretamente a partir de registros persistidos.
 * Não depende de processo externo nem permite acesso a dados de outras unidades
 * sem a autorização global feita no controller.
 * A pendência desaparece automaticamente quando a igreja é vinculada.
 */
export async function listarPendencias(): Promise<{
  totalPendentes: number; igrejasPendentes: IgrejaPendenteEclesiastica[];
  estruturasRecentes: EstruturaRecenteEclesiastica[];
}> {
  const [contagem, igrejasPendentes, estruturasRecentes] = await Promise.all([
    sequelize.query<{ total: number }>(`
      SELECT COUNT(*)::integer AS total
      FROM legio.igreja WHERE status = 'ATIVA' AND estrutura_eclesiastica_id IS NULL
    `, { type: QueryTypes.SELECT }),
    sequelize.query<IgrejaPendenteEclesiastica>(`
      SELECT i.id::text AS id, i.nome, m.nome AS "municipioNome",
             u.sigla AS "ufSigla", sl.nome AS "subdivisaoLocalNome",
             i.logradouro, i.numero_logradouro AS "numeroLogradouro",
             i.bairro, i.codigo_postal AS "codigoPostal",
             i.created_at::text AS "criadoEm"
      FROM legio.igreja i
      JOIN legio.municipio m ON m.id = i.id_municipio
      JOIN legio.uf u ON u.id = m.id_uf
      LEFT JOIN legio.subdivisao_local sl ON sl.id = i.subdivisao_local_id
      WHERE i.status = 'ATIVA' AND i.estrutura_eclesiastica_id IS NULL
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT 100
    `, { type: QueryTypes.SELECT }),
    sequelize.query<EstruturaRecenteEclesiastica>(`
      SELECT e.id::text AS id, e.nome, t.nome AS "tipoNome",
             e.uf_sigla AS "ufSigla", e.municipio_nome AS "municipioNome",
             e.created_at::text AS "criadoEm"
      FROM legio.estrutura_eclesiastica e
      JOIN legio.estrutura_eclesiastica_tipo t ON t.codigo = e.tipo_codigo
      WHERE e.created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT 50
    `, { type: QueryTypes.SELECT })
  ]);
  return { totalPendentes: Number(contagem[0]?.total ?? 0), igrejasPendentes, estruturasRecentes };
}
