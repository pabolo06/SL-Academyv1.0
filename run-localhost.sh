#!/bin/bash

# ============================================================================
# Oslo Localhost Runner - Executa Backend + Frontend simultaneamente
# ============================================================================

set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$PROJECT_ROOT/backend"
FRONTEND_DIR="$PROJECT_ROOT/frontend"

# Cores para output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}════════════════════════════════════════════════════════${NC}"
echo -e "${BLUE}  Oslo Platform - Localhost Runner${NC}"
echo -e "${BLUE}════════════════════════════════════════════════════════${NC}"
echo ""

# ── Backend Setup ──────────────────────────────────────────────────────────
echo -e "${YELLOW}[1/4] Configurando Backend (FastAPI)...${NC}"

cd "$BACKEND_DIR"

# Detectar executável do Python
if command -v python3 &> /dev/null; then
    PYTHON_CMD="python3"
elif command -v python &> /dev/null; then
    PYTHON_CMD="python"
else
    echo -e "${RED}   ✗ Python não encontrado. Por favor, instale Python 3.9+${NC}"
    exit 1
fi

# Ativar virtual environment
if [ ! -d ".venv" ]; then
    echo -e "${YELLOW}   Criando virtual environment...${NC}"
    $PYTHON_CMD -m venv .venv
fi

# Detectar SO para ativar venv corretamente
if [[ "$OSTYPE" == "msys" || "$OSTYPE" == "win32" ]]; then
    source .venv/Scripts/activate
else
    source .venv/bin/activate
fi

echo -e "${GREEN}   ✓ Virtual environment ativado${NC}"

# Instalar dependências
if [ ! -f ".dependencies-installed" ]; then
    echo -e "${YELLOW}   Instalando dependências Python...${NC}"
    export PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1
    pip install -r requirements.txt --quiet
    touch .dependencies-installed
    echo -e "${GREEN}   ✓ Dependências instaladas${NC}"
else
    echo -e "${GREEN}   ✓ Dependências já instaladas${NC}"
fi

# ── Frontend Setup ──────────────────────────────────────────────────────────
echo ""
echo -e "${YELLOW}[2/4] Configurando Frontend (Next.js)...${NC}"

cd "$FRONTEND_DIR"

# Verificar Node.js
if ! command -v node &> /dev/null; then
    echo -e "${RED}   ✗ Node.js não encontrado. Por favor, instale Node.js 20.x${NC}"
    exit 1
fi

echo -e "${GREEN}   ✓ Node.js $(node -v) encontrado${NC}"

# Instalar dependências
if [ ! -d "node_modules" ]; then
    echo -e "${YELLOW}   Instalando dependências Node...${NC}"
    npm install --quiet
    echo -e "${GREEN}   ✓ Dependências instaladas${NC}"
else
    echo -e "${GREEN}   ✓ Dependências já instaladas${NC}"
fi

# ── Display Ports ───────────────────────────────────────────────────────────
echo ""
echo -e "${BLUE}════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}[3/4] Iniciando servidores...${NC}"
echo -e "${BLUE}════════════════════════════════════════════════════════${NC}"
echo ""
echo -e "${YELLOW}Backend (FastAPI):${NC}"
echo -e "   URL: ${GREEN}http://localhost:8000${NC}"
echo -e "   Docs: ${GREEN}http://localhost:8000/docs${NC}"
echo ""
echo -e "${YELLOW}Frontend (Next.js):${NC}"
echo -e "   URL: ${GREEN}http://localhost:3000${NC}"
echo ""
echo -e "${YELLOW}Para parar os servidores, pressione Ctrl+C${NC}"
echo -e "${BLUE}════════════════════════════════════════════════════════${NC}"
echo ""

# ── Start Backend ──────────────────────────────────────────────────────────
cd "$BACKEND_DIR"

# Ativar venv novamente (caso de novo terminal)
if [[ "$OSTYPE" == "msys" || "$OSTYPE" == "win32" ]]; then
    source .venv/Scripts/activate
else
    source .venv/bin/activate
fi

# Rodar backend em background
echo -e "${YELLOW}[4/4] Backend iniciando...${NC}"
python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!
echo -e "${GREEN}   ✓ Backend PID: $BACKEND_PID${NC}"

# Dar tempo para o backend iniciar
sleep 3

# ── Start Frontend ──────────────────────────────────────────────────────────
cd "$FRONTEND_DIR"

echo -e "${YELLOW}Frontend iniciando...${NC}"
npm run dev &
FRONTEND_PID=$!
echo -e "${GREEN}   ✓ Frontend PID: $FRONTEND_PID${NC}"

echo ""
echo -e "${GREEN}════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  ✓ TUDO PRONTO! Acesse http://localhost:3000${NC}"
echo -e "${GREEN}════════════════════════════════════════════════════════${NC}"
echo ""

# ── Cleanup on Exit ────────────────────────────────────────────────────────
trap "echo ''; echo -e '${YELLOW}Encerrando servidores...${NC}'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit 0" SIGINT SIGTERM

# Manter os processos rodando
wait
