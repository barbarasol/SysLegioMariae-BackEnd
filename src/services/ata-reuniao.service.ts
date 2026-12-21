import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../config/database.js';
import { HttpError } from '../utils/http-error.js';

/**
 * Integração das atas: sem tabela filha. Usa as tabelas de Agenda e da Chamada.
 * Normaliza as diferenças de nomenclatura da agenda por JSONB; não edita as fontes.
 */
export type AtaSituacao = 'RASCUNHO' | 'CONCLUIDA';
export type AtaResumo = {id:string; unidadeId:string; agendaId:string; numeroAta:number; dataReuniao:string; horaInicio:string|null; horaFim:string|null; situacao:AtaSituacao; versao:number};
export type LinhaChamada = {unidadeId:string; unidadeNome:string; unidadeTipo:string; localizacao:string; cargos:Array<{codigo:string; sigla:string; situacao:string|null}>};
export type ChamadaAta = {id:string|null; situacao:string|null; cabecalho:string; linhas:LinhaChamada[]; totalMarcacoes:number; aviso:string|null};
export type AtaDetalhe = AtaResumo & {textoCabecalho:string; textoFim:string; chamada:ChamadaAta; chamadaHtmlFechamento:string|null; podeEditar:boolean; createdAt:string; updateAt:string};

type Obj = Record<string,unknown>;
type AtaDb = {id:string; unidadeId:string; agendaId:string; numeroAta:number; dataReuniao:string; horaInicio:string|null; horaFim:string|null; situacao:AtaSituacao; textoCabecalho:string; textoFim:string; chamadaHtmlFechamento:string|null; versao:number; createdAt:string; updateAt:string};
const pegar=(o:Obj,...chaves:string[]):string=>{for(const chave of chaves){if(o[chave]!=null) return String(o[chave]);}return '';};
const escapar=(s:unknown):string=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const numero=(v:unknown,nome='Número'):number=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<1||n>2147483647)throw new HttpError(400,`${nome} inválido.`);return n;};
const id=(v:unknown,nome='Identificador'):string=>{const s=String(v??'');if(!/^[1-9]\d*$/.test(s))throw new HttpError(400,`${nome} inválido.`);return s;};
/** Horário local da reunião (HH:MM). Mantém a data vinculada à agenda. */
const hora=(v:unknown, obrigatorio:boolean, nome:string):string|null=>{
 if(v===null||v===undefined||String(v).trim()===''){
  if(obrigatorio)throw new HttpError(400,`${nome} é obrigatório.`);
  return null;
 }
 const valor=String(v).trim();
 if(!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(valor))throw new HttpError(400,`${nome} inválido. Informe HH:MM.`);
 return valor.slice(0,5);
};
const data=(v:unknown):string=>{const s=String(v??'').slice(0,10);const d=/^\d{4}-\d{2}-\d{2}$/.test(s)?new Date(`${s}T12:00:00Z`):null;if(!d||Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==s)throw new HttpError(422,'Data de reunião inválida.');return s;};
async function sql<T extends object>(query:string,replacements:Record<string,unknown>={},transaction?:Transaction):Promise<T[]>{return sequelize.query<T>(query,{type:QueryTypes.SELECT,replacements,transaction});}

/** Acesso direto: owner, presidente/secretários vigentes, ADMIN_UNIDADE ou OPERADOR. */
async function autorizar(usuarioId:string,unidadeId:string,escrita:boolean):Promise<void>{
 const r=await sql<{ok:boolean}>(`
 SELECT EXISTS(SELECT 1 FROM legio.usuario u
 JOIN legio.unidade_legionaria ul ON ul.id=CAST(:unidade AS bigint) AND ul.ativo=TRUE
 WHERE u.id=CAST(:usuario AS bigint) AND u.status='ATIVO' AND (
   EXISTS(SELECT 1 FROM legio.usuario_perfil_global g JOIN legio.perfil_acesso p ON p.id=g.perfil_id
     WHERE g.usuario_id=u.id AND p.ativo=TRUE AND p.escopo='GLOBAL' AND p.codigo='PLATFORM_OWNER')
   OR EXISTS(SELECT 1 FROM legio.usuario_unidade_perfil pp JOIN legio.perfil_acesso p ON p.id=pp.perfil_id
     WHERE pp.usuario_id=u.id AND pp.unidade_id=ul.id AND pp.ativo=TRUE AND pp.revogado_em IS NULL
       AND p.ativo=TRUE AND p.codigo IN ('ADMIN_UNIDADE','OPERADOR'))
   OR EXISTS(SELECT 1 FROM legio.membro m JOIN legio.membro_cargo_unidade mc ON mc.membro_id=m.id
     JOIN legio.cargo_legionario c ON c.id=mc.cargo_id
     WHERE m.pessoa_id=u.pessoa_id AND mc.unidade_id=ul.id AND mc.ativo=TRUE
       AND mc.data_inicio<=CURRENT_DATE AND (mc.data_fim IS NULL OR mc.data_fim>=CURRENT_DATE)
       AND c.codigo IN ('PRESIDENTE','SECRETARIO','ASSISTENTE_SECRETARIO'${escrita?'':",'VICE_PRESIDENTE'"}))
 )) AS ok`,{usuario:id(usuarioId,'Usuário'),unidade:id(unidadeId,'Unidade')});
 if(!r[0]?.ok)throw new HttpError(403,'Sem permissão para esta ata.');
}

/** Normaliza o cadastro de agenda por id, sem pressupor o nome de seu identificador de unidade. */
async function origemAgenda(agendaId:string):Promise<{unidadeId:string;dataReuniao:string;numeroAgenda:number;hora:string;itens:Obj[]}>{
 const rows=await sql<{dados:Obj}>(`SELECT to_jsonb(a) AS dados FROM legio.agenda_reuniao a WHERE a.id=CAST(:id AS bigint)`,{id:id(agendaId,'Agenda')});
 const a=rows[0]?.dados; if(!a)throw new HttpError(404,'Agenda não encontrada.');
 const unidadeId=id(pegar(a,'id_unidade','unidade_id','id_unidade_legionaria'),'Unidade da agenda');
 const dataReuniao=data(pegar(a,'data_reuniao'));
 const numeroAgenda=numero(pegar(a,'numero_agenda','numero_reuniao','numero'),'Número da agenda');
 const hora=pegar(a,'hora_reuniao','horario_reuniao');
 const itens=await sql<{dados:Obj}>(`
 SELECT to_jsonb(i) AS dados FROM legio.agenda_reuniao_itens i
 WHERE COALESCE(NULLIF(to_jsonb(i)->>'agenda_reuniao_id',''),NULLIF(to_jsonb(i)->>'agenda_id',''),NULLIF(to_jsonb(i)->>'id_agenda_reuniao',''))= :id
 ORDER BY CASE WHEN COALESCE(to_jsonb(i)->>'ordem','') ~ '^\\d+$' THEN (to_jsonb(i)->>'ordem')::integer ELSE 0 END,i.id`,{id:agendaId});
 return {unidadeId,dataReuniao,numeroAgenda,hora,itens:itens.map(i=>i.dados)};
}

/** Aceita somente a formatação rica necessária para a ata; texto é escapado no servidor. */
function textoSeguro(valor:unknown):string{
 const html=String(valor??'').trim();if(html.length>120000)throw new HttpError(400,'O campo da ata excede 120.000 caracteres.');
 // Limita tags e atributos. O cliente também sanitiza na visualização.
 return html.replace(/<!--[\s\S]*?-->/g,'')
   .replace(/<(script|style|iframe|object|embed|svg|math|form)[\s\S]*?<\/\1\s*>/gi,'')
   .replace(/<\/?([^\s>]+)(?:\s[^>]*)?>/g,(tag,_nome:string)=>{
     const m=/^<\s*(\/?)\s*([a-z][a-z0-9]*)\s*\/?\s*>$/i.exec(tag);
     return m&&['p','div','br','strong','b','em','i','u','ul','ol','li'].includes(m[2].toLowerCase())
       ? `<${m[1]}${m[2].toLowerCase()}>` : '';
   });
}
function plain(html:string):string{return html.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();}
function padraoCabecalho(origem:Awaited<ReturnType<typeof origemAgenda>>,nome:string):string{
 const dataBr=origem.dataReuniao.split('-').reverse().join('/');
 const abertura=origem.itens.filter(i=>pegar(i,'secao').toUpperCase()!=='ANEXO');
 const ponto=abertura.findIndex(i=>/CHAMADA|FREQU[EÊ]NCIA/i.test(pegar(i,'titulo','titulo_item')));
 const iniciais=ponto>=0?abertura.slice(0,ponto):abertura.slice(0,Math.min(abertura.length,5));
 const lista=iniciais.map(i=>{
   const titulo=pegar(i,'titulo','titulo_item');const descricao=plain(pegar(i,'conteudo_html','conteudoHtml','conteudo'));
   return `<p><strong>${escapar(titulo)}.</strong>${descricao?' '+escapar(descricao):''} [Revisar o ocorrido na reunião.]</p>`;
 }).join('');
 return `<p>Aos ${escapar(dataBr)}, às ${escapar(origem.hora.slice(0,5))}, reuniu-se a unidade ${escapar(nome)}. [Confirmar local, presentes e abertura.]</p>${lista}<p>Em seguida, procedeu-se à chamada dos oficiais e representantes, registrada no quadro a seguir.</p>`;
}
function padraoFim(origem:Awaited<ReturnType<typeof origemAgenda>>):string{
 const pauta=origem.itens.filter(i=>pegar(i,'secao').toUpperCase()!=='ANEXO');
 const ponto=pauta.findIndex(i=>/CHAMADA|FREQU[EÊ]NCIA/i.test(pegar(i,'titulo','titulo_item')));
 const itens=pauta.slice(ponto>=0?ponto+1:Math.min(pauta.length,5));
 const textos=itens.map(i=>{
   const titulo=pegar(i,'titulo','titulo_item');const descricao=plain(pegar(i,'conteudo_html','conteudoHtml','conteudo'));
   return `<p><strong>${escapar(titulo)}.</strong>${descricao?' '+escapar(descricao):''} [Registrar o que efetivamente ocorreu e as deliberações.]</p>`;
 }).join('');
 return `${textos}<p>Às [informar horário], encerraram-se os trabalhos, sendo lavrada a presente ata, que, após leitura e aprovação, será assinada na forma regulamentar.</p>`;
}
const nomeUnidade=async(u:string):Promise<string>=>{const r=await sql<{nome:string;tipo:string}>(`SELECT ul.nome,tu.nome AS tipo FROM legio.unidade_legionaria ul JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id WHERE ul.id=CAST(:u AS bigint)`,{u});return r[0]?`${r[0].tipo} ${r[0].nome}`:'Unidade';};

/** Lê a chamada CONCLUÍDA da data/unidade; devolve lacunas sem inventar presença. */
async function chamadaDaReuniao(unidadeId:string,dia:string,chamadaId?:string|null):Promise<ChamadaAta>{
 const chamadas=await sql<{id:string;situacao:string;numeroChamada:number}>(`
 SELECT c.id::text AS id,c.situacao,c.numero_chamada AS "numeroChamada"
 FROM legio.frequencia_vp_chamada c
 WHERE c.unidade_id=CAST(:u AS bigint) AND c.data_reuniao=CAST(:d AS date)
 ${chamadaId?'AND c.id=CAST(:id AS bigint)':''}
 ORDER BY c.id DESC LIMIT 1`,{u:unidadeId,d:dia,...(chamadaId?{id:chamadaId}:{})});
 const cab=chamadas[0];
 if(!cab)return {id:null,situacao:null,cabecalho:'Chamada não cadastrada para esta data.',linhas:[],totalMarcacoes:0,aviso:'Não foi localizada chamada desta unidade e data.'};
 const registros=await sql<{unidadeId:string;unidadeNome:string;unidadeTipo:string;ra:string|null;municipio:string|null;uf:string|null;cargoCodigo:string;cargoNome:string;situacao:string|null}>(`
 SELECT i.unidade_representada_id::text AS "unidadeId",ul.nome AS "unidadeNome",tu.codigo AS "unidadeTipo",
 sl.nome AS ra,m.nome AS municipio,uf.sigla AS uf,
 cl.codigo AS "cargoCodigo",cl.nome AS "cargoNome",i.situacao
 FROM legio.frequencia_vp_item i
 JOIN legio.unidade_legionaria ul ON ul.id=i.unidade_representada_id
 JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id
 JOIN legio.cargo_legionario cl ON cl.id=i.cargo_id
 LEFT JOIN legio.municipio m ON m.id=ul.municipio_id
 LEFT JOIN legio.uf uf ON uf.id=m.id_uf
 LEFT JOIN legio.subdivisao_local sl ON sl.id=ul.subdivisao_local_id
 WHERE i.chamada_id=CAST(:id AS bigint)
 ORDER BY CASE WHEN ul.id=CAST(:u AS bigint) THEN 0 ELSE 1 END,tu.codigo,uf.sigla,ul.nome,cl.id`,{id:cab.id,u:unidadeId});
 const mapa=new Map<string,LinhaChamada>();
 const cargos=['DIRETOR_ESPIRITUAL','PRESIDENTE','VICE_PRESIDENTE','SECRETARIO','ASSISTENTE_SECRETARIO','TESOUREIRO','ASSISTENTE_TESOUREIRO'];
 const siglas=['D. Esp.','Pres.','V. Pres.','1º Sec.','2º Sec.','1º Tes.','2º Tes.'];
 for(const x of registros){let l=mapa.get(x.unidadeId);if(!l){l={unidadeId:x.unidadeId,unidadeNome:x.unidadeNome,unidadeTipo:x.unidadeTipo,localizacao:[x.ra,x.municipio,x.uf].filter(Boolean).join(' — '),cargos:cargos.map((codigo,i)=>({codigo,sigla:siglas[i],situacao:null}))};mapa.set(x.unidadeId,l);}const c=l.cargos.find(c=>c.codigo===x.cargoCodigo);if(c)c.situacao=x.situacao;}
 // Para Praesidium, contagem nominal disponível na tabela específica.
 const membros=await sql<{total:number;presentes:number}>(`SELECT COUNT(*)::integer AS total, COUNT(*) FILTER(WHERE situacao='C')::integer AS presentes
 FROM legio.frequencia_vp_membro WHERE chamada_id=CAST(:id AS bigint)`,{id:cab.id});
 const totalMarcacoes=registros.filter(x=>x.situacao!==null).length;
 return {id:cab.id,situacao:cab.situacao,cabecalho:`Chamada nº ${cab.numeroChamada} — ${dia.split('-').reverse().join('/')} — ${cab.situacao}`,linhas:[...mapa.values()],totalMarcacoes,
   aviso:cab.situacao!=='CONCLUIDA'?'A chamada ainda não foi concluída; os dados podem mudar.':
     (registros.length===0&&Number(membros[0]?.total??0)>0?`Praesidium: ${membros[0]?.presentes??0} presenças nominais registradas em ${membros[0]?.total??0} membros.`:null)};
}

const campos=`a.id::text AS id,a.unidade_id::text AS "unidadeId",a.agenda_reuniao_id::text AS "agendaId",a.numero_ata AS "numeroAta",a.data_reuniao::text AS "dataReuniao",to_char(a.hora_inicio,'HH24:MI') AS "horaInicio",to_char(a.hora_fim,'HH24:MI') AS "horaFim",a.situacao,
 a.texto_cabecalho AS "textoCabecalho",a.texto_fim AS "textoFim",a.chamada_html_fechamento AS "chamadaHtmlFechamento",a.versao,
 a.created_at::text AS "createdAt",a.update_at::text AS "updateAt"`;
export async function listarAtas(usuario:string,unidade:string):Promise<AtaResumo[]>{await autorizar(usuario,unidade,false);return sql<AtaResumo>(`
 SELECT a.id::text AS id,a.unidade_id::text AS "unidadeId",a.agenda_reuniao_id::text AS "agendaId",a.numero_ata AS "numeroAta",a.data_reuniao::text AS "dataReuniao",to_char(a.hora_inicio,'HH24:MI') AS "horaInicio",to_char(a.hora_fim,'HH24:MI') AS "horaFim",a.situacao,a.versao
 FROM legio.ata_reuniao a WHERE a.unidade_id=CAST(:u AS bigint) ORDER BY a.data_reuniao DESC,a.numero_ata DESC`,{u:unidade});}
export async function obterAta(usuario:string,ataId:string):Promise<AtaDetalhe>{
 const rows=await sql<AtaDb>(`SELECT ${campos} FROM legio.ata_reuniao a WHERE a.id=CAST(:id AS bigint)`,{id:id(ataId,'Ata')});
 const a=rows[0];if(!a)throw new HttpError(404,'Ata não encontrada.');await autorizar(usuario,a.unidadeId,false);
 let podeEditar=true;try{await autorizar(usuario,a.unidadeId,true);}catch{podeEditar=false;}
 const chamada=await chamadaDaReuniao(a.unidadeId,a.dataReuniao);
 return {...a,chamada,podeEditar:podeEditar&&a.situacao==='RASCUNHO'};
}
export async function criarRascunho(usuario:string,agendaId:string,numeroInformado?:unknown):Promise<AtaDetalhe>{
 const origem=await origemAgenda(agendaId);await autorizar(usuario,origem.unidadeId,true);
 const numeroAta=numeroInformado==null||numeroInformado===''?origem.numeroAgenda:numero(numeroInformado,'Número da ata');
 const existente=await sql<{id:string}>(`SELECT id::text AS id FROM legio.ata_reuniao WHERE agenda_reuniao_id=CAST(:a AS bigint) AND unidade_id=CAST(:u AS bigint)`,{a:agendaId,u:origem.unidadeId});
 if(existente[0])return obterAta(usuario,existente[0].id); // idempotente
 const nome=await nomeUnidade(origem.unidadeId);
 const chamada=await chamadaDaReuniao(origem.unidadeId,origem.dataReuniao);
 try{
 const criadas=await sql<{id:string}>(`INSERT INTO legio.ata_reuniao
 (unidade_id,agenda_reuniao_id,frequencia_vp_chamada_id,numero_ata,data_reuniao,hora_inicio,hora_fim,situacao,texto_cabecalho,texto_fim,usuario_cadastro_id,usuario_alteracao_id)
 VALUES (CAST(:u AS bigint),CAST(:a AS bigint),CAST(:c AS bigint),:n,CAST(:d AS date),CAST(:inicio AS time),NULL,'RASCUNHO',:cab,:fim,CAST(:usuario AS bigint),CAST(:usuario AS bigint))
 RETURNING id::text AS id`,{u:origem.unidadeId,a:agendaId,c:chamada.id,n:numeroAta,d:origem.dataReuniao,inicio:hora(origem.hora,false,'Horário inicial'),cab:padraoCabecalho(origem,nome),fim:padraoFim(origem),usuario});
 return obterAta(usuario,criadas[0].id);
 }catch(e){const erro=e as {parent?:{code?:string}};if(erro.parent?.code==='23505')throw new HttpError(409,'Já existe uma ata para essa reunião ou número nesta unidade.');throw e;}
}
export async function salvarAta(usuario:string,ataId:string,body:{textoCabecalho?:unknown;textoFim?:unknown;numeroAta?:unknown;horaInicio?:unknown;horaFim?:unknown;versao?:unknown;concluir?:boolean}):Promise<AtaDetalhe>{
 const a=await obterAta(usuario,ataId);await autorizar(usuario,a.unidadeId,true);
 if(a.situacao!=='RASCUNHO')throw new HttpError(409,'Ata concluída não pode ser editada.');
 if(!Number.isInteger(body.versao)||Number(body.versao)!==a.versao)throw new HttpError(409,'A ata foi alterada por outro usuário; recarregue.');
 const cab=textoSeguro(body.textoCabecalho);const fim=textoSeguro(body.textoFim);
 if(body.concluir&&(!plain(cab)||!plain(fim)))throw new HttpError(400,'Preencha os textos antes de concluir.');
 const n=numero(body.numeroAta,'Número da ata');
 const inicio=hora(body.horaInicio,true,'Horário de início');
 const fimHora=hora(body.horaFim,body.concluir===true,'Horário de encerramento');
 // A reunião pode terminar após a meia-noite; os horários ficam na data de origem.

 const chamada=await chamadaDaReuniao(a.unidadeId,a.dataReuniao);
 if(body.concluir&&chamada.situacao!=='CONCLUIDA')throw new HttpError(409,'Conclua a chamada de frequência antes de concluir a ata.');
 const snapshot=body.concluir?JSON.stringify(chamada):null;
 try{
 const linhas=await sql<{id:string}>(`UPDATE legio.ata_reuniao SET numero_ata=:n,texto_cabecalho=:cab,texto_fim=:fim,hora_inicio=CAST(:inicio AS time),hora_fim=CAST(:fimHora AS time),
 frequencia_vp_chamada_id=CAST(:chamada AS bigint),chamada_html_fechamento=:snapshot,
 situacao=CASE WHEN :concluir THEN 'CONCLUIDA' ELSE 'RASCUNHO' END,
 usuario_alteracao_id=CAST(:usuario AS bigint),usuario_conclusao_id=CASE WHEN :concluir THEN CAST(:usuario AS bigint) ELSE NULL END,
 concluida_em=CASE WHEN :concluir THEN CURRENT_TIMESTAMP ELSE NULL END,
 update_at=CURRENT_TIMESTAMP,versao=versao+1
 WHERE id=CAST(:id AS bigint) AND versao=:versao AND situacao='RASCUNHO' RETURNING id::text AS id`,
 {n,cab,fim,inicio,fimHora,chamada:chamada.id,snapshot,concluir:body.concluir===true,usuario,id:ataId,versao:a.versao});
 if(!linhas.length)throw new HttpError(409,'Conflito de versão. Recarregue a ata.');
 return obterAta(usuario,ataId);
 }catch(e){const err=e as {parent?:{code?:string}};if(err.parent?.code==='23505')throw new HttpError(409,'O número informado já pertence a outra ata dessa unidade.');throw e;}
}
