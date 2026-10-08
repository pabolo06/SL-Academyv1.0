/**
 * Guarda de NODE_ENV para o build de produção (roda como `prebuild`).
 *
 * Com NODE_ENV diferente de 'production', o next build carrega o runtime dev do
 * React junto com o prod e o prerender quebra com
 * "Cannot read properties of null (reading 'useContext')" — um erro que não cita
 * NODE_ENV. Esta guarda aborta antes, com a causa explícita.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VALID_BUILD_NODE_ENV = 'production';

/** Lança Error se env.NODE_ENV estiver definido e for diferente de 'production'. */
export function assertProductionBuildEnv(env) {
  const value = env.NODE_ENV;
  if (value === undefined || value === '' || value === VALID_BUILD_NODE_ENV) return;
  throw new Error(
    `NODE_ENV="${value}" impede o build de produção (o Next exige "${VALID_BUILD_NODE_ENV}" ou ` +
      'nenhum valor). Remova a chave NODE_ENV de frontend/.env.local e do ambiente do shell/CI.'
  );
}

/**
 * Extrai NODE_ENV do conteúdo de um arquivo .env sem expor as demais chaves.
 * Vale a última ocorrência, como no carregador de .env do Next.
 */
export function readNodeEnvFromEnvFile(content) {
  let found;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^export\s+/, '');
    if (!line.startsWith('NODE_ENV=')) continue;
    let value = line.slice('NODE_ENV='.length).trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
    } else {
      value = value.replace(/\s+#.*$/, '');
    }
    found = value;
  }
  return found;
}

// Only when executed as a script (`node scripts/check-build-env.mjs`), never on import.
if (process.argv[1] && /check-build-env\.mjs$/.test(process.argv[1])) {
  try {
    assertProductionBuildEnv(process.env);
    // The Next loads .env.local inside `next build`, so it is not in process.env yet.
    const envLocal = join(process.cwd(), '.env.local');
    if (existsSync(envLocal)) {
      assertProductionBuildEnv({ NODE_ENV: readNodeEnvFromEnvFile(readFileSync(envLocal, 'utf8')) });
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
