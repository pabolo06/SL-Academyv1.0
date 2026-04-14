@echo off
REM ============================================================================
REM Oslo Localhost Runner - Executa Backend + Frontend simultaneamente
REM ============================================================================

setlocal enabledelayedexpansion

cd /d "%~dp0"
set PROJECT_ROOT=%cd%
set BACKEND_DIR=%PROJECT_ROOT%\backend
set FRONTEND_DIR=%PROJECT_ROOT%\frontend

cls
echo.
echo ============================================================================
echo   Oslo Platform - Localhost Runner
echo ============================================================================
echo.

REM ── Backend Setup ──────────────────────────────────────────────────────────
echo [1/4] Configurando Backend (FastAPI)...
echo.

cd /d "%BACKEND_DIR%"

REM Verificar/criar virtual environment
if not exist ".venv" (
    echo    Criando virtual environment...
    python -m venv .venv
)

REM Ativar virtual environment
call .venv\Scripts\activate.bat
echo    ✓ Virtual environment ativado

REM Instalar dependências
if not exist ".dependencies-installed" (
    echo    Instalando dependências Python...
    pip install -r requirements.txt > nul 2>&1
    type nul > .dependencies-installed
    echo    ✓ Dependências instaladas
) else (
    echo    ✓ Dependências já instaladas
)

REM ── Frontend Setup ──────────────────────────────────────────────────────────
echo.
echo [2/4] Configurando Frontend (Next.js)...
echo.

cd /d "%FRONTEND_DIR%"

REM Verificar Node.js
where node > nul 2>&1
if errorlevel 1 (
    echo    ✗ Node.js não encontrado. Por favor, instale Node.js 20.x
    pause
    exit /b 1
)

for /f "tokens=*" %%i in ('node -v') do set NODE_VERSION=%%i
echo    ✓ Node.js %NODE_VERSION% encontrado

REM Instalar dependências
if not exist "node_modules" (
    echo    Instalando dependências Node...
    call npm install > nul 2>&1
    echo    ✓ Dependências instaladas
) else (
    echo    ✓ Dependências já instaladas
)

REM ── Display Info ───────────────────────────────────────────────────────────
echo.
echo ============================================================================
echo [3/4] Iniciando servidores...
echo ============================================================================
echo.
echo Backend (FastAPI):
echo    URL: http://localhost:8000
echo    Docs: http://localhost:8000/docs
echo.
echo Frontend (Next.js):
echo    URL: http://localhost:3000
echo.
echo Para parar os servidores, feche este terminal ou pressione Ctrl+C
echo ============================================================================
echo.

REM ── Start Backend ──────────────────────────────────────────────────────────
cd /d "%BACKEND_DIR%"
call .venv\Scripts\activate.bat

echo [4/4] Backend iniciando...
start "Oslo Backend (FastAPI)" cmd /k python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload

REM Esperar um pouco para o backend iniciar
timeout /t 3 /nobreak > nul

REM ── Start Frontend ──────────────────────────────────────────────────────────
cd /d "%FRONTEND_DIR%"

echo Frontend iniciando...
start "Oslo Frontend (Next.js)" cmd /k npm run dev

echo.
echo ============================================================================
echo   ✓ TUDO PRONTO! Acesse http://localhost:3000
echo ============================================================================
echo.
pause
