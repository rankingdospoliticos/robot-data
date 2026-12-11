/**
 * "Onde eu moro" e raio-x da cidade: leitura das respostas das fontes oficiais (IBGE, Receita Federal e Tesouro Nacional).
 * Só contas sobre texto e JSON já baixados: sem rede, sem Node e sem alias "@/", porque o robô
 * (scripts/robos/territorio.ts) importa direto e o Vitest testa. Toda resposta de fonte é tratada como dado não confiável:
 * o que não tem o formato esperado lança erro, e a fonte conta como "falhou" naquela execução.
 */

/**
 * Sem protótipo e congelados: uma chave como "constructor" ou "__proto__" (vinda de quem visita ou de uma fonte) não acha
 * nada, e caminhos e endereços só saem das 27 UFs.
 */
const semPrototipo = (o: Record<string, string>): Readonly<Record<string, string>> => Object.freeze(Object.assign(Object.create(null) as Record<string, string>, o));

export const SIGLA_POR_CODIGO = semPrototipo({
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
});
export const CODIGO_POR_SIGLA = semPrototipo(Object.fromEntries(Object.entries(SIGLA_POR_CODIGO).map(([c, s]) => [s, c])));
/** As 27 siglas, na ordem do código do IBGE. */
export const LISTA_DE_SIGLAS: readonly string[] = Object.values(SIGLA_POR_CODIGO);
export const SIGLAS = new Set(LISTA_DE_SIGLAS);
export const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/* ---------------- Endereços oficiais (fixos; nunca vêm de arquivo) ---------------- */

/** Páginas de cada fonte, para o link da tela. */
export const PAGINA_POPULACAO = "https://sidra.ibge.gov.br/tabela/6579";
export const PAGINA_ARRECADACAO = "https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/dados-abertos/receitas/arrecadacao";
export const PAGINA_REPASSES = "https://www.tesourotransparente.gov.br/ckan/dataset/transferencias-obrigatorias-da-uniao";
export const PAGINA_CAPAG = "https://www.tesourotransparente.gov.br/ckan/dataset/capag-estados";

/** O que o robô baixa. */
export const URL_SIDRA = "https://apisidra.ibge.gov.br/values/";
export const URL_RECEITA = "https://www.gov.br/receitafederal/dados/arrecadacao-estado.csv";
export const CATALOGO_REPASSES = "https://www.tesourotransparente.gov.br/ckan/api/3/action/package_show?id=transferencias-obrigatorias-da-uniao";
export const CATALOGO_CAPAG = "https://www.tesourotransparente.gov.br/ckan/api/3/action/package_show?id=capag-estados";
export const URL_LISTA_MUNICIPIOS = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado";
/** Só arquivos deste endereço são baixados a partir dos catálogos do Tesouro. */
export const ORIGEM_TESOURO = "https://www.tesourotransparente.gov.br";

/* ---------------- Tipos (os mesmos que as telas usam) ---------------- */

export type PopulacaoUFs = { ano: number; brasil: number; porUF: Record<string, number>; url: string };

export type ArrecadacaoUFs = {
  /** Primeiro e último mês somados, "AAAA-MM". São sempre 12 meses. */
  de: string;
  ate: string;
  /** Reais arrecadados pela Receita Federal em cada UF nos 12 meses. */
  porUF: Record<string, number>;
  brasil: number;
  url: string;
};

export type RepassesUFs = {
  /** Primeiro e último mês somados, "AAAA-MM": o mesmo período da arrecadação. */
  de: string;
  ate: string;
  /** Reais repassados pela União ao governo do estado e às prefeituras dele no período. */
  porUF: Record<string, number>;
  brasil: number;
  url: string;
};

export const NOTAS_CAPAG = ["A+", "A", "B+", "B", "C", "D"] as const;
export type NotaCapag = (typeof NOTAS_CAPAG)[number];

export type CapagUF = {
  /** Nota final; null quando o Tesouro não classificou o estado. */
  nota: NotaCapag | null;
  /** Indicador 1 (endividamento, DC) da CAPAG: dívida consolidada bruta dividida pela receita corrente líquida, em % (Portaria MF 1.583/2023, art. 2º, § 1º, I). Receita corrente líquida: receitas correntes do mês de referência e dos onze anteriores, com as deduções do art. 2º, IV e § 3º da LRF (LC 101/2000). O CSV traz o número já em %, ex.: "27,98%". Pode passar de 100. */
  endividamento: number | null;
};
export type CapagUFs = { ano: number; publicadoEm: string | null; porUF: Record<string, CapagUF>; url: string };

export type Municipio = {
  /** Código IBGE de 7 dígitos. */
  id: number;
  nome: string;
  /** População estimada. */
  pop: number | null;
  /** Área em km² e habitantes por km² (Censo). */
  area: number | null;
  dens: number | null;
  /** PIB em reais e participação no PIB do estado, em %. */
  pib: number | null;
  pibPct: number | null;
};

/** Ano de referência de cada dado das cidades; null quando a fonte nunca respondeu. */
export type AnosDaUF = { pop: number | null; censo: number | null; pib: number | null };

/* ---------------- IBGE / SIDRA ---------------- */

export type LinhaSidra = { NC?: string; V?: string; D1C?: string; D1N?: string; D2C?: string; D3C?: string };

/** As linhas de dado de uma resposta do SIDRA (a primeira é o cabeçalho). */
export function linhasSidra(bruto: unknown): LinhaSidra[] {
  if (!Array.isArray(bruto) || bruto.length < 2) throw new Error("SIDRA sem linhas");
  return bruto.slice(1).filter((l): l is LinhaSidra => !!l && typeof l === "object");
}

/** "..." e "-" são as marcas do IBGE para dado indisponível. */
export function valorSidra(v: string | undefined): number | null {
  if (v == null || v === "" || v === "..." || v === "-" || v === "X") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** População estimada do Brasil e das 27 UFs (tabela 6579, níveis n1 e n3). */
export function populacaoDasUFs(linhas: LinhaSidra[]): Omit<PopulacaoUFs, "url"> {
  const porUF: Record<string, number> = {};
  let brasil: number | null = null;
  let ano = 0;
  for (const l of linhas) {
    const v = valorSidra(l.V);
    if (v == null) continue;
    ano = Number(l.D3C) || ano;
    if (l.NC === "1") brasil = v;
    else if (l.NC === "3" && l.D1C && SIGLA_POR_CODIGO[l.D1C]) porUF[SIGLA_POR_CODIGO[l.D1C]!] = v;
  }
  if (brasil == null || !ano || Object.keys(porUF).length !== 27) throw new Error("população: resposta incompleta");
  return { ano, brasil, porUF };
}

/* ---------------- Receita Federal ---------------- */

/** "211106,48" → 211106.48 (linhas antigas vêm em reais inteiros). */
export const numeroBR = (s: string) => (s ? Number(s.replace(/\./g, "").replace(",", ".")) || 0 : 0);

/**
 * O arquivo traz uma linha por UF e mês desde 2000, com uma coluna por tributo. A soma de
 * todas as colunas é a arrecadação total (conferido: 2024 soma R$ 2,65 trilhões, o total
 * divulgado pela Receita). Só o fim do arquivo é lido: os 12 últimos meses completos.
 */
export function somarArrecadacao(csv: string): Omit<ArrecadacaoUFs, "url"> {
  const fim = csv.slice(-600_000);
  const linhas = fim.slice(fim.indexOf("\n") + 1).split(/\r?\n/);
  const porMes = new Map<string, Record<string, number>>();
  for (const linha of linhas) {
    const c = linha.split(";");
    const ano = Number(c[0]);
    const mes = MESES.indexOf((c[1] ?? "").slice(0, 3).toLowerCase());
    const uf = c[2] ?? "";
    if (!ano || mes < 0 || !SIGLAS.has(uf)) continue;
    let soma = 0;
    for (let i = 3; i < c.length; i++) soma += numeroBR(c[i]!);
    const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;
    let m = porMes.get(chave);
    if (!m) porMes.set(chave, (m = {}));
    m[uf] = (m[uf] ?? 0) + soma;
  }
  // Só meses com as 27 UFs; os 12 mais recentes precisam ser seguidos.
  const completos = [...porMes.entries()].filter(([, m]) => Object.keys(m).length === 27).map(([k]) => k).sort();
  const ultimos = completos.slice(-12);
  if (ultimos.length !== 12) throw new Error("arrecadação: menos de 12 meses completos");
  const [aIni, mIni] = ultimos[0]!.split("-").map(Number) as [number, number];
  const [aFim, mFim] = ultimos[11]!.split("-").map(Number) as [number, number];
  if (aFim * 12 + mFim - (aIni * 12 + mIni) !== 11) throw new Error("arrecadação: meses fora de sequência");
  const porUF: Record<string, number> = {};
  for (const k of ultimos) for (const [uf, v] of Object.entries(porMes.get(k)!)) porUF[uf] = (porUF[uf] ?? 0) + v;
  const brasil = Object.values(porUF).reduce((s, v) => s + v, 0);
  if (!(brasil > 0)) throw new Error("arrecadação: soma inválida");
  return { de: ultimos[0]!, ate: ultimos[11]!, porUF, brasil };
}

/* ---------------- Tesouro Nacional: repasses da União ao estado e às cidades dele ---------------- */

/**
 * Um arquivo por repasse, com uma linha por UF e uma coluna por mês ("outubro/26"). FPM, ITR e as
 * versões _MUN já somam todas as prefeituras do estado. Fora da soma, de propósito: FPM_CAPITAIS
 * (já está dentro do FPM) e FEX, LC 87 e TCP (terminaram antes do período).
 */
export const ARQUIVOS_REPASSES = ["FPE", "FPM", "IPI-EXP", "ITR", "IOF_EST", "IOF_MUN", "CIDE_EST", "CIDE_MUN", "LC176_EST", "LC176_MUN"] as const;

/** Meses "AAAA-MM" de `de` até `ate`, os dois incluídos. */
export function mesesEntre(de: string, ate: string): string[] {
  const [a0, m0] = de.split("-").map(Number) as [number, number];
  const [a1, m1] = ate.split("-").map(Number) as [number, number];
  const n = a1 * 12 + m1 - (a0 * 12 + m0) + 1;
  if (!(n >= 1 && n <= 24)) throw new Error("repasses: período inválido");
  return Array.from({ length: n }, (_, i) => {
    const t = a0 * 12 + (m0 - 1) + i;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });
}

/** "AAAA-MM" `n` meses antes. */
export function mesAntes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const t = a * 12 + (m - 1) - n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Reais de cada UF nos meses pedidos, de um arquivo de repasse do Tesouro. */
export function lerArquivoRepasse(nome: string, csv: string, meses: string[]): Record<string, number[]> {
  const linhas = csv.split(/\r?\n/).map((l) => l.split(";"));
  const cab = linhas.find((c) => (c[1] ?? "").trim() === "UF");
  if (!cab) throw new Error(`repasses ${nome}: cabeçalho ausente`);
  const colunas = meses.map((chave) => {
    const i = cab.findIndex((h) => {
      const m = /^([a-zç]{3})[^/]*\/(\d\d)$/i.exec(h.trim());
      return !!m && `20${m[2]}-${String(MESES.indexOf(m[1]!.toLowerCase()) + 1).padStart(2, "0")}` === chave;
    });
    if (i < 0) throw new Error(`repasses ${nome}: falta a coluna de ${chave}`);
    return i;
  });
  const porUF: Record<string, number[]> = {};
  for (const c of linhas) {
    const uf = (c[1] ?? "").trim();
    if (SIGLAS.has(uf)) porUF[uf] = colunas.map((i) => numeroBR((c[i] ?? "").trim()));
  }
  if (Object.keys(porUF).length !== 27) throw new Error(`repasses ${nome}: faltam estados no arquivo`);
  return porUF;
}

/**
 * Soma, por UF, os repasses da União ao governo do estado e às prefeituras dele nos meses de `de`
 * a `ate`: FPE, FPM, IPI-Exportação, ITR, IOF-Ouro, CIDE-Combustíveis e LC 176/2020 (compensação
 * das perdas de ICMS). FPE, FPM, IPI-Exportação e ITR já vêm sem os 20% retidos para o Fundeb.
 * Não entram: a complementação da União ao Fundeb, os royalties e compensações financeiras
 * (outras séries do Tesouro) e o que a União gasta direto ou transfere por convênio e emenda.
 *
 * Conferido em 03/12/2026: o FPE do arquivo bate, UF por UF, com a série mensal "Transferências
 * Constitucionais para Estados" do Tesouro (setembro/26, R$ 444.614.798,04 no Acre), e a soma do
 * Brasil em 2025 bate com o Boletim FPM/FPE de dezembro/2025 do Tesouro: FPE R$ 163.970,3 mi,
 * FPM R$ 198.040,4 mi e IPI-Exportação R$ 7.023,9 mi (iguais à soma das 27 UFs do arquivo).
 * De nov/2025 a out/2026 a soma dos sete repasses deu R$ 404,9 bi.
 * Lança erro se faltar coluna, estado ou se FPE/FPM estiverem zerados em algum mês (mês ainda não publicado).
 */
export function somarRepasses(arquivos: Record<string, string>, de: string, ate: string): Omit<RepassesUFs, "url"> {
  const meses = mesesEntre(de, ate);
  const porUF: Record<string, number> = {};
  for (const nome of ARQUIVOS_REPASSES) {
    const csv = arquivos[nome];
    if (csv == null) throw new Error(`repasses ${nome}: arquivo ausente`);
    const serie = lerArquivoRepasse(nome, csv, meses);
    if (nome === "FPE" || nome === "FPM")
      meses.forEach((m, i) => {
        if (!(Object.values(serie).reduce((s, v) => s + v[i]!, 0) > 0)) throw new Error(`repasses ${nome}: ${m} ainda não publicado`);
      });
    for (const [uf, v] of Object.entries(serie)) porUF[uf] = (porUF[uf] ?? 0) + v.reduce((s, x) => s + x, 0);
  }
  const brasil = Object.values(porUF).reduce((s, v) => s + v, 0);
  if (!(brasil > 0)) throw new Error("repasses: soma inválida");
  return { de, ate, porUF, brasil };
}

/**
 * Os repasses no período da arrecadação. Se o Tesouro ainda não publicou o último mês da Receita, vale a janela de
 * 12 meses que ele já tem (até 2 meses antes); a tela só compara com a arrecadação quando os períodos são iguais.
 */
export function repassesComRecuo(arquivos: Record<string, string>, de: string, ate: string): Omit<RepassesUFs, "url"> {
  for (let atraso = 0; ; atraso++) {
    try {
      return somarRepasses(arquivos, mesAntes(de, atraso), mesAntes(ate, atraso));
    } catch (e) {
      if (atraso >= 2 || !/ainda não publicado|falta a coluna/.test(e instanceof Error ? e.message : "")) throw e;
    }
  }
}

type RecursoDoCatalogo = { name?: unknown; format?: unknown; url?: unknown; last_modified?: unknown; created?: unknown };

const recursos = (catalogo: unknown): RecursoDoCatalogo[] => {
  const r = (catalogo as { result?: { resources?: unknown } } | null)?.result?.resources;
  return Array.isArray(r) ? r.filter((x): x is RecursoDoCatalogo => !!x && typeof x === "object") : [];
};

/**
 * Endereço de um arquivo do catálogo do Tesouro, só se for https em www.tesourotransparente.gov.br (sem usuário, senha
 * nem porta). Qualquer outro endereço vindo do catálogo é recusado.
 */
export function urlDoTesouro(bruto: unknown): string | null {
  if (typeof bruto !== "string" || bruto.length > 500) return null;
  let u: URL;
  try {
    u = new URL(bruto);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.origin !== ORIGEM_TESOURO || u.username || u.password || u.port) return null;
  return u.href;
}

/** Os endereços dos arquivos de repasse, pelo catálogo. Lança erro se faltar algum ou se algum sair do Tesouro. */
export function arquivosDoCatalogoDeRepasses(catalogo: unknown): Record<string, string> {
  const lista = recursos(catalogo);
  const urls: Record<string, string> = {};
  for (const nome of ARQUIVOS_REPASSES) {
    const url = urlDoTesouro(lista.find((r) => r.name === nome)?.url);
    if (!url) throw new Error(`repasses ${nome}: fora do catálogo`);
    urls[nome] = url;
  }
  return urls;
}

/* ---------------- Tesouro Nacional: CAPAG dos estados ---------------- */

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const porcento = (s: string | undefined) => {
  const n = Number((s ?? "").replace("%", "").replace(/\./g, "").replace(",", ".").trim());
  return s && Number.isFinite(n) ? n : null;
};

export function lerCsvCapag(csv: string): Record<string, CapagUF> {
  const linhas = (csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv).split(/\r?\n/).filter(Boolean);
  const cab = (linhas[0] ?? "").split(";").map(semAcento);
  const iNota = cab.findIndex((c) => c.startsWith("classificacao"));
  const iEndiv = cab.findIndex((c) => c === "indicador 1");
  if (iNota < 0) throw new Error("capag: coluna de classificação ausente");
  const porUF: Record<string, CapagUF> = {};
  for (const linha of linhas.slice(1)) {
    const c = linha.split(";").map((s) => s.trim());
    const uf = c[0] ?? "";
    if (!SIGLAS.has(uf)) continue;
    const nota = (NOTAS_CAPAG as readonly string[]).includes(c[iNota] ?? "") ? (c[iNota] as NotaCapag) : null;
    porUF[uf] = { nota, endividamento: iEndiv >= 0 ? porcento(c[iEndiv]) : null };
  }
  if (Object.keys(porUF).length !== 27) throw new Error("capag: faltam estados no arquivo");
  return porUF;
}

/** O CSV mais novo do catálogo da CAPAG: o Tesouro publica um por ano, cada um com endereço próprio. */
export function csvMaisNovoDaCapag(catalogo: unknown): { ano: number; url: string; publicadoEm: string | null } {
  const texto = (v: unknown) => (typeof v === "string" ? v : "");
  const candidatos = recursos(catalogo)
    .map((r) => ({ ano: Number(/(20\d\d)/.exec(texto(r.name))?.[1]), url: urlDoTesouro(r.url), quando: texto(r.last_modified) || texto(r.created), csv: texto(r.format).toUpperCase() === "CSV" }))
    .filter((r): r is typeof r & { url: string } => r.csv && !!r.ano && !!r.url)
    .sort((a, b) => b.ano - a.ano || b.quando.localeCompare(a.quando));
  const atual = candidatos[0];
  if (!atual) throw new Error("capag: nenhum CSV no catálogo");
  const dia = /^\d{4}-\d{2}-\d{2}/.exec(atual.quando)?.[0] ?? null;
  return { ano: atual.ano, url: atual.url, publicadoEm: dia };
}
