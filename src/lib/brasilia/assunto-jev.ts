/**
 * O assunto de um discurso pelo Jev (TypeSafe), para o robô dos discursos (p17). Toda a redação das perguntas fica aqui; o
 * Jev dá os juízos e o código decide. Uma consulta por discurso, com o resumo oficial inteiro e as palavras-chave oficiais
 * sem as de rito (`palavrasDoAssunto`):
 *  - choice `assunto`: qual dos 14 temas do site (todos menos "geral") é o assunto principal;
 *  - noul `tem_assunto`: o resumo diz de que o discurso trata? (o choice sempre escolhe uma opção, mesmo quando nada serve).
 * Decisão (`temasDaResposta`): `tem_assunto` abaixo de `LIMITE_TEM_ASSUNTO` → sem tema ("Outros assuntos"); senão, a opção de
 * maior probabilidade. Resposta fora do formato → null, e o robô fica com a regra (`temasDoDiscurso`).
 *
 * Medido em 04/12/2026 em 116 discursos que não serviram para escrever as perguntas (81 da Câmara, 35 do Senado): onde a regra
 * e o Jev discordaram (41), o Jev acertou 28 que a regra errava (ajuste fiscal, crédito do Orçamento, sessão de homenagem,
 * "Partido dos Trabalhadores" que a regra lia como trabalho) e a regra acertou 1; os outros 12 empataram ou os dois erraram.
 * Em resumos só de rito, "registrou o voto" e "orientou a bancada a votar sim" deram 0,08 e 0,04 em `tem_assunto` (sem tema).
 * ~1.600 tokens por discurso (cerca de US$ 0,00007). Só mude a redação depois de testar de novo na API real com discursos que
 * não serviram para o ajuste.
 *
 * Módulo puro, sem rede: o robô importa direto (Node lê o .ts) e o Vitest testa.
 */
import { palavrasDoAssunto } from "./coleta-discursos.ts";
import type { Tema } from "./tema.ts";

export const URL_JEV = "https://api.typesafe.ai/v1/systemone";
/** Fixo: o apelido do modelo muda e mexe nos limites. */
export const MODELO_JEV = "jev-1.14.0";
/**
 * O discurso só ganha tema quando o Jev está seguro de que o resumo diz o assunto. Abaixo disso, inclusive na faixa de dúvida
 * (0,3 a 0,7: "pela ordem, registro de presença" deu 0,43), fica sem tema: tema errado na página do assunto custa mais que um
 * discurso em "Outros assuntos".
 */
export const LIMITE_TEM_ASSUNTO = 0.7;

/** O nome da opção vai para o Jev (por isso descreve o tema); o código lê o tema do site. */
const OPCOES: Record<string, { tema: Exclude<Tema, "geral">; criterio: string }> = {
  impostos_e_contas_publicas: { tema: "contas", criterio: "Impostos, arrecadação, gasto público, dívida, ajuste fiscal, juros e regras para as contas do governo." },
  orcamento_da_uniao: { tema: "orcamento", criterio: "O Orçamento da União: lei orçamentária, crédito suplementar, emendas ao orçamento e a votação deles no Congresso." },
  saude: { tema: "saude", criterio: "Saúde: SUS, hospitais, remédios, doenças, médicos, vacinas e atendimento a pacientes." },
  educacao: { tema: "educacao", criterio: "Educação: escolas, universidades, professores, alunos, ensino e Enem." },
  seguranca_e_justica: { tema: "seguranca", criterio: "Crime, polícia, presídios, armas, facções e crime organizado, leis penais, tribunais, juízes e decisões da Justiça e do STF." },
  trabalho_e_aposentadoria: { tema: "trabalho", criterio: "Trabalho e aposentadoria: emprego, salários, jornada e escala 6x1, direitos trabalhistas, INSS, previdência, servidores públicos e sindicatos." },
  meio_ambiente: { tema: "ambiente", criterio: "Meio ambiente: florestas, desmatamento, clima, poluição, animais, saneamento e desastres naturais." },
  campo_e_agricultura: { tema: "agro", criterio: "Campo e agricultura: produtores rurais, agronegócio, safra, pesca, terras e reforma agrária." },
  cidades_moradia_e_transporte: { tema: "cidades", criterio: "Cidades, moradia e transporte: habitação, obras urbanas, estradas, trânsito, transporte público, energia e internet." },
  empresas_e_consumo: { tema: "economia", criterio: "Empresas e consumo: comércio, indústria, bancos, crédito, consumidor, preços, combustíveis, exportação e importação." },
  familia_e_direitos: { tema: "direitos", criterio: "Família e direitos: crianças, mulheres, idosos, pessoas com deficiência, igualdade racial, violência contra a mulher, liberdade religiosa e pobreza." },
  eleicoes_e_governo: { tema: "estado", criterio: "Eleições e governo: partidos, eleições, mandatos, a disputa entre governo e oposição, o funcionamento do Congresso e da administração pública, corrupção." },
  relacoes_com_outros_paises: { tema: "mundo", criterio: "Relações com outros países: política externa, guerras e conflitos no exterior, acordos internacionais e o governo de outros países." },
  cultura_e_homenagens: { tema: "homenagens", criterio: "Cultura e homenagens: homenagem a uma pessoa, cidade ou entidade, datas comemorativas, cultura, esporte e religião como celebração." },
};

const PERGUNTA_ASSUNTO = {
  type: "choice",
  instructions: "Qual é o assunto principal do discurso descrito em `resumo`?",
  criteria: Object.fromEntries(Object.entries(OPCOES).map(([nome, { criterio }]) => [nome, criterio])),
} as const;

const PERGUNTA_TEM_ASSUNTO = {
  type: "noul",
  instructions: "O `resumo` diz de que assunto o discurso trata?",
  criteria: {
    true: "O resumo diz o assunto: uma lei, um projeto, um problema público, uma política do governo ou quem está sendo homenageado.",
    false: "O resumo só diz que o parlamentar falou, orientou a bancada ou elogiou e criticou alguém, sem dizer sobre o quê.",
  },
} as const;

/** O corpo da consulta. As palavras-chave repetidas saem; sem nenhuma, o campo nem vai. */
export function pedidoDoAssunto(resumo: string, palavrasChave: string) {
  const chaves = [...new Set(palavrasDoAssunto(palavrasChave))];
  return {
    model: MODELO_JEV,
    state: chaves.length ? { resumo, palavras_chave: chaves.join(", ") } : { resumo },
    questions: { assunto: PERGUNTA_ASSUNTO, tem_assunto: PERGUNTA_TEM_ASSUNTO },
  };
}

/**
 * Decisões do Plenário do STF (p18): as mesmas opções e a mesma leitura da resposta (`temasDaResposta`), com o estado da
 * decisão no lugar do resumo do discurso. No Supremo todo caso passa pela Justiça, então ser julgado ali não decide o tema:
 * "segurança e justiça" fica com crime e segurança, e o funcionamento da Justiça e dos órgãos públicos vai para governo.
 */
const CRITERIO_NO_STF: Partial<Record<string, string>> = {
  seguranca_e_justica: "Crime e segurança: polícia, presídios, armas, crime organizado, crimes, penas e processo penal.",
  eleicoes_e_governo: "Eleições e governo: partidos, eleições, mandatos, improbidade e corrupção, as regras de órgãos e cargos públicos, de assembleias e câmaras municipais e o funcionamento da Justiça.",
};

const PERGUNTA_ASSUNTO_STF = {
  type: "choice",
  instructions: "Qual é o assunto do caso julgado pelo Supremo descrito em `decisao`?",
  criteria: Object.fromEntries(Object.entries(OPCOES).map(([nome, { criterio }]) => [nome, CRITERIO_NO_STF[nome] ?? criterio])),
} as const;

const PERGUNTA_TEM_ASSUNTO_STF = {
  type: "noul",
  instructions: "A `decisao` diz o que estava em disputa no caso julgado?",
  criteria: {
    true: "Diz o que estava em disputa: um imposto, uma cobrança, uma lei, um crime, um direito ou uma regra de governo.",
    false: "Só diz que o Supremo julgou, decidiu ou formou maioria, sem dizer sobre o quê.",
  },
} as const;

/** O corpo da consulta de uma decisão do STF: título simples e abertura (quando há) e o título da notícia oficial. */
export function pedidoDaDecisao(d: { tituloOficial: string; texto: { titulo: string; abertura: string } | null }) {
  const decisao = [d.texto?.titulo, d.texto?.abertura].map((s) => s?.trim()).filter(Boolean).join(". ");
  return {
    model: MODELO_JEV,
    state: decisao ? { decisao, titulo_da_noticia: d.tituloOficial } : { decisao: d.tituloOficial },
    questions: { assunto: PERGUNTA_ASSUNTO_STF, tem_assunto: PERGUNTA_TEM_ASSUNTO_STF },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const objeto =(v: unknown): Record<string, any> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const nota = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);

/** O tema da resposta do Jev: [] quando o resumo não diz o assunto, [tema] no resto, null se a resposta não está no formato. */
export function temasDaResposta(corpo: unknown): Tema[] | null {
  const respostas = objeto(objeto(corpo)?.["answers"]);
  const tem = nota(objeto(respostas?.["tem_assunto"])?.["noul"]);
  const escolha: unknown = objeto(respostas?.["assunto"])?.["choice"];
  if (tem == null || typeof escolha !== "string" || !Object.hasOwn(OPCOES, escolha)) return null;
  return tem < LIMITE_TEM_ASSUNTO ? [] : [OPCOES[escolha]!.tema];
}
