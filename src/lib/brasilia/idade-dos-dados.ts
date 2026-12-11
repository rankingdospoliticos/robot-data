/**
 * Conferência da idade dos arquivos que os robôs publicam no ramo `dados`, para `scripts/robos/conferir-idade.ts`
 * (workflow `conferir-dados.yml` do robot-data). Os robôs seguram o dado anterior e saem com sucesso quando uma
 * fonte cai, então só olhar se a execução ficou verde não avisa nada: aqui se olha o próprio dado.
 *
 * Módulo puro, sem rede e sem Node: o robô importa direto (Node lê o .ts) e o Vitest testa.
 */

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
  // Só muda quando entra nota nova: fim de semana e feriado prolongado não podem alarmar.
  { arquivo: "cota/cota.json", maxHoras: 120 },
];

/** Quanto tempo uma fonte (Câmara, Senado ou STF) pode seguir "falhou" em `semana.json`. */
export const MAX_HORAS_FONTE_FORA = 24;

const NOME_DA_FONTE: Record<string, string> = { camara: "Câmara", senado: "Senado", stf: "STF" };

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

  return problemas;
}
