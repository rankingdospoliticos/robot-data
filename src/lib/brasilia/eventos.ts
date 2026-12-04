/**
 * Motor de eventos: o registro público do que mudou nas propostas (PL, PLP, PEC, MPV e PDL) da Câmara e
 * do Senado. Forma do arquivo `brasilia/eventos.json` (ramo `dados`), conversão do que as duas Casas
 * devolvem, junção com a leitura anterior e o leitor tolerante.
 *
 * Fontes oficiais, sem chave (a coleta fica em `scripts/robos/brasilia.ts`):
 *  - Câmara: `/proposicoes?dataInicio&dataFim&siglaTipo` (quem tramitou), `/proposicoes/{id}/tramitacoes`
 *    (cada passo vira um evento, se for dos que importam) e `/eventos` + `/eventos/{id}/pauta` (pautas);
 *  - Senado: `/processo?numdias=` (processos atualizados, com `dataUltimaAtualizacao`) e `/processo/{id}`
 *    (as `situacoes` da autuação: cada mudança de situação com o colegiado e o dia); e, para a pauta pelo dia
 *    da reunião, `/comissao/agenda/{ini}/{fim}` (comissões), `/plenario/agenda/mes/{dia}` + `/plenario/encontro/{sessão}/pauta`
 *    (Plenário do Senado) e `/plenario/agenda/cn/{ini}/{fim}` (sessões do Congresso, já com as matérias).
 *
 * Só entra o que muda a vida da proposta: apresentação, despacho, pauta, parecer, votação, urgência, envio
 * à outra Casa, sanção, veto, arquivamento e afins. Recebimento, publicação, prazo e apensação ficam de
 * fora. Texto sempre tirado do texto oficial, sem IA. Cada evento tem id estável (`camara:<proposição>:t<sequência>`,
 * `senado:<matéria>:s<tipo>:<dia>:<colegiado>`, `senado:<matéria>:pauta:<reunião>`, ...), então reler o mesmo período nunca duplica.
 *
 * Módulo puro, sem import de rede: o robô importa direto (Node lê o .ts) e o Vitest testa.
 */
import { tituloDaEmenta } from "./editorial.ts";
import { temaDaPauta, type Tema } from "./tema.ts";
import type { Casa } from "./tipos.ts";

export const VERSAO_EVENTOS = 1;
/** Quanto tempo o evento fica no arquivo. */
export const DIAS_EVENTOS = 30;
/** As proposições que o site acompanha. */
export const SIGLAS_EVENTOS = new Set(["PL", "PLP", "PEC", "MPV", "PDL"]);

export const ROTULO_EVENTO = {
  apresentada: "Proposta apresentada",
  despacho: "Despacho às comissões",
  pauta: "Incluída em pauta",
  parecer: "Parecer apresentado",
  votacao_comissao: "Votação em comissão",
  votacao_plenario: "Votação no Plenário",
  urgencia: "Urgência aprovada",
  enviada_outra_casa: "Enviada à outra Casa",
  enviada_sancao: "Enviada à sanção",
  enviada_promulgacao: "Enviada à promulgação",
  sancionada: "Virou lei",
  veto: "Veto",
  arquivada: "Arquivada",
  desarquivada: "Desarquivada",
  devolvida: "Devolvida",
  prejudicada: "Prejudicada",
  retirada: "Retirada",
} as const;
export type TipoEvento = keyof typeof ROTULO_EVENTO;

export type Evento = {
  /** Estável: o mesmo fato lido de novo tem o mesmo id. */
  id: string;
  /** Onde aconteceu. */
  casa: Casa;
  sigla: string;
  numero: number;
  ano: number;
  identificacao: string;
  /** Ids oficiais da proposta: `idProposicao` da Câmara e `codigoMateria` do Senado (o que a casa em que aconteceu informa). */
  idCamara: number | null;
  codigoSenado: number | null;
  /** AAAA-MM-DD; pauta usa o dia da reunião (pode ser futuro). */
  data: string;
  /** HH:MM quando a fonte informa. */
  hora: string | null;
  tipo: TipoEvento;
  /** Texto oficial, no máximo 280 caracteres. */
  descricao: string;
  url: string;
  tema: Tema;
  /** Quando o robô viu o evento pela primeira vez (ISO); serve para "novo desde a última checagem". */
  visto: string;
};

/** Até onde cada Casa foi lida: `desde` é o primeiro dia coberto; antes dele o arquivo não sabe de nada. */
export type Leitura = { desde: string; lidoEm: string };

export type ArquivoEventos = {
  versao: number;
  geradoEm: string;
  periodo: { inicio: string; fim: string };
  leitura: { camara: Leitura | null; senado: Leitura | null };
  /** Do mais recente para o mais antigo. */
  eventos: Evento[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const diaMenos = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const lista = (v: unknown): Solto[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
/** Espaço corrido, cortado em `max` com reticências. */
export const limpar = (v: unknown, max = 280): string => {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** A proposta a que o evento se refere, como as listas oficiais a devolvem. */
export type PropostaEvento = { sigla: string; numero: number; ano: number; ementa: string; idCamara?: number; codigoSenado?: number };

function montar(p: PropostaEvento, casa: Casa, quando: { data: string; hora: string | null }, tipo: TipoEvento, descricao: string, id: string, url: string, visto: string): Evento {
  return {
    id, casa, sigla: p.sigla, numero: p.numero, ano: p.ano, identificacao: `${p.sigla} ${p.numero}/${p.ano}`,
    idCamara: p.idCamara ?? null, codigoSenado: p.codigoSenado ?? null, data: quando.data, hora: quando.hora,
    tipo, descricao, url,
    // Mesma ordem de campos que `lerEventos`: o arquivo relido sai byte a byte igual e o robô não publica commit à toa.
    tema: temaDaPauta({ sigla: p.sigla, ementa: p.ementa, apelido: null, tituloEmenta: tituloDaEmenta(p.ementa), texto: null }),
    visto,
  };
}

/* ---------------- Câmara ---------------- */

const urlCamara = (id: number) => `https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=${id}`;

/** Código de tramitação da Câmara -> tipo. O que não está aqui (recebimento, publicação, prazo, apensação...) não é evento. */
const TRAMITACAO_CAMARA: Record<number, TipoEvento> = {
  110: "despacho", 112: "despacho", 603: "despacho", 710: "despacho",
  150: "pauta", 151: "pauta",
  322: "parecer",
  336: "votacao_comissao",
  196: "urgencia",
  128: "enviada_outra_casa",
  127: "enviada_sancao", 609: "enviada_sancao",
  126: "enviada_promulgacao", 608: "enviada_promulgacao",
  251: "sancionada", 1012: "sancionada",
  134: "arquivada", 502: "arquivada", 1024: "arquivada",
  135: "desarquivada", 503: "desarquivada", 640: "desarquivada", 650: "desarquivada",
  133: "devolvida", 201: "devolvida", 1020: "devolvida",
  198: "prejudicada", 435: "prejudicada", 451: "prejudicada", 620: "prejudicada",
  200: "retirada", 1241: "retirada",
};
/** No Plenário, estas tramitações são votação (aprovação, redação final, votação nominal). */
const VOTACAO_PLENARIO_CAMARA = new Set([231, 232, 233, 237, 238, 239, 240, 244, 1231, 1235]);

/** Evento de uma tramitação da Câmara, ou null se o passo não importa. `t` é o item de `/proposicoes/{id}/tramitacoes`. */
export function eventoDaTramitacaoCamara(p: PropostaEvento & { idCamara: number }, t: Solto, visto: string): Evento | null {
  const cod = Number(t?.codTipoTramitacao);
  const dataHora = typeof t?.dataHora === "string" ? t.dataHora : "";
  const sequencia = Number(t?.sequencia);
  if (!Number.isInteger(cod) || !DATA.test(dataHora.slice(0, 10)) || !Number.isInteger(sequencia)) return null;
  const despacho = limpar(t.despacho);
  let tipo: TipoEvento | null = null;
  if (cod === 100) tipo = /^Apresenta[çc][ãa]o d[oa] (PL|PLP|PEC|MPV|PDL) n/i.test(despacho) ? "apresentada" : null;
  else if (VOTACAO_PLENARIO_CAMARA.has(cod) && t.siglaOrgao === "PLEN") tipo = "votacao_plenario";
  else tipo = TRAMITACAO_CAMARA[cod] ?? null;
  // Urgência aprovada em outra proposta repete o efeito nas apensadas: só o primeiro aviso é o fato.
  if (tipo === "urgencia" && /^Altera[çc][ãa]o do Regime/i.test(despacho)) return null;
  if ((cod === 251 || cod === 1012) && /vetad[oa] totalmente/i.test(despacho)) tipo = "veto";
  if (!tipo) return null;
  const hora = dataHora.slice(11, 16);
  return montar(
    p, "Câmara", { data: dataHora.slice(0, 10), hora: /^\d\d:\d\d$/.test(hora) && hora !== "00:00" ? hora : null }, tipo,
    despacho || limpar(t.descricaoTramitacao), `camara:${p.idCamara}:t${sequencia}`, urlCamara(p.idCamara), visto,
  );
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Eventos "incluída em pauta" de uma reunião da Câmara. `reuniao` é o item de `/eventos`, `itens` o de
 * `/eventos/{id}/pauta`. A proposta é a do item (ou a relacionada, quando o item é um parecer).
 */
export function eventosDaPautaCamara(reuniao: Solto, itens: Solto[], visto: string): Evento[] {
  const dataHora = typeof reuniao?.dataHoraInicio === "string" ? reuniao.dataHoraInicio : "";
  const idReuniao = Number(reuniao?.id);
  if (!DATA.test(dataHora.slice(0, 10)) || !Number.isInteger(idReuniao) || /cancelad/i.test(String(reuniao?.situacao))) return [];
  const orgaos = lista(reuniao?.orgaos).map((o) => o?.sigla).filter((s): s is string => typeof s === "string" && !!s).join(", ");
  const hora = dataHora.slice(11, 16);
  const out: Evento[] = [];
  for (const it of lista(itens)) {
    const prop = [it?.proposicaoRelacionada_, it?.proposicao_].find((x) => SIGLAS_EVENTOS.has(x?.siglaTipo) && Number.isInteger(Number(x?.id)));
    if (!prop) continue;
    const id = Number(prop.id);
    const reuniaoTxt = `${limpar(reuniao.descricaoTipo, 60) || "Reunião"}${orgaos ? ` (${orgaos})` : ""} de ${dmy(dataHora.slice(0, 10))}${/^\d\d:\d\d$/.test(hora) ? ` às ${hora}` : ""}`;
    out.push(montar(
      { sigla: String(prop.siglaTipo), numero: Number(prop.numero), ano: Number(prop.ano), ementa: String(prop.ementa ?? ""), idCamara: id },
      "Câmara", { data: dataHora.slice(0, 10), hora: /^\d\d:\d\d$/.test(hora) ? hora : null }, "pauta",
      limpar(`Na pauta da reunião: ${reuniaoTxt}${it?.ordem ? `, item ${it.ordem}` : ""}${it?.regime ? `. Regime: ${it.regime}` : ""}.`),
      `camara:${id}:pauta:${idReuniao}`, urlCamara(id), visto,
    ));
  }
  return out;
}

/* ---------------- Senado ---------------- */

const urlSenado = (cod: number) => `https://www25.senado.leg.br/web/atividade/materias/-/materia/${cod}`;

/** Sigla da situação do Senado -> tipo; "votacao" vira Plenário ou comissão pelo colegiado. */
const SITUACAO_SENADO: Record<string, TipoEvento | "votacao"> = {
  INPAUTA: "pauta", INCLOD: "pauta", "INCLOD(PAR": "pauta", "INCLOD(RQ)": "pauta", AGDDO: "pauta",
  MATDESP: "despacho",
  URGCA: "urgencia",
  APRVPAR: "votacao_comissao", APRVPARCON: "votacao_comissao", APPARPREL: "votacao_comissao", APAM: "votacao_comissao",
  APRMED: "votacao_comissao", APAPM: "votacao_comissao", APTPLV: "votacao_comissao", "APRVD(DT)": "votacao_comissao",
  "RJTDA(DT)": "votacao_comissao", "APRCD(DT)": "votacao_comissao",
  APRVD: "votacao", APRVSUB: "votacao", APRVDP: "votacao", "APRVD(MPV)": "votacao", "APRVD(PLV)": "votacao",
  APPLVA: "votacao", AMPVPREF: "votacao", APLVPREF: "votacao", RJTDA: "votacao", "RJTDA(MPV)": "votacao", "RJTDA(PLV)": "votacao",
  RMCD: "enviada_outra_casa", "RMCD(MPV)": "enviada_outra_casa", "RMCD(PLV)": "enviada_outra_casa",
  RMSAN: "enviada_sancao",
  RMPRO: "enviada_promulgacao", RMPROPENDENTE: "enviada_promulgacao",
  TNJR: "sancionada", TNJRVETO: "sancionada",
  VTDA: "veto", VETDELIB: "veto", VETODERR: "veto", VETOMANT: "veto",
  ARQVO: "arquivada", ARQV: "arquivada", ARQVD: "arquivada", ARQV_CD: "arquivada",
  DESARQLEG: "desarquivada",
  DEVOLV: "devolvida", DEVOLVDJ: "devolvida",
  PRJDA: "prejudicada", PREJFINLEG: "prejudicada",
  RTPA: "retirada",
};

/** "INCLUÍDA NA PAUTA DA REUNIÃO" -> "Incluída na pauta da reunião". */
const frase = (s: string) => {
  const t = s.trim().toLocaleLowerCase("pt-BR");
  return t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1);
};

/** "PL 4527/2019" em partes; null se não for um dos tipos acompanhados. */
export function propostaDoSenado(item: Solto): (PropostaEvento & { codigoSenado: number }) | null {
  const m = typeof item?.identificacao === "string" ? item.identificacao.match(/^([A-Z]+) (\d+)\/(\d{4})$/) : null;
  const cod = Number(item?.codigoMateria);
  if (!m || !SIGLAS_EVENTOS.has(m[1]!) || !Number.isInteger(cod)) return null;
  return { sigla: m[1]!, numero: Number(m[2]), ano: Number(m[3]), ementa: String(item?.ementa ?? ""), codigoSenado: cod };
}

/**
 * Eventos novos de um processo do Senado: a apresentação (só quando o Senado é a Casa iniciadora) e cada
 * situação que começou em `desde` ou depois. `item` é da lista de `/processo`, `ficha` o de `/processo/{id}`.
 */
export function eventosDoSenado(item: Solto, ficha: Solto, desde: string, visto: string): Evento[] {
  const p = propostaDoSenado(item);
  if (!p) return [];
  const url = urlSenado(p.codigoSenado);
  const out: Evento[] = [];
  const apresentacao = item?.dataApresentacao;
  if (item?.objetivo === "Iniciadora" && typeof apresentacao === "string" && apresentacao >= desde && DATA.test(apresentacao)) {
    out.push(montar(p, item.casaIdentificadora === "CN" ? "Congresso" : "Senado", { data: apresentacao, hora: null }, "apresentada", limpar(`Apresentada: ${p.ementa}`), `senado:${p.codigoSenado}:nova`, url, visto));
  }
  for (const a of lista(ficha?.autuacoes)) {
    for (const s of lista(a?.situacoes)) {
      const inicio = typeof s?.inicio === "string" ? s.inicio : "";
      const mapa = SITUACAO_SENADO[String(s?.sigla)];
      if (!mapa || !DATA.test(inicio) || inicio < desde || !Number.isInteger(s?.idTipo)) continue;
      const col = s?.colegiado ?? {};
      // "Aprovada" no Plenário no dia em que a ficha registra decisão terminativa é o fim do prazo de recurso: ninguém votou no Plenário.
      const terminativa = mapa === "votacao" && /TERMINATIV/.test(String(ficha?.deliberacao?.siglaTipo)) && ficha.deliberacao.data === inicio;
      const tipo: TipoEvento = mapa === "votacao" ? (col.sigla === "PLEN" && !terminativa ? "votacao_plenario" : "votacao_comissao") : mapa;
      const casa: Casa = col.casa === "CN" ? "Congresso" : "Senado";
      out.push(montar(
        p, casa, { data: inicio, hora: null }, tipo, terminativa && ficha.deliberacao.tipoDeliberacao ? limpar(`${ficha.deliberacao.tipoDeliberacao}.`) : limpar(`${frase(String(s.descricao ?? "")).replace(/\.$/, "")}${col.nome ? `. ${col.nome}` : col.sigla ? `. ${col.sigla}` : ""}.`),
        `senado:${p.codigoSenado}:s${s.idTipo}:${inicio}:${col.codigo ?? 0}`, url, visto,
      ));
    }
  }
  return out;
}

/* ---------------- pauta do Senado, pelo dia da reunião ---------------- */

/**
 * A situação do Senado "incluída na pauta" (`SITUACAO_SENADO`) tem a data de quando a matéria entrou na pauta, não a da
 * reunião. Estes eventos têm o dia da reunião, como os da Câmara: `senado:<matéria>:pauta:<reunião>` (comissão),
 * `...:pauta:plen<sessão>` (Plenário do Senado) e `...:pauta:cn<sessão>` (sessão do Congresso).
 */

/** "10:00:00.000" -> "10:00"; "9:00" -> "09:00"; meia-noite e o que não é hora viram null. */
const horaDoSenado = (v: unknown): string | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(typeof v === "string" ? v.trim() : "");
  const hora = m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : null;
  return hora && hora < "24:00" && hora !== "00:00" ? hora : null;
};

/** Reunião ou sessão que não vai acontecer naquele dia: cancelada, adiada ou "não realizada". Suspensa vale (o dia é o da retomada). */
const naoAconteceu = (...situacoes: unknown[]) => /cancelad|adiad|n[ãa]o realizad/i.test(situacoes.map((x) => String(x ?? "")).join(" "));

/** A proposta acompanhada de um item de pauta; monta a identificação pelos campos separados porque `identificacao` às vezes traz "(Substitutivo-CD)". */
function propostaDaPautaDoSenado(sigla: unknown, numero: unknown, ano: unknown, identificacao: unknown, codigoMateria: unknown, ementa: unknown) {
  const n = Number(numero);
  const separada = typeof sigla === "string" && Number.isInteger(n) && n > 0 && /^\d{4}$/.test(String(ano)) ? `${sigla.trim()} ${n}/${ano}` : identificacao;
  return propostaDoSenado({ identificacao: separada, codigoMateria, ementa });
}

/** Um evento de pauta do Senado: `onde` é a reunião ou sessão em palavras ("59ª Reunião Extraordinária (CAS)"). */
function pautaDoSenado(p: PropostaEvento & { codigoSenado: number }, casa: Casa, dia: string, hora: string | null, onde: string, item: string, sufixoId: string, visto: string): Evento {
  return montar(
    p, casa, { data: dia, hora }, "pauta",
    limpar(`Na pauta da reunião: ${onde} de ${dmy(dia)}${hora ? ` às ${hora}` : ""}${item}.`),
    `senado:${p.codigoSenado}:pauta:${sufixoId}`, urlSenado(p.codigoSenado), visto,
  );
}

/** ", item 3" ou ", item 2 (extrapauta)"; vazio quando a fonte não numera. */
const itemDaPauta = (ordem: unknown, tipoPauta: unknown) => {
  const n = String(ordem ?? "").trim();
  return `${n ? `, item ${n}` : ""}${/extrapauta/i.test(String(tipoPauta ?? "")) ? " (extrapauta)" : ""}`;
};

/** As reuniões de `/comissao/agenda/{ini}/{fim}` (um objeto quando só há uma). */
export const reunioesDaAgendaDeComissoes = (resposta: Solto): Solto[] => lista(resposta?.AgendaReuniao?.reunioes?.reuniao);

/**
 * Eventos "na pauta" das reuniões de comissão (e de comissão mista do Congresso) de `/comissao/agenda/{ini}/{fim}`.
 * Só entram as partes deliberativas (`partes` é um objeto quando há uma só); audiência pública (`partes.evento`) não tem matéria.
 * A matéria é `itens[].doma` (`itens` também vem como objeto quando há um só). Reunião cancelada ou adiada fica de fora.
 */
export function eventosDaPautaComissoesSenado(resposta: Solto, visto: string): Evento[] {
  const out: Evento[] = [];
  for (const r of reunioesDaAgendaDeComissoes(resposta)) {
    const dataHora = typeof r?.dataInicio === "string" ? r.dataInicio : "";
    const codigo = Number(r?.codigo);
    if (!DATA.test(dataHora.slice(0, 10)) || !Number.isInteger(codigo) || codigo <= 0 || naoAconteceu(r?.situacao, r?.status)) continue;
    const hora = horaDoSenado(dataHora.slice(11));
    const sigla = limpar(r?.colegiadoCriador?.sigla, 40);
    const onde = `${limpar(r?.titulo, 80) || "Reunião"}${sigla ? ` (${sigla})` : ""}`;
    const casa: Casa = r?.colegiadoCriador?.siglaCasa === "CN" ? "Congresso" : "Senado";
    for (const parte of lista(r?.partes)) {
      if (String(parte?.isDeliberativa) !== "true") continue;
      for (const it of lista(parte?.itens)) {
        const d = it?.doma;
        const p = propostaDaPautaDoSenado(d?.sigla, d?.numero, d?.ano, d?.identificacao, d?.codigoMateria, d?.ementa);
        if (p) out.push(pautaDoSenado(p, casa, dataHora.slice(0, 10), hora, onde, itemDaPauta(it?.ordem, it?.tipoPauta), String(codigo), visto));
      }
    }
  }
  return out;
}

/**
 * As sessões deliberativas do Plenário do Senado entre `de` e `ate` (AAAA-MM-DD) de `/plenario/agenda/mes/{dia}`; é a
 * lista de quem tem pauta para ler (`/plenario/encontro/{CodigoSessao}/pauta`). As do Congresso (`Casa` "CN") vêm de
 * `/plenario/agenda/cn/{ini}/{fim}`, que já traz as matérias; sessão especial, de debates ou não deliberativa não tem matéria.
 */
export function sessoesDeliberativasDoPlenario(resposta: Solto, de: string, ate: string): Solto[] {
  return lista(resposta?.AgendaPlenario?.Sessoes?.Sessao).filter((s) => {
    const dia = typeof s?.Data === "string" ? s.Data : "";
    const tipo = String(s?.TipoSessao ?? "");
    return s?.Casa === "SF" && DATA.test(dia) && dia >= de && dia <= ate && Number.isInteger(Number(s?.CodigoSessao)) && Number(s.CodigoSessao) > 0
      && /deliberativa/i.test(tipo) && !/n[ãa]o\s+deliberativa/i.test(tipo) && !naoAconteceu(s?.SituacaoSessao);
  });
}

/**
 * Eventos "na pauta" de uma sessão deliberativa do Plenário do Senado: `sessao` é o item de `/plenario/agenda/mes/{dia}` e
 * `pauta` a resposta de `/plenario/encontro/{CodigoSessao}/pauta` (corpo vazio, ou null, enquanto a pauta não saiu).
 * Item retirado ou adiado fica de fora; a numeração `sequencial` repete entre pauta e extrapauta, e por isso o texto diz qual.
 */
export function eventosDaPautaPlenarioSenado(sessao: Solto, pauta: Solto, visto: string): Evento[] {
  const dia = typeof sessao?.Data === "string" ? sessao.Data : "";
  const codigo = Number(sessao?.CodigoSessao);
  if (!DATA.test(dia) || !Number.isInteger(codigo) || codigo <= 0) return [];
  const hora = horaDoSenado(sessao?.Hora);
  const tipo = frase(limpar(sessao?.TipoSessao, 80) || "Sessão");
  const onde = `${tipo} (Plenário do Senado)`;
  const out: Evento[] = [];
  for (const it of lista(pauta?.ServicoPlenario?.itensPauta?.itemPauta)) {
    if (it?.retirado === "S" || it?.adiado === "S") continue;
    const m = it?.materiaLegislativa;
    const p = propostaDaPautaDoSenado(m?.siglaIdentificacao, m?.numeroIdentificacao, m?.anoIdentificacao, m?.identificacao, it?.codMateria ?? m?.codMateria, m?.ementa ?? it?.ementa);
    if (p) out.push(pautaDoSenado(p, "Senado", dia, hora, onde, itemDaPauta(it?.sequencial, it?.tipoItemPauta?.descricao), `plen${codigo}`, visto));
  }
  return out;
}

/**
 * Eventos "na pauta" das sessões do Congresso de `/plenario/agenda/cn/{ini}/{fim}`, que já traz `Materias.Materia[]` de cada
 * sessão (objeto quando há uma só). Quase tudo ali é PLN e veto, que não são acompanhados; entra o que for PL, PLP, PEC, MPV ou PDL.
 */
export function eventosDaPautaCongresso(resposta: Solto, de: string, ate: string, visto: string): Evento[] {
  const out: Evento[] = [];
  for (const s of lista(resposta?.AgendaPlenarioCN?.Sessoes?.Sessao)) {
    const dia = typeof s?.Data === "string" ? s.Data : "";
    const codigo = Number(s?.CodigoSessao);
    if (!DATA.test(dia) || dia < de || dia > ate || !Number.isInteger(codigo) || codigo <= 0 || naoAconteceu(s?.SituacaoSessao)) continue;
    const hora = horaDoSenado(s?.Hora);
    const onde = `${frase(limpar(s?.TipoSessao, 80) || "Sessão")} (Congresso Nacional)`;
    for (const m of lista(s?.Materias?.Materia)) {
      const p = propostaDaPautaDoSenado(m?.SiglaMateria, m?.NumeroMateria, m?.AnoMateria, m?.DescricaoIdentificacaoMateria, m?.CodigoMateria, m?.Ementa);
      if (p) out.push(pautaDoSenado(p, "Congresso", dia, hora, onde, itemDaPauta(m?.SequenciaOrdem, m?.DescricaoTipoPauta), `cn${codigo}`, visto));
    }
  }
  return out;
}

/** Evento de pauta do Senado com o dia da reunião (id `senado:<matéria>:pauta:<reunião>`). */
const pautaPelaReuniao = (e: Pick<Evento, "id" | "tipo">) => e.tipo === "pauta" && /^senado:\d+:pauta:/.test(e.id);

/**
 * Ids dos eventos de pauta do Senado datados pela inclusão (`senado:<matéria>:s<tipo>:<dia>:<colegiado>`) que as telas devem
 * deixar de fora da pauta de hoje em diante: a mesma matéria já tem o evento com o dia da reunião, de hoje em diante. Sem isto,
 * "incluída na pauta hoje" apareceria como "na pauta hoje" ao lado da reunião da semana seguinte. O evento continua no
 * arquivo (e em "o que mudou", como fato do dia da inclusão); só não conta como pauta.
 */
export function pautasSubstituidasPelaReuniao(eventos: readonly Pick<Evento, "id" | "tipo" | "data" | "codigoSenado">[], hoje: string): Set<string> {
  const comReuniao = new Set(eventos.filter((e) => pautaPelaReuniao(e) && e.data >= hoje && e.codigoSenado).map((e) => e.codigoSenado));
  return new Set(
    eventos.filter((e) => e.tipo === "pauta" && !pautaPelaReuniao(e) && e.id.startsWith("senado:") && e.codigoSenado && comReuniao.has(e.codigoSenado)).map((e) => e.id),
  );
}

/* ---------------- junção e leitura ---------------- */

const porMaisRecente = (a: Evento, b: Evento) => b.data.localeCompare(a.data) || (b.hora ?? "").localeCompare(a.hora ?? "") || a.id.localeCompare(b.id);

/**
 * Junta os eventos novos ao que o arquivo já tinha: quem já está fica como está (inclusive o `visto`), só
 * o que tem id novo entra (e a mesma lei só uma vez, veja `chaveLei`); descarta o que tem `data` mais velha que DIAS_EVENTOS. Devolve também quantos entraram.
 */
export function juntarEventos(antigos: Evento[], novos: Evento[], hoje: string): { eventos: Evento[]; entraram: number } {
  const porId = new Map(antigos.map((e) => [e.id, e]));
  // A lei nasce uma vez, mas as duas Casas a registram (Câmara: "transformado em norma"; Senado: TNJR). PL, PLP e MPV
  // têm o mesmo número nas duas Casas; PDL e PEC não (numeração por Casa), e por isso ficam de fora desta regra.
  const chaveLei = (e: Evento) => (e.tipo === "sancionada" && ["PL", "PLP", "MPV"].includes(e.sigla) ? `${e.sigla} ${e.numero}/${e.ano}` : null);
  const leis = new Set(antigos.map(chaveLei).filter((k) => k !== null));
  let entraram = 0;
  for (const e of novos) {
    if (porId.has(e.id)) continue;
    const lei = chaveLei(e);
    if (lei && leis.has(lei)) continue;
    if (lei) leis.add(lei);
    porId.set(e.id, e);
    entraram++;
  }
  const desde = diaMenos(hoje, DIAS_EVENTOS);
  return { eventos: [...porId.values()].filter((e) => e.data >= desde).sort(porMaisRecente), entraram };
}

/** Primeiro dia coberto (o mais antigo entre o que já havia e a leitura desta execução). */
export const primeiroDia = (antes: Leitura | null, inicioDaLeitura: string) => (antes && antes.desde < inicioDaLeitura ? antes.desde : inicioDaLeitura);

const TIPOS = Object.keys(ROTULO_EVENTO) as TipoEvento[];
const CASAS: Casa[] = ["Câmara", "Senado", "Congresso"];
const texto = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const inteiroOuNull = (v: unknown): number | null => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

function lerLeitura(v: Solto): Leitura | null {
  const lidoEm = texto(v?.lidoEm, 40);
  return lidoEm && !Number.isNaN(Date.parse(lidoEm)) && typeof v?.desde === "string" && DATA.test(v.desde) ? { desde: v.desde, lidoEm } : null;
}

/** Valida o arquivo: null se faltam `geradoEm`, `periodo` ou `eventos`; evento malformado sai, o resto fica. */
export function lerEventos(bruto: Solto): ArquivoEventos | null {
  const geradoEm = texto(bruto?.geradoEm, 40);
  const inicio = bruto?.periodo?.inicio, fim = bruto?.periodo?.fim;
  if (!geradoEm || Number.isNaN(Date.parse(geradoEm)) || !DATA.test(inicio) || !DATA.test(fim) || !Array.isArray(bruto?.eventos)) return null;
  const eventos: Evento[] = [];
  for (const x of bruto.eventos as Solto[]) {
    const id = texto(x?.id, 80), sigla = texto(x?.sigla, 12), descricao = texto(x?.descricao, 300), url = texto(x?.url, 300), visto = texto(x?.visto, 40);
    const casa = CASAS.find((c) => c === x?.casa), tipo = TIPOS.find((t) => t === x?.tipo);
    const numero = inteiroOuNull(x?.numero), ano = inteiroOuNull(x?.ano);
    if (!id || !sigla || !descricao || !url?.startsWith("https://") || !visto || !casa || !tipo || !numero || !ano || !DATA.test(x?.data)) continue;
    eventos.push({
      id, casa, sigla, numero, ano, identificacao: `${sigla} ${numero}/${ano}`,
      idCamara: inteiroOuNull(x?.idCamara), codigoSenado: inteiroOuNull(x?.codigoSenado), data: x.data,
      hora: typeof x?.hora === "string" && /^\d\d:\d\d$/.test(x.hora) ? x.hora : null, tipo, descricao, url,
      // shortcut: o tema não é conferido contra a lista (quem escreve é o robô); conferir quando houver outro escritor.
      tema: typeof x?.tema === "string" ? (x.tema as Tema) : "geral", visto,
    });
  }
  return {
    versao: Number.isInteger(bruto?.versao) ? bruto.versao : 0, geradoEm, periodo: { inicio, fim },
    leitura: { camara: lerLeitura(bruto?.leitura?.camara), senado: lerLeitura(bruto?.leitura?.senado) }, eventos,
  };
}
