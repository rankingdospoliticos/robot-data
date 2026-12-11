/**
 * Parte pura do robô do território (scripts/robos/territorio.ts): junta as respostas das fontes oficiais com os
 * arquivos anteriores e monta `estados.json` e os 27 `<UF>.json`. Cada fonte falha sozinha e mantém o dado anterior
 * dela; o robô só orquestra rede e arquivo. Sem rede e sem Node: o Vitest testa.
 */
import {
  LISTA_DE_SIGLAS, SIGLA_POR_CODIGO, valorSidra,
  type AnosDaUF, type LinhaSidra, type Municipio,
} from "./fontes.ts";
import {
  FAIXAS, FONTES_DOS_ESTADOS, VERSAO_TERRITORIO, codigoDaCidade, lerEstados, lerMunicipiosDaUF, nomeDeCidade,
  type ArquivoEstados, type ArquivoUF, type FonteDoTerritorio, type LeituraDaFonte,
} from "./arquivos.ts";

/** Menos que isso na lista oficial (hoje são 5.571) quer dizer resposta cortada ou errada. */
export const MINIMO_DE_CIDADES = 5560;
/** Uma tabela do SIDRA por cidade precisa trazer valor para pelo menos isso de cidades para contar como lida. */
export const MINIMO_DE_CIDADES_COM_VALOR = 5000;

export type CidadeDaLista = { id: number; nome: string };

/**
 * Lista oficial do IBGE (localidades/municipios?view=nivelado, todas as cidades numa resposta) dividida por UF.
 * Confere: cada item com código de 7 dígitos, UF que existe (e a sigla da resposta igual à do código), nome curto e sem
 * marcação, sem repetição; pelo menos `MINIMO_DE_CIDADES`; as 27 UFs com cidade; a soma por UF igual ao tamanho da lista.
 */
export function listaPorUF(bruto: unknown): Map<string, CidadeDaLista[]> {
  if (!Array.isArray(bruto)) throw new Error("lista de municípios: resposta não é uma lista");
  const porUF = new Map<string, CidadeDaLista[]>(LISTA_DE_SIGLAS.map((s) => [s, []]));
  const vistos = new Set<number>();
  for (const item of bruto) {
    const m = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const sigla = SIGLA_POR_CODIGO[String(m["municipio-id"]).slice(0, 2)];
    const id = sigla ? codigoDaCidade(m["municipio-id"], sigla) : null;
    const nome = nomeDeCidade(m["municipio-nome"]);
    if (!sigla || id == null || !nome || vistos.has(id)) continue;
    if (m["UF-sigla"] !== undefined && m["UF-sigla"] !== sigla) continue;
    vistos.add(id);
    porUF.get(sigla)!.push({ id, nome });
  }
  const total = [...porUF.values()].reduce((s, l) => s + l.length, 0);
  if (total !== bruto.length) throw new Error(`lista de municípios: ${bruto.length - total} itens fora do formato`);
  if (total < MINIMO_DE_CIDADES) throw new Error(`lista de municípios: só ${total} cidades`);
  for (const [s, l] of porUF) if (!l.length) throw new Error(`lista de municípios: nenhuma cidade em ${s}`);
  return porUF;
}

type CampoDaCidade = "pop" | "area" | "dens" | "pib" | "pibPct";
export type LeituraPorCidade = { ano: number; valores: Map<number, Partial<Record<CampoDaCidade, number>>> };

/**
 * Uma tabela do SIDRA no nível de município (n6/all), com o campo de cada variável e o fator (o PIB vem em mil reais).
 * Número fora da faixa plausível, ano inválido ou poucas cidades com valor: erro, e a fonte conta como falha.
 */
export function porCidade(linhas: LinhaSidra[], campos: Record<string, { campo: CampoDaCidade; fator?: number }>): LeituraPorCidade {
  const valores = new Map<number, Partial<Record<CampoDaCidade, number>>>();
  let ano = 0;
  for (const l of linhas) {
    const v = valorSidra(l.V);
    const por = l.D2C ? campos[l.D2C] : undefined;
    const id = Number(l.D1C);
    if (v == null || !por || !/^\d{7}$/.test(l.D1C ?? "") || !SIGLA_POR_CODIGO[(l.D1C ?? "").slice(0, 2)]) continue;
    const valor = v * (por.fator ?? 1);
    const [min, max] = FAIXAS[por.campo === "pop" ? "popCidade" : por.campo];
    if (!(valor >= min && valor <= max) || (por.campo === "pop" && !Number.isInteger(valor))) throw new Error(`SIDRA: ${por.campo} fora da faixa em ${id}`);
    let m = valores.get(id);
    if (!m) valores.set(id, (m = {}));
    m[por.campo] = valor;
    ano = Number(l.D3C) || ano;
  }
  if (!(ano >= FAIXAS.ano[0] && ano <= FAIXAS.ano[1]) || !Number.isInteger(ano)) throw new Error("SIDRA: ano inválido");
  if (valores.size < MINIMO_DE_CIDADES_COM_VALOR) throw new Error(`SIDRA: só ${valores.size} cidades com valor`);
  return { ano, valores };
}

/** Os campos e o ano de cada fonte das cidades. */
const CAMPOS_DA_FONTE = {
  populacaoMunicipios: { campos: ["pop"], ano: "pop" },
  censo: { campos: ["area", "dens"], ano: "censo" },
  pib: { campos: ["pib", "pibPct"], ano: "pib" },
} as const satisfies Record<string, { campos: readonly CampoDaCidade[]; ano: keyof AnosDaUF }>;
type FonteDeNumeros = keyof typeof CAMPOS_DA_FONTE;

export type EntradaDasCidades = {
  /** null quando a fonte falhou nesta execução. */
  lista: Map<string, CidadeDaLista[]> | null;
  populacaoMunicipios: LeituraPorCidade | null;
  censo: LeituraPorCidade | null;
  pib: LeituraPorCidade | null;
  /** Os arquivos anteriores de cada UF (já conferidos), ou null. */
  anteriores: Record<string, ArquivoUF | null>;
};

/**
 * Os 27 arquivos de UF. A lista que falhou usa a lista do arquivo anterior; o número de uma fonte que falhou vem do
 * arquivo anterior, cidade por cidade (com o ano de lá). UF sem lista nenhuma (nem nova, nem anterior) vira null.
 */
export function montarUFs(e: EntradaDasCidades): Record<string, ArquivoUF | null> {
  const saida: Record<string, ArquivoUF | null> = {};
  for (const sigla of LISTA_DE_SIGLAS) {
    const antes = e.anteriores[sigla] ?? null;
    const lista = e.lista?.get(sigla) ?? antes?.municipios.map(({ id, nome }) => ({ id, nome })) ?? null;
    if (!lista) { saida[sigla] = null; continue; }
    const antesPorId = new Map((antes?.municipios ?? []).map((m) => [m.id, m]));
    const anos: AnosDaUF = { pop: null, censo: null, pib: null };
    const municipios: Municipio[] = lista.map(({ id, nome }) => ({ id, nome, pop: null, area: null, dens: null, pib: null, pibPct: null }));
    for (const fonte of Object.keys(CAMPOS_DA_FONTE) as FonteDeNumeros[]) {
      const { campos, ano } = CAMPOS_DA_FONTE[fonte];
      const nova = e[fonte];
      anos[ano] = nova ? nova.ano : (antes?.anos[ano] ?? null);
      for (const m of municipios) {
        const de = nova ? nova.valores.get(m.id) : antesPorId.get(m.id);
        for (const c of campos) m[c] = de?.[c] ?? null;
      }
    }
    municipios.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.id - b.id);
    saida[sigla] = { versao: VERSAO_TERRITORIO, sigla, anos, municipios };
  }
  return saida;
}

/**
 * O estado de uma fonte depois desta execução. Lida: a data de leitura é a de agora (mesmo com o conteúdo igual; é a data
 * que a tela mostra). Falhou: mantém a data da última leitura boa e marca o início da falha (o de antes, se já falhava).
 */
export function proximaLeitura(anterior: LeituraDaFonte | undefined, lida: boolean, agora: string): LeituraDaFonte {
  if (lida) return { estado: "ok", lidoEm: agora };
  const desde = anterior?.estado === "falhou" && anterior.semRespostaDesde ? anterior.semRespostaDesde : agora;
  return { estado: "falhou", lidoEm: anterior?.lidoEm ?? null, semRespostaDesde: desde };
}

/** O resultado de cada fonte dos estados nesta execução: o bloco novo, ou null se falhou. */
export type BlocosDosEstados = { [K in (typeof FONTES_DOS_ESTADOS)[number]]: ArquivoEstados[K] };

/**
 * `estados.json` sem `geradoEm`. Fonte que falhou mantém o bloco anterior. `fontesDasCidades` diz, para cada fonte das
 * cidades, se foi lida nesta execução.
 */
export function montarEstados(
  novos: BlocosDosEstados,
  anterior: ArquivoEstados | null,
  fontesDasCidades: Record<Exclude<FonteDoTerritorio, (typeof FONTES_DOS_ESTADOS)[number]>, boolean>,
  agora: string,
): Omit<ArquivoEstados, "geradoEm"> {
  const fontes = {} as ArquivoEstados["fontes"];
  const blocos = {} as BlocosDosEstados;
  for (const f of FONTES_DOS_ESTADOS) {
    const novo = novos[f];
    const antes = anterior?.[f] ?? null;
    (blocos as Record<string, unknown>)[f] = novo ?? antes;
    fontes[f] = proximaLeitura(anterior?.fontes[f], novo != null, agora);
  }
  for (const [f, lida] of Object.entries(fontesDasCidades) as [FonteDoTerritorio, boolean][])
    fontes[f] = proximaLeitura(anterior?.fontes[f], lida, agora);
  const ordenadas = Object.fromEntries([...FONTES_DOS_ESTADOS, "municipios", "populacaoMunicipios", "censo", "pib"].map((f) => [f, fontes[f as FonteDoTerritorio]])) as ArquivoEstados["fontes"];
  return { versao: VERSAO_TERRITORIO, fontes: ordenadas, ...blocos };
}

/** O texto que vai para o disco (JSON compacto) ou null se o próprio leitor do site recusaria o conteúdo. */
export function textoDoArquivoUF(a: ArquivoUF): string | null {
  const texto = JSON.stringify(a);
  return lerMunicipiosDaUF(JSON.parse(texto), a.sigla) ? texto + "\n" : null;
}

export function textoDoArquivoEstados(a: ArquivoEstados): string | null {
  const texto = JSON.stringify(a);
  return lerEstados(JSON.parse(texto)) ? texto + "\n" : null;
}

