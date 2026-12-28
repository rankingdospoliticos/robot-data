/**
 * Os projetos mais debatidos do Congresso: forma do arquivo `brasilia/debatidos.json` (ramo `dados`, robô
 * `scripts/robos/debatidos.ts`), leitor tolerante e as frases das telas. A medida é do projeto EXATO, não do tema:
 * quantos discursos de deputados e notícias da Câmara citam aquele número e quantos votos ele tem na consulta pública do
 * Senado. Módulo puro, sem rede e sem "@/": o robô importa direto e o Vitest testa.
 */

/** Discursos + notícias da Câmara que citam o projeto, a partir de quanto ele conta como muito debatido. */
export const MIN_CITACOES = 10;
/** Votos na consulta pública do Senado, a partir de quanto ele conta como muito debatido. */
export const MIN_VOTOS = 10_000;

export type Debatido = {
  rotulo: string;
  casa: "Câmara" | "Senado";
  ementa: string;
  /** Como a imprensa da Câmara chama o projeto ("fake news"), quando a ementa não diz. */
  apelido: string;
  discursos: number;
  noticias: number;
  votos: number;
  /** Tramita e teve notícia ou andamento no último ano. */
  agora: boolean;
  /** Onde está, nas palavras da Câmara ("Aguardando votação no Plenário"); vazio quando não se sabe. */
  situacao: string;
};
export type Debatidos = { geradoEm: string; projetos: Debatido[] };

const ROTULO = /^(?:PL|PLP|PEC|MPV|PDL) \d{1,6}\/\d{4}$/;
const inteiro = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const ehMuitoDebatido = (d: Pick<Debatido, "discursos" | "noticias" | "votos">) =>
  d.discursos + d.noticias >= MIN_CITACOES || d.votos >= MIN_VOTOS;

/** Valida o arquivo; linha torta sai sozinha. Null quando não há lista. */
export function lerDebatidos(bruto: unknown): Debatidos | null {
  const o = bruto as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o["projetos"])) return null;
  const projetos = (o["projetos"] as Record<string, unknown>[]).flatMap((p): Debatido[] => {
    if (!p || typeof p !== "object" || !ROTULO.test(texto(p["rotulo"])) || (p["casa"] !== "Câmara" && p["casa"] !== "Senado")) return [];
    const d: Debatido = {
      rotulo: texto(p["rotulo"]), casa: p["casa"], ementa: texto(p["ementa"]), apelido: texto(p["apelido"]),
      discursos: inteiro(p["discursos"]), noticias: inteiro(p["noticias"]), votos: inteiro(p["votos"]),
      agora: p["agora"] === true, situacao: texto(p["situacao"]).slice(0, 160),
    };
    return ehMuitoDebatido(d) ? [d] : [];
  });
  return projetos.length ? { geradoEm: texto(o["geradoEm"]), projetos } : null;
}

/** O projeto na lista. Até 2018 cada Casa numerava os seus, então a Casa precisa bater; desde 2019 o número é um só. */
export function acharDebatido(lista: readonly Debatido[], rotulo: string, casa?: string | null): Debatido | null {
  const unico = Number(rotulo.slice(-4)) >= 2019;
  return lista.find((d) => d.rotulo === rotulo && (unico || d.casa === casa)) ?? null;
}

const minuscula = (s: string) => s.charAt(0).toLocaleLowerCase("pt-BR") + s.slice(1);

/** Quanto o projeto foi debatido, para pôr em ordem: 1 é o corte de cada medida. */
export const pesoDoDebate = (d: Pick<Debatido, "discursos" | "noticias" | "votos">) => (d.discursos + d.noticias) / MIN_CITACOES + d.votos / MIN_VOTOS;

export const virouLei = (d: Pick<Debatido, "situacao">) => /^Transformad[ao] /.test(d.situacao);

/** O selo da lista: "Muito debatido", "Já foi muito debatido" ou, se já foi aprovado, o que virou. */
export function seloDoDebate(d: Pick<Debatido, "rotulo" | "agora" | "situacao">): string {
  if (!virouLei(d)) return d.agora ? "Muito debatido" : "Já foi muito debatido";
  return d.rotulo.startsWith("PEC") ? "Já está na Constituição" : d.rotulo.startsWith("PDL") ? "Já foi aprovado" : "Já virou lei";
}

/** Onde o projeto está, para vir depois da prova: "aguardando votação no Plenário", "é a Lei 15.270/2025". Vazio quando não se sabe. */
export function ondeEsta(d: Pick<Debatido, "situacao">): string {
  if (!virouLei(d)) return minuscula(d.situacao);
  const m = /\b(Lei Ordinária|Lei Complementar|Emenda Constitucional|Decreto Legislativo) (\d+)\/(\d{4})/.exec(d.situacao);
  return m ? `é ${m[1] === "Decreto Legislativo" ? "o" : "a"} ${m[1]!.replace(" Ordinária", "")} ${Number(m[2]).toLocaleString("pt-BR")}/${m[3]}` : "";
}

const plural = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;

/** De onde vem o selo: "citado em 31 discursos e 27 notícias da Câmara, com 623.664 votos na consulta pública do Senado". */
export function provaDoDebate(d: Pick<Debatido, "discursos" | "noticias" | "votos">): string {
  const citacoes = [
    d.discursos ? plural(d.discursos, "discurso", "discursos") : "",
    d.noticias ? plural(d.noticias, "notícia", "notícias") : "",
  ].filter(Boolean).join(" e ");
  return [
    citacoes && d.discursos + d.noticias >= MIN_CITACOES ? `citado em ${citacoes} da Câmara` : "",
    d.votos >= MIN_VOTOS ? `${plural(d.votos, "voto", "votos")} na consulta pública do Senado` : "",
  ].filter(Boolean).join(", com ");
}

/** O que vai para a tela: `onde` já é frase ("Situação: aguardando votação no Plenário", "Hoje é a Lei 15.270/2025") ou vazio. */
export type ResumoDoDebate = { agora: boolean; selo: string; prova: string; onde: string };
export function resumoDoDebate(d: Debatido): ResumoDoDebate {
  const onde = ondeEsta(d);
  return { agora: d.agora, selo: seloDoDebate(d), prova: provaDoDebate(d), onde: onde && `${virouLei(d) ? "Hoje" : "Situação:"} ${onde}` };
}

/** Uma frase inteira para as respostas do Pergunte: selo, prova e onde o projeto está. */
export const fraseDoDebate = (r: ResumoDoDebate) => `${r.selo}: ${r.prova}.${r.onde ? ` ${r.onde}.` : ""}`;

/* ---------------- Projeto citado num texto ---------------- */

const CITADO = /\b(PL|PLP|PEC|MPV|PDL)\s+(?:n[º°o]\.?\s*)?(\d{1,3}(?:\.\d{3})+|\d{1,6})\/(\d{4})\b/g;

/** O texto em pedaços: o que é número de projeto vem com o rótulo ("PL 2338/2023"), mais a Casa se o texto diz, para virar link. */
export function partesComProjetos(t: string): { texto: string; projeto?: string }[] {
  const partes: { texto: string; projeto?: string }[] = [];
  let fim = 0;
  for (const m of t.matchAll(CITADO)) {
    if (m.index > fim) partes.push({ texto: t.slice(fim, m.index) });
    fim = m.index + m[0].length;
    const casa = /^,? n[ao] (Câmara|Senado)\b/.exec(t.slice(fim, fim + 14))?.[1];
    partes.push({ texto: m[0], projeto: `${m[1]} ${Number(m[2]!.replaceAll(".", ""))}/${m[3]}${casa ? ` ${casa}` : ""}` });
  }
  if (fim < t.length) partes.push({ texto: t.slice(fim) });
  return partes;
}

export const projetosCitados = (t: string): string[] => [...new Set(partesComProjetos(t).flatMap((p) => p.projeto ?? []))];

/** Quantos projetos ganham a frase no fim da resposta: mais que isso vira lista. */
const MAX_FRASES = 3;

/** A resposta escrita pela IA cita projeto muito debatido e não diz isso dele: entra uma linha com o selo e a prova. */
export function comDebate(resposta: string, lista: readonly Debatido[]): string {
  // Dizer que o assunto é debatido não basta: vale a frase que cita o projeto ou a seguinte.
  const escritas = resposta.split(/(?<=[.!?])\s+|\n+/);
  const jaDito = new Set(escritas.flatMap((f, i) => (/debatid/i.test(`${f} ${escritas[i + 1] ?? ""}`) ? projetosCitados(f) : [])));
  const achados = new Set(projetosCitados(resposta).filter((p) => !jaDito.has(p)).flatMap((p) => {
    const [, rotulo, casa] = /^(\S+ \S+)(?: (.+))?$/.exec(p)!;
    return acharDebatido(lista, rotulo!, casa) ?? [];
  }));
  const frases = [...achados].slice(0, MAX_FRASES).map((d) => `${d.rotulo}, ${minuscula(fraseDoDebate(resumoDoDebate(d)))}`);
  return frases.length ? `${resposta}\n\n${frases.join("\n")}` : resposta;
}

/* ---------------- Coleta (partes puras do robô) ---------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const palavras = (s: string) => new Set(semAcento(s).match(/\p{L}{3,}/gu) ?? []);
/** Palavras de qualquer notícia da Câmara: não dizem como o projeto é chamado. */
const DE_NOTICIA = new Set("para por com sem sobre que uma dos das nos nas pela pelo mais projeto projetos proposta pec lei texto camara deputados deputado comissao comissoes plenario relator senado aprova aprovado aprovada debate discute votacao cria preve permite".split(" "));

/** As palavras que se repetem nos títulos das notícias (3 ou mais títulos e 30% deles) e que a ementa não tem. */
export function apelidoDasNoticias(titulos: string[], ementa: string): string {
  const conta = new Map<string, number>();
  for (const t of titulos) for (const p of palavras(t)) conta.set(p, (conta.get(p) ?? 0) + 1);
  const daEmenta = palavras(ementa);
  return [...conta].filter(([p, n]) => n >= 3 && n >= titulos.length * 0.3 && !daEmenta.has(p) && !DE_NOTICIA.has(p)).map(([p]) => p).join(" ");
}

/** Uma ficha da busca da Câmara → projeto debatido (ou null). `desde`: AAAA-MM-DD de um ano atrás. */
export function debatidoDaCamara(f: Solto, desde: string): Debatido | null {
  const rotulo = /^(?:PL|PLP|PEC|MPV|PDL) \d+\/\d{4}/.exec(texto(f?.titulo))?.[0];
  if (!rotulo) return null;
  const noticias: Solto[] = Array.isArray(f.noticias) ? f.noticias : [];
  const discursos = (Array.isArray(f.discursos) ? f.discursos : []).reduce((s: number, d: Solto) => s + inteiro(d?.qtde), 0);
  // "No Senado Federal;No Senado Federal": a situação vem repetida quando há mais de uma fase; vale a última.
  // "na Comissão Especial destinada a proferir parecer ao...": o que a comissão faz não interessa aqui.
  const situacao = texto(texto(f.situacaoCidadao).split(";").at(-1)).replace(/\s+destinad[ao] a .*$/i, "").replace(/[\s.,;]+$/, "");
  const recente = [texto(f.dataDaUltimaTramitacao), ...noticias.map((n) => texto(n?.dataPublicacao))].some((d) => d.slice(0, 10) >= desde);
  return {
    rotulo, casa: "Câmara", ementa: texto(f.ementa).replace(/\s+/g, " "),
    apelido: apelidoDasNoticias(noticias.map((n) => texto(n?.titulo)), texto(f.ementa)),
    discursos, noticias: noticias.length, votos: 0,
    // Apensada tramita dentro de outra: quem está em debate é a principal.
    agora: f.emTramitacao === "Sim" && recente && !/^(?:Apensad|Arquivad|Perdeu a validade|Transformad)/.test(situacao),
    situacao,
  };
}

/** A página da consulta pública do Senado (os mais votados primeiro) → rótulo, ementa e total de votos. */
export function votosDoSenado(html: string): { rotulo: string; ementa: string; votos: number }[] {
  const n = (s: string) => Number(s.replaceAll(".", ""));
  const limpo = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#?\w+;/g, " ").replace(/\s+/g, " ").trim();
  return html.split('class="resumo-materia"').slice(1).flatMap((b) => {
    const rotulo = />((?:PL|PLP|PEC|MPV|PDL) \d+\/\d{4})<\/a>/.exec(b)?.[1];
    const votos = /<header>\s*<span>([\d.]+)<\/span>\s*<span>([\d.]+)<\/span>/.exec(b);
    const ementa = /<section>([\s\S]*?)<\/section>/.exec(b)?.[1];
    return rotulo && votos && ementa ? [{ rotulo, ementa: limpo(ementa), votos: n(votos[1]!) + n(votos[2]!) }] : [];
  });
}

/** Junta as duas fontes: o mesmo número é o mesmo projeto. Do mais citado e votado ao menos. */
export function juntarDebatidos(camara: Debatido[], senado: { rotulo: string; ementa: string; votos: number; agora: boolean }[]): Debatido[] {
  // PEC aprovada em duas fases tem duas fichas com o mesmo número: fica a mais citada (a última a entrar no mapa).
  const mapa = new Map([...camara].sort((a, b) => pesoDoDebate(a) - pesoDoDebate(b)).map((d) => [d.rotulo, { ...d }]));
  for (const s of senado) {
    const d = acharDebatido([...mapa.values()], s.rotulo, "Senado");
    if (d) { d.votos = s.votos; d.agora ||= s.agora && !virouLei(d); }
    else mapa.set(s.rotulo, { rotulo: s.rotulo, casa: "Senado", ementa: s.ementa, apelido: "", discursos: 0, noticias: 0, votos: s.votos, agora: s.agora, situacao: "" });
  }
  return [...mapa.values()].filter(ehMuitoDebatido).sort((a, b) => pesoDoDebate(b) - pesoDoDebate(a) || a.rotulo.localeCompare(b.rotulo));
}
