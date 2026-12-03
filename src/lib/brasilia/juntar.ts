/**
 * Junta num cartão só as pautas da mesma proposta votada na Câmara e no Senado. O robô guarda uma pauta
 * por Casa (ids `camara:<id>` e `senado:<código>`); quem lê o arquivo (`lerSemana`) recebe a proposta
 * uma vez, com a votação mais recente mandando no cartão (resultado, texto e "próximo passo") e o que a
 * outra Casa decidiu, e quando, na ordem do caminho.
 *
 * Identidade, sem nenhuma semelhança de texto:
 *  - a ficha oficial do Senado diz como a Câmara numera a proposta (`Pauta.ligacao`): a pauta do Senado
 *    se liga à da Câmara que tem esse sigla, número e ano;
 *  - medida provisória tem um número só para o Congresso inteiro: MPV com o mesmo número e ano é a mesma.
 * Sigla, número e ano iguais NÃO bastam para o resto: PEC, PDL e outros são numerados por Casa, e o
 * mesmo número pode ser outra proposta (a PEC 1/2025 do Senado não é a da Câmara).
 *
 * Módulo puro, sem import de rede: roda no navegador, no servidor e no robô (Node lê o .ts direto).
 */
import { ordenarPautas } from "./agrupar.ts";
import { escolherGlossario, textosDaPauta } from "./glossario.ts";
import type { Etapa, NumeroNaCasa, OutraCasa, Pauta } from "./tipos.ts";

const mesmoNumero = (n: NumeroNaCasa, p: Pauta) => n.sigla === p.sigla && n.numero === p.numero && n.ano === p.ano;

/** A pauta da Câmara e a do Senado são a mesma proposta? */
export function mesmaProposta(camara: Pauta, senado: Pauta): boolean {
  if (camara.casa !== "Câmara" || senado.casa !== "Senado") return false;
  const medidaProvisoria = camara.sigla === "MPV" && senado.sigla === "MPV" && camara.numero === senado.numero && camara.ano === senado.ano;
  return medidaProvisoria || (senado.ligacao?.naCamara.some((n) => mesmoNumero(n, camara)) ?? false);
}

/** Grupos de duas ou mais pautas que são a mesma proposta (a ligação vale em cadeia). */
export function ligarPautas(pautas: Pauta[]): Pauta[][] {
  const pai = pautas.map((_, i) => i);
  const raiz = (i: number): number => (pai[i] === i ? i : (pai[i] = raiz(pai[i]!)));
  pautas.forEach((senado, i) => {
    if (senado.casa !== "Senado") return;
    pautas.forEach((camara, j) => {
      if (mesmaProposta(camara, senado)) pai[raiz(i)] = raiz(j);
    });
  });
  const grupos = new Map<number, Pauta[]>();
  pautas.forEach((p, i) => grupos.set(raiz(i), [...(grupos.get(raiz(i)) ?? []), p]));
  return [...grupos.values()].filter((g) => g.length > 1);
}

/** Posição no caminho quando duas votações são do mesmo dia: o Senado que iniciou, a Câmara, o Senado que revisa. */
const vez = (p: Pauta) => (p.casa === "Senado" ? (p.ligacao?.senadoIniciou ? 0 : 2) : 1);
const porCaminho = (a: Pauta, b: Pauta) => a.data.localeCompare(b.data) || vez(a) - vez(b) || a.id.localeCompare(b.id);

const comoOutraCasa = (p: Pauta): OutraCasa => ({
  casa: p.casa, data: p.data, identificacao: p.identificacao, url: p.url, resultado: p.resultado, resultadoTexto: p.resultadoTexto, destino: p.destino,
});

/**
 * Um cartão só para o grupo. A votação mais recente dá casa, data, número, ementa, resultado, destino,
 * placar e texto da IA (assim o "próximo passo" é o da última votação); as etapas das duas Casas ficam
 * em ordem de data, cada uma com a sua `casa`; `outrasCasas` guarda o caminho até ali.
 */
export function fundir(grupo: Pauta[]): Pauta {
  const caminho = [...grupo].sort(porCaminho);
  const ultima = caminho[caminho.length - 1]!;
  const anteriores = caminho.slice(0, -1);
  const etapas: Etapa[] = caminho
    .flatMap((p) => p.etapas.map((e) => ({ ...e, casa: e.casa ?? p.casa })))
    .sort((a, b) => a.data.localeCompare(b.data));
  const doMaisRecente = <K extends "apelido" | "urlInteiroTeor">(campo: K) => ultima[campo] ?? [...anteriores].reverse().find((p) => p[campo])?.[campo] ?? null;
  const termosDaIA = caminho.slice().reverse().flatMap((p) => p.glossario.filter((g) => g.fonte === "ia"));
  return {
    ...ultima,
    apelido: doMaisRecente("apelido"),
    urlInteiroTeor: doMaisRecente("urlInteiroTeor"),
    etapas,
    glossario: escolherGlossario(termosDaIA, textosDaPauta(ultima.texto, { resultadoTexto: ultima.resultadoTexto, etapas })),
    outrasCasas: anteriores.map(comoOutraCasa),
  };
}

/** Troca cada grupo de pautas da mesma proposta por um cartão só; o resto fica como veio. */
export function juntarCasas(pautas: Pauta[]): Pauta[] {
  const grupos = ligarPautas(pautas);
  if (!grupos.length) return pautas;
  const absorvidas = new Set(grupos.flat().map((p) => p.id));
  return ordenarPautas([...pautas.filter((p) => !absorvidas.has(p.id)), ...grupos.map(fundir)]);
}
