/**
 * Tema de uma pauta, para escolher a ilustração do cartão. Regras por palavra, sem acento e em
 * minúsculas, lidas nesta ordem; a primeira que acerta decide (por isso a ordem é a regra de empate).
 *
 *  1. FORMAS: o tipo do ato manda, mesmo quando o assunto é outro. Projeto de lei do Congresso (PLN) e
 *     abertura de crédito são orçamento; tratado e acordo aprovados são relações com o mundo; nome de
 *     rua, túnel ou viaduto, data comemorativa, prêmio e título de herói são homenagem.
 *  2. ASSUNTOS no título e no apelido (o que o cartão mostra). Títulos são curtos e limpos.
 *  3. ASSUNTOS na ementa oficial, só quando o título não decidiu. A ementa cita leis de outras áreas
 *     ("altera o Código Penal e a CLT") e por isso vem depois.
 *  4. Resolução da Câmara ou do Senado sem assunto claro: Estado e eleições. Senão, `geral`.
 *
 * Dentro dos assuntos, a ordem é: o que é inequívoco primeiro (imposto, moradia), depois saúde,
 * educação, segurança e justiça, meio ambiente, campo, trabalho, cidades, empresas, contas fracas,
 * direitos, cultura, Estado. Empates conhecidos: crime vence animal e família; "Justiça do Trabalho" é
 * justiça, não trabalho; "educação em saúde" é saúde; escola vence verba; moradia vence saúde e segurança;
 * tratado vence qualquer assunto. Um tema pode aparecer em mais de uma posição de propósito.
 *
 * Módulo puro, sem import de rede: roda no navegador, no servidor e no robô (Node lê o .ts direto).
 */
import type { DecisaoSTF, ItemPautaSTF, Pauta } from "./tipos.ts";

export type Tema =
  | "contas"
  | "orcamento"
  | "saude"
  | "educacao"
  | "seguranca"
  | "trabalho"
  | "ambiente"
  | "agro"
  | "cidades"
  | "economia"
  | "direitos"
  | "estado"
  | "mundo"
  | "homenagens"
  | "geral";

type Regra = { tema: Tema; palavras: RegExp };

/** Minúsculas e sem acento: "Educação" vira "educacao". */
export const semAcento = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A ementa vem precedida da sigla ("pln ..."), para as formas poderem olhar o tipo do ato. */
const FORMAS: Regra[] = [
  {
    tema: "orcamento",
    palavras:
      /^pln\b|\bcredito (extraordinario|suplementar|especial)\b|\blei orcamentaria\b|\bdiretrizes orcamentarias\b|\borcamentos? (fiscal|da seguridade|de investimento)\b/,
  },
  {
    tema: "mundo",
    palavras:
      /\b(aprova|promulga) o texto d\w+ .{0,200}?\b(tratado|acordo|convencao|protocolo|ajuste|memorando)\b|\bmercosul\b/,
  },
  {
    tema: "homenagens",
    palavras:
      /\b(denomina|denominacao|da ao tunel|inscreve o nome|livro dos herois|reconhece como manifestacao da cultura|institui (o|a|no calendario nacional o) (dia|mes|semana)\b|institui o premio|calendario nacional)\b/,
  },
];

const ASSUNTOS: Regra[] = [
  {
    tema: "contas",
    palavras:
      /\b(tribut\w*|impost\w*|arrecad\w*|reforma tributaria|responsabilidade fiscal|teto de gastos|fortunas|icms|irpf|simples nacional|receita da uniao)\b/,
  },
  { tema: "trabalho", palavras: /\b(teletrabalho|escala 6x1|jornada de trabalho)\b/ },
  {
    tema: "cidades",
    palavras: /\b(moradia\w*|habitac\w*|minha casa|casa propria|aluguel|alugueis)\b/,
  },
  {
    tema: "saude",
    palavras:
      /\b(saude|sus|medic\w*|hospita(?:l|is)\w*|remedio\w*|farmac\w*|doenc\w*|cancer|epilepsia|epidemi\w*|pandemi\w*|gestante\w*|gravidez|ginecolog\w*|pediatr\w*|vacina\w*|paciente\w*|cirurg\w*|implante\w*|equoterapia|tumor\w*|enfermag\w*|anvisa|ultrassonografia|prontuario\w*|desobstruir)\b/,
  },
  {
    tema: "educacao",
    palavras:
      /\b(escola\w*|educacao|ensino|enem|universit\w*|alun[oa]s?|estudant\w*|professor\w*|creche\w*|escolar\w*|pedagog\w*|alfabetiza\w*|ldb|superdota\w*|vestibular|merenda)\b/,
  },
  {
    tema: "seguranca",
    palavras:
      /\b(crimes?|criminos\w*|criminal|penal|pena|penas|prisao|presidio\w*|penitenciar\w*|policia\w*|seguranca publica|hediondo|trafico|tribunal|tribunais|juiz\w*|juridic\w*|judiciari\w*|justica|varas?|defensoria|processo (civil|penal)|codigo (penal|civil)|maria da penha|tornozeleira|agressor\w*|drones?|armas?|armamento|prescricao)\b/,
  },
  {
    tema: "ambiente",
    palavras:
      /\b(ambient\w*|clima\w*|florest\w*|desmat\w*|animais|animal|fauna|silvestre\w*|bioeconomia|carbono|poluic\w*|residuos|reciclagem|saneamento|hidric\w*|ibama|queimada\w*|sustentab\w*|ecolog\w*|biodivers\w*|desastre\w*|eventos extremos)\b/,
  },
  {
    tema: "agro",
    palavras:
      /\b(rural|rurais|agro\w*|agricult\w*|agricola\w*|pecuari\w*|produtor\w*|cana|lavoura\w*|irrigac\w*|safra\w*|fazend\w*|fundiari\w*|defensivos|pesca|cooperativa\w*)\b/,
  },
  {
    tema: "trabalho",
    palavras:
      /\b(trabalh\w*|emprego\w*|empregad\w*|salari\w*|previdenc\w*|aposentad\w*|inss|clt|servidor\w*|sindic\w*|jornada|escala|ferias|aprendiz\w*|carreira\w*|concurso\w*|cargos?|seguro-desemprego|fgts)\b/,
  },
  {
    tema: "cidades",
    palavras:
      /\b(transporte\w*|transito|rodovia\w*|ferrovia\w*|aeroport\w*|aviacao|portos?|viaduto\w*|pontes?|semaforo\w*|pedestre\w*|veiculo\w*|motorista\w*|onibus|metro|cidades?|urban\w*|energia|eletric\w*|telefon\w*|postes?|torres?|internet|br-\d+)\b/,
  },
  {
    tema: "economia",
    palavras:
      /\b(empresa\w*|empresari\w*|microempreend\w*|mei|empreendedor\w*|comercio|consumidor\w*|bancos?|seguradora\w*|financeir\w*|financi\w*|credito|exporta\w*|importa\w*|concorrenc\w*|mercado\w*|negocios|propriedade intelectual|patente\w*|industri\w*|petroleo|combustiv\w*)\b/,
  },
  {
    tema: "contas",
    palavras:
      /\b(fiscal|fiscais|receita\w*|divida\w*|verbas?|gastos?|empenho|contingenciament\w*|tesouro|orcamento\w*|fundo constitucional|contribuic\w*|isenc\w*|renuncia\w*)\b/,
  },
  {
    tema: "direitos",
    palavras:
      /\b(filiacao|familia\w*|alimentos|guarda|alienacao parental|casamento|heranca|crianca\w*|adolescente\w*|idos[oa]s?|mulher\w*|racial|racismo|discriminac\w*|deficienc\w*|igualdade|violencia|religios\w*|biblia|pregacao|igreja\w*|vitimas?|pobreza|desigualdade|parentalidade|paternidade|maternidade|filhos)\b/,
  },
  {
    tema: "homenagens",
    palavras:
      /\b(cultura\w*|cultural|artesanato|patrimonio|esporte\w*|copa do mundo|festa\w*|museu\w*|romaria|homenagem|homenagens|data comemorativa)\b/,
  },
  {
    tema: "estado",
    palavras:
      /\b(eleic\w*|eleito\w*|eleitoral|partid\w*|candidat\w*|votos?|urnas?|mandatos?|transicao|democracia|transparencia|cidadao|administracao publica|servico publico|prefeitur\w*|federacao|distrito federal|constituicao)\b/,
  },
];

const acerta = (regras: Regra[], texto: string): Tema | null =>
  regras.find((r) => r.palavras.test(texto))?.tema ?? null;

/** Tema da pauta pelas regras acima. Sempre devolve um tema; `geral` quando nada acerta. */
export function temaDaPauta(
  p: Pick<Pauta, "sigla" | "ementa" | "apelido" | "tituloEmenta" | "texto">,
): Tema {
  const ementa = semAcento(p.ementa);
  const doTitulo = semAcento(`${p.apelido ?? ""} ${p.texto?.titulo ?? p.tituloEmenta}`);
  return (
    acerta(FORMAS, `${semAcento(p.sigla)} ${ementa}`) ??
    acerta(ASSUNTOS, doTitulo) ??
    acerta(ASSUNTOS, ementa) ??
    (/^pr[cs]$/i.test(p.sigla) ? "estado" : "geral")
  );
}

/**
 * Tema de um texto solto (título de decisão do STF, assunto de item de pauta), pelas mesmas regras de
 * ASSUNTOS da pauta, sem as FORMAS (que olham o tipo do ato legislativo). `geral` quando nada acerta.
 */
export function temaDoTexto(texto: string): Tema {
  return acerta(ASSUNTOS, semAcento(texto)) ?? "geral";
}

/** Até onde vai o começo de um texto longo, que conta em dobro em `temaPorPontos`. */
const COMECO = 140;

/**
 * Tema de um texto longo que cita vários assuntos (resumo de discurso): cada palavra das regras de ASSUNTOS conta um ponto,
 * em dobro se estiver no começo, que costuma dizer o assunto principal; vence o tema com mais pontos e, no empate, o que vem
 * antes na ordem das regras. Em `temaDoTexto` a primeira regra que acerta decide, o que serve a ementa curta, mas num resumo
 * um "Supremo Tribunal Federal" de passagem levava ao tema de justiça um discurso sobre a escala 6x1. `geral` sem nenhum ponto.
 */
export function temaPorPontos(texto: string): Tema {
  const t = semAcento(texto);
  const pontos = new Map<Tema, number>();
  for (const r of ASSUNTOS)
    for (const m of t.matchAll(new RegExp(r.palavras.source, "g")))
      pontos.set(r.tema, (pontos.get(r.tema) ?? 0) + ((m.index ?? 0) < COMECO ? 2 : 1));
  let melhor: Tema = "geral";
  let max = 0;
  for (const [tema, n] of pontos) if (n > max) [melhor, max] = [tema, n];
  return melhor;
}

/** Tema de uma decisão do Plenário do STF: o que o Jev escolheu no robô (p18) ou, sem isso, a regra sobre o título simples e o oficial. */
export const temaDaDecisao = (d: Pick<DecisaoSTF, "texto" | "tituloOficial" | "tema">): Tema =>
  d.tema ?? temaDoTexto(`${d.texto?.titulo ?? ""} ${d.tituloOficial}`);

/** Tema de um item da pauta do Plenário do STF, pelo assunto escrito na pauta; sem assunto, `geral`. */
export const temaDoItemDaPauta = (i: Pick<ItemPautaSTF, "tema">): Tema => temaDoTexto(i.tema ?? "");
