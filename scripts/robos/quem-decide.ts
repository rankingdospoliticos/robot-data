// Robô "Quem decide": gera `brasilia/quem-decide.json` (ramo `dados`): líderes de partido, bloco, Governo, Oposição,
// Maioria e Minoria; comissões permanentes (assuntos, presidente e titulares); frentes parlamentares da Câmara
// (assuntos, coordenador e número de membros); e o relator das propostas que estão na pauta de hoje em diante.
// Formato, leitor e partes puras em src/lib/brasilia/quem-decide.ts e coleta-quem-decide.ts.
//
//   node scripts/robos/quem-decide.ts --saida <dir>/quem-decide.json [--eventos <dir>/eventos.json] [--composicao <dir>/composicao.json] [--hoje AAAA-MM-DD]
//
// Lê o arquivo anterior (o próprio --saida) e o eventos.json já publicado (a pauta de hoje em diante; sem ele, os relatores
// não são lidos) e o composicao.json (partido do relator quando a pauta não o informa; sem ele, o partido fica vazio). Cada parte de cada Casa é lida e falha sozinha: parte que falha mantém a anterior e a data dela em
// `leitura`. Código de saída 0 se ao menos uma parte foi lida, 1 se nenhuma. Se nada mudou nas fontes, o arquivo sai igual.
//
// Node 22.18+ (lê TypeScript direto). Sem dependência, sem chave, sem IA e sem dado de usuário: só fetch, node:fs.
// Fontes oficiais, sem chave:
//  - Câmara: /api/v2/legislaturas, /legislaturas/{id}/lideres, /orgaos?codTipoOrgao=2, /orgaos/{id}/membros,
//    /frentes?idLegislatura=, /frentes/{id}/membros, /eventos/{reunião}, /eventos/{reunião}/pauta
//  - Senado: /dadosabertos/composicao/lideranca, /comissao/lista/permanente, /comissao/{código}, /processo/relatoria?codigoMateria=
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  comDadosDosMembros, dadosDosMembros, comissaoDaCamara, comissaoDoSenado, comissoesPermanentesDoSenado, frenteDaCamara, juntarQuemDecide, lideresDaCamara, lideresDoSenado,
  orgaoDaReuniao, partidosDosMembros, propostasNaPauta, relatoriaDoSenado, relatoriaNaPautaDaCamara, type Lidas,
} from "../../src/lib/brasilia/coleta-quem-decide.ts";
import { lerEventos } from "../../src/lib/brasilia/eventos.ts";
import { lerComposicao } from "../../src/lib/brasilia/tipos.ts";
import { lerQuemDecide, serializarQuemDecide, type ArquivoQuemDecide, type Comissao, type Frente, type Lider, type Relatoria } from "../../src/lib/brasilia/quem-decide.ts";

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
if (!SAIDA) { console.error("uso: node scripts/robos/quem-decide.ts --saida <dir>/quem-decide.json [--eventos <dir>/eventos.json] [--composicao <dir>/composicao.json] [--hoje AAAA-MM-DD]"); process.exit(2); }
const ARQ_SAIDA = resolve(SAIDA);
const ARQ_EVENTOS = resolve(arg("--eventos") ?? resolve(dirname(ARQ_SAIDA), "eventos.json"));
const ARQ_COMPOSICAO = resolve(arg("--composicao") ?? resolve(dirname(ARQ_SAIDA), "composicao.json"));
/** O dia de Brasília (UTC-3). */
const HOJE = arg("--hoje") ?? new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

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
const naoEncontrado = (e: unknown) => e instanceof ErroDefinitivo && e.message.startsWith("404");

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

/** Roda uma leitura; a falha vira aviso e null (a parte anterior fica). */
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
const naoVazio = <T>(l: T[], o: string): T[] => { if (!l.length) throw new Error(`nenhum(a) ${o} na resposta`); return l; };

/* ---------------- Câmara ---------------- */

/** A legislatura em curso hoje (57 até 31/01/2027); a lista é a mais nova primeiro. */
async function legislaturaAtual(): Promise<number> {
  const l = lista((await pegar(`${CAMARA}/legislaturas?itens=5&ordenarPor=id&ordem=DESC`))?.dados)
    .find((x) => String(x?.dataInicio).slice(0, 10) <= HOJE && (!x?.dataFim || String(x.dataFim).slice(0, 10) >= HOJE));
  if (!l || !Number.isInteger(Number(l.id))) throw new Error("legislatura atual não achada");
  return Number(l.id);
}

async function lideresCamara(): Promise<Lider[]> {
  const id = await legislaturaAtual();
  return naoVazio(lideresDaCamara(await paginas(`${CAMARA}/legislaturas/${id}/lideres?itens=100`, 60), HOJE), "líder");
}

async function comissoesCamara(): Promise<Comissao[]> {
  const orgaos = naoVazio(await paginas(`${CAMARA}/orgaos?codTipoOrgao=2&itens=100`, 5), "comissão permanente");
  const out = await emLotes(orgaos, PARALELO, async (o) => {
    const membros = await paginas(`${CAMARA}/orgaos/${o.id}/membros?itens=100`, 10);
    return comissaoDaCamara(o, membros, HOJE);
  });
  return naoVazio(out.filter((c): c is Comissao => c !== null), "comissão");
}

/** Cada frente leva uma chamada (a lista de membros vem inteira, uns 80 KB, e o coordenador vem nela). */
async function frentesCamara(): Promise<Frente[]> {
  const id = await legislaturaAtual();
  const frentes = naoVazio(await paginas(`${CAMARA}/frentes?idLegislatura=${id}&itens=100`, 20), "frente");
  const out = await emLotes(frentes, PARALELO, async (f) => {
    try {
      return frenteDaCamara(f, lista((await pegar(`${CAMARA}/frentes/${f.id}/membros`))?.dados));
    } catch (e) {
      if (naoEncontrado(e)) { console.warn(`Frente ${f.id}: não encontrada, fica de fora.`); return null; }
      throw e;
    }
  });
  return naoVazio(out.filter((x): x is Frente => x !== null), "frente");
}

/* ---------------- Senado ---------------- */

async function lideresSenado(): Promise<Lider[]> {
  return naoVazio(lideresDoSenado(await pegar(`${SENADO}/composicao/lideranca`)), "líder");
}

async function comissoesSenado(): Promise<Comissao[]> {
  const lista_ = naoVazio(comissoesPermanentesDoSenado(await pegar(`${SENADO}/comissao/lista/permanente`)), "comissão permanente");
  const out = await emLotes(lista_, PARALELO, async (c) => comissaoDoSenado(await pegar(`${SENADO}/comissao/${c.codigo}`)));
  return naoVazio(out.filter((c): c is Comissao => c !== null), "comissão");
}

/* ---------------- relatores ---------------- */

type Entrada = [string, Relatoria];

/** O que se lê de uma reunião da Câmara: os órgãos dela e os itens da pauta (com o relator de cada um). */
type Reuniao = { orgao: string | null; itens: Solto[] };

/**
 * O relator de cada proposta da pauta. Câmara: o `relator` do item da pauta da própria reunião (`/eventos/{id}/pauta`, uma leitura
 * por reunião), na primeira reunião da proposta em que o item traz relator; o órgão é o da reunião. Senado: `/processo/relatoria`.
 * Proposta sem relator fica de fora; proposta cuja leitura falhou mantém o relator que já estava no arquivo (se estava). Se
 * todas falharem, a leitura inteira falha. `pautas` vazio é leitura válida (recesso).
 */
async function relatores(anterior: ArquivoQuemDecide | null): Promise<{ camara: Entrada[]; senado: Entrada[] } | null> {
  const eventos = lerEventos(lerJson(ARQ_EVENTOS));
  if (!eventos) { console.warn(`Relatores: ${ARQ_EVENTOS} ausente ou ilegível; fica a leitura anterior.`); return null; }
  const propostas = propostasNaPauta(eventos.eventos, HOJE);
  const partidos = partidosDosMembros(lerComposicao(lerJson(ARQ_COMPOSICAO)));
  if (!partidos.size) console.warn(`Relatores: ${ARQ_COMPOSICAO} ausente ou sem deputados; relator sem partido na pauta fica com o partido vazio.`);
  const reunioesLidas = new Map<string, Promise<Reuniao>>();
  const reuniao = (id: string) => reunioesLidas.get(id) ?? reunioesLidas.set(id, (async () => ({
    orgao: orgaoDaReuniao((await pegar(`${CAMARA}/eventos/${id}`))?.dados),
    itens: lista((await pegar(`${CAMARA}/eventos/${id}/pauta`))?.dados),
  }))()).get(id)!;
  console.log(`Relatores: ${propostas.length} propostas na pauta de ${HOJE} em diante (Câmara ${propostas.filter((p) => p.casa === "Câmara").length} em ${new Set(propostas.flatMap((p) => p.reunioes.map((r) => r.id))).size} reuniões, Senado ${propostas.filter((p) => p.casa === "Senado").length}).`);
  let falhas = 0;
  const lidos = await emLotes(propostas, PARALELO, async (p): Promise<Entrada | null | "falhou"> => {
    try {
      if (p.casa === "Câmara") {
        for (const r of p.reunioes) {
          const lida = await reuniao(r.id);
          const achada = lida.orgao ? relatoriaNaPautaDaCamara(lida.itens, p.idCamara!, lida.orgao, r.data, partidos) : null;
          if (achada) return [p.chave, achada];
        }
        return null;
      }
      const r = relatoriaDoSenado(await pegar(`${SENADO}/processo/relatoria?codigoMateria=${p.codigoSenado}`));
      return r ? [p.chave, r] : null;
    } catch (e) {
      if (naoEncontrado(e)) return null;
      falhas++;
      console.warn(`Relator de ${p.chave}: não lido (${(e as Error).message})`);
      const antes = anterior?.relatores[p.chave];
      return antes ? [p.chave, antes] : "falhou";
    }
  });
  if (propostas.length > 0 && falhas === propostas.length) throw new Error("nenhuma proposta teve o relator lido");
  const entradas = lidos.filter((x): x is Entrada => Array.isArray(x));
  return { camara: entradas.filter(([, r]) => r.casa === "Câmara"), senado: entradas.filter(([, r]) => r.casa === "Senado") };
}

/* ---------------- main ---------------- */

async function main() {
  const t0 = Date.now();
  const bruto = lerJson(ARQ_SAIDA);
  const antes = lerQuemDecide(bruto);
  const agora = new Date().toISOString();
  console.log(antes ? `Arquivo anterior: ${antes.lideres.length} líderes, ${antes.comissoes.length} comissões, ${antes.frentes.length} frentes, ${Object.keys(antes.relatores).length} relatores.` : "Sem arquivo anterior.");

  // Uma leitura de cada vez por Casa; cada uma já espaça as chamadas (PARALELO).
  const lidas: Lidas = {};
  const rel = await ler("Relatores", () => relatores(antes));
  lidas.lideres = { camara: await ler("Líderes da Câmara", lideresCamara), senado: await ler("Líderes do Senado e do Congresso", lideresSenado) };
  lidas.comissoes = { camara: await ler("Comissões da Câmara", comissoesCamara), senado: await ler("Comissões do Senado", comissoesSenado) };
  lidas.frentes = { camara: await ler("Frentes da Câmara", frentesCamara) };
  lidas.relatores = { camara: rel?.camara ?? null, senado: rel?.senado ?? null };

  const partes = [...Object.values(lidas)].flatMap((p) => Object.values(p ?? {}));
  const lidasComSucesso = partes.filter((x) => x != null).length;
  // Partido e UF de cada pessoa = os da lista de quem está em exercício (a mesma das outras telas do site).
  const novo = juntarQuemDecide(antes, comDadosDosMembros(lidas, dadosDosMembros(lerComposicao(lerJson(ARQ_COMPOSICAO)))), agora);

  mkdirSync(dirname(ARQ_SAIDA), { recursive: true });
  const corpo = serializarQuemDecide(novo);
  writeFileSync(ARQ_SAIDA, corpo);

  const contaPorCasa = (c: string) => novo.lideres.filter((l) => l.casa === c).length;
  console.log(`Gravado ${ARQ_SAIDA} (${(Buffer.byteLength(corpo) / 1024).toFixed(0)} KB)${antes && novo.geradoEm === antes.geradoEm ? ", sem mudança" : ""}.`);
  console.log(`Líderes: Câmara ${contaPorCasa("Câmara")}, Senado ${contaPorCasa("Senado")}, Congresso ${contaPorCasa("Congresso")}.`);
  console.log(`Comissões: Câmara ${novo.comissoes.filter((c) => c.casa === "Câmara").length}, Senado ${novo.comissoes.filter((c) => c.casa === "Senado").length} (${novo.comissoes.filter((c) => c.temas.length).length} com assunto).`);
  console.log(`Frentes: ${novo.frentes.length} (${novo.frentes.filter((f) => f.temas.length).length} com assunto, ${novo.frentes.filter((f) => f.coordenador).length} com coordenador).`);
  console.log(`Relatores: Câmara ${Object.values(novo.relatores).filter((r) => r.casa === "Câmara").length}, Senado ${Object.values(novo.relatores).filter((r) => r.casa === "Senado").length}.`);
  console.log(`Leituras bem-sucedidas: ${lidasComSucesso} de ${partes.length}. Rede: ${requisicoes} requisições. Duração: ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
  if (lidasComSucesso === 0) process.exitCode = 1;
}

await main();
