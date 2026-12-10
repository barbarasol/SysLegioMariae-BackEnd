import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

export type Estrutura = {
  id: string;
  estruturaSuperiorId: string | null;
  tipoCodigo: string;
  tipoNome: string;
  nome: string;
  sigla: string | null;
  paisNome: string | null;
  ufSigla: string | null;
  municipioNome: string | null;
  responsavelNome: string | null;
  telefone: string | null;
  email: string | null;
  site: string | null;
  observacao: string | null;
  ativo: boolean;
};

const CAMPOS = `e.id::text AS "id", e.estrutura_superior_id::text AS "estruturaSuperiorId",
 e.tipo_codigo AS "tipoCodigo", t.nome AS "tipoNome", e.nome, e.sigla,
 e.pais_nome AS "paisNome", e.uf_sigla AS "ufSigla", e.municipio_nome AS "municipioNome",
 e.responsavel_nome AS "responsavelNome", e.telefone, e.email, e.site, e.observacao, e.ativo`;
const TABELAS = `FROM legio.estrutura_eclesiastica e JOIN legio.estrutura_eclesiastica_tipo t ON t.codigo=e.tipo_codigo`;

type Entrada = Omit<Estrutura, 'id' | 'tipoNome'>;
const CAMPOS_EDITAVEIS = ['estruturaSuperiorId','tipoCodigo','nome','sigla','paisNome','ufSigla',
 'municipioNome','responsavelNome','telefone','email','site','observacao','ativo'] as const;
function texto(obj: Record<string, unknown>, chave: string, max: number, obrigatorio = false): string | null {
  const value = obj[chave];
  if (value === null || value === undefined || value === '') {
    if (obrigatorio) throw new HttpError(400, `Informe ${chave}.`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `Campo inválido: ${chave}.`);
  const resultado = value.trim();
  if (obrigatorio && !resultado) throw new HttpError(400, `Informe ${chave}.`);
  if (resultado.length > max) throw new HttpError(400, `${chave} excede ${max} caracteres.`);
  return resultado || null;
}
function id(valor: unknown, nome: string): string {
  if (typeof valor !== 'string' || !/^[1-9]\d*$/.test(valor)) throw new HttpError(400, `${nome} inválido.`);
  return valor;
}
function entrada(payload: unknown): Entrada {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(400,'Dados inválidos.');
  const p = payload as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!CAMPOS_EDITAVEIS.includes(k as typeof CAMPOS_EDITAVEIS[number])) {
    throw new HttpError(400, `Campo não permitido: ${k}.`);
  }
  const superior = p['estruturaSuperiorId'];
  if (superior !== null && superior !== undefined && superior !== '' &&
      (typeof superior !== 'string' || !/^[1-9]\d*$/.test(superior))) throw new HttpError(400,'Estrutura superior inválida.');
  if (p['ativo'] !== undefined && typeof p['ativo'] !== 'boolean') throw new HttpError(400,'Situação inválida.');
  return {
    estruturaSuperiorId: superior ? String(superior) : null,
    tipoCodigo: texto(p,'tipoCodigo',45,true)!, nome: texto(p,'nome',250,true)!,
    sigla: texto(p,'sigla',40), paisNome: texto(p,'paisNome',100),
    ufSigla: texto(p,'ufSigla',8), municipioNome: texto(p,'municipioNome',160),
    responsavelNome: texto(p,'responsavelNome',200), telefone: texto(p,'telefone',40),
    email: texto(p,'email',200), site: texto(p,'site',300),
    observacao: texto(p,'observacao',20000), ativo: (p['ativo'] as boolean | undefined) ?? true
  };
}

export async function listarTipos() {
  return sequelize.query<{ codigo: string; nome: string }>(
    `SELECT codigo, nome FROM legio.estrutura_eclesiastica_tipo WHERE ativo=true ORDER BY ordem, nome`,
    { type: QueryTypes.SELECT });
}
export async function listar() {
  return sequelize.query<Estrutura>(`SELECT ${CAMPOS} ${TABELAS} ORDER BY e.nome, e.id`,
    { type: QueryTypes.SELECT });
}
export async function criar(payload: unknown) {
  const p = entrada(payload);
  const rows = await sequelize.query<{ id: string }>(`
    INSERT INTO legio.estrutura_eclesiastica
    (estrutura_superior_id,tipo_codigo,nome,sigla,pais_nome,uf_sigla,municipio_nome,
     responsavel_nome,telefone,email,site,observacao,ativo)
    VALUES (CAST(:estruturaSuperiorId AS bigint),:tipoCodigo,:nome,:sigla,:paisNome,:ufSigla,:municipioNome,
            :responsavelNome,:telefone,:email,:site,:observacao,:ativo) RETURNING id::text`,
    { replacements: { ...p }, type: QueryTypes.SELECT });
  return rows[0];
}
export async function atualizar(idValor: unknown, payload: unknown) {
  const identificador = id(idValor,'Identificador');
  const p = entrada(payload);
  const rows = await sequelize.query<{ id: string }>(`
    UPDATE legio.estrutura_eclesiastica SET
      estrutura_superior_id=CAST(:estruturaSuperiorId AS bigint), tipo_codigo=:tipoCodigo, nome=:nome,
      sigla=:sigla,pais_nome=:paisNome,uf_sigla=:ufSigla,municipio_nome=:municipioNome,
      responsavel_nome=:responsavelNome,telefone=:telefone,email=:email,site=:site,
      observacao=:observacao,ativo=:ativo
    WHERE id=CAST(:id AS bigint) RETURNING id::text`,
    { replacements: { ...p, id: identificador }, type: QueryTypes.SELECT });
  if (!rows[0]) throw new HttpError(404,'Estrutura não encontrada.');
  return rows[0];
}
