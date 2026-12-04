/**
 * Partes puras da coleta de `brasilia/discursos.json` (o robô `scripts/robos/discursos.ts` só busca e grava): a conversão
 * do que a Câmara e o Senado devolvem para o formato do arquivo e a junção com a leitura anterior (Casa que falha mantém a
 * anterior; o que não mudou sai igual).
 *
 * Fontes oficiais, sem chave:
 *  - Câmara (`/api/v2`): `/deputados/{id}/discursos?dataInicio&dataFim` (uma chamada por deputado em exercício). O resumo
 *    é o `sumario` e as palavras-chave são as `keywords`; os dois chegam alguns dias depois do discurso, e discurso sem
 *    `sumario` fica de fora até ele sair. A `transcricao` nunca é lida.
 *  - Senado (`/dadosabertos`): `/plenario/lista/discursos/{AAAAMMDD}/{AAAAMMDD}` (uma chamada para o período). O resumo é
 *    o `Resumo` e as palavras-chave a `Indexacao`. Só pronunciamento de senador(a): autor externo fica de fora.
 *
 * Módulo puro, sem rede: o robô importa direto (Node lê o .ts).
 */
import {
  JANELA_DIAS, MAX_RESUMO, montarDiscurso, ordenarDiscursos, VERSAO_DISCURSOS,
  type ArquivoDiscursos, type ChaveDaCasa, type Discurso, type LeituraDosDiscursos,
} from "./discursos.ts";
import { montarPessoa, type Pessoa } from "./quem-decide.ts";
import { temaPorPontos, type Tema } from "./tema.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const lista = (v: unknown): Solto[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
/** Entidades HTML que os resumos da Câmara às vezes trazem ("O Deputado &nbsp;orientou"). */
const ENTIDADES: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", ndash: "–", mdash: "—" };
const semEntidades = (s: string) =>
  s
    .replace(/&#(\d{1,5});/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, nome: string) => ENTIDADES[nome.toLowerCase()] ?? m);
const limpo = (v: unknown): string => (typeof v === "string" ? semEntidades(v).replace(/\s+/g, " ").trim() : "");
const codigo = (v: unknown): string | null => {
  const t = typeof v === "number" && Number.isInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return /^[1-9]\d{0,8}$/.test(t) ? t : null;
};
const dia = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const link = (v: unknown): string | null => (typeof v === "string" && /^https?:\/\/[^\s]+$/.test(v.trim()) && v.trim().length <= 400 ? v.trim() : null);

/* ---------------- resumo, tipo e tema ---------------- */

/**
 * Corta o resumo oficial em `max` caracteres numa palavra, com "…" no fim; o que já cabe sai como está (só com os espaços
 * arrumados). Pontuação solta antes do corte sai ("…" no lugar de ",…").
 */
export function cortarResumo(resumo: string, max = MAX_RESUMO): string {
  const t = limpo(resumo);
  if (t.length <= max) return t;
  // Se o caractere logo depois do limite é espaço, o corte já cai no fim de uma palavra.
  const ate = t.slice(0, max + 1);
  const corte = /\s/.test(ate.at(-1)!) ? max : ate.lastIndexOf(" ");
  const base = (corte > 0 ? t.slice(0, corte) : t.slice(0, max)).replace(/[\s,;:.\-–—(]+$/, "");
  return `${base}…`;
}

/** "BREVES COMUNICAÇÕES" -> "Breves comunicações"; "Pela Liderança" -> "Pela liderança". */
export const tipoPorExtenso = (t: unknown, reserva = "Discurso"): string => {
  const x = limpo(t).toLowerCase();
  return x ? x.charAt(0).toUpperCase() + x.slice(1) : reserva;
};

/**
 * Palavras-chave oficiais que dizem o rito (orientação de bancada, voto, partido, tipo da proposição), não o assunto. Elas
 * aparecem em quase todo discurso de votação e, contadas, levavam ao tema de Estado e eleições a orientação sobre um ajuste
 * fiscal ou sobre a PEC da Segurança Pública.
 */
const RITO =
  /^(orienta[cç][aã]o de bancada|partido\b.*|federa[cç][aã]o\b.*|bloco\b.*|voto\b.*|deputad[oa] federal|senador(a)?|discurso|discuss[aã]o|aprova[cç][aã]o|elogio|cr[ií]tica|contr[aá]rio|favor[aá]vel|apoio pol[ií]tico|encaminhamento de vota[cç][aã]o|requerimento\b.*|emenda de plen[aá]rio|obstru[cç][aã]o|projeto de\b.*|medida provis[oó]ria|presidente da c[aâ]mara\b.*|pauta\b.*|plen[aá]rio|c[aâ]mara dos deputados|congresso nacional|senado federal)$/i;

/**
 * O assunto do discurso: `temaPorPontos` sobre o resumo oficial inteiro seguido das palavras-chave oficiais (Câmara: `keywords`;
 * Senado: `Indexacao`), sem as de rito (`RITO`). Um tema só ("geral" vira lista vazia). As palavras-chave vêm depois do resumo,
 * então valem um ponto cada e o começo do resumo segue valendo em dobro. Só o resumo errava quando uma palavra comum decidia: "o
 * trabalho dos consultores" levava uma homenagem ao tema de trabalho, e os discursos sobre a PEC da Segurança Pública caíam em
 * Estado e eleições. Medido em 04/12/2026 em 104 discursos da Câmara que não serviram para o ajuste: a regra nova acertou 12 que
 * a antiga errava e errou 2 que ela acertava.
 */
export function temasDoDiscurso(resumo: string, palavrasChave: string): Tema[] {
  const chaves = palavrasDoAssunto(palavrasChave);
  const t = temaPorPontos(chaves.length ? `${resumo}. ${chaves.join(", ")}` : resumo);
  return t === "geral" ? [] : [t];
}

/** As palavras-chave oficiais que dizem o assunto: separadas por vírgula, ponto e vírgula, ponto ou linha, sem as de rito. */
export const palavrasDoAssunto = (palavrasChave: string): string[] =>
  palavrasChave
    .split(/[,;.\n]/)
    .map((p) => p.trim())
    .filter((p) => p && !RITO.test(p));

/**
 * O que o robô manda ao Jev para achar o assunto (`assunto-jev.ts`): o resumo oficial INTEIRO (o arquivo guarda só o começo)
 * e as palavras-chave oficiais com as quebras de linha viradas em vírgula. Nada disso vai para o arquivo.
 */
export type TextoDoDiscurso = { resumo: string; palavrasChave: string };
const palavrasChaveComLinhas = (v: unknown): string => limpo(typeof v === "string" ? v.replace(/\s*[\r\n]+\s*/g, ", ") : "");

/* ---------------- Câmara ---------------- */

const FASE_OUTROS = /^outros?$/i;

/**
 * Os discursos de um deputado: `linhas` é o `dados[]` de `/deputados/{id}/discursos`. Sem `sumario` (ainda não saiu) ou sem
 * link do texto e do vídeo, o discurso fica de fora. Dois discursos no mesmo minuto levam `:2`, `:3`... no id, na ordem do
 * texto do resumo, para o id não mudar de uma leitura para outra.
 */
export function discursosDoDeputado(deputado: Pessoa, linhas: unknown): { discursos: Discurso[]; textos: Map<string, TextoDoDiscurso>; semResumo: number; semLink: number } {
  const id = codigo(deputado.chave.split(":")[1]);
  const out: Discurso[] = [];
  const textos = new Map<string, TextoDoDiscurso>();
  let semResumo = 0, semLink = 0;
  if (!id || !deputado.chave.startsWith("camara:")) return { discursos: out, textos, semResumo, semLink };
  const prontos: { quando: string; ordem: string; data: string; hora: string | null; tipo: string; resumo: string; temas: Tema[]; url: string; chaves: string }[] = [];
  for (const x of lista(linhas)) {
    const quando = typeof x?.dataHoraInicio === "string" ? x.dataHoraInicio.trim() : "";
    const data = dia(quando);
    if (!data) continue;
    const sumario = limpo(x?.sumario);
    if (!sumario) { semResumo++; continue; }
    const url = link(x?.urlTexto) ?? link(x?.urlVideo);
    if (!url) { semLink++; continue; }
    const hora = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(quando)?.[1] ?? null;
    const tipoBruto = limpo(x?.tipoDiscurso);
    const tipo = tipoPorExtenso(tipoBruto && !FASE_OUTROS.test(tipoBruto) ? tipoBruto : limpo(x?.faseEvento?.titulo));
    prontos.push({ quando: hora ? `${data}T${hora}` : data, ordem: sumario, data, hora, tipo, resumo: cortarResumo(sumario), temas: temasDoDiscurso(sumario, limpo(x?.keywords)), url, chaves: palavrasChaveComLinhas(x?.keywords) });
  }
  prontos.sort((a, b) => (a.quando < b.quando ? -1 : a.quando > b.quando ? 1 : a.ordem < b.ordem ? -1 : a.ordem > b.ordem ? 1 : 0));
  const repetidos = new Map<string, number>();
  for (const p of prontos) {
    const base = `camara:${id}:${p.quando}`;
    const n = (repetidos.get(base) ?? 0) + 1;
    repetidos.set(base, n);
    const idDoDiscurso = n === 1 ? base : `${base}:${n}`;
    out.push(montarDiscurso(idDoDiscurso, "Câmara", p.data, p.hora, deputado, p.tipo, p.resumo, p.temas, p.url));
    textos.set(idDoDiscurso, { resumo: p.ordem, palavrasChave: p.chaves });
  }
  return { discursos: out, textos, semResumo, semLink };
}

/** A Câmara conta como falha quando MAIS da metade das chamadas (uma por deputado) falhou: melhor manter a leitura anterior que publicar meia lista. */
export const camaraFalhou = (falhas: number, total: number): boolean => total === 0 || falhas * 2 > total;

/**
 * Deputado cuja chamada falhou (sem que a Câmara inteira falhe) mantém os discursos que já estavam no arquivo; os outros
 * valem pelo que veio agora.
 */
export function comOsAnterioresDeQuemFalhou(novos: readonly Discurso[], anterior: ArquivoDiscursos | null, chavesQueFalharam: ReadonlySet<string>): Discurso[] {
  if (!chavesQueFalharam.size) return [...novos];
  const velhos = (anterior?.discursos ?? []).filter((d) => d.casa === "Câmara" && chavesQueFalharam.has(d.parlamentar.chave));
  return [...novos.filter((d) => !chavesQueFalharam.has(d.parlamentar.chave)), ...velhos];
}

/* ---------------- Senado ---------------- */

const ePronunciamentoDeSenador = (x: Solto) => /^senador/i.test(limpo(x?.TipoAutor));

/**
 * Os discursos de senadores na resposta de `/plenario/lista/discursos`: `Sessoes` é null quando não houve sessão, `Sessao` e
 * `Pronunciamento` vêm como objeto quando há um só. Autor externo, pronunciamento sem resumo, sem data ou sem link ficam de fora.
 */
export function discursosDoSenado(json: unknown): { discursos: Discurso[]; textos: Map<string, TextoDoDiscurso>; semResumo: number; deExterno: number; semLink: number } {
  const out: Discurso[] = [];
  const textos = new Map<string, TextoDoDiscurso>();
  let semResumo = 0, deExterno = 0, semLink = 0;
  const vistos = new Set<string>();
  // Uma resposta ou várias (o período vai em pedaços de um mês); `vistos` evita repetir o mesmo pronunciamento.
  const sessoes = (Array.isArray(json) ? json : [json]).flatMap((r) => lista((r as Solto)?.DiscursosSessao?.Sessoes?.Sessao));
  for (const sessao of sessoes) {
    for (const x of lista(sessao?.Pronunciamentos?.Pronunciamento)) {
      if (!ePronunciamentoDeSenador(x)) { deExterno++; continue; }
      const cod = codigo(x?.CodigoPronunciamento ?? x?.id), autor = codigo(x?.CodigoParlamentar), nome = limpo(x?.NomeAutor);
      const data = dia(x?.Data) ?? dia(sessao?.DataSessao);
      if (!cod || !autor || !nome || !data || vistos.has(cod)) continue;
      const resumo = limpo(x?.Resumo);
      if (!resumo) { semResumo++; continue; }
      const url = link(x?.TextoIntegral) ?? link(x?.TextoIntegralTxt);
      if (!url) { semLink++; continue; }
      vistos.add(cod);
      const tipo = tipoPorExtenso(x?.TipoUsoPalavra?.Descricao === "Não classificado" ? "" : x?.TipoUsoPalavra?.Descricao, "Pronunciamento");
      out.push(montarDiscurso(`senado:${cod}`, "Senado", data, null, montarPessoa(`senado:${autor}`, nome.slice(0, 80), limpo(x?.Partido).slice(0, 30), limpo(x?.UF).slice(0, 2)), tipo, cortarResumo(resumo), temasDoDiscurso(resumo, limpo(x?.Indexacao)), url));
      textos.set(`senado:${cod}`, { resumo, palavrasChave: palavrasChaveComLinhas(x?.Indexacao) });
    }
  }
  return { discursos: ordenarDiscursos(out), textos, semResumo, deExterno, semLink };
}

/* ---------------- junção com a leitura anterior ---------------- */

/** O que cada leitura trouxe nesta execução; ausente ou null é "a fonte falhou" e a Casa anterior fica como estava. */
export type DiscursosLidos = Partial<Record<ChaveDaCasa, Discurso[] | null>>;

const CHAVES: ChaveDaCasa[] = ["camara", "senado"];
const casaDe = (k: ChaveDaCasa) => (k === "camara" ? "Câmara" : "Senado");

/** O período lido: os últimos `dias` dias até `hoje` (AAAA-MM-DD, o dia de Brasília), os dois extremos incluídos. */
/** Divide um período em pedaços de até `dias` dias seguidos, sem sobrepor (a API de discursos do Senado aceita no máximo um mês). */
export function pedacosDe(periodo: { inicio: string; fim: string }, dias: number): { inicio: string; fim: string }[] {
  const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const fim = Date.parse(`${periodo.fim}T12:00:00Z`);
  const saida: { inicio: string; fim: string }[] = [];
  for (let i = Date.parse(`${periodo.inicio}T12:00:00Z`); i <= fim; i += dias * 86_400_000)
    saida.push({ inicio: dia(i), fim: dia(Math.min(fim, i + (dias - 1) * 86_400_000)) });
  return saida;
}

export function periodoDosDiscursos(hoje: string, dias = JANELA_DIAS): { inicio: string; fim: string } {
  const inicio = new Date(Date.parse(`${hoje}T12:00:00Z`) - (dias - 1) * 86_400_000).toISOString().slice(0, 10);
  return { inicio, fim: hoje };
}

/**
 * Junta as leituras desta execução ao arquivo anterior. Casa que falhou mantém os discursos e a data de leitura anteriores;
 * Casa lida com o mesmo conteúdo mantém a data anterior. Discurso fora do período sai sempre. Se o conteúdo (discursos e datas
 * de leitura) é igual ao anterior, devolve o arquivo anterior como estava (inclusive `geradoEm` e `periodo`), então o arquivo
 * regravado sai byte a byte igual e o ramo `dados` não ganha commit à toa.
 */
export function juntarDiscursos(anterior: ArquivoDiscursos | null, lidas: DiscursosLidos, agora: string, periodoCamara: { inicio: string; fim: string }, inicioSenado = periodoCamara.inicio): ArquivoDiscursos {
  // Cada Casa tem a sua janela (o Senado, mais longa); o período do arquivo vai do início mais antigo ao fim.
  const periodo = { inicio: inicioSenado < periodoCamara.inicio ? inicioSenado : periodoCamara.inicio, fim: periodoCamara.fim };
  const dentro = (d: Discurso) => d.data >= (d.casa === "Senado" ? inicioSenado : periodoCamara.inicio) && d.data <= periodo.fim;
  const base = anterior?.leitura ?? { camara: null, senado: null };
  const itens: Discurso[] = [];
  const leitura: LeituraDosDiscursos = { camara: null, senado: null };
  for (const k of CHAVES) {
    const velhos = ordenarDiscursos((anterior?.discursos ?? []).filter((d) => d.casa === casaDe(k) && dentro(d)));
    const novos = lidas[k];
    if (!novos) {
      itens.push(...velhos);
      leitura[k] = base[k];
      continue;
    }
    const ordenados = ordenarDiscursos(novos.filter((d) => d.casa === casaDe(k) && dentro(d)));
    itens.push(...ordenados);
    leitura[k] = base[k] && JSON.stringify(velhos) === JSON.stringify(ordenados) ? base[k] : agora;
  }
  const novo: ArquivoDiscursos = { versao: VERSAO_DISCURSOS, geradoEm: agora, periodo, discursos: ordenarDiscursos(itens), leitura };
  if (anterior && anterior.versao === novo.versao && JSON.stringify({ d: anterior.discursos, l: anterior.leitura }) === JSON.stringify({ d: novo.discursos, l: novo.leitura })) return anterior;
  return novo;
}
