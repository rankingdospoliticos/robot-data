/**
 * Conferência da idade dos arquivos que os robôs publicam no ramo `dados`, para `scripts/robos/conferir-idade.ts`
 * (workflow `conferir-dados.yml` do robot-data). Os robôs seguram o dado anterior e saem com sucesso quando uma
 * fonte cai, então só olhar se a execução ficou verde não avisa nada: aqui se olha o próprio dado.
 *
 * Módulo puro, sem rede e sem Node: o robô importa direto (Node lê o .ts) e o Vitest testa.
 */

import { FONTES_DO_TERRITORIO, NOME_DA_FONTE_DO_TERRITORIO } from "../territorio/arquivos.ts";

const HORA = 3600e3;

/** Quanto um arquivo pode ficar sem ser regravado antes de a conferência falhar. */
export const REGRAS_DE_IDADE: { arquivo: string; maxHoras: number }[] = [
  // `periodo` vai até o dia de hoje, então o conteúdo muda todo dia em que o robô roda (inclusive fim de semana).
  { arquivo: "brasilia/semana.json", maxHoras: 36 },
  { arquivo: "brasilia/historico.json", maxHoras: 36 },
  { arquivo: "brasilia/eventos.json", maxHoras: 48 },
  { arquivo: "brasilia/votos.json", maxHoras: 48 },
  { arquivo: "brasilia/discursos.json", maxHoras: 48 },
  { arquivo: "dou/dou.json", maxHoras: 48 },
  { arquivo: "brasilia/debatidos.json", maxHoras: 48 },
  // Só muda quando entra nota nova: fim de semana e feriado prolongado não podem alarmar.
  { arquivo: "cota/cota.json", maxHoras: 120 },
  // Regravado em toda execução (uma por dia, com a data de leitura de cada fonte): parado quer dizer robô parado.
  { arquivo: "territorio/estados.json", maxHoras: 48 },
];

/** Quanto tempo uma fonte (Câmara, Senado ou STF) pode seguir "falhou" em `semana.json`. */
export const MAX_HORAS_FONTE_FORA = 24;

const NOME_DA_FONTE: Record<string, string> = { camara: "Câmara", senado: "Senado", stf: "STF" };

/**
 * Território (robô `territorio.ts`), além da idade do arquivo em `REGRAS_DE_IDADE`: falha se alguma das oito fontes segue
 * "falhou" por mais de `MAX_DIAS_TERRITORIO_FORA` dias (uma queda curta do IBGE, da Receita ou do Tesouro não alarma,
 * porque o site segue com a última leitura boa) e se a arrecadação, que é mensal, parou: o último mês dela ficou mais de
 * `MAX_MESES_ARRECADACAO_ATRAS` meses atrás do mês corrente (a Receita publica um mês no fim do mês seguinte, então o
 * normal é até 2). Os repasses seguem o período da arrecadação, com recuo de até 2 meses, ou contam como "falhou".
 */
export const ARQUIVO_TERRITORIO = "territorio/estados.json";
export const MAX_DIAS_TERRITORIO_FORA = 7;
export const MAX_MESES_ARRECADACAO_ATRAS = 3;

type Solto = Record<string, unknown> | null | undefined;

const instante = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
};

const horas = (ms: number) => Math.floor(ms / HORA);

/**
 * `arquivos` traz o JSON já lido de cada caminho de `REGRAS_DE_IDADE` (null se o arquivo não existe ou não abriu).
 * Devolve uma frase por problema; lista vazia quer dizer que está tudo dentro do limite.
 */
export function conferirIdade(arquivos: Record<string, Solto>, agora: number): string[] {
  const problemas: string[] = [];

  for (const { arquivo, maxHoras } of REGRAS_DE_IDADE) {
    const bruto = arquivos[arquivo];
    if (!bruto) { problemas.push(`${arquivo}: não foi possível ler o arquivo.`); continue; }
    const quando = instante(bruto["geradoEm"]);
    if (quando === null) { problemas.push(`${arquivo}: sem data de geração.`); continue; }
    const idade = agora - quando;
    if (idade > maxHoras * HORA) problemas.push(`${arquivo}: parado há ${horas(idade)} h (limite ${maxHoras} h).`);
  }

  const semana = arquivos["brasilia/semana.json"];
  const fontes = (semana?.["fontes"] ?? {}) as Record<string, unknown>;
  const desde = (semana?.["fontesSemRespostaDesde"] ?? {}) as Record<string, unknown>;
  for (const f of Object.keys(NOME_DA_FONTE)) {
    if (fontes[f] !== "falhou") continue;
    const comecou = instante(desde[f]);
    if (comecou === null) { problemas.push(`brasilia/semana.json: a fonte ${NOME_DA_FONTE[f]} falhou e não se sabe desde quando.`); continue; }
    const fora = agora - comecou;
    if (fora > MAX_HORAS_FONTE_FORA * HORA) problemas.push(`brasilia/semana.json: a fonte ${NOME_DA_FONTE[f]} não responde há ${horas(fora)} h (limite ${MAX_HORAS_FONTE_FORA} h).`);
  }

  const territorio = arquivos[ARQUIVO_TERRITORIO];
  if (territorio) {
    const fontesDoTerritorio = (territorio["fontes"] ?? {}) as Record<string, Solto>;
    for (const f of FONTES_DO_TERRITORIO) {
      const l = fontesDoTerritorio[f];
      if (l?.["estado"] === "ok") continue;
      const nome = NOME_DA_FONTE_DO_TERRITORIO[f];
      if (l?.["estado"] !== "falhou") { problemas.push(`${ARQUIVO_TERRITORIO}: sem o estado da fonte ${nome}.`); continue; }
      const comecou = instante(l["semRespostaDesde"]);
      if (comecou === null) { problemas.push(`${ARQUIVO_TERRITORIO}: a fonte ${nome} falhou e não se sabe desde quando.`); continue; }
      const fora = agora - comecou;
      if (fora > MAX_DIAS_TERRITORIO_FORA * 24 * HORA) problemas.push(`${ARQUIVO_TERRITORIO}: a fonte ${nome} não responde há ${Math.floor(fora / (24 * HORA))} dias (limite ${MAX_DIAS_TERRITORIO_FORA} dias).`);
    }
    const ate = (territorio["arrecadacao"] as Solto)?.["ate"];
    if (typeof ate === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(ate)) {
      const hoje = new Date(agora);
      const atras = hoje.getUTCFullYear() * 12 + hoje.getUTCMonth() + 1 - (Number(ate.slice(0, 4)) * 12 + Number(ate.slice(5, 7)));
      if (atras > MAX_MESES_ARRECADACAO_ATRAS) problemas.push(`${ARQUIVO_TERRITORIO}: a arrecadação mais nova é de ${ate}, ${atras} meses atrás (limite ${MAX_MESES_ARRECADACAO_ATRAS}).`);
    }
  }

  return problemas;
}
