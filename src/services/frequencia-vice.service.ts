import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

export type SituacaoVice = 'C' | 'J' | 'V' | 'F' | null;
export type CodigoCargoVice =
  | 'DIRETOR_ESPIRITUAL' | 'PRESIDENTE' | 'VICE_PRESIDENTE'
  | 'SECRETARIO' | 'ASSISTENTE_SECRETARIO'
  | 'TESOUREIRO' | 'ASSISTENTE_TESOUREIRO';

export const CARGOS_VICE: Array<{ codigo: CodigoCargoVice; nome: string; breve: string }> = [
  { codigo: 'DIRETOR_ESPIRITUAL', nome: 'Diretor Espiritual', breve: 'D. Esp.' },
  { codigo: 'PRESIDENTE', nome: 'Presidente', breve: 'Pres.' },
  { codigo: 'VICE_PRESIDENTE', nome: 'Vice-presidente', breve: 'V. Pres.' },
  { codigo: 'SECRETARIO', nome: '1º Secretário', breve: '1º Sec.' },
  { codigo: 'ASSISTENTE_SECRETARIO', nome: '2º Secretário', breve: '2º Sec.' },
  { codigo: 'TESOUREIRO', nome: '1º Tesoureiro', breve: '1º Tes.' },
  { codigo: 'ASSISTENTE_TESOUREIRO', nome: '2º Tesoureiro', breve: '2º Tes.' }
];
const CARGOS_PRAESIDIUM = new Set<CodigoCargoVice>([
  'DIRETOR_ESPIRITUAL','PRESIDENTE','VICE_PRESIDENTE','SECRETARIO','TESOUREIRO'
]);
const OPCOES = new Set(['C','J','V','F']);

type Unidade = { id: string; nome: string; tipo: string; ra: string | null; municipio: string | null; uf: string | null };
type Oficial = { unidadeId: string; cargoCodigo: CodigoCargoVice; membroId: string; nome: string };
type CargoDb = { id: string; codigo: CodigoCargoVice };
type ItemBanco = {
  unidadeId: string; unidadeNome: string; unidadeTipo: string;
  ra: string|null; municipio: string|null; uf: string|null;
  cargoId: string; cargoCodigo: CodigoCargoVice;
  membroId: string|null; nomeOficial: string|null;
  situacao: SituacaoVice; observacao: string|null;
};
type MembroDaData = {
  membroId: string; nome: string; categoriaNome: string|null;
  cargoId: string|null; cargoCodigo: string|null; cargoNome: string|null;
};
type MembroBanco = {
  membroId: string; nome: string; categoriaNome: string|null;
  cargoId: string|null; cargoCodigo: string|null; cargoNome: string|null;
  situacao: SituacaoVice; observacao: string|null;
};
export type MembroVice = {
  membroId: string; nome: string; categoriaNome: string|null;
  cargoId: string|null; cargoCodigo: string|null; cargoNome: string|null;
  situacao: SituacaoVice; observacao: string;
};
type CabecalhoBanco = {
  id: string; numeroChamada: number; situacao: 'RASCUNHO'|'CONCLUIDA';
  observacao: string|null; versao: number; updatedAt: string;
  responsavel: string|null; concluidaEm: string|null;
};
export type CelulaVice = {
  cargoId: string; cargoCodigo: CodigoCargoVice; cargoNome: string; cargoBreve: string;
  membroId: string|null; nomeOficial: string|null;
  situacao: SituacaoVice; observacao: string;
};
export type LinhaVice = Unidade & { propria: boolean; celulas: CelulaVice[] };
export type ChamadaVice = {
  unidadeId: string; dataReuniao: string; numeroChamada: number;
  situacao: 'NOVA'|'RASCUNHO'|'CONCLUIDA'; observacao: string;
  modo: 'CARGOS'|'MEMBROS'; membros: MembroVice[];
  versao: number; atualizadoEm: string|null; responsavel: string|null;
  /** Nome do vice-presidente ATIVO da unidade na data atual (nao e o usuario que salvou). */
  vicePresidenteAtivo: string|null;
  concluidaEm: string|null; linhas: LinhaVice[];
};
export type RegistroViceInput = {
  unidadeId: unknown; cargoId: unknown; situacao: unknown;
  observacao?: unknown;
};
export type RegistroMembroInput = {
  membroId: unknown; situacao: unknown; observacao?: unknown;
};

function id(v: unknown, nome = 'Identificador'): string {
  const s = String(v ?? '');
  if (!/^[1-9]\d*$/.test(s)) throw new HttpError(400, `${nome} invalido.`);
  return s;
}
function data(v: unknown): string {
  const s = String(v ?? '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0,10) !== s) {
    throw new HttpError(400, 'Data da reuniao invalida.');
  }
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  if (s > hoje) throw new HttpError(400, 'Nao e permitido registrar chamadas futuras.');
  return s;
}
function numero(v: unknown): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 1 || n > 10000000)
    throw new HttpError(400, 'Informe um numero de chamada positivo.');
  return n;
}
function descricao(v: unknown, max: number): string {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new HttpError(400, `Texto excede ${max} caracteres.`);
  return s;
}
async function idsDosCargos(): Promise<Map<CodigoCargoVice,string>> {
  const linhas = await consulta<CargoDb>(`SELECT id::text AS id, codigo
    FROM legio.cargo_legionario
    WHERE codigo IN ('DIRETOR_ESPIRITUAL','PRESIDENTE','VICE_PRESIDENTE',
      'SECRETARIO','ASSISTENTE_SECRETARIO','TESOUREIRO','ASSISTENTE_TESOUREIRO')`);
  const mapa = new Map(linhas.map(l => [l.codigo,l.id]));
  for (const cargo of CARGOS_VICE) {
    if (!mapa.has(cargo.codigo)) throw new HttpError(500,
      `Cargo ${cargo.codigo} nao cadastrado em legio.cargo_legionario.`);
  }
  return mapa;
}
async function consulta<T extends object>(sql: string, replacements: Record<string,unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

/** Direcao por usuario: owner global, vice-presidente vigente, ou ADMIN_UNIDADE/OPERADOR DIRETO. */
async function autorizar(usuarioId: string, unidadeId: string): Promise<void> {
  const rows = await consulta<{ autorizado: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM legio.usuario usuario
      JOIN legio.unidade_legionaria ul ON ul.id = CAST(:unidade AS bigint)
      WHERE usuario.id = CAST(:usuario AS bigint) AND usuario.status = 'ATIVO'
        AND ul.ativo = TRUE
        AND (
          EXISTS (
            SELECT 1 FROM legio.usuario_perfil_global upg
            JOIN legio.perfil_acesso pg ON pg.id = upg.perfil_id
            WHERE upg.usuario_id = usuario.id AND pg.codigo = 'PLATFORM_OWNER'
              AND pg.escopo = 'GLOBAL' AND pg.ativo = TRUE
          )
          OR EXISTS (
            SELECT 1 FROM legio.usuario_unidade_perfil uup
            JOIN legio.perfil_acesso pu ON pu.id = uup.perfil_id
            WHERE uup.usuario_id = usuario.id AND uup.unidade_id = ul.id
              AND uup.ativo = TRUE AND uup.revogado_em IS NULL
              AND pu.ativo = TRUE AND pu.codigo IN ('ADMIN_UNIDADE','OPERADOR')
          )
          OR EXISTS (
            SELECT 1 FROM legio.membro m
            JOIN legio.membro_cargo_unidade mcu ON mcu.membro_id = m.id
            JOIN legio.cargo_legionario cl ON cl.id = mcu.cargo_id
            WHERE m.pessoa_id = usuario.pessoa_id AND mcu.unidade_id = ul.id
              AND mcu.ativo = TRUE AND mcu.data_inicio <= CURRENT_DATE
              AND (mcu.data_fim IS NULL OR mcu.data_fim >= CURRENT_DATE)
              AND cl.codigo = 'VICE_PRESIDENTE'
          )
        )
    ) AS autorizado`, { usuario: id(usuarioId, 'Usuario'), unidade: id(unidadeId, 'Unidade') });
  if (!rows[0]?.autorizado) throw new HttpError(403, 'Sem permissao para realizar a chamada desta unidade.');
}

/** Nao herda permissao de unidades superiores: o usuario seleciona apenas a propria unidade autorizada. */
/** Chamadas JA GRAVADAS no ano, de todas as unidades autorizadas ao usuario.
 *  Nao cria chamadas novas e nao expoe unidades sem permissao.
 */
export type ResumoChamadaVice = {
  id: string;
  unidadeId: string;
  unidadeNome: string;
  unidadeTipo: string;
  dataReuniao: string;
  numeroChamada: number;
  situacao: 'RASCUNHO' | 'CONCLUIDA';
  versao: number;
  atualizadoEm: string;
  responsavel: string | null;
};

export async function listarChamadasAno(usuarioId: string, anoValor: unknown): Promise<ResumoChamadaVice[]> {
  id(usuarioId, 'Usuario');
  const anoTexto = String(anoValor ?? '').trim();
  const ano = Number(anoTexto);
  if (!/^\d{4}$/.test(anoTexto) || !Number.isInteger(ano) || ano < 2000 || ano > 2100) {
    throw new HttpError(400, 'Ano invalido. Informe um ano com quatro digitos.');
  }
  // Reaproveita as regras atuais: PLATFORM_OWNER, vice-presidente vigente
  // e usuario com permissao direta na unidade. Nunca lista unidades de terceiros.
  const unidadesAutorizadas = await listarUnidades(usuarioId);
  if (!unidadesAutorizadas.length) return [];
  const ids = unidadesAutorizadas.map(unidade => unidade.id);
  return consulta<ResumoChamadaVice>(`
    SELECT c.id::text AS id,
           c.unidade_id::text AS "unidadeId",
           ul.nome AS "unidadeNome",
           tu.codigo AS "unidadeTipo",
           c.data_reuniao::text AS "dataReuniao",
           c.numero_chamada AS "numeroChamada",
           c.situacao,
           c.versao,
           c.updated_at::text AS "atualizadoEm",
           p.nome AS responsavel
      FROM legio.frequencia_vp_chamada c
      JOIN legio.unidade_legionaria ul ON ul.id = c.unidade_id
      JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
      LEFT JOIN legio.usuario usuario ON usuario.id = c.usuario_atualizacao_id
      LEFT JOIN legio.pessoa p ON p.id = usuario.pessoa_id
     WHERE c.unidade_id IN (:ids)
       AND c.data_reuniao >= CAST(:dataInicio AS date)
       AND c.data_reuniao < CAST(:dataFim AS date)
     ORDER BY c.data_reuniao DESC, c.numero_chamada DESC, c.id DESC
  `, {
    ids,
    dataInicio: `${ano}-01-01`,
    dataFim: `${ano + 1}-01-01`
  });
}

export async function listarUnidades(usuarioId: string): Promise<Unidade[]> {
  id(usuarioId, 'Usuario');
  return consulta<Unidade>(`
    SELECT ul.id::text AS id, ul.nome, tu.codigo AS tipo,
           sl.nome AS ra, m.nome AS municipio, uf.sigla AS uf
    FROM legio.unidade_legionaria ul
    JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
    LEFT JOIN legio.municipio m ON m.id = ul.municipio_id
    LEFT JOIN legio.uf uf ON uf.id = m.id_uf
    LEFT JOIN legio.subdivisao_local sl ON sl.id = ul.subdivisao_local_id
    WHERE ul.ativo = TRUE AND EXISTS (
      SELECT 1 FROM legio.usuario usuario
      WHERE usuario.id = CAST(:usuario AS bigint) AND usuario.status = 'ATIVO'
        AND (
          EXISTS (SELECT 1 FROM legio.usuario_perfil_global upg
            JOIN legio.perfil_acesso pg ON pg.id=upg.perfil_id
            WHERE upg.usuario_id=usuario.id AND pg.codigo='PLATFORM_OWNER' AND pg.ativo=TRUE AND pg.escopo='GLOBAL')
          OR EXISTS (SELECT 1 FROM legio.usuario_unidade_perfil uup
            JOIN legio.perfil_acesso pu ON pu.id=uup.perfil_id
            WHERE uup.usuario_id=usuario.id AND uup.unidade_id=ul.id
              AND uup.ativo=TRUE AND uup.revogado_em IS NULL
              AND pu.ativo=TRUE AND pu.codigo IN ('ADMIN_UNIDADE','OPERADOR'))
          OR EXISTS (SELECT 1 FROM legio.membro memb
            JOIN legio.membro_cargo_unidade mcu ON mcu.membro_id=memb.id
            JOIN legio.cargo_legionario cl ON cl.id=mcu.cargo_id
            WHERE memb.pessoa_id=usuario.pessoa_id AND mcu.unidade_id=ul.id
              AND mcu.ativo=TRUE AND mcu.data_inicio<=CURRENT_DATE
              AND (mcu.data_fim IS NULL OR mcu.data_fim>=CURRENT_DATE)
              AND cl.codigo='VICE_PRESIDENTE')
        )
    ) ORDER BY tu.codigo,ul.nome`, { usuario: usuarioId });
}

/** A chamada inclui a propria unidade e as filiadas DIRETAS, nunca netos duplicados. */
async function unidadesDaChamada(unidadeId: string): Promise<Unidade[]> {
  return consulta<Unidade>(`
    SELECT ul.id::text AS id, ul.nome, tu.codigo AS tipo,
           sl.nome AS ra, m.nome AS municipio, uf.sigla AS uf
    FROM legio.unidade_legionaria ul
    JOIN legio.tipo_unidade tu ON tu.id = ul.tipo_unidade_id
    LEFT JOIN legio.municipio m ON m.id = ul.municipio_id
    LEFT JOIN legio.uf uf ON uf.id = m.id_uf
    LEFT JOIN legio.subdivisao_local sl ON sl.id = ul.subdivisao_local_id
    WHERE (ul.id = CAST(:unidade AS bigint)
       OR ul.unidade_superior_id = CAST(:unidade AS bigint))
      AND ul.ativo = TRUE
    ORDER BY CASE WHEN ul.id=CAST(:unidade AS bigint) THEN 0
                  WHEN tu.codigo='COMITIUM' THEN 1
                  WHEN tu.codigo='CURIA' THEN 2
                  WHEN tu.codigo='PRAESIDIUM' THEN 3 ELSE 4 END,
             uf.sigla NULLS LAST, m.nome, ul.nome, ul.id`, { unidade: unidadeId });
}

/**
 * Vice-presidente com cargo atualmente ativo na unidade responsavel.
 * A consulta usa o ID da unidade (nao seu nome) e nao depende da assinatura
 * de listar() em oficial.service.ts, que varia entre versoes do projeto.
 *
 * O signatario nao e o usuario que salvou a chamada, tampouco o vice
 * historico da data selecionada: e o titular do cargo no dia de hoje.
 */
async function buscarVicePresidenteAtivo(unidadeId: string): Promise<string | null> {
  const candidatos = await consulta<{ nome: string }>(`
    SELECT p.nome AS nome
    FROM legio.membro_cargo_unidade mcu
    JOIN legio.cargo_legionario cl ON cl.id = mcu.cargo_id
    JOIN legio.membro m ON m.id = mcu.membro_id
    JOIN legio.pessoa p ON p.id = m.pessoa_id
    WHERE mcu.unidade_id = CAST(:unidadeId AS bigint)
      AND cl.codigo = 'VICE_PRESIDENTE'
      AND cl.eh_oficial = TRUE
      AND cl.ativo = TRUE
      AND mcu.ativo = TRUE
      AND mcu.data_inicio <= CURRENT_DATE
      AND (mcu.data_fim IS NULL OR mcu.data_fim >= CURRENT_DATE)
      AND NULLIF(BTRIM(p.nome), '') IS NOT NULL
    ORDER BY mcu.data_inicio DESC, mcu.id DESC
    LIMIT 1
  `, { unidadeId: id(unidadeId, 'Unidade') });

  return candidatos[0]?.nome.trim() || null;
}

/** Oficial do cargo na DATA selecionada. A versao salva prevalece ao reler o historico. */
async function oficiaisDaData(ids: string[], dia: string): Promise<Map<string, Oficial>> {
  const map = new Map<string, Oficial>();
  if (!ids.length) return map;
  const linhas = await consulta<Oficial>(`
    SELECT mcu.unidade_id::text AS "unidadeId", cl.codigo AS "cargoCodigo",
           m.id::text AS "membroId", p.nome
    FROM legio.membro_cargo_unidade mcu
    JOIN legio.cargo_legionario cl ON cl.id=mcu.cargo_id
    JOIN legio.membro m ON m.id=mcu.membro_id
    JOIN legio.pessoa p ON p.id=m.pessoa_id
    WHERE mcu.unidade_id IN (:ids)
      AND cl.codigo IN ('DIRETOR_ESPIRITUAL','PRESIDENTE','VICE_PRESIDENTE',
        'SECRETARIO','ASSISTENTE_SECRETARIO','TESOUREIRO','ASSISTENTE_TESOUREIRO')
      AND mcu.data_inicio <= CAST(:dia AS date)
      AND (mcu.data_fim IS NULL OR mcu.data_fim >= CAST(:dia AS date))
      AND (mcu.ativo = TRUE OR mcu.data_fim IS NOT NULL)
    ORDER BY mcu.data_inicio DESC, mcu.id DESC`, { ids, dia });
  for (const row of linhas) {
    const chave = `${row.unidadeId}:${row.cargoCodigo}`;
    if (!map.has(chave)) map.set(chave, row);
  }
  return map;
}

/** Lista membros ATIVOS da unidade Praesidium na data informada. Nao admite nomes livres. */
async function membrosDoPraesidium(unidadeId: string, dia: string): Promise<MembroDaData[]> {
  return consulta<MembroDaData>(`
    SELECT DISTINCT ON (m.id)
      m.id::text AS "membroId", p.nome,
      cat.nome AS "categoriaNome",
      cargo.id::text AS "cargoId", cargo.codigo AS "cargoCodigo", cargo.nome AS "cargoNome"
    FROM legio.membro_unidade mu
    JOIN legio.membro m ON m.id = mu.membro_id
    JOIN legio.pessoa p ON p.id = m.pessoa_id
    JOIN legio.categoria_membro cat ON cat.id = mu.categoria_membro_id
    LEFT JOIN LATERAL (
      SELECT cl.id, cl.codigo, cl.nome
      FROM legio.membro_cargo_unidade mcu
      JOIN legio.cargo_legionario cl ON cl.id=mcu.cargo_id
      WHERE mcu.unidade_id=mu.unidade_id AND mcu.membro_id=m.id
        AND mcu.data_inicio<=CAST(:dia AS date)
        AND (mcu.data_fim IS NULL OR mcu.data_fim>=CAST(:dia AS date))
        AND (mcu.ativo=TRUE OR mcu.data_fim IS NOT NULL)
        AND cl.codigo IN ('DIRETOR_ESPIRITUAL','PRESIDENTE','VICE_PRESIDENTE',
          'SECRETARIO','ASSISTENTE_SECRETARIO','TESOUREIRO','ASSISTENTE_TESOUREIRO')
      ORDER BY CASE cl.codigo
        WHEN 'DIRETOR_ESPIRITUAL' THEN 1 WHEN 'PRESIDENTE' THEN 2
        WHEN 'VICE_PRESIDENTE' THEN 3 WHEN 'SECRETARIO' THEN 4
        WHEN 'ASSISTENTE_SECRETARIO' THEN 5 WHEN 'TESOUREIRO' THEN 6
        WHEN 'ASSISTENTE_TESOUREIRO' THEN 7 ELSE 99 END, mcu.data_inicio DESC
      LIMIT 1
    ) cargo ON TRUE
    WHERE mu.unidade_id=CAST(:u AS bigint)
      -- Para chamadas antigas, preserva quem era membro na epoca, mesmo que
      -- o status geral tenha sido desativado depois do fim do vinculo.
      AND (m.status='ATIVO' OR mu.data_fim IS NOT NULL)
      AND (mu.ativo=TRUE OR mu.data_fim IS NOT NULL)
      AND (mu.data_inicio IS NULL OR mu.data_inicio<=CAST(:dia AS date))
      AND (mu.data_fim IS NULL OR mu.data_fim>=CAST(:dia AS date))
      AND cat.codigo IN ('ATIVO_COM_PROMESSA','ATIVO_SEM_PROMESSA')
    ORDER BY m.id, mu.principal DESC, mu.id DESC`, {u:unidadeId,dia});
}

async function membrosSalvos(chamadaId: string, transaction?: Transaction): Promise<MembroBanco[]> {
  return consulta<MembroBanco>(`
    SELECT fm.membro_id::text AS "membroId", p.nome,
      cat.nome AS "categoriaNome", fm.cargo_id::text AS "cargoId",
      cl.codigo AS "cargoCodigo", cl.nome AS "cargoNome",
      fm.situacao, fm.observacao
    FROM legio.frequencia_vp_membro fm
    JOIN legio.frequencia_vp_chamada ch ON ch.id=fm.chamada_id
    JOIN legio.membro m ON m.id=fm.membro_id
    JOIN legio.pessoa p ON p.id=m.pessoa_id
    LEFT JOIN legio.cargo_legionario cl ON cl.id=fm.cargo_id
    LEFT JOIN LATERAL (
      SELECT cm.nome
      FROM legio.membro_unidade mu
      LEFT JOIN legio.categoria_membro cm ON cm.id=mu.categoria_membro_id
      WHERE mu.membro_id=fm.membro_id AND mu.unidade_id=fm.unidade_id
        AND (mu.data_inicio IS NULL OR mu.data_inicio<=ch.data_reuniao)
        AND (mu.data_fim IS NULL OR mu.data_fim>=ch.data_reuniao)
      ORDER BY mu.principal DESC, mu.id DESC LIMIT 1
    ) cat ON TRUE
    WHERE fm.chamada_id=CAST(:id AS bigint)
    ORDER BY p.nome, fm.membro_id`,{id:chamadaId},transaction);
}

function reunirMembros(atuais: MembroDaData[], salvos: MembroBanco[], itensAntigos: ItemBanco[]): MembroVice[] {
  const todos=new Map<string,MembroVice>();
  const legado=new Map(itensAntigos.filter(i=>i.membroId).map(i=>[i.membroId!,i]));
  for(const m of atuais) {
    const anterior=legado.get(m.membroId);
    todos.set(m.membroId,{
      ...m,
      // Valor inicial somente para uma pessoa ainda sem resposta registrada.
      // Se a situacao salva for NULL, respeita-se o branco explicitamente informado.
      situacao: anterior ? anterior.situacao :
        (m.cargoCodigo === 'DIRETOR_ESPIRITUAL' ? 'J' : null),
      observacao:anterior?.observacao??''
    });
  }
  // Preserva o historico ja gravado, mesmo que um vinculo tenha se encerrado.
  for(const m of salvos) {
    todos.set(m.membroId,{
      membroId:m.membroId,nome:m.nome,categoriaNome:m.categoriaNome,
      cargoId:m.cargoId,cargoCodigo:m.cargoCodigo,cargoNome:m.cargoNome,
      situacao:m.situacao,observacao:m.observacao??''
    });
  }
  const ordem=new Map(CARGOS_VICE.map((c,i)=>[c.codigo,i]));
  return [...todos.values()].sort((a,b)=>
    (ordem.get(a.cargoCodigo as CodigoCargoVice)??99)
     -(ordem.get(b.cargoCodigo as CodigoCargoVice)??99)
      || a.nome.localeCompare(b.nome,'pt-BR'));
}

async function cabecalho(unidadeId: string, dia: string, transaction?: Transaction): Promise<CabecalhoBanco|null> {
  const linhas = await consulta<CabecalhoBanco>(`
    SELECT c.id::text AS id, c.numero_chamada AS "numeroChamada", c.situacao,
           c.observacao, c.versao, c.updated_at::text AS "updatedAt",
           c.concluida_em::text AS "concluidaEm", p.nome AS responsavel
    FROM legio.frequencia_vp_chamada c
    LEFT JOIN legio.usuario u ON u.id=c.usuario_atualizacao_id
    LEFT JOIN legio.pessoa p ON p.id=u.pessoa_id
    WHERE c.unidade_id=CAST(:u AS bigint) AND c.data_reuniao=CAST(:dia AS date)`, { u: unidadeId, dia }, transaction);
  return linhas[0] ?? null;
}
async function itensDaChamada(chamadaId: string, transaction?: Transaction): Promise<ItemBanco[]> {
  return consulta<ItemBanco>(`
    SELECT i.unidade_representada_id::text AS "unidadeId",
      ul.nome AS "unidadeNome", tu.codigo AS "unidadeTipo",
      sl.nome AS ra, mun.nome AS municipio, uf.sigla AS uf,
      i.cargo_id::text AS "cargoId", cl.codigo AS "cargoCodigo",
      i.membro_id::text AS "membroId", p.nome AS "nomeOficial",
      i.situacao, i.observacao
    FROM legio.frequencia_vp_item i
    JOIN legio.unidade_legionaria ul ON ul.id=i.unidade_representada_id
    JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id
    JOIN legio.cargo_legionario cl ON cl.id=i.cargo_id
    LEFT JOIN legio.membro m ON m.id=i.membro_id
    LEFT JOIN legio.pessoa p ON p.id=m.pessoa_id
    LEFT JOIN legio.municipio mun ON mun.id=ul.municipio_id
    LEFT JOIN legio.uf uf ON uf.id=mun.id_uf
    LEFT JOIN legio.subdivisao_local sl ON sl.id=ul.subdivisao_local_id
    WHERE i.chamada_id=CAST(:id AS bigint)`, { id: chamadaId }, transaction);
}

/** Para chamadas gravadas, preserva unidades e nomes historicos mesmo se a filiacao mudar. */
function unirUnidadesHistoricas(atuais: Unidade[], itens: ItemBanco[]): Unidade[] {
  const mapa = new Map(atuais.map(u => [u.id, { ...u }]));
  for (const item of itens) {
    const anterior = mapa.get(item.unidadeId);
    mapa.set(item.unidadeId, {
      id: item.unidadeId,
      nome: item.unidadeNome || anterior?.nome || 'Unidade histórica',
      tipo: item.unidadeTipo || anterior?.tipo || 'UNIDADE',
      ra: item.ra ?? anterior?.ra ?? null,
      municipio: item.municipio ?? anterior?.municipio ?? null,
      uf: item.uf ?? anterior?.uf ?? null
    });
  }
  return [...mapa.values()];
}

export async function consultarChamada(usuarioId: string, unidadeIdValor: unknown, dataValor: unknown): Promise<ChamadaVice> {
  const unidadeId=id(unidadeIdValor,'Unidade'); const dia=data(dataValor);
  await autorizar(usuarioId,unidadeId);
  const atuais = await unidadesDaChamada(unidadeId);
  if (!atuais.some(u=>u.id===unidadeId)) throw new HttpError(404,'Unidade inativa ou nao encontrada.');
  const [cab, sugeridos, vicePresidenteAtivo] = await Promise.all([
    cabecalho(unidadeId,dia),
    consulta<{ proximo: number }>(`SELECT COALESCE(MAX(numero_chamada),0)::integer + 1 AS proximo
      FROM legio.frequencia_vp_chamada WHERE unidade_id=CAST(:u AS bigint)`, {u:unidadeId}),
    buscarVicePresidenteAtivo(unidadeId)
  ]);
  const [itens, cargoIds] = await Promise.all([
    cab ? itensDaChamada(cab.id) : Promise.resolve([] as ItemBanco[]),
    idsDosCargos()
  ]);
  const modo = atuais.find(u=>u.id===unidadeId)?.tipo==='PRAESIDIUM' ? 'MEMBROS' : 'CARGOS';
  const [atuaisMembros, salvos] = modo==='MEMBROS' ? await Promise.all([
    membrosDoPraesidium(unidadeId,dia),
    cab ? membrosSalvos(cab.id) : Promise.resolve([] as MembroBanco[])
  ]) : [[],[]] as [MembroDaData[],MembroBanco[]];
  const membros = modo==='MEMBROS' ? reunirMembros(atuaisMembros,salvos,itens) : [];
  const unidades = modo==='MEMBROS' ? [] : unirUnidadesHistoricas(atuais,itens);
  const oficiais = await oficiaisDaData(unidades.map(u=>u.id),dia);
  const existentes = new Map(itens.map(i=>[`${i.unidadeId}:${i.cargoId}`,i]));
  const linhas: LinhaVice[] = unidades.map(unidade => {
    const cargos = unidade.tipo === 'PRAESIDIUM'
      ? CARGOS_VICE.filter(c => CARGOS_PRAESIDIUM.has(c.codigo))
      : CARGOS_VICE;
    return { ...unidade, propria: unidade.id === unidadeId,
      celulas: cargos.map(c => {
        const cargoId = cargoIds.get(c.codigo)!;
        const chave = `${unidade.id}:${cargoId}`;
        const gravado = existentes.get(chave);
        const oficial = oficiais.get(`${unidade.id}:${c.codigo}`);
        return {
          cargoId, cargoCodigo: c.codigo, cargoNome: c.nome, cargoBreve: c.breve,
          membroId: gravado ? gravado.membroId : (oficial?.membroId ?? null),
          nomeOficial: gravado ? gravado.nomeOficial : (oficial?.nome ?? null),
          // J e sugerido para Diretores Espirituais novos.
          // Uma resposta ja gravada, inclusive NULL, nunca e sobrescrita.
          situacao: gravado ? gravado.situacao :
            (c.codigo === 'DIRETOR_ESPIRITUAL' ? 'J' : null),
          observacao: gravado?.observacao ?? ''
        };
      })
    };
  });
  return { unidadeId, dataReuniao:dia, modo, membros, numeroChamada:cab?.numeroChamada ?? (sugeridos[0]?.proximo ?? 1),
    situacao: cab?.situacao ?? 'NOVA', observacao:cab?.observacao ?? '', versao:cab?.versao ?? 0,
    atualizadoEm:cab?.updatedAt ?? null, responsavel:cab?.responsavel ?? null,
    vicePresidenteAtivo,
    concluidaEm:cab?.concluidaEm ?? null, linhas };
}

export async function salvarChamada(usuarioId: string, body: {
  unidadeId?: unknown; dataReuniao?: unknown; numeroChamada?: unknown;
  observacao?: unknown; versao?: unknown; concluir?: unknown;
  registros?: unknown; membros?: unknown;
}): Promise<ChamadaVice> {
  const unidadeId=id(body.unidadeId,'Unidade'); const dia=data(body.dataReuniao);
  const n=numero(body.numeroChamada);
  const observacao=descricao(body.observacao,2000);
  const v=Number(body.versao);
  if (!Number.isSafeInteger(v) || v<0) throw new HttpError(400,'Versao da chamada invalida.');
  if (!Array.isArray(body.registros) || body.registros.length > 2000)
    throw new HttpError(400,'A chamada deve conter ate 2000 campos de frequencia.');
  if (body.membros !== undefined && (!Array.isArray(body.membros) || body.membros.length>2000))
    throw new HttpError(400,'Limite de 2000 membros por chamada.');
  await autorizar(usuarioId,unidadeId);
  const atuais=await unidadesDaChamada(unidadeId);
  if (!atuais.some(u=>u.id===unidadeId)) throw new HttpError(404,'Unidade nao encontrada.');
  const existente = await cabecalho(unidadeId,dia);
  const historicos = existente ? await itensDaChamada(existente.id) : [];
  const propria=atuais.find(u=>u.id===unidadeId);
  const modo=propria?.tipo==='PRAESIDIUM' ? 'MEMBROS' : 'CARGOS';
  if (modo==='MEMBROS' && !Array.isArray(body.membros))
    throw new HttpError(400,'Envie a lista nominal de membros para o Praesidium.');
  if (modo==='MEMBROS' && body.registros.length)
    throw new HttpError(400,'Praesidium exige chamada nominal por membro, nao por cargo.');
  if (modo==='CARGOS' && Array.isArray(body.membros) && body.membros.length)
    throw new HttpError(400,'Os conselhos registram esta chamada por cargo.');
  const unidades=unirUnidadesHistoricas(atuais,historicos);
  const mapaUnidades=new Map(unidades.map(u=>[u.id,u]));
  const [oficiais, cargoIds] = await Promise.all([
    oficiaisDaData(unidades.map(u=>u.id),dia), idsDosCargos()
  ]);
  const codigosPorId = new Map([...cargoIds].map(([cod, valor]) => [valor,cod]));
  const vistos=new Set<string>();
  const entradas=body.registros as RegistroViceInput[];
  const validados=(modo==='CARGOS' ? entradas : []).map(r => {
    const u=id(r.unidadeId,'Unidade representada');
    const cargoId=id(r.cargoId,'Cargo');
    const cargo=codigosPorId.get(cargoId);
    const unidade=mapaUnidades.get(u);
    if (!cargo || !unidade || (unidade.tipo==='PRAESIDIUM' && !CARGOS_PRAESIDIUM.has(cargo)))
      throw new HttpError(400,'Registro fora da unidade/cargo permitido nesta chamada.');
    const chave=`${u}:${cargoId}`;
    if (vistos.has(chave)) throw new HttpError(400,'Cargo duplicado na chamada.');
    vistos.add(chave);
    const raw=r.situacao===null || r.situacao==='' || r.situacao===undefined ? null : String(r.situacao);
    if (raw!==null && !OPCOES.has(raw)) throw new HttpError(400,'Situacao invalida: utilize C, J, V, F ou deixe em branco.');
    const oficial=oficiais.get(`${u}:${cargo}`);
    return { unidadeId:u, cargoId, membroId:oficial?.membroId??null,
      situacao:raw as SituacaoVice, observacao:descricao(r.observacao,500) || null };
  });
  let membrosValidados:Array<MembroVice> = [];
  if(modo==='MEMBROS') {
    const [cadastro, jaSalvos] = await Promise.all([
      membrosDoPraesidium(unidadeId,dia),
      existente ? membrosSalvos(existente.id) : Promise.resolve([] as MembroBanco[])
    ]);
    const permitidos = new Map(reunirMembros(cadastro,jaSalvos,historicos).map(m=>[m.membroId,m]));
    if (!permitidos.size) throw new HttpError(400,
      'Nenhum membro ativo cadastrado no Praesidium para esta reuniao. Cadastre os membros primeiro.');
    const usados=new Set<string>();
    membrosValidados=(body.membros as RegistroMembroInput[]).map(r=>{
      const membroId=id(r.membroId,'Membro');
      const anterior=permitidos.get(membroId);
      if(!anterior) throw new HttpError(400,'Membro nao cadastrado como ativo neste Praesidium e data.');
      if(usados.has(membroId)) throw new HttpError(400,'Membro duplicado na chamada.');
      usados.add(membroId);
      const situacao=r.situacao===null||r.situacao===''||r.situacao===undefined
        ? null : String(r.situacao);
      if(situacao!==null&&!OPCOES.has(situacao))
        throw new HttpError(400,'Situacao invalida: use C, J, V ou F.');
      return {...anterior,situacao:situacao as SituacaoVice,observacao:descricao(r.observacao,500)};
    });
    // Impede omissao involuntaria dos membros existentes do formulario.
    if(usados.size!==permitidos.size) throw new HttpError(400,
      'Lista de membros incompleta. Reabra a chamada antes de salvar.');
  }
  await sequelize.transaction(async transaction => {
    // Serializa operacoes concorrentes da mesma unidade e data, inclusive primeiro cadastro.
    await consulta(`SELECT pg_advisory_xact_lock(hashtext(CAST(:chave AS text))) AS ok`,
      { chave:`VP:${unidadeId}:${dia}` },transaction);
    await consulta(`INSERT INTO legio.frequencia_vp_chamada
      (unidade_id,data_reuniao,numero_chamada,observacao,usuario_cadastro_id,usuario_atualizacao_id)
      VALUES (CAST(:u AS bigint),CAST(:dia AS date),:numero,:obs,CAST(:usuario AS bigint),CAST(:usuario AS bigint))
      ON CONFLICT (unidade_id,data_reuniao) DO NOTHING RETURNING id::text`,
      {u:unidadeId,dia,numero:n,obs:observacao,usuario:usuarioId}, transaction);
    const atuais=await consulta<{id:string;versao:number;situacao:string}>(`
      SELECT id::text,versao,situacao FROM legio.frequencia_vp_chamada
      WHERE unidade_id=CAST(:u AS bigint) AND data_reuniao=CAST(:dia AS date) FOR UPDATE`,
      {u:unidadeId,dia},transaction);
    const atual=atuais[0];
    if (!atual) throw new HttpError(500,'Falha ao inicializar a chamada.');
    if (atual.situacao==='CONCLUIDA') throw new HttpError(409,'Chamada concluida. Reabra com justificativa antes de editar.');
    if (atual.versao!==v) throw new HttpError(409,'Outra pessoa alterou a chamada. Recarregue antes de salvar.');
    const anteriores=await itensDaChamada(atual.id,transaction);
    const membrosAnteriores=await membrosSalvos(atual.id,transaction);
    let registros=validados;
    if(modo==='CARGOS') {
      const antigo=new Map(anteriores.map(r=>[`${r.unidadeId}:${r.cargoId}`,r]));
      registros=validados.map(r=>{
        const anterior=antigo.get(`${r.unidadeId}:${r.cargoId}`);
        return {...r,membroId:anterior?.membroId??r.membroId};
      });
      await consulta(`DELETE FROM legio.frequencia_vp_item
        WHERE chamada_id=CAST(:id AS bigint) RETURNING id`,{id:atual.id},transaction);
      if(registros.length) await consulta(`INSERT INTO legio.frequencia_vp_item
        (chamada_id,unidade_representada_id,cargo_id,membro_id,situacao,observacao)
        SELECT CAST(:id AS bigint),CAST(r."unidadeId" AS bigint),
          CAST(r."cargoId" AS smallint),CAST(r."membroId" AS bigint),
          r.situacao,r.observacao
        FROM jsonb_to_recordset(CAST(:registros AS jsonb)) AS r(
          "unidadeId" text,"cargoId" text,"membroId" text,
          situacao text,observacao text) RETURNING id`,
        {id:atual.id,registros:JSON.stringify(registros)},transaction);
    } else {
      const antigo=new Map(membrosAnteriores.map(m=>[m.membroId,m]));
      const membrosFinal=membrosValidados.map(m=>{
        const anterior=antigo.get(m.membroId);
        return anterior ? {...m,cargoId:anterior.cargoId,
          cargoCodigo:anterior.cargoCodigo,cargoNome:anterior.cargoNome} : m;
      });
      await consulta(`DELETE FROM legio.frequencia_vp_membro
        WHERE chamada_id=CAST(:id AS bigint) RETURNING id`,{id:atual.id},transaction);
      if(membrosFinal.length) await consulta(`INSERT INTO legio.frequencia_vp_membro
        (chamada_id,unidade_id,membro_id,cargo_id,situacao,observacao)
        SELECT CAST(:id AS bigint),CAST(:unidade AS bigint),CAST(r."membroId" AS bigint),
          CAST(r."cargoId" AS smallint),r.situacao,r.observacao
        FROM jsonb_to_recordset(CAST(:membros AS jsonb)) AS r(
          "membroId" text,"cargoId" text,situacao text,observacao text) RETURNING id`,
        {id:atual.id,unidade:unidadeId,membros:JSON.stringify(membrosFinal)},transaction);
    }
    const concluir=body.concluir===true;
    await consulta(`UPDATE legio.frequencia_vp_chamada SET numero_chamada=:numero,
      observacao=:obs, versao=versao+1, updated_at=CURRENT_TIMESTAMP,
      situacao=:situacao, usuario_atualizacao_id=CAST(:usuario AS bigint),
      usuario_conclusao_id=CASE WHEN :concluir THEN CAST(:usuario AS bigint) ELSE NULL END,
      concluida_em=CASE WHEN :concluir THEN CURRENT_TIMESTAMP ELSE NULL END
      WHERE id=CAST(:id AS bigint) RETURNING id`,
      { id:atual.id,numero:n,obs:observacao,usuario:usuarioId,
        situacao:concluir?'CONCLUIDA':'RASCUNHO',concluir },transaction);
    await consulta(`INSERT INTO legio.frequencia_vp_auditoria
      (chamada_id,usuario_id,acao,versao_anterior,versao_nova,dados_anteriores,dados_posteriores)
      VALUES (CAST(:id AS bigint),CAST(:usuario AS bigint),:acao,:v,:nova,
        CAST(:antes AS jsonb),CAST(:depois AS jsonb)) RETURNING id`,
      {id:atual.id,usuario:usuarioId,acao:concluir?'CONCLUIR':'SALVAR',v,nova:v+1,
       antes:JSON.stringify({
         registros:anteriores.map(x=>({unidadeId:x.unidadeId,cargoId:x.cargoId,
           membroId:x.membroId,situacao:x.situacao,observacao:x.observacao})),
         membros:membrosAnteriores.map(x=>({membroId:x.membroId,cargoId:x.cargoId,
           situacao:x.situacao,observacao:x.observacao}))
       }),
       depois:JSON.stringify({numeroChamada:n,observacao,
         registros:modo==='CARGOS'?registros:[],
         membros:modo==='MEMBROS'?membrosValidados.map(x=>({
           membroId:x.membroId,cargoId:x.cargoId,
           situacao:x.situacao,observacao:x.observacao})):[]})},transaction);
  }).catch((erro: unknown) => {
    const e=erro as { original?:{code?:string};parent?:{code?:string} };
    if (e.original?.code==='23505'||e.parent?.code==='23505')
      throw new HttpError(409,'Numero de chamada ja utilizado nesta unidade.');
    throw erro;
  });
  return consultarChamada(usuarioId,unidadeId,dia);
}

export async function reabrirChamada(usuarioId: string, body: {
  unidadeId?:unknown;dataReuniao?:unknown;versao?:unknown;justificativa?:unknown;
}): Promise<ChamadaVice> {
  const u=id(body.unidadeId,'Unidade');const dia=data(body.dataReuniao);
  const justificativa=descricao(body.justificativa,1000);
  if (justificativa.length<10) throw new HttpError(400,'Informe a justificativa da reabertura (minimo 10 caracteres).');
  const v=Number(body.versao);
  if (!Number.isSafeInteger(v)||v<0) throw new HttpError(400,'Versao invalida.');
  await autorizar(usuarioId,u);
  await sequelize.transaction(async transaction => {
    const rows=await consulta<{id:string;versao:number;situacao:string}>(`
      SELECT id::text,versao,situacao FROM legio.frequencia_vp_chamada
      WHERE unidade_id=CAST(:u AS bigint) AND data_reuniao=CAST(:dia AS date) FOR UPDATE`,{u,dia},transaction);
    const a=rows[0];
    if (!a || a.situacao!=='CONCLUIDA') throw new HttpError(409,'Somente chamadas concluidas podem ser reabertas.');
    if (a.versao!==v) throw new HttpError(409,'Chamada alterada. Atualize a tela.');
    await consulta(`UPDATE legio.frequencia_vp_chamada SET situacao='RASCUNHO',
      versao=versao+1, usuario_atualizacao_id=CAST(:usuario AS bigint),
      usuario_conclusao_id=NULL, concluida_em=NULL, updated_at=CURRENT_TIMESTAMP
      WHERE id=CAST(:id AS bigint) RETURNING id`,{usuario:usuarioId,id:a.id},transaction);
    await consulta(`INSERT INTO legio.frequencia_vp_auditoria
      (chamada_id,usuario_id,acao,justificativa,versao_anterior,versao_nova)
      VALUES (CAST(:id AS bigint),CAST(:usuario AS bigint),'REABRIR',:motivo,:v,:nova) RETURNING id`,
      {id:a.id,usuario:usuarioId,motivo:justificativa,v,nova:v+1},transaction);
  });
  return consultarChamada(usuarioId,u,dia);
}
