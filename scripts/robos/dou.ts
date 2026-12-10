// Sentinela do Diário Oficial da União: grava `dou/dou.json` com os atos da Seção 1 (DO1) e da edição extra da Seção 1 (DO1E)
// dos últimos 7 dias (formato em src/lib/dou/dou.ts, conversão e junção em src/lib/dou/coleta.ts). O cruzamento com as palavras
// dos usuários fica no site; o robô nunca recebe lista de ninguém.
//
//   INLABS_EMAIL=... INLABS_SENHA=... node scripts/robos/dou.ts --saida <dir>
//
// Fonte: INLABS da Imprensa Nacional (https://inlabs.in.gov.br), que exige login (conta do dono, segredos do repositório).
// Sem as duas variáveis: avisa, não grava nada e sai com 0. Login: POST /logar.php (email, password) devolve o cookie
// `inlabs_session_cookie`; download: GET /index.php?p=AAAA-MM-DD&dl=AAAA-MM-DD-DO1.zip com o cookie e o cabeçalho `origem`
// (como nos scripts públicos Imprensa-Nacional/inlabs e no Ro-DOU). 404 = sem edição naquele dia.
// Cada dia falha sozinho e mantém o que havia; conteúdo igual devolve o arquivo anterior inteiro, byte a byte.
// Node 22.18+ (lê TypeScript direto). Sem dependência: fetch, node:fs, node:zlib.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { atoDoXml, diasParaBaixar, entradasDoZip, juntarDias, mesmoConteudo } from "../../src/lib/dou/coleta.ts";
import { lerDou, VERSAO_DOU, type ArquivoDou, type AtoDou } from "../../src/lib/dou/dou.ts";

const BASE = "https://inlabs.in.gov.br";
const SECOES = ["DO1", "DO1E"] as const;
const LIMITE_BYTES = 1_500_000;
const TRECHO_REDUZIDO = 200;
const UA = "observatorio-ranking-dos-politicos (robo de dados abertos)";

const args = process.argv.slice(2);
const arg = (nome: string) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const SAIDA = arg("--saida");
if (!SAIDA) { console.error("uso: INLABS_EMAIL=... INLABS_SENHA=... node scripts/robos/dou.ts --saida <dir>"); process.exit(2); }
const EMAIL = process.env.INLABS_EMAIL, SENHA = process.env.INLABS_SENHA;
if (!EMAIL || !SENHA) { console.warn("INLABS_EMAIL e INLABS_SENHA não definidas: nada foi coletado nem gravado."); process.exit(0); }

const ARQ = resolve(SAIDA, "dou", "dou.json");
const hojeBR = new Date(Date.now() - 3 * 3600e3);
const HOJE = hojeBR.toISOString().slice(0, 10);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lerJson = (arq: string) => { try { return existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : null; } catch { return null; } };

async function login(): Promise<string> {
  const r = await fetch(`${BASE}/logar.php`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(60_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    body: new URLSearchParams({ email: EMAIL!, password: SENHA! }),
  });
  const c = r.headers.getSetCookie().map((s) => /^inlabs_session_cookie=([^;]*)/.exec(s)?.[1]).filter(Boolean).pop();
  if (!c) throw new Error("login sem cookie de sessão (confira as credenciais)");
  return c;
}

/** O ZIP de uma seção num dia; null quando não há edição (404). Tenta de novo em 429, 5xx e falha de rede. */
async function baixar(cookie: string, dia: string, secao: string): Promise<Buffer | null> {
  let ultimo: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${BASE}/index.php?p=${dia}&dl=${dia}-${secao}.zip`, {
        headers: { Cookie: `inlabs_session_cookie=${cookie}`, origem: "736372697074", "User-Agent": UA }, signal: AbortSignal.timeout(300_000),
      });
      if (r.status === 404) return null;
      if (r.ok) {
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length < 4 || b.readUInt32LE(0) !== 0x04034b50) throw new Error("resposta não é um ZIP (sessão expirada?)");
        return b;
      }
      ultimo = new Error(`HTTP ${r.status}`);
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) { ultimo = e; }
    await esperar(5000 * 2 ** i);
  }
  throw ultimo instanceof Error ? ultimo : new Error(String(ultimo));
}

function atosDoZip(zip: Buffer, secao: string): AtoDou[] {
  const atos: AtoDou[] = [];
  for (const [nome, dados] of entradasDoZip(zip, (d) => inflateRawSync(d))) {
    if (!nome.toLowerCase().endsWith(".xml")) continue;
    const ato = atoDoXml(Buffer.from(dados).toString("utf8"), secao);
    if (ato) atos.push(ato);
  }
  return atos;
}

async function main() {
  const t0 = Date.now();
  const anterior = lerDou(lerJson(ARQ));
  const dias = diasParaBaixar(anterior, HOJE);
  console.log(`Hoje ${HOJE}. ${anterior ? `Arquivo anterior: ${anterior.atos.length} atos.` : "Sem arquivo anterior."} Dias a ler: ${dias.join(", ")}.`);

  const cookie = await login();
  const lidos = new Map<string, AtoDou[]>();
  for (const dia of dias) {
    try {
      const doDia: AtoDou[] = [];
      for (const secao of SECOES) {
        const zip = await baixar(cookie, dia, secao);
        if (zip) doDia.push(...atosDoZip(zip, secao));
      }
      lidos.set(dia, doDia);
      console.log(`${dia}: ${doDia.length} atos.`);
    } catch (e) {
      console.warn(`${dia}: não lido nesta execução (${(e as Error).message}); mantém o anterior.`);
    }
  }
  if (!lidos.size && !anterior) { console.error("Nenhum dia lido e nada para manter."); process.exit(1); }

  const agora = new Date().toISOString();
  const junto = juntarDias(anterior, lidos, HOJE, agora);
  if (mesmoConteudo(anterior, junto)) { console.log("Sem mudança: arquivo anterior mantido."); return; }
  let novo: ArquivoDou = { versao: VERSAO_DOU, geradoEm: agora, ...junto };
  if (JSON.stringify(novo).length > LIMITE_BYTES) {
    console.warn(`Arquivo passaria de ${Math.round(LIMITE_BYTES / 1024)} KB: trecho cortado em ${TRECHO_REDUZIDO} caracteres.`);
    novo = { ...novo, atos: novo.atos.map((a) => ({ ...a, trecho: a.trecho.length > TRECHO_REDUZIDO ? a.trecho.slice(0, TRECHO_REDUZIDO - 1).replace(/\s+\S*$/, "") + "…" : a.trecho })) };
  }
  mkdirSync(dirname(ARQ), { recursive: true });
  writeFileSync(ARQ, JSON.stringify(novo) + "\n");
  console.log(`Gravado. ${novo.atos.length} atos, ${Math.round(JSON.stringify(novo).length / 1024)} KB em ${Math.round((Date.now() - t0) / 1000)} s.`);
}

await main();
