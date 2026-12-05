/**
 * Cota parlamentar (e06): o arquivo `cota/cota.json` que o robô `scripts/robos/cota.ts` publica no ramo `dados` do robot-data,
 * com as notas oficiais da cota da Câmara (CEAP, arquivo anual) e do Senado (CEAPS, API administrativa) somadas por
 * parlamentar e por tipo de despesa. Aqui ficam o formato, o leitor tolerante e a soma das notas, todos puros: o robô importa
 * direto (Node lê o .ts) e o Vitest testa.
 *
 * O arquivo só junta números que as Casas já publicam. Não traz sinal, nota de "fora do padrão" nem juízo nenhum: a verificação
 * (`verificar.ts`) roda no servidor do site, a pedido de um assinante ou da equipe, e não fica guardada.
 *
 * Fornecedor pessoa física (CPF) sai como "Pessoa física", sem nome nem documento: o arquivo é público e o CPF é dado pessoal.
 */

export const VERSAO_COTA = 1;
export const CASAS_COTA = ["Câmara", "Senado"] as const;
export type CasaCota = (typeof CASAS_COTA)[number];

/** A maior nota de um tipo de despesa: valor, dia, fornecedor e o link da nota quando a Casa publica (só a Câmara). */
export type NotaMaior = { v: number; data: string; fornecedor: string; url: string | null };
/** Quem mais recebeu num tipo de despesa: nome (ou "Pessoa física"), CNPJ formatado (null para pessoa física) e o total. */
export type FornecedorPrincipal = { nome: string; cnpj: string | null; v: number };
/** Um tipo de despesa de um parlamentar: índice em `categorias` do arquivo, total, notas, a maior nota e o maior fornecedor. */
export type GastoNaCategoria = { c: number; v: number; n: number; maior: NotaMaior | null; principal: FornecedorPrincipal | null };
export type CotaDoParlamentar = {
  /** `camara:<id>` ou `senado:<código>`, a mesma chave das outras telas. */
  chave: string;
  nome: string;
  partido: string;
  uf: string;
  /** Soma das notas do ano em reais inteiros, devoluções incluídas. */
  total: number;
  notas: number;
  /** Meses do ano com alguma nota de valor positivo. */
  meses: number;
  categorias: GastoNaCategoria[];
};
/** Um tipo de despesa de uma Casa, com o número de notas e o valor que só 1% das notas passa (0 com menos de `MIN_NOTAS_P99`). */
export type CategoriaDaCasa = { casa: CasaCota; nome: string; notas: number; p99: number };
export type LeituraDaCasa = { lidoEm: string; ultimaNota: string | null; notas: number };
export type ArquivoCota = {
  versao: number;
  geradoEm: string;
  ano: number;
  fontes: { camara: LeituraDaCasa | null; senado: LeituraDaCasa | null };
  categorias: CategoriaDaCasa[];
  parlamentares: CotaDoParlamentar[];
};

/** Abaixo disso o "1% das notas" não quer dizer nada, e o p99 fica 0 (a verificação de nota isolada não roda no tipo). */
export const MIN_NOTAS_P99 = 200;
/**
 * Pisos só para o tamanho do arquivo: a maior nota de um tipo entra a partir deste valor, e o maior fornecedor só nos tipos
 * em que o parlamentar gastou ao menos `MIN_TIPO_COM_FORNECEDOR`. Os limites da verificação (`verificar.ts`) têm de ficar
 * iguais ou acima destes (há teste), senão ela deixaria de ver o que procura.
 */
export const MIN_NOTA_NO_ARQUIVO = 5_000;
export const MIN_TIPO_COM_FORNECEDOR = 10_000;

export const casaDaChave = (chave: string): CasaCota | null => (chave.startsWith("camara:") ? "Câmara" : chave.startsWith("senado:") ? "Senado" : null);

// ---------------- leitura ----------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;
const lista = (v: unknown): Solto[] => (Array.isArray(v) ? v : []);
const texto = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const inteiro = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (v: unknown): string | null => (typeof v === "string" && DIA.test(v) ? v : null);
const link = (v: unknown): string | null => (typeof v === "string" && /^https:\/\/[^\s"<>]+$/.test(v) ? v : null);

function lerLeitura(v: Solto): LeituraDaCasa | null {
  const lidoEm = texto(v?.lidoEm, 40);
  const notas = inteiro(v?.notas);
  if (!lidoEm || Number.isNaN(Date.parse(lidoEm)) || notas == null) return null;
  return { lidoEm, ultimaNota: dia(v?.ultimaNota), notas };
}

function lerGasto(v: Solto, nCategorias: number): GastoNaCategoria | null {
  const c = inteiro(v?.c), total = numero(v?.v), n = inteiro(v?.n);
  if (c == null || c >= nCategorias || total == null || n == null) return null;
  const m = v?.maior, p = v?.principal;
  const maior = numero(m?.v) != null && dia(m?.data) ? { v: m.v as number, data: m.data as string, fornecedor: texto(m?.fornecedor) ?? "", url: link(m?.url) } : null;
  const principal = numero(p?.v) != null && texto(p?.nome) ? { nome: texto(p.nome)!, cnpj: texto(p?.cnpj, 20), v: p.v as number } : null;
  return { c, v: total, n, maior, principal };
}

/** Valida o arquivo; null sem `geradoEm`, sem ano ou sem as listas. Item fora do formato é descartado, o resto segue. */
export function lerCota(bruto: Solto): ArquivoCota | null {
  const geradoEm = texto(bruto?.geradoEm, 40), ano = inteiro(bruto?.ano);
  if (!geradoEm || Number.isNaN(Date.parse(geradoEm)) || !ano || !Array.isArray(bruto?.categorias) || !Array.isArray(bruto?.parlamentares)) return null;
  const categorias: CategoriaDaCasa[] = [];
  for (const c of lista(bruto.categorias)) {
    const casa = CASAS_COTA.find((x) => x === c?.casa), nome = texto(c?.nome), notas = inteiro(c?.notas), p99 = numero(c?.p99);
    // Item ruim vira um lugar vazio, para os índices `c` dos parlamentares continuarem certos.
    categorias.push(casa && nome && notas != null && p99 != null ? { casa, nome, notas, p99 } : { casa: "Câmara", nome: "", notas: 0, p99: 0 });
  }
  const parlamentares: CotaDoParlamentar[] = [];
  for (const p of lista(bruto.parlamentares)) {
    const chave = texto(p?.chave, 40), nome = texto(p?.nome), total = numero(p?.total), notas = inteiro(p?.notas), meses = inteiro(p?.meses);
    if (!chave || !casaDaChave(chave) || !nome || total == null || notas == null || meses == null) continue;
    const gastos = lista(p?.categorias).map((g) => lerGasto(g, categorias.length)).filter((g): g is GastoNaCategoria => g !== null && categorias[g.c]!.nome !== "");
    parlamentares.push({ chave, nome, partido: texto(p?.partido, 30) ?? "", uf: texto(p?.uf, 2) ?? "", total, notas, meses, categorias: gastos });
  }
  const fontes = { camara: lerLeitura(bruto?.fontes?.camara), senado: lerLeitura(bruto?.fontes?.senado) };
  return { versao: inteiro(bruto.versao) ?? 0, geradoEm, ano, fontes, categorias, parlamentares };
}

// ---------------- soma das notas ----------------

/** Uma nota já lida da fonte, igual para as duas Casas. `doc` só com dígitos (vazio quando a fonte não informa). */
export type Nota = { chave: string; nome: string; partido: string; uf: string; categoria: string; valor: number; data: string; fornecedor: string; doc: string; url: string | null };

const so = (s: unknown) => (typeof s === "string" ? s : "");
const digitos = (s: unknown) => so(s).replace(/\D/g, "");
/** O nome do tipo de despesa como a Casa escreve, sem o ponto do fim e sem espaço sobrando ("HOSPEDAGEM ,EXCETO" vira "HOSPEDAGEM, EXCETO"). */
export const arrumarCategoria = (s: unknown) => so(s).replace(/\s+,/g, ",").replace(/,(?=\S)/g, ", ").replace(/\s+/g, " ").replace(/[.,;\s]+$/, "").trim() || "Não informado";
/** Reais inteiros: a conta compara ordens de grandeza, e o arquivo fica menor. */
const reaisInteiros = (v: number) => Math.round(v);

/** Uma linha do arquivo anual da Câmara (cabeçalho como chave). Só nota de deputado: liderança e órgão (sem `ideCadastro`) ficam de fora. */
export function notaDaCamara(l: Record<string, string>): Nota | null {
  const id = digitos(l["ideCadastro"]);
  const valor = Number.parseFloat(so(l["vlrLiquido"]).replace(",", "."));
  if (!id || !Number.isFinite(valor)) return null;
  const emissao = so(l["datEmissao"]).slice(0, 10);
  const mes = Number(l["numMes"]), ano = Number(l["numAno"]);
  const data = DIA.test(emissao) ? emissao : Number.isInteger(mes) && mes >= 1 && mes <= 12 && Number.isInteger(ano) ? `${ano}-${String(mes).padStart(2, "0")}-01` : "";
  if (!data) return null;
  return {
    chave: `camara:${id}`, nome: so(l["txNomeParlamentar"]).trim(), partido: so(l["sgPartido"]).trim(), uf: so(l["sgUF"]).trim(),
    categoria: arrumarCategoria(l["txtDescricao"]), valor, data, fornecedor: so(l["txtFornecedor"]).replace(/\s+/g, " ").trim(),
    doc: digitos(l["txtCNPJCPF"]), url: link(l["urlDocumento"]),
  };
}

/** Um registro da API de despesas da CEAPS do Senado. Partido e UF vêm de quem está em exercício (a API não traz). */
export function notaDoSenado(r: Solto, membros: ReadonlyMap<string, { nome?: string; partido: string; uf: string }>): Nota | null {
  const cod = Number(r?.codSenador), valor = Number(r?.valorReembolsado);
  const data = dia(so(r?.data).slice(0, 10));
  if (!Number.isInteger(cod) || cod <= 0 || !Number.isFinite(valor) || !data) return null;
  const chave = `senado:${cod}`, m = membros.get(chave);
  return {
    chave, nome: m?.nome || so(r?.nomeSenador).trim(), partido: m?.partido ?? "", uf: m?.uf ?? "",
    categoria: arrumarCategoria(r?.tipoDespesa), valor, data, fornecedor: so(r?.fornecedor).replace(/\s+/g, " ").trim(), doc: digitos(r?.cpfCnpj), url: null,
  };
}

const cnpjFormatado = (d: string) => (d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : null);
/** CPF (11 dígitos) é pessoa física: some o nome e o documento. */
const ePessoaFisica = (doc: string) => doc.length === 11;
const nomeDoFornecedor = (n: Nota) => (ePessoaFisica(n.doc) ? "Pessoa física" : n.fornecedor || "Não informado");

/** O valor que só 1% das notas passa (posição mais próxima); 0 quando há menos de `MIN_NOTAS_P99`. */
export function percentil99(valores: number[]): number {
  if (valores.length < MIN_NOTAS_P99) return 0;
  const v = [...valores].sort((a, b) => a - b);
  return reaisInteiros(v[Math.floor(0.99 * (v.length - 1))]!);
}

/**
 * Soma as notas de uma Casa por parlamentar e por tipo de despesa. `categorias` é a lista do arquivo inteiro (as duas Casas):
 * o tipo novo entra no fim e o parlamentar guarda o índice. O nome, o partido e a UF são os da nota mais recente.
 */
export function somarCasa(notas: Nota[], casa: CasaCota, categorias: CategoriaDaCasa[]): CotaDoParlamentar[] {
  const indice = new Map(categorias.map((c, i) => [`${c.casa}|${c.nome}`, i]));
  const valoresDaCategoria = new Map<number, number[]>();
  const indiceDe = (nome: string) => {
    const k = `${casa}|${nome}`;
    let i = indice.get(k);
    if (i == null) {
      i = categorias.push({ casa, nome, notas: 0, p99: 0 }) - 1;
      indice.set(k, i);
    }
    return i;
  };
  type Acumulado = { maisRecente: Nota; total: number; notas: number; meses: Set<string>; cats: Map<number, { v: number; n: number; maior: Nota | null; forn: Map<string, { nome: string; doc: string; v: number }> }> };
  const porChave = new Map<string, Acumulado>();
  for (const nota of notas) {
    const a = porChave.get(nota.chave) ?? { maisRecente: nota, total: 0, notas: 0, meses: new Set<string>(), cats: new Map() };
    porChave.set(nota.chave, a);
    if (nota.data > a.maisRecente.data) a.maisRecente = nota;
    a.total += nota.valor;
    a.notas++;
    const c = indiceDe(nota.categoria);
    const g = a.cats.get(c) ?? { v: 0, n: 0, maior: null, forn: new Map() };
    a.cats.set(c, g);
    g.v += nota.valor;
    g.n++;
    if (nota.valor > 0) {
      a.meses.add(nota.data.slice(0, 7));
      if (!g.maior || nota.valor > g.maior.valor) g.maior = nota;
      const vs = valoresDaCategoria.get(c) ?? [];
      vs.push(nota.valor);
      valoresDaCategoria.set(c, vs);
    }
    const kf = nota.doc || `nome:${nota.fornecedor.toUpperCase()}`;
    const f = g.forn.get(kf) ?? { nome: nomeDoFornecedor(nota), doc: nota.doc, v: 0 };
    g.forn.set(kf, f);
    f.v += nota.valor;
  }
  for (const [c, vs] of valoresDaCategoria) categorias[c] = { ...categorias[c]!, notas: vs.length, p99: percentil99(vs) };

  const out: CotaDoParlamentar[] = [];
  for (const [chave, a] of porChave) {
    const cats: GastoNaCategoria[] = [...a.cats].map(([c, g]) => {
      const top = [...g.forn.values()].filter((f) => f.v > 0).sort((x, y) => y.v - x.v || x.nome.localeCompare(y.nome))[0];
      return {
        c, v: reaisInteiros(g.v), n: g.n,
        maior: g.maior && g.maior.valor >= MIN_NOTA_NO_ARQUIVO ? { v: reaisInteiros(g.maior.valor), data: g.maior.data, fornecedor: nomeDoFornecedor(g.maior), url: g.maior.url } : null,
        principal: top && g.v >= MIN_TIPO_COM_FORNECEDOR ? { nome: top.nome, cnpj: ePessoaFisica(top.doc) ? null : cnpjFormatado(top.doc), v: reaisInteiros(top.v) } : null,
      };
    }).sort((x, y) => y.v - x.v || x.c - y.c);
    const m = a.maisRecente;
    out.push({ chave, nome: m.nome, partido: m.partido, uf: m.uf, total: reaisInteiros(a.total), notas: a.notas, meses: a.meses.size, categorias: cats });
  }
  // Ordem fixa (por chave, comparação simples), para o arquivo regravado sair igual quando nada mudou.
  return out.sort((x, y) => (x.chave < y.chave ? -1 : x.chave > y.chave ? 1 : 0));
}

/** CSV com ";" e aspas duplas, como o arquivo da Câmara (o BOM do começo sai). */
export function lerCSV(textoCsv: string, sep = ";"): string[][] {
  const t = textoCsv.replace(/^\uFEFF/, "");
  const linhas: string[][] = [];
  let campo = "", linha: string[] = [], aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (aspas) {
      if (c === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ""; }
    else if (c === "\n") { linha.push(campo); linhas.push(linha); linha = []; campo = ""; }
    else if (c !== "\r") campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/** As linhas do CSV como objetos pelo cabeçalho; linha mais curta que o cabeçalho é descartada. */
export function linhasComCabecalho(linhas: string[][]): Record<string, string>[] {
  const [cab, ...resto] = linhas;
  if (!cab) return [];
  const nomes = cab.map((h) => h.trim());
  return resto.filter((l) => l.length >= nomes.length).map((l) => Object.fromEntries(nomes.map((h, i) => [h, l[i]!])));
}
