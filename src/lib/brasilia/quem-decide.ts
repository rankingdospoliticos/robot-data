/**
 * "Quem decide": quem tem o poder de andar com um assunto no Congresso. Forma do arquivo
 * `brasilia/quem-decide.json` (ramo `dados`), leitor tolerante e as funções que as telas usam:
 *  - líderes de partido, bloco, Governo, Oposição, Maioria e Minoria (por Casa);
 *  - comissões permanentes de cada Casa, com os assuntos que tratam (tabela fixa em `coleta-quem-decide.ts`),
 *    o presidente e quem é titular;
 *  - frentes parlamentares da Câmara, com os assuntos (as mesmas regras de `temaDoTexto`), o coordenador e o
 *    número de membros;
 *  - o relator das propostas que estão na pauta de hoje em diante.
 *
 * Fontes oficiais, sem chave (a coleta fica em `scripts/robos/quem-decide.ts`): dados abertos da Câmara e do Senado.
 * Sem IA e sem dado de usuário: é tudo público. Todo parlamentar leva a mesma chave de `votos.json` e de
 * `composicao.json` ("camara:<id>" ou "senado:<código>"), então a página de cada um é achada por ela.
 *
 * Módulo puro, sem import de rede e sem o apelido "@/": o robô importa direto (Node lê o .ts) e o Vitest testa.
 * Mantenha a ordem dos campos em cada `montar...` igual à de `lerQuemDecide`: o arquivo relido tem que sair igual,
 * senão o ramo `dados` ganha commit à toa.
 */
import type { Tema } from "./tema.ts";
import type { Casa } from "./tipos.ts";

export const VERSAO_QUEM_DECIDE = 1;
/** Quantas frentes a página de um tema mostra. */
export const MAX_FRENTES_NO_TEMA = 6;

/** Os 15 temas do site, para conferir o que vem do arquivo (o teste garante que é a mesma lista de `TEMAS`). */
export const TEMAS_DO_SITE: readonly Tema[] = [
  "contas", "orcamento", "saude", "educacao", "seguranca", "trabalho", "ambiente", "agro", "cidades", "economia", "direitos", "estado", "mundo", "homenagens", "geral",
];

export type CasaDaComissao = "Câmara" | "Senado";

/** Um deputado ou senador, com a chave de `votos.json`. `partido` é "" quando a fonte não o informa (a tela mostra só a UF). */
export type Pessoa = { chave: string; nome: string; partido: string; uf: string };

/** O líder atual de uma bancada. `cargo` vem por extenso e sem a Casa ("Líder do PL"); a Casa fica ao lado. */
export type Lider = { casa: Casa; cargo: string; parlamentar: Pessoa };

export type Comissao = {
  casa: CasaDaComissao;
  sigla: string;
  nome: string;
  /** Os assuntos que a comissão trata; vazio quando não há um claro. */
  temas: Tema[];
  presidente: Pessoa | null;
  /** Chaves de quem é titular (o presidente e os vice-presidentes incluídos; os suplentes não). */
  titulares: string[];
};

export type Frente = {
  id: number;
  titulo: string;
  temas: Tema[];
  coordenador: Pessoa | null;
  membros: number;
};

/**
 * O relator de uma proposta que está na pauta. Câmara: o `relator` do item da pauta da reunião (`reuniao` é o dia dela e
 * `orgao` a sigla do órgão que a faz; reunião conjunta traz as siglas separadas por vírgula). Senado: o relator sem data de
 * destituição, em `orgao` (o colegiado) desde `desde`.
 */
export type Relatoria = { casa: CasaDaComissao; orgao: string; relator: Pessoa; desde?: string; reuniao?: string };

export const PARTES = ["lideres", "comissoes", "frentes", "relatores"] as const;
export type Parte = (typeof PARTES)[number];
export type ChaveDaCasa = "camara" | "senado";
/** Quando cada parte de cada Casa foi lida com sucesso (a data só muda quando o conteúdo muda); null quando nunca foi. */
export type Leitura = Record<Parte, Record<ChaveDaCasa, string | null>>;

export type ArquivoQuemDecide = {
  versao: number;
  geradoEm: string;
  lideres: Lider[];
  comissoes: Comissao[];
  frentes: Frente[];
  /** Da proposta no formato do Acompanhar ("PL 4675/2025 Câmara") à relatoria. */
  relatores: Record<string, Relatoria>;
  leitura: Leitura;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const CHAVE_DE_PARLAMENTAR = /^(camara|senado):[1-9]\d{0,8}$/;
const CASAS: Casa[] = ["Câmara", "Senado", "Congresso"];

/* ---------------- montagem (a ordem dos campos é a do arquivo) ---------------- */

export const montarPessoa = (chave: string, nome: string, partido: string, uf: string): Pessoa => ({ chave, nome, partido, uf });
export const montarLider = (casa: Casa, cargo: string, parlamentar: Pessoa): Lider => ({ casa, cargo, parlamentar });
export const montarComissao = (casa: CasaDaComissao, sigla: string, nome: string, temas: Tema[], presidente: Pessoa | null, titulares: string[]): Comissao => ({ casa, sigla, nome, temas, presidente, titulares });
export const montarFrente = (id: number, titulo: string, temas: Tema[], coordenador: Pessoa | null, membros: number): Frente => ({ id, titulo, temas, coordenador, membros });
export const montarRelatoria = (casa: CasaDaComissao, orgao: string, relator: Pessoa, desde: string | null = null, reuniao: string | null = null): Relatoria => ({
  casa, orgao, relator, ...(desde ? { desde } : {}), ...(reuniao ? { reuniao } : {}),
});

export const leituraVazia = (): Leitura => ({
  lideres: { camara: null, senado: null },
  comissoes: { camara: null, senado: null },
  frentes: { camara: null, senado: null },
  relatores: { camara: null, senado: null },
});

/** Como o arquivo é gravado: um espaço de recuo, fim de linha no fim, como os outros arquivos do robô. */
export const serializarQuemDecide = (a: ArquivoQuemDecide): string => `${JSON.stringify(a, null, 1)}\n`;

/* ---------------- chave da proposta ---------------- */

/**
 * A chave da proposta no formato do Acompanhar (`chaveDaProposta` em `src/lib/acompanhar.ts`): "PL 4675/2025 Câmara",
 * sem a Casa na MPV (o número é único no Congresso) e quando a Casa do evento não é a Câmara nem o Senado.
 * O teste confere que sai igual ao `itemDaProposta(...).chave`.
 */
export const chaveDaPropostaDoEvento = (e: { identificacao: string; sigla: string; casa: Casa }): string =>
  `${e.identificacao}${(e.casa === "Câmara" || e.casa === "Senado") && e.sigla !== "MPV" ? ` ${e.casa}` : ""}`;

/** "PL 4675/2025 Câmara" -> "PL 4675/2025". */
export const identificacaoDaChave = (chave: string): string => chave.replace(/ (Câmara|Senado)$/, "");

/* ---------------- leitor tolerante ---------------- */

const texto = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const lista = (v: unknown): Solto[] => (Array.isArray(v) ? v : []);
const inteiroPositivo = (v: unknown): number | null => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

function lerPessoa(v: Solto): Pessoa | null {
  const chave = typeof v?.chave === "string" && CHAVE_DE_PARLAMENTAR.test(v.chave) ? v.chave : null;
  const nome = texto(v?.nome, 80);
  return chave && nome ? montarPessoa(chave, nome, typeof v?.partido === "string" ? v.partido.trim().slice(0, 30) : "", texto(v?.uf, 2) ?? "") : null;
}

const lerTemas = (v: unknown): Tema[] => {
  const out: Tema[] = [];
  for (const t of lista(v)) if (TEMAS_DO_SITE.includes(t) && !out.includes(t)) out.push(t);
  return out;
};

function lerLider(v: Solto): Lider | null {
  const casa = CASAS.find((c) => c === v?.casa), cargo = texto(v?.cargo, 160), parlamentar = lerPessoa(v?.parlamentar);
  return casa && cargo && parlamentar ? montarLider(casa, cargo, parlamentar) : null;
}

function lerComissao(v: Solto): Comissao | null {
  const casa = v?.casa === "Câmara" || v?.casa === "Senado" ? (v.casa as CasaDaComissao) : null;
  const sigla = texto(v?.sigla, 20), nome = texto(v?.nome, 160);
  if (!casa || !sigla || !nome) return null;
  const titulares = lista(v?.titulares).filter((c): c is string => typeof c === "string" && CHAVE_DE_PARLAMENTAR.test(c));
  return montarComissao(casa, sigla, nome, lerTemas(v?.temas), v?.presidente == null ? null : lerPessoa(v.presidente), titulares);
}

function lerFrente(v: Solto): Frente | null {
  const id = inteiroPositivo(v?.id), titulo = texto(v?.titulo, 240);
  return id && titulo ? montarFrente(id, titulo, lerTemas(v?.temas), v?.coordenador == null ? null : lerPessoa(v.coordenador), Number.isInteger(v?.membros) && v.membros >= 0 ? v.membros : 0) : null;
}

function lerRelatoria(v: Solto): Relatoria | null {
  const casa = v?.casa === "Câmara" || v?.casa === "Senado" ? (v.casa as CasaDaComissao) : null;
  const orgao = texto(v?.orgao, 30), relator = lerPessoa(v?.relator);
  const data = (x: unknown) => (typeof x === "string" && DATA.test(x) ? x : null);
  return casa && orgao && relator ? montarRelatoria(casa, orgao, relator, data(v?.desde), data(v?.reuniao)) : null;
}

function lerLeitura(v: Solto): Leitura {
  const quando = (x: unknown) => (typeof x === "string" && !Number.isNaN(Date.parse(x)) ? x.slice(0, 40) : null);
  const l = leituraVazia();
  for (const p of PARTES) for (const c of ["camara", "senado"] as const) l[p][c] = quando(v?.[p]?.[c]);
  return l;
}

/**
 * Valida o arquivo: null se faltam `geradoEm` ou o formato geral; item malformado sai e o resto fica. Parte ausente
 * vira vazia (o arquivo é escrito por partes, e quem o lê não depende de nenhuma delas).
 */
export function lerQuemDecide(bruto: Solto): ArquivoQuemDecide | null {
  const geradoEm = texto(bruto?.geradoEm, 40);
  if (!geradoEm || Number.isNaN(Date.parse(geradoEm)) || typeof bruto !== "object") return null;
  const relatores: Record<string, Relatoria> = {};
  const rb = bruto.relatores;
  if (rb && typeof rb === "object" && !Array.isArray(rb)) {
    for (const [chave, v] of Object.entries(rb)) {
      const r = lerRelatoria(v);
      if (r && chave.length <= 60) relatores[chave] = r;
    }
  }
  return {
    versao: Number.isInteger(bruto.versao) ? bruto.versao : 0,
    geradoEm,
    lideres: lista(bruto.lideres).map(lerLider).filter((x): x is Lider => x !== null),
    comissoes: lista(bruto.comissoes).map(lerComissao).filter((x): x is Comissao => x !== null),
    frentes: lista(bruto.frentes).map(lerFrente).filter((x): x is Frente => x !== null),
    relatores,
    leitura: lerLeitura(bruto.leitura),
  };
}

/* ---------------- para as telas ---------------- */

const NA_CASA: Record<Casa, string> = { Câmara: "na Câmara", Senado: "no Senado", Congresso: "no Congresso" };
const ORDEM_DAS_CASAS: Casa[] = ["Câmara", "Senado", "Congresso"];

/** "Comissão de Saúde" -> "Saúde". */
export const nomeCurtoDaComissao = (nome: string): string => nome.replace(/^Comissão (de|da|do|das|dos)\s+/i, "");

const junta = (itens: string[]) => (itens.length <= 1 ? (itens[0] ?? "") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`);

/** O líder de cada bancada, agrupado por Casa (Câmara, Senado e Congresso, nessa ordem); Casa sem líder fica de fora. */
export function lideresPorCasa(arq: Pick<ArquivoQuemDecide, "lideres">): { casa: Casa; lideres: Lider[] }[] {
  return ORDEM_DAS_CASAS.map((casa) => ({ casa, lideres: arq.lideres.filter((l) => l.casa === casa) })).filter((g) => g.lideres.length > 0);
}

export type ComissaoNoTema = { casa: CasaDaComissao; sigla: string; nome: string; presidente: Pessoa | null };
export type FrenteNoTema = { id: number; titulo: string; coordenador: Pessoa | null; membros: number };
export type RelatorNoTema = { chave: string; identificacao: string; casa: Casa; url: string; data: string; hora: string | null; orgao: string; onde: string; relator: Pessoa; desde: string | null; reuniao: string | null };
export type QuemDecideNoTema = { comissoes: ComissaoNoTema[]; relatores: RelatorNoTema[]; frentes: FrenteNoTema[]; lidoEm: string };

/** O evento de pauta com o que a página precisa para mostrar a proposta. */
type PautaDoTema = { identificacao: string; sigla: string; casa: Casa; url: string; data: string; hora: string | null };

const porMaisCedo = (a: PautaDoTema, b: PautaDoTema) => a.data.localeCompare(b.data) || (a.hora ?? "99:99").localeCompare(b.hora ?? "99:99") || a.identificacao.localeCompare(b.identificacao);

/**
 * Quem decide sobre um tema: as comissões que tratam dele (com o presidente), o relator de cada proposta do tema que
 * está na pauta (`pautaDoTema` são os eventos de pauta do tema, de hoje em diante) e as frentes do tema (até
 * MAX_FRENTES_NO_TEMA, as de mais membros primeiro). Sem nada para mostrar, devolve null.
 */
export function quemDecideNoTema(arq: ArquivoQuemDecide | null, tema: Tema, pautaDoTema: readonly PautaDoTema[]): QuemDecideNoTema | null {
  if (!arq) return null;
  const comissoes = arq.comissoes.filter((c) => c.temas.includes(tema)).map((c): ComissaoNoTema => ({ casa: c.casa, sigla: c.sigla, nome: c.nome, presidente: c.presidente }));
  const frentes = arq.frentes
    .filter((f) => f.temas.includes(tema))
    .sort((a, b) => b.membros - a.membros || a.titulo.localeCompare(b.titulo, "pt-BR"))
    .slice(0, MAX_FRENTES_NO_TEMA)
    .map((f): FrenteNoTema => ({ id: f.id, titulo: f.titulo, coordenador: f.coordenador, membros: f.membros }));
  const vistas = new Set<string>();
  const relatores: RelatorNoTema[] = [];
  for (const e of [...pautaDoTema].sort(porMaisCedo)) {
    const chave = chaveDaPropostaDoEvento(e);
    const r = arq.relatores[chave];
    if (!r || vistas.has(chave)) continue;
    vistas.add(chave);
    relatores.push({ chave, identificacao: e.identificacao, casa: e.casa, url: e.url, data: e.data, hora: e.hora, orgao: r.orgao, onde: nomeDoOrgao(arq, r.casa, r.orgao), relator: r.relator, desde: r.desde ?? null, reuniao: r.reuniao ?? null });
  }
  return comissoes.length || relatores.length || frentes.length ? { comissoes, relatores, frentes, lidoEm: arq.geradoEm } : null;
}

/** O órgão em palavras: "Comissão de Saúde", "Plenário", "Comissão especial", "Comissões X e Y" (reunião conjunta) ou, sem nome conhecido, a própria sigla. */
export function nomeDoOrgao(arq: Pick<ArquivoQuemDecide, "comissoes">, casa: CasaDaComissao, orgao: string): string {
  const siglas = orgao.split(",").map((x) => x.trim()).filter(Boolean);
  if (siglas.length > 1) return `Comissões ${siglas.map((x) => nomeCurtoDaComissao(nomeDoOrgao(arq, casa, x))).join(" e ")}`;
  const c = arq.comissoes.find((x) => x.casa === casa && x.sigla === orgao);
  if (c) return c.nome;
  if (orgao === "PLEN") return "Plenário";
  if (orgao === "MESA") return "Mesa Diretora";
  // Comissão especial tem sigla com o número da proposta (PL808514).
  return /\d/.test(orgao) ? "Comissão especial" : orgao;
}

/** "da Comissão de Saúde", "do Plenário", "do órgão CCP". */
export const comArtigo = (nome: string): string => (/^Plen[áa]rio/.test(nome) ? `do ${nome}` : /^(Comiss[ãa]o|Mesa)\b/.test(nome) ? `da ${nome}` : /^Comiss[õo]es /.test(nome) ? `das ${nome}` : `do órgão ${nome}`);

/** "na Comissão de Saúde", "no Plenário", "no órgão CCP". */
export const emOrgao = (nome: string): string => (/^Plen[áa]rio/.test(nome) ? `no ${nome}` : /^(Comiss[ãa]o|Mesa)\b/.test(nome) ? `na ${nome}` : /^Comiss[õo]es /.test(nome) ? `nas ${nome}` : `no órgão ${nome}`);

/** "2026-12-08" -> "08/12". */
const diaEMesCurto = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Os cargos de um deputado ou senador, em frases curtas (a ordem é a da importância): presidência de comissão,
 * liderança, coordenação de frente, relatoria de proposta na pauta e, por último, as comissões em que é titular.
 * Sem cargo, lista vazia. Coordenação e relatoria vão no substantivo porque a fonte não diz o gênero da pessoa.
 */
export function cargosDoParlamentar(arq: ArquivoQuemDecide | null, chave: string): string[] {
  if (!arq) return [];
  const frases: string[] = [];
  const comissoesDele = arq.comissoes.filter((c) => c.presidente?.chave === chave);
  for (const c of comissoesDele) frases.push(`Presidente da ${c.nome} (${c.casa})`);
  for (const l of arq.lideres) if (l.parlamentar.chave === chave) frases.push(`${l.cargo} ${NA_CASA[l.casa]}`);
  for (const f of arq.frentes) if (f.coordenador?.chave === chave) frases.push(/^Frente\b/i.test(f.titulo) ? `Coordenação da ${f.titulo}` : `Coordenação da frente ${f.titulo}`);
  for (const [k, r] of Object.entries(arq.relatores)) {
    if (r.relator.chave !== chave) continue;
    const onde = nomeDoOrgao(arq, r.casa, r.orgao);
    // Câmara: o dado é o relator do item da pauta da reunião, e a frase diz só isso. Senado: o relator em exercício no colegiado.
    frases.push(r.casa === "Câmara" ? `Relatoria do ${identificacaoDaChave(k)} ${emOrgao(onde)}${r.reuniao ? `, reunião de ${diaEMesCurto(r.reuniao)}` : ""}` : `Relatoria do ${identificacaoDaChave(k)}, na pauta ${comArtigo(onde)}`);
  }
  const titular = arq.comissoes.filter((c) => c.titulares.includes(chave) && c.presidente?.chave !== chave);
  if (titular.length === 1) frases.push(`Titular da ${titular[0]!.nome} (${titular[0]!.casa})`);
  else if (titular.length > 1) frases.push(`Titular de ${titular.length} comissões: ${junta(titular.map((c) => nomeCurtoDaComissao(c.nome)))} (${titular[0]!.casa})`);
  return frases;
}
