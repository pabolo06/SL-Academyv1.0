# Política de Segurança — SL Academy Platform

## Relato de Vulnerabilidades

Para relatar uma vulnerabilidade de segurança, abra uma issue privada ou
entre em contato com a equipe responsável pelo projeto. Não publique detalhes
de vulnerabilidades críticas em issues públicas antes de uma correção ser
aplicada.

---

## Monitoramento de CVEs e Dependências

### Automação

O projeto utiliza as seguintes camadas de monitoramento automático:

| Ferramenta     | Escopo             | Frequência          |
|----------------|--------------------|---------------------|
| Dependabot     | pip + npm + Actions| Semanal (segunda)   |
| Snyk           | pip + npm          | A cada push/PR      |
| `pip list --outdated` | pip       | A cada build CI     |
| `npm audit`    | npm                | A cada build CI     |
| Gitleaks       | Secrets no código  | A cada push/PR      |

### Verificação manual de dependências desatualizadas

```bash
# Backend Python
cd backend
pip list --outdated --format=columns

# Frontend Node.js
cd frontend
npm outdated
npm audit
```

---

## Dependências Críticas: playwright e rebrowser_playwright

### Contexto

`scrapling==0.2.9` (listado em `backend/requirements.txt`) traz como
dependências transitivas:

- **`playwright`** — automação de browsers via Chromium/Firefox/WebKit
- **`rebrowser_playwright`** — fork do Playwright com patches anti-detecção

Essas duas bibliotecas compartilham motor de automação de browser e devem
**sempre ser atualizadas em conjunto**, pois:

1. Vulnerabilidades em engines de browser (Chromium, Firefox) geralmente
   afetam ambos ao mesmo tempo.
2. `rebrowser_playwright` aplica patches sobre a árvore do `playwright` —
   versões incompatíveis podem causar falhas silenciosas ou quebrar a
   detecção de anti-bot.
3. CVEs de `playwright` raramente são backportados; a correção é sempre
   via upgrade de versão.

### Procedimento de atualização (playwright + rebrowser_playwright)

1. **Verificar CVEs abertos**
   - <https://github.com/advisories?query=playwright>
   - <https://github.com/microsoft/playwright/security/advisories>
   - <https://osv.dev/> (buscar "playwright")

2. **Identificar a versão atual**
   ```bash
   cd backend
   pip show playwright rebrowser_playwright scrapling
   ```

3. **Atualizar scrapling** (gerencia as versões de playwright como deps)
   ```bash
   pip install --upgrade scrapling
   pip show playwright rebrowser_playwright  # confirmar versões atualizadas
   ```

4. **Atualizar individualmente se necessário** (CVE crítico antes de
   scrapling ter nova versão)
   ```bash
   pip install --upgrade playwright rebrowser_playwright
   # Atenção: versões incompatíveis com scrapling podem causar erros de runtime
   pip install --upgrade scrapling  # alinhar scrapling logo em seguida
   ```

5. **Testar após atualização**
   ```bash
   pytest backend/tests/ -x -q
   ```

6. **Atualizar `requirements.txt`** com as novas versões pinadas e abrir PR.

### Monitoramento manual periódico

Execute mensalmente (ou após alertas do Dependabot/Snyk):

```bash
cd backend

# Ver tudo que está desatualizado
pip list --outdated --format=columns

# Filtrar playwright, scrapling e rebrowser
pip list --outdated --format=columns | grep -iE "playwright|scrapling|rebrowser"
```

### Grupo Dependabot

O arquivo `.github/dependabot.yml` agrupa `scrapling`, `playwright` e
`rebrowser-playwright` no grupo `scrapling-and-playwright`, gerando um
único PR com todas as atualizações relacionadas para facilitar a revisão.

---

## Upgrade de pip e setuptools

### Por que é importante

Versões antigas do `pip` e `setuptools` empacotam cópias "vendorizadas"
das bibliotecas `pyparsing`, `distro` e `pkg_resources`. Essas cópias
internas podem conter versões vulneráveis mesmo quando as versões
instaladas no ambiente estão atualizadas.

### Onde o upgrade é aplicado

| Local                                   | Comando                                      |
|-----------------------------------------|----------------------------------------------|
| `Dockerfile`                            | `RUN pip install --upgrade pip setuptools`   |
| `.github/workflows/ci.yml`              | `python -m pip install --upgrade pip setuptools` |
| `.github/workflows/security-scan.yml`  | `python -m pip install --upgrade pip setuptools` |

O upgrade ocorre **antes** de `pip install -r requirements.txt` em todos
os ambientes de build, garantindo que as cópias vendorizadas sejam
substituídas pelas versões mais recentes.

### Verificação

```bash
pip --version        # deve ser >= 24.x
pip show setuptools  # deve ser >= 75.x
```

---

## Referências

- [pip Security](https://pip.pypa.io/en/stable/reference/build-system/pyproject-toml/#security)
- [Playwright Security Advisories](https://github.com/microsoft/playwright/security/advisories)
- [OSV — Open Source Vulnerabilities](https://osv.dev/)
- [OWASP Dependency-Check](https://owasp.org/www-project-dependency-check/)
- [Snyk Python](https://snyk.io/product/open-source-security-management/)
