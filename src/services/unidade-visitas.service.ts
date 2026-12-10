import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';
import { validarId, verificarAcesso, validarCompetencia } from './unidade-numeros.service.js';

type Visita = {
  id: string;
  unidade_id: string;
  ano: number;
  data_visita: string;
  visitantes: string;
  observacoes: string | null;
  created_at: string;
  updated_at: string;
  usu_inc_id: string | null;
  usu_alt_id: string | null;
};

function normalizarPayload(payload: unknown): { ano: number; dataVisita: string; visitantes: string; observacoes: string | null } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'Informe os dados da visita.');
  }
  const o = payload as Record<string, unknown>;
  const validos = ['data_visita', 'visitantes', 'observacoes'];
  const extras = Object.keys(o).filter(c => !validos.includes(c));
  if (extras.length) throw new HttpError(400, `Campos não permitidos: ${extras.join(', ')}.`);

  if (typeof o.data_visita !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.data_visita)) {
    throw new HttpError(400, 'A data da visita deve estar no formato AAAA-MM-DD.');
  }
  const dataVisita = o.data_visita;
  const [ano, mes, dia] = dataVisita.split('-').map(Number);
  validarCompetencia(ano, mes);
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  if (dt.getUTCFullYear() !== ano || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) {
    throw new HttpError(400, 'Data de visita inexistente.');
  }
  if (typeof o.visitantes !== 'string' || !o.visitantes.trim() || o.visitantes.trim().length > 200) {
    throw new HttpError(400, 'Informe visitantes com até 200 caracteres.');
  }
  if (o.observacoes != null && typeof o.observacoes !== 'string') {
    throw new HttpError(400, 'Observações inválidas.');
  }
  const observacoes = typeof o.observacoes === 'string' ? o.observacoes.trim() : '';
  if (observacoes.length > 10000) throw new HttpError(400, 'Observações excedem 10.000 caracteres.');
  return { ano, dataVisita, visitantes: o.visitantes.trim(), observacoes: observacoes || null };
}

async function verificarFiliadaDireta(
  unidadeSuperiorId: string,
  unidadeFiliadaId: string,
  transaction: Transaction
): Promise<void> {
  const linhas = await sequelize.query<{ id: string }>(`
    SELECT id::text
    FROM legio.unidade_legionaria
    WHERE id = CAST(:unidadeFiliadaId AS bigint)
      AND unidade_superior_id = CAST(:unidadeSuperiorId AS bigint)
      AND ativo = TRUE
    FOR SHARE
  `, {
    replacements: { unidadeSuperiorId, unidadeFiliadaId },
    type: QueryTypes.SELECT, transaction
  });
  if (!linhas[0]) {
    throw new HttpError(400, 'A unidade visitada não é filiada diretamente à unidade superior selecionada.');
  }
}

async function autorizarAlteracao(
  usuarioId: string,
  unidadeId: string,
  transaction: Transaction,
  idSuperior?: unknown
): Promise<void> {
  if (idSuperior === null || idSuperior === undefined) {
    await verificarAcesso(usuarioId, unidadeId, 'EDITAR', transaction);
    return;
  }
  const unidadeSuperiorId = validarId(idSuperior, 'Unidade superior');
  await verificarAcesso(usuarioId, unidadeSuperiorId, 'EDITAR', transaction);
  await verificarFiliadaDireta(unidadeSuperiorId, unidadeId, transaction);
}

function montarEnderecoIgreja(dados: Record<string, unknown> | null): string | null {
  if (!dados) return null;

  const campo = (...chaves: string[]): string => {
    for (const chave of chaves) {
      const valor = dados[chave];
      if (typeof valor === 'string' || typeof valor === 'number') {
        const texto = String(valor).trim();
        if (texto && texto.toLowerCase() !== 'null') return texto;
      }
    }
    return '';
  };

  const enderecoCompleto = campo('endereco_completo', 'enderecoCompleto', 'endereco_formatado');
  if (enderecoCompleto) return enderecoCompleto;

  const enderecoDireto = campo('endereco');
  const logradouro = campo('logradouro', 'endereco_logradouro', 'rua', 'avenida');
  const numero = campo('numero', 'endereco_numero', 'numero_endereco');
  const complemento = campo('complemento', 'endereco_complemento');
  const bairro = campo('bairro', 'endereco_bairro');
  const cep = campo('cep', 'endereco_cep', 'codigo_postal');

  const primeiraParte = [logradouro || enderecoDireto, numero].filter(Boolean).join(', ');
  const partes = [primeiraParte, complemento, bairro, cep ? `CEP ${cep}` : ''].filter(Boolean);
  return partes.length ? partes.join(' — ') : null;
}

function extrairTexto(dados: Record<string, unknown> | null, ...chaves: string[]): string | null {
  if (!dados) return null;
  for (const chave of chaves) {
    const valor = dados[chave];
    if (typeof valor === 'string' || typeof valor === 'number') {
      const texto = String(valor).trim();
      if (texto && texto.toLowerCase() !== 'null') return texto;
    }
  }
  return null;
}

function montarCidade(municipioNome: string | null, subdivisaoLocalNome: string | null): string | null {
  const municipio = (municipioNome ?? '').trim();
  const subdivisao = (subdivisaoLocalNome ?? '').trim();
  if (municipio && subdivisao) return `${municipio} — ${subdivisao}`;
  return municipio || subdivisao || null;
}

export async function listarFiliadas(
  usuarioId: string,
  idSuperior: unknown,
  anoValor: unknown,
  mesValor?: unknown
) {
  const unidadeSuperiorId = validarId(idSuperior, 'Unidade superior');
  const ano = validarCompetencia(anoValor, 1).ano;
  const mes = mesValor === undefined || mesValor === null || mesValor === ''
    ? null : validarCompetencia(ano, mesValor).mes;
  const acesso = await verificarAcesso(usuarioId, unidadeSuperiorId, 'LER');

  type FiliadaRow = {
    id: string;
    tipo: string;
    tipo_nome: string;
    nome: string;
    uf_sigla: string | null;
    municipio_nome: string | null;
    subdivisao_local_nome: string | null;
    igreja_nome: string | null;
    igreja_dados: Record<string, unknown> | null;
    unidade_dados: Record<string, unknown> | null;
    dia_reuniao_nome: string | null;
    horario_inicio_reuniao: string | null;
    distancia_conselho: string | null;
    horas_distancia_conselho: string | null;
  };

  const linhas = await sequelize.query<FiliadaRow>(`
    SELECT
      ul.id::text,
      tu.codigo AS tipo,
      tu.nome AS tipo_nome,
      ul.nome,
      uf.sigla AS uf_sigla,
      m.nome AS municipio_nome,
      sl.nome AS subdivisao_local_nome,
      i.nome AS igreja_nome,
      to_jsonb(i) AS igreja_dados,
      to_jsonb(ul) AS unidade_dados,
      dr.nome AS dia_reuniao_nome,
      ul.horario_inicio_reuniao::text,
      ul.distancia_conselho::text,
      ul.horas_distancia_conselho
    FROM legio.unidade_legionaria ul
    JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
    LEFT JOIN legio.municipio m ON m.id = ul.municipio_id
    LEFT JOIN legio.uf uf ON uf.id = m.id_uf
    LEFT JOIN legio.igreja i ON i.id = ul.igreja_id
    LEFT JOIN legio.dia_reuniao dr ON dr.id = ul.dia_reuniao
    LEFT JOIN legio.subdivisao_local sl
      ON sl.id = COALESCE(ul.subdivisao_local_id, i.subdivisao_local_id)
    WHERE ul.unidade_superior_id = CAST(:unidadeSuperiorId AS bigint)
      AND ul.ativo = TRUE
    ORDER BY uf.sigla NULLS LAST, tu.ordem_hierarquica NULLS LAST,
             tu.nome, ul.nome, ul.horario_inicio_reuniao NULLS LAST, ul.id
  `, { replacements: { unidadeSuperiorId }, type: QueryTypes.SELECT });

  const visitas = await sequelize.query<Visita>(`
    SELECT v.id::text, v.unidade_id::text, v.ano,
           v.data_visita::text AS data_visita, v.visitantes, v.observacoes,
           v.created_at, v.updated_at, v.usu_inc_id::text, v.usu_alt_id::text
    FROM legio.unidade_visitas v
    JOIN legio.unidade_legionaria ul ON ul.id = v.unidade_id
    WHERE ul.unidade_superior_id = CAST(:unidadeSuperiorId AS bigint)
      AND ul.ativo = TRUE
      AND v.ano = :ano
      AND (CAST(:mes AS integer) IS NULL
           OR EXTRACT(MONTH FROM v.data_visita)::integer = CAST(:mes AS integer))
    ORDER BY v.data_visita DESC, v.id DESC
  `, { replacements: { unidadeSuperiorId, ano, mes }, type: QueryTypes.SELECT });

  const porUnidade = new Map<string, Visita[]>();
  for (const visita of visitas) {
    const lista = porUnidade.get(visita.unidade_id) ?? [];
    lista.push(visita);
    porUnidade.set(visita.unidade_id, lista);
  }

  return {
    unidades: linhas.map(item => ({
      id: item.id,
      tipo: item.tipo,
      tipoNome: item.tipo_nome,
      nome: item.nome,
      ufSigla: item.uf_sigla,
      municipioNome: item.municipio_nome,
      subdivisaoLocalNome: item.subdivisao_local_nome,
      cidadeNome: montarCidade(item.municipio_nome, item.subdivisao_local_nome),
      igrejaNome: item.igreja_nome,
      igrejaEndereco: montarEnderecoIgreja(item.igreja_dados),
      presidenteNome: extrairTexto(item.unidade_dados,
        'presidente_nome', 'nome_presidente', 'presidente', 'oficial_1_nome', 'responsavel_1_nome'),
      vicePresidenteNome: extrairTexto(item.unidade_dados,
        'vice_presidente_nome', 'nome_vice_presidente', 'vice_presidente', 'vicepresidente', 'vice_pres', 'oficial_2_nome', 'responsavel_2_nome'),
      diaReuniaoNome: item.dia_reuniao_nome,
      horarioInicioReuniao: item.horario_inicio_reuniao?.slice(0, 5) ?? null,
      distanciaConselho: item.distancia_conselho,
      horasDistanciaConselho: item.horas_distancia_conselho,
      visitas: porUnidade.get(item.id) ?? []
    })),
    permissoes: { editar: acesso.pode_editar }
  };
}

async function buscar(id: string, unidadeId: string, transaction?: Transaction): Promise<Visita> {
  const linhas = await sequelize.query<Visita>(`
    SELECT id::text, unidade_id::text, ano, data_visita::text AS data_visita, visitantes, observacoes,
           created_at, updated_at, usu_inc_id::text, usu_alt_id::text
    FROM legio.unidade_visitas
    WHERE id = :id AND unidade_id = :unidadeId
    LIMIT 1
  `, { replacements: { id, unidadeId }, type: QueryTypes.SELECT, transaction });
  if (!linhas[0]) throw new HttpError(404, 'Visita não encontrada nesta unidade.');
  return linhas[0];
}

async function auditar(usuarioId: string, visitaId: string, acao: string, antes: unknown, depois: unknown, transaction: Transaction): Promise<void> {
  await sequelize.query(`
    INSERT INTO legio.auditoria_evento
    (usuario_id, acao, entidade, entidade_id, dados_antes, dados_depois)
    VALUES (:usuarioId, :acao, 'legio.unidade_visitas', :visitaId,
            CAST(:antes AS jsonb), CAST(:depois AS jsonb))
  `, { replacements: {
    usuarioId, visitaId, acao,
    antes: JSON.stringify(antes ?? null),
    depois: JSON.stringify(depois ?? null)
  }, transaction });
}

export async function listar(usuarioId: string, idUnidade: unknown, anoValor: unknown, mesValor?: unknown) {
  const unidadeId = validarId(idUnidade, 'Unidade');
  const ano = validarCompetencia(anoValor, 1).ano;
  const mes = mesValor === undefined || mesValor === null || mesValor === ''
    ? null : validarCompetencia(ano, mesValor).mes;
  const permissoes = await verificarAcesso(usuarioId, unidadeId, 'LER');
  const visitas = await sequelize.query<Visita>(`
    SELECT id::text, unidade_id::text, ano, data_visita::text AS data_visita, visitantes, observacoes,
           created_at, updated_at, usu_inc_id::text, usu_alt_id::text
    FROM legio.unidade_visitas
    WHERE unidade_id = :unidadeId AND ano = :ano
      AND (CAST(:mes AS INTEGER) IS NULL OR EXTRACT(MONTH FROM data_visita)::INTEGER = :mes)
    ORDER BY data_visita DESC, id DESC LIMIT 1000
  `, { replacements: { unidadeId, ano, mes }, type: QueryTypes.SELECT });
  return { visitas, permissoes: { editar: permissoes.pode_editar } };
}

export async function criar(usuarioId: string, idUnidade: unknown, payload: unknown, idSuperior?: unknown) {
  const unidadeId = validarId(idUnidade, 'Unidade');
  const valores = normalizarPayload(payload);
  return sequelize.transaction(async transaction => {
    await autorizarAlteracao(usuarioId, unidadeId, transaction, idSuperior);
    const linhas = await sequelize.query<Visita>(`
      INSERT INTO legio.unidade_visitas
        (unidade_id, ano, data_visita, visitantes, observacoes, usu_inc_id, usu_alt_id)
      VALUES (:unidadeId, :ano, :dataVisita, :visitantes, :observacoes, :usuarioId, :usuarioId)
      RETURNING id::text, unidade_id::text, ano, data_visita::text AS data_visita, visitantes,
                observacoes, created_at, updated_at, usu_inc_id::text, usu_alt_id::text
    `, { replacements: { unidadeId, usuarioId, ...valores }, type: QueryTypes.SELECT, transaction });
    const visita = linhas[0];
    await auditar(usuarioId, visita.id, 'UNIDADE_VISITA_CRIADA', null, visita, transaction);
    return { visita };
  });
}

export async function atualizar(usuarioId: string, idUnidade: unknown, visitaIdValor: unknown, payload: unknown, idSuperior?: unknown) {
  const unidadeId = validarId(idUnidade, 'Unidade');
  const visitaId = validarId(visitaIdValor, 'Visita');
  const valores = normalizarPayload(payload);
  return sequelize.transaction(async transaction => {
    await autorizarAlteracao(usuarioId, unidadeId, transaction, idSuperior);
    const antes = await buscar(visitaId, unidadeId, transaction);
    const linhas = await sequelize.query<Visita>(`
      UPDATE legio.unidade_visitas SET
        ano = :ano, data_visita = :dataVisita,
        visitantes = :visitantes, observacoes = :observacoes,
        usu_alt_id = :usuarioId, updated_at = CURRENT_TIMESTAMP
      WHERE id = :visitaId AND unidade_id = :unidadeId
      RETURNING id::text, unidade_id::text, ano, data_visita::text AS data_visita, visitantes,
                observacoes, created_at, updated_at, usu_inc_id::text, usu_alt_id::text
    `, { replacements: { unidadeId, visitaId, usuarioId, ...valores }, type: QueryTypes.SELECT, transaction });
    const visita = linhas[0];
    await auditar(usuarioId, visita.id, 'UNIDADE_VISITA_ATUALIZADA', antes, visita, transaction);
    return { visita };
  });
}

export async function excluir(usuarioId: string, idUnidade: unknown, visitaIdValor: unknown, idSuperior?: unknown) {
  const unidadeId = validarId(idUnidade, 'Unidade');
  const visitaId = validarId(visitaIdValor, 'Visita');
  return sequelize.transaction(async transaction => {
    await autorizarAlteracao(usuarioId, unidadeId, transaction, idSuperior);
    const antes = await buscar(visitaId, unidadeId, transaction);
    await auditar(usuarioId, visitaId, 'UNIDADE_VISITA_EXCLUIDA', antes, null, transaction);
    await sequelize.query(`
      DELETE FROM legio.unidade_visitas WHERE id = :visitaId AND unidade_id = :unidadeId
    `, { replacements: { visitaId, unidadeId }, transaction });
    return { message: 'Visita excluída com sucesso.' };
  });
}
