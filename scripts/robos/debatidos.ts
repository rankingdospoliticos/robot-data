// Robô "Mais debatidos": gera `brasilia/debatidos.json` (ramo `dados`), a lista dos projetos do Congresso mais debatidos, pelo
// projeto EXATO: discursos de deputados e notícias da Câmara que citam o número dele e votos na consulta pública do Senado.
// Formato, cortes e partes puras em src/lib/debate/debatidos.ts.
//
//   node scripts/robos/debatidos.ts --saida <dir>/debatidos.json [--hoje AAAA-MM-DD]
//
// Câmara fora do ar: sai com código 1 e o arquivo publicado fica como está. Senado fora do ar: ficam os votos do arquivo
// anterior. O arquivo é regravado em toda execução (`geradoEm`), porque a conferência de idade olha essa data.
//
// Node 22.18+ (lê TypeScript direto). Sem dependência, sem chave e sem dado de usuário.
// Fontes oficiais:
//  - Câmara: POST www.camara.leg.br/api/v1/busca/proposicoes/_search (a busca do portal; 20 fichas por página, com `discursos`
//    e `noticias` de cada projeto, que os dados abertos não têm)
//  - Senado: www12.senado.leg.br/ecidadania/pesquisamateria?p=1 (os 100 projetos abertos com mais votos) e
//    legis.senado.leg.br/dadosabertos/processo (se o projeto ainda anda)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { debatidoDaCamara, ehMuitoDebatido, juntarDebatidos, lerDebatidos, MIN_VOTOS, votosDoSenado, type Debatido } from "../../src/lib/debate/debatidos.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const BUSCA = "https://www.camara.leg.br/api/v1/busca/proposicoes/_search";
const CONSULTA = "https://www12.senado.leg.br/ecidadania/pesquisamateria?p=1";
const PROCESSO = "https://legis.senado.leg.br/dadosabertos/processo";
const UA = "observatorio-ranking-dos-politicos (robo de dados abertos)";
const PARALELO = 4;
const POR_PAGINA = 20;
/** Projeto parado há mais tempo que isto não entra (uma legislatura). */
const ANOS = 4;

const args = process.argv.slice(2);
const arg = (nome: string) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const SAIDA = arg("--saida");
if (!SAIDA) { console.error("uso: node scripts/robos/debatidos.ts --saida <dir>/debatidos.json [--hoje AAAA-MM-DD]"); process.exit(2); }
const ARQ = resolve(SAIDA);
const HOJE = arg("--hoje") ?? new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const anosAtras = (n: number) => `${Number(HOJE.slice(0, 4)) - n}${HOJE.slice(4)}`.replace("-02-29", "-02-28");
const UM_ANO = anosAtras(1);

/** Busca com tempo limite; tenta de novo em 429, 5xx e falha de rede. */
async function pegar(url: string, init: RequestInit = {}): Promise<Response> {
  let ultimo: unknown;
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    try {
      const r = await fetch(url, { ...init, headers: { "user-agent": UA, ...init.headers }, signal: AbortSignal.timeout(40_000) });
      if (r.ok) return r;
      ultimo = new Error(`${r.status} ${url}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { ultimo = e; }
  }
  throw ultimo;
}

async function emLotes<T>(itens: T[], fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(PARALELO, itens.length) }, async () => { while (i < itens.length) await fn(itens[i++]!); }));
}

async function daCamara(): Promise<Debatido[]> {
  const q = `siglaProposicao:(PL OR PLP OR PEC OR MPV OR PDL) AND discursos.qtde:[1 TO *] AND dataDaUltimaTramitacao:[${anosAtras(ANOS)} TO *]`;
  const pagina = async (pagina: number): Promise<Solto> => {
    const r: Solto = await (await pegar(BUSCA, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ order: "data", pagina, q }) })).json();
    if (!Array.isArray(r?.hits?.hits)) throw new Error("busca da Câmara: resposta sem lista");
    return r.hits;
  };
  const primeira = await pagina(1);
  const total = Number(primeira.total?.value);
  // Menos de 500 projetos citados em discurso numa legislatura quer dizer que a busca mudou: melhor falhar que publicar meia lista.
  if (!(total >= 500)) throw new Error(`busca da Câmara: só ${total} projetos`);
  const fichas = new Map<string, Solto>();
  const guardar = (h: Solto) => h.hits.forEach((x: Solto) => fichas.set(String(x._id), x._source));
  guardar(primeira);
  await emLotes(Array.from({ length: Math.ceil(total / POR_PAGINA) - 1 }, (_, i) => i + 2), async (p) => guardar(await pagina(p)));
  if (fichas.size < total * 0.95) throw new Error(`busca da Câmara: li ${fichas.size} de ${total}`);
  console.log(`Câmara: ${fichas.size} projetos citados em discursos.`);
  const projetos = [...fichas.values()].flatMap((f) => debatidoDaCamara(f, UM_ANO) ?? []);
  // Já passou pela Câmara: quem sabe se ainda anda é o Senado.
  await emLotes(projetos.filter((d) => !d.agora && ehMuitoDebatido(d) && /^No Senado/.test(d.situacao)), async (d) => { d.agora = await andaNoSenado(d.rotulo); });
  return projetos;
}

/** O projeto ainda anda no Senado? (tramita e mudou de situação no último ano) */
async function andaNoSenado(rotulo: string): Promise<boolean> {
  const [sigla, resto] = rotulo.split(" ") as [string, string];
  const [numero, ano] = resto.split("/") as [string, string];
  const r: Solto = await pegar(`${PROCESSO}?v=1&${new URLSearchParams({ sigla, numero, ano })}`, { headers: { accept: "application/json" } }).then((x) => x.json()).catch(() => null);
  const p = Array.isArray(r) ? r[0] : null;
  return p?.tramitando === "Sim" && String(p?.dataSituacaoAtual ?? "") >= UM_ANO;
}

async function doSenado() {
  const votados = votosDoSenado(await (await pegar(CONSULTA)).text()).filter((v) => v.votos >= MIN_VOTOS);
  if (!votados.length) throw new Error("consulta pública do Senado: nenhum projeto lido");
  const lidos: (typeof votados[number] & { agora: boolean })[] = [];
  await emLotes(votados, async (v) => { lidos.push({ ...v, agora: await andaNoSenado(v.rotulo) }); });
  console.log(`Senado: ${lidos.length} projetos com ${MIN_VOTOS} votos ou mais.`);
  return lidos;
}

const anterior = (() => { try { return existsSync(ARQ) ? lerDebatidos(JSON.parse(readFileSync(ARQ, "utf8"))) : null; } catch { return null; } })();

const [camara, senado] = await Promise.allSettled([daCamara(), doSenado()]);
if (camara.status === "rejected") { console.error(`Câmara: falhou (${(camara.reason as Error)?.message}). Nada foi gravado.`); process.exit(1); }
if (senado.status === "rejected") console.error(`Senado: falhou (${(senado.reason as Error)?.message}); ficam os votos anteriores.`);
const votos = senado.status === "fulfilled" ? senado.value : (anterior?.projetos ?? []).filter((d) => d.votos > 0);

const projetos = juntarDebatidos(camara.value, votos);
mkdirSync(dirname(ARQ), { recursive: true });
writeFileSync(ARQ, `${JSON.stringify({ geradoEm: new Date().toISOString(), projetos }, null, 1)}\n`);
console.log(`Gravados ${projetos.length} projetos (${projetos.filter((d) => d.agora).length} em debate agora).`);
