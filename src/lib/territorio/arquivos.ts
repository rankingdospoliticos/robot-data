/**
 * Formato dos arquivos que o robô `scripts/robos/territorio.ts` publica no ramo `dados` (pasta `territorio/`) e os
 * leitores estritos que o site e o próprio robô usam antes de confiar neles. O repositório é público: o conteúdo é
 * tratado como não confiável. Qualquer tipo errado, número que não é finito ou fora da faixa plausível, código IBGE de
 * outro estado ou nome estranho faz o leitor devolver null (o arquivo inteiro não presta). Campos que não estão no
 * formato são descartados. Endereços nunca vêm do arquivo: o link de cada fonte é uma constante daqui.
 *
 * Módulo puro (sem rede, sem Node, sem alias "@/"): o robô importa direto e o Vitest testa.
 *
 *  - `territorio/estados.json`: população por UF e do Brasil (IBGE), arrecadação federal dos 12 últimos meses
 *    completos (Receita), repasses da União no mesmo período (Tesouro) e a nota CAPAG (Tesouro), mais o estado de cada
 *    uma das oito fontes do território (as quatro dos estados e as quatro das cidades).
 *  - `territorio/<UF>.json`: as cidades do estado, da lista oficial do IBGE, com população, área, densidade e PIB.
 */
import {
  CODIGO_POR_SIGLA, LISTA_DE_SIGLAS, NOTAS_CAPAG, PAGINA_ARRECADACAO, PAGINA_CAPAG, PAGINA_POPULACAO, PAGINA_REPASSES, SIGLAS,
  type AnosDaUF, type ArrecadacaoUFs, type CapagUF, type CapagUFs, type Municipio, type NotaCapag, type PopulacaoUFs, type RepassesUFs,
} from "./fontes.ts";

export const VERSAO_TERRITORIO = 1;

/** Tamanho máximo, em bytes, de cada arquivo lido do ramo `dados` (o maior estado, MG, tem ~95 KB). */
export const MAX_BYTES_ESTADOS = 64 * 1024;
export const MAX_BYTES_UF = 512 * 1024;

/** As fontes dos números dos estados e das cidades, cada uma com o seu estado no `estados.json`. */
export const FONTES_DOS_ESTADOS = ["populacao", "arrecadacao", "repasses", "capag"] as const;
export const FONTES_DAS_CIDADES = ["municipios", "populacaoMunicipios", "censo", "pib"] as const;
export const FONTES_DO_TERRITORIO = [...FONTES_DOS_ESTADOS, ...FONTES_DAS_CIDADES] as const;
export type FonteDoTerritorio = (typeof FONTES_DO_TERRITORIO)[number];

/** Nome de cada fonte para quem lê o aviso da conferência. */
export const NOME_DA_FONTE_DO_TERRITORIO: Record<FonteDoTerritorio, string> = {
  populacao: "IBGE (população dos estados)",
  arrecadacao: "Receita Federal (arrecadação)",
  repasses: "Tesouro Nacional (repasses da União)",
  capag: "Tesouro Nacional (CAPAG)",
  municipios: "IBGE (lista de municípios)",
  populacaoMunicipios: "IBGE (população das cidades)",
  censo: "IBGE (Censo, área e densidade)",
  pib: "IBGE (PIB dos municípios)",
};

/**
 * Estado de uma fonte. `lidoEm`: a última vez que o robô leu a fonte oficial com sucesso (avança a cada execução boa,
 * mesmo com o conteúdo igual: é a data que a tela mostra). `semRespostaDesde`: início da falha, só quando `estado` é
 * "falhou"; os números e o `lidoEm` da última leitura boa continuam no arquivo.
 */
export type LeituraDaFonte = { estado: "ok" | "falhou"; lidoEm: string | null; semRespostaDesde?: string };

export type ArquivoEstados = {
  versao: typeof VERSAO_TERRITORIO;
  /** Quando o robô gravou o arquivo (toda execução; a conferência diária acusa o robô parado por esta data). */
  geradoEm: string;
  fontes: Record<FonteDoTerritorio, LeituraDaFonte>;
  populacao: Omit<PopulacaoUFs, "url"> | null;
  arrecadacao: Omit<ArrecadacaoUFs, "url"> | null;
  repasses: Omit<RepassesUFs, "url"> | null;
  capag: Omit<CapagUFs, "url"> | null;
};

export type ArquivoUF = {
  versao: typeof VERSAO_TERRITORIO;
  sigla: string;
  anos: AnosDaUF;
  /** Lista oficial do IBGE, em ordem alfabética. */
  municipios: Municipio[];
};

/**
 * O panorama dos 27 estados que as telas usam. `lidoEm` é a leitura boa MAIS ANTIGA entre as fontes dos estados que têm
 * número: todo número da tela foi lido nessa data ou depois, e uma fonte fora do ar puxa a data para trás.
 */
export type Panorama = {
  lidoEm: string;
  populacao: PopulacaoUFs | null;
  arrecadacao: ArrecadacaoUFs | null;
  repasses: RepassesUFs | null;
  capag: CapagUFs | null;
};

/** Faixas plausíveis de cada número. Fora delas o arquivo é recusado (e o robô trata a fonte como falha). */
export const FAIXAS = {
  ano: [1990, 2100],
  popUF: [100_000, 100_000_000],
  popBrasil: [100_000_000, 1_000_000_000],
  /** Reais em 12 meses, por UF e no Brasil. */
  reaisUF: [0, 1e13],
  reaisBrasil: [1, 1e14],
  endividamento: [0, 10_000],
  popCidade: [0, 50_000_000],
  /** km² (a maior cidade, Altamira, tem ~160 mil). */
  area: [0, 200_000],
  /** Habitantes por km². */
  dens: [0, 100_000],
  /** PIB da cidade em reais. */
  pib: [0, 1e13],
  pibPct: [0, 100],
} as const satisfies Record<string, readonly [number, number]>;

export const MAX_CIDADES_POR_UF = 1000;
export const MAX_NOME_CIDADE = 80;

/* ---------------- peças ---------------- */

type Faixa = readonly [number, number];
const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const numero = (x: unknown, [min, max]: Faixa): number | null => (typeof x === "number" && Number.isFinite(x) && x >= min && x <= max ? x : null);
const inteiro = (x: unknown, f: Faixa): number | null => { const n = numero(x, f); return n != null && Number.isInteger(n) ? n : null; };
/** `undefined` quando o valor não presta; `null` quando o arquivo diz que não há dado. */
const opcional = (x: unknown, ler: (v: unknown) => number | null): number | null | undefined => (x === null ? null : (ler(x) ?? undefined));

const MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DIA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const instante = (x: unknown): string | null => (typeof x === "string" && INSTANTE.test(x) && !Number.isNaN(Date.parse(x)) ? x : null);
const mesesDeDistancia = (de: string, ate: string) => {
  const [a0, m0] = de.split("-").map(Number) as [number, number];
  const [a1, m1] = ate.split("-").map(Number) as [number, number];
  return a1 * 12 + m1 - (a0 * 12 + m0);
};

/** Um número por UF, as 27, todos na faixa; outras chaves são descartadas. */
function porUF(x: unknown, f: Faixa): Record<string, number> | null {
  const o = obj(x);
  if (!o) return null;
  const r: Record<string, number> = {};
  for (const s of LISTA_DE_SIGLAS) {
    const v = numero(o[s], f);
    if (v == null) return null;
    r[s] = v;
  }
  return r;
}

const soma = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + v, 0);
const perto = (a: number, b: number, folga: number) => Math.abs(a - b) <= Math.abs(b) * folga;

/* ---------------- blocos do estados.json ---------------- */

export function lerBlocoPopulacao(x: unknown): Omit<PopulacaoUFs, "url"> | null {
  const o = obj(x);
  const ano = inteiro(o?.["ano"], FAIXAS.ano);
  const brasil = numero(o?.["brasil"], FAIXAS.popBrasil);
  const uf = porUF(o?.["porUF"], FAIXAS.popUF);
  // As UFs somam o Brasil (folga pequena para arredondamento da fonte).
  if (ano == null || brasil == null || !uf || !perto(soma(uf), brasil, 0.01)) return null;
  return { ano, brasil, porUF: uf };
}

function lerPeriodoComValores(x: unknown): { de: string; ate: string; porUF: Record<string, number>; brasil: number } | null {
  const o = obj(x);
  const de = o?.["de"], ate = o?.["ate"];
  if (typeof de !== "string" || typeof ate !== "string" || !MES.test(de) || !MES.test(ate) || mesesDeDistancia(de, ate) !== 11) return null;
  const uf = porUF(o?.["porUF"], FAIXAS.reaisUF);
  const brasil = numero(o?.["brasil"], FAIXAS.reaisBrasil);
  if (!uf || brasil == null || !perto(soma(uf), brasil, 1e-6)) return null;
  return { de, ate, porUF: uf, brasil };
}

export const lerBlocoArrecadacao = (x: unknown): Omit<ArrecadacaoUFs, "url"> | null => lerPeriodoComValores(x);
export const lerBlocoRepasses = (x: unknown): Omit<RepassesUFs, "url"> | null => lerPeriodoComValores(x);

export function lerBlocoCapag(x: unknown): Omit<CapagUFs, "url"> | null {
  const o = obj(x);
  const ano = inteiro(o?.["ano"], FAIXAS.ano);
  const pub = o?.["publicadoEm"];
  const publicadoEm = pub === null ? null : typeof pub === "string" && DIA.test(pub) ? pub : undefined;
  const notas = obj(o?.["porUF"]);
  if (ano == null || publicadoEm === undefined || !notas) return null;
  const uf: Record<string, CapagUF> = {};
  for (const s of LISTA_DE_SIGLAS) {
    const n = obj(notas[s]);
    if (!n) return null;
    const nota = n["nota"] === null ? null : (NOTAS_CAPAG as readonly unknown[]).includes(n["nota"]) ? (n["nota"] as NotaCapag) : undefined;
    const endividamento = opcional(n["endividamento"], (v) => numero(v, FAIXAS.endividamento));
    if (nota === undefined || endividamento === undefined) return null;
    uf[s] = { nota, endividamento };
  }
  return { ano, publicadoEm, porUF: uf };
}

function lerLeitura(x: unknown): LeituraDaFonte | null {
  const o = obj(x);
  if (!o || (o["estado"] !== "ok" && o["estado"] !== "falhou")) return null;
  const lidoEm = o["lidoEm"] === null ? null : instante(o["lidoEm"]);
  if (lidoEm === null && o["lidoEm"] !== null) return null;
  if (o["estado"] === "ok") return lidoEm ? { estado: "ok", lidoEm } : null;
  const desde = instante(o["semRespostaDesde"]);
  return desde ? { estado: "falhou", lidoEm, semRespostaDesde: desde } : null;
}

/** `estados.json` inteiro, ou null se qualquer parte não presta. */
export function lerEstados(bruto: unknown): ArquivoEstados | null {
  const o = obj(bruto);
  if (!o || o["versao"] !== VERSAO_TERRITORIO) return null;
  const geradoEm = instante(o["geradoEm"]);
  const f = obj(o["fontes"]);
  if (!geradoEm || !f) return null;
  const fontes = {} as Record<FonteDoTerritorio, LeituraDaFonte>;
  for (const nome of FONTES_DO_TERRITORIO) {
    const l = lerLeitura(f[nome]);
    if (!l) return null;
    fontes[nome] = l;
  }
  const bloco = <T>(chave: (typeof FONTES_DOS_ESTADOS)[number], ler: (x: unknown) => T | null): T | null | undefined => {
    if (o[chave] === null) return fontes[chave].estado === "ok" ? undefined : null; // fonte "ok" sem número não presta
    if (!fontes[chave].lidoEm) return undefined; // número sem a data em que foi lido não presta
    return ler(o[chave]) ?? undefined;
  };
  const populacao = bloco("populacao", lerBlocoPopulacao);
  const arrecadacao = bloco("arrecadacao", lerBlocoArrecadacao);
  const repasses = bloco("repasses", lerBlocoRepasses);
  const capag = bloco("capag", lerBlocoCapag);
  if (populacao === undefined || arrecadacao === undefined || repasses === undefined || capag === undefined) return null;
  return { versao: VERSAO_TERRITORIO, geradoEm, fontes, populacao, arrecadacao, repasses, capag };
}

/* ---------------- arquivo de uma UF ---------------- */

/** Controle (Cc), formatação invisível e de direção do texto (Cf, como U+202E), metade de par (Cs), quebra de linha e de parágrafo (Zl, Zp), < e >. */
const CONTROLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>]/u;

/** Nome de cidade: texto curto, sem caractere de controle, invisível ou de direção, nem sinal de marcação. */
export function nomeDeCidade(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const t = x.trim();
  return t.length >= 1 && t.length <= MAX_NOME_CIDADE && !CONTROLE.test(t) ? t : null;
}

/** Código IBGE de 7 dígitos de uma cidade da UF dada (o prefixo é o código da UF). */
export function codigoDaCidade(x: unknown, sigla: string): number | null {
  const id = typeof x === "number" ? x : NaN;
  const prefixo = CODIGO_POR_SIGLA[sigla];
  return Number.isInteger(id) && prefixo && /^\d{7}$/.test(String(id)) && String(id).startsWith(prefixo) ? id : null;
}

export function lerMunicipio(x: unknown, sigla: string): Municipio | null {
  const o = obj(x);
  const id = codigoDaCidade(o?.["id"], sigla);
  const nome = nomeDeCidade(o?.["nome"]);
  if (!o || id == null || !nome) return null;
  const pop = opcional(o["pop"], (v) => inteiro(v, FAIXAS.popCidade));
  const area = opcional(o["area"], (v) => numero(v, FAIXAS.area));
  const dens = opcional(o["dens"], (v) => numero(v, FAIXAS.dens));
  const pib = opcional(o["pib"], (v) => numero(v, FAIXAS.pib));
  const pibPct = opcional(o["pibPct"], (v) => numero(v, FAIXAS.pibPct));
  if (pop === undefined || area === undefined || dens === undefined || pib === undefined || pibPct === undefined) return null;
  return { id, nome, pop, area, dens, pib, pibPct };
}

/** `<UF>.json`, ou null se não presta (inclusive se é de outro estado). */
export function lerMunicipiosDaUF(bruto: unknown, sigla: string): ArquivoUF | null {
  const o = obj(bruto);
  if (!o || o["versao"] !== VERSAO_TERRITORIO || !SIGLAS.has(sigla) || o["sigla"] !== sigla) return null;
  const a = obj(o["anos"]);
  const ano = (v: unknown) => opcional(v, (x) => inteiro(x, FAIXAS.ano));
  const anos = { pop: ano(a?.["pop"]), censo: ano(a?.["censo"]), pib: ano(a?.["pib"]) };
  if (!a || anos.pop === undefined || anos.censo === undefined || anos.pib === undefined) return null;
  const lista = o["municipios"];
  if (!Array.isArray(lista) || !lista.length || lista.length > MAX_CIDADES_POR_UF) return null;
  const municipios: Municipio[] = [];
  const vistos = new Set<number>();
  for (const x of lista) {
    const m = lerMunicipio(x, sigla);
    if (!m || vistos.has(m.id)) return null;
    vistos.add(m.id);
    municipios.push(m);
  }
  return { versao: VERSAO_TERRITORIO, sigla, anos: anos as AnosDaUF, municipios };
}

/* ---------------- do arquivo para a tela ---------------- */

/** O panorama a partir do `estados.json` (null quando o arquivo não pôde ser lido). Os links são os fixos daqui. */
export function panoramaDoArquivo(a: ArquivoEstados | null): Panorama {
  if (!a) return { lidoEm: "", populacao: null, arrecadacao: null, repasses: null, capag: null };
  const lidas = FONTES_DOS_ESTADOS.filter((f) => a[f]).map((f) => a.fontes[f].lidoEm).filter((x): x is string => !!x).sort();
  return {
    lidoEm: lidas[0] ?? "",
    populacao: a.populacao && { ...a.populacao, url: PAGINA_POPULACAO },
    arrecadacao: a.arrecadacao && { ...a.arrecadacao, url: PAGINA_ARRECADACAO },
    repasses: a.repasses && { ...a.repasses, url: PAGINA_REPASSES },
    capag: a.capag && { ...a.capag, url: PAGINA_CAPAG },
  };
}

/* ---------------- leitura com limite de tamanho ---------------- */

/**
 * O corpo de uma resposta como texto, parando (com erro) quando passa de `maxBytes`: um arquivo gigante não chega a
 * ocupar a memória. Usado pelo site (ramo `dados`) e pelo robô (fontes oficiais).
 */
export async function textoComLimite(res: Response, maxBytes: number): Promise<string> {
  const declarado = Number(res.headers.get("content-length"));
  if (Number.isFinite(declarado) && declarado > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`resposta de ${declarado} bytes passa do limite de ${maxBytes}`);
  }
  if (!res.body) return "";
  const leitor = res.body.getReader();
  const pedacos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await leitor.cancel().catch(() => {});
      throw new Error(`resposta passa do limite de ${maxBytes} bytes`);
    }
    pedacos.push(value);
  }
  const tudo = new Uint8Array(total);
  let p = 0;
  for (const c of pedacos) { tudo.set(c, p); p += c.byteLength; }
  return new TextDecoder("utf-8").decode(tudo);
}
