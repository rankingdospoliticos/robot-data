/**
 * Partes puras da coleta de `brasilia/quem-decide.json` (o robô `scripts/robos/quem-decide.ts` só busca e grava):
 * a tabela fixa sigla → temas das comissões, a conversão do que a Câmara e o Senado devolvem para o formato do
 * arquivo e a junção com a leitura anterior (parte que falha mantém a anterior; o que não mudou sai igual).
 *
 * Fontes oficiais, sem chave:
 *  - Câmara (`/api/v2`): `/legislaturas/{id}/lideres`, `/orgaos?codTipoOrgao=2` e `/orgaos/{id}/membros`,
 *    `/frentes?idLegislatura=` e `/frentes/{id}/membros` (o coordenador vem na própria lista de membros),
 *    `/eventos/{reunião}` (os órgãos) e `/eventos/{reunião}/pauta` (o relator de cada item da pauta);
 *  - Senado (`/dadosabertos`): `/composicao/lideranca` (a lista traz também a Câmara; só `SF` e `CN` valem aqui),
 *    `/comissao/lista/permanente`, `/comissao/{código}` (presidente e membros) e `/processo/relatoria?codigoMateria=`.
 *
 * Ordem das listas: sempre por comparação de texto simples (nunca `localeCompare`, que muda com o ambiente), para o
 * arquivo regravado sair igual quando nada mudou. Módulo puro, sem rede: o robô importa direto (Node lê o .ts).
 */
import type { Evento } from "./eventos.ts";
import {
  chaveDaPropostaDoEvento, leituraVazia, montarComissao, montarFrente, montarLider, montarPessoa, montarRelatoria, VERSAO_QUEM_DECIDE,
  type ArquivoQuemDecide, type ChaveDaCasa, type Comissao, type Frente, type Lider, type Leitura, type Pessoa, type Relatoria,
} from "./quem-decide.ts";
import { temaDoTexto, type Tema } from "./tema.ts";
import type { Casa } from "./tipos.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

/* ---------------- assuntos de cada comissão ---------------- */

/**
 * Sigla da comissão permanente → assuntos que ela trata, escolhidos pelo que cada comissão faz e pelo que o site
 * chama de cada tema (`src/lib/brasilia/tema.ts`: internet e telefonia são "cidades", combustível é "economia"...).
 * Comissão sem assunto claro fica com lista vazia e não aparece em página de tema. Conferido com as siglas reais das
 * duas Casas em 04/12/2026; sigla nova na fonte entra com lista vazia até alguém decidir (o teste confere as chaves).
 */
export const TEMAS_DAS_COMISSOES_DA_CAMARA: Readonly<Record<string, readonly Tema[]>> = {
  CAPADR: ["agro"],
  CASP: ["estado", "trabalho"],
  CCJC: ["estado", "seguranca"],
  CCOM: ["cidades"],
  CCTI: [],
  CCULT: ["homenagens"],
  CDC: ["economia"],
  CDE: ["economia"],
  CDHMIR: ["direitos"],
  CDU: ["cidades"],
  CE: ["educacao"],
  CESPO: ["homenagens"],
  CFFC: ["contas"],
  CFT: ["contas", "orcamento"],
  CICS: ["economia"],
  CIDOSO: ["direitos"],
  CINDRE: ["cidades"],
  CLP: ["estado"],
  CMADS: ["ambiente"],
  CME: ["cidades", "economia"],
  CMULHER: ["direitos"],
  CPASF: ["trabalho", "direitos"],
  CPD: ["direitos"],
  CPOVOS: ["ambiente", "direitos"],
  CREDN: ["mundo"],
  CSAUDE: ["saude"],
  CSPCCO: ["seguranca"],
  CTRAB: ["trabalho"],
  CTUR: [],
  CVT: ["cidades"],
};

export const TEMAS_DAS_COMISSOES_DO_SENADO: Readonly<Record<string, readonly Tema[]>> = {
  CAE: ["contas", "economia"],
  CAS: ["saude", "trabalho"],
  CCDD: ["cidades"],
  CCJ: ["estado", "seguranca"],
  CCT: [],
  CDD: ["estado", "direitos"],
  CDH: ["direitos"],
  CDR: ["cidades"],
  CE: ["educacao", "homenagens"],
  CEsp: ["homenagens"],
  CI: ["cidades"],
  CMA: ["ambiente"],
  CRA: ["agro"],
  CRE: ["mundo"],
  CSP: ["seguranca"],
  CTFC: ["estado", "economia"],
};

export const temasDaComissao = (casa: "Câmara" | "Senado", sigla: string): Tema[] => [...((casa === "Câmara" ? TEMAS_DAS_COMISSOES_DA_CAMARA : TEMAS_DAS_COMISSOES_DO_SENADO)[sigla] ?? [])];

/* ---------------- utilitários ---------------- */

const texto = (v: unknown, max = 200): string | null => (typeof v === "string" && v.replace(/\s+/g, " ").trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const lista = (v: unknown): Solto[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const codigo = (v: unknown): string | null => {
  const t = typeof v === "number" && Number.isInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return /^[1-9]\d{0,8}$/.test(t) ? t : null;
};
/** Comparação de texto simples e igual em qualquer ambiente. */
export const comparar = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const dia = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
/** O vínculo vale hoje: já começou e ainda não terminou (sem data = vale). */
const vale = (inicio: unknown, fim: unknown, hoje: string): boolean => {
  const i = dia(inicio), f = dia(fim);
  return (!i || i <= hoje) && (!f || f >= hoje);
};
const unicos = (l: string[]) => [...new Set(l)].sort(comparar);

/** Procura em qualquer fundo do JSON os objetos que passam no teste (o Senado converte XML e varia o aninhamento). */
function achar(x: unknown, teste: (o: Solto) => boolean, saida: Solto[] = [], fundo = 0): Solto[] {
  if (x == null || typeof x !== "object" || fundo > 12) return saida;
  if (Array.isArray(x)) {
    for (const i of x) achar(i, teste, saida, fundo + 1);
    return saida;
  }
  if (teste(x)) saida.push(x);
  else for (const v of Object.values(x)) achar(v, teste, saida, fundo + 1);
  return saida;
}

const SEM_TRATAMENTO = /^(Senador|Senadora)\s+/;

/* ---------------- líderes ---------------- */

/** "Líder do PL", "Líder do Governo": a bancada que o líder representa, por extenso. */
function cargoDeBloco(nome: string): string {
  if (/^Federa[çc][ãa]o\b/i.test(nome)) return `Líder da ${nome}`;
  if (/^Bloco\b/i.test(nome)) return `Líder do ${nome}`;
  return `Líder do Bloco ${nome}`;
}

/** Governo, Maioria, Minoria, Oposição, depois bancada feminina, partidos e, por fim, blocos e federações. */
function pesoDoCargo(cargo: string): number {
  const m = /^Líder d[oa] (Governo|Maioria|Minoria|Oposição)$/.exec(cargo);
  if (m) return ["Governo", "Maioria", "Minoria", "Oposição"].indexOf(m[1]!);
  if (/Bancada/.test(cargo)) return 4;
  return /^Líder d[oa] (Bloco|Federação)\b/.test(cargo) ? 6 : 5;
}

const ORDEM_DAS_CASAS: Casa[] = ["Câmara", "Senado", "Congresso"];
const porLider = (a: Lider, b: Lider) =>
  ORDEM_DAS_CASAS.indexOf(a.casa) - ORDEM_DAS_CASAS.indexOf(b.casa) || pesoDoCargo(a.cargo) - pesoDoCargo(b.cargo) || comparar(a.cargo, b.cargo) || comparar(a.parlamentar.chave, b.parlamentar.chave);

/**
 * Os líderes atuais da Câmara: as linhas de `/legislaturas/{id}/lideres` com título "Líder" (vice-líder, presidente do
 * partido, representante e líder administrativo ficam de fora) e sem data de fim. As bancadas do Congresso ("... no CN")
 * vêm do Senado, que tem as três fontes na mesma lista. Dois líderes na mesma bancada: vale o mais recente.
 */
export function lideresDaCamara(linhas: unknown[], hoje: string): Lider[] {
  const porCargo = new Map<string, { inicio: string; lider: Lider }>();
  for (const x of lista(linhas)) {
    if (x?.titulo !== "Líder" || !vale(x?.dataInicio, x?.dataFim, hoje)) continue;
    const tipo = String(x?.bancada?.tipo ?? ""), nome = texto(x?.bancada?.nome, 120);
    const id = codigo(x?.parlamentar?.id), pessoaNome = texto(x?.parlamentar?.nome, 80);
    if (!id || !pessoaNome) continue;
    let cargo: string | null = null;
    if (/^Governo na CD/i.test(tipo)) cargo = "Líder do Governo";
    else if (/^Maioria na CD/i.test(tipo)) cargo = "Líder da Maioria";
    else if (/^Minoria na CD/i.test(tipo)) cargo = "Líder da Minoria";
    else if (/^Oposi[çc][ãa]o na CD/i.test(tipo)) cargo = "Líder da Oposição";
    else if (/^Partido/i.test(tipo) && nome) cargo = `Líder do ${nome}`;
    else if (/^Bloco/i.test(tipo) && nome) cargo = cargoDeBloco(nome);
    if (!cargo) continue;
    const lider = montarLider("Câmara", cargo, montarPessoa(`camara:${id}`, pessoaNome, texto(x?.parlamentar?.siglaPartido, 30) ?? "", texto(x?.parlamentar?.siglaUf, 2) ?? ""));
    const inicio = dia(x?.dataInicio) ?? "";
    const atual = porCargo.get(cargo);
    if (!atual || inicio > atual.inicio) porCargo.set(cargo, { inicio, lider });
  }
  return [...porCargo.values()].map((v) => v.lider).sort(porLider);
}

/**
 * Os líderes do Senado e do Congresso: a resposta de `/composicao/lideranca` (lista), só as linhas `SF` e `CN` com
 * tipo "L" (líder; vice-líder e líder em exercício ficam de fora). No Congresso o líder pode ser deputado ou senador:
 * o tratamento ("Deputada", "Senador") diz qual, e linha sem tratamento claro e com código de deputado é descartada
 * em vez de adivinhada.
 */
export function lideresDoSenado(linhas: unknown): Lider[] {
  const porCargo = new Map<string, { inicio: string; lider: Lider }>();
  for (const x of lista(linhas)) {
    const casa: Casa | null = x?.casa === "SF" ? "Senado" : x?.casa === "CN" ? "Congresso" : null;
    if (!casa || x?.siglaTipoLideranca !== "L") continue;
    const unidade = String(x?.descricaoTipoUnidadeLideranca ?? "");
    let cargo: string | null = null;
    if (/Governo/.test(unidade)) cargo = "Líder do Governo";
    else if (/Maioria/.test(unidade)) cargo = "Líder da Maioria";
    else if (/Minoria/.test(unidade)) cargo = "Líder da Minoria";
    else if (/Oposi[çc][ãa]o/.test(unidade)) cargo = "Líder da Oposição";
    else if (/Bancada Feminina/.test(unidade)) cargo = "Líder da Bancada Feminina";
    else if (/Bloco/.test(unidade)) { const b = texto(x?.nomeBloco, 120); cargo = b ? cargoDeBloco(b) : null; }
    else if (/Partido/.test(unidade)) { const p = texto(x?.siglaPartido, 30) ?? texto(x?.nomePartido, 60); cargo = p ? `Líder do ${p}` : null; }
    if (!cargo) continue;
    const trat = String(x?.formaTratamentoParlamentar ?? "");
    const doDeputado = codigo(x?.codigoDeputado), doParlamentar = codigo(x?.codigoParlamentar);
    // No Senado todo líder é senador. No Congresso o tratamento diz a Casa; sem ele, só vale quem não tem código de deputado.
    let chave: string | null = null;
    if (/^Deputad/.test(trat)) chave = doDeputado ? `camara:${doDeputado}` : null;
    else if (/^Senador/.test(trat) || casa === "Senado" || !doDeputado) chave = doParlamentar ? `senado:${doParlamentar}` : null;
    const nome = texto(x?.nomeParlamentar, 80);
    if (!chave || !nome) continue;
    const lider = montarLider(casa, cargo, montarPessoa(chave, nome, texto(x?.siglaPartidoFiliacao, 30) ?? "", texto(x?.uf, 2) ?? ""));
    const inicio = dia(x?.dataDesignacao) ?? "";
    const k = `${casa}|${cargo}`;
    const atual = porCargo.get(k);
    if (!atual || inicio > atual.inicio) porCargo.set(k, { inicio, lider });
  }
  return [...porCargo.values()].map((v) => v.lider).sort(porLider);
}

/* ---------------- comissões ---------------- */

const porComissao = (a: Comissao, b: Comissao) => (a.casa === b.casa ? 0 : a.casa === "Câmara" ? -1 : 1) || comparar(a.sigla, b.sigla);
export const ordenarComissoes = (l: Comissao[]): Comissao[] => [...l].sort(porComissao);

/** Uma comissão permanente da Câmara: `orgao` é a linha de `/orgaos?codTipoOrgao=2` e `membros` o `dados[]` de `/orgaos/{id}/membros`. */
export function comissaoDaCamara(orgao: Solto, membros: unknown[], hoje: string): Comissao | null {
  const sigla = texto(orgao?.sigla, 20), nome = texto(orgao?.nome, 160);
  if (!sigla || !nome) return null;
  const atuais = lista(membros).filter((m) => vale(m?.dataInicio, m?.dataFim, hoje) && codigo(m?.id));
  const pessoa = (m: Solto): Pessoa | null => {
    const id = codigo(m?.id), n = texto(m?.nome, 80);
    return id && n ? montarPessoa(`camara:${id}`, n, texto(m?.siglaPartido, 30) ?? "", texto(m?.siglaUf, 2) ?? "") : null;
  };
  const presidente = atuais.find((m) => m?.titulo === "Presidente");
  return montarComissao("Câmara", sigla, nome, temasDaComissao("Câmara", sigla), presidente ? pessoa(presidente) : null, unicos(atuais.filter((m) => !/suplente/i.test(String(m?.titulo))).map((m) => `camara:${codigo(m.id)}`)));
}

/** As comissões permanentes do Senado: a resposta de `/comissao/lista/permanente`. */
export function comissoesPermanentesDoSenado(json: unknown): { codigo: string; sigla: string; nome: string }[] {
  const vistas = new Set<string>();
  const out: { codigo: string; sigla: string; nome: string }[] = [];
  for (const o of achar(json, (x) => x?.CodigoColegiado != null && x?.SiglaColegiado != null)) {
    const c = codigo(o.CodigoColegiado), sigla = texto(o.SiglaColegiado, 20), nome = texto(o.NomeColegiado, 160);
    if (!c || !sigla || !nome || vistas.has(c) || o?.tipocolegiado?.IndicadorAtivo === "N") continue;
    vistas.add(c);
    out.push({ codigo: c, sigla, nome });
  }
  return out;
}

/** Uma comissão do Senado: a resposta de `/comissao/{código}` (o presidente em `Cargos`, os membros em `MembrosBlocoSF`). */
export function comissaoDoSenado(json: unknown): Comissao | null {
  const colegiado = achar(json, (x) => x?.SiglaColegiado != null && x?.NomeColegiado != null && (x?.Cargos != null || x?.MembrosBlocoSF != null))[0];
  const sigla = texto(colegiado?.SiglaColegiado, 20), nome = texto(colegiado?.NomeColegiado, 160);
  if (!colegiado || !sigla || !nome) return null;
  const membros = achar(colegiado.MembrosBlocoSF, (x) => x?.CodigoParlamentar != null && x?.TipoVaga != null);
  const pessoaDoMembro = (m: Solto): Pessoa | null => {
    const c = codigo(m?.CodigoParlamentar), n = texto(String(m?.NomeParlamentar ?? "").replace(SEM_TRATAMENTO, ""), 80);
    return c && n ? montarPessoa(`senado:${c}`, n, texto(m?.Partido, 30) ?? "", texto(m?.SiglaUf, 2) ?? "") : null;
  };
  const cargo = achar(colegiado.Cargos, (x) => x?.TipoCargo != null).find((x) => String(x.TipoCargo).toUpperCase() === "PRESIDENTE");
  let presidente: Pessoa | null = null;
  if (cargo) {
    const c = codigo(cargo.CodigoParlamentar);
    const doMembro = membros.find((m) => codigo(m.CodigoParlamentar) === c);
    // "(MDB-PI)": partido e estado, quando o presidente não aparece entre os membros.
    const b = /^\((.+)-([A-Z]{2})\)$/.exec(String(cargo.Bancada ?? "").trim());
    const nomeDoCargo = texto(String(cargo.NomeParlamentar ?? "").replace(SEM_TRATAMENTO, ""), 80);
    presidente = doMembro ? pessoaDoMembro(doMembro) : c && nomeDoCargo ? montarPessoa(`senado:${c}`, nomeDoCargo, b?.[1] ?? "", b?.[2] ?? "") : null;
  }
  const titulares = membros.filter((m) => m.TipoVaga === "Titular").map((m) => codigo(m.CodigoParlamentar)).filter((c): c is string => !!c).map((c) => `senado:${c}`);
  if (presidente) titulares.push(presidente.chave);
  return montarComissao("Senado", sigla, nome, temasDaComissao("Senado", sigla), presidente, unicos(titulares));
}

/* ---------------- frentes (só a Câmara) ---------------- */

/** Uma frente da legislatura atual: `frente` é a linha de `/frentes?idLegislatura=` e `membros` o `dados[]` de `/frentes/{id}/membros`. */
export function frenteDaCamara(frente: Solto, membros: unknown[]): Frente | null {
  const id = Number(frente?.id), titulo = texto(frente?.titulo, 240);
  if (!Number.isInteger(id) || id <= 0 || !titulo) return null;
  const m = lista(membros);
  const c = m.find((x) => x?.titulo === "Coordenador" && codigo(x?.id) && texto(x?.nome, 80));
  const tema = temaDoTexto(titulo);
  return montarFrente(id, titulo, tema === "geral" ? [] : [tema], c ? montarPessoa(`camara:${codigo(c.id)}`, texto(c.nome, 80)!, texto(c.siglaPartido, 30) ?? "", texto(c.siglaUf, 2) ?? "") : null, m.length);
}

/* ---------------- relatores ---------------- */

/** Uma reunião da Câmara em que a proposta está na pauta: o código dela (o do fim do id do evento) e o dia. */
export type ReuniaoDaPauta = { id: string; data: string };

/** As propostas na pauta de hoje em diante (as Casas que têm id oficial), uma por chave do Acompanhar; na Câmara, com as reuniões em ordem. */
export type PropostaNaPauta = { chave: string; casa: "Câmara" | "Senado"; idCamara: number | null; codigoSenado: number | null; reunioes: ReuniaoDaPauta[] };

/** Partido de cada deputado em exercício: chave "camara:<id>" -> sigla, do `membros` de `composicao.json` (já lida por `lerComposicao`). */
export function partidosDosMembros(composicao: { camara?: { membros?: readonly { id: string; partido: string }[] } | null } | null | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const x of composicao?.camara?.membros ?? []) if (x.partido && x.partido !== "Sem partido") m.set(x.id, x.partido);
  return m;
}

/** Partido e UF de quem está em exercício nas duas Casas (`membros` de `composicao.json`), pela chave ("camara:<id>", "senado:<código>"). */
export function dadosDosMembros(
  composicao: Partial<Record<"camara" | "senado", { membros?: readonly { id: string; partido: string; uf: string }[] } | null>> | null | undefined,
): Map<string, { partido: string; uf: string }> {
  const m = new Map<string, { partido: string; uf: string }>();
  for (const casa of [composicao?.camara, composicao?.senado])
    for (const x of casa?.membros ?? []) if (x.partido && x.partido !== "Sem partido") m.set(x.id, { partido: x.partido, uf: x.uf });
  return m;
}

/**
 * Troca partido e UF de cada pessoa lida (`{ chave, nome, partido, uf }`, em qualquer nível) pelos da lista de quem está em
 * exercício, a mesma que o resto do site usa: a lista de membros das comissões da Câmara corta "REPUBLICANOS" em "REPUBLIC",
 * e o Senado às vezes não informa partido nem UF do presidente. Quem não está na lista fica como veio. A ordem dos campos não muda.
 */
export function comDadosDosMembros<T>(x: T, membros: ReadonlyMap<string, { partido: string; uf: string }>): T {
  if (Array.isArray(x)) return x.map((y) => comDadosDosMembros(y, membros)) as T;
  if (!x || typeof x !== "object") return x;
  const o = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, comDadosDosMembros(v, membros)]));
  const m = typeof o["chave"] === "string" && "partido" in o ? membros.get(o["chave"]) : undefined;
  return (m ? { ...o, partido: m.partido, uf: m.uf || o["uf"] } : o) as T;
}

/** O código da reunião no id do evento de pauta da Câmara (`camara:<proposição>:pauta:<reunião>`), ou null. */
export const reuniaoDoEvento = (id: string): string | null => /^camara:[1-9]\d*:pauta:([1-9]\d*)$/.exec(id)?.[1] ?? null;

export function propostasNaPauta(eventos: readonly Pick<Evento, "id" | "tipo" | "data" | "hora" | "casa" | "sigla" | "identificacao" | "idCamara" | "codigoSenado">[], hoje: string): PropostaNaPauta[] {
  const porChave = new Map<string, PropostaNaPauta>();
  const cedo = [...eventos].sort((a, b) => comparar(a.data, b.data) || comparar(a.hora ?? "99:99", b.hora ?? "99:99") || comparar(a.id, b.id));
  for (const e of cedo) {
    if (e.tipo !== "pauta" || e.data < hoje) continue;
    if (e.casa === "Câmara" ? !e.idCamara : e.casa === "Senado" ? !e.codigoSenado : true) continue;
    const chave = chaveDaPropostaDoEvento(e);
    const p = porChave.get(chave) ?? { chave, casa: e.casa as "Câmara" | "Senado", idCamara: e.idCamara, codigoSenado: e.codigoSenado, reunioes: [] };
    porChave.set(chave, p);
    const reuniao = e.casa === "Câmara" ? reuniaoDoEvento(e.id) : null;
    if (reuniao && !p.reunioes.some((r) => r.id === reuniao)) p.reunioes.push({ id: reuniao, data: e.data });
  }
  return [...porChave.values()].sort((a, b) => comparar(a.chave, b.chave));
}

/** As siglas dos órgãos que fazem a reunião: `dados.orgaos[]` de `/eventos/{id}`, separadas por vírgula; null sem nenhuma. */
export function orgaoDaReuniao(dados: Solto): string | null {
  const siglas = unicos(lista(dados?.orgaos).map((o) => texto(o?.sigla, 20)).filter((x): x is string => !!x));
  return siglas.length ? texto(siglas.join(", "), 30) : null;
}

/**
 * O relator de uma proposta da Câmara segundo a pauta de uma reunião: `itens` é o `dados[]` de `/eventos/{id}/pauta` e
 * `idProposta` o `idCamara` do evento. O item é o que tem a proposta em `proposicaoRelacionada_` (o `proposicao_` costuma ser o
 * parecer) ou, sem ela, em `proposicao_`; o relator é o `relator` desse item. `orgao` é o da reunião e `reuniao` o dia dela.
 * O item às vezes vem sem partido: então vale o de `partidos` (chave "camara:<id>" -> sigla, de `partidosDosMembros`) e, sem ele, "".
 * Item sem relator, ou sem nome, não dá relatoria.
 */
export function relatoriaNaPautaDaCamara(itens: unknown, idProposta: number, orgao: string, reuniao: string, partidos: ReadonlyMap<string, string> = new Map()): Relatoria | null {
  for (const it of lista(itens)) {
    const id = Number((it?.proposicaoRelacionada_ ?? it?.proposicao_)?.id);
    if (id !== idProposta) continue;
    const r = it?.relator, rid = codigo(r?.id), nome = texto(r?.nome, 80);
    if (!rid || !nome) continue;
    return montarRelatoria("Câmara", orgao, montarPessoa(`camara:${rid}`, nome, texto(r?.siglaPartido, 30) ?? partidos.get(`camara:${rid}`) ?? "", texto(r?.siglaUf, 2) ?? ""), null, dia(reuniao));
  }
  return null;
}

/**
 * O relator atual de uma proposta do Senado: as linhas de `/processo/relatoria?codigoMateria=`. Vale a designação sem data
 * de destituição, de relator (não relator ad hoc nem revisor) e de senador; havendo mais de uma (a proposta em duas
 * comissões), a mais recente.
 */
export function relatoriaDoSenado(linhas: unknown): Relatoria | null {
  const atuais = lista(linhas)
    .filter((x) => !x?.dataDestituicao && x?.descricaoTipoRelator === "Relator" && (x?.siglaCasa ?? x?.casaRelator) === "SF" && codigo(x?.codigoParlamentar) && texto(x?.nomeParlamentar, 80) && texto(x?.siglaColegiado, 30))
    .sort((a, b) => comparar(String(b.dataDesignacao ?? ""), String(a.dataDesignacao ?? "")));
  const x = atuais[0];
  if (!x) return null;
  return montarRelatoria("Senado", texto(x.siglaColegiado, 30)!, montarPessoa(`senado:${codigo(x.codigoParlamentar)}`, texto(x.nomeParlamentar, 80)!, texto(x.siglaPartidoParlamentar, 30) ?? "", texto(x.ufParlamentar, 2) ?? ""), dia(x.dataDesignacao), null);
}

/* ---------------- junção com a leitura anterior ---------------- */

/** O que cada leitura trouxe nesta execução; ausente ou null é "a fonte falhou" e a parte anterior fica como estava. */
export type Lidas = {
  lideres?: Partial<Record<ChaveDaCasa, Lider[] | null>>;
  comissoes?: Partial<Record<ChaveDaCasa, Comissao[] | null>>;
  frentes?: Partial<Record<ChaveDaCasa, Frente[] | null>>;
  relatores?: Partial<Record<ChaveDaCasa, [string, Relatoria][] | null>>;
};

const CHAVES: ChaveDaCasa[] = ["camara", "senado"];

function juntarParte<T>(
  antes: T[], leituraAntes: Record<ChaveDaCasa, string | null>, lidas: Partial<Record<ChaveDaCasa, T[] | null>> | undefined,
  daChave: (x: T) => ChaveDaCasa, ordenar: (l: T[]) => T[], agora: string,
): { itens: T[]; leitura: Record<ChaveDaCasa, string | null> } {
  const itens: T[] = [];
  const leitura: Record<ChaveDaCasa, string | null> = { camara: null, senado: null };
  for (const k of CHAVES) {
    const velhos = antes.filter((x) => daChave(x) === k);
    const novos = lidas?.[k];
    if (!novos) {
      itens.push(...velhos);
      leitura[k] = leituraAntes[k];
      continue;
    }
    const ordenados = ordenar(novos.filter((x) => daChave(x) === k));
    itens.push(...ordenados);
    // Igual ao que já havia: a data da leitura anterior fica (o arquivo não ganha commit à toa).
    leitura[k] = leituraAntes[k] && JSON.stringify(ordenar(velhos)) === JSON.stringify(ordenados) ? leituraAntes[k] : agora;
  }
  return { itens: ordenar(itens), leitura };
}

const chaveDaCasa = (c: "Câmara" | "Senado" | Casa): ChaveDaCasa => (c === "Câmara" ? "camara" : "senado");
const ordenarLideres = (l: Lider[]) => [...l].sort(porLider);
const ordenarFrentes = (l: Frente[]) => [...l].sort((a, b) => a.id - b.id);
const ordenarRelatores = (l: [string, Relatoria][]) => [...l].sort((a, b) => comparar(a[0], b[0]));

/**
 * Junta as leituras desta execução ao arquivo anterior. Parte que falhou mantém a anterior e a data dela; parte lida com
 * o mesmo conteúdo mantém a data anterior; `geradoEm` só muda se algo mudou. Sem anterior, parte que falhou fica vazia.
 */
export function juntarQuemDecide(anterior: ArquivoQuemDecide | null, lidas: Lidas, agora: string): ArquivoQuemDecide {
  const leitura: Leitura = leituraVazia();
  const base = anterior?.leitura ?? leituraVazia();
  const lideres = juntarParte(anterior?.lideres ?? [], base.lideres, lidas.lideres, (l) => chaveDaCasa(l.casa), ordenarLideres, agora);
  const comissoes = juntarParte(anterior?.comissoes ?? [], base.comissoes, lidas.comissoes, (c) => chaveDaCasa(c.casa), ordenarComissoes, agora);
  const frentes = juntarParte(anterior?.frentes ?? [], base.frentes, lidas.frentes, () => "camara", ordenarFrentes, agora);
  const relatores = juntarParte(Object.entries(anterior?.relatores ?? {}), base.relatores, lidas.relatores, ([, r]) => chaveDaCasa(r.casa), ordenarRelatores, agora);
  leitura.lideres = lideres.leitura;
  leitura.comissoes = comissoes.leitura;
  leitura.frentes = frentes.leitura;
  leitura.relatores = relatores.leitura;
  const novo: ArquivoQuemDecide = {
    versao: VERSAO_QUEM_DECIDE, geradoEm: agora, lideres: lideres.itens, comissoes: comissoes.itens, frentes: frentes.itens,
    relatores: Object.fromEntries(relatores.itens), leitura,
  };
  const semData = (x: ArquivoQuemDecide) => JSON.stringify({ ...x, geradoEm: "" });
  if (anterior && semData(anterior) === semData(novo)) novo.geradoEm = anterior.geradoEm;
  return novo;
}
