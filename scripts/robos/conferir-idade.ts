// Confere a idade dos arquivos do ramo "dados" e se alguma fonte segue fora do ar (inclusive as do território). Sai com erro
// (código 1) quando algo passa do limite, para o GitHub avisar o dono pelo próprio aviso de execução que falhou. Não escreve
// nada nem manda e-mail.
// Uso: node scripts/robos/conferir-idade.ts --dados <pasta com o ramo dados>
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { conferirIdade, MAX_DIAS_TERRITORIO_FORA, REGRAS_DE_IDADE } from "../../src/lib/brasilia/idade-dos-dados.ts";

const i = process.argv.indexOf("--dados");
const pasta = i >= 0 ? process.argv[i + 1] : undefined;
if (!pasta) { console.error("uso: node scripts/robos/conferir-idade.ts --dados <pasta do ramo dados>"); process.exit(2); }

const lerJson = (arq: string): Record<string, unknown> | null => {
  try { return existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : null; } catch { return null; }
};

const arquivos = Object.fromEntries(REGRAS_DE_IDADE.map((r) => [r.arquivo, lerJson(join(resolve(pasta), r.arquivo))]));
const problemas = conferirIdade(arquivos, Date.now());

if (!problemas.length) console.log(`Tudo dentro do limite (${REGRAS_DE_IDADE.length} arquivos e as fontes de semana.json; território sem fonte fora há mais de ${MAX_DIAS_TERRITORIO_FORA} dias e com a arrecadação em dia).`);
else {
  for (const p of problemas) console.error(`PROBLEMA: ${p}`);
  process.exitCode = 1;
}
