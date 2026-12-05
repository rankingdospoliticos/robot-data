// Robô da cota parlamentar (e06): soma as notas oficiais da cota do ano por parlamentar e por tipo de despesa e grava
// `cota.json` (formato e soma em src/lib/cota/cota.ts). Não calcula sinal nenhum: a verificação de gastos atípicos roda no
// site, a pedido de um assinante ou da equipe (src/lib/cota/verificar.ts), e não fica guardada.
//
//   node scripts/robos/cota.ts --saida <dir>/cota.json [--composicao <dir>/composicao.json] [--ano AAAA]
//
// Fontes oficiais, sem chave:
//  - Câmara: o arquivo anual da Cota para o Exercício da Atividade Parlamentar (https://www.camara.leg.br/cotas/Ano-AAAA.csv.zip,
//    atualizado todo dia, ~5 MB compactado e ~130 mil notas), só as notas de deputados (liderança e órgão ficam de fora);
//  - Senado: a API administrativa da CEAPS (https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/AAAA);
//    nome, partido e UF de cada senador vêm de `composicao.json` (quem está em exercício), porque a API não traz partido nem UF.
// O ano é o de Brasília; em janeiro, o do ano anterior (o ano novo ainda não tem notas bastantes para comparar).
// Cada Casa é lida e falha sozinha: a que falha mantém os dados dela do arquivo anterior (do mesmo ano). Conteúdo igual ao
// anterior devolve o arquivo anterior inteiro, para o ramo `dados` não ganhar commit à toa. Sai com erro só se as duas falharem
// e não houver nada para manter.
// Node 22.18+ (lê TypeScript direto). Sem dependência: fetch, node:fs, node:zlib.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  casaDaChave, lerCota, lerCSV, linhasComCabecalho, notaDaCamara, notaDoSenado, somarCasa, VERSAO_COTA,
  type ArquivoCota, type CasaCota, type CategoriaDaCasa, type CotaDoParlamentar, type LeituraDaCasa, type Nota,
} from "../../src/lib/cota/cota.ts";
import { lerComposicao } from "../../src/lib/brasilia/tipos.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const UA = "observatorio-ranking-dos-politicos (robo de dados abertos)";
const args = process.argv.slice(2);
const arg = (nome: string) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const SAIDA = arg("--saida");
if (!SAIDA) { console.error("uso: node scripts/robos/cota.ts --saida <dir>/cota.json [--composicao <dir>/composicao.json] [--ano AAAA]"); process.exit(2); }
const ARQ_SAIDA = resolve(SAIDA);
const ARQ_COMPOSICAO = resolve(arg("--composicao") ?? resolve(dirname(ARQ_SAIDA), "../brasilia/composicao.json"));
const hojeBR = new Date(Date.now() - 3 * 3600e3);
const ANO = Number(arg("--ano")) || (hojeBR.getUTCMonth() === 0 ? hojeBR.getUTCFullYear() - 1 : hojeBR.getUTCFullYear());
const HOJE = hojeBR.toISOString().slice(0, 10);

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lerJson = (arq: string): Solto => { try { return existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : null; } catch { return null; } };

/** GET com tempo limite; tenta de novo em 429, 5xx e falha de rede. */
async function pegar(url: string, tipo: "json" | "binario", tentativas = 3): Promise<Solto> {
  let ultimo: unknown;
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: tipo === "json" ? "application/json" : "*/*" }, signal: AbortSignal.timeout(300_000) });
      if (r.ok) return tipo === "json" ? r.json() : Buffer.from(await r.arrayBuffer());
      ultimo = new Error(`HTTP ${r.status} ${url}`);
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) {
      ultimo = e;
    }
    await esperar(5000 * 2 ** i);
  }
  throw ultimo instanceof Error ? ultimo : new Error(String(ultimo));
}

/** O primeiro arquivo de um ZIP (o da Câmara traz um só), pelo diretório central. */
function primeiroDoZip(buf: Buffer): Buffer {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = buf.length - 22;
  while (e > 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e <= 0) throw new Error("zip inválido");
  const cd = dv.getUint32(e + 16, true);
  const metodo = dv.getUint16(cd + 10, true), tamanho = dv.getUint32(cd + 20, true), local = dv.getUint32(cd + 42, true);
  const inicio = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
  const dados = buf.subarray(inicio, inicio + tamanho);
  return metodo === 0 ? Buffer.from(dados) : inflateRawSync(dados);
}

const ultimaNota = (notas: Nota[]) => notas.reduce((m, n) => (n.data <= HOJE && n.data > m ? n.data : m), "") || null;

async function notasDaCamara(): Promise<Nota[]> {
  const zip = await pegar(`https://www.camara.leg.br/cotas/Ano-${ANO}.csv.zip`, "binario");
  const linhas = linhasComCabecalho(lerCSV(primeiroDoZip(zip).toString("utf8")));
  if (!linhas.length || !("ideCadastro" in linhas[0]!) || !("vlrLiquido" in linhas[0]!)) throw new Error("arquivo da Câmara sem as colunas esperadas");
  const notas = linhas.map(notaDaCamara).filter((n): n is Nota => n !== null);
  if (!notas.length) throw new Error("arquivo da Câmara sem nota de deputado");
  return notas;
}

async function notasDoSenado(): Promise<Nota[]> {
  const membros = new Map<string, { nome: string; partido: string; uf: string }>();
  for (const m of lerComposicao(lerJson(ARQ_COMPOSICAO))?.senado?.membros ?? []) membros.set(m.id, { nome: m.nome, partido: m.partido === "Sem partido" ? "" : m.partido, uf: m.uf });
  if (!membros.size) console.warn(`Senado: ${ARQ_COMPOSICAO} sem senadores em exercício; partido e UF ficam vazios.`);
  const bruto = await pegar(`https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/${ANO}`, "json");
  const registros: Solto[] = Array.isArray(bruto) ? bruto : Array.isArray(bruto?.data) ? bruto.data : [];
  const notas = registros.map((r) => notaDoSenado(r, membros)).filter((n): n is Nota => n !== null);
  if (!notas.length) throw new Error("API do Senado sem nota");
  return notas;
}

/** Os parlamentares de uma Casa no arquivo anterior, com os índices de tipo trocados para a lista nova. */
function reaproveitar(antes: ArquivoCota, casa: CasaCota, categorias: CategoriaDaCasa[]): CotaDoParlamentar[] {
  const indice = new Map(categorias.map((c, i) => [`${c.casa}|${c.nome}`, i]));
  const novoIndice = (c: number) => {
    const velha = antes.categorias[c]!;
    const k = `${velha.casa}|${velha.nome}`;
    let i = indice.get(k);
    if (i == null) { i = categorias.push({ ...velha }) - 1; indice.set(k, i); }
    return i;
  };
  return antes.parlamentares.filter((p) => casaDaChave(p.chave) === casa).map((p) => ({ ...p, categorias: p.categorias.map((g) => ({ ...g, c: novoIndice(g.c) })) }));
}

async function main() {
  const t0 = Date.now();
  const anterior = lerCota(lerJson(ARQ_SAIDA));
  const antes = anterior && anterior.ano === ANO ? anterior : null;
  console.log(`Ano ${ANO}. ${antes ? `Arquivo anterior: ${antes.parlamentares.length} parlamentares.` : "Sem arquivo anterior do mesmo ano."}`);

  const categorias: CategoriaDaCasa[] = [];
  const parlamentares: CotaDoParlamentar[] = [];
  const fontes: ArquivoCota["fontes"] = { camara: null, senado: null };
  const agora = new Date().toISOString();
  let lidas = 0;
  for (const [casa, chaveFonte, ler] of [["Câmara", "camara", notasDaCamara], ["Senado", "senado", notasDoSenado]] as const) {
    try {
      const notas = await ler();
      parlamentares.push(...somarCasa(notas, casa, categorias));
      fontes[chaveFonte] = { lidoEm: agora, ultimaNota: ultimaNota(notas), notas: notas.length } satisfies LeituraDaCasa;
      lidas++;
      console.log(`${casa}: ${notas.length} notas.`);
    } catch (e) {
      console.warn(`${casa}: não lida nesta execução (${(e as Error).message}).`);
      if (antes) {
        parlamentares.push(...reaproveitar(antes, casa, categorias));
        fontes[chaveFonte] = antes.fontes[chaveFonte];
      }
    }
  }
  if (!lidas && !antes) { console.error("Nenhuma Casa lida e nada para manter."); process.exit(1); }

  const novo: ArquivoCota = { versao: VERSAO_COTA, geradoEm: agora, ano: ANO, fontes, categorias, parlamentares };
  const igual = antes && JSON.stringify({ c: antes.categorias, p: antes.parlamentares }) === JSON.stringify({ c: categorias, p: parlamentares });
  const saida = igual ? anterior! : novo;
  mkdirSync(dirname(ARQ_SAIDA), { recursive: true });
  writeFileSync(ARQ_SAIDA, JSON.stringify(saida) + "\n");
  const porCasa = (casa: CasaCota) => saida.parlamentares.filter((p) => casaDaChave(p.chave) === casa).length;
  console.log(`${igual ? "Sem mudança: arquivo anterior mantido." : "Gravado."} Câmara ${porCasa("Câmara")} deputados, Senado ${porCasa("Senado")} senadores, ${saida.categorias.length} tipos de despesa. ${Math.round(JSON.stringify(saida).length / 1024)} KB em ${Math.round((Date.now() - t0) / 1000)} s.`);
}

await main();
