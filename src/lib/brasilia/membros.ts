/**
 * Quem está em exercício na Câmara e no Senado, tirado das listas oficiais que o robô já lê para contar as
 * cadeiras por partido: `/deputados` (Câmara) e `/senador/lista/atual` (Senado). Cada membro leva a mesma chave
 * de `votos.json` ("camara:<id>", "senado:<código>"), para ligar quem está no mandato ao voto de cada um.
 *
 * Módulo puro, sem rede: o robô importa direto (Node lê o .ts) e o Vitest testa. Linha inválida sai; o resto fica.
 */
import { lerMembro, ordenarMembros, type Bancada, type Membro } from "./tipos.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Solto = any;

/** Código numérico positivo, venha como número (Câmara) ou como texto de dígitos (Senado). */
function codigo(v: unknown): string | null {
  const t = typeof v === "number" && Number.isInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return /^[1-9]\d{0,8}$/.test(t) ? t : null;
}

/** Linhas de `dados[]` de `/deputados`: `id`, `nome`, `siglaPartido`, `siglaUf`. */
export function membrosDaCamara(linhas: unknown[]): Membro[] {
  const out: Membro[] = [];
  for (const d of Array.isArray(linhas) ? (linhas as Solto[]) : []) {
    const id = codigo(d?.id);
    const m = id ? lerMembro({ id: `camara:${id}`, nome: d?.nome, partido: d?.siglaPartido, uf: d?.siglaUf }) : null;
    if (m) out.push(m);
  }
  return ordenarMembros(out);
}

/** A resposta de `/senador/lista/atual.json` (`ListaParlamentarEmExercicio.Parlamentares.Parlamentar[]`). */
export function membrosDoSenado(json: unknown): Membro[] {
  const lista = (json as Solto)?.ListaParlamentarEmExercicio?.Parlamentares?.Parlamentar;
  const out: Membro[] = [];
  for (const p of Array.isArray(lista) ? (lista as Solto[]) : []) {
    const i = p?.IdentificacaoParlamentar;
    const id = codigo(i?.CodigoParlamentar);
    const m = id ? lerMembro({ id: `senado:${id}`, nome: i?.NomeParlamentar, partido: i?.SiglaPartidoParlamentar, uf: i?.UfParlamentar }) : null;
    if (m) out.push(m);
  }
  return ordenarMembros(out);
}

/**
 * A leitura nova não mudou nada em relação à anterior? Conta, partidos e membros iguais: então o robô mantém a
 * anterior, com o `lidoEm` dela, e o arquivo não ganha commit à toa. Troca de suplente mantém a contagem e muda
 * os membros, por isso eles entram na comparação.
 */
export const mesmaBancada = (velha: Bancada, nova: Bancada): boolean =>
  velha.total === nova.total && JSON.stringify(velha.partidos) === JSON.stringify(nova.partidos) && JSON.stringify(velha.membros) === JSON.stringify(nova.membros);
