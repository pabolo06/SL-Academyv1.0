# 🚀 Rodando Oslo Localmente

## Opção 1: Windows (Recomendado)

Simplesmente **clique duas vezes** em:
```
run-localhost.bat
```

Isso vai:
1. ✓ Configurar o backend (FastAPI)
2. ✓ Configurar o frontend (Next.js)
3. ✓ Rodar ambos automaticamente

## Opção 2: Linux/Mac (Terminal)

```bash
chmod +x run-localhost.sh
./run-localhost.sh
```

## ✅ Verifying Everything Works

Assim que os servidores estiverem rodando, acesse:

- **Frontend:** http://localhost:3000
- **Backend API Docs:** http://localhost:8000/docs
- **Backend Health:** http://localhost:8000/health

## 📋 O que está rodando

| Serviço | Porta | URL |
|---------|-------|-----|
| **Frontend (Next.js)** | 3000 | http://localhost:3000 |
| **Backend (FastAPI)** | 8000 | http://localhost:8000 |
| **Banco de Dados** | - | Supabase Cloud |

## 🔧 Configuração Automática

Os scripts já fazem tudo automaticamente:

### Backend
- ✓ Ativa virtualenv Python
- ✓ Instala dependências (requirements.txt)
- ✓ Roda uvicorn em reload mode (hot reload)
- ✓ Conecta ao Supabase (credentials no .env)

### Frontend
- ✓ Verifica Node.js 20.x
- ✓ Instala dependências (npm)
- ✓ Roda Next.js em dev mode
- ✓ Conecta ao backend em localhost:8000

## 📁 Variáveis de Ambiente

Os seguintes arquivos já têm as credenciais do Supabase:

- `backend/.env` — API keys do Supabase
- `frontend/.env.local` — Chaves anon do Supabase

**⚠️ IMPORTANTE:** Nunca commita `.env` ou `.env.local` com credenciais reais!

## 🐛 Troubleshooting

### Backend não inicia
```bash
# Verifique se Python 3.9+ está instalado
python --version

# Tente instalar manualmente
cd backend
python -m venv .venv
source .venv/bin/activate  # ou .venv\Scripts\activate no Windows
pip install -r requirements.txt
python -m uvicorn main:app --reload
```

### Frontend não inicia
```bash
# Verifique se Node.js 20.x está instalado
node -v

# Tente instalar manualmente
cd frontend
npm install
npm run dev
```

### Porta 3000 ou 8000 já está em uso
```bash
# Windows - encontrar processo na porta
netstat -ano | findstr :3000

# Linux/Mac - encontrar processo na porta
lsof -i :3000

# Matar processo
# Windows: taskkill /PID <PID> /F
# Linux/Mac: kill -9 <PID>
```

### Erro de conexão com Supabase
- Verifique se as credenciais em `.env` estão corretas
- Verifique a conexão com a internet
- Verifique se o Supabase está online (supabase.com)

## 📚 Estrutura do Projeto

```
oslo/
├── backend/              # FastAPI
│   ├── main.py
│   ├── api/
│   ├── models/
│   ├── services/
│   └── requirements.txt
├── frontend/             # Next.js
│   ├── app/
│   ├── components/
│   ├── lib/
│   └── package.json
├── supabase/            # Configurações do banco
└── run-localhost.bat    # Script para rodar tudo (Windows)
└── run-localhost.sh     # Script para rodar tudo (Linux/Mac)
```

## 🔗 Dokumentação Completa

- [Backend README](backend/README.md)
- [Frontend README](frontend/README.md)
- [Supabase Docs](https://supabase.com/docs)

## ⏹️ Parar os Servidores

**Windows:** Feche as janelas dos comandos ou pressione Ctrl+C

**Linux/Mac:** Pressione Ctrl+C no terminal

---

**Pronto para desenvolver! 🎉**
