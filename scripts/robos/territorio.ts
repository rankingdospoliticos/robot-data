// Robô do território ("Onde eu moro" e raio-x da cidade): lê as fontes oficiais fora da hora da visita e publica os
// números prontos no ramo `dados`, para o site não esperar o IBGE, a Receita ou o Tesouro (o SIDRA chega a levar 18 s).
//
//   node scripts/robos/territorio.ts --saida <pasta do ramo dados>/territorio
//
// Grava (formato e leitores estritos em src/lib/territorio/arquivos.ts):
//  - estados.json: população por UF e do Brasil (SIDRA 6579, n1 e n3), arrecadação federal dos 12 últimos meses completos
//    (CSV da Receita), repasses da União no mesmo período (catálogo e 10 CSVs do Tesouro, com recuo de até 2 meses quando
//    o mês ainda não saiu), CAPAG (catálogo e CSV do Tesouro), e o estado de cada uma das 8 fontes do território;
//  - <UF>.json para as 27 UFs: lista oficial de municípios (servicodados v1, todas numa chamada) com população (6579),
//    área e densidade do Censo (4714) e PIB (5938), cada tabela numa chamada nacional (n6/all) dividida por UF.
// Cada fonte falha sozinha e mantém o dado anterior dela, com "falhou" e o início da falha. estados.json é regravado a cada
// execução (traz a data da última leitura boa de cada fonte, que a tela mostra, e o `geradoEm` que a conferência diária
// usa para acusar o robô parado); um <UF>.json só é regravado quando o conteúdo muda. Sai com erro só quando um arquivo
// ficaria sem nada para manter.
// Segurança: endereços só de constantes (no Tesouro, só https://www.tesourotransparente.gov.br/ vindo do catálogo), limite
// de tamanho em cada download, caminhos de arquivo só da lista fixa de UFs, tudo conferido pelos mesmos leitores do site
// antes de gravar. Sem chave, sem segredo e sem dado de usuário.
// Node 22.18+ (lê TypeScript direto). Sem dependência: fetch e node:fs.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CATALOGO_CAPAG, CATALOGO_REPASSES, LISTA_DE_SIGLAS, URL_LISTA_MUNICIPIOS, URL_RECEITA, URL_SIDRA,
  arquivosDoCatalogoDeRepasses, csvMaisNovoDaCapag, lerCsvCapag, linhasSidra, populacaoDasUFs, repassesComRecuo, somarArrecadacao,
} from "../../src/lib/territorio/fontes.ts";
import {
  MAX_BYTES_ESTADOS, MAX_BYTES_UF, lerBlocoArrecadacao, lerBlocoCapag, lerBlocoPopulacao, lerBlocoRepasses, lerEstados,
  lerMunicipiosDaUF, textoComLimite, type ArquivoEstados, type ArquivoUF,
} from "../../src/lib/territorio/arquivos.ts";
import {
  listaPorUF, montarEstados, montarUFs, porCidade, textoDoArquivoEstados, textoDoArquivoUF, type BlocosDosEstados,
} from "../../src/lib/territorio/coleta.ts";

const UA = "observatorio-ranking-dos-politicos (robo de dados abertos)";
const PRAZO_MS = 120_000;
const MB = 1024 * 1024;

const i = process.argv.indexOf("--saida");
const SAIDA = i >= 0 ? process.argv[i + 1] : undefined;
if (!SAIDA) { console.error("uso: node scripts/robos/territorio.ts --saida <pasta do ramo dados>/territorio"); process.exit(2); }
const PASTA = resolve(SAIDA);

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * GET com prazo longo, limite de tamanho e novas tentativas em 429, 5xx e falha de rede. `seguirDesvio` é false para os
 * endereços vindos dos catálogos do Tesouro: um desvio para outro lugar vira erro.
 */
async function pegar(url: string, maxBytes: number, seguirDesvio = true, tentativas = 3): Promise<string> {
  let ultimo: unknown;
  for (let t = 0; t < tentativas; t++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, text/csv, */*" }, signal: AbortSignal.timeout(PRAZO_MS), redirect: seguirDesvio ? "follow" : "error" });
      if (r.ok) return await textoComLimite(r, maxBytes);
      await r.body?.cancel().catch(() => {});
      ultimo = new Error(`HTTP ${r.status} em ${url}`);
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) {
      ultimo = e;
      if (e instanceof Error && /passa do limite/.test(e.message)) break;
    }
    if (t < tentativas - 1) await esperar(5000 * 2 ** t);
  }
  throw ultimo instanceof Error ? ultimo : new Error(String(ultimo));
}

const json = async (url: string, maxBytes: number): Promise<unknown> => JSON.parse(await pegar(url, maxBytes));
const sidra = async (caminho: string) => linhasSidra(await json(URL_SIDRA + caminho, 40 * MB));

/** Um arquivo anterior já conferido pelo leitor do site (o que não presta conta como inexistente). */
function anterior<T>(arquivo: string, maxBytes: number, ler: (bruto: unknown) => T | null): T | null {
  try {
    if (!existsSync(arquivo) || statSync(arquivo).size > maxBytes) return null;
    return ler(JSON.parse(readFileSync(arquivo, "utf8")));
  } catch {
    return null;
  }
}

/** Roda uma fonte; erro vira null e aviso no log (a fonte mantém o dado anterior). */
async function tentar<T>(nome: string, ler: () => Promise<T>): Promise<T | null> {
  const t0 = Date.now();
  try {
    const r = await ler();
    console.log(`${nome}: lida em ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
    return r;
  } catch (e) {
    console.warn(`${nome}: não lida nesta execução (${e instanceof Error ? e.message : String(e)}).`);
    return null;
  }
}

/** Grava só se o texto mudou. Devolve true quando gravou. */
function gravar(arquivo: string, texto: string): boolean {
  try {
    if (existsSync(arquivo) && readFileSync(arquivo, "utf8") === texto) return false;
  } catch { /* regrava */ }
  writeFileSync(arquivo, texto);
  return true;
}

async function main() {
  const t0 = Date.now();
  const agora = new Date().toISOString();
  const arqEstados = join(PASTA, "estados.json");
  const estadosAntes = anterior(arqEstados, MAX_BYTES_ESTADOS, lerEstados);
  const ufsAntes: Record<string, ArquivoUF | null> = Object.fromEntries(
    LISTA_DE_SIGLAS.map((s) => [s, anterior(join(PASTA, `${s}.json`), MAX_BYTES_UF, (b) => lerMunicipiosDaUF(b, s))]),
  );
  console.log(`Anteriores: estados.json ${estadosAntes ? "ok" : "ausente"}, ${Object.values(ufsAntes).filter(Boolean).length} de 27 UFs.`);

  // Cada bloco novo passa pelo mesmo leitor do site (ordem das chaves e faixas plausíveis); o que não passa conta como falha.
  const conferido = <T>(nome: string, ler: (x: unknown) => T | null) => (x: unknown): T => {
    const v = ler(x);
    if (!v) throw new Error(`${nome}: números fora do formato ou da faixa plausível`);
    return v;
  };

  const [populacao, arrecadacao, capag, lista, popCidades, censo, pib] = await Promise.all([
    tentar("População dos estados (SIDRA 6579)", async () => conferido("população", lerBlocoPopulacao)(populacaoDasUFs(await sidra("t/6579/n1/all/n3/all/v/9324/p/last")))),
    tentar("Arrecadação (Receita)", async () => conferido("arrecadação", lerBlocoArrecadacao)(somarArrecadacao(await pegar(URL_RECEITA, 80 * MB)))),
    tentar("CAPAG (Tesouro)", async () => {
      const atual = csvMaisNovoDaCapag(await json(CATALOGO_CAPAG, 2 * MB));
      const porUF = lerCsvCapag(await pegar(atual.url, 5 * MB, false));
      return conferido("CAPAG", lerBlocoCapag)({ ano: atual.ano, publicadoEm: atual.publicadoEm, porUF });
    }),
    tentar("Lista de municípios (IBGE)", async () => listaPorUF(await json(URL_LISTA_MUNICIPIOS, 40 * MB))),
    tentar("População das cidades (SIDRA 6579)", async () => porCidade(await sidra("t/6579/n6/all/v/9324/p/last"), { "9324": { campo: "pop" } })),
    tentar("Área e densidade (SIDRA 4714)", async () => porCidade(await sidra("t/4714/n6/all/v/6318,614/p/last"), { "6318": { campo: "area" }, "614": { campo: "dens" } })),
    tentar("PIB das cidades (SIDRA 5938)", async () => porCidade(await sidra("t/5938/n6/all/v/37,497/p/last"), { "37": { campo: "pib", fator: 1000 }, "497": { campo: "pibPct" } })),
  ]);

  // Os repasses usam o período da arrecadação que vai para o arquivo (a nova ou, se a Receita falhou, a anterior).
  const periodo = arrecadacao ?? estadosAntes?.arrecadacao ?? null;
  const repasses = await tentar("Repasses da União (Tesouro)", async () => {
    if (!periodo) throw new Error("sem o período da arrecadação");
    const urls = arquivosDoCatalogoDeRepasses(await json(CATALOGO_REPASSES, 2 * MB));
    const arquivos: Record<string, string> = {};
    await Promise.all(Object.entries(urls).map(async ([nome, url]) => { arquivos[nome] = await pegar(url, 5 * MB, false); }));
    return conferido("repasses", lerBlocoRepasses)(repassesComRecuo(arquivos, periodo.de, periodo.ate));
  });

  /* ---- cidades ---- */
  const ufs = montarUFs({ lista, populacaoMunicipios: popCidades, censo, pib, anteriores: ufsAntes });
  const fontesDasCidades = { municipios: !!lista, populacaoMunicipios: !!popCidades, censo: !!censo, pib: !!pib };

  mkdirSync(PASTA, { recursive: true });
  let erro = false;
  let gravados = 0;
  let cidades = 0;
  for (const sigla of LISTA_DE_SIGLAS) {
    const a = ufs[sigla];
    if (!a) { console.error(`${sigla}: sem a lista de municípios e sem arquivo anterior: nada para gravar.`); erro = true; continue; }
    const texto = textoDoArquivoUF(a);
    if (!texto) { console.error(`${sigla}: o conteúdo montado não passou na conferência; arquivo anterior mantido.`); erro = true; continue; }
    cidades += a.municipios.length;
    if (gravar(join(PASTA, `${sigla}.json`), texto)) gravados++;
  }

  /* ---- estados ---- */
  const novos: BlocosDosEstados = { populacao, arrecadacao, repasses, capag };
  const montado = montarEstados(novos, estadosAntes, fontesDasCidades, agora);
  if (!montado.populacao && !montado.arrecadacao && !montado.repasses && !montado.capag) {
    console.error("estados.json: nenhuma fonte dos estados lida e nada anterior para manter.");
    erro = true;
  } else {
    const arquivo: ArquivoEstados = { versao: montado.versao, geradoEm: agora, ...montado };
    const texto = textoDoArquivoEstados(arquivo);
    if (!texto) { console.error("estados.json: o conteúdo montado não passou na conferência; arquivo anterior mantido."); erro = true; }
    else if (gravar(arqEstados, texto)) gravados++;
  }

  const falhas = Object.entries(montado.fontes).filter(([, l]) => l.estado === "falhou").map(([f]) => f);
  console.log(`${gravados} arquivo(s) gravado(s); ${cidades} cidades nas 27 UFs; fontes que falharam: ${falhas.length ? falhas.join(", ") : "nenhuma"}. ${Math.round((Date.now() - t0) / 1000)} s.`);
  if (erro) process.exitCode = 1;
}

await main();
