// Sentinela do Diário Oficial da União: formato do arquivo `dou/dou.json` e leitor tolerante. O cruzamento com as palavras
// dos usuários fica no site; o arquivo guarda só os atos públicos da Seção 1 (e da edição extra) dos últimos dias.
export const VERSAO_DOU = 1;
export const JANELA_DIAS_DOU = 7;
export const MAX_TRECHO_DOU = 400;

export type AtoDou = {
  /** Código do ato no INLABS (atributo `id` do `<article>`). */
  id: string;
  /** AAAA-MM-DD, a data da publicação. */
  data: string;
  /** `DO1` (Seção 1) ou `DO1E` (edição extra da Seção 1). */
  secao: string;
  /** Órgão, na forma da fonte (`artCategory`, com a hierarquia separada por "/"). */
  orgao: string;
  /** Portaria, Decreto, Resolução... (`artType`). */
  tipo: string;
  /** A identificação do ato ("PORTARIA Nº 12, DE 5 DE JANEIRO DE 2026"). */
  titulo: string;
  ementa: string;
  /** Texto corrido sem HTML, cortado numa palavra. */
  trecho: string;
  /** Link em www.in.gov.br, quando o XML traz; senão null. */
  url: string | null;
};

export type LeituraDoDia = { lidoEm: string; atos: number };

export type ArquivoDou = {
  versao: number;
  geradoEm: string;
  periodo: { inicio: string; fim: string };
  /** Por dia (AAAA-MM-DD): quando foi lido e quantos atos. Dia sem edição (fim de semana) aparece com 0. */
  leitura: Record<string, LeituraDoDia>;
  atos: AtoDou[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const texto = (v: Solto, max = 2000): string => (typeof v === "string" ? v.slice(0, max) : "");

function lerAto(a: Solto): AtoDou | null {
  const id = texto(a?.id, 40), data = texto(a?.data, 10), secao = texto(a?.secao, 10), titulo = texto(a?.titulo, 600);
  if (!id || !DIA.test(data) || !secao || !titulo) return null;
  const url = typeof a?.url === "string" && /^https?:\/\//.test(a.url) ? a.url.slice(0, 500) : null;
  return { id, data, secao, orgao: texto(a?.orgao, 400), tipo: texto(a?.tipo, 120), titulo, ementa: texto(a?.ementa, 1500), trecho: texto(a?.trecho, MAX_TRECHO_DOU + 5), url };
}

/** Leitor tolerante: ato malformado sai; arquivo sem `geradoEm` ou sem lista de atos devolve null. */
export function lerDou(bruto: Solto): ArquivoDou | null {
  const geradoEm = texto(bruto?.geradoEm, 40);
  if (!geradoEm || Number.isNaN(Date.parse(geradoEm)) || !Array.isArray(bruto?.atos)) return null;
  const atos: AtoDou[] = [];
  for (const a of bruto.atos) { const x = lerAto(a); if (x) atos.push(x); }
  const leitura: Record<string, LeituraDoDia> = {};
  if (bruto.leitura && typeof bruto.leitura === "object") {
    for (const [dia, l] of Object.entries<Solto>(bruto.leitura)) {
      if (DIA.test(dia) && typeof l?.lidoEm === "string" && Number.isInteger(l?.atos) && l.atos >= 0) leitura[dia] = { lidoEm: l.lidoEm.slice(0, 40), atos: l.atos };
    }
  }
  const inicio = DIA.test(texto(bruto?.periodo?.inicio, 10)) ? bruto.periodo.inicio : "";
  const fim = DIA.test(texto(bruto?.periodo?.fim, 10)) ? bruto.periodo.fim : "";
  return { versao: Number.isInteger(bruto?.versao) ? bruto.versao : VERSAO_DOU, geradoEm, periodo: { inicio, fim }, leitura, atos };
}
