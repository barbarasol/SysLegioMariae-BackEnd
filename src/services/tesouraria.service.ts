import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

const S = 'legio';
type Perfil = 'CONSULTA'|'LANCAMENTO'|'GESTOR';
type Linha = Record<string, unknown>;

function id(v: unknown, rotulo = 'Identificador'): string {
  const s = String(v ?? '');
  if (!/^[1-9]\d*$/.test(s)) throw new HttpError(400, `${rotulo} inválido.`);
  return s;
}
function data(v: unknown, rotulo = 'Data'): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      Number.isNaN(Date.parse(`${v}T12:00:00Z`)) || new Date(`${v}T12:00:00Z`).toISOString().slice(0,10) !== v) {
    throw new HttpError(400, `${rotulo} inválida.`);
  }
  return v;
}
function texto(v: unknown, nome: string, max = 500): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max) throw new HttpError(400, `${nome} obrigatório ou muito longo.`);
  return v.trim();
}
function opcional(v: unknown, max=500): string | null { return typeof v === 'string' && v.trim() ? v.trim().slice(0,max) : null; }
function valor(v: unknown): string {
  const s = String(v ?? '');
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s) || Number(s) <= 0) throw new HttpError(400, 'Valor inválido (use ponto decimal).');
  return s;
}
function em<T>(v: unknown, validos: readonly T[], nome: string): T {
  if (!validos.includes(v as T)) throw new HttpError(400, `${nome} inválido.`);
  return v as T;
}
async function consultar<T extends object>(sql: string, replacements: Record<string,unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}
/** Perfil global consultado diretamente no banco; não confiar em papéis enviados pelo cliente. */
async function ehPlatformOwner(usuarioId: string, transaction?: Transaction): Promise<boolean> {
  const linhas = await consultar<{ permitido: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM legio.usuario u
      JOIN legio.usuario_perfil_global upg ON upg.usuario_id = u.id
      JOIN legio.perfil_acesso pa ON pa.id = upg.perfil_id
      WHERE u.id = CAST(:usuario AS bigint) AND u.status = 'ATIVO'
        AND pa.codigo = 'PLATFORM_OWNER' AND pa.escopo = 'GLOBAL'
        AND pa.ativo = TRUE
    ) AS permitido`, { usuario: id(usuarioId) }, transaction);
  return linhas[0]?.permitido === true;
}

async function autorizado(usuarioId: string, unidadeId: string, escrita = false, transaction?: Transaction): Promise<Perfil> {
  const usuario = id(usuarioId);
  const unidade = id(unidadeId);
  if (await ehPlatformOwner(usuario, transaction)) {
    // PLATFORM_OWNER é gestor financeiro global, somente para unidades existentes e ativas.
    const existente = await consultar<{ id: string }>(`
      SELECT id::text AS id FROM ${S}.unidade_legionaria
      WHERE id = :unidade AND ativo = TRUE LIMIT 1`, { unidade }, transaction);
    if (!existente.length) throw new HttpError(404, 'Unidade não encontrada ou inativa.');
    return 'GESTOR';
  }
  const linhas = await consultar<{perfil: Perfil}>(`
    SELECT perfil FROM ${S}.tesouraria_permissao_unidade
    WHERE usuario_id = :usuario AND unidade_id = :unidade AND ativo = TRUE
      AND revogado_em IS NULL LIMIT 1`, {usuario, unidade}, transaction);
  const perfil = linhas[0]?.perfil;
  if (!perfil || (escrita && perfil === 'CONSULTA')) {
    throw new HttpError(403, 'Você não possui permissão financeira para esta unidade.');
  }
  return perfil;
}

export async function minhasUnidades(usuarioId: string) {
  const usuario = id(usuarioId);
  if (await ehPlatformOwner(usuario)) {
    return consultar<{id:string; nome:string; perfil:Perfil; tipo:string}>(`
      SELECT u.id::text AS id, u.nome, 'GESTOR'::text AS perfil, t.codigo AS tipo
      FROM ${S}.unidade_legionaria u
      JOIN ${S}.tipo_unidade t ON t.id = u.tipo_unidade_id
      WHERE u.ativo = TRUE
      ORDER BY u.nome`);
  }
  return consultar<{id:string; nome:string; perfil:Perfil; tipo:string}>(`
    SELECT u.id::text AS id, u.nome, p.perfil, t.codigo AS tipo
    FROM ${S}.tesouraria_permissao_unidade p
    JOIN ${S}.unidade_legionaria u ON u.id = p.unidade_id
    JOIN ${S}.tipo_unidade t ON t.id = u.tipo_unidade_id
    WHERE p.usuario_id = :usuario AND p.ativo = TRUE AND p.revogado_em IS NULL
      AND u.ativo = TRUE
    ORDER BY u.nome`, {usuario});
}
/** Campos geográficos da unidade relacionados à própria sede, não à hierarquia. */
interface UnidadeRelacionadaCatalogo {
  id: string;
  nome: string;
  tipoUnidade: string | null;
  municipioNome: string | null;
  subdivisaoNome: string | null;
  subdivisaoCodigo: string | null;
  ufSigla: string | null;
}

/** Rotulo integral, com identificação clara de dados ausentes. */
function descricaoUnidadeRelacionada(unidade: UnidadeRelacionadaCatalogo): string {
  const nome = unidade.nome?.trim() || 'UNIDADE SEM NOME';
  const tipo = unidade.tipoUnidade?.trim() || '';
  const jaPossuiTipo = tipo !== '' && (
    nome.toLocaleUpperCase('pt-BR') === tipo.toLocaleUpperCase('pt-BR') ||
    nome.toLocaleUpperCase('pt-BR').startsWith(`${tipo.toLocaleUpperCase('pt-BR')} `)
  );
  const titulo = tipo && !jaPossuiTipo ? `${tipo} ${nome}` : nome;
  const municipio = unidade.municipioNome?.trim() || 'MUNICÍPIO NÃO INFORMADO';
  const uf = unidade.ufSigla?.trim() || 'UF NÃO INFORMADA';
  const codigo = unidade.subdivisaoCodigo?.trim() || '';
  const nomeSubdivisao = unidade.subdivisaoNome?.trim() || '';

  let subdivisao: string;
  if (!nomeSubdivisao) {
    subdivisao = uf.toUpperCase() === 'DF' ? 'RA NÃO INFORMADA' : 'SUBDIVISÃO NÃO INFORMADA';
  } else if (uf.toUpperCase() === 'DF') {
    // O codigo pode ser RA-XIII, RA XIII, XIII ou 13. Nao duplicar prefixo.
    if (/^RA(?:[-\s]|$)/i.test(nomeSubdivisao)) {
      subdivisao = nomeSubdivisao;
    } else if (codigo) {
      const prefixo = /^RA(?:[-\s]|$)/i.test(codigo) ? codigo : `RA-${codigo}`;
      subdivisao = `${prefixo} ${nomeSubdivisao}`;
    } else {
      subdivisao = `RA ${nomeSubdivisao}`;
    }
  } else {
    subdivisao = codigo && !nomeSubdivisao.toUpperCase().startsWith(codigo.toUpperCase())
      ? `${codigo} ${nomeSubdivisao}`
      : nomeSubdivisao;
  }

  return `${titulo} - ${municipio} - ${subdivisao} - ${uf}`;
}

/** Mantém o catálogo completo para clientes antigos; a nova tela usa consulta sem unidades. */
export async function catalogos(usuarioId:string, unidadeId:string, incluirUnidades = true) {
  await autorizado(usuarioId,unidadeId);
  const [contas,categorias,contrapartes,unidadesBrutas] = await Promise.all([
    consultar(`SELECT id::text AS id,nome,tipo,saldo_inicial AS "saldoInicial" FROM ${S}.tesouraria_conta WHERE unidade_id=:u AND ativo=TRUE ORDER BY nome`,{u:unidadeId}),
    consultar(`SELECT id::text AS id,nome,tipo,grupo FROM ${S}.tesouraria_categoria WHERE ativo=TRUE AND (unidade_id IS NULL OR unidade_id=:u) ORDER BY tipo,ordem,nome`,{u:unidadeId}),
    consultar(`SELECT c.id::text AS id,c.tipo,COALESCE(u.nome,c.nome_externo) AS nome FROM ${S}.tesouraria_contraparte c LEFT JOIN ${S}.unidade_legionaria u ON u.id=c.unidade_relacionada_id WHERE c.unidade_id=:u AND c.ativo=TRUE
      AND NOT EXISTS (SELECT 1 FROM ${S}.tesouraria_fornecedor f
                      WHERE f.contraparte_id=c.id AND f.unidade_id=c.unidade_id)
      ORDER BY nome`,{u:unidadeId}),
    // A unidade selecionada continua sendo o ID. O nome completo e montado
    // a partir do municipio e subdivisao DA SEDE da propria unidade.
    // Se a sede usa exatamente o endereco da igreja e nao tem subdivisao
    // propria, utiliza a subdivisao da igreja vinculada (dados legados).
    // Se a unidade tem endereco proprio distinto, NAO atribuir a RA da igreja.
    incluirUnidades ? consultar<UnidadeRelacionadaCatalogo>(`
      SELECT
        ul.id::text AS id,
        ul.nome,
        tu.nome AS "tipoUnidade",
        m.nome AS "municipioNome",
        sl.nome AS "subdivisaoNome",
        sl.codigo AS "subdivisaoCodigo",
        uf.sigla AS "ufSigla"
      FROM ${S}.unidade_legionaria ul
      LEFT JOIN ${S}.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
      LEFT JOIN ${S}.igreja i ON i.id = ul.igreja_id
      LEFT JOIN ${S}.municipio m ON m.id = ul.municipio_id
      LEFT JOIN ${S}.uf uf ON uf.id = m.id_uf
      LEFT JOIN ${S}.subdivisao_local sl ON sl.id = COALESCE(
        ul.subdivisao_local_id,
        CASE
          WHEN i.id_municipio = ul.municipio_id
            AND i.subdivisao_local_id IS NOT NULL
            AND (
              (
                ul.cep IS NULL AND ul.logradouro IS NULL
                AND ul.numero_logradouro IS NULL
                AND ul.complemento IS NULL AND ul.bairro IS NULL
              )
              OR (
                ul.cep IS NOT DISTINCT FROM i.codigo_postal
                AND ul.logradouro IS NOT DISTINCT FROM i.logradouro
                AND ul.numero_logradouro IS NOT DISTINCT FROM i.numero_logradouro
                AND ul.complemento IS NOT DISTINCT FROM i.complemento
                AND ul.bairro IS NOT DISTINCT FROM i.bairro
              )
            )
          THEN i.subdivisao_local_id
          ELSE NULL
        END
      ) AND sl.municipio_id = ul.municipio_id
      WHERE ul.ativo = TRUE AND ul.status_aprovacao = 'APROVADA'
      ORDER BY ul.nome, m.nome, sl.nome, ul.id
      LIMIT 100000`) : Promise.resolve([] as UnidadeRelacionadaCatalogo[])
  ]);

  const unidades = unidadesBrutas.map(unidade => {
    const descricao = descricaoUnidadeRelacionada(unidade);
    return {
      id: unidade.id,
      // nome como rotulo completo preserva compatibilidade com formularios
      // que ainda usam {{u.nome}}; nomeOriginal guarda o nome sem composicao.
      nome: descricao,
      nomeOriginal: unidade.nome,
      descricao,
      tipoUnidade: unidade.tipoUnidade,
      municipioNome: unidade.municipioNome,
      subdivisaoNome: unidade.subdivisaoNome,
      subdivisaoCodigo: unidade.subdivisaoCodigo,
      ufSigla: unidade.ufSigla
    };
  });

  return { contas,categorias,contrapartes,unidades };
}
/**
 * Busca por nome (inclusive sem acentos) para escolher a unidade relacionada.
 * Não concede acesso financeiro à unidade encontrada: valida a autorização
 * financeira apenas da unidade da Tesouraria selecionada na tela.
 * O identificador enviado no lançamento continua sendo o id de unidade_legionaria.
 */
export async function pesquisarUnidadesRelacionadas(
  usuarioId: string,
  unidadeId: string,
  nomePesquisado: string
) {
  const unidade = id(unidadeId, 'Unidade da Tesouraria');
  await autorizado(usuarioId, unidade);

  const nome = texto(nomePesquisado, 'Nome da unidade', 200);
  // A entrada e a coluna do PostgreSQL devem seguir a mesma normalização.
  // Ex.: "MAE DO BOM CONSELHO" encontra "MÃE DO BOM CONSELHO".
  const nomeNormalizado = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  if (nomeNormalizado.length < 2) {
    throw new HttpError(400, 'Informe pelo menos 2 caracteres do nome da unidade.');
  }

  const unidades = await consultar<UnidadeRelacionadaCatalogo>(`
    SELECT
      ul.id::text AS id,
      ul.nome,
      tu.codigo AS "tipoUnidade",
      m.nome AS "municipioNome",
      sl.nome AS "subdivisaoNome",
      sl.codigo AS "subdivisaoCodigo",
      uf.sigla AS "ufSigla"
    FROM ${S}.unidade_legionaria ul
    LEFT JOIN ${S}.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
    LEFT JOIN ${S}.igreja i ON i.id = ul.igreja_id
    LEFT JOIN ${S}.municipio m ON m.id = ul.municipio_id
    LEFT JOIN ${S}.uf uf ON uf.id = m.id_uf
    LEFT JOIN ${S}.subdivisao_local sl ON sl.id = COALESCE(
      ul.subdivisao_local_id,
      CASE
        WHEN i.id_municipio = ul.municipio_id
          AND i.subdivisao_local_id IS NOT NULL
          AND (
            (
              ul.cep IS NULL AND ul.logradouro IS NULL
              AND ul.numero_logradouro IS NULL
              AND ul.complemento IS NULL AND ul.bairro IS NULL
            ) OR (
              ul.cep IS NOT DISTINCT FROM i.codigo_postal
              AND ul.logradouro IS NOT DISTINCT FROM i.logradouro
              AND ul.numero_logradouro IS NOT DISTINCT FROM i.numero_logradouro
              AND ul.complemento IS NOT DISTINCT FROM i.complemento
              AND ul.bairro IS NOT DISTINCT FROM i.bairro
            )
          )
        THEN i.subdivisao_local_id
        ELSE NULL
      END
    ) AND sl.municipio_id = ul.municipio_id
    CROSS JOIN LATERAL (
      SELECT
        BTRIM(REGEXP_REPLACE(
          TRANSLATE(
            LOWER(TRANSLATE(COALESCE(ul.nome, ''),
              'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC')),
            'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'
          ), '[^a-z0-9]+', ' ', 'g'
        )) AS nome_busca,
        BTRIM(REGEXP_REPLACE(
          TRANSLATE(
            LOWER(TRANSLATE(CONCAT_WS(' ',
              ul.nome_reduzido,
              CONCAT_WS(' ', tu.nome, ul.nome),
              CONCAT_WS(' ', tu.codigo, ul.nome)
            ), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC')),
            'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'
          ), '[^a-z0-9]+', ' ', 'g'
        )) AS nomes_alternativos_busca
    ) busca
    WHERE ul.ativo IS TRUE
      AND (
        POSITION(:nome IN busca.nome_busca) > 0
        OR POSITION(:nome IN busca.nomes_alternativos_busca) > 0
      )
    ORDER BY
      CASE
        WHEN busca.nome_busca = :nome THEN 0
        WHEN busca.nome_busca LIKE :prefixo THEN 1
        WHEN POSITION(:nome IN busca.nome_busca) > 0 THEN 2
        ELSE 3
      END,
      ul.nome, m.nome, sl.nome, ul.id
    LIMIT 60`, {
      nome: nomeNormalizado,
      prefixo: `${nomeNormalizado}%`
    });

  return unidades.map(item => ({
    ...item,
    descricao: descricaoUnidadeRelacionada(item)
  }));
}

/** Base historica: uma unica implantacao por unidade, validada no servidor. */
export async function saldoImplantacao(usuarioId: string, unidadeId: string) {
  const unidade = id(unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade);
  const [linhas] = await Promise.all([
    consultar<{ id: string; dataReferencia: string; saldoAnterior: string; observacao: string|null }>(`
      SELECT id::text AS id, to_char(data_referencia,'YYYY-MM-DD') AS "dataReferencia",
             saldo_anterior::text AS "saldoAnterior", observacao
      FROM ${S}.tesouraria_saldo_implantacao WHERE unidade_id=:u`, {u:unidade})
  ]);
  const [contas, reunioes] = await Promise.all([
    consultar<{saldo: string}>(`SELECT COALESCE(SUM(saldo_inicial),0)::text AS saldo
      FROM ${S}.tesouraria_conta WHERE unidade_id=:u`, {u:unidade}),
    consultar<{primeiraData: string|null; fechadas: string}>(`
      SELECT to_char(MIN(data_reuniao),'YYYY-MM-DD') AS "primeiraData",
             COUNT(*) FILTER (WHERE status='FECHADA')::text AS fechadas
      FROM ${S}.tesouraria_reuniao WHERE unidade_id=:u`, {u:unidade})
  ]);
  return { registro: linhas[0] ?? null,
    saldoInicialContas: contas[0]?.saldo ?? '0',
    primeiraDataReuniao: reunioes[0]?.primeiraData ?? null,
    possuiReuniaoFechada: Number(reunioes[0]?.fechadas ?? '0') > 0 };
}

export async function criarSaldoImplantacao(usuarioId: string, body: Linha) {
  const unidade = id(body.unidadeId,'Unidade');
  if ((await autorizado(usuarioId, unidade)) !== 'GESTOR')
    throw new HttpError(403,'Somente o gestor pode informar o saldo inicial.');
  const dia = data(body.dataReferencia,'Data da reunião anterior');
  const saldo = String(body.saldoAnterior ?? '');
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(saldo))
    throw new HttpError(400,'Saldo anterior inválido. Informe um valor positivo ou zero.');
  return sequelize.transaction(async transaction => {
    await consultar(`SELECT pg_advisory_xact_lock(59321,CAST(:u AS integer)) AS bloqueio`,{u:unidade},transaction);
    const existente = await consultar<{id:string}>(`
      SELECT id::text AS id FROM ${S}.tesouraria_saldo_implantacao WHERE unidade_id=:u`,{u:unidade},transaction);
    if (existente.length) throw new HttpError(409,'O saldo de partida já foi informado para esta unidade.');
    const base = await consultar<{saldo:string}>(`
      SELECT COALESCE(SUM(saldo_inicial),0)::text AS saldo
      FROM ${S}.tesouraria_conta WHERE unidade_id=:u`,{u:unidade},transaction);
    if (Number(base[0]?.saldo??0)!==0)
      throw new HttpError(409,'Já existe saldo inicial nas contas desta unidade. Não é possível duplicar o saldo de partida.');
    const limites=await consultar<{primeira:string|null;fechadas:string}>(`
      SELECT to_char(MIN(data_reuniao),'YYYY-MM-DD') AS primeira,
             COUNT(*) FILTER (WHERE status='FECHADA')::text AS fechadas
      FROM ${S}.tesouraria_reuniao WHERE unidade_id=:u`,{u:unidade},transaction);
    if(Number(limites[0]?.fechadas??0)>0)
      throw new HttpError(409,'Não é possível definir o saldo inicial após fechar uma reunião.');
    if(limites[0]?.primeira && dia >= limites[0].primeira!)
      throw new HttpError(400,'A data da última reunião anterior deve ser menor que a primeira reunião cadastrada.');
    const rows=await consultar<{id:string}>(`
      INSERT INTO ${S}.tesouraria_saldo_implantacao
        (unidade_id,data_referencia,saldo_anterior,observacao,usuario_cadastro_id)
      VALUES (:u,:dia,:saldo,:obs,:usuario) RETURNING id::text AS id`,
      {u:unidade,dia,saldo,obs:opcional(body.observacao,2000),usuario:id(usuarioId)},transaction);
    return rows[0];
  });
}

/** Lista todo o histórico sem exigir competência. O mês decorre da data da reunião. */
export async function listarReunioes(usuarioId: string, unidadeId: string) {
  await autorizado(usuarioId, unidadeId);
  return consultar(`SELECT r.reuniao_id::text AS id, r.data_reuniao AS "dataReuniao", r.competencia,
    r.status, r.saldo_inicial AS "saldoInicial", r.total_receitas AS "totalReceitas",
    r.total_despesas AS "totalDespesas", r.saldo_final AS "saldoFinal",
    r.quantidade_lancamentos AS "quantidadeLancamentos"
    FROM ${S}.tesouraria_vw_saldo_reuniao r
    WHERE r.unidade_id = :u
    ORDER BY r.data_reuniao DESC, r.reuniao_id DESC
    LIMIT 500`, {u: id(unidadeId)});
}
export async function lancamentos(usuarioId:string,unidadeId:string,reuniaoId:string) {
  await autorizado(usuarioId,unidadeId);
  return consultar(`SELECT l.id::text AS id,l.reuniao_id::text AS "reuniaoId",l.data_lancamento AS data,
    l.tipo,l.valor,l.finalidade,l.situacao,l.forma_pagamento AS "formaPagamento",
    l.conta_id::text AS "contaId",
    l.categoria_id::text AS "categoriaId",
    l.contraparte_id::text AS "contraparteId",
    l.observacao,
    cat.nome AS categoria,
    CASE
      WHEN u.id IS NULL THEN cp.nome_externo
      WHEN NULLIF(BTRIM(tu.codigo), '') IS NULL THEN u.nome
      WHEN UPPER(BTRIM(u.nome)) = UPPER(BTRIM(tu.codigo))
        OR UPPER(BTRIM(u.nome)) LIKE UPPER(BTRIM(tu.codigo)) || ' %'
        THEN u.nome
      ELSE CONCAT(BTRIM(tu.codigo), ' ', BTRIM(u.nome))
    END AS contraparte,
    c.nome AS conta
    FROM ${S}.tesouraria_lancamento l
    JOIN ${S}.tesouraria_categoria cat ON cat.id=l.categoria_id
    JOIN ${S}.tesouraria_contraparte cp ON cp.id=l.contraparte_id
    LEFT JOIN ${S}.unidade_legionaria u ON u.id=cp.unidade_relacionada_id
    LEFT JOIN ${S}.tipo_unidade tu ON tu.id=u.tipo_unidade_id
    JOIN ${S}.tesouraria_conta c ON c.id=l.conta_id
    WHERE l.unidade_id=:u AND l.reuniao_id=:r
    ORDER BY l.id ASC LIMIT 1000`,{u:unidadeId,r:id(reuniaoId)});
}
export async function criarReuniao(usuarioId:string, body: Linha) {
  const unidadeId=id(body.unidadeId,'Unidade'); await autorizado(usuarioId,unidadeId,true);
  const dia=data(body.dataReuniao); const competencia=`${dia.slice(0,7)}-01`;
  return sequelize.transaction(async transaction => {
    const result=await consultar<{id:string}>(`
      INSERT INTO ${S}.tesouraria_reuniao (unidade_id,data_reuniao,competencia,observacao,criado_por_usuario_id)
      VALUES (:u,:dia,:mes,:obs,:usuario) RETURNING id::text AS id`,
      {u:unidadeId,dia,mes:competencia,obs:opcional(body.observacao,2000),usuario:id(usuarioId)},transaction);
    return result[0];
  });
}
export async function criarConta(usuarioId:string, body:Linha) {
  const unidadeId=id(body.unidadeId,'Unidade');
  if ((await autorizado(usuarioId,unidadeId)) !== 'GESTOR')
    throw new HttpError(403,'Somente o gestor pode cadastrar contas.');

  const nome = texto(body.nome,'Nome',140);
  const tipo=em(body.tipo,['CAIXA','BANCO','APLICACAO','OUTRA'] as const,'Tipo da conta');
  const dataInicial=data(body.dataSaldoInicial,'Data-base');
  const saldo=String(body.saldoInicial??'0');
  if(!/^\d{1,13}(\.\d{1,2})?$/.test(saldo))
    throw new HttpError(400,'Saldo inicial inválido. Utilize valor não negativo com ponto decimal.');

  // O saldo da reunião anterior deve ser lançado na implantação, não novamente na conta.
  // O trigger do PostgreSQL já protege isso; a pré-validação evita um erro 500 sem explicação.
  if (Number(saldo) !== 0) {
    const [historico, implantacao] = await Promise.all([
      consultar<{existe:boolean}>(`
        SELECT EXISTS(SELECT 1 FROM ${S}.tesouraria_reuniao WHERE unidade_id=:u) AS existe`,{u:unidadeId}),
      consultar<{existe:boolean}>(`
        SELECT EXISTS(SELECT 1 FROM ${S}.tesouraria_saldo_implantacao WHERE unidade_id=:u) AS existe`,{u:unidadeId})
    ]);
    if (historico[0]?.existe || implantacao[0]?.existe) {
      throw new HttpError(409,
        'A unidade já tem reunião cadastrada ou saldo anterior informado. Cadastre esta conta com saldo inicial R$ 0,00. Para transportar o saldo da reunião anterior, use a opção Informar saldo anterior.');
    }
  }

  // O PostgreSQL mantém a validação final de integridade e concorrência.
  const rows=await consultar<{id:string}>(`
    INSERT INTO ${S}.tesouraria_conta
      (unidade_id,nome,tipo,banco_nome,agencia,conta_numero,data_saldo_inicial,saldo_inicial)
    VALUES (:u,:nome,:tipo,:banco,:agencia,:numero,:dia,:saldo)
    RETURNING id::text AS id`,
    {u:unidadeId,nome,tipo,banco:opcional(body.bancoNome,140),
      agencia:opcional(body.agencia,30),numero:opcional(body.contaNumero,40),dia:dataInicial,saldo});
  return rows[0];
}
export async function criarLancamento(usuarioId:string, body:Linha) {
  const unidadeId=id(body.unidadeId,'Unidade'); await autorizado(usuarioId,unidadeId,true);
  const reuniaoId=id(body.reuniaoId,'Reunião'); const contaId=id(body.contaId,'Conta');
  const categoriaId=id(body.categoriaId,'Categoria'); const dia=data(body.dataLancamento);
  const tipo=em(body.tipo,['RECEITA','DESPESA'] as const,'Tipo de lançamento');
  const forma = body.formaPagamento ? em(body.formaPagamento,['PIX','DINHEIRO','TRANSFERENCIA','BOLETO','CARTAO','CHEQUE','OUTRA'] as const,'Forma') : null;
  return sequelize.transaction(async transaction=> {
    // Data do movimento pode ser historica. A competencia contabil da reuniao e definida pela data da reuniao.
    // Validar antes de cadastrar uma contraparte, evitando resíduos e erros SQL pouco claros.
    // FOR UPDATE coordena a validação com um eventual fechamento da reunião.
    const reunioes = await consultar<{ dataReuniao: string; status: string }>(`
      SELECT to_char(data_reuniao, 'YYYY-MM-DD') AS "dataReuniao", status
      FROM ${S}.tesouraria_reuniao
      WHERE id = :reuniao AND unidade_id = :u
      FOR UPDATE`, { reuniao: reuniaoId, u: unidadeId }, transaction);
    const reuniao = reunioes[0];
    if (!reuniao) throw new HttpError(404, 'Reunião não encontrada nesta unidade.');
    if (reuniao.status !== 'ABERTA') throw new HttpError(409, 'Esta reunião está fechada e não aceita lançamentos.');
    if (dia > reuniao.dataReuniao) {
      throw new HttpError(400, `A data do lançamento não pode ultrapassar a data da reunião (${reuniao.dataReuniao}). Registre a movimentação na reunião seguinte.`);
    }
    // Validacoes funcionais antes de executar INSERTs, com mensagens claras ao cliente.
    const contas = await consultar<{ id: string }>(`
      SELECT id::text AS id FROM ${S}.tesouraria_conta
      WHERE id = :conta AND unidade_id = :u AND ativo = TRUE
      LIMIT 1`, {conta: contaId, u: unidadeId}, transaction);
    if (!contas.length) {
      throw new HttpError(400, 'A conta selecionada não pertence à unidade ou está inativa.');
    }

    const categorias = await consultar<{ id: string }>(`
      SELECT id::text AS id FROM ${S}.tesouraria_categoria
      WHERE id = :categoria AND tipo = :tipo AND ativo = TRUE
        AND (unidade_id IS NULL OR unidade_id = :u)
      LIMIT 1`, {categoria: categoriaId, tipo, u: unidadeId}, transaction);
    if (!categorias.length) {
      throw new HttpError(400, 'A categoria selecionada é inválida, inativa ou não corresponde ao tipo RECEITA/DESPESA.');
    }

    let contraparteId: string;

    if (body.contraparteId) {
      contraparteId = id(body.contraparteId, 'Fonte');
      const existentes = await consultar<{ id: string }>(`
        SELECT id::text AS id FROM ${S}.tesouraria_contraparte
        WHERE id = :contraparte AND unidade_id = :u AND ativo = TRUE
        LIMIT 1`, { contraparte: contraparteId, u: unidadeId }, transaction);
      if (!existentes.length) {
        throw new HttpError(400, 'A fonte pagadora/recebedora não pertence à unidade ou está inativa.');
      }

    } else if (body.unidadeRelacionadaId) {
      const relacionada = id(body.unidadeRelacionadaId, 'Unidade relacionada');

      const unidadesRelacionadas = await consultar<{ id: string }>(`
        SELECT id::text AS id FROM ${S}.unidade_legionaria
        WHERE id = :relacionada AND ativo = TRUE LIMIT 1`,
        { relacionada }, transaction);
      if (!unidadesRelacionadas.length) {
        throw new HttpError(400, 'A unidade relacionada não existe ou está inativa.');
      }

      // O cadastro de uma contraparte UNIDADE é compartilhado por vários
      // lançamentos. Serializar a operação por unidade proprietária evita que
      // duas inclusões simultâneas tentem criar o mesmo vínculo.
      await consultar(`
        SELECT pg_advisory_xact_lock(59324, CAST(:u AS integer)) AS bloqueio`,
        { u: unidadeId }, transaction);

      const jaCadastradas = await consultar<{ id: string; ativo: boolean }>(`
        SELECT id::text AS id, ativo
          FROM ${S}.tesouraria_contraparte
         WHERE unidade_id = :u
           AND unidade_relacionada_id = :relacionada
           AND tipo = 'UNIDADE'
         ORDER BY id
         LIMIT 1
         FOR UPDATE`,
        { u: unidadeId, relacionada }, transaction);

      if (jaCadastradas.length) {
        contraparteId = jaCadastradas[0].id;
        if (!jaCadastradas[0].ativo) {
          await consultar(`
            UPDATE ${S}.tesouraria_contraparte
               SET ativo = TRUE, updated_at = now()
             WHERE id = :contraparte AND unidade_id = :u
             RETURNING id`,
            { contraparte: contraparteId, u: unidadeId }, transaction);
        }
      } else {
        const criadas = await consultar<{ id: string }>(`
          INSERT INTO ${S}.tesouraria_contraparte
            (unidade_id, tipo, unidade_relacionada_id, nome_externo)
          VALUES (:u, 'UNIDADE', :relacionada, NULL)
          RETURNING id::text AS id`,
          { u: unidadeId, relacionada }, transaction);
        if (!criadas.length) {
          throw new HttpError(500, 'Não foi possível identificar a unidade pagadora/recebedora.');
        }
        contraparteId = criadas[0].id;
      }

    } else {
      const nome = texto(body.nomeExterno, 'Fonte externa', 200);
      const criadas = await consultar<{ id: string }>(`
        INSERT INTO ${S}.tesouraria_contraparte
          (unidade_id, tipo, unidade_relacionada_id, nome_externo)
        VALUES (:u, 'EXTERNA', NULL, :nome)
        RETURNING id::text AS id`,
        { u: unidadeId, nome }, transaction);
      if (!criadas.length) {
        throw new HttpError(500, 'Não foi possível criar a fonte pagadora/recebedora.');
      }
      contraparteId = criadas[0].id;
    }
    const rows=await consultar<{id:string}>(`
      INSERT INTO ${S}.tesouraria_lancamento
      (unidade_id,reuniao_id,conta_id,competencia,data_lancamento,tipo,categoria_id,contraparte_id,valor,finalidade,
       forma_pagamento,situacao,observacao,criado_por_usuario_id)
      VALUES (:u,:reuniao,:conta,:mes,:dia,:tipo,:categoria,:contraparte,:valor,:finalidade,:forma,'CONFIRMADO',:obs,:usuario)
      RETURNING id::text AS id`,{
        u:unidadeId,reuniao:reuniaoId,conta:contaId,mes:`${reuniao.dataReuniao.slice(0,7)}-01`,dia,tipo,categoria:categoriaId,
        contraparte:contraparteId,valor:valor(body.valor),finalidade:texto(body.finalidade,'Finalidade',3000),forma,
        obs:opcional(body.observacao,3000),usuario:id(usuarioId)
      },transaction);
    return rows[0];
  });
}
/**
 * Atualiza somente os campos financeiros editaveis. Unidade, reuniao,
 * competencia, contraparte e situacao continuam vinculadas ao registro original.
 * A view de saldos soma os lancamentos CONFIRMADO diretamente, sem ajuste manual.
 */
export async function atualizarLancamento(usuarioId: string, lancamentoId: string, body: Linha) {
  const unidade = id(body.unidadeId, 'Unidade');
  const reuniao = id(body.reuniaoId, 'Reunião');
  const lancamento = id(lancamentoId, 'Lançamento');
  const usuario = id(usuarioId, 'Usuário');
  await autorizado(usuario, unidade, true);

  const conta = id(body.contaId, 'Conta');
  const categoria = id(body.categoriaId, 'Categoria');
  const dia = data(body.dataLancamento, 'Data do lançamento');
  const tipo = em(body.tipo, ['RECEITA','DESPESA'] as const, 'Tipo do lançamento');
  const quantia = valor(body.valor);
  const finalidade = texto(body.finalidade, 'Finalidade', 3000);
  const forma = body.formaPagamento
    ? em(body.formaPagamento, ['PIX','DINHEIRO','TRANSFERENCIA','BOLETO','CARTAO','CHEQUE','OUTRA'] as const, 'Forma de pagamento')
    : null;
  const observacao = opcional(body.observacao, 3000);

  return sequelize.transaction(async transaction => {
    // Mesma ordem de bloqueio utilizada na inclusao: reuniao e depois lancamento.
    // O fechamento da reuniao fica serializado com a edicao.
    const reunioes = await consultar<{ dataReuniao: string; status: string }>(`
      SELECT to_char(data_reuniao, 'YYYY-MM-DD') AS "dataReuniao", status
      FROM ${S}.tesouraria_reuniao
      WHERE id = :reuniao AND unidade_id = :unidade
      FOR UPDATE`, { reuniao, unidade }, transaction);
    const atualReuniao = reunioes[0];
    if (!atualReuniao) throw new HttpError(404, 'Reunião não encontrada nesta unidade.');
    if (atualReuniao.status !== 'ABERTA') {
      throw new HttpError(409, 'Reunião fechada: não é permitido atualizar lançamentos.');
    }
    if (dia > atualReuniao.dataReuniao) {
      throw new HttpError(400, `A data do lançamento não pode ultrapassar a data da reunião (${atualReuniao.dataReuniao}).`);
    }

    const lancamentosAtuais = await consultar<{situacao: string}>(`
      SELECT situacao FROM ${S}.tesouraria_lancamento
      WHERE id = :lancamento AND unidade_id = :unidade AND reuniao_id = :reuniao
      FOR UPDATE`, { lancamento, unidade, reuniao }, transaction);
    if (!lancamentosAtuais.length) throw new HttpError(404, 'Lançamento não encontrado nesta reunião.');
    if (lancamentosAtuais[0].situacao !== 'CONFIRMADO') {
      throw new HttpError(409, 'Somente lançamentos confirmados podem ser alterados.');
    }

    const contas = await consultar<{id: string}>(`
      SELECT id::text AS id FROM ${S}.tesouraria_conta
      WHERE id = :conta AND unidade_id = :unidade AND ativo = TRUE
      LIMIT 1`, {conta, unidade}, transaction);
    if (!contas.length) throw new HttpError(400, 'Conta inválida ou inativa para esta unidade.');

    const categorias = await consultar<{id: string}>(`
      SELECT id::text AS id FROM ${S}.tesouraria_categoria
      WHERE id = :categoria AND tipo = :tipo AND ativo = TRUE
        AND (unidade_id IS NULL OR unidade_id = :unidade)
      LIMIT 1`, {categoria, tipo, unidade}, transaction);
    if (!categorias.length) throw new HttpError(400, 'Categoria incompatível com o tipo ou a unidade.');

    const alterados = await consultar<{id: string}>(`
      UPDATE ${S}.tesouraria_lancamento
         SET data_lancamento = :dia,
             tipo = :tipo,
             conta_id = :conta,
             categoria_id = :categoria,
             valor = :quantia,
             finalidade = :finalidade,
             forma_pagamento = :forma,
             observacao = :observacao,
             atualizado_por_usuario_id = :usuario,
             updated_at = now()
       WHERE id = :lancamento AND unidade_id = :unidade
         AND reuniao_id = :reuniao AND situacao = 'CONFIRMADO'
       RETURNING id::text AS id`,
       { dia, tipo, conta, categoria, quantia, finalidade, forma, observacao,
         usuario, lancamento, unidade, reuniao }, transaction);
    if (!alterados.length) throw new HttpError(409, 'O lançamento não está disponível para edição.');
    return alterados[0];
  });
}

/**
 * Cancelamento logico auditavel: nao deleta nem altera o valor original.
 * A view de saldos ignora a situacao CANCELADO automaticamente.
 */
export async function cancelarLancamento(usuarioId: string, lancamentoId: string, body: Linha) {
  const unidade = id(body.unidadeId, 'Unidade');
  const reuniao = id(body.reuniaoId, 'Reunião');
  const lancamento = id(lancamentoId, 'Lançamento');
  const usuario = id(usuarioId, 'Usuário');
  const motivo = texto(body.motivo, 'Motivo do cancelamento', 3000);
  await autorizado(usuario, unidade, true);

  return sequelize.transaction(async transaction => {
    const reunioes = await consultar<{status: string}>(`
      SELECT status FROM ${S}.tesouraria_reuniao
      WHERE id = :reuniao AND unidade_id = :unidade
      FOR UPDATE`, { reuniao, unidade }, transaction);
    if (!reunioes.length) throw new HttpError(404, 'Reunião não encontrada nesta unidade.');
    if (reunioes[0].status !== 'ABERTA') {
      throw new HttpError(409, 'Reunião fechada: não é permitido cancelar lançamentos.');
    }

    const lancamentosAtuais = await consultar<{situacao: string}>(`
      SELECT situacao FROM ${S}.tesouraria_lancamento
      WHERE id = :lancamento AND unidade_id = :unidade AND reuniao_id = :reuniao
      FOR UPDATE`, {lancamento, unidade, reuniao}, transaction);
    if (!lancamentosAtuais.length) throw new HttpError(404, 'Lançamento não encontrado nesta reunião.');
    if (lancamentosAtuais[0].situacao !== 'CONFIRMADO') {
      throw new HttpError(409, 'Este lançamento já foi cancelado ou não está confirmado.');
    }

    const cancelados = await consultar<{id: string; situacao: string}>(`
      UPDATE ${S}.tesouraria_lancamento
         SET situacao = 'CANCELADO',
             motivo_cancelamento = :motivo,
             cancelado_por_usuario_id = :usuario,
             atualizado_por_usuario_id = :usuario,
             updated_at = now()
       WHERE id = :lancamento AND unidade_id = :unidade
         AND reuniao_id = :reuniao AND situacao = 'CONFIRMADO'
       RETURNING id::text AS id, situacao`,
      {motivo, usuario, lancamento, unidade, reuniao}, transaction);
    if (!cancelados.length) throw new HttpError(409, 'Não foi possível cancelar este lançamento.');
    return cancelados[0];
  });
}

export async function fecharReuniao(usuarioId:string, unidadeId:string,reuniaoId:string) {
  if ((await autorizado(usuarioId,unidadeId)) !== 'GESTOR') throw new HttpError(403,'Somente gestor pode fechar uma reunião.');
  const rows=await consultar<{id:string}>(`
    UPDATE ${S}.tesouraria_reuniao
       SET status='FECHADA', fechado_em=now(), fechado_por_usuario_id=:usuario,
           atualizado_por_usuario_id=:usuario
     WHERE id=:r AND unidade_id=:u AND status='ABERTA'
     RETURNING id::text AS id`,{u:id(unidadeId),r:id(reuniaoId),usuario:id(usuarioId)});
  if (!rows.length) throw new HttpError(404,'Reunião não encontrada ou já fechada.');
  return rows[0];
}


/** Fontes pagadoras/recebedoras cadastradas para a Tesouraria da unidade. */
export async function listarFontes(usuarioId: string, unidadeId: string) {
  const unidade = id(unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade);
  return consultar<{ id: string; nome: string; contraparteId: string; criadoEm: string }>(`
    SELECT f.id::text AS id,
           f.fonte_pagadora_recebedora AS nome,
           f.contraparte_id::text AS "contraparteId",
           f.created_at AS "criadoEm"
      FROM ${S}.tesouraria_fonte_pagadora_recebedora f
     WHERE f.unidade_id = :unidade AND f.ativo = TRUE
     ORDER BY f.fonte_pagadora_recebedora`, { unidade });
}

/** Cria a fonte e a contraparte financeira juntas, sem registros órfãos. */
export async function criarFonte(usuarioId: string, body: Linha) {
  const unidade = id(body.unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade, true);
  const nome = texto(body.fontePagadoraRecebedora, 'Fonte pagadora/recebedora', 200);
  const usuario = id(usuarioId, 'Usuário');
  return sequelize.transaction(async transaction => {
    // Serializa os cadastros simultâneos da mesma unidade e evita duplicidades por nome.
    await consultar(`SELECT pg_advisory_xact_lock(59322, CAST(:unidade AS integer)) AS bloqueio`,
      { unidade }, transaction);
    const repetidas = await consultar<{ id: string }>(`
      SELECT id::text AS id FROM ${S}.tesouraria_fonte_pagadora_recebedora
       WHERE unidade_id = :unidade AND lower(btrim(fonte_pagadora_recebedora)) = lower(btrim(:nome))
       LIMIT 1`, { unidade, nome }, transaction);
    if (repetidas.length) throw new HttpError(409, 'Esta fonte já está cadastrada para a unidade.');

    const contrapartes = await consultar<{ id: string }>(`
      INSERT INTO ${S}.tesouraria_contraparte
        (unidade_id, tipo, nome_externo)
      VALUES (:unidade, 'EXTERNA', :nome)
      RETURNING id::text AS id`, { unidade, nome }, transaction);
    const contraparte = contrapartes[0];
    if (!contraparte) throw new HttpError(500, 'Não foi possível criar a contraparte financeira.');

    const fontes = await consultar<{ id: string; contraparteId: string; nome: string }>(`
      INSERT INTO ${S}.tesouraria_fonte_pagadora_recebedora
        (unidade_id, fonte_pagadora_recebedora, contraparte_id, usuario_cadastro_id)
      VALUES (:unidade, :nome, :contraparte, :usuario)
      RETURNING id::text AS id, contraparte_id::text AS "contraparteId",
                fonte_pagadora_recebedora AS nome`,
      { unidade, nome, contraparte: contraparte.id, usuario }, transaction);
    return fontes[0];
  });
}

/** Atualiza o nome da fonte e sua contraparte; conserva os IDs dos lançamentos. */
export async function atualizarFonte(usuarioId: string, fonteId: string, body: Linha) {
  const unidade = id(body.unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade, true);
  const fonte = id(fonteId, 'Fonte');
  const nome = texto(body.fontePagadoraRecebedora, 'Fonte pagadora/recebedora', 200);
  const usuario = id(usuarioId, 'Usuário');
  return sequelize.transaction(async transaction => {
    await consultar(`SELECT pg_advisory_xact_lock(59322, CAST(:unidade AS integer)) AS bloqueio`,
      { unidade }, transaction);
    const existentes = await consultar<{ contraparteId: string }>(`
      SELECT contraparte_id::text AS "contraparteId"
        FROM ${S}.tesouraria_fonte_pagadora_recebedora
       WHERE id = :fonte AND unidade_id = :unidade AND ativo = TRUE
       FOR UPDATE`, { fonte, unidade }, transaction);
    if (!existentes.length) throw new HttpError(404, 'Fonte não encontrada nesta unidade.');
    const repetidas = await consultar<{ id: string }>(`
      SELECT id::text AS id FROM ${S}.tesouraria_fonte_pagadora_recebedora
       WHERE unidade_id = :unidade AND id <> :fonte
         AND lower(btrim(fonte_pagadora_recebedora)) = lower(btrim(:nome))
       LIMIT 1`, { unidade, fonte, nome }, transaction);
    if (repetidas.length) throw new HttpError(409, 'Já existe outra fonte com esse nome.');

    // Altera a contraparte utilizada nos relatórios; os lançamentos permanecem vinculados por ID.
    await consultar(`UPDATE ${S}.tesouraria_contraparte
      SET nome_externo = :nome, updated_at = now()
      WHERE id = :contraparte AND unidade_id = :unidade AND tipo = 'EXTERNA'
      RETURNING id`, { nome, contraparte: existentes[0].contraparteId, unidade }, transaction);
    const alteradas = await consultar<{ id: string; contraparteId: string; nome: string }>(`
      UPDATE ${S}.tesouraria_fonte_pagadora_recebedora
         SET fonte_pagadora_recebedora = :nome,
             usuario_alteracao_id = :usuario, updated_at = now()
       WHERE id = :fonte AND unidade_id = :unidade
       RETURNING id::text AS id, contraparte_id::text AS "contraparteId",
                 fonte_pagadora_recebedora AS nome`,
      { nome, usuario, fonte, unidade }, transaction);
    return alteradas[0];
  });
}


/** Fornecedores externos da unidade: cadastro separado de fontes e unidades. */
export async function listarFornecedores(usuarioId: string, unidadeId: string) {
  const unidade = id(unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade);
  return consultar<{
    id: string; nome: string; nomeFantasia: string|null; cpfCnpj: string|null;
    tipo: string; categoriaServico: string|null; telefone: string|null;
    email: string|null; observacao: string|null; contraparteId: string;
  }>(`SELECT id::text AS id, nome,
       nome_fantasia AS "nomeFantasia", cpf_cnpj AS "cpfCnpj", tipo,
       categoria_servico AS "categoriaServico", telefone, email, observacao,
       contraparte_id::text AS "contraparteId"
    FROM ${S}.tesouraria_fornecedor
    WHERE unidade_id=:unidade AND ativo=TRUE
    ORDER BY nome`, {unidade});
}

function dadosFornecedor(body: Linha) {
  const nome = texto(body.nome, 'Nome do fornecedor', 200);
  const tipo = em(body.tipo ?? 'EMPRESA', ['EMPRESA','PESSOA','OUTRO'] as const, 'Tipo do fornecedor');
  const cpfCnpj = opcional(body.cpfCnpj, 18);
  if (cpfCnpj && !/^[0-9.\/-]{11,18}$/.test(cpfCnpj))
    throw new HttpError(400, 'CPF/CNPJ inválido.');
  const email = opcional(body.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new HttpError(400, 'E-mail inválido.');
  return {
    nome, tipo, cpfCnpj, email,
    fantasia: opcional(body.nomeFantasia, 200),
    categoria: opcional(body.categoriaServico, 100),
    telefone: opcional(body.telefone, 30),
    observacao: opcional(body.observacao, 3000)
  };
}

/** Cria fornecedor e contraparte em uma transacao, preservando os IDs. */
export async function criarFornecedor(usuarioId: string, body: Linha) {
  const unidade = id(body.unidadeId, 'Unidade');
  await autorizado(usuarioId, unidade, true);
  const usuario = id(usuarioId, 'Usuário');
  const d = dadosFornecedor(body);
  return sequelize.transaction(async transaction => {
    await consultar('SELECT pg_advisory_xact_lock(59323, CAST(:unidade AS integer)) AS bloqueio', {unidade}, transaction);
    const existentes = await consultar<{id:string}>(`
      SELECT id::text AS id FROM ${S}.tesouraria_fornecedor
      WHERE unidade_id=:unidade AND lower(btrim(nome))=lower(btrim(:nome)) LIMIT 1`,
      {unidade, nome:d.nome}, transaction);
    if (existentes.length) throw new HttpError(409, 'Fornecedor já cadastrado nesta unidade.');
    const contrapartes = await consultar<{id:string}>(`
      INSERT INTO ${S}.tesouraria_contraparte (unidade_id,tipo,nome_externo)
      VALUES (:unidade,'EXTERNA',:nome) RETURNING id::text AS id`,
      {unidade,nome:d.nome},transaction);
    const contraparte = contrapartes[0];
    if (!contraparte) throw new HttpError(500,'Não foi possível criar a contraparte do fornecedor.');
    const rows = await consultar<{id:string;contraparteId:string;nome:string}>(`
      INSERT INTO ${S}.tesouraria_fornecedor
        (unidade_id,nome,nome_fantasia,cpf_cnpj,tipo,categoria_servico,telefone,email,
         contraparte_id,observacao,usuario_cadastro_id)
      VALUES (:unidade,:nome,:fantasia,:cpfCnpj,:tipo,:categoria,:telefone,:email,
              :contraparte,:observacao,:usuario)
      RETURNING id::text AS id, nome, contraparte_id::text AS "contraparteId"`,
      {...d,unidade,contraparte:contraparte.id,usuario},transaction);
    return rows[0];
  });
}

/** Alteracoes permanecem auditaveis pelos campos usuariais; vinculos nao mudam. */
export async function atualizarFornecedor(usuarioId:string, fornecedorId:string, body:Linha) {
  const unidade=id(body.unidadeId,'Unidade');
  await autorizado(usuarioId,unidade,true);
  const fornecedor=id(fornecedorId,'Fornecedor');
  const usuario=id(usuarioId,'Usuário');
  const d=dadosFornecedor(body);
  return sequelize.transaction(async transaction => {
    await consultar('SELECT pg_advisory_xact_lock(59323, CAST(:unidade AS integer)) AS bloqueio', {unidade}, transaction);
    const atuais=await consultar<{contraparteId:string}>(`
      SELECT contraparte_id::text AS "contraparteId" FROM ${S}.tesouraria_fornecedor
      WHERE id=:fornecedor AND unidade_id=:unidade AND ativo=TRUE FOR UPDATE`,
      {fornecedor,unidade},transaction);
    if (!atuais.length) throw new HttpError(404,'Fornecedor não encontrado nesta unidade.');
    const repetidos=await consultar<{id:string}>(`
      SELECT id::text AS id FROM ${S}.tesouraria_fornecedor
      WHERE unidade_id=:unidade AND id<>:fornecedor
        AND lower(btrim(nome))=lower(btrim(:nome)) LIMIT 1`,
      {unidade,fornecedor,nome:d.nome},transaction);
    if (repetidos.length) throw new HttpError(409,'Já existe outro fornecedor com esse nome.');
    await consultar(`UPDATE ${S}.tesouraria_contraparte
      SET nome_externo=:nome, updated_at=now()
      WHERE id=:contraparte AND unidade_id=:unidade AND tipo='EXTERNA'
      RETURNING id`,{unidade,nome:d.nome,contraparte:atuais[0].contraparteId},transaction);
    const rows=await consultar<{id:string;nome:string;contraparteId:string}>(`
      UPDATE ${S}.tesouraria_fornecedor
      SET nome=:nome,nome_fantasia=:fantasia,cpf_cnpj=:cpfCnpj,tipo=:tipo,
          categoria_servico=:categoria,telefone=:telefone,email=:email,
          observacao=:observacao,usuario_alteracao_id=:usuario,updated_at=now()
      WHERE id=:fornecedor AND unidade_id=:unidade
      RETURNING id::text AS id,nome,contraparte_id::text AS "contraparteId"`,
      {...d,usuario,fornecedor,unidade},transaction);
    return rows[0];
  });
}
