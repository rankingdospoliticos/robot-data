/**
 * Voto de cada parlamentar nas votações NOMINAIS do Plenário: forma do arquivo `brasilia/votos.json`
 * (ramo `dados`), conversão do que a Câmara e o Senado devolvem, junção entre execuções do robô e o
 * leitor tolerante. Base para telas futuras ("Quem me representa", "como votou cada partido").
 *
 * Fontes oficiais, sem chave:
 *  - Câmara: `GET /votacoes/{id}/votos` (um deputado por linha: `tipoVoto`, `deputado_`);
 *  - Senado: `GET /dadosabertos/votacao?dataInicio=&dataFim=` (um senador por linha em `votos`; as
 *    votações secretas só trazem totais e ficam de fora).
 * Votação simbólica não tem voto individual e não entra. Quem estava ausente (licença, missão, não
 * compareceu) não entra: a Câmara nem lista esses nomes, e o Senado os marca com siglas de ausência.
 *
 * Módulo puro, sem import de rede: o robô `scripts/robos/brasilia.ts` importa direto (Node lê o .ts)
 * e o Vitest testa. Regra do leitor: nada é confiado sem checar; registro inválido sai, o resto fica.
 */
import { resultadoDoTexto, tipoDeVotacao } from "./agrupar.ts";
import { juntarPorId } from "./coleta.ts";
import type { Casa, Pauta, Resultado } from "./tipos.ts";

export const VERSAO_VOTOS = 1;

/** Voto normalizado: o mesmo código vale para a Câmara e para o Senado. */
export type CodigoVoto = "S" | "N" | "A" | "O" | "P" | "V";

export const ROTULO_VOTO: Record<CodigoVoto, string> = {
  S: "Sim",
  N: "Não",
  A: "Abstenção",
  O: "Obstrução",
  /** Presidente da Casa (Art. 17 na Câmara, art. 51 do Regimento do Senado): só vota em casos especiais. */
  P: "Presidente",
  /** Estava presente e não registrou voto (o Senado informa; a Câmara não lista esses). */
  V: "Presente, sem voto",
};

export type Parlamentar = { nome: string; partido: string; uf: string };

/** Uma votação nominal. `votos` vai de chave de parlamentar ("camara:<id>" ou "senado:<código>") ao voto. */
export type Votacao = {
  /** "camara:<id da votação, ex.: 2655570-39>" ou "senado:<código da sessão de votação>". */
  id: string;
  /** O `id` da `Pauta` a que ela pertence ("camara:<id>" ou "senado:<código da matéria>"). */
  pauta: string;
  casa: Casa;
  data: string;
  /** Texto oficial da votação, no máximo 300 caracteres. */
  descricao: string;
  resultado: Resultado;
  votos: Record<string, CodigoVoto>;
};

export type ArquivoVotos = {
  versao: number;
  geradoEm: string;
  periodo: { inicio: string; fim: string };
  /** Só quem aparece em alguma votação do arquivo; partido e UF como na votação mais recente lida. */
  parlamentares: Record<string, Parlamentar>;
  /** Da mais recente para a mais antiga. */
  votacoes: Votacao[];
  /** Pautas da Câmara já olhadas sem achar voto nominal: o lote de completar não volta a elas. */
  semVotos: string[];
};

/** O que sai da conversão de uma votação: ela e os dados de quem votou. */
export type VotacaoNova = { votacao: Votacao; parlamentares: Record<string, Parlamentar> };

/* ---------------- conversão ---------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const texto = (v: unknown, max = 300): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const inteiro = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
const data = (v: unknown): string | null => (typeof v === "string" && DATA.test(v) ? v : null);
const lista = (v: unknown): Solto[] => (Array.isArray(v) ? v : []);
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/** "Sim", "Não", "Obstrução", "Artigo 17", "P-NRV"... em código curto; ausência e o que não se conhece viram null. */
export function codigoDoVoto(v: unknown): CodigoVoto | null {
  const t = typeof v === "string" ? semAcento(v) : "";
  if (t === "sim") return "S";
  if (t === "nao") return "N";
  if (t === "abstencao") return "A";
  if (t === "obstrucao") return "O";
  if (t === "artigo 17" || t.startsWith("presidente")) return "P";
  if (t === "p-nrv") return "V";
  return null;
}

/** Junta a lista de votos ao índice; ignora linha sem código de parlamentar, nome ou voto conhecido. */
function lerLinhasDeVoto(
  linhas: { chave: string; nome: unknown; partido: unknown; uf: unknown; voto: unknown }[],
) {
  const votos: Record<string, CodigoVoto> = {};
  const parlamentares: Record<string, Parlamentar> = {};
  for (const l of linhas) {
    const voto = codigoDoVoto(l.voto),
      nome = texto(l.nome, 80);
    if (!voto || !nome) continue;
    votos[l.chave] = voto;
    parlamentares[l.chave] = {
      nome,
      partido: texto(l.partido, 30) ?? "Sem partido",
      uf: texto(l.uf, 2) ?? "",
    };
  }
  return { votos, parlamentares };
}

/**
 * Votação nominal da Câmara: `v` é a votação como o robô já a tem e `votosBrutos` a resposta de
 * `/votacoes/{id}/votos`. Sem nenhum voto (votação simbólica), devolve null.
 */
export function votacaoDaCamara(
  v: { id: string; data: string; descricao: string; aprovacao: number | null },
  pauta: string,
  votosBrutos: unknown[],
): VotacaoNova | null {
  const { votos, parlamentares } = lerLinhasDeVoto(
    votosBrutos.flatMap((x: Solto) => {
      const dep = x?.deputado_ ?? x?.deputado,
        id = inteiro(dep?.id);
      return id
        ? [
            {
              chave: `camara:${id}`,
              nome: dep?.nome,
              partido: dep?.siglaPartido,
              uf: dep?.siglaUf,
              voto: x?.tipoVoto,
            },
          ]
        : [];
    }),
  );
  if (!Object.keys(votos).length) return null;
  const resultado: Resultado =
    v.aprovacao === 1
      ? "aprovado"
      : v.aprovacao === 0
        ? "rejeitado"
        : resultadoDoTexto(v.descricao);
  return {
    votacao: {
      id: `camara:${v.id}`,
      pauta,
      casa: "Câmara",
      data: v.data,
      descricao: texto(v.descricao) ?? "",
      resultado,
      votos,
    },
    parlamentares,
  };
}

/**
 * Votações nominais do Senado (`/votacao?dataInicio=&dataFim=`). `pautas` diz quais matérias interessam
 * (id da pauta → Casa): votação de matéria sem pauta (requerimento solto, por exemplo) fica de fora, e
 * a votação secreta também (a API só dá os totais).
 */
export function votacoesDoSenado(
  brutas: unknown[],
  pautas: ReadonlyMap<string, Casa>,
): VotacaoNova[] {
  const out: VotacaoNova[] = [];
  for (const x of brutas as Solto[]) {
    const materia = inteiro(x?.codigoMateria),
      codigo = inteiro(x?.codigoSessaoVotacao),
      d = data(x?.dataSessao);
    const pauta = materia ? `senado:${materia}` : null,
      casa = pauta ? pautas.get(pauta) : undefined;
    if (!pauta || !casa || !codigo || !d || x?.votacaoSecreta === "S") continue;
    const { votos, parlamentares } = lerLinhasDeVoto(
      lista(x?.votos).flatMap((y: Solto) => {
        const id = inteiro(y?.codigoParlamentar);
        return id
          ? [
              {
                chave: `senado:${id}`,
                nome: y?.nomeParlamentar,
                partido: y?.siglaPartidoParlamentar,
                uf: y?.siglaUFParlamentar,
                voto: y?.siglaVotoParlamentar,
              },
            ]
          : [];
      }),
    );
    if (!Object.keys(votos).length) continue;
    const resultado: Resultado =
      x?.resultadoVotacao === "A"
        ? "aprovado"
        : x?.resultadoVotacao === "R"
          ? "rejeitado"
          : "outro";
    out.push({
      votacao: {
        id: `senado:${codigo}`,
        pauta,
        casa,
        data: d,
        descricao: texto(x?.descricaoVotacao) ?? "",
        resultado,
        votos,
      },
      parlamentares,
    });
  }
  return out;
}

/* ---------------- acumular entre execuções ---------------- */

const porData = (a: { data: string; id: string }, b: { data: string; id: string }) =>
  b.data.localeCompare(a.data) || a.id.localeCompare(b.id);

/**
 * Junta as votações novas ao que já havia, por `id` (a nova vence), e corta o que tem data antes de
 * `desde`. O índice de parlamentares fica só com quem ainda aparece; partido e UF vêm da votação mais
 * recente entre as novas. `completando`: as novas são votações antigas lidas depois (lote de completar),
 * então não trocam o que o índice já sabe de quem. `semVotos` soma pautas olhadas sem voto; `pautasVivas`,
 * se vier, tira do `semVotos` o que não está mais nas pautas.
 */
export function juntarVotos(
  antigo: ArquivoVotos | null,
  novas: VotacaoNova[],
  desde: string,
  fim: string,
  opcoes: { completando?: boolean; semVotos?: string[]; pautasVivas?: ReadonlySet<string> } = {},
): ArquivoVotos {
  const votacoes = juntarPorId(
    antigo?.votacoes ?? [],
    novas.map((n) => n.votacao),
    desde,
  ).sort(porData);
  const dasNovas = Object.assign(
    {},
    ...[...novas]
      .sort((a, b) => a.votacao.data.localeCompare(b.votacao.data))
      .map((n) => n.parlamentares),
  ) as Record<string, Parlamentar>;
  const todos = opcoes.completando
    ? { ...dasNovas, ...antigo?.parlamentares }
    : { ...antigo?.parlamentares, ...dasNovas };
  const usados = new Set(votacoes.flatMap((v) => Object.keys(v.votos)));
  const parlamentares = Object.fromEntries(
    Object.keys(todos)
      .filter((k) => usados.has(k))
      .sort()
      .map((k) => [k, todos[k]!]),
  );
  const comVotos = new Set(votacoes.map((v) => v.pauta));
  const semVotos = [...new Set([...(antigo?.semVotos ?? []), ...(opcoes.semVotos ?? [])])]
    .filter((id) => !comVotos.has(id) && (!opcoes.pautasVivas || opcoes.pautasVivas.has(id)))
    .sort();
  return {
    versao: VERSAO_VOTOS,
    geradoEm: new Date().toISOString(),
    periodo: { inicio: desde, fim },
    parlamentares,
    votacoes,
    semVotos,
  };
}

/* ---------------- completar votações antigas da Câmara ---------------- */

/** Etapa que o robô leu nominalmente (com placar) e que é votação de conteúdo. */
const etapaNominal = (e: { descricao: string; placar: unknown }) =>
  e.placar != null && tipoDeVotacao(e.descricao) === "etapa";

/**
 * Pautas da Câmara que têm etapa nominal e ainda não tiveram os votos lidos (nem foram olhadas sem
 * achar), da mais recente para a mais antiga, no máximo `limite`. O Senado não precisa: o robô lê o
 * período inteiro em uma chamada.
 */
export function pautasSemVotos<T extends Pick<Pauta, "id" | "data" | "etapas">>(
  pautas: T[],
  arquivo: ArquivoVotos | null,
  limite: number,
): T[] {
  const feitas = new Set([
    ...(arquivo?.votacoes.map((v) => v.pauta) ?? []),
    ...(arquivo?.semVotos ?? []),
  ]);
  return pautas
    .filter((p) => p.id.startsWith("camara:") && !feitas.has(p.id) && p.etapas.some(etapaNominal))
    .sort(porData)
    .slice(0, limite);
}

export type VotacaoParaLer = {
  id: string;
  data: string;
  descricao: string;
  aprovacao: number | null;
};

/**
 * Das votações do Plenário que `/proposicoes/{id}/votacoes` lista, as que são etapas nominais da
 * pauta (mesma data e mesmo texto da etapa guardada).
 */
export function votacoesParaLer(
  pauta: Pick<Pauta, "etapas">,
  daProposicao: unknown[],
): VotacaoParaLer[] {
  const alvos = new Set(pauta.etapas.filter(etapaNominal).map((e) => `${e.data}|${e.descricao}`));
  const out: VotacaoParaLer[] = [];
  for (const x of daProposicao as Solto[]) {
    const id = texto(x?.id, 40),
      d = data(String(x?.data ?? "").slice(0, 10)),
      descricao = String(x?.descricao ?? "").trim();
    if (x?.siglaOrgao === "PLEN" && id && d && alvos.has(`${d}|${descricao}`))
      out.push({
        id,
        data: d,
        descricao,
        aprovacao: typeof x?.aprovacao === "number" ? x.aprovacao : null,
      });
  }
  return out;
}

/* ---------------- leitor tolerante ---------------- */

const CASAS: Casa[] = ["Câmara", "Senado", "Congresso"];
const RESULTADOS: Resultado[] = ["aprovado", "rejeitado", "outro"];
const CODIGOS = Object.keys(ROTULO_VOTO) as CodigoVoto[];

function lerParlamentar(v: Solto): Parlamentar | null {
  const nome = texto(v?.nome, 80);
  return nome
    ? { nome, partido: texto(v?.partido, 30) ?? "Sem partido", uf: texto(v?.uf, 2) ?? "" }
    : null;
}

/**
 * Valida o arquivo: null se não tem `geradoEm`, `periodo` ou `votacoes`. Votação malformada sai; voto de
 * parlamentar fora do índice ou com código desconhecido sai; votação que ficou sem nenhum voto também.
 */
export function lerVotos(bruto: Solto): ArquivoVotos | null {
  const geradoEm = texto(bruto?.geradoEm, 40);
  const inicio = data(bruto?.periodo?.inicio),
    fim = data(bruto?.periodo?.fim);
  if (
    !geradoEm ||
    Number.isNaN(Date.parse(geradoEm)) ||
    !inicio ||
    !fim ||
    !Array.isArray(bruto?.votacoes)
  )
    return null;
  const parlamentares: Record<string, Parlamentar> = {};
  for (const [k, v] of Object.entries(
    bruto?.parlamentares && typeof bruto.parlamentares === "object" ? bruto.parlamentares : {},
  )) {
    const p = lerParlamentar(v);
    if (p && /^(camara|senado):\d+$/.test(k)) parlamentares[k] = p;
  }
  const votacoes: Votacao[] = [];
  for (const x of bruto.votacoes as Solto[]) {
    const id = texto(x?.id, 60),
      pauta = texto(x?.pauta, 60),
      casa = CASAS.find((c) => c === x?.casa),
      d = data(x?.data);
    if (!id || !pauta || !casa || !d || !x?.votos || typeof x.votos !== "object") continue;
    const votos: Record<string, CodigoVoto> = {};
    for (const [k, c] of Object.entries(x.votos)) {
      const codigo = CODIGOS.find((o) => o === c);
      if (codigo && parlamentares[k]) votos[k] = codigo;
    }
    if (!Object.keys(votos).length) continue;
    votacoes.push({
      id,
      pauta,
      casa,
      data: d,
      descricao: texto(x?.descricao) ?? "",
      resultado: RESULTADOS.find((r) => r === x?.resultado) ?? "outro",
      votos,
    });
  }
  const semVotos = lista(bruto?.semVotos)
    .map((s) => texto(s, 60))
    .filter((s): s is string => s !== null);
  return {
    versao: Number.isInteger(bruto?.versao) ? bruto.versao : 0,
    geradoEm,
    periodo: { inicio, fim },
    parlamentares,
    votacoes,
    semVotos,
  };
}
