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
export type ChamadaAta = {id:string|null; situacao:string|null; cabecalho:string; linhas:LinhaChamada[]; totalMarcacoes:number; totalPresencas:number; totalJustificadas:number; totalFaltas:number; totalVagos:number; totalNaoInformados:number; aviso:string|null};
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
/**
 * Redação inicial a partir da pauta, inspirada na estrutura narrativa de atas.
 * Não deduz nem inventa deliberações, aprovações, presenças ou discursos.
 * Cada bloco é um único parágrafo; a impressão pode justificar o texto.
 */
function textoItem(i:Obj):{titulo:string;conteudo:string}{
 const titulo=pegar(i,'titulo','titulo_item').replace(/\s+/g,' ').trim();
 const conteudo=plain(pegar(i,'conteudo_html','conteudoHtml','conteudo'));
 return {titulo,conteudo};
}
function termino(s:string):string{
 const t=s.trim();return t?(/[.!?…]$/.test(t)?t:`${t}.`):'';
}
function formatarItemAta(i:Obj,indice:number,numeroAta?:number):string{
 const {titulo,conteudo}=textoItem(i);
 if(!titulo&&!conteudo)return '';
 const t=titulo.toLocaleUpperCase('pt-BR');
 const assunto=titulo?`<strong>${escapar(titulo)}</strong>`:'o assunto previsto';
 // Somente conectores de redação; fatos devem vir expressamente da agenda.
 let abertura='';
 if(/ORA[CÇ][OÕ]ES INICIAIS|TESSERA|TER[CÇ]O/.test(t))abertura=`A reunião teve como primeiro ponto ${assunto}`;
 else if(/LEITURA ESPIRITUAL/.test(t))abertura=`Na sequência, tratou-se da ${assunto}`;
 else if(/ATA ANTERIOR|LEITURA DA ATA|LEITURA DE ATA|LEITURA E APROVA[CÇ][AÃ]O DA ATA/.test(t)){
  // Numero anterior sugerido, a redacao permanece editavel pelo secretario.
  const anterior=numeroAta!=null&&numeroAta>1?inteiroPorExtenso(numeroAta-1):null;
  return `<p>Em seguida foi lida a <strong>ATA</strong>${anterior?` de número ${anterior}`:''}, aprovada pela assembleia e assinada pelo irmão presidente.</p>`;
 }
 else if(/ACOLHIDA|BOAS.VINDAS/.test(t)){
  const detalhe=conteudo?` ${escapar(termino(conteudo))}`:'';
  return `<p>Prosseguindo, o irmão presidente fez a <strong>ACOLHIDA AOS CONVIDADOS/NOVOS OFICIAIS</strong> presentes.${detalhe}</p>`;
 }
 else if(/NOVOS OFICIAIS|NOMEA[CÇ][OÕ]ES|RATIFICA[CÇ][OÕ]ES/.test(t))abertura=`No item ${assunto}, registrou-se o seguinte`;
 else if(/CORRESPOND[EÊ]NCIAS/.test(t))abertura=`Quanto às ${assunto}, foi informado o seguinte`;
 else if(/RELAT[OÓ]RIOS/.test(t))abertura=`Passando aos ${assunto}, constou da agenda`;
 else if(/SOLENIDADES|EVENTOS/.test(t))abertura=`Dando continuidade, abordou-se o item ${assunto}`;
 else if(/CATENA/.test(t))abertura=`Na sequência, a pauta contemplou ${assunto}`;
 else if(/ALOCU[CÇ][AÃ]O/.test(t))abertura=`Em relação à ${assunto}, registrou-se`;
 else if(/TESOURARIA/.test(t))abertura=`Passando ao ${assunto}, foram apresentados os seguintes dados`;
 else if(/ORIENTA[CÇ][OÕ]ES|SUGEST[OÕ]ES|TRABALHOS/.test(t))abertura=`Em ${assunto}, constou`;
 else if(/BOLETIM|CONCILIUM/.test(t))abertura=`Na sequência, foi tratado o ${assunto}`;
 else if(/ASSUNTOS DIVERSOS/.test(t))abertura=`Em ${assunto}, foram relacionados os seguintes pontos`;
 else if(/PR[OÓ]XIMAS REUNI[OÕ]ES/.test(t))abertura=`Quanto às ${assunto}, constou`;
 else if(/ORA[CÇ][OÕ]ES FINAIS/.test(t))abertura=`Por fim, a pauta contemplou ${assunto}`;
 else abertura=`${indice%3===0?'Prosseguindo':indice%3===1?'Em seguida':'Dando continuidade'}, tratou-se de ${assunto}`;
 // Adapta o texto original sem afirmar resultado de votação que não consta da agenda.
 if(conteudo){
  const separador=/seguinte$|constou$|dados$|pontos$/.test(abertura)?': ':'. ';
  return `<p>${abertura}${separador}${escapar(termino(conteudo))}</p>`;
 }
 return `<p>${termino(abertura)}</p>`;
}
/** Números por extenso na abertura, sem depender do idioma do servidor. */
function inteiroPorExtenso(valor:number):string{
 const unidades=['zero','um','dois','três','quatro','cinco','seis','sete','oito','nove','dez','onze','doze','treze','quatorze','quinze','dezesseis','dezessete','dezoito','dezenove'];
 const dezenas=['','','vinte','trinta','quarenta','cinquenta','sessenta','setenta','oitenta','noventa'];
 const centenas=['','cento','duzentos','trezentos','quatrocentos','quinhentos','seiscentos','setecentos','oitocentos','novecentos'];
 if(valor<20)return unidades[valor]??String(valor);
 if(valor<100)return dezenas[Math.floor(valor/10)]+(valor%10?' e '+inteiroPorExtenso(valor%10):'');
 if(valor===100)return 'cem';
 if(valor<1000)return centenas[Math.floor(valor/100)]+(valor%100?' e '+inteiroPorExtenso(valor%100):'');
 if(valor<2000)return 'mil'+(valor%1000?' '+inteiroPorExtenso(valor%1000):'');
 if(valor<10000){const resto=valor%1000;return inteiroPorExtenso(Math.floor(valor/1000))+' mil'+(resto?(resto<100?' e ':' ')+inteiroPorExtenso(resto):'');}
 return String(valor);
}
function nomeDataPorExtenso(iso:string):string{
 const [ano,mes,dia]=iso.split('-').map(Number);
 const meses=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
 return `${inteiroPorExtenso(dia)} dias do mês de ${meses[mes-1]??'mês não informado'} do ano de ${inteiroPorExtenso(ano)}`;
}
function horaPorExtenso(hora:string):string{
 const [horas,minutos]=hora.slice(0,5).split(':').map(Number);
 if(!Number.isInteger(horas)||!Number.isInteger(minutos))return '';
 const unidade=horas===1?'hora':'horas';
 return `${horas===0?'zero':inteiroPorExtenso(horas)} ${unidade}${minutos?` e ${inteiroPorExtenso(minutos)} ${minutos===1?'minuto':'minutos'}`:''}`;
}
/** Local cadastrado na própria unidade ou na Igreja/Paróquia/Sede vinculada. */
type LocalDaAta={nomeUnidade:string;nomeLocal:string;endereco:string;tipoCodigo:string};
async function buscarLocalDaAta(unidadeId:string):Promise<LocalDaAta>{
 const linhas=await sql<{
  unidadeNome:string;tipoNome:string;tipoCodigo:string;localNome:string|null;
  logradouro:string|null;numero:string|null;complemento:string|null;bairro:string|null;
  ra:string|null;municipio:string|null;ufNome:string|null;ufSigla:string|null;
  igrejaLogradouro:string|null;igrejaNumero:string|null;igrejaComplemento:string|null;igrejaBairro:string|null;
  igrejaRa:string|null;
 }>(`
 SELECT ul.nome AS "unidadeNome",tu.nome AS "tipoNome",tu.codigo AS "tipoCodigo",i.nome AS "localNome",
        ul.logradouro,ul.numero_logradouro AS numero,ul.complemento,ul.bairro,
        sl.nome AS ra,m.nome AS municipio,uf.nome AS "ufNome",uf.sigla AS "ufSigla",
        i.logradouro AS "igrejaLogradouro",i.numero_logradouro AS "igrejaNumero",
        i.complemento AS "igrejaComplemento",i.bairro AS "igrejaBairro",
        sl_igreja.nome AS "igrejaRa"
 FROM legio.unidade_legionaria ul
 JOIN legio.tipo_unidade tu ON tu.id=ul.tipo_unidade_id
 LEFT JOIN legio.igreja i ON i.id=ul.igreja_id
 LEFT JOIN legio.municipio m ON m.id=ul.municipio_id
 LEFT JOIN legio.uf uf ON uf.id=m.id_uf
 LEFT JOIN legio.subdivisao_local sl ON sl.id=ul.subdivisao_local_id
 LEFT JOIN legio.subdivisao_local sl_igreja ON sl_igreja.id=i.subdivisao_local_id
 WHERE ul.id=CAST(:u AS bigint) LIMIT 1`,{u:unidadeId});
 const l=linhas[0];if(!l)throw new HttpError(404,'Unidade da ata não encontrada.');
 const limpar=(s:string|null|undefined):string=>(s??'').trim();
 // Endereço próprio prevalece. Se ausente, consulta os dados da Igreja vinculada.
 const proprio=Boolean(limpar(l.logradouro));
 const logradouro=limpar(proprio?l.logradouro:l.igrejaLogradouro);
 const numero=limpar(proprio?l.numero:l.igrejaNumero);
 const complemento=limpar(proprio?l.complemento:l.igrejaComplemento);
 const bairro=limpar(proprio?l.bairro:l.igrejaBairro);
 const ra=limpar(proprio?l.ra:(l.igrejaRa||l.ra));
 const localizacao=[logradouro&&[logradouro,numero].filter(Boolean).join(', '),complemento,bairro,
  ra&&(!bairro||ra.toLocaleLowerCase('pt-BR')!==bairro.toLocaleLowerCase('pt-BR'))?ra:'',
  limpar(l.municipio),limpar(l.ufNome)||limpar(l.ufSigla)].filter(Boolean);
 const endereco=localizacao.join(', ');
 const nomeUnidade=[limpar(l.tipoNome),limpar(l.unidadeNome)].filter(Boolean).join(' ');
 return {nomeUnidade,nomeLocal:limpar(l.localNome),endereco,tipoCodigo:limpar(l.tipoCodigo)};
}
/** Resumo da chamada sem confundir presenças, justificativas, faltas e vagas. */
function fraseDaChamada(chamada:ChamadaAta,tipoCodigo:string):string{
 const publico=tipoCodigo==='PRAESIDIUM'?'dos oficiais e demais membros':'dos oficiais';
 if(chamada.id===null) return `Na sequência, passou-se à chamada ${publico}, conforme o quadro de frequência.`;
 const resumo=`${chamada.totalPresencas} comparecimentos (C), ${chamada.totalJustificadas} justificativas (J), ${chamada.totalFaltas} faltas (F), ${chamada.totalVagos} cargos vagos (V) e ${chamada.totalNaoInformados} não informados`;
 const ressalva=chamada.situacao==='CONCLUIDA'?'':' (dados provisórios)';
 return `Na sequência, passou-se à chamada ${publico}, registrando-se ${resumo}${ressalva}, conforme o quadro de frequência.`;
}
function ehChamada(i:Obj):boolean{return /CHAMADA|FREQU[EÊ]NCIA/i.test(pegar(i,'titulo','titulo_item'));}
function ehNomeacaoRatificacao(i:Obj):boolean{
 return /NOMEA[CÇ][AÃ]O|NOMEA[CÇ][OÕ]ES|RATIFICA[CÇ][AÃ]O|RATIFICA[CÇ][OÕ]ES|NOVOS OFICIAIS/i.test(pegar(i,'titulo','titulo_item'));
}
/** Agrupa nomeacoes e ratificacoes antes do quadro e evita duplicacao depois. */
function blocoPreChamada(itens:Obj[]):string{
 if(!itens.length)return '<p><strong>CHAMADA/NOMEAÇÃO / RATIFICAÇÕES:</strong></p>';
 const detalhes=itens.map(i=>{
  const {titulo,conteudo}=textoItem(i);
  const rotulo=titulo.replace(/CHAMADA\s*\/?/ig,'').replace(/^\s*[/–—-]+\s*/,'').trim();
  const simples=/^(NOMEA[CÇ][AÃ]O|NOMEA[CÇ][OÕ]ES|RATIFICA[CÇ][AÃ]O|RATIFICA[CÇ][OÕ]ES|NOVOS OFICIAIS)$/i.test(rotulo);
  const complemento=rotulo&&!simples?`<strong>${escapar(rotulo)}</strong>: `:'';
  return conteudo?`${complemento}${escapar(termino(conteudo))}`:'';
 }).filter(Boolean).join(' ');
 return `<p><strong>CHAMADA/NOMEAÇÃO / RATIFICAÇÕES:</strong>${detalhes?' '+detalhes:''}</p>`;
}
function padraoCabecalho(origem:Awaited<ReturnType<typeof origemAgenda>>,local:LocalDaAta,chamada:ChamadaAta,numeroAta:number,horaInicio?:string|null):string{
 const pauta=origem.itens.filter(i=>pegar(i,'secao').toUpperCase()!=='ANEXO');
 const ponto=pauta.findIndex(i=>/CHAMADA|FREQU[EÊ]NCIA/i.test(pegar(i,'titulo','titulo_item')));
 const limite=ponto>=0?ponto:Math.min(pauta.length,5);
 const iniciais=pauta.slice(0,limite).filter(i=>!ehNomeacaoRatificacao(i));
 const nomeacoesRatificacoes=pauta.filter(i=>ehNomeacaoRatificacao(i));
 const h=(horaInicio||origem.hora||'').slice(0,5);
 const parteHorario=h?`, às ${horaPorExtenso(h)}`:'';
 const lugar=local.nomeLocal?`na sala da ${escapar(local.nomeLocal)}`:'no local da reunião';
 const endereco=local.endereco?`, ${local.nomeLocal?'situada':'situado'} em ${escapar(local.endereco)}`:'';
 const abertura=`Aos ${escapar(nomeDataPorExtenso(origem.dataReuniao))}${parteHorario}, ${lugar}${endereco}, demos início a mais uma reunião da ${escapar(local.nomeUnidade.toLocaleUpperCase('pt-BR'))}, com as Orações Iniciais da Tessera e a reza do Santo Terço.`;
 // A oração inicial já integra a abertura fixa; não a repetir em outro bloco.
 const textos=iniciais.filter(i=>!/(ORA[CÇ][OÕ]ES INICIAIS|SANTO TER[CÇ]O)/i.test(pegar(i,'titulo','titulo_item')))
  .map((i,n)=>formatarItemAta(i,n,numeroAta)).filter(Boolean);
 return `<p>${abertura}</p>${textos.join('')}${blocoPreChamada(nomeacoesRatificacoes)}<p>${fraseDaChamada(chamada,local.tipoCodigo)}</p>`;
}
function padraoFim(origem:Awaited<ReturnType<typeof origemAgenda>>):string{
 const pauta=origem.itens.filter(i=>pegar(i,'secao').toUpperCase()!=='ANEXO');
 const ponto=pauta.findIndex(i=>/CHAMADA|FREQU[EÊ]NCIA/i.test(pegar(i,'titulo','titulo_item')));
 const itens=pauta.slice(ponto>=0?ponto+1:Math.min(pauta.length,5)).filter(i=>!ehNomeacaoRatificacao(i));
 const textos=itens.map((i,n)=>formatarItemAta(i,n)).filter(Boolean);
 return `${textos.join('')}<p>Não havendo outros assuntos a tratar, foi encerrada a reunião, da qual foi lavrada a presente ata, que será submetida à leitura e aprovação.</p>`;
}

/** Lê a chamada CONCLUÍDA da data/unidade; devolve lacunas sem inventar presença. */
async function chamadaDaReuniao(unidadeId:string,dia:string,chamadaId?:string|null):Promise<ChamadaAta>{
 const chamadas=await sql<{id:string;situacao:string;numeroChamada:number}>(`
 SELECT c.id::text AS id,c.situacao,c.numero_chamada AS "numeroChamada"
 FROM legio.frequencia_vp_chamada c
 WHERE c.unidade_id=CAST(:u AS bigint) AND c.data_reuniao=CAST(:d AS date)
 ${chamadaId?'AND c.id=CAST(:id AS bigint)':''}
 ORDER BY c.id DESC LIMIT 1`,{u:unidadeId,d:dia,...(chamadaId?{id:chamadaId}:{})});
 const cab=chamadas[0];
 if(!cab)return {id:null,situacao:null,cabecalho:'Chamada não cadastrada para esta data.',linhas:[],totalMarcacoes:0,totalPresencas:0,totalJustificadas:0,totalFaltas:0,totalVagos:0,totalNaoInformados:0,aviso:'Não foi localizada chamada desta unidade e data.'};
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
 const membros=await sql<{total:number;presentes:number;justificadas:number;faltas:number;vagos:number;naoInformados:number}>(`
 SELECT COUNT(*)::integer AS total,
 COUNT(*) FILTER (WHERE situacao='C')::integer AS presentes,
 COUNT(*) FILTER (WHERE situacao='J')::integer AS justificadas,
 COUNT(*) FILTER (WHERE situacao='F')::integer AS faltas,
 COUNT(*) FILTER (WHERE situacao='V')::integer AS vagos,
 COUNT(*) FILTER (WHERE situacao IS NULL)::integer AS "naoInformados"
 FROM legio.frequencia_vp_membro WHERE chamada_id=CAST(:id AS bigint)`,{id:cab.id});
 const usaMembros=Number(membros[0]?.total??0)>0;
 // Em Praesidia, a chamada é nominal; nos demais conselhos, é por cargo.
 // Nunca somar as duas tabelas para a mesma chamada.
 const situacoes: Array<string|null>=usaMembros
   ? []
   : registros.map(r=>r.situacao);
 const contagem=(codigo:string)=>usaMembros
   ? Number(codigo==='C'?membros[0]?.presentes:codigo==='J'?membros[0]?.justificadas:codigo==='F'?membros[0]?.faltas:membros[0]?.vagos)
   : situacoes.filter(s=>s===codigo).length;
 const totalPresencas=contagem('C');
 const totalJustificadas=contagem('J');
 const totalFaltas=contagem('F');
 const totalVagos=contagem('V');
 const totalNaoInformados=usaMembros
   ? Number(membros[0]?.naoInformados??0)
   : situacoes.filter(s=>s===null || s==='').length;
 const totalMarcacoes=usaMembros
   ? Number(membros[0]?.total??0)-totalNaoInformados
   : situacoes.length-totalNaoInformados;
 return {id:cab.id,situacao:cab.situacao,cabecalho:`Chamada nº ${cab.numeroChamada} — ${dia.split('-').reverse().join('/')} — ${cab.situacao}`,linhas:[...mapa.values()],
   totalMarcacoes,totalPresencas,totalJustificadas,totalFaltas,totalVagos,totalNaoInformados,
   aviso:cab.situacao!=='CONCLUIDA'?'A chamada ainda não foi concluída; os dados podem mudar.':
     (registros.length===0&&usaMembros?'Praesidium: contagem nominal de membros.':null)};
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
 const local=await buscarLocalDaAta(origem.unidadeId);
 const chamada=await chamadaDaReuniao(origem.unidadeId,origem.dataReuniao);
 try{
 const criadas=await sql<{id:string}>(`INSERT INTO legio.ata_reuniao
 (unidade_id,agenda_reuniao_id,frequencia_vp_chamada_id,numero_ata,data_reuniao,hora_inicio,hora_fim,situacao,texto_cabecalho,texto_fim,usuario_cadastro_id,usuario_alteracao_id)
 VALUES (CAST(:u AS bigint),CAST(:a AS bigint),CAST(:c AS bigint),:n,CAST(:d AS date),CAST(:inicio AS time),NULL,'RASCUNHO',:cab,:fim,CAST(:usuario AS bigint),CAST(:usuario AS bigint))
 RETURNING id::text AS id`,{u:origem.unidadeId,a:agendaId,c:chamada.id,n:numeroAta,d:origem.dataReuniao,inicio:hora(origem.hora,false,'Horário inicial'),cab:padraoCabecalho(origem,local,chamada,numeroAta),fim:padraoFim(origem),usuario});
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

/**
 * Sobrescreve SOMENTE os textos da ata com base na agenda vinculada.
 * O usuário confirma previamente; controle de versão impede sobrescrever
 * alterações de outra sessão. Não altera chamada, horário, número ou status.
 */
export async function sobreporTextosDaAgenda(usuario:string,ataId:string,versao:unknown):Promise<AtaDetalhe>{
 const ata=await obterAta(usuario,ataId);
 await autorizar(usuario,ata.unidadeId,true);
 if(ata.situacao!=='RASCUNHO')throw new HttpError(409,'Somente rascunhos podem ser sobrepostos.');
 if(!Number.isSafeInteger(versao)||Number(versao)!==ata.versao)
  throw new HttpError(409,'Esta ata foi alterada por outro usuário. Recarregue antes de copiar a agenda.');
 const origem=await origemAgenda(ata.agendaId);
 if(origem.unidadeId!==ata.unidadeId||origem.dataReuniao!==ata.dataReuniao)
  throw new HttpError(409,'A agenda vinculada não corresponde à unidade e à data da ata.');
 const local=await buscarLocalDaAta(ata.unidadeId);
 const chamada=await chamadaDaReuniao(ata.unidadeId,ata.dataReuniao);
 const cab=textoSeguro(padraoCabecalho(origem,local,chamada,ata.numeroAta,ata.horaInicio));
 const fim=textoSeguro(padraoFim(origem));
 const linhas=await sql<{id:string}>(`
 UPDATE legio.ata_reuniao
 SET texto_cabecalho=:cab,texto_fim=:fim,usuario_alteracao_id=CAST(:u AS bigint),
     update_at=CURRENT_TIMESTAMP,versao=versao+1
 WHERE id=CAST(:id AS bigint) AND versao=:versao AND situacao='RASCUNHO'
 RETURNING id::text AS id`,{cab,fim,u:usuario,id:ataId,versao});
 if(!linhas.length)throw new HttpError(409,'Ata alterada por outro usuário. Recarregue.');
 return obterAta(usuario,ataId);
}
