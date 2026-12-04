/**
 * Discursos no Plenário (p17): forma do arquivo `brasilia/discursos.json` (ramo `dados`), leitor tolerante e as
 * funções que as telas usam (por tema e por parlamentar).
 *
 * Só entra discurso que já tem o RESUMO OFICIAL da Câmara (`sumario`) ou do Senado (`Resumo`); o arquivo não guarda
 * transcrição nem palavras-chave (elas só servem ao robô para achar o tema). O resumo é cortado em ~300 caracteres.
 * Cada discurso leva a mesma chave de parlamentar de `votos.json` e `composicao.json` ("camara:<id>", "senado:<código>").
 *
 * Fontes oficiais, sem chave (a coleta fica em `scripts/robos/discursos.ts`): Câmara `/deputados/{id}/discursos`
 * e Senado `/plenario/lista/discursos/{início}/{fim}`. O assunto vem do Jev no robô (`assunto-jev.ts`) ou da regra; sem dado de usuário: é tudo público.
 *
 * Módulo puro, sem rede e sem o apelido "@/": o robô importa direto (Node lê o .ts) e o Vitest testa.
 * Mantenha a ordem dos campos em `montarDiscurso` igual à de `lerDiscursos`: o arquivo relido tem que sair igual,
 * senão o ramo `dados` ganha commit à toa.
 */
import { montarPessoa, TEMAS_DO_SITE, type Pessoa } from "./quem-decide.ts";
import type { Tema } from "./tema.ts";

export const VERSAO_DISCURSOS = 1;
/** Quantos dias para trás o robô lê (o arquivo guarda só essa janela; com 30 dias o arquivo passava de 600 KB). */
export const JANELA_DIAS = 21;
/** O Senado publica o resumo semanas depois do discurso: com 21 dias a lista dele ficava vazia. Cabe porque são poucos (~50 por mês). */
export const JANELA_DIAS_SENADO = 60;
/** Tamanho máximo do resumo guardado, em caracteres (corta numa palavra e põe "…"). */
export const MAX_RESUMO = 300;
/** Quantos discursos cada tela mostra. */
export const MAX_NO_TEMA = 8;
export const MAX_DO_PARLAMENTAR = 5;

export type CasaDoDiscurso = "Câmara" | "Senado";

export type Discurso = {
  /** "camara:<deputado>:<AAAA-MM-DDTHH:MM>" (a Câmara não dá id) ou "senado:<CodigoPronunciamento>". */
  id: string;
  casa: CasaDoDiscurso;
  /** AAAA-MM-DD. */
  data: string;
  /** HH:MM; só a Câmara informa. */
  hora?: string;
  parlamentar: Pessoa;
  /** Por extenso: "Breves comunicações", "Discurso", "Pela ordem". */
  tipo: string;
  /** O resumo oficial, cortado em MAX_RESUMO caracteres. */
  resumo: string;
  /** O assunto, pelo Jev (`assunto-jev.ts`) ou, sem ele, pela regra (`temasDoDiscurso`); vazio quando é "Outros assuntos". */
  temas: Tema[];
  /** Link oficial do texto (ou, sem ele, do vídeo). */
  url: string;
};

export type ChaveDaCasa = "camara" | "senado";
/** Quando cada Casa foi lida com sucesso e trouxe conteúdo diferente do anterior; null quando nunca foi. */
export type LeituraDosDiscursos = Record<ChaveDaCasa, string | null>;

export type ArquivoDiscursos = {
  versao: number;
  geradoEm: string;
  periodo: { inicio: string; fim: string };
  discursos: Discurso[];
  leitura: LeituraDosDiscursos;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}$/;
const ID_DO_DISCURSO = /^(camara:[1-9]\d{0,8}:\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?(:\d{1,3})?|senado:[1-9]\d{0,9})$/;
const CHAVE_DE_PARLAMENTAR = /^(camara|senado):[1-9]\d{0,8}$/;

/** Comparação de texto simples e igual em qualquer ambiente. */
const comparar = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/* ---------------- montagem (a ordem dos campos é a do arquivo) ---------------- */

export const montarDiscurso = (
  id: string, casa: CasaDoDiscurso, data: string, hora: string | null, parlamentar: Pessoa, tipo: string, resumo: string, temas: Tema[], url: string,
): Discurso => ({ id, casa, data, ...(hora ? { hora } : {}), parlamentar, tipo, resumo, temas, url });

export const leituraVazia = (): LeituraDosDiscursos => ({ camara: null, senado: null });

/** Do mais recente para o mais antigo; empate pelo id, para a ordem ser sempre a mesma. */
export const porMaisRecente = (a: Discurso, b: Discurso): number =>
  comparar(b.data, a.data) || comparar(b.hora ?? "", a.hora ?? "") || comparar(a.id, b.id);

export const ordenarDiscursos = (l: readonly Discurso[]): Discurso[] => [...l].sort(porMaisRecente);

/** Como o arquivo é gravado: um espaço de recuo, fim de linha no fim, como os outros arquivos do robô. */
export const serializarDiscursos = (a: ArquivoDiscursos): string => `${JSON.stringify(a, null, 1)}\n`;

/* ---------------- leitor tolerante ---------------- */

const texto = (v: unknown, max: number): string | null => (typeof v === "string" && v.replace(/\s+/g, " ").trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const lista = (v: unknown): Solto[] => (Array.isArray(v) ? v : []);
const dataValida = (v: unknown): string | null => (typeof v === "string" && DATA.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) ? v : null);
/** Só link http(s): o que vem do arquivo vira `href`. */
const linkValido = (v: unknown): string | null => (typeof v === "string" && /^https?:\/\/[^\s]+$/.test(v) && v.length <= 400 ? v : null);

function lerPessoa(v: Solto): Pessoa | null {
  const chave = typeof v?.chave === "string" && CHAVE_DE_PARLAMENTAR.test(v.chave) ? v.chave : null;
  const nome = texto(v?.nome, 80);
  return chave && nome ? montarPessoa(chave, nome, typeof v?.partido === "string" ? v.partido.trim().slice(0, 30) : "", texto(v?.uf, 2) ?? "") : null;
}

function lerTemas(v: unknown): Tema[] {
  const out: Tema[] = [];
  for (const t of lista(v)) if (TEMAS_DO_SITE.includes(t) && t !== "geral" && !out.includes(t)) out.push(t);
  return out;
}

function lerDiscurso(v: Solto): Discurso | null {
  const id = typeof v?.id === "string" && ID_DO_DISCURSO.test(v.id) ? v.id : null;
  const casa: CasaDoDiscurso | null = v?.casa === "Câmara" || v?.casa === "Senado" ? v.casa : null;
  const data = dataValida(v?.data), parlamentar = lerPessoa(v?.parlamentar);
  const tipo = texto(v?.tipo, 80), resumo = texto(v?.resumo, MAX_RESUMO + 1), url = linkValido(v?.url);
  if (!id || !casa || !data || !parlamentar || !tipo || !resumo || !url) return null;
  // O id diz a Casa: "camara:" só combina com Câmara.
  if (!id.startsWith(casa === "Câmara" ? "camara:" : "senado:")) return null;
  return montarDiscurso(id, casa, data, typeof v?.hora === "string" && HORA.test(v.hora) ? v.hora : null, parlamentar, tipo, resumo, lerTemas(v?.temas), url);
}

function lerLeitura(v: Solto): LeituraDosDiscursos {
  const quando = (x: unknown) => (typeof x === "string" && !Number.isNaN(Date.parse(x)) ? x.slice(0, 40) : null);
  return { camara: quando(v?.camara), senado: quando(v?.senado) };
}

/**
 * Valida o arquivo: null se faltam `geradoEm`, o período ou o formato geral; item malformado sai e o resto fica
 * (id repetido também: vale o primeiro).
 */
export function lerDiscursos(bruto: Solto): ArquivoDiscursos | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const geradoEm = texto(bruto.geradoEm, 40);
  if (!geradoEm || Number.isNaN(Date.parse(geradoEm))) return null;
  const inicio = dataValida(bruto.periodo?.inicio), fim = dataValida(bruto.periodo?.fim);
  if (!inicio || !fim || !Array.isArray(bruto.discursos)) return null;
  const vistos = new Set<string>();
  const discursos: Discurso[] = [];
  for (const x of bruto.discursos) {
    const d = lerDiscurso(x);
    if (!d || vistos.has(d.id)) continue;
    vistos.add(d.id);
    discursos.push(d);
  }
  return {
    versao: Number.isInteger(bruto.versao) ? bruto.versao : 0,
    geradoEm, periodo: { inicio, fim }, discursos, leitura: lerLeitura(bruto.leitura),
  };
}

/* ---------------- para as telas ---------------- */

/**
 * Os discursos mais recentes de um tema. `geral` ("Outros assuntos") fica com os que nenhuma regra de assunto acertou,
 * como a página do tema faz com as votações. Sem arquivo, lista vazia.
 */
export function discursosDoTema(arq: Pick<ArquivoDiscursos, "discursos"> | null, tema: Tema, n = MAX_NO_TEMA): Discurso[] {
  return todosDoTema(arq, tema).slice(0, n);
}

const todosDoTema = (arq: Pick<ArquivoDiscursos, "discursos"> | null, tema: Tema): Discurso[] =>
  ordenarDiscursos((arq?.discursos ?? []).filter((d) => (tema === "geral" ? d.temas.length === 0 : d.temas.includes(tema))));

/** Os discursos mais recentes de um parlamentar (a chave é a de `votos.json`). */
export function discursosDoParlamentar(arq: Pick<ArquivoDiscursos, "discursos"> | null, chave: string, n = MAX_DO_PARLAMENTAR): Discurso[] {
  return ordenarDiscursos((arq?.discursos ?? []).filter((d) => d.parlamentar.chave === chave)).slice(0, n);
}

/** O que a tela precisa de um bloco: os itens, quantos há no total (a lista corta) e de quando é o dado. */
export type DiscursosNaTela = { itens: Discurso[]; total: number; desde: string; lidoEm: string };

/** O bloco de um tema; null sem arquivo (o bloco some). Tema sem discurso devolve `itens` vazio, e a tela diz isso. */
export function discursosDoTemaNaTela(arq: ArquivoDiscursos | null, tema: Tema, n = MAX_NO_TEMA): DiscursosNaTela | null {
  if (!arq) return null;
  const todos = todosDoTema(arq, tema);
  return { itens: todos.slice(0, n), total: todos.length, desde: arq.periodo.inicio, lidoEm: arq.geradoEm };
}

/** O bloco de um parlamentar; null sem arquivo ou sem nenhum discurso no período (o bloco some). */
export function discursosDoParlamentarNaTela(arq: ArquivoDiscursos | null, chave: string, n = MAX_DO_PARLAMENTAR): DiscursosNaTela | null {
  if (!arq) return null;
  const todos = discursosDoParlamentar(arq, chave, Number.POSITIVE_INFINITY);
  return todos.length ? { itens: todos.slice(0, n), total: todos.length, desde: arq.periodo.inicio, lidoEm: arq.geradoEm } : null;
}
