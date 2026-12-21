import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

export type AgendaItemInput = {
  id?: string;
  secao: 'PAUTA' | 'ANEXO';
  titulo: string;
  conteudoHtml?: string;
  obrigatorio?: boolean;
  exibirNumero?: boolean;
  quebraPaginaAntes?: boolean;
};
export type AgendaPayload = {
  idUnidade?: string;
  numeroAgenda?: number;
  dataReuniao?: string;
  horaReuniao?: string | null;
  observacao?: string | null;
  versao?: number;
  itens?: AgendaItemInput[];
};
type Row = Record<string, unknown>;

/** Permite somente formatação simples; remove atributos, URLs e conteúdo executável.
 * Em produção, pode-se substituir por sanitizador HTML consolidado após instalação da dependência.
 */
function sanitize(value: unknown): string {
  const html=String(value??'');
  if (html.length > 120000) throw new HttpError(400,'Conteúdo HTML muito extenso.');
  // Não permitir HTML arbitrário nesta primeira versão. O front-end envia marcas simples.
  // Descarta blocos perigosos, inclusive conteúdo entre as tags.
  const withoutDangerous=html.replace(/<(script|style|iframe|object|svg|math|template|form|textarea|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
    .replace(/<(script|style|iframe|object|svg|math|template|form|textarea|button)\b[^>]*\/?>/gi,'');
  return withoutDangerous.replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (whole, tag: string) => {
    const allowed=new Set(['p','br','strong','b','em','i','u','s','ul','ol','li','blockquote','div','span']);
    if(!allowed.has(tag.toLowerCase())) return '';
    return /^<\//.test(whole) ? `</${tag.toLowerCase()}>` : (tag.toLowerCase()==='br'?'<br>':`<${tag.toLowerCase()}>`);
  }).replace(/<!--[\s\S]*?-->/g,'');
}
const toId = (v: unknown, label='Identificador') => {
  const s=String(v ?? '').trim();
  if (!/^[1-9]\d*$/.test(s)) throw new HttpError(400, `${label} inválido.`);
  return s;
};
const toDate = (v: unknown) => {
  const s=String(v??'');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400,'Data inválida.');
  const [ano,mes,dia]=s.split('-').map(Number); const dt=new Date(Date.UTC(ano,mes-1,dia));
  if(dt.getUTCFullYear()!==ano||dt.getUTCMonth()!==mes-1||dt.getUTCDate()!==dia) throw new HttpError(400,'Data inexistente.');
  return s;
};
const toTime = (v: unknown): string|null => {
  if(v===undefined || v===null || v==='') return null;
  const s=String(v);
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new HttpError(400,'Horário inválido.');
  return s;
};
type Permissao = {podeLer:boolean;podeEditar:boolean;acessoDireto:boolean};

/** Perfil global validado no banco, nunca a partir de informação fornecida pelo navegador. */
async function ehPlatformOwner(usuarioId:string,tx?:Transaction):Promise<boolean> {
  const [r]=await sequelize.query<{autorizado:boolean}>(`
    SELECT EXISTS (
      SELECT 1 FROM legio.usuario u
      JOIN legio.usuario_perfil_global upg ON upg.usuario_id=u.id
      JOIN legio.perfil_acesso pa ON pa.id=upg.perfil_id
      WHERE u.id=CAST(:usuarioId AS bigint) AND u.status='ATIVO'
        AND pa.ativo=TRUE AND pa.escopo='GLOBAL' AND pa.codigo='PLATFORM_OWNER'
    ) AS autorizado
  `,{replacements:{usuarioId},type:QueryTypes.SELECT,transaction:tx});
  return r?.autorizado===true;
}

/** Verifica o vínculo somente quando o usuário não é proprietário da plataforma.
 * Ancestrais são apenas leitura de agendas FECHADAS.
 */
async function permissao(usuarioId:string,unidadeId:string,tx?:Transaction):Promise<Permissao> {
  if(await ehPlatformOwner(usuarioId,tx)) {
    // Evita percorrer toda a árvore hierárquica para o PLATFORM_OWNER.
    const [existe]=await sequelize.query<{ok:boolean}>(`
      SELECT EXISTS(SELECT 1 FROM legio.unidade_legionaria
       WHERE id=CAST(:unidadeId AS bigint) AND ativo=TRUE) AS ok
    `,{replacements:{unidadeId},type:QueryTypes.SELECT,transaction:tx});
    return {podeLer:existe?.ok===true,podeEditar:existe?.ok===true,acessoDireto:existe?.ok===true};
  }
  const [r]=await sequelize.query<{direto:boolean;editar:boolean;ascendente:boolean}>(`
    WITH RECURSIVE diretas AS (
      SELECT DISTINCT up.unidade_id AS id
      FROM legio.usuario_unidade_perfil up
      JOIN legio.usuario u ON u.id=up.usuario_id AND u.status='ATIVO'
      JOIN legio.perfil_acesso pa ON pa.id=up.perfil_id AND pa.ativo=TRUE AND pa.escopo='UNIDADE'
      JOIN legio.unidade_legionaria ul ON ul.id=up.unidade_id AND ul.ativo=TRUE
      WHERE up.usuario_id=CAST(:usuarioId AS bigint) AND up.ativo=TRUE
    ), ascendentes AS (
      SELECT ul.id,ul.unidade_superior_id,ARRAY[ul.id]::bigint[] AS caminho
      FROM legio.unidade_legionaria ul JOIN diretas d ON d.id=ul.id
      UNION ALL
      SELECT pai.id,pai.unidade_superior_id,a.caminho||pai.id
      FROM ascendentes a
      JOIN legio.unidade_legionaria pai ON pai.id=a.unidade_superior_id AND pai.ativo=TRUE
      WHERE NOT pai.id=ANY(a.caminho) AND cardinality(a.caminho)<32
    )
    SELECT
      EXISTS(SELECT 1 FROM diretas WHERE id=CAST(:unidadeId AS bigint)) AS direto,
      EXISTS(SELECT 1 FROM ascendentes WHERE id=CAST(:unidadeId AS bigint)) AS ascendente,
      EXISTS(SELECT 1 FROM legio.usuario_unidade_perfil up
        JOIN legio.perfil_acesso pa ON pa.id=up.perfil_id AND pa.ativo=TRUE AND pa.escopo='UNIDADE'
        WHERE up.usuario_id=CAST(:usuarioId AS bigint)
          AND up.unidade_id=CAST(:unidadeId AS bigint)
          AND up.ativo=TRUE AND pa.codigo IN ('ADMIN_UNIDADE','OPERADOR')) AS editar
  `,{replacements:{usuarioId,unidadeId},type:QueryTypes.SELECT,transaction:tx});
  return {podeLer:r?.ascendente===true,podeEditar:r?.editar===true,acessoDireto:r?.direto===true};
}

async function gestor(usuarioId:string,unidadeId:string,tx?:Transaction){
  const p=await permissao(usuarioId,unidadeId,tx);
  if(!p.podeEditar)throw new HttpError(403,'Somente os administradores e operadores desta unidade podem alterar sua agenda.');
}
async function leitura(usuarioId:string,unidadeId:string,situacao:string,tx?:Transaction):Promise<Permissao>{
  const p=await permissao(usuarioId,unidadeId,tx);
  if(!p.podeLer || (!p.acessoDireto && situacao!=='FECHADA'))
    throw new HttpError(403,'Agenda indisponível para esta unidade ou ainda não fechada.');
  return p;
}

/** Consulta rápida para Owner: lê diretamente unidade_legionaria, sem CTE recursiva.
 * Outros usuários: apenas unidades vinculadas e conselhos superiores em leitura.
 */
export async function unidades(usuarioId:string) {
  const owner=await ehPlatformOwner(usuarioId);
  const projecao=`
    SELECT ul.id::text AS id,ul.nome,tu.codigo AS tipo,tu.nome AS "tipoNome",
      sl.nome AS "subdivisaoLocalNome",m.nome AS "municipioNome",uf.sigla AS "ufSigla",
      ul.email AS "email",ul.site AS "site",
      COALESCE(NULLIF(BTRIM(ul.cep), ''), NULLIF(BTRIM(i.codigo_postal), '')) AS "cep",
      COALESCE(NULLIF(BTRIM(ul.logradouro), ''), NULLIF(BTRIM(i.logradouro), '')) AS "logradouro",
      COALESCE(NULLIF(BTRIM(ul.numero_logradouro), ''), NULLIF(BTRIM(i.numero_logradouro), '')) AS "numeroLogradouro",
      COALESCE(NULLIF(BTRIM(ul.complemento), ''), NULLIF(BTRIM(i.complemento), '')) AS "complemento",
      COALESCE(NULLIF(BTRIM(ul.bairro), ''), NULLIF(BTRIM(i.bairro), '')) AS "bairro",`;
  const joins=`
    FROM legio.unidade_legionaria ul
    JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id
    LEFT JOIN legio.igreja i ON i.id=ul.igreja_id
    LEFT JOIN legio.municipio m ON m.id=ul.municipio_id
    LEFT JOIN legio.uf uf ON uf.id=m.id_uf
    LEFT JOIN legio.subdivisao_local sl ON sl.id=ul.subdivisao_local_id
      AND sl.municipio_id=ul.municipio_id`;
  if(owner){
    return sequelize.query<{
      id:string;nome:string;tipo:string;tipoNome:string;subdivisaoLocalNome:string|null;
      municipioNome:string|null;ufSigla:string|null;
      email:string|null;site:string|null;cep:string|null;logradouro:string|null;
      numeroLogradouro:string|null;complemento:string|null;bairro:string|null;
      podeEditar:boolean;acessoDireto:boolean;
    }>(`${projecao}
      TRUE AS "podeEditar",TRUE AS "acessoDireto"
      ${joins}
      WHERE ul.ativo=TRUE
      ORDER BY tu.ordem_hierarquica NULLS LAST,tu.nome,ul.nome,
        uf.sigla NULLS LAST,m.nome NULLS LAST,sl.nome NULLS LAST,ul.id
    `,{type:QueryTypes.SELECT});
  }
  return sequelize.query<{
    id:string;nome:string;tipo:string;tipoNome:string;subdivisaoLocalNome:string|null;
    municipioNome:string|null;ufSigla:string|null;
      email:string|null;site:string|null;cep:string|null;logradouro:string|null;
      numeroLogradouro:string|null;complemento:string|null;bairro:string|null;
      podeEditar:boolean;acessoDireto:boolean;
  }>(`
    WITH RECURSIVE diretas AS (
      SELECT DISTINCT up.unidade_id AS id
      FROM legio.usuario_unidade_perfil up
      JOIN legio.usuario u ON u.id=up.usuario_id AND u.status='ATIVO'
      JOIN legio.perfil_acesso pa ON pa.id=up.perfil_id AND pa.escopo='UNIDADE' AND pa.ativo=TRUE
      JOIN legio.unidade_legionaria ul ON ul.id=up.unidade_id AND ul.ativo=TRUE
      WHERE up.usuario_id=CAST(:usuarioId AS bigint) AND up.ativo=TRUE
    ), ascendentes AS (
      SELECT ul.id,ul.unidade_superior_id,ARRAY[ul.id]::bigint[] AS caminho
      FROM legio.unidade_legionaria ul JOIN diretas d ON d.id=ul.id
      UNION ALL
      SELECT sup.id,sup.unidade_superior_id,a.caminho||sup.id
      FROM ascendentes a
      JOIN legio.unidade_legionaria sup ON sup.id=a.unidade_superior_id AND sup.ativo=TRUE
      WHERE NOT sup.id=ANY(a.caminho) AND cardinality(a.caminho)<32
    )
    ${projecao}
      (d.id IS NOT NULL) AS "acessoDireto",
      EXISTS(SELECT 1 FROM legio.usuario_unidade_perfil up
        JOIN legio.perfil_acesso pa ON pa.id=up.perfil_id
          AND pa.ativo=TRUE AND pa.escopo='UNIDADE'
        WHERE up.usuario_id=CAST(:usuarioId AS bigint)
          AND up.unidade_id=ul.id AND up.ativo=TRUE
          AND pa.codigo IN ('ADMIN_UNIDADE','OPERADOR')) AS "podeEditar"
    ${joins}
    JOIN (SELECT DISTINCT id FROM ascendentes) a ON a.id=ul.id
    LEFT JOIN diretas d ON d.id=ul.id
    WHERE ul.ativo=TRUE
    ORDER BY (d.id IS NULL),tu.ordem_hierarquica NULLS LAST,tu.nome,ul.nome,
      uf.sigla NULLS LAST,m.nome NULLS LAST,sl.nome NULLS LAST,ul.id
  `,{replacements:{usuarioId},type:QueryTypes.SELECT});
}
/** Agenda seguinte: calendário validado no servidor e contador num_ult_ata. */
type DadosPeriodicidade = {
  diaReuniaoNome:string|null; horario:string|null; ultimoNumero:number|null;
  tipoCodigo:string; ultimaData:string|null; maiorAgenda:number; quantidade:number;
};
function normalizarDiaSemana(texto:string):number|null{
 const t=texto.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
 const dias:[string,number][]=[['DOMINGO',0],['SEGUNDA',1],['TERCA',2],['QUARTA',3],['QUINTA',4],['SEXTA',5],['SABADO',6]];
 return dias.find(([n])=>t.includes(n))?.[1]??null;
}
function padraoReuniao(texto:string|null):{semana:number|null;dia:number;semanal:boolean}|null{
 if(!texto)return null;
 const t=texto.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
 const dia=normalizarDiaSemana(t);if(dia===null)return null;
 const numerico=t.match(/(?:^|\s)([1-5])\s*(?:[º°ªO.]|\s|$)/);
 const ordinais=['PRIMEIR','SEGUND','TERCEIR','QUART','QUINT'];
 const ordinal=numerico?Number(numerico[1]):ordinais.findIndex(x=>t.includes(x))+1;
 if(t.includes('ULTIM'))return {semana:-1,dia,semanal:false};
 if(ordinal>=1&&ordinal<=5)return {semana:ordinal,dia,semanal:false};
 // Sem ordinal é reunião semanal; isso inclui Praesidia com dia fixo.
 return {semana:null,dia,semanal:true};
}
function isoDia(data:Date):string{return data.toISOString().slice(0,10);}
function proximaOcorrencia(padrao:{semana:number|null;dia:number;semanal:boolean},referencia:string,mesSolicitado?:string):string|null{
 const inicio=new Date(`${referencia}T00:00:00Z`);
 if(Number.isNaN(inicio.getTime()))return null;
 if(padrao.semanal){
  if(mesSolicitado){
   const primeiro=new Date(`${mesSolicitado}-01T00:00:00Z`);
   const deslocamento=(padrao.dia-primeiro.getUTCDay()+7)%7;
   primeiro.setUTCDate(1+deslocamento);
   return isoDia(primeiro);
  }
  const salto=(padrao.dia-inicio.getUTCDay()+7)%7 || 7;
  inicio.setUTCDate(inicio.getUTCDate()+salto);return isoDia(inicio);
 }
 const inicioMes=mesSolicitado?new Date(`${mesSolicitado}-01T00:00:00Z`):new Date(Date.UTC(inicio.getUTCFullYear(),inicio.getUTCMonth(),1));
 for(let i=0;i<24;i++){
  const ano=inicioMes.getUTCFullYear(),mes=inicioMes.getUTCMonth();
  const primeiro=new Date(Date.UTC(ano,mes,1));
  const ultimo=new Date(Date.UTC(ano,mes+1,0));
  const diaMes=padrao.semana===-1
    ? ultimo.getUTCDate()-((ultimo.getUTCDay()-padrao.dia+7)%7)
    : 1+((padrao.dia-primeiro.getUTCDay()+7)%7)+7*((padrao.semana??1)-1);
  if(diaMes<=ultimo.getUTCDate()){
   const candidata=new Date(Date.UTC(ano,mes,diaMes));
   if(mesSolicitado||candidata.getTime()>inicio.getTime())return isoDia(candidata);
  }
  inicioMes.setUTCMonth(inicioMes.getUTCMonth()+1);
 }
 return null;
}
async function dadosPeriodicidade(idUnidade:string,tx?:Transaction):Promise<DadosPeriodicidade>{
 const [dados]=await sequelize.query<DadosPeriodicidade>(`
 SELECT dr.nome AS "diaReuniaoNome",
   to_char(ul.horario_inicio_reuniao,'HH24:MI') AS "horario",
   CASE WHEN NULLIF(TRIM(ul.num_ult_ata::text),'') ~ '^[0-9]+$'
     THEN ul.num_ult_ata::integer ELSE NULL END AS "ultimoNumero",
   tu.codigo AS "tipoCodigo",
   (SELECT MAX(a.data_reuniao)::text FROM legio.agenda_reuniao a
    WHERE a.id_unidade=ul.id AND a.ativo=TRUE) AS "ultimaData",
   (SELECT COALESCE(MAX(a.numero_agenda),0) FROM legio.agenda_reuniao a
    WHERE a.id_unidade=ul.id) AS "maiorAgenda",
   (SELECT COUNT(*)::integer FROM legio.agenda_reuniao a
    WHERE a.id_unidade=ul.id) AS "quantidade"
 FROM legio.unidade_legionaria ul
 JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id
 LEFT JOIN legio.dia_reuniao dr ON dr.id=ul.dia_reuniao
 WHERE ul.id=CAST(:idUnidade AS bigint) AND ul.ativo=TRUE
 LIMIT 1`,{replacements:{idUnidade},type:QueryTypes.SELECT,transaction:tx});
 if(!dados)throw new HttpError(404,'Unidade legionária não encontrada ou inativa.');
 return dados;
}
function proximoNumero(d:DadosPeriodicidade):number{
 return Math.max(Number(d.ultimoNumero??0),Number(d.maiorAgenda??0))+1;
}
export async function sugestao(usuarioId:string,idUnidade:string,mesReferencia?:string){
 idUnidade=toId(idUnidade,'Unidade');await gestor(usuarioId,idUnidade);
 if(mesReferencia && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(mesReferencia))
   throw new HttpError(400,'Mês de referência inválido. Informe AAAA-MM.');
 const dados=await dadosPeriodicidade(idUnidade);
 const padrao=padraoReuniao(dados.diaReuniaoNome);
 const hoje=isoDia(new Date());
 // Primeira sugestão após a última agenda; sem histórico, a partir de hoje.
 const referencia=dados.ultimaData && dados.ultimaData>hoje?dados.ultimaData:hoje;
 const dataSugerida=padrao?proximaOcorrencia(padrao,referencia,mesReferencia):null;
 return {numeroAgenda:proximoNumero(dados),dataReuniao:dataSugerida,
   horaReuniao:dados.horario?.slice(0,5)??null,
   diaReuniaoNome:dados.diaReuniaoNome,
   podeEditarNumeroInicial:Number(dados.quantidade)===0,
   aviso:padrao?null:'Não foi possível interpretar a periodicidade cadastrada; informe a data manualmente.'};
}
async function obterCabecalho(id:string,tx?:Transaction,lock=false){
 const rows=await sequelize.query<Row>(`SELECT id::text AS id, id_unidade::text AS "idUnidade", numero_agenda AS "numeroAgenda", data_reuniao::text AS "dataReuniao", to_char(hora_reuniao,'HH24:MI') AS "horaReuniao", situacao, observacao, versao, ativo FROM legio.agenda_reuniao WHERE id=CAST(:id AS bigint) ${lock?'FOR UPDATE':''}`,{replacements:{id},type:QueryTypes.SELECT,transaction:tx});
 if(!rows[0]||rows[0].ativo!==true) throw new HttpError(404,'Agenda não encontrada.');
 return rows[0];
}
async function getItens(id:string,tx?:Transaction){
 return sequelize.query<Row>(`SELECT id::text AS id, secao, ordem, titulo, conteudo_html AS "conteudoHtml", obrigatorio, exibir_numero AS "exibirNumero", quebra_pagina_antes AS "quebraPaginaAntes" FROM legio.agenda_reuniao_itens WHERE agenda_reuniao_id=CAST(:id AS bigint) AND ativo=TRUE ORDER BY CASE secao WHEN 'PAUTA' THEN 0 ELSE 1 END,ordem`,{replacements:{id},type:QueryTypes.SELECT,transaction:tx});
}
export async function listar(usuarioId:string,idUnidade:string){
 idUnidade=toId(idUnidade,'Unidade');
 const perm=await permissao(usuarioId,idUnidade);
 if(!perm.podeLer)throw new HttpError(403,'Sem acesso à unidade.');
 return sequelize.query<Row>(`SELECT a.id::text AS id, a.id_unidade::text AS "idUnidade", a.numero_agenda AS "numeroAgenda", a.data_reuniao::text AS "dataReuniao", to_char(a.hora_reuniao,'HH24:MI') AS "horaReuniao", a.situacao,a.versao,a.created_at::text AS "createdAt" FROM legio.agenda_reuniao a WHERE a.id_unidade=CAST(:idUnidade AS bigint) AND a.ativo=TRUE AND (:direto OR a.situacao='FECHADA') ORDER BY a.numero_agenda DESC LIMIT 150`,{replacements:{idUnidade,direto:perm.acessoDireto},type:QueryTypes.SELECT});
}
export async function obter(usuarioId:string,id:string){
 id=toId(id); const a=await obterCabecalho(id); const acesso=await leitura(usuarioId,String(a.idUnidade),String(a.situacao));
 return {...a,podeEditar:acesso.podeEditar,itens:await getItens(id)};
}
function validarItens(itens:AgendaItemInput[]):AgendaItemInput[]{
 if(!Array.isArray(itens)||itens.length>150)throw new HttpError(400,'Quantidade de itens inválida (máximo 150).');
 return itens.map(i=>{
   const titulo=String(i.titulo??'').trim();
   if(!['PAUTA','ANEXO'].includes(i.secao)||!titulo||titulo.length>300)throw new HttpError(400,'Título ou seção do item inválido.');
   const html=sanitize(i.conteudoHtml);
   if(html.length>100000)throw new HttpError(400,'Conteúdo do item excede o limite.');
   return {...i,secao:i.secao,titulo,conteudoHtml:html,obrigatorio:!!i.obrigatorio,exibirNumero:i.exibirNumero!==false,quebraPaginaAntes:!!i.quebraPaginaAntes};
 });
}
async function salvarItens(agendaId:string, itens:AgendaItemInput[], usuarioId:string, tx:Transaction){
 const normalizados=validarItens(itens);
 await sequelize.query(`SET CONSTRAINTS legio.uq_agenda_reuniao_item_ordem DEFERRED`,{transaction:tx});
 // Reutiliza os identificadores dos itens existentes, preservando autoria de cadastro.
 const atuais=await getItens(agendaId,tx);
 const idsExistentes=new Set(atuais.map(i=>String(i.id)));
 const idsInformados=new Set<string>();
 for(const item of normalizados){
  if(item.id){
   if(!idsExistentes.has(String(item.id))||idsInformados.has(String(item.id)))throw new HttpError(400,'Identificador de item inválido ou repetido.');
   idsInformados.add(String(item.id));
  }
 }
 const idsRemover=atuais.map(i=>String(i.id)).filter(id=>!idsInformados.has(id));
 if(idsRemover.length)await sequelize.query(`DELETE FROM legio.agenda_reuniao_itens WHERE id IN (:idsRemover) AND agenda_reuniao_id=CAST(:agendaId AS bigint)`,{replacements:{idsRemover,agendaId},transaction:tx});
 const ordens:{PAUTA:number;ANEXO:number}={PAUTA:0,ANEXO:0};
 for(const item of normalizados){
  const ordem=++ordens[item.secao];
  const replacements={agendaId,id:item.id,secao:item.secao,ordem,titulo:item.titulo,conteudoHtml:item.conteudoHtml,obrigatorio:item.obrigatorio,exibirNumero:item.exibirNumero,quebraPaginaAntes:item.quebraPaginaAntes,usuarioId};
  if(item.id){
   await sequelize.query(`UPDATE legio.agenda_reuniao_itens SET secao=:secao,ordem=:ordem,titulo=:titulo,conteudo_html=:conteudoHtml,obrigatorio=:obrigatorio,exibir_numero=:exibirNumero,quebra_pagina_antes=:quebraPaginaAntes,usuario_alteracao_id=CAST(:usuarioId AS bigint) WHERE id=CAST(:id AS bigint) AND agenda_reuniao_id=CAST(:agendaId AS bigint)`,{replacements,transaction:tx});
  }else{
   await sequelize.query(`INSERT INTO legio.agenda_reuniao_itens(agenda_reuniao_id,secao,ordem,titulo,conteudo_html,obrigatorio,exibir_numero,quebra_pagina_antes,usuario_cadastro_id) VALUES(CAST(:agendaId AS bigint),:secao,:ordem,:titulo,:conteudoHtml,:obrigatorio,:exibirNumero,:quebraPaginaAntes,CAST(:usuarioId AS bigint))`,{replacements,transaction:tx});
  }
 }
}
const PR=[
'ORAÇÕES INICIAIS','LEITURA ESPIRITUAL','LEITURA DA ATA','INSTRUÇÃO PERMANENTE','ACOLHIDA AOS CONVIDADOS','CHAMADA','RECRUTAMENTO','RELATÓRIOS DOS TRABALHOS','CATENA LEGIONIS','ALLOCUTIO','COLETA SECRETA','ESTUDO DO MANUAL','RELATÓRIO DO TESOUREIRO','RELATÓRIO DA CURIA','DISTRIBUIÇÃO DOS TRABALHOS','OUTROS ASSUNTOS','ORAÇÕES FINAIS E ORAÇÃO DE BEATIFICAÇÃO DE FRANK DUFF'];
const CO=[
'ORAÇÕES INICIAIS DA TESSERA','LEITURA ESPIRITUAL','LEITURA DA ATA','ACOLHIDA AOS CONVIDADOS/NOVOS OFICIAIS','CHAMADA / NOMEAÇÃO / RATIFICAÇÕES','CORRESPONDÊNCIA','RELATÓRIOS QUE SERÃO ENTREGUES','RELATÓRIOS QUE SERÃO AVALIADOS','SOLENIDADES E EVENTOS LEGIONÁRIOS','CATENA LEGIONIS','ALLOCUTIO','COLETA SECRETA / CONTRIBUIÇÕES / TESOURARIA','ORIENTAÇÕES DO CONSELHO','SUGESTÕES DO TRABALHO','TRABALHOS / VISITAS','BOLETIM CONCILIUM LEGIONIS MARIAE','ASSUNTOS DIVERSOS','PRÓXIMAS REUNIÕES','ORAÇÕES FINAIS E ORAÇÃO PELA BEATIFICAÇÃO DE FRANK DUFF','ANIVERSARIANTES DO MÊS'];
export async function modelos(usuarioId:string,idUnidade:string){
 idUnidade=toId(idUnidade,'Unidade'); await gestor(usuarioId,idUnidade);
 const tipos=await sequelize.query<{codigo:string}>(`SELECT t.codigo FROM legio.unidade_legionaria u JOIN legio.tipo_unidade t ON t.id=u.tipo_unidade_id WHERE u.id=CAST(:idUnidade AS bigint)`,{replacements:{idUnidade},type:QueryTypes.SELECT});
 if(!tipos[0])throw new HttpError(404,'Unidade não encontrada.');
 const pr=['PRAESIDIUM','VELITE','VELITES','PATRICIO','PATRICIOS'].includes(tipos[0].codigo.toUpperCase());
 const arr=pr?PR:CO;
 const pauta = arr.map((titulo,i)=>({secao:'PAUTA' as const,titulo,conteudoHtml:'',obrigatorio:pr?[0,1,2,3,8,9,10,16].includes(i):false,exibirNumero:true,quebraPaginaAntes:false}));
 // O verso é uma seção independente, não numerada, iniciada em nova página.
 return [...pauta,{
   secao:'ANEXO' as const, titulo:'RELATÓRIOS QUE SERÃO AVALIADOS',
   conteudoHtml:'', obrigatorio:false, exibirNumero:false, quebraPaginaAntes:true
 }];
}
export async function criar(usuarioId:string, input:AgendaPayload){
 const idUnidade=toId(input.idUnidade,'Unidade');const dataReuniao=toDate(input.dataReuniao);const horaReuniao=toTime(input.horaReuniao);
 return sequelize.transaction(async tx=>{
  await gestor(usuarioId,idUnidade,tx);
  await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext('legio.agenda_reuniao'), hashtext(:idUnidade))`,{replacements:{idUnidade},transaction:tx});
  const dados=await dadosPeriodicidade(idUnidade,tx);
  const proximo=proximoNumero(dados);
  const numeroAgenda=input.numeroAgenda===undefined?proximo:Number(input.numeroAgenda);
  if(!Number.isSafeInteger(numeroAgenda)||numeroAgenda<=0||numeroAgenda>2147483647)
    throw new HttpError(400,'Número da agenda inválido.');
  if(Number(dados.quantidade)>0 && numeroAgenda!==proximo)
    throw new HttpError(409,`O próximo número desta unidade deve ser ${proximo}.`);
  // Apenas a primeira agenda permite acertar o número histórico informado pela unidade.
  if(Number(dados.quantidade)===0 && numeroAgenda<=Number(dados.maiorAgenda))
    throw new HttpError(409,'Número de agenda já utilizado.');
  const created=await sequelize.query<{id:string}>(`INSERT INTO legio.agenda_reuniao(id_unidade,numero_agenda,data_reuniao,hora_reuniao,situacao,observacao,usuario_cadastro_id) VALUES(CAST(:idUnidade AS bigint),:numeroAgenda,:dataReuniao,:horaReuniao,'RASCUNHO',:observacao,CAST(:usuarioId AS bigint)) RETURNING id::text`,{replacements:{idUnidade,numeroAgenda,dataReuniao,horaReuniao,observacao:input.observacao??null,usuarioId},transaction:tx,type:QueryTypes.SELECT});
  const id=created[0].id;
  await salvarItens(id,input.itens??[],usuarioId,tx);
  return {id,numeroAgenda};
 });
}
export async function duplicar(usuarioId:string,id:string,dataReuniao:string,horaReuniao?:string|null){
 id=toId(id); dataReuniao=toDate(dataReuniao);const hora=toTime(horaReuniao);
 return sequelize.transaction(async tx=>{
  const origem=await obterCabecalho(id,tx);const unidadeId=String(origem.idUnidade);
  await gestor(usuarioId,unidadeId,tx);
  await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext('legio.agenda_reuniao'), hashtext(:unidadeId))`,{replacements:{unidadeId},transaction:tx});
  const dados=await dadosPeriodicidade(unidadeId,tx);
  const numeroAgenda=proximoNumero(dados);
  const novos=await sequelize.query<{id:string}>(`INSERT INTO legio.agenda_reuniao(id_unidade,numero_agenda,data_reuniao,hora_reuniao,situacao,usuario_cadastro_id) VALUES(CAST(:unidadeId AS bigint),:numeroAgenda,:dataReuniao,:hora,'RASCUNHO',CAST(:usuarioId AS bigint)) RETURNING id::text`,{replacements:{unidadeId,numeroAgenda,dataReuniao,hora,usuarioId},type:QueryTypes.SELECT,transaction:tx});
  const idNovo=novos[0].id;
  await sequelize.query(`INSERT INTO legio.agenda_reuniao_itens(agenda_reuniao_id,secao,ordem,titulo,conteudo_html,obrigatorio,exibir_numero,quebra_pagina_antes,usuario_cadastro_id) SELECT CAST(:idNovo AS bigint),secao,ordem,titulo,conteudo_html,obrigatorio,exibir_numero,quebra_pagina_antes,CAST(:usuarioId AS bigint) FROM legio.agenda_reuniao_itens WHERE agenda_reuniao_id=CAST(:id AS bigint) AND ativo=TRUE`,{replacements:{idNovo,id,usuarioId},transaction:tx});
  return {id:idNovo,numeroAgenda};
 });
}
export async function atualizar(usuarioId:string,id:string,input:AgendaPayload){
 id=toId(id);
 return sequelize.transaction(async tx=>{
  const atual=await obterCabecalho(id,tx,true);
  await gestor(usuarioId,String(atual.idUnidade),tx);
  if(atual.situacao!=='RASCUNHO')throw new HttpError(409,'Agenda fechada não pode ser editada.');
  if(!Number.isInteger(input.versao)||Number(input.versao)!==Number(atual.versao))throw new HttpError(409,'A agenda foi modificada em outra sessão. Recarregue.');
  const dataReuniao=toDate(input.dataReuniao);const horaReuniao=toTime(input.horaReuniao);
  if(!Array.isArray(input.itens))throw new HttpError(400,'Informe os itens da agenda.');
  const dados=await dadosPeriodicidade(String(atual.idUnidade),tx);
  const numeroAgenda=input.numeroAgenda===undefined?Number(atual.numeroAgenda):Number(input.numeroAgenda);
  if(!Number.isSafeInteger(numeroAgenda)||numeroAgenda<=0||numeroAgenda>2147483647)
    throw new HttpError(400,'Número da agenda inválido.');
  if(numeroAgenda!==Number(atual.numeroAgenda) && Number(dados.quantidade)!==1)
    throw new HttpError(409,'A alteração manual do número é permitida somente na primeira agenda da unidade.');
  await salvarItens(id,input.itens,usuarioId,tx);
  await sequelize.query(`UPDATE legio.agenda_reuniao SET numero_agenda=:numeroAgenda,data_reuniao=:dataReuniao,hora_reuniao=:horaReuniao,observacao=:observacao,usuario_alteracao_id=CAST(:usuarioId AS bigint) WHERE id=CAST(:id AS bigint)`,{replacements:{id,numeroAgenda,dataReuniao,horaReuniao,observacao:input.observacao??null,usuarioId},transaction:tx});
  return {id};
 });
}
export async function fechar(usuarioId:string,id:string,versao:number){
 id=toId(id);
 return sequelize.transaction(async tx=>{
  const atual=await obterCabecalho(id,tx,true);
  await gestor(usuarioId,String(atual.idUnidade),tx);
  if(atual.situacao!=='RASCUNHO')throw new HttpError(409,'Agenda já fechada.');
  if(!Number.isInteger(versao)||versao!==Number(atual.versao))throw new HttpError(409,'A agenda mudou. Recarregue antes de fechar.');
  const itens=await getItens(id,tx);
  if(!itens.some(i=>i.secao==='PAUTA'))throw new HttpError(400,'Inclua pelo menos um item na pauta.');
  await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext('legio.agenda_reuniao'), hashtext(:unidadeId))`,{replacements:{unidadeId:String(atual.idUnidade)},transaction:tx});
  await sequelize.query(`UPDATE legio.agenda_reuniao SET situacao='FECHADA',fechado_em=CURRENT_TIMESTAMP,fechado_por_usuario_id=CAST(:usuarioId AS bigint),usuario_alteracao_id=CAST(:usuarioId AS bigint) WHERE id=CAST(:id AS bigint)`,{replacements:{id,usuarioId},transaction:tx});
  // Este contador é atualizado apenas ao FECHAR. Evita retrocesso ao fechar agenda antiga.
  await sequelize.query(`UPDATE legio.unidade_legionaria
     SET num_ult_ata=GREATEST(COALESCE(num_ult_ata,0),:numeroAgenda)
     WHERE id=CAST(:unidadeId AS bigint)`,
    {replacements:{unidadeId:String(atual.idUnidade),numeroAgenda:Number(atual.numeroAgenda)},transaction:tx});
  return {id};
 });
}
