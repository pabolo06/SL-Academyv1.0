/**
 * Guarda de NODE_ENV do build de produção.
 *
 * Com NODE_ENV diferente de 'production', o next build carrega o runtime dev do
 * React ao lado do prod e o prerender quebra com
 * "Cannot read properties of null (reading 'useContext')".
 * Ver docs/features/bug-build-de-producao-do-frontend-estoura-usecon/DIAGNOSIS.md.
 */
import {
  VALID_BUILD_NODE_ENV,
  assertProductionBuildEnv,
  readNodeEnvFromEnvFile,
} from '../../scripts/check-build-env.mjs';

describe('assertProductionBuildEnv', () => {
  it('aceita somente production como NODE_ENV de build', () => {
    expect(VALID_BUILD_NODE_ENV).toBe('production');
  });

  it('bloqueia NODE_ENV=development, a causa do bug', () => {
    expect(() => assertProductionBuildEnv({ NODE_ENV: 'development' })).toThrow(/NODE_ENV/);
  });

  it('bloqueia outros valores não-production', () => {
    expect(() => assertProductionBuildEnv({ NODE_ENV: 'test' })).toThrow(/NODE_ENV/);
  });

  it('aceita NODE_ENV=production', () => {
    expect(() => assertProductionBuildEnv({ NODE_ENV: 'production' })).not.toThrow();
  });

  it('aceita NODE_ENV ausente ou vazio', () => {
    expect(() => assertProductionBuildEnv({})).not.toThrow();
    expect(() => assertProductionBuildEnv({ NODE_ENV: '' })).not.toThrow();
  });

  it('a mensagem cita só o NODE_ENV e o valor dele', () => {
    expect(() =>
      assertProductionBuildEnv({ NODE_ENV: 'development', SECRET_KEY: 'nao-vazar' })
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining('nao-vazar') }));
  });
});

describe('readNodeEnvFromEnvFile', () => {
  it('extrai NODE_ENV ignorando comentários, aspas e as demais chaves', () => {
    const content = [
      '# NODE_ENV=production',
      'NEXT_PUBLIC_API_URL=http://localhost:3000',
      'NODE_ENV="development"',
      'SUPABASE_KEY=segredo',
    ].join('\n');
    expect(readNodeEnvFromEnvFile(content)).toBe('development');
  });

  it('retorna undefined quando a chave não existe', () => {
    expect(readNodeEnvFromEnvFile('NEXT_PUBLIC_API_URL=x\n')).toBeUndefined();
  });

  it('considera a última ocorrência, como o carregador do Next', () => {
    expect(readNodeEnvFromEnvFile('NODE_ENV=development\nNODE_ENV=production\n')).toBe('production');
  });
});
