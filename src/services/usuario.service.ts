import argon2 from 'argon2';
import {
  QueryTypes,
  Transaction
} from 'sequelize';

import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

type PessoaExistenteRow = {
  id: string;
};

type UsuarioExistenteRow = {
  id: string;
};

type UsuarioBaseRow = {
  id: string;
  pessoa_id: string;
  nome: string;
  nome_preferido: string | null;
  cpf: string | null;
  celular: string | null;
  email: string;
  status: string;
  perfis_globais: string[];
  solicitacao_unidade_id: string | null;
  solicitacao_unidade_nome: string | null;
  solicitacao_perfil_codigo: string | null;
  solicitacao_status: string | null;
};

export type CriarUsuarioInput = {
  nome: string;
  email: string;
  senha: string;
  nomePreferido?: string | null;
  cpf?: string | null;
  celular?: string | null;
  paisId?: string | null; // somente filtro de localização, não persistido em pessoa
  municipioId?: string | null;
  subdivisaoLocalId?: string | null;
  unidadeSolicitadaId?: string | null;
  perfilSolicitadoCodigo?: string | null;
};

export type AtualizarUsuarioInput = {
  nome: string;
  email: string;
  nomePreferido?: string | null;
  cpf?: string | null;
  celular?: string | null;
  status?: string | null;
  perfilCodigo?: string | null;
};

export type UsuarioCriado = {
  usuario: {
    id: string;
    email: string;
    status: string;
  };
  pessoa: {
    id: string;
    nome: string;
    nomePreferido: string | null;
  };
  perfisGlobais: string[];
  /** true quando foi criado somente o usuário, reutilizando legio.pessoa. */
  pessoaReutilizada: boolean;
};

export type FiltrosListarUsuarios = {
  nome?: string;
  cpf?: string;
  celular?: string;
  email?: string;
  ordenarPor?: 'nome' | 'cpf' | 'celular' | 'email';
  direcao?: 'asc' | 'desc';
  somentePendentes?: boolean;
};

export type UsuarioLista = {
  id: string;
  pessoaId: string;
  nome: string;
  nomePreferido: string | null;
  cpf: string | null;
  celular: string | null;
  email: string;
  status: string;
  perfisGlobais: string[];
  solicitacaoUnidadeId: string | null;
  solicitacaoUnidadeNome: string | null;
  solicitacaoPerfilCodigo: string | null;
  solicitacaoStatus: string | null;
};

export type PerfilAcessoGlobal = {
  id: string;
  codigo: string;
  nome?: string;
  descricao?: string | null;
};

export type PerfilAcessoUnidade = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
};

export type UnidadeDisponivel = {
  id: string;
  nome: string;
  nomeReduzido: string | null;
  tipoCodigo: string;
  tipoNome: string;
  statusAprovacao: string;
  /** Localização física da unidade para distinguir nomes homônimos. */
  subdivisaoLocalNome: string | null;
  municipioNome: string | null;
  ufSigla: string | null;
};

export type AcessoUnidade = {
  usuarioId: string;
  unidadeId: string;
  unidadeNome: string;
  unidadeNomeReduzido: string | null;
  unidadeTipoCodigo: string;
  unidadeTipoNome: string;
  unidadeStatusAprovacao: string;
  perfilId: string;
  perfilCodigo: string;
  perfilNome: string;
  concedidoEm: string | null;
};

export type SalvarAcessoUnidadeInput = {
  unidadeId: string;
  perfilCodigo: string;
  observacao?: string | null;
};

const STATUS_CADASTRO_INICIAL = 'PENDENTE_EMAIL';
const SENHA_MINIMA = 6;

const STATUS_VALIDOS = [
  'PENDENTE_EMAIL',
  'ATIVO',
  'BLOQUEADO',
  'INATIVO'
] as const;

function normalizarEmail(
  valor: unknown
): string {
  return String(valor ?? '')
    .trim()
    .toLowerCase();
}

function normalizarTextoOpcional(
  valor: unknown
): string | null {
  const texto =
    String(valor ?? '').trim();

  return texto === ''
    ? null
    : texto;
}

function validarPayload(
  input: CriarUsuarioInput
) {
  const nome =
    String(input.nome ?? '').trim();

  const email =
    normalizarEmail(input.email);

  const senha =
    String(input.senha ?? '');

  if (!nome) {
    throw new HttpError(
      400,
      'Informe o nome completo.'
    );
  }

  if (!email) {
    throw new HttpError(
      400,
      'Informe o e-mail.'
    );
  }

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email
    )
  ) {
    throw new HttpError(
      400,
      'Informe um e-mail válido.'
    );
  }

  if (
    senha.length < SENHA_MINIMA
  ) {
    throw new HttpError(
      400,
      `A senha deve possuir pelo menos ${SENHA_MINIMA} caracteres.`
    );
  }

  return {
    nome,
    email,
    senha
  };
}

function validarAtualizacao(
  input: AtualizarUsuarioInput
) {
  const nome =
    String(input.nome ?? '').trim();

  const email =
    normalizarEmail(input.email);

  const status =
    String(input.status ?? 'ATIVO')
      .trim()
      .toUpperCase();

  const perfilCodigo =
    normalizarTextoOpcional(
      input.perfilCodigo
    )?.toUpperCase() ?? null;

  if (!nome) {
    throw new HttpError(
      400,
      'Informe o nome completo.'
    );
  }

  if (!email) {
    throw new HttpError(
      400,
      'Informe o e-mail.'
    );
  }

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email
    )
  ) {
    throw new HttpError(
      400,
      'Informe um e-mail válido.'
    );
  }

  if (
    !STATUS_VALIDOS.includes(
      status as typeof STATUS_VALIDOS[number]
    )
  ) {
    throw new HttpError(
      400,
      'Status de usuário inválido.'
    );
  }

  return {
    nome,
    email,
    status,
    perfilCodigo
  };
}

async function resolverPerfil(
  perfilCodigo: string,
  transaction?: Transaction
): Promise<{
  id: string;
  codigo: string;
}> {

  const perfis =
    await sequelize.query<{
      id: string;
      codigo: string;
    }>(
      `
        SELECT
          id::text,
          codigo
        FROM legio.perfil_acesso
        WHERE upper(codigo) = upper(:codigo)
          AND ativo = TRUE
          AND escopo = 'GLOBAL'
        LIMIT 1
      `,
      {
        replacements: {
          codigo: perfilCodigo
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  const perfil =
    perfis[0];

  if (!perfil) {
    throw new HttpError(
      400,
      `Perfil global não encontrado ou inativo: ${perfilCodigo}.`
    );
  }

  return perfil;
}


async function resolverPerfilUnidade(
  perfilCodigo: string,
  transaction?: Transaction
): Promise<{
  id: string;
  codigo: string;
  nome: string;
}> {

  const codigo =
    String(perfilCodigo ?? '')
      .trim()
      .toUpperCase();

  if (!codigo) {
    throw new HttpError(
      400,
      'Informe o perfil da unidade.'
    );
  }

  const perfis =
    await sequelize.query<{
      id: string;
      codigo: string;
      nome: string;
    }>(
      `
        SELECT
          id::text,
          codigo,
          nome
        FROM legio.perfil_acesso
        WHERE upper(codigo) = upper(:codigo)
          AND ativo = TRUE
          AND escopo = 'UNIDADE'
        LIMIT 1
      `,
      {
        replacements: {
          codigo
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  const perfil =
    perfis[0];

  if (!perfil) {
    throw new HttpError(
      400,
      `Perfil de unidade não encontrado ou inativo: ${codigo}.`
    );
  }

  return perfil;
}

async function buscarUnidade(
  unidadeId: string,
  transaction?: Transaction
): Promise<{
  id: string;
  nome: string;
  status_aprovacao: string;
  ativo: boolean;
}> {

  if (
    !unidadeId ||
    !/^\d+$/.test(
      String(unidadeId)
    )
  ) {
    throw new HttpError(
      400,
      'Identificador da unidade inválido.'
    );
  }

  const unidades =
    await sequelize.query<{
      id: string;
      nome: string;
      status_aprovacao: string;
      ativo: boolean;
    }>(
      `
        SELECT
          id::text,
          nome,
          status_aprovacao,
          ativo
        FROM legio.unidade_legionaria
        WHERE id = :unidadeId
        LIMIT 1
      `,
      {
        replacements: {
          unidadeId
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  const unidade =
    unidades[0];

  if (!unidade) {
    throw new HttpError(
      404,
      'Unidade legionária não encontrada.'
    );
  }

  return unidade;
}

async function garantirUnidadePodeReceberAcesso(
  unidadeId: string,
  transaction?: Transaction
): Promise<void> {

  const unidade =
    await buscarUnidade(
      unidadeId,
      transaction
    );

  if (
    !unidade.ativo ||
    unidade.status_aprovacao !==
      'APROVADA'
  ) {
    throw new HttpError(
      409,
      'Somente unidades ativas e aprovadas podem receber novos acessos.'
    );
  }
}

async function autorEhAdministradorPlataforma(usuarioId: string, transaction?: Transaction): Promise<boolean> {
  const [resultado] = await sequelize.query<{ permitido: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM legio.usuario u
       JOIN legio.usuario_perfil_global upg ON upg.usuario_id = u.id
       JOIN legio.perfil_acesso pa ON pa.id = upg.perfil_id
       WHERE u.id = CAST(:usuarioId AS bigint) AND u.status = 'ATIVO'
         AND pa.codigo IN ('PLATFORM_OWNER', 'PLATFORM_ADMIN') AND pa.escopo = 'GLOBAL' AND pa.ativo = TRUE
     ) AS permitido`,
    { replacements: { usuarioId }, type: QueryTypes.SELECT, transaction }
  );
  return resultado?.permitido === true;
}

async function garantirPerfilMembroSomentePraesidium(
  unidadeId: string, transaction?: Transaction
): Promise<void> {
  const [unidade] = await sequelize.query<{ codigo: string }>(
    `SELECT tu.codigo FROM legio.unidade_legionaria ul
     JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
     WHERE ul.id = CAST(:unidadeId AS bigint) LIMIT 1`,
    { replacements: { unidadeId }, type: QueryTypes.SELECT, transaction }
  );
  if (unidade?.codigo !== 'PRAESIDIUM') {
    throw new HttpError(400, 'O perfil MEMBRO somente pode ser concedido a um Praesidium.');
  }
}

async function garantirMembroNaUnidade(
  usuarioId: string,
  unidadeId: string,
  transaction?: Transaction
): Promise<void> {

  const vinculos =
    await sequelize.query<{
      id: string;
    }>(
      `
        SELECT
          mu.id::text
        FROM legio.usuario u
        INNER JOIN legio.membro m
          ON m.pessoa_id = u.pessoa_id
        INNER JOIN legio.membro_unidade mu
          ON mu.membro_id = m.id
        WHERE u.id = :usuarioId
          AND m.status = 'ATIVO'
          AND mu.unidade_id = :unidadeId
          AND mu.ativo = TRUE
        LIMIT 1
      `,
      {
        replacements: {
          usuarioId,
          unidadeId
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  if (
    vinculos.length === 0
  ) {
    throw new HttpError(
      409,
      'O perfil MEMBRO só pode ser concedido quando a pessoa possuir vínculo ativo como membro desta unidade.'
    );
  }
}

async function buscarAcessoUnidadeAtivo(
  usuarioId: string,
  unidadeId: string,
  perfilCodigo: string,
  transaction?: Transaction
): Promise<AcessoUnidade | null> {

  const acessos =
    await sequelize.query<{
      usuario_id: string;
      unidade_id: string;
      unidade_nome: string;
      unidade_nome_reduzido: string | null;
      unidade_tipo_codigo: string;
      unidade_tipo_nome: string;
      unidade_status_aprovacao: string;
      perfil_id: string;
      perfil_codigo: string;
      perfil_nome: string;
      concedido_em: string | null;
    }>(
      `
        SELECT
          uup.usuario_id::text,
          uup.unidade_id::text,
          ul.nome AS unidade_nome,
          ul.nome_reduzido AS unidade_nome_reduzido,
          tu.codigo AS unidade_tipo_codigo,
          tu.nome AS unidade_tipo_nome,
          ul.status_aprovacao AS unidade_status_aprovacao,
          pa.id::text AS perfil_id,
          pa.codigo AS perfil_codigo,
          pa.nome AS perfil_nome,
          uup.concedido_em::text
        FROM legio.usuario_unidade_perfil uup
        INNER JOIN legio.unidade_legionaria ul
          ON ul.id = uup.unidade_id
        INNER JOIN legio.tipo_unidade tu
          ON tu.id = ul.tipo_unidade_id
        INNER JOIN legio.perfil_acesso pa
          ON pa.id = uup.perfil_id
        WHERE uup.usuario_id = :usuarioId
          AND uup.unidade_id = :unidadeId
          AND upper(pa.codigo) = upper(:perfilCodigo)
          AND pa.escopo = 'UNIDADE'
          AND uup.ativo = TRUE
        LIMIT 1
      `,
      {
        replacements: {
          usuarioId,
          unidadeId,
          perfilCodigo
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  const acesso =
    acessos[0];

  if (!acesso) {
    return null;
  }

  return {
    usuarioId:
      acesso.usuario_id,
    unidadeId:
      acesso.unidade_id,
    unidadeNome:
      acesso.unidade_nome,
    unidadeNomeReduzido:
      acesso.unidade_nome_reduzido,
    unidadeTipoCodigo:
      acesso.unidade_tipo_codigo,
    unidadeTipoNome:
      acesso.unidade_tipo_nome,
    unidadeStatusAprovacao:
      acesso.unidade_status_aprovacao,
    perfilId:
      acesso.perfil_id,
    perfilCodigo:
      acesso.perfil_codigo,
    perfilNome:
      acesso.perfil_nome,
    concedidoEm:
      acesso.concedido_em
  };
}

async function registrarAuditoriaAcessoUnidade(
  concedidoPorUsuarioId: string,
  unidadeId: string,
  usuarioAlvoId: string,
  acao: string,
  dadosAntes: unknown,
  dadosDepois: unknown,
  transaction?: Transaction
): Promise<void> {

  await sequelize.query(
    `
      INSERT INTO legio.auditoria_evento
      (
        usuario_id,
        unidade_id,
        acao,
        entidade,
        entidade_id,
        dados_antes,
        dados_depois
      )
      VALUES
      (
        :concedidoPorUsuarioId,
        :unidadeId,
        :acao,
        'legio.usuario_unidade_perfil',
        :entidadeId,
        CAST(:dadosAntes AS jsonb),
        CAST(:dadosDepois AS jsonb)
      )
    `,
    {
      replacements: {
        concedidoPorUsuarioId,
        unidadeId,
        acao,
        entidadeId:
          `${usuarioAlvoId}:${unidadeId}`,
        dadosAntes:
          JSON.stringify(
            dadosAntes ?? null
          ),
        dadosDepois:
          JSON.stringify(
            dadosDepois ?? null
          )
      },
      transaction
    }
  );
}

async function buscarUsuario(
  usuarioId: string,
  transaction?: Transaction
): Promise<UsuarioBaseRow> {

  const usuarios =
    await sequelize.query<UsuarioBaseRow>(
      `
        SELECT
          u.id::text,
          p.id::text AS pessoa_id,
          p.nome,
          p.nome_preferido,
          p.cpf,
          p.celular,
          u.email,
          u.status,

          COALESCE(
            ARRAY(
              SELECT pa.codigo
              FROM legio.usuario_perfil_global upg
              INNER JOIN legio.perfil_acesso pa
                ON pa.id = upg.perfil_id
              WHERE upg.usuario_id = u.id
                AND pa.escopo = 'GLOBAL'
              ORDER BY pa.codigo
            ),
            ARRAY[]::text[]
          ) AS perfis_globais,
          sac.unidade_id::text AS solicitacao_unidade_id,
          ul_sac.nome AS solicitacao_unidade_nome,
          sac.perfil_codigo AS solicitacao_perfil_codigo,
          sac.status AS solicitacao_status

        FROM legio.usuario u

        INNER JOIN legio.pessoa p
          ON p.id = u.pessoa_id
        LEFT JOIN legio.usuario_solicitacao_acesso sac ON sac.usuario_id = u.id
        LEFT JOIN legio.unidade_legionaria ul_sac ON ul_sac.id = sac.unidade_id

        WHERE u.id = :usuarioId

        LIMIT 1
      `,
      {
        replacements: {
          usuarioId
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  const usuario =
    usuarios[0];

  if (!usuario) {
    throw new HttpError(
      404,
      'Usuário não encontrado.'
    );
  }

  return usuario;
}

async function garantirOutroOwnerAtivo(
  usuarioId: string,
  transaction?: Transaction
): Promise<void> {

  const outrosOwners =
    await sequelize.query<{
      total: string;
    }>(
      `
        SELECT
          COUNT(DISTINCT u.id)::text
            AS total

        FROM legio.usuario_perfil_global upg

        INNER JOIN legio.perfil_acesso pa
          ON pa.id = upg.perfil_id

        INNER JOIN legio.usuario u
          ON u.id = upg.usuario_id

        WHERE pa.codigo = 'PLATFORM_OWNER'
          AND u.status = 'ATIVO'
          AND u.id <> :usuarioId
      `,
      {
        replacements: {
          usuarioId
        },
        type: QueryTypes.SELECT,
        transaction
      }
    );

  if (
    Number(
      outrosOwners[0]?.total ?? 0
    ) === 0
  ) {
    throw new HttpError(
      409,
      'Não é possível remover ou inativar o último PLATFORM_OWNER ativo da plataforma.'
    );
  }
}

async function protegerUltimoOwner(
  atual: UsuarioBaseRow,
  novoStatus: string,
  novoPerfilCodigo: string,
  transaction?: Transaction
): Promise<void> {

  const ehOwner =
    atual.perfis_globais.includes(
      'PLATFORM_OWNER'
    );

  if (!ehOwner) {
    return;
  }

  const removendoPerfilOwner =
    novoPerfilCodigo !==
      'PLATFORM_OWNER';

  const desativandoUsuario =
    novoStatus !== 'ATIVO';

  if (
    removendoPerfilOwner ||
    desativandoUsuario
  ) {
    await garantirOutroOwnerAtivo(
      atual.id,
      transaction
    );
  }
}

function mapearUsuario(
  usuario: UsuarioBaseRow
): UsuarioLista {

  return {
    id: usuario.id,
    pessoaId: usuario.pessoa_id,
    nome: usuario.nome,
    nomePreferido:
      usuario.nome_preferido,
    cpf: usuario.cpf,
    celular: usuario.celular,
    email: usuario.email,
    status: usuario.status,
    perfisGlobais:
      usuario.perfis_globais ?? [],
    solicitacaoUnidadeId: usuario.solicitacao_unidade_id,
    solicitacaoUnidadeNome: usuario.solicitacao_unidade_nome,
    solicitacaoPerfilCodigo: usuario.solicitacao_perfil_codigo,
    solicitacaoStatus: usuario.solicitacao_status
  };
}

/** Catálogo público restrito, sem dados pessoais ou permissões globais. */
export async function catalogosCadastro() {
  const [unidades, perfis, paises] = await Promise.all([
    sequelize.query<{ id: string; nome: string; tipoCodigo: string; statusAprovacao: string }>(
      `SELECT ul.id::text AS id, ul.nome, ul.nome_reduzido AS "nomeReduzido",
              tu.codigo AS "tipoCodigo", tu.nome AS "tipoNome",
              ul.status_aprovacao AS "statusAprovacao"
       FROM legio.unidade_legionaria ul
       JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
       WHERE ul.ativo = TRUE AND ul.status_aprovacao = 'APROVADA'
       ORDER BY tu.ordem_hierarquica NULLS LAST, ul.nome`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query<{ codigo: string; nome: string }>(
      `SELECT id::text AS id, codigo, nome, descricao FROM legio.perfil_acesso
       WHERE ativo = TRUE AND escopo = 'UNIDADE'
         AND codigo IN ('MEMBRO', 'CONSULTA', 'OPERADOR', 'ADMIN_UNIDADE')
       ORDER BY CASE codigo WHEN 'MEMBRO' THEN 1 WHEN 'CONSULTA' THEN 2
                    WHEN 'OPERADOR' THEN 3 ELSE 4 END`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query<{ id: string; nome: string; sigla: string | null }>(
      `SELECT id::text AS id, nome, sigla FROM legio.pais ORDER BY nome`,
      { type: QueryTypes.SELECT }
    )
  ]);
  return { unidades, perfis, paises };
}

export async function listarPerfisGlobais():
Promise<PerfilAcessoGlobal[]> {

  return sequelize.query<PerfilAcessoGlobal>(
    `
      SELECT
        id::text,
        codigo,
        nome,
        descricao

      FROM legio.perfil_acesso

      WHERE escopo = 'GLOBAL'
        AND ativo = TRUE

      ORDER BY
        CASE
          WHEN codigo = 'PLATFORM_OWNER'
            THEN 1
          WHEN codigo = 'PLATFORM_ADMIN'
            THEN 2
          ELSE 3
        END,
        codigo
    `,
    {
      type: QueryTypes.SELECT
    }
  );
}


export async function listarPerfisUnidade():
Promise<PerfilAcessoUnidade[]> {

  return sequelize.query<PerfilAcessoUnidade>(
    `
      SELECT
        id::text,
        codigo,
        nome,
        descricao
      FROM legio.perfil_acesso
      WHERE escopo = 'UNIDADE'
        AND ativo = TRUE
      ORDER BY
        CASE
          WHEN codigo = 'ADMIN_UNIDADE'
            THEN 1
          WHEN codigo = 'OPERADOR'
            THEN 2
          WHEN codigo = 'CONSULTA'
            THEN 3
          WHEN codigo = 'MEMBRO'
            THEN 4
          ELSE 5
        END,
        codigo
    `,
    {
      type:
        QueryTypes.SELECT
    }
  );
}

export async function listarUnidadesDisponiveis():
Promise<UnidadeDisponivel[]> {

  const unidades =
    await sequelize.query<{
      id: string;
      nome: string;
      nome_reduzido: string | null;
      tipo_codigo: string;
      tipo_nome: string;
      status_aprovacao: string;
      subdivisao_local_nome: string | null;
      municipio_nome: string | null;
      uf_sigla: string | null;
    }>(
      `
        SELECT
          ul.id::text,
          ul.nome,
          ul.nome_reduzido,
          tu.codigo AS tipo_codigo,
          tu.nome AS tipo_nome,
          ul.status_aprovacao,
          sl.nome AS subdivisao_local_nome,
          m.nome AS municipio_nome,
          uf.sigla AS uf_sigla
        FROM legio.unidade_legionaria ul
        INNER JOIN legio.tipo_unidade tu
          ON tu.id = ul.tipo_unidade_id
        LEFT JOIN legio.municipio m
          ON m.id = ul.municipio_id
        LEFT JOIN legio.uf uf
          ON uf.id = m.id_uf
        LEFT JOIN legio.subdivisao_local sl
          ON sl.id = ul.subdivisao_local_id
         AND sl.municipio_id = ul.municipio_id
        WHERE ul.ativo = TRUE
        ORDER BY
          tu.ordem_hierarquica NULLS LAST,
          tu.nome,
          ul.nome,
          uf.sigla NULLS LAST,
          m.nome NULLS LAST,
          sl.nome NULLS LAST,
          ul.id
      `,
      {
        type:
          QueryTypes.SELECT
      }
    );

  return unidades.map(
    (unidade) => ({
      id:
        unidade.id,
      nome:
        unidade.nome,
      nomeReduzido:
        unidade.nome_reduzido,
      tipoCodigo:
        unidade.tipo_codigo,
      tipoNome:
        unidade.tipo_nome,
      statusAprovacao:
        unidade.status_aprovacao,
      subdivisaoLocalNome:
        unidade.subdivisao_local_nome,
      municipioNome:
        unidade.municipio_nome,
      ufSigla:
        unidade.uf_sigla
    })
  );
}

export async function listarAcessosUnidade(
  usuarioId: string
): Promise<AcessoUnidade[]> {

  await buscarUsuario(
    usuarioId
  );

  const acessos =
    await sequelize.query<{
      usuario_id: string;
      unidade_id: string;
      unidade_nome: string;
      unidade_nome_reduzido: string | null;
      unidade_tipo_codigo: string;
      unidade_tipo_nome: string;
      unidade_status_aprovacao: string;
      perfil_id: string;
      perfil_codigo: string;
      perfil_nome: string;
      concedido_em: string | null;
    }>(
      `
        SELECT
          uup.usuario_id::text,
          uup.unidade_id::text,
          ul.nome AS unidade_nome,
          ul.nome_reduzido AS unidade_nome_reduzido,
          tu.codigo AS unidade_tipo_codigo,
          tu.nome AS unidade_tipo_nome,
          ul.status_aprovacao AS unidade_status_aprovacao,
          pa.id::text AS perfil_id,
          pa.codigo AS perfil_codigo,
          pa.nome AS perfil_nome,
          uup.concedido_em::text
        FROM legio.usuario_unidade_perfil uup
        INNER JOIN legio.unidade_legionaria ul
          ON ul.id = uup.unidade_id
        INNER JOIN legio.tipo_unidade tu
          ON tu.id = ul.tipo_unidade_id
        INNER JOIN legio.perfil_acesso pa
          ON pa.id = uup.perfil_id
        WHERE uup.usuario_id = :usuarioId
          AND uup.ativo = TRUE
          AND pa.escopo = 'UNIDADE'
        ORDER BY
          ul.nome,
          pa.codigo
      `,
      {
        replacements: {
          usuarioId
        },
        type:
          QueryTypes.SELECT
      }
    );

  return acessos.map(
    (acesso) => ({
      usuarioId:
        acesso.usuario_id,
      unidadeId:
        acesso.unidade_id,
      unidadeNome:
        acesso.unidade_nome,
      unidadeNomeReduzido:
        acesso.unidade_nome_reduzido,
      unidadeTipoCodigo:
        acesso.unidade_tipo_codigo,
      unidadeTipoNome:
        acesso.unidade_tipo_nome,
      unidadeStatusAprovacao:
        acesso.unidade_status_aprovacao,
      perfilId:
        acesso.perfil_id,
      perfilCodigo:
        acesso.perfil_codigo,
      perfilNome:
        acesso.perfil_nome,
      concedidoEm:
        acesso.concedido_em
    })
  );
}

/** Aprova solicitação em uma transação: conta + perfil + auditoria. */
export async function aprovarSolicitacao(
  usuarioId: string, aprovadorId: string, input: { unidadeId?: unknown; perfilCodigo?: unknown }
): Promise<void> {
  if (!/^[1-9]\d*$/.test(usuarioId)) throw new HttpError(400, 'Usuário inválido.');
  await sequelize.transaction(async (transaction) => {
    if (!(await autorEhAdministradorPlataforma(aprovadorId, transaction))) {
      throw new HttpError(403, 'Aprovação exclusiva dos administradores da plataforma.');
    }
    const [solicitacao] = await sequelize.query<{
      unidade_id: string; perfil_codigo: string; status: string
    }>(
      `SELECT unidade_id::text, perfil_codigo, status
       FROM legio.usuario_solicitacao_acesso
       WHERE usuario_id = CAST(:usuarioId AS bigint) FOR UPDATE`,
      { replacements: { usuarioId }, type: QueryTypes.SELECT, transaction }
    );
    if (!solicitacao || solicitacao.status !== 'PENDENTE') {
      throw new HttpError(409, 'Não existe solicitação pendente para este usuário.');
    }
    const unidadeId = String(input.unidadeId ?? solicitacao.unidade_id).trim();
    const perfilCodigo = String(input.perfilCodigo ?? solicitacao.perfil_codigo).trim().toUpperCase();
    if (!/^[1-9]\d*$/.test(unidadeId) ||
        !['MEMBRO', 'CONSULTA', 'OPERADOR', 'ADMIN_UNIDADE'].includes(perfilCodigo)) {
      throw new HttpError(400, 'Unidade ou perfil inválido para aprovação.');
    }
    await garantirUnidadePodeReceberAcesso(unidadeId, transaction);
    if (perfilCodigo === 'MEMBRO') await garantirPerfilMembroSomentePraesidium(unidadeId, transaction);
    const perfil = await resolverPerfilUnidade(perfilCodigo, transaction);
    await sequelize.query(
      `INSERT INTO legio.usuario_unidade_perfil
         (usuario_id, unidade_id, perfil_id, ativo, concedido_por, concedido_em, revogado_em, observacao)
       VALUES (CAST(:usuarioId AS bigint), CAST(:unidadeId AS bigint),
               CAST(:perfilId AS bigint), TRUE, CAST(:aprovadorId AS bigint), CURRENT_TIMESTAMP, NULL,
               'Aprovado no cadastro inicial')
       ON CONFLICT (usuario_id, unidade_id, perfil_id)
       DO UPDATE SET ativo = TRUE, concedido_por = EXCLUDED.concedido_por,
                     concedido_em = CURRENT_TIMESTAMP, revogado_em = NULL,
                     observacao = EXCLUDED.observacao`,
      { replacements: { usuarioId, unidadeId, perfilId: perfil.id, aprovadorId }, transaction }
    );
    await sequelize.query(
      `UPDATE legio.usuario SET status = 'ATIVO' WHERE id = CAST(:usuarioId AS bigint)`,
      { replacements: { usuarioId }, transaction }
    );
    await sequelize.query(
      `UPDATE legio.usuario_solicitacao_acesso
       SET unidade_id = CAST(:unidadeId AS bigint), perfil_codigo = :perfilCodigo,
           status = 'APROVADA', analisado_por = CAST(:aprovadorId AS bigint),
           analisado_em = CURRENT_TIMESTAMP
       WHERE usuario_id = CAST(:usuarioId AS bigint)`,
      { replacements: { usuarioId, unidadeId, perfilCodigo, aprovadorId }, transaction }
    );
    await sequelize.query(
      `INSERT INTO legio.auditoria_evento
         (usuario_id, unidade_id, acao, entidade, entidade_id, dados_depois)
       VALUES (CAST(:aprovadorId AS bigint), CAST(:unidadeId AS bigint),
               'USUARIO_SOLICITACAO_APROVADA', 'legio.usuario',
               CAST(:usuarioId AS bigint), CAST(:detalhes AS jsonb))`,
      { replacements: { aprovadorId, unidadeId, usuarioId,
        detalhes: JSON.stringify({ unidadeId, perfilCodigo, solicitacaoInicial: solicitacao }) }, transaction }
    );
  });
}

/** Cadastro legado: registra aprovação de MEMBRO feita diretamente pelo owner. */
async function sincronizarMembroAutorizado(
  usuarioId: string, unidadeId: string, aprovadorId: string, transaction: Transaction
): Promise<void> {
  await sequelize.query(
    `INSERT INTO legio.usuario_solicitacao_acesso
       (usuario_id, unidade_id, perfil_codigo, status, analisado_por, analisado_em)
     VALUES (CAST(:usuarioId AS bigint), CAST(:unidadeId AS bigint), 'MEMBRO',
             'APROVADA', CAST(:aprovadorId AS bigint), CURRENT_TIMESTAMP)
     ON CONFLICT (usuario_id) DO UPDATE
       SET unidade_id = EXCLUDED.unidade_id, perfil_codigo = 'MEMBRO',
           status = 'APROVADA', analisado_por = EXCLUDED.analisado_por,
           analisado_em = CURRENT_TIMESTAMP`,
    { replacements: { usuarioId, unidadeId, aprovadorId }, transaction }
  );
}

export async function adicionarAcessoUnidade(
  usuarioId: string,
  input: SalvarAcessoUnidadeInput,
  concedidoPorUsuarioId: string
): Promise<AcessoUnidade> {

  const unidadeId =
    String(
      input.unidadeId ?? ''
    ).trim();

  const perfilCodigo =
    String(
      input.perfilCodigo ?? ''
    )
      .trim()
      .toUpperCase();

  const observacao =
    normalizarTextoOpcional(
      input.observacao
    );

  return sequelize.transaction(
    async (transaction) => {

      await buscarUsuario(
        usuarioId,
        transaction
      );

      await garantirUnidadePodeReceberAcesso(
        unidadeId,
        transaction
      );

      const perfil =
        await resolverPerfilUnidade(
          perfilCodigo,
          transaction
        );

      if (
        perfil.codigo === 'MEMBRO'
      ) {
        await garantirPerfilMembroSomentePraesidium(unidadeId, transaction);
        if (!(await autorEhAdministradorPlataforma(concedidoPorUsuarioId, transaction))) {
          await garantirMembroNaUnidade(usuarioId, unidadeId, transaction);
        }
      }

      const antes =
        await buscarAcessoUnidadeAtivo(
          usuarioId,
          unidadeId,
          perfil.codigo,
          transaction
        );

      await sequelize.query(
        `
          INSERT INTO
            legio.usuario_unidade_perfil
          (
            usuario_id,
            unidade_id,
            perfil_id,
            ativo,
            concedido_por,
            concedido_em,
            revogado_em,
            observacao
          )
          VALUES
          (
            :usuarioId,
            :unidadeId,
            :perfilId,
            TRUE,
            :concedidoPorUsuarioId,
            CURRENT_TIMESTAMP,
            NULL,
            :observacao
          )
          ON CONFLICT
            (usuario_id, unidade_id, perfil_id)
          DO UPDATE
          SET
            ativo = TRUE,
            concedido_por =
              EXCLUDED.concedido_por,
            concedido_em =
              CURRENT_TIMESTAMP,
            revogado_em = NULL,
            observacao =
              EXCLUDED.observacao
        `,
        {
          replacements: {
            usuarioId,
            unidadeId,
            perfilId:
              perfil.id,
            concedidoPorUsuarioId,
            observacao
          },
          transaction
        }
      );

      if (perfil.codigo === 'MEMBRO') {
        await sincronizarMembroAutorizado(usuarioId, unidadeId, concedidoPorUsuarioId, transaction);
      }

      const depois =
        await buscarAcessoUnidadeAtivo(
          usuarioId,
          unidadeId,
          perfil.codigo,
          transaction
        );

      if (!depois) {
        throw new HttpError(
          500,
          'Não foi possível carregar o acesso criado.'
        );
      }

      await registrarAuditoriaAcessoUnidade(
        concedidoPorUsuarioId,
        unidadeId,
        usuarioId,
        antes
          ? 'USUARIO_ACESSO_UNIDADE_REATIVADO'
          : 'USUARIO_ACESSO_UNIDADE_INCLUIDO',
        antes,
        depois,
        transaction
      );

      return depois;
    }
  );
}

export async function alterarAcessoUnidade(
  usuarioId: string,
  unidadeIdAtual: string,
  perfilCodigoAtual: string,
  input: SalvarAcessoUnidadeInput,
  concedidoPorUsuarioId: string
): Promise<AcessoUnidade> {

  const novaUnidadeId =
    String(
      input.unidadeId ?? ''
    ).trim();

  const novoPerfilCodigo =
    String(
      input.perfilCodigo ?? ''
    )
      .trim()
      .toUpperCase();

  const observacao =
    normalizarTextoOpcional(
      input.observacao
    );

  return sequelize.transaction(
    async (transaction) => {

      await buscarUsuario(
        usuarioId,
        transaction
      );

      const antes =
        await buscarAcessoUnidadeAtivo(
          usuarioId,
          unidadeIdAtual,
          perfilCodigoAtual,
          transaction
        );

      if (!antes) {
        throw new HttpError(
          404,
          'Acesso da unidade não encontrado ou já revogado.'
        );
      }

      await garantirUnidadePodeReceberAcesso(
        novaUnidadeId,
        transaction
      );

      const novoPerfil =
        await resolverPerfilUnidade(
          novoPerfilCodigo,
          transaction
        );

      if (
        novoPerfil.codigo === 'MEMBRO'
      ) {
        await garantirPerfilMembroSomentePraesidium(novaUnidadeId, transaction);
        if (!(await autorEhAdministradorPlataforma(concedidoPorUsuarioId, transaction))) {
          await garantirMembroNaUnidade(usuarioId, novaUnidadeId, transaction);
        }
      }

      await sequelize.query(
        `
          UPDATE legio.usuario_unidade_perfil
          SET
            ativo = FALSE,
            revogado_em =
              CURRENT_TIMESTAMP
          WHERE usuario_id =
                :usuarioId
            AND unidade_id =
                :unidadeIdAtual
            AND perfil_id =
                :perfilIdAtual
            AND ativo = TRUE
        `,
        {
          replacements: {
            usuarioId,
            unidadeIdAtual,
            perfilIdAtual:
              antes.perfilId
          },
          transaction
        }
      );

      await sequelize.query(
        `
          INSERT INTO
            legio.usuario_unidade_perfil
          (
            usuario_id,
            unidade_id,
            perfil_id,
            ativo,
            concedido_por,
            concedido_em,
            revogado_em,
            observacao
          )
          VALUES
          (
            :usuarioId,
            :novaUnidadeId,
            :novoPerfilId,
            TRUE,
            :concedidoPorUsuarioId,
            CURRENT_TIMESTAMP,
            NULL,
            :observacao
          )
          ON CONFLICT
            (usuario_id, unidade_id, perfil_id)
          DO UPDATE
          SET
            ativo = TRUE,
            concedido_por =
              EXCLUDED.concedido_por,
            concedido_em =
              CURRENT_TIMESTAMP,
            revogado_em = NULL,
            observacao =
              EXCLUDED.observacao
        `,
        {
          replacements: {
            usuarioId,
            novaUnidadeId,
            novoPerfilId:
              novoPerfil.id,
            concedidoPorUsuarioId,
            observacao
          },
          transaction
        }
      );

      if (novoPerfil.codigo === 'MEMBRO') {
        await sincronizarMembroAutorizado(usuarioId, novaUnidadeId, concedidoPorUsuarioId, transaction);
      }

      const depois =
        await buscarAcessoUnidadeAtivo(
          usuarioId,
          novaUnidadeId,
          novoPerfil.codigo,
          transaction
        );

      if (!depois) {
        throw new HttpError(
          500,
          'Não foi possível carregar o acesso atualizado.'
        );
      }

      await registrarAuditoriaAcessoUnidade(
        concedidoPorUsuarioId,
        novaUnidadeId,
        usuarioId,
        'USUARIO_ACESSO_UNIDADE_ALTERADO',
        antes,
        depois,
        transaction
      );

      return depois;
    }
  );
}

export async function removerAcessoUnidade(
  usuarioId: string,
  unidadeId: string,
  perfilCodigo: string,
  revogadoPorUsuarioId: string
): Promise<void> {

  await sequelize.transaction(
    async (transaction) => {

      await buscarUsuario(
        usuarioId,
        transaction
      );

      const antes =
        await buscarAcessoUnidadeAtivo(
          usuarioId,
          unidadeId,
          perfilCodigo,
          transaction
        );

      if (!antes) {
        throw new HttpError(
          404,
          'Acesso da unidade não encontrado ou já revogado.'
        );
      }

      await sequelize.query(
        `
          UPDATE legio.usuario_unidade_perfil
          SET
            ativo = FALSE,
            revogado_em =
              CURRENT_TIMESTAMP
          WHERE usuario_id =
                :usuarioId
            AND unidade_id =
                :unidadeId
            AND perfil_id =
                :perfilId
            AND ativo = TRUE
        `,
        {
          replacements: {
            usuarioId,
            unidadeId,
            perfilId:
              antes.perfilId
          },
          transaction
        }
      );

      await registrarAuditoriaAcessoUnidade(
        revogadoPorUsuarioId,
        unidadeId,
        usuarioId,
        'USUARIO_ACESSO_UNIDADE_REVOGADO',
        antes,
        null,
        transaction
      );
    }
  );
}

/** Quantidade de solicitações aguardando aprovação administrativa. */
export async function contarSolicitacoesPendentes(): Promise<number> {
  const [resultado] = await sequelize.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total
       FROM legio.usuario_solicitacao_acesso sac
       INNER JOIN legio.usuario u ON u.id = sac.usuario_id
      WHERE sac.status = 'PENDENTE'
        AND u.status <> 'INATIVO'`,
    { type: QueryTypes.SELECT }
  );
  return Number(resultado?.total ?? 0);
}

export async function listar(
  filtros: FiltrosListarUsuarios = {}
): Promise<UsuarioLista[]> {

  const nome =
    String(filtros.nome ?? '').trim();

  const cpf =
    String(filtros.cpf ?? '')
      .replace(/\D/g, '');

  const celular =
    String(filtros.celular ?? '')
      .replace(/\D/g, '');

  const email =
    String(filtros.email ?? '')
      .trim()
      .toLowerCase();

  const colunasOrdenacao = {
    nome: 'p.nome',
    cpf: 'p.cpf',
    celular: 'p.celular',
    email: 'u.email'
  } as const;

  const ordenarPor =
    filtros.ordenarPor &&
    filtros.ordenarPor in
      colunasOrdenacao
      ? filtros.ordenarPor
      : 'nome';

  const direcao =
    filtros.direcao === 'desc'
      ? 'DESC'
      : 'ASC';

  const colunaOrdenacao =
    colunasOrdenacao[ordenarPor];

  const usuarios =
    await sequelize.query<UsuarioBaseRow>(
      `
        SELECT
          u.id::text,
          p.id::text AS pessoa_id,
          p.nome,
          p.nome_preferido,
          p.cpf,
          p.celular,
          u.email,
          u.status,

          COALESCE(
            ARRAY(
              SELECT pa.codigo
              FROM legio.usuario_perfil_global upg
              INNER JOIN legio.perfil_acesso pa
                ON pa.id = upg.perfil_id
              WHERE upg.usuario_id = u.id
                AND pa.escopo = 'GLOBAL'
              ORDER BY pa.codigo
            ),
            ARRAY[]::text[]
          ) AS perfis_globais,
          sac.unidade_id::text AS solicitacao_unidade_id,
          ul_sac.nome AS solicitacao_unidade_nome,
          sac.perfil_codigo AS solicitacao_perfil_codigo,
          sac.status AS solicitacao_status

        FROM legio.usuario u

        INNER JOIN legio.pessoa p
          ON p.id = u.pessoa_id
        LEFT JOIN legio.usuario_solicitacao_acesso sac ON sac.usuario_id = u.id
        LEFT JOIN legio.unidade_legionaria ul_sac ON ul_sac.id = sac.unidade_id

        WHERE
          u.status <> 'INATIVO'

          AND (:somentePendentes = FALSE OR sac.status = 'PENDENTE')

          AND
          (
            :nome = ''
            OR p.nome ILIKE
              '%' || :nome || '%'
          )

          AND
          (
            :cpf = ''
            OR regexp_replace(
                 COALESCE(p.cpf, ''),
                 '[^0-9]',
                 '',
                 'g'
               )
               LIKE
               '%' || :cpf || '%'
          )

          AND
          (
            :celular = ''
            OR regexp_replace(
                 COALESCE(
                   p.celular,
                   ''
                 ),
                 '[^0-9]',
                 '',
                 'g'
               )
               LIKE
               '%' || :celular || '%'
          )

          AND
          (
            :email = ''
            OR lower(u.email)
               LIKE
               '%' || :email || '%'
          )

        ORDER BY
          ${colunaOrdenacao}
          ${direcao},
          u.id
      `,
      {
        replacements: {
          somentePendentes: filtros.somentePendentes === true,
          nome,
          cpf,
          celular,
          email
        },
        type: QueryTypes.SELECT
      }
    );

  return usuarios.map(
    mapearUsuario
  );
}

export async function atualizar(
  usuarioId: string,
  input: AtualizarUsuarioInput
): Promise<UsuarioLista> {

  const {
    nome,
    email,
    status,
    perfilCodigo
  } = validarAtualizacao(input);

  const nomePreferido =
    normalizarTextoOpcional(
      input.nomePreferido
    );

  const cpf =
    normalizarTextoOpcional(
      input.cpf
    );

  const celular =
    normalizarTextoOpcional(
      input.celular
    );

  return sequelize.transaction(
    async (transaction) => {

      const atual =
        await buscarUsuario(
          usuarioId,
          transaction
        );

      const perfil =
        perfilCodigo
          ? await resolverPerfil(
              perfilCodigo,
              transaction
            )
          : null;

      await protegerUltimoOwner(
        atual,
        status,
        perfil?.codigo ?? '',
        transaction
      );

      const emailDuplicado =
        await sequelize.query<UsuarioExistenteRow>(
          `
            SELECT id::text
            FROM legio.usuario
            WHERE lower(email) =
                  lower(:email)
              AND id <> :usuarioId
            LIMIT 1
          `,
          {
            replacements: {
              email,
              usuarioId
            },
            type:
              QueryTypes.SELECT,
            transaction
          }
        );

      if (
        emailDuplicado.length > 0
      ) {
        throw new HttpError(
          409,
          'Já existe outro usuário cadastrado com este e-mail.'
        );
      }

      if (cpf) {
        const cpfDuplicado =
          await sequelize.query<PessoaExistenteRow>(
            `
              SELECT id::text
              FROM legio.pessoa

              WHERE
                regexp_replace(
                  COALESCE(cpf, ''),
                  '[^0-9]',
                  '',
                  'g'
                )
                =
                regexp_replace(
                  :cpf,
                  '[^0-9]',
                  '',
                  'g'
                )

                AND
                id <> :pessoaId

              LIMIT 1
            `,
            {
              replacements: {
                cpf,
                pessoaId:
                  atual.pessoa_id
              },
              type:
                QueryTypes.SELECT,
              transaction
            }
          );

        if (
          cpfDuplicado.length > 0
        ) {
          throw new HttpError(
            409,
            'Já existe outra pessoa cadastrada com este CPF.'
          );
        }
      }

      await sequelize.query(
        `
          UPDATE legio.pessoa

          SET
            nome = :nome,
            nome_preferido =
              :nomePreferido,
            email = :email,
            celular = :celular,
            cpf = :cpf

          WHERE id = :pessoaId
        `,
        {
          replacements: {
            nome,
            nomePreferido,
            email,
            celular,
            cpf,
            pessoaId:
              atual.pessoa_id
          },
          transaction
        }
      );

      await sequelize.query(
        `
          UPDATE legio.usuario

          SET
            email = :email,
            status = :status

          WHERE id = :usuarioId
        `,
        {
          replacements: {
            email,
            status,
            usuarioId
          },
          transaction
        }
      );

      /*
       * Altera somente o perfil GLOBAL.
       * Perfis vinculados a unidades permanecem
       * em usuario_unidade_perfil e não são tocados.
       */
      await sequelize.query(
        `
          DELETE FROM
            legio.usuario_perfil_global

          WHERE usuario_id =
                :usuarioId
        `,
        {
          replacements: {
            usuarioId
          },
          transaction
        }
      );

      /*
       * Perfil GLOBAL é opcional.
       *
       * Usuário recém-cadastrado pode permanecer sem
       * qualquer perfil global até a definição administrativa.
       */
      if (perfil) {
        await sequelize.query(
          `
            INSERT INTO
              legio.usuario_perfil_global
            (
              usuario_id,
              perfil_id
            )
            VALUES
            (
              :usuarioId,
              :perfilId
            )
          `,
          {
            replacements: {
              usuarioId,
              perfilId:
                perfil.id
            },
            transaction
          }
        );
      }

      if (
        status !== 'ATIVO'
      ) {
        await sequelize.query(
          `
            UPDATE
              legio.usuario_refresh_token

            SET revogado_em =
              CURRENT_TIMESTAMP

            WHERE usuario_id =
                  :usuarioId
              AND revogado_em
                  IS NULL
          `,
          {
            replacements: {
              usuarioId
            },
            transaction
          }
        );
      }

      await sequelize.query(
        `
          INSERT INTO
            legio.auditoria_evento
          (
            usuario_id,
            acao,
            entidade,
            entidade_id,
            dados_antes,
            dados_depois
          )
          VALUES
          (
            :usuarioId,
            'USUARIO_ATUALIZADO',
            'legio.usuario',
            :usuarioId,
            CAST(
              :dadosAntes AS jsonb
            ),
            CAST(
              :dadosDepois AS jsonb
            )
          )
        `,
        {
          replacements: {
            usuarioId,

            dadosAntes:
              JSON.stringify(
                mapearUsuario(
                  atual
                )
              ),

            dadosDepois:
              JSON.stringify({
                nome,
                nomePreferido,
                cpf,
                celular,
                email,
                status,
                perfisGlobais:
                  perfil
                    ? [perfil.codigo]
                    : []
              })
          },
          transaction
        }
      );

      const atualizado =
        await buscarUsuario(
          usuarioId,
          transaction
        );

      return mapearUsuario(
        atualizado
      );
    }
  );
}

export async function excluir(
  usuarioId: string
): Promise<void> {

  await sequelize.transaction(
    async (transaction) => {

      const atual =
        await buscarUsuario(
          usuarioId,
          transaction
        );

      await protegerUltimoOwner(
        atual,
        'INATIVO',
        atual.perfis_globais[0] ?? '',
        transaction
      );

      await sequelize.query(
        `
          UPDATE legio.usuario

          SET status = 'INATIVO'

          WHERE id = :usuarioId
        `,
        {
          replacements: {
            usuarioId
          },
          transaction
        }
      );

      await sequelize.query(
        `
          UPDATE
            legio.usuario_refresh_token

          SET revogado_em =
            CURRENT_TIMESTAMP

          WHERE usuario_id =
                :usuarioId
            AND revogado_em
                IS NULL
        `,
        {
          replacements: {
            usuarioId
          },
          transaction
        }
      );

      await sequelize.query(
        `
          INSERT INTO
            legio.auditoria_evento
          (
            usuario_id,
            acao,
            entidade,
            entidade_id,
            dados_antes,
            dados_depois
          )
          VALUES
          (
            :usuarioId,
            'USUARIO_INATIVADO',
            'legio.usuario',
            :usuarioId,
            CAST(
              :dadosAntes AS jsonb
            ),
            CAST(
              :dadosDepois AS jsonb
            )
          )
        `,
        {
          replacements: {
            usuarioId,

            dadosAntes:
              JSON.stringify(
                mapearUsuario(
                  atual
                )
              ),

            dadosDepois:
              JSON.stringify({
                status:
                  'INATIVO'
              })
          },
          transaction
        }
      );
    }
  );
}


/** CPF normalizado, com dígitos verificadores e rejeição a sequências repetidas. */
function validarCpfCadastro(valor: string): boolean {
  if (!/^\d{11}$/.test(valor) || /^(\d)\1{10}$/.test(valor)) return false;
  const digito = (tamanho: number) => {
    const soma = Array.from({ length: tamanho }, (_, i) =>
      Number(valor[i]) * (tamanho + 1 - i)
    ).reduce((a, b) => a + b, 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(9) === Number(valor[9]) && digito(10) === Number(valor[10]);
}

/** Retorna E.164; sem máscara e com prefixo internacional. */
function validarTelefoneCadastro(valor: unknown, brasil: boolean, obrigatorio: boolean, campo: string): string | null {
  const texto = String(valor ?? '').trim();
  if (!texto) {
    if (obrigatorio) throw new HttpError(400, `Informe ${campo}.`);
    return null;
  }
  const limpo = texto.replace(/[\s().-]/g, '');
  let e164 = limpo;
  if (brasil && /^\d{10,11}$/.test(limpo)) e164 = `+55${limpo}`;
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
    throw new HttpError(400, `${campo}: utilize código internacional +DD e número, sem máscara.`);
  }
  if (brasil && !/^\+55\d{10,11}$/.test(e164)) {
    throw new HttpError(400, `${campo}: informe um telefone brasileiro válido com DDD.`);
  }
  return e164;
}

/** Nome normalizado apenas para conferir a identidade declarada no cadastro.
 * Essa conferência NÃO substitui a aprovação administrativa da solicitação.
 */
function normalizarNomeVinculo(valor: unknown): string {
  return String(valor ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleUpperCase('pt-BR')
    .replace(/\s+/g, ' ').trim();
}

/**
 * Verifica a disponibilidade da PRIMEIRA conta de login.
 * Uma pessoa já cadastrada como oficial pode não ter legio.usuario.
 * Caso o CPF ainda não exista no cadastro da pessoa, seu e-mail pode
 * identificar uma candidatura de vínculo, validada novamente na criação.
 * Não devolve dados pessoais nem permite o acesso por esta consulta.
 */
export async function verificarCadastroExistente(
  input: { cpf?: unknown; email?: unknown },
  transaction?: Transaction
): Promise<{ disponivel: boolean }> {
  const email = normalizarEmail(input.email);
  const cpf = String(input.cpf ?? '').replace(/\D/g, '');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Informe um e-mail válido.');
  }
  if (cpf && !validarCpfCadastro(cpf)) {
    throw new HttpError(400, 'CPF inválido.');
  }

  const [resultado] = await sequelize.query<{ bloqueado: boolean }>(
    `SELECT (
      -- Um e-mail não pode ser utilizado por duas contas de login.
      EXISTS (
        SELECT 1 FROM legio.usuario u WHERE lower(trim(u.email)) = :email
      )
      -- O CPF não pode ser associado a um segundo usuário.
      OR (:cpf <> '' AND EXISTS (
        SELECT 1 FROM legio.usuario u
        JOIN legio.pessoa p ON p.id = u.pessoa_id
        WHERE regexp_replace(COALESCE(p.cpf, ''), '[^0-9]', '', 'g') = :cpf
      ))
      -- CPF já registrado em pessoa com outro e-mail: revisão manual.
      OR (:cpf <> '' AND EXISTS (
        SELECT 1 FROM legio.pessoa p
        WHERE regexp_replace(COALESCE(p.cpf, ''), '[^0-9]', '', 'g') = :cpf
          AND lower(trim(COALESCE(p.email, ''))) NOT IN ('', :email)
      ))
      -- E-mail no cadastro de pessoa pode ser reutilizado somente
      -- se a pessoa estiver sem CPF ou com o mesmo CPF informado.
      OR EXISTS (
        SELECT 1 FROM legio.pessoa p
        WHERE lower(trim(COALESCE(p.email, ''))) = :email
          AND :cpf <> ''
          AND regexp_replace(COALESCE(p.cpf, ''), '[^0-9]', '', 'g') NOT IN ('', :cpf)
      )
      -- Identidade ambígua: impedir associação automática.
      OR (SELECT COUNT(*) FROM legio.pessoa p
          WHERE lower(trim(COALESCE(p.email, ''))) = :email) > 1
      OR (:cpf <> '' AND (SELECT COUNT(*) FROM legio.pessoa p
          WHERE regexp_replace(COALESCE(p.cpf, ''), '[^0-9]', '', 'g') = :cpf) > 1)
    ) AS bloqueado`,
    { replacements: { cpf, email }, type: QueryTypes.SELECT, transaction }
  );
  return { disponivel: resultado?.bloqueado !== true };
}

export async function criar(
  input: CriarUsuarioInput
): Promise<UsuarioCriado> {

  const {
    nome,
    email,
    senha
  } = validarPayload(input);

  const nomePreferido =
    normalizarTextoOpcional(
      input.nomePreferido
    );

  const paisId = String(input.paisId ?? '').trim();
  if (!/^[1-9]\d*$/.test(paisId)) throw new HttpError(400, 'Selecione o país.');

  const cpfInformado = normalizarTextoOpcional(input.cpf);
  const cpf = cpfInformado ? cpfInformado.replace(/\D/g, '') : null;
  const paises = await sequelize.query<{ id: string; sigla: string | null }>(
    `SELECT id::text AS id, sigla FROM legio.pais WHERE id = CAST(:paisId AS integer) LIMIT 1`,
    { replacements: { paisId }, type: QueryTypes.SELECT }
  );
  const pais = paises[0];
  if (!pais) throw new HttpError(400, 'País não encontrado.');
  const brasil = String(pais.sigla ?? '').trim().toUpperCase() === 'BR';
  if (brasil && !cpf) throw new HttpError(400, 'CPF obrigatório para o Brasil.');
  if (cpf && !validarCpfCadastro(cpf)) throw new HttpError(400, 'CPF inválido.');

  // Um único número de contato, para qualquer país.
  // Nunca grava nem modifica pessoa.telefone neste fluxo.
  const celular = validarTelefoneCadastro(input.celular, brasil, true, 'o celular');

  // Município é obrigatório: o país da pessoa deriva de município -> UF -> país.
  // paisId é apenas a seleção da interface e nunca é persistido em legio.pessoa.
  const municipioId = String(input.municipioId ?? '').trim();
  const subdivisaoLocalId = String(input.subdivisaoLocalId ?? '').trim() || null;
  if (!/^[1-9]\d*$/.test(municipioId)) {
    throw new HttpError(400, 'Selecione um município/localidade.');
  }
  if (subdivisaoLocalId && !/^[1-9]\d*$/.test(subdivisaoLocalId)) {
    throw new HttpError(400, 'Região Administrativa inválida.');
  }
  const localidades = await sequelize.query<{ id: string; ufSigla: string | null }>(
    `SELECT m.id::text AS id, u.sigla AS "ufSigla"
     FROM legio.municipio m
     JOIN legio.uf u ON u.id = m.id_uf
     WHERE m.id = CAST(:municipioId AS integer)
       AND u.id_pais = CAST(:paisId AS integer) LIMIT 1`,
    { replacements: { municipioId, paisId }, type: QueryTypes.SELECT }
  );
  if (!localidades.length) {
    throw new HttpError(400, 'Município não pertence ao país selecionado.');
  }
  const municipioNoDF = brasil && String(localidades[0].ufSigla ?? '').toUpperCase() === 'DF';
  if (subdivisaoLocalId && !municipioNoDF) {
    throw new HttpError(400, 'Região Administrativa é permitida somente para o Distrito Federal.');
  }
  if (subdivisaoLocalId) {
    const subdivisoes = await sequelize.query<{ id: string }>(
      `SELECT id::text FROM legio.subdivisao_local
       WHERE id = CAST(:subdivisaoLocalId AS bigint)
         AND municipio_id = CAST(:municipioId AS integer)
         AND ativo = TRUE LIMIT 1`,
      { replacements: { subdivisaoLocalId, municipioId }, type: QueryTypes.SELECT }
    );
    if (!subdivisoes.length) {
      throw new HttpError(400, 'Região Administrativa não pertence ao município escolhido.');
    }
  }

  const unidadeSolicitadaId = String(input.unidadeSolicitadaId ?? '').trim();
  const perfilSolicitadoCodigo = String(input.perfilSolicitadoCodigo ?? '').trim().toUpperCase();
  if (!/^[1-9]\d*$/.test(unidadeSolicitadaId) ||
      !['MEMBRO', 'CONSULTA', 'OPERADOR', 'ADMIN_UNIDADE'].includes(perfilSolicitadoCodigo)) {
    throw new HttpError(400, 'Selecione a unidade e o perfil que deseja solicitar.');
  }

  // O novo usuário permanece PENDENTE_EMAIL e sem qualquer perfil.
  // Esta operação NÃO cria membro, NÃO altera pessoa já cadastrada
  // e NÃO concede automaticamente acesso a unidades.
  const senhaHash = await argon2.hash(
    senha,
    { type: argon2.argon2id }
  );

  return sequelize.transaction(
    async (transaction) => {

      // Revalidar no momento da gravação, mesmo que a verificação prévia tenha passado.
      const disponibilidade = await verificarCadastroExistente({ cpf, email }, transaction);
      if (!disponibilidade.disponivel) {
        throw new HttpError(409,
          'Cadastro já existente. O CPF ou e-mail informado já consta em nosso sistema. Entre em contato com o suporte: syslegiomariae@gmail.com.');
      }

      // Todas as verificações e gravações usam a mesma transação.
      const usuariosComEmail =
        await sequelize.query<UsuarioExistenteRow>(
          `
            SELECT id::text
            FROM legio.usuario
            WHERE lower(email) = lower(:email)
            LIMIT 1
          `,
          {
            replacements: { email },
            type: QueryTypes.SELECT,
            transaction
          }
        );

      if (usuariosComEmail.length > 0) {
        throw new HttpError(
          409,
          'Já existe um usuário cadastrado com este e-mail.'
        );
      }

      const [unidadeSolicitada] = await sequelize.query<{ tipo: string }>(
        `SELECT tu.codigo AS tipo FROM legio.unidade_legionaria ul
         JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
         WHERE ul.id = CAST(:unidadeId AS bigint)
           AND ul.ativo = TRUE AND ul.status_aprovacao = 'APROVADA' LIMIT 1`,
        { replacements: { unidadeId: unidadeSolicitadaId }, type: QueryTypes.SELECT, transaction }
      );
      if (!unidadeSolicitada || (perfilSolicitadoCodigo === 'MEMBRO' && unidadeSolicitada.tipo !== 'PRAESIDIUM')) {
        throw new HttpError(400, 'Unidade indisponível ou perfil incompatível. MEMBRO requer Praesidium.');
      }
      const [perfilSolicitado] = await sequelize.query<{ codigo: string }>(
        `SELECT codigo FROM legio.perfil_acesso
         WHERE codigo = :codigo AND escopo = 'UNIDADE' AND ativo = TRUE LIMIT 1`,
        { replacements: { codigo: perfilSolicitadoCodigo }, type: QueryTypes.SELECT, transaction }
      );
      if (!perfilSolicitado) throw new HttpError(400, 'Perfil solicitado indisponível.');

      type PessoaCadastroRow = {
        id: string;
        nome: string;
        nome_preferido: string | null;
        cpf?: string | null;
      };

      let pessoa: PessoaCadastroRow | undefined;
      let pessoaReutilizada = false;

      if (cpf) {
        const pessoasComCpf =
          await sequelize.query<PessoaCadastroRow>(
            `
              SELECT
                id::text,
                nome,
                nome_preferido
              FROM legio.pessoa
              WHERE regexp_replace(
                COALESCE(cpf, ''),
                '[^0-9]', '', 'g'
              ) = :cpf
              ORDER BY id
              LIMIT 2
              FOR UPDATE
            `,
            {
              replacements: { cpf },
              type: QueryTypes.SELECT,
              transaction
            }
          );

        // Dados legados eventualmente duplicados exigem correção manual.
        if (pessoasComCpf.length > 1) {
          throw new HttpError(
            409,
            'Há mais de uma pessoa com este CPF. Solicite a regularização do cadastro.'
          );
        }

        const pessoaExistente = pessoasComCpf[0];

        if (pessoaExistente) {
          // A pessoa pode ser legionária sem possuir conta de usuário.
          // Impedir segunda conta inclusive se a anterior estiver inativa.
          const usuariosDaPessoa =
            await sequelize.query<UsuarioExistenteRow>(
              `
                SELECT id::text
                FROM legio.usuario
                WHERE pessoa_id = :pessoaId
                LIMIT 1
              `,
              {
                replacements: {
                  pessoaId: pessoaExistente.id
                },
                type: QueryTypes.SELECT,
                transaction
              }
            );

          if (usuariosDaPessoa.length > 0) {
            throw new HttpError(
              409,
              'Este CPF já está vinculado a um usuário do sistema.'
            );
          }

          pessoa = pessoaExistente;
          pessoaReutilizada = true;
        }
      }

      if (!pessoa) {
        // Oficial ou legionário previamente cadastrado apenas pelo e-mail.
        // Somente vincular quando houver UMA pessoa, sem login, com nome
        // correspondente e CPF ausente (ou igual ao informado).
        const pessoasComEmail = await sequelize.query<PessoaCadastroRow>(
          `SELECT id::text, nome, nome_preferido, cpf
           FROM legio.pessoa
           WHERE lower(trim(COALESCE(email, ''))) = :email
           ORDER BY id LIMIT 2 FOR UPDATE`,
          { replacements: { email }, type: QueryTypes.SELECT, transaction }
        );
        if (pessoasComEmail.length > 1) {
          throw new HttpError(409,
            'Há mais de uma pessoa com esse e-mail. Solicite a regularização do cadastro.');
        }
        const candidata = pessoasComEmail[0];
        if (candidata) {
          const cpfExistente = String(candidata.cpf ?? '').replace(/\D/g, '');
          if (cpfExistente && cpfExistente !== (cpf ?? '')) {
            throw new HttpError(409,
              'O cadastro da pessoa possui CPF diferente. Solicite conferência administrativa.');
          }
          if (normalizarNomeVinculo(candidata.nome) !== normalizarNomeVinculo(nome)) {
            throw new HttpError(409,
              'Os dados da pessoa já cadastrada precisam ser conferidos pelo administrador.');
          }
          const usuariosDaPessoa = await sequelize.query<UsuarioExistenteRow>(
            `SELECT id::text FROM legio.usuario
             WHERE pessoa_id = CAST(:pessoaId AS bigint) LIMIT 1`,
            { replacements: { pessoaId: candidata.id }, type: QueryTypes.SELECT, transaction }
          );
          if (usuariosDaPessoa.length) {
            throw new HttpError(409, 'Esta pessoa já possui conta de usuário.');
          }
          // O CPF informado fica vinculado à pessoa existente; a conta ainda
          // depende da aprovação administrativa e não recebe permissões.
          if (!cpfExistente && cpf) {
            await sequelize.query(
              `UPDATE legio.pessoa SET cpf = :cpf
               WHERE id = CAST(:pessoaId AS bigint)
                 AND NULLIF(regexp_replace(COALESCE(cpf, ''), '[^0-9]', '', 'g'), '') IS NULL`,
              { replacements: { cpf, pessoaId: candidata.id }, transaction }
            );
          }
          pessoa = candidata;
          pessoaReutilizada = true;
        }
      }

      if (!pessoa) {
        // Pessoa nova: cria identidade civil somente se o CPF não
        // localizar registro anterior. Não cria legio.membro.
        const pessoasInseridas =
          await sequelize.query<PessoaCadastroRow>(
            `
              INSERT INTO legio.pessoa
                (
                  nome,
                  nome_preferido,
                  email,
                  celular,
                  id_municipio,
                  subdivisao_local_id,
                  cpf,
                  ativo
                )
              VALUES
                (
                  :nome,
                  :nomePreferido,
                  :email,
                  :celular,
                  CAST(:municipioId AS integer),
                  CAST(:subdivisaoLocalId AS bigint),
                  :cpf,
                  TRUE
                )
              RETURNING
                id::text,
                nome,
                nome_preferido
            `,
            {
              replacements: {
                nome,
                nomePreferido,
                email,
                celular,
                municipioId,
                subdivisaoLocalId,
                cpf
              },
              type: QueryTypes.SELECT,
              transaction
            }
          );

        pessoa = pessoasInseridas[0];

        if (!pessoa) {
          throw new HttpError(
            500,
            'Não foi possível cadastrar a pessoa.'
          );
        }
      }

      // Nova conta associada à pessoa existente ou recém-criada.
      const usuariosInseridos =
        await sequelize.query<{
          id: string;
          email: string;
          status: string;
        }>(
          `
            INSERT INTO legio.usuario
              (
                pessoa_id,
                email,
                senha_hash,
                status
              )
            VALUES
              (
                :pessoaId,
                :email,
                :senhaHash,
                :status
              )
            RETURNING
              id::text,
              email,
              status
          `,
          {
            replacements: {
              pessoaId: pessoa.id,
              email,
              senhaHash,
              status: STATUS_CADASTRO_INICIAL
            },
            type: QueryTypes.SELECT,
            transaction
          }
        );

      const usuario = usuariosInseridos[0];

      if (!usuario) {
        throw new HttpError(
          500,
          'Não foi possível criar o usuário.'
        );
      }

      await sequelize.query(
        `INSERT INTO legio.usuario_solicitacao_acesso
           (usuario_id, unidade_id, perfil_codigo, status)
         VALUES (CAST(:usuarioId AS bigint), CAST(:unidadeId AS bigint), :perfilCodigo, 'PENDENTE')`,
        { replacements: { usuarioId: usuario.id, unidadeId: unidadeSolicitadaId,
                          perfilCodigo: perfilSolicitadoCodigo }, transaction }
      );

      // Não inserir em membro, usuario_perfil_global ou
      // usuario_unidade_perfil. Acesso só após validação administrativa.
      await sequelize.query(
        `
          INSERT INTO legio.auditoria_evento
            (
              usuario_id,
              acao,
              entidade,
              entidade_id,
              dados_depois
            )
          VALUES
            (
              :usuarioId,
              'USUARIO_CRIADO_SEM_PERFIL',
              'legio.usuario',
              :entidadeId,
              CAST(:dadosDepois AS jsonb)
            )
        `,
        {
          replacements: {
            usuarioId: usuario.id,
            entidadeId: usuario.id,
            dadosDepois: JSON.stringify({
              email,
              pessoaId: pessoa.id,
              pessoaReutilizada,
              status: STATUS_CADASTRO_INICIAL,
              perfisGlobais: [],
              unidadeSolicitadaId,
              perfilSolicitadoCodigo
            })
          },
          transaction
        }
      );

      return {
        usuario: {
          id: usuario.id,
          email: usuario.email,
          status: usuario.status
        },
        pessoa: {
          id: pessoa.id,
          nome: pessoa.nome,
          nomePreferido: pessoa.nome_preferido
        },
        perfisGlobais: [],
        pessoaReutilizada
      };
    }
  );
}

/** Localidades públicas cadastradas para o país escolhido. */
export async function localidadesCadastro(paisIdValor: unknown) {
  const paisId = String(paisIdValor ?? '').trim();
  if (!/^[1-9]\d*$/.test(paisId)) throw new HttpError(400, 'País inválido.');
  return sequelize.query<{ id: string; nome: string; ufNome: string; ufSigla: string | null }>(
    `SELECT m.id::text AS id, m.nome, u.nome AS "ufNome", u.sigla AS "ufSigla"
     FROM legio.municipio m
     JOIN legio.uf u ON u.id = m.id_uf
     WHERE u.id_pais = CAST(:paisId AS integer)
     ORDER BY u.nome, m.nome`,
    { replacements: { paisId }, type: QueryTypes.SELECT }
  );
}

/** Subdivisões locais ativas pertencentes ao município informado. */
export async function subdivisoesCadastro(municipioIdValor: unknown) {
  const municipioId = String(municipioIdValor ?? '').trim();
  if (!/^[1-9]\d*$/.test(municipioId)) throw new HttpError(400, 'Município inválido.');
  return sequelize.query<{ id: string; nome: string; tipo: string | null }>(
    `SELECT sl.id::text AS id, sl.nome, sl.tipo
     FROM legio.subdivisao_local sl
     JOIN legio.municipio m ON m.id = sl.municipio_id
     JOIN legio.uf uf ON uf.id = m.id_uf
     JOIN legio.pais pais ON pais.id = uf.id_pais
     WHERE sl.municipio_id = CAST(:municipioId AS integer)
       AND sl.ativo = TRUE AND uf.sigla = 'DF' AND UPPER(pais.sigla) = 'BR'
     ORDER BY sl.nome`,
    { replacements: { municipioId }, type: QueryTypes.SELECT }
  );
}
