/**
 * Monta o arquivo `emendas/<UF>.json` a partir do resultado da agregação. Função pura: o robô
 * `scripts/robos/emendas.mjs` a chama e os testes a exercitam com amostras pequenas. O formato
 * lido de volta está em `formato.ts` (`lerArquivoUF`).
 *
 * Roda no Node 22.18+ sem compilar (só tipos apagáveis, imports relativos com .ts).
 */
import { GRUPOS_LOCAIS, TIPOS_DE_EMENDA, maiores, mesesDaCelula, normalizar, type Municipio, type Resultado } from "./agregar.ts";

const MAX_AUTORES = 5;
/**
 * Nos anos de `anosComMes` (os dois mais recentes) o arquivo guarda até 20 autores, para a planilha da cidade trazer quem
 * a tela não mostra (ela mostra os 5 maiores, `AUTORES_NA_TELA`). Medido em 04/12/2026: 59% das cidades-ano tinham mais de 5
 * autores e 1,2% passam de 20; os arquivos cresceram 3,5% (MG 2,6%). Pôr 20 em todos os anos cresceria bem mais.
 */
const MAX_AUTORES_RECENTES = 20;
const MAX_AREAS = 6;

const reais = (v: number) => Math.round(v);

/**
 * `autores` e `areas` são as listas do arquivo (o robô passa vazias e elas enchem aqui).
 * `anosComMes` são os anos que levam `m`, os 12 meses em reais (índice 0 = janeiro): só os dois mais recentes,
 * para o maior arquivo (MG) não crescer além do aceitável. Ano fora da lista, ou que não fecha com o total, fica sem `m`.
 */
export function montarArquivoUF(
  uf: string,
  municipios: readonly Municipio[],
  resultado: Resultado,
  autores: string[],
  areas: string[],
  atualizadoEm: string | null,
  anosComMes: readonly number[] = [],
) {
  const idsAutor = new Map<string, number>();
  const idsArea = new Map<string, number>();
  const posicao = (mapa: Map<string, number>, lista: string[], nome: string) => {
    let i = mapa.get(nome);
    if (i === undefined) {
      i = lista.length;
      lista.push(nome);
      mapa.set(nome, i);
    }
    return i;
  };
  const saida: Record<string, { nome: string; anos: Record<string, unknown> }> = {};
  for (const m of municipios) {
    const porAno = resultado.celulas.get(m.id);
    if (!porAno) continue;
    const anos: Record<string, unknown> = {};
    for (const ano of [...porAno.keys()].sort((a, b) => a - b)) {
      const c = porAno.get(ano)!;
      if (!(c.total > 0)) continue;
      const recente = anosComMes.includes(ano);
      const meses = recente ? mesesDaCelula(c) : null;
      anos[ano] = {
        t: reais(c.total),
        p: TIPOS_DE_EMENDA.map((t) => reais(c.porTipo[t] ?? 0)),
        q: GRUPOS_LOCAIS.map((g) => reais(c.porGrupo[g] ?? 0)),
        g: reais(Math.max(0, c.porGrupo.gov ?? 0)),
        a: maiores(c.autores, recente ? MAX_AUTORES_RECENTES : MAX_AUTORES).map(([nome, v]) => [posicao(idsAutor, autores, nome), reais(v)]),
        f: maiores(c.areas, MAX_AREAS).map(([nome, v]) => [posicao(idsArea, areas, nome), reais(v)]),
        ...(meses ? { m: meses } : {}),
      };
    }
    if (Object.keys(anos).length) saida[m.id] = { nome: m.nome, anos };
  }
  return { v: 1, uf, fonteAtualizadaEm: atualizadoEm, autores, areas, municipios: saida };
}

const MAX_CIDADES_DO_AUTOR = 10;

/**
 * `emendas/autores.json`: quanto cada autor mandou (pago a prefeituras e entidades) nos anos de `anos` e as 10
 * cidades que mais receberam. Sai do resultado inteiro, não dos arquivos por cidade, que só guardam os maiores autores.
 */
export function montarArquivoAutores(municipios: readonly Municipio[], resultado: Resultado, anos: readonly number[], atualizadoEm: string | null) {
  const somas = new Map<string, { nome: string; anos: Map<number, Map<string, number>> }>();
  for (const m of municipios) {
    for (const ano of anos) {
      for (const [nome, v] of resultado.celulas.get(m.id)?.get(ano)?.autores ?? []) {
        const chave = normalizar(nome);
        if (!chave) continue;
        let autor = somas.get(chave);
        if (!autor) somas.set(chave, (autor = { nome, anos: new Map() }));
        let cidades = autor.anos.get(ano);
        if (!cidades) autor.anos.set(ano, (cidades = new Map()));
        cidades.set(m.id, (cidades.get(m.id) ?? 0) + v);
      }
    }
  }
  const porId = new Map(municipios.map((m) => [m.id, m]));
  const autores: Record<string, { nome: string; anos: Record<string, { t: number; n: number; c: [string, string, string, number][] }> }> = {};
  for (const [chave, a] of [...somas].sort((x, y) => x[0].localeCompare(y[0]))) {
    const porAno: Record<string, { t: number; n: number; c: [string, string, string, number][] }> = {};
    for (const [ano, cidades] of a.anos) {
      const t = [...cidades.values()].reduce((s, v) => s + v, 0);
      if (!(t > 0)) continue;
      porAno[ano] = {
        t: reais(t),
        n: [...cidades.values()].filter((v) => v > 0).length,
        c: maiores(cidades, MAX_CIDADES_DO_AUTOR).filter(([, v]) => v > 0).map(([id, v]) => [id, porId.get(id)!.nome, porId.get(id)!.uf, reais(v)]),
      };
    }
    if (Object.keys(porAno).length) autores[chave] = { nome: a.nome, anos: porAno };
  }
  return { v: 1, fonteAtualizadaEm: atualizadoEm, anos: [...anos].sort((a, b) => b - a), autores };
}
