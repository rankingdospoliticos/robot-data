// Robô "Discursos": gera `brasilia/discursos.json` (ramo `dados`): os discursos dos últimos 21 dias no Plenário da Câmara e do
// Senado que já têm resumo oficial, com o parlamentar, o tipo, o assunto e o link oficial do texto. Não guarda transcrição.
// Formato, leitor e partes puras em src/lib/brasilia/discursos.ts e coleta-discursos.ts.
//
//   node scripts/robos/discursos.ts --saida <dir>/discursos.json [--composicao <dir>/composicao.json] [--hoje AAAA-MM-DD] [--dias 21]
//
// Lê o arquivo anterior (o próprio --saida) e o composicao.json já publicado (a lista de deputados em exercício, que a Câmara
// pede um a um, e o partido e a UF de cada pessoa; sem ele a Câmara não é lida). Cada Casa é lida e falha sozinha: Casa que falha
// mantém a anterior e a data dela em `leitura`. Se mais da metade das chamadas da Câmara falhar, a Câmara inteira conta como falha
// (melhor manter a lista anterior que publicar meia lista); falha de um ou outro deputado mantém os discursos antigos dele.
// Discurso sem resumo oficial ainda fica de fora e entra quando o resumo sair (a janela inteira é relida a cada execução).
// Código de saída 0 se ao menos uma Casa foi lida, 1 se nenhuma. Se nada mudou nas fontes, o arquivo sai igual.
//
// Node 22.18+ (lê TypeScript direto). Sem dependência, sem chave, sem IA e sem dado de usuário: só fetch, node:fs.
// Fontes oficiais, sem chave:
//  - Câmara: /api/v2/deputados/{id}/discursos?dataInicio&dataFim&ordenarPor=dataHoraInicio&ordem=DESC&itens=100
//  - Senado: /dadosabertos/plenario/lista/discursos/{AAAAMMDD}/{AAAAMMDD}
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { camaraFalhou, comOsAnterioresDeQuemFalhou, pedacosDe, discursosDoDeputado, discursosDoSenado, juntarDiscursos, periodoDosDiscursos, type DiscursosLidos } from "../../src/lib/brasilia/coleta-discursos.ts";
import { comDadosDosMembros, dadosDosMembros } from "../../src/lib/brasilia/coleta-quem-decide.ts";
import { JANELA_DIAS, JANELA_DIAS_SENADO, lerDiscursos, serializarDiscursos, type Discurso } from "../../src/lib/brasilia/discursos.ts";
import { montarPessoa } from "../../src/lib/brasilia/quem-decide.ts";
import { lerComposicao } from "../../src/lib/brasilia/tipos.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const CAMARA = "https://dadosabertos.camara.leg.br/api/v2";
const SENADO = "https://legis.senado.leg.br/dadosabertos";
const UA = "observatorio-ranking-dos-politicos (robo de dados abertos)";
/** Chamadas ao mesmo tempo (as duas APIs dão 429 e 504 em rajada). */
const PARALELO = 4;
const TIMEOUT_MS = 40_000;

/* ---------------- argumentos ---------------- */

const args = process.argv.slice(2);
const arg = (nome: string) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const SAIDA = arg("--saida");
if (!SAIDA) { console.error("uso: node scripts/robos/discursos.ts --saida <dir>/discursos.json [--composicao <dir>/composicao.json] [--hoje AAAA-MM-DD] [--dias 21]"); process.exit(2); }
const ARQ_SAIDA = resolve(SAIDA);
const ARQ_COMPOSICAO = resolve(arg("--composicao") ?? resolve(dirname(ARQ_SAIDA), "composicao.json"));
/** O dia de Brasília (UTC-3). */
const HOJE = arg("--hoje") ?? new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const DIAS = Number.isInteger(Number(arg("--dias"))) && Number(arg("--dias")) > 0 ? Number(arg("--dias")) : JANELA_DIAS;
const PERIODO = periodoDosDiscursos(HOJE, DIAS);
const PERIODO_SENADO = periodoDosDiscursos(HOJE, Math.max(DIAS, JANELA_DIAS_SENADO));

/* ---------------- rede ---------------- */

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
class ErroDefinitivo extends Error {}
let requisicoes = 0;

/** GET em JSON com tempo limite; tenta de novo em 429, 5xx e falha de rede (espera cresce; respeita Retry-After até 30 s). */
async function pegar(url: string, tentativas = 4): Promise<Solto> {
  let ultimo: unknown;
  for (let i = 0; i < tentativas; i++) {
    requisicoes++;
    let espera = 1500 * 2 ** i;
    try {
      const r = await fetch(url, { headers: { accept: "application/json", "user-agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.ok) {
        const corpo = await r.text();
        try { return JSON.parse(corpo); } catch { throw new ErroDefinitivo(`não é JSON: ${url}`); }
      }
      if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new ErroDefinitivo(`${r.status} ${url}`);
      const pedida = Number(r.headers.get("retry-after"));
      if (Number.isFinite(pedida) && pedida > 0) espera = Math.min(pedida, 30) * 1000;
      ultimo = new Error(`${r.status} ${url}`);
    } catch (e) {
      if (e instanceof ErroDefinitivo) throw e;
      ultimo = e;
    }
    await esperar(espera);
  }
  throw ultimo instanceof Error ? ultimo : new Error(String(ultimo));
}

const lista = (x: unknown): Solto[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

/** Todas as páginas de uma lista da Câmara (`links.next`), até `max` páginas. */
async function paginas(url: string, max: number): Promise<Solto[]> {
  const out: Solto[] = [];
  for (let u: string | undefined = url, pag = 0; u; pag++) {
    if (pag >= max) throw new Error(`mais de ${max} páginas em ${url}`);
    const r = await pegar(u);
    out.push(...lista(r?.dados));
    u = lista(r?.links).find((l) => l?.rel === "next")?.href;
  }
  return out;
}

/** Roda `fn` sobre os itens com no máximo `n` ao mesmo tempo, na ordem dos itens. */
async function emLotes<T, R>(itens: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(itens.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (i < itens.length) { const k = i++; out[k] = await fn(itens[k]!); }
  }));
  return out;
}

/** Roda uma leitura; a falha vira aviso e null (a Casa anterior fica). */
async function ler<T>(nome: string, f: () => Promise<T>): Promise<T | null> {
  const t0 = Date.now();
  try {
    const v = await f();
    console.log(`${nome}: lido em ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
    return v;
  } catch (e) {
    console.error(`${nome}: falhou (${(e as Error).message}); fica a leitura anterior.`);
    return null;
  }
}

const lerJson = (arq: string): Solto => { try { return existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : null; } catch { return null; } };

/* ---------------- Senado ---------------- */

/** A API aceita no máximo um mês por consulta ("Período máximo de 1 mês"): o período vai em pedaços de 30 dias, sem sobrepor. */
async function discursosSenado(): Promise<Discurso[]> {
  const ymd = (iso: string) => iso.replaceAll("-", "");
  const pedacos: Solto[] = [];
  for (const p of pedacosDe(PERIODO_SENADO, 30)) pedacos.push(await pegar(`${SENADO}/plenario/lista/discursos/${ymd(p.inicio)}/${ymd(p.fim)}`));
  const r = discursosDoSenado(pedacos);
  console.log(`Senado: ${r.discursos.length} discursos de senadores com resumo (${r.semResumo} sem resumo, ${r.deExterno} de autor externo, ${r.semLink} sem link ficaram de fora).`);
  return r.discursos;
}

/* ---------------- Câmara ---------------- */

/** Uma chamada por deputado em exercício (a lista é o `membros` da Câmara em composicao.json). */
async function discursosCamara(anterior: ReturnType<typeof lerDiscursos>): Promise<Discurso[]> {
  const membros = lerComposicao(lerJson(ARQ_COMPOSICAO))?.camara?.membros ?? [];
  if (!membros.length) throw new Error(`${ARQ_COMPOSICAO} ausente ou sem deputados em exercício`);
  let semResumo = 0, semLink = 0;
  const falharam = new Set<string>();
  const lidos = await emLotes(membros, PARALELO, async (m): Promise<Discurso[]> => {
    const id = m.id.split(":")[1];
    try {
      const linhas = await paginas(`${CAMARA}/deputados/${id}/discursos?dataInicio=${PERIODO.inicio}&dataFim=${PERIODO.fim}&ordenarPor=dataHoraInicio&ordem=DESC&itens=100`, 5);
      const r = discursosDoDeputado(montarPessoa(m.id, m.nome, m.partido, m.uf), linhas);
      semResumo += r.semResumo; semLink += r.semLink;
      return r.discursos;
    } catch (e) {
      falharam.add(m.id);
      console.warn(`Discursos de ${m.nome} (${m.id}): não lidos (${(e as Error).message})`);
      return [];
    }
  });
  if (camaraFalhou(falharam.size, membros.length)) throw new Error(`${falharam.size} de ${membros.length} chamadas falharam`);
  const todos = comOsAnterioresDeQuemFalhou(lidos.flat(), anterior, falharam);
  console.log(`Câmara: ${todos.length} discursos com resumo de ${membros.length} deputados (${semResumo} sem resumo ainda, ${semLink} sem link ficaram de fora; ${falharam.size} chamadas falharam e mantêm o que havia).`);
  return todos;
}

/* ---------------- main ---------------- */

async function main() {
  const t0 = Date.now();
  const antes = lerDiscursos(lerJson(ARQ_SAIDA));
  const agora = new Date().toISOString();
  console.log(antes ? `Arquivo anterior: ${antes.discursos.length} discursos (${antes.periodo.inicio} a ${antes.periodo.fim}).` : "Sem arquivo anterior.");
  console.log(`Período: Câmara ${PERIODO.inicio} a ${PERIODO.fim}; Senado desde ${PERIODO_SENADO.inicio}.`);

  const lidas: DiscursosLidos = {};
  lidas.senado = await ler("Senado", discursosSenado);
  lidas.camara = await ler("Câmara", () => discursosCamara(antes));
  const lidasComSucesso = [lidas.camara, lidas.senado].filter((x) => x != null).length;

  // Partido e UF de cada pessoa = os da lista de quem está em exercício (a mesma das outras telas do site); quem não está nela fica como a fonte deu.
  const membros = dadosDosMembros(lerComposicao(lerJson(ARQ_COMPOSICAO)));
  const comDados: DiscursosLidos = { camara: lidas.camara && comDadosDosMembros(lidas.camara, membros), senado: lidas.senado && comDadosDosMembros(lidas.senado, membros) };
  const novo = juntarDiscursos(antes, comDados, agora, PERIODO, PERIODO_SENADO.inicio);

  mkdirSync(dirname(ARQ_SAIDA), { recursive: true });
  const corpo = serializarDiscursos(novo);
  writeFileSync(ARQ_SAIDA, corpo);

  const porCasa = (c: string) => novo.discursos.filter((d) => d.casa === c).length;
  console.log(`Gravado ${ARQ_SAIDA} (${(Buffer.byteLength(corpo) / 1024).toFixed(0)} KB)${antes && novo.geradoEm === antes.geradoEm ? ", sem mudança" : ""}.`);
  console.log(`Discursos: Câmara ${porCasa("Câmara")}, Senado ${porCasa("Senado")}; ${novo.discursos.filter((d) => d.temas.length).length} com assunto de 15 possíveis.`);
  console.log(`Leituras bem-sucedidas: ${lidasComSucesso} de 2. Rede: ${requisicoes} requisições. Duração: ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
  if (lidasComSucesso === 0) process.exitCode = 1;
}

await main();
