// Robô "Discursos": gera `brasilia/discursos.json` (ramo `dados`): os discursos dos últimos 21 dias no Plenário da Câmara e do
// Senado que já têm resumo oficial, com o parlamentar, o tipo, o assunto e o link oficial do texto. Não guarda transcrição.
// Formato, leitor e partes puras em src/lib/brasilia/discursos.ts e coleta-discursos.ts.
//
//   node scripts/robos/discursos.ts --saida <dir>/discursos.json [--composicao <dir>/composicao.json] [--hoje AAAA-MM-DD] [--dias 21] [--reclassificar]
//
// Lê o arquivo anterior (o próprio --saida) e o composicao.json já publicado (a lista de deputados em exercício, que a Câmara
// pede um a um, e o partido e a UF de cada pessoa; sem ele a Câmara não é lida). Cada Casa é lida e falha sozinha: Casa que falha
// mantém a anterior e a data dela em `leitura`. Se mais da metade das chamadas da Câmara falhar, a Câmara inteira conta como falha
// (melhor manter a lista anterior que publicar meia lista); falha de um ou outro deputado mantém os discursos antigos dele.
// Discurso sem resumo oficial ainda fica de fora e entra quando o resumo sair (a janela inteira é relida a cada execução).
// Código de saída 0 se ao menos uma Casa foi lida, 1 se nenhuma. Se nada mudou nas fontes, o arquivo sai igual.
//
// O assunto: discurso que já estava no arquivo mantém o que tinha (não paga de novo nem muda de um dia para o outro). Discurso
// novo, com TYPESAFE_API_KEY no ambiente, vai ao Jev (`src/lib/brasilia/assunto-jev.ts`, uma consulta por discurso); sem a
// chave, com o Jev fora ou com resposta fora do formato, fica a regra (`temasDoDiscurso`). --reclassificar refaz o assunto de
// todos (com o Jev, se houver chave), para quando a chave entra ou a redação das perguntas muda.
//
// Node 22.18+ (lê TypeScript direto). Sem dependência e sem dado de usuário: só fetch, node:fs. A chave do Jev nunca é impressa.
// Fontes oficiais, sem chave:
//  - Câmara: /api/v2/deputados/{id}/discursos?dataInicio&dataFim&ordenarPor=dataHoraInicio&ordem=DESC&itens=100
//  - Senado: /dadosabertos/plenario/lista/discursos/{AAAAMMDD}/{AAAAMMDD}
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pedidoDoAssunto, temasDaResposta, URL_JEV } from "../../src/lib/brasilia/assunto-jev.ts";
import { camaraFalhou, comOsAnterioresDeQuemFalhou, pedacosDe, discursosDoDeputado, discursosDoSenado, juntarDiscursos, periodoDosDiscursos, type DiscursosLidos, type TextoDoDiscurso } from "../../src/lib/brasilia/coleta-discursos.ts";
import { comDadosDosMembros, dadosDosMembros } from "../../src/lib/brasilia/coleta-quem-decide.ts";
import { JANELA_DIAS, JANELA_DIAS_SENADO, lerDiscursos, serializarDiscursos, type Discurso } from "../../src/lib/brasilia/discursos.ts";
import { montarPessoa } from "../../src/lib/brasilia/quem-decide.ts";
import type { Tema } from "../../src/lib/brasilia/tema.ts";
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
const RECLASSIFICAR = args.includes("--reclassificar");
/** O resumo inteiro e as palavras-chave de cada discurso lido nesta execução, para o Jev (não vão para o arquivo). */
const TEXTOS = new Map<string, TextoDoDiscurso>();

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
  r.textos.forEach((t, id) => TEXTOS.set(id, t));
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
      r.textos.forEach((t, idDoDiscurso) => TEXTOS.set(idDoDiscurso, t));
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

/* ---------------- assunto pelo Jev ---------------- */

const CHAVE_JEV = process.env["TYPESAFE_API_KEY"]?.trim() ?? "";
/** Teto de consultas por execução (cerca de US$ 0,10 no pior caso), para um erro não virar gasto sem fim. */
const MAX_JEV = 1500;
const PRAZO_JEV_MS = 15_000;

/** Uma consulta; null quando o Jev não respondeu no formato. Chave recusada para tudo: não adianta tentar os outros. */
async function assuntoPeloJev(t: TextoDoDiscurso): Promise<Tema[] | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(URL_JEV, {
        method: "POST",
        headers: { Authorization: `Bearer ${CHAVE_JEV}`, "Content-Type": "application/json" },
        body: JSON.stringify(pedidoDoAssunto(t.resumo, t.palavrasChave)),
        signal: AbortSignal.timeout(PRAZO_JEV_MS),
      });
      if (r.status === 401 || r.status === 403) throw new ErroDefinitivo(`chave recusada (${r.status})`);
      if (r.ok) return temasDaResposta(await r.json().catch(() => null));
      if (r.status !== 429 && r.status < 500) return null;
    } catch (e) {
      if (e instanceof ErroDefinitivo) throw e;
    }
    await esperar(1500 * 2 ** i);
  }
  return null;
}

/**
 * O assunto dos discursos lidos: quem já estava no arquivo anterior mantém o que tinha (salvo com --reclassificar); o resto vai
 * ao Jev se houver chave; sem ela, ou se o Jev falhar, fica o da regra, que já veio na leitura.
 */
async function comAssunto(lidas: DiscursosLidos, antes: ReturnType<typeof lerDiscursos>): Promise<DiscursosLidos> {
  const anteriores = new Map(RECLASSIFICAR ? [] : (antes?.discursos ?? []).map((d) => [d.id, d.temas] as const));
  const n = { mantidos: 0, jev: 0, regra: 0 };
  let parado = CHAVE_JEV ? "" : "sem TYPESAFE_API_KEY";
  let consultas = 0;
  const um = async (d: Discurso): Promise<Discurso> => {
    const antigo = anteriores.get(d.id);
    if (antigo) { n.mantidos++; return { ...d, temas: [...antigo] }; }
    const texto = TEXTOS.get(d.id);
    if (!parado && texto && consultas < MAX_JEV) {
      consultas++;
      try {
        const temas = await assuntoPeloJev(texto);
        if (temas) { n.jev++; return { ...d, temas }; }
      } catch (e) {
        parado = (e as Error).message;
      }
    }
    n.regra++;
    return d;
  };
  const out: DiscursosLidos = {};
  for (const k of ["camara", "senado"] as const) out[k] = lidas[k] ? await emLotes(lidas[k]!, PARALELO, um) : lidas[k];
  console.log(`Assunto: ${n.mantidos} mantidos do arquivo anterior, ${n.jev} pelo Jev (${consultas} consultas), ${n.regra} pela regra${parado ? ` (Jev: ${parado})` : ""}.`);
  return out;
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
  const comTema = await comAssunto(lidas, antes);

  // Partido e UF de cada pessoa = os da lista de quem está em exercício (a mesma das outras telas do site); quem não está nela fica como a fonte deu.
  const membros = dadosDosMembros(lerComposicao(lerJson(ARQ_COMPOSICAO)));
  const comDados: DiscursosLidos = { camara: comTema.camara && comDadosDosMembros(comTema.camara, membros), senado: comTema.senado && comDadosDosMembros(comTema.senado, membros) };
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
