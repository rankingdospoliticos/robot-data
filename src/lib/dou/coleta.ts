// Sentinela do DOU, parte pura: XML de um ato do INLABS -> AtoDou, junção de dias numa janela de 7 dias, ordem estável e
// comparação de conteúdo. Formato do XML modelado a partir do esquema público do Ro-DOU (tabela article_raw) e dos scripts
// da Imprensa Nacional; o robô (scripts/robos/dou.ts) só orquestra rede e arquivo.
import { JANELA_DIAS_DOU, MAX_TRECHO_DOU, type ArquivoDou, type AtoDou } from "./dou.ts";

const NOMEADAS: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ordm: "º", ordf: "ª", sect: "§", ndash: "–", mdash: "—", hellip: "…",
  laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

export function decodificar(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NOMEADAS[e.toLowerCase()] ?? m;
  });
}

const espacos = (s: string) => s.replace(/\s+/g, " ").trim();

/** HTML -> texto: quebras viram espaço, tags saem, entidades se resolvem. */
export function semHtml(s: string): string {
  return espacos(decodificar(s.replace(/<\s*(br|\/p|\/div|\/li|\/tr)\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "")));
}

/**
 * CPF escrito com pontos e traço vira `***.456.789-**`, a forma que o governo usa ao publicar CPF: o arquivo do robô é
 * público e não deve espalhar o CPF inteiro de quem aparece num ato (aposentadoria, nomeação, acórdão).
 */
export const semCpf = (s: string): string => s.replace(/(?<!\d)\d{3}\.(\d{3})\.(\d{3})-\d{2}(?!\d)/g, "***.$1.$2-**");

/** Corta em até `max` caracteres numa palavra, com "…" quando cortou. */
export function cortarNaPalavra(s: string, max: number): string {
  if (s.length <= max) return s;
  const parte = s.slice(0, max - 1);
  const i = parte.lastIndexOf(" ");
  return (i > max * 0.5 ? parte.slice(0, i) : parte).replace(/[\s,;:.\-–]+$/, "") + "…";
}

/** Conteúdo de `<nome>...</nome>`: CDATA vale como veio; fora dele, o XML vem com entidades. Ausente ou vazio: "". */
function elemento(xml: string, nome: string): string {
  const m = new RegExp(`<${nome}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${nome}\\s*>)`, "i").exec(xml);
  const c = m?.[1];
  if (!c) return "";
  const cd = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(c);
  return cd ? cd[1]! : decodificar(c);
}

function atributos(tag: string): Record<string, string> {
  const r: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) r[m[1]!.toLowerCase()] = decodificar(m[2] ?? m[3] ?? "");
  return r;
}

/** "25/09/2026" ou "2026-09-25" -> "2026-09-25"; outra coisa, null. */
export function diaDaFonte(s: string | undefined): string | null {
  const t = (s ?? "").trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Um XML de ato (`<article ...><body>...</body></article>`) -> AtoDou; sem id, data ou identificação, null. Nunca lança. */
export function atoDoXml(xml: string, secaoPadrao = "DO1", maxTrecho = MAX_TRECHO_DOU): AtoDou | null {
  try {
    const abre = /<article\b[^>]*>/i.exec(xml);
    if (!abre) return null;
    const at = atributos(abre[0]);
    const id = (at["id"] ?? "").trim(), data = diaDaFonte(at["pubdate"]);
    const identifica = semCpf(semHtml(elemento(xml, "Identifica")) || espacos(at["name"] ?? ""));
    if (!id || !data || !identifica) return null;
    const tipo = espacos(at["arttype"] ?? "") || identifica.split(" ")[0]!;
    const pdf = (at["pdfpage"] ?? "").trim();
    return {
      id, data, secao: espacos(at["pubname"] ?? "") || secaoPadrao, orgao: espacos(at["artcategory"] ?? ""), tipo, titulo: identifica,
      ementa: semCpf(semHtml(elemento(xml, "Ementa"))), trecho: cortarNaPalavra(semCpf(semHtml(elemento(xml, "Texto"))), maxTrecho),
      // Só endereço da Imprensa Nacional (www., pesquisa. e outros subdomínios de in.gov.br).
      url: /^https?:\/\/([\w-]+\.)*in\.gov\.br\//i.test(pdf) ? pdf : null,
    };
  } catch {
    return null;
  }
}

/** Os `dias` da janela, do mais antigo ao mais novo, terminando em `fim` (AAAA-MM-DD). */
export function janelaDeDias(fim: string, dias = JANELA_DIAS_DOU): string[] {
  const t = Date.parse(`${fim}T00:00:00Z`);
  return Array.from({ length: dias }, (_, i) => new Date(t - (dias - 1 - i) * 86400e3).toISOString().slice(0, 10));
}

/** Dias a baixar: os sem leitura e os dois mais recentes (a edição extra sai depois do fechamento). */
export function diasParaBaixar(anterior: ArquivoDou | null, hoje: string): string[] {
  const janela = janelaDeDias(hoje);
  return janela.filter((d, i) => !anterior?.leitura[d] || i >= janela.length - 2);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Mais novo primeiro; no mesmo dia, por seção e id (comparação de texto simples, estável entre máquinas). */
export function ordenarAtos(atos: AtoDou[]): AtoDou[] {
  return [...atos].sort((a, b) => cmp(b.data, a.data) || cmp(a.secao, b.secao) || cmp(a.id, b.id));
}

/** Junta o que foi lido nesta execução (`lidos`: dia -> atos) ao arquivo anterior: dia lido troca o que havia, dia que falhou
 *  mantém o anterior, e tudo fora da janela de 7 dias termina em `hoje` sai. */
export function juntarDias(anterior: ArquivoDou | null, lidos: Map<string, AtoDou[]>, hoje: string, agora: string): Pick<ArquivoDou, "periodo" | "leitura" | "atos"> {
  const janela = janelaDeDias(hoje);
  const dentro = new Set(janela);
  const porId = new Map<string, AtoDou>();
  const leitura: ArquivoDou["leitura"] = {};
  // O ato guardado passa de novo pela máscara do CPF: arquivo gravado antes dela não pode manter o CPF inteiro.
  for (const a of anterior?.atos ?? []) {
    if (dentro.has(a.data) && !lidos.has(a.data)) porId.set(a.id, { ...a, titulo: semCpf(a.titulo), ementa: semCpf(a.ementa), trecho: semCpf(a.trecho) });
  }
  for (const d of janela) if (anterior?.leitura[d] && !lidos.has(d)) leitura[d] = anterior.leitura[d]!;
  for (const [dia, atos] of lidos) {
    if (!dentro.has(dia)) continue;
    const doDia = atos.filter((a) => a.data === dia);
    for (const a of doDia) porId.set(a.id, a);
    leitura[dia] = { lidoEm: agora, atos: new Set(doDia.map((a) => a.id)).size };
  }
  return { periodo: { inicio: janela[0]!, fim: janela[janela.length - 1]! }, leitura, atos: ordenarAtos([...porId.values()]) };
}

/** O conteúdo mudou? Ignora `geradoEm` e `lidoEm`: sem mudança o arquivo anterior fica como está. */
export function mesmoConteudo(a: Pick<ArquivoDou, "periodo" | "atos"> | null, b: Pick<ArquivoDou, "periodo" | "atos">): boolean {
  return !!a && JSON.stringify({ p: a.periodo, a: a.atos }) === JSON.stringify({ p: b.periodo, a: b.atos });
}

/** Arquivos de um ZIP pelo diretório central: [nome, bytes]. Só métodos 0 (guardado) e 8 (deflate). */
export function entradasDoZip(buf: Uint8Array, inflar: (d: Uint8Array) => Uint8Array): Array<[string, Uint8Array]> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = buf.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("zip inválido");
  const total = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const saida: Array<[string, Uint8Array]> = [];
  for (let i = 0; i < total && dv.getUint32(p, true) === 0x02014b50; i++) {
    const metodo = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true), nome = dv.getUint16(p + 28, true), extra = dv.getUint16(p + 30, true), com = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const nomeArq = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nome));
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    if (metodo === 0 || metodo === 8) { const d = buf.subarray(ini, ini + tam); saida.push([nomeArq, metodo === 0 ? d : inflar(d)]); }
    p += 46 + nome + extra + com;
  }
  return saida;
}
