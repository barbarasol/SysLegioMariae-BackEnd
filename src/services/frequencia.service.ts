import {
  createHash,
  randomBytes
} from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

/** Codigos aceitos em frequencia_reuniao.chamada. */
export type CodigoChamada = 'C' | 'J' | 'V' | 'F';

const CHAMADAS: CodigoChamada[] = ['C', 'J', 'V', 'F'];

export type TokenAtivo = {
  id: string;
  token: string;
  unidadeReuniaoId: string;
  unidadeReuniaoNome: string;
  unidadeReuniaoTipo: string;
  unidadeId: string;
  unidadeNome: string;
  dataReuniao: string;
  validoAte: Date;
  ativo: boolean;
  revogadoEm: Date | null;
};

export type PresencaRegistrada = {
  id: string;
  membroId: string | null;
  nome: string;
  cargoNome: string | null;
  chamada: CodigoChamada;
  visitante: boolean;
  registradoEm: Date;
};

export type MembroSugerido = {
  membroId: string;
  nome: string;
  nomePreferido: string | null;
  cpf: string | null;
  jaRegistrado: boolean;
};

function texto(valor: unknown): string | null {
  const limpo = String(valor ?? '').trim();
  return limpo === '' ? null : limpo;
}

/**
 * A identidade e o papel global sao consultados do banco para cada operacao.
 * O cliente nao informa se e PLATFORM_OWNER.
 */
async function ehPlatformOwner(usuarioId: string): Promise<boolean> {
  if (!/^[1-9]\d*$/.test(usuarioId)) {
    throw new HttpError(401, 'Sessao nao autenticada.');
  }
  const rows = await sequelize.query<{ autorizado: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM legio.usuario usuario
      JOIN legio.usuario_perfil_global upg
        ON upg.usuario_id = usuario.id
      JOIN legio.perfil_acesso pa ON pa.id = upg.perfil_id
      WHERE usuario.id = CAST(:usuarioId AS bigint)
        AND usuario.status = 'ATIVO'
        AND pa.codigo = 'PLATFORM_OWNER'
        AND pa.escopo = 'GLOBAL'
        AND pa.ativo = TRUE
    ) AS autorizado
  `, { replacements: { usuarioId }, type: QueryTypes.SELECT });
  return rows[0]?.autorizado === true;
}

/**
 * Lista de unidades da recepcao baseada no mesmo vinculo usado por
 * auth.me(): legio.vw_usuario_unidade_perfil. O owner tem escopo global.
 */
export async function unidadesRecepcao(usuarioId: string): Promise<{
  platformOwner: boolean;
  unidades: Array<{ id: string; nome: string; tipo: string }>;
}> {
  const platformOwner = await ehPlatformOwner(usuarioId);
  const unidades = await sequelize.query<{
    id: string;
    nome: string;
    tipo: string;
  }>(`
    SELECT ul.id::text AS id,
           ul.nome,
           tu.codigo AS tipo
      FROM legio.unidade_legionaria ul
      JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
     WHERE ul.ativo = TRUE
       AND (
         :platformOwner = TRUE
         OR EXISTS (
           SELECT 1 FROM legio.vw_usuario_unidade_perfil v
            WHERE v.usuario_id = CAST(:usuarioId AS bigint)
              AND v.unidade_id = ul.id
              AND v.ativo = TRUE
         )
       )
     ORDER BY ul.nome, ul.id
  `, {
    replacements: { platformOwner, usuarioId },
    type: QueryTypes.SELECT
  });
  return { platformOwner, unidades };
}

/**
 * A unidade precisa estar vinculada ao usuario, exceto para PLATFORM_OWNER.
 * A checagem ocorre no servidor antes de ler, emitir ou revogar QR de recepcao.
 */
async function autorizarRecepcao(usuarioId: string, unidadeReuniaoId: string): Promise<void> {
  if (!/^[1-9]\d*$/.test(unidadeReuniaoId)) {
    throw new HttpError(400, 'Unidade invalida.');
  }
  const platformOwner = await ehPlatformOwner(usuarioId);
  const rows = await sequelize.query<{ autorizado: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM legio.unidade_legionaria ul
      WHERE ul.id = CAST(:unidadeId AS bigint)
        AND ul.ativo = TRUE
        AND (
          :platformOwner = TRUE
          OR EXISTS (
            SELECT 1 FROM legio.vw_usuario_unidade_perfil v
            WHERE v.usuario_id = CAST(:usuarioId AS bigint)
              AND v.unidade_id = ul.id
              AND v.ativo = TRUE
          )
        )
    ) AS autorizado
  `, {
    replacements: { usuarioId, unidadeId: unidadeReuniaoId, platformOwner },
    type: QueryTypes.SELECT
  });
  if (rows[0]?.autorizado !== true) {
    throw new HttpError(403, 'Voce nao possui autorizacao para operar a chamada desta unidade.');
  }
}

/** O token e guardado em hash, como os refresh tokens. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Gera o token do dia para a reuniao.
 *
 * Se ja existir um token valido para (unidade_reuniao, data), ele e
 * reaproveitado: assim a recepcao pode recarregar a tela ou abrir em
 * outro computador e continuar vendo o mesmo QR.
 */
export async function gerarToken(
  unidadeReuniaoId: string,
  dataReuniao: string,
  usuarioId: string
): Promise<TokenAtivo> {

  if (!/^\d+$/.test(unidadeReuniaoId)) {
    throw new HttpError(400, 'Informe uma unidade valida.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataReuniao)) {
    throw new HttpError(
      400,
      'A data deve estar no formato AAAA-MM-DD.'
    );
  }

  await autorizarRecepcao(usuarioId, unidadeReuniaoId);

  const unidades = await sequelize.query<{
    id: string;
    nome: string;
    unidade_id: string;
  }>(
    `
      SELECT
        ul.id::text,
        ul.nome,
        coalesce(ul.unidade_superior_id, ul.id)::text AS unidade_id
      FROM legio.unidade_legionaria ul
      WHERE ul.id = CAST(:unidadeReuniaoId AS bigint)
        AND ul.ativo = TRUE
      LIMIT 1
    `,
    {
      replacements: { unidadeReuniaoId },
      type: QueryTypes.SELECT
    }
  );

  const unidade = unidades[0];

  if (!unidade) {
    throw new HttpError(404, 'Unidade nao encontrada ou inativa.');
  }

  // Reaproveita o token do dia, se houver e o codigo estiver guardado.
  const existentes = await sequelize.query<{
    id: string;
    token_codigo: string | null;
  }>(
    `
      SELECT id::text, token_codigo
      FROM legio.frequencia_token
      WHERE unidade_reuniao_id = CAST(:unidadeReuniaoId AS bigint)
        AND data_reuniao = CAST(:dataReuniao AS date)
        AND ativo = TRUE
        AND revogado_em IS NULL
        AND valido_ate > CURRENT_TIMESTAMP
      ORDER BY created_at DESC
      LIMIT 1
    `,
    {
      replacements: { unidadeReuniaoId, dataReuniao },
      type: QueryTypes.SELECT
    }
  );

  const existente = existentes[0] ?? null;

  // Ja existe QR valido do dia: devolve o mesmo codigo.
  if (existente && existente.token_codigo) {
    return buscarToken(existente.token_codigo);
  }

  // Token novo: 32 bytes aleatorios em hex (64 caracteres).
  const novo = randomBytes(32).toString('hex');

  await sequelize.query(
    `
      INSERT INTO legio.frequencia_token
        (
          unidade_reuniao_id,
          unidade_id,
          data_reuniao,
          token_liberacao,
          token_codigo,
          valido_a_partir_de,
          valido_ate,
          usuario_cadastro_id
        )
      VALUES
        (
          CAST(:unidadeReuniaoId AS bigint),
          CAST(:unidadeId AS bigint),
          CAST(:dataReuniao AS date),
          :hash,
          :codigo,
          CURRENT_TIMESTAMP,
          date_trunc('day', CAST(:dataReuniao AS date))
            + INTERVAL '1 day' - INTERVAL '1 second',
          CAST(:usuarioId AS bigint)
        )
      RETURNING id::text
    `,
    {
      replacements: {
        unidadeReuniaoId,
        unidadeId: unidade.unidade_id,
        dataReuniao,
        hash: hashToken(novo),
        codigo: novo,
        usuarioId
      },
      type: QueryTypes.SELECT
    }
  );

  return buscarToken(novo);
}

/**
 * Devolve o QR valido do dia para a unidade, ou null.
 *
 * A tela da recepcao chama isso ao abrir: se ja existe QR valido,
 * mostra o mesmo codigo em vez de gerar outro.
 */
export async function tokenDoDia(
  unidadeReuniaoId: string,
  dataReuniao: string,
  usuarioId: string
): Promise<TokenAtivo | null> {

  if (!/^\d+$/.test(unidadeReuniaoId)) {
    throw new HttpError(400, 'Informe uma unidade valida.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataReuniao)) {
    throw new HttpError(
      400,
      'A data deve estar no formato AAAA-MM-DD.'
    );
  }

  await autorizarRecepcao(usuarioId, unidadeReuniaoId);

  const linhas = await sequelize.query<{ token_codigo: string | null }>(
    `
      SELECT token_codigo
      FROM legio.frequencia_token
      WHERE unidade_reuniao_id = CAST(:unidadeReuniaoId AS bigint)
        AND data_reuniao = CAST(:dataReuniao AS date)
        AND ativo = TRUE
        AND revogado_em IS NULL
        AND valido_ate > CURRENT_TIMESTAMP
      ORDER BY created_at DESC
      LIMIT 1
    `,
    {
      replacements: { unidadeReuniaoId, dataReuniao },
      type: QueryTypes.SELECT
    }
  );

  const codigo = linhas[0]?.token_codigo;

  if (!codigo) {
    return null;
  }

  return buscarToken(codigo);
}

/**
 * Revoga o QR atual e emite um novo para o mesmo dia.
 *
 * Usado quando a recepcao precisa invalidar o codigo que ja
 * circulou (alguem fotografou a tela, por exemplo).
 */
export async function reemitirToken(
  unidadeReuniaoId: string,
  dataReuniao: string,
  usuarioId: string
): Promise<TokenAtivo> {

  await autorizarRecepcao(usuarioId, unidadeReuniaoId);

  await sequelize.query(
    `
      UPDATE legio.frequencia_token
         SET ativo = FALSE,
             revogado_em = CURRENT_TIMESTAMP,
             revogado_por_usuario_id = CAST(:usuarioId AS bigint),
             updated_at = CURRENT_TIMESTAMP
       WHERE unidade_reuniao_id = CAST(:unidadeReuniaoId AS bigint)
         AND data_reuniao = CAST(:dataReuniao AS date)
         AND revogado_em IS NULL
    `,
    {
      replacements: { unidadeReuniaoId, dataReuniao, usuarioId }
    }
  );

  return gerarToken(unidadeReuniaoId, dataReuniao, usuarioId);
}

/**
 * Le um token pelo valor bruto e devolve o contexto da reuniao.
 * Usado tanto pela tela da recepcao quanto pela pagina publica.
 */
export async function buscarToken(
  tokenBruto: string
): Promise<TokenAtivo> {

  const token = texto(tokenBruto);

  if (!token) {
    throw new HttpError(400, 'Token nao informado.');
  }

  if (!/^[0-9a-f]{64}$/i.test(token)) {
    throw new HttpError(400, 'Token invalido.');
  }

  const linhas = await sequelize.query<{
    id: string;
    unidadeReuniaoId: string;
    unidadeReuniaoNome: string;
    unidadeReuniaoTipo: string;
    unidadeId: string;
    unidadeNome: string;
    dataReuniao: string;
    validoAte: Date;
    ativo: boolean;
    revogadoEm: Date | null;
  }>(
    `
      SELECT
        ft.id::text                        AS "id",
        ft.unidade_reuniao_id::text        AS "unidadeReuniaoId",
        ur.nome                            AS "unidadeReuniaoNome",
        tur.codigo                         AS "unidadeReuniaoTipo",
        ft.unidade_id::text                AS "unidadeId",
        u.nome                             AS "unidadeNome",
        ft.data_reuniao::text              AS "dataReuniao",
        ft.valido_ate                      AS "validoAte",
        ft.ativo,
        ft.revogado_em                     AS "revogadoEm"

      FROM legio.frequencia_token ft

      JOIN legio.unidade_legionaria ur
        ON ur.id = ft.unidade_reuniao_id
      JOIN legio.tipo_unidade tur
        ON tur.id = ur.tipo_unidade_id

      JOIN legio.unidade_legionaria u
        ON u.id = ft.unidade_id

      WHERE ft.token_liberacao = :hash
      LIMIT 1
    `,
    {
      replacements: { hash: hashToken(token) },
      type: QueryTypes.SELECT
    }
  );

  const registro = linhas[0];

  if (!registro) {
    throw new HttpError(404, 'QR Code nao reconhecido.');
  }

  if (!registro.ativo || registro.revogadoEm) {
    throw new HttpError(
      410,
      'Este QR Code foi revogado. Peca um novo na recepcao.'
    );
  }

  if (new Date(registro.validoAte).getTime() < Date.now()) {
    throw new HttpError(
      410,
      'Este QR Code expirou. Peca um novo na recepcao.'
    );
  }

  return { ...registro, token };
}

/** Revoga o token do dia, invalidando o QR exibido. */
export async function revogarToken(
  tokenId: string,
  usuarioId: string
): Promise<void> {

  if (!/^\d+$/.test(tokenId)) {
    throw new HttpError(400, 'Informe um token valido.');
  }

  const tokenUnidades = await sequelize.query<{ unidadeReuniaoId: string }>(`
    SELECT unidade_reuniao_id::text AS "unidadeReuniaoId"
      FROM legio.frequencia_token
     WHERE id = CAST(:tokenId AS bigint)
     LIMIT 1
  `, { replacements: { tokenId }, type: QueryTypes.SELECT });

  if (!tokenUnidades.length) throw new HttpError(404, 'Token nao encontrado.');
  await autorizarRecepcao(usuarioId, tokenUnidades[0].unidadeReuniaoId);

  const resultado = await sequelize.query(
    `
      UPDATE legio.frequencia_token
         SET ativo = FALSE,
             revogado_em = CURRENT_TIMESTAMP,
             revogado_por_usuario_id = CAST(:usuarioId AS bigint),
             updated_at = CURRENT_TIMESTAMP
       WHERE id = CAST(:tokenId AS bigint)
         AND revogado_em IS NULL
      RETURNING id
    `,
    {
      replacements: { tokenId, usuarioId },
      type: QueryTypes.SELECT
    }
  );

  if (resultado.length === 0) {
    throw new HttpError(
      404,
      'Token nao encontrado ou ja revogado.'
    );
  }
}

/**
 * Membros da unidade que casam com o nome digitado.
 *
 * A pagina publica nao tem login, entao a identificacao e pelo nome:
 * a pessoa digita as primeiras letras e escolhe o proprio nome na
 * lista. Isso mantem o vinculo com o cadastro e evita grafias
 * diferentes para a mesma pessoa.
 */
export async function sugerirMembros(
  tokenBruto: string,
  busca: string
): Promise<MembroSugerido[]> {

  const dadosToken = await buscarToken(tokenBruto);
  const termo = texto(busca);

  if (!termo || termo.length < 3) {
    return [];
  }

  return sequelize.query<MembroSugerido>(
    `
      SELECT
        m.id::text                AS "membroId",
        p.nome,
        p.nome_preferido          AS "nomePreferido",
        p.cpf,
        EXISTS (
          SELECT 1
          FROM legio.frequencia_reuniao fr
          WHERE fr.unidade_reuniao_id =
                CAST(:unidadeReuniaoId AS bigint)
            AND fr.data_reuniao =
                CAST(:dataReuniao AS date)
            AND fr.membro_id = m.id
        )                         AS "jaRegistrado"

      FROM legio.membro_unidade mu
      JOIN legio.membro m
        ON m.id = mu.membro_id
      JOIN legio.pessoa p
        ON p.id = m.pessoa_id

      WHERE mu.unidade_id = CAST(:unidadeId AS bigint)
        AND mu.ativo = TRUE
        AND m.status = 'ATIVO'
        AND (
              p.nome ILIKE '%' || CAST(:termo AS varchar) || '%'
              OR coalesce(p.nome_preferido, '') ILIKE
                 '%' || CAST(:termo AS varchar) || '%'
            )

      ORDER BY p.nome
      LIMIT 20
    `,
    {
      replacements: {
        unidadeReuniaoId: dadosToken.unidadeReuniaoId,
        unidadeId: dadosToken.unidadeId,
        dataReuniao: dadosToken.dataReuniao,
        termo
      },
      type: QueryTypes.SELECT
    }
  );
}

/**
 * Registra a presenca de quem leu o QR.
 *
 * Aceita membro_id (quando a pessoa se encontrou na lista) ou
 * apenas o nome (visitante). Nada de login: a autorizacao e o
 * proprio token, que expira no fim do dia.
 */
export async function registrarPresenca(
  tokenBruto: string,
  entrada: {
    membroId?: string | null;
    nome?: string | null;
    chamada?: string | null;
    observacao?: string | null;
  }
): Promise<PresencaRegistrada> {

  const dadosToken = await buscarToken(tokenBruto);

  const membroId = texto(entrada.membroId);
  const nome = texto(entrada.nome);

  const chamadaBruta = (texto(entrada.chamada) ?? 'C').toUpperCase();

  if (!CHAMADAS.includes(chamadaBruta as CodigoChamada)) {
    throw new HttpError(400, 'Informe uma chamada valida.');
  }

  const chamada = chamadaBruta as CodigoChamada;

  if (!membroId && !nome) {
    throw new HttpError(
      400,
      'Informe o nome ou selecione seu cadastro.'
    );
  }

  let membroValido: string | null = null;
  let nomeFinal = nome;
  let visitante = true;

  if (membroId) {

    if (!/^\d+$/.test(membroId)) {
      throw new HttpError(400, 'Membro invalido.');
    }

    const membros = await sequelize.query<{ nome: string }>(
      `
        SELECT p.nome
        FROM legio.membro m
        JOIN legio.pessoa p
          ON p.id = m.pessoa_id
        WHERE m.id = CAST(:membroId AS bigint)
        LIMIT 1
      `,
      {
        replacements: { membroId },
        type: QueryTypes.SELECT
      }
    );

    const membro = membros[0];

    if (!membro) {
      throw new HttpError(404, 'Membro nao encontrado.');
    }

    membroValido = membroId;
    nomeFinal = membro.nome;
    visitante = false;

    // Resposta duplicada: mesma pessoa na mesma reuniao do dia.
    const jaRegistrado = await sequelize.query(
      `
        SELECT 1
        FROM legio.frequencia_reuniao
        WHERE unidade_reuniao_id =
              CAST(:unidadeReuniaoId AS bigint)
          AND data_reuniao = CAST(:dataReuniao AS date)
          AND membro_id = CAST(:membroId AS bigint)
        LIMIT 1
      `,
      {
        replacements: {
          unidadeReuniaoId: dadosToken.unidadeReuniaoId,
          dataReuniao: dadosToken.dataReuniao,
          membroId
        },
        type: QueryTypes.SELECT
      }
    );

    if (jaRegistrado.length > 0) {
      throw new HttpError(
        409,
        'Sua presenca ja foi registrada nesta reuniao.'
      );
    }
  }

  const usuarioRecepcao = await sequelize.query<{ id: string }>(
    `
      SELECT usuario_cadastro_id::text AS id
      FROM legio.frequencia_token
      WHERE id = CAST(:tokenId AS bigint)
      LIMIT 1
    `,
    {
      replacements: { tokenId: dadosToken.id },
      type: QueryTypes.SELECT
    }
  );

  const inseridas = await sequelize.query<PresencaRegistrada>(
    `
      INSERT INTO legio.frequencia_reuniao
        (
          unidade_reuniao_id,
          unidade_id,
          data_reuniao,
          numero_chamada,
          cargo_id,
          chamada,
          observacao,
          usuario_cadastro_id,
          token_liberacao,
          frequencia_token_id,
          membro_id,
          nome_informado,
          visitante
        )
      VALUES
        (
          CAST(:unidadeReuniaoId AS bigint),
          CAST(:unidadeId AS bigint),
          CAST(:dataReuniao AS date),
          (
            SELECT count(DISTINCT numero_chamada) + 1
            FROM legio.frequencia_reuniao
            WHERE unidade_reuniao_id =
                  CAST(:unidadeReuniaoId AS bigint)
              AND data_reuniao = CAST(:dataReuniao AS date)
          ),
          NULL,
          :chamada,
          :observacao,
          CAST(:usuarioRecepcao AS bigint),
          NULL,
          CAST(:tokenId AS bigint),
          CAST(:membroId AS bigint),
          :nomeFinal,
          :visitante
        )
      RETURNING
        id::text,
        membro_id::text   AS "membroId",
        coalesce(nome_informado, '') AS nome,
        chamada,
        visitante,
        registrado_em     AS "registradoEm"
    `,
    {
      replacements: {
        unidadeReuniaoId: dadosToken.unidadeReuniaoId,
        unidadeId: dadosToken.unidadeId,
        dataReuniao: dadosToken.dataReuniao,
        chamada,
        observacao: texto(entrada.observacao),
        usuarioRecepcao: usuarioRecepcao[0]?.id ?? null,
        tokenId: dadosToken.id,
        membroId: membroValido,
        nomeFinal,
        visitante
      },
      type: QueryTypes.SELECT
    }
  );

  return inseridas[0];
}

/** Lista de presencas de uma reuniao, para a tela da recepcao. */
export async function listarPresencas(
  tokenBruto: string,
  usuarioId: string
): Promise<PresencaRegistrada[]> {

  const dadosToken = await buscarToken(tokenBruto);
  await autorizarRecepcao(usuarioId, dadosToken.unidadeReuniaoId);

  return sequelize.query<PresencaRegistrada>(
    `
      SELECT
        fr.id::text                     AS id,
        fr.membro_id::text              AS "membroId",
        coalesce(p.nome, fr.nome_informado) AS nome,
        fr.chamada,
        fr.visitante,
        fr.registrado_em                AS "registradoEm"

      FROM legio.frequencia_reuniao fr

      LEFT JOIN legio.membro m
        ON m.id = fr.membro_id
      LEFT JOIN legio.pessoa p
        ON p.id = m.pessoa_id

      WHERE fr.unidade_reuniao_id =
            CAST(:unidadeReuniaoId AS bigint)
        AND fr.data_reuniao = CAST(:dataReuniao AS date)

      ORDER BY fr.registrado_em
    `,
    {
      replacements: {
        unidadeReuniaoId: dadosToken.unidadeReuniaoId,
        dataReuniao: dadosToken.dataReuniao
      },
      type: QueryTypes.SELECT
    }
  );
}
