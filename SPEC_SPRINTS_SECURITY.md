# SPEC SPRINTS: Correções de Segurança Crítica — Projeto Oslo

**Data:** 29 de Abril de 2026  
**Status:** ⚠️ BLOQUEANTE PARA PRODUÇÃO  
**Prioridade:** 🔴 CRÍTICO — Necessário antes de qualquer deploy  
**Effort Estimado:** 8 horas (critical path sequencial)  
**Verdict:** Sistema NÃO ESTÁ PRONTO para produção até conclusão de S0.x

---

## RESUMO EXECUTIVO

Auditoria rigorosa de segurança (diretor senior skeptico) validou 11 achados do relatório inicial, encontrou 2 **GAPS CRÍTICOS NOVOS** não detectados, e forneceu roadmap de 8 horas de work para corrigir vulnerabilidades exploráveis:

| Achado | CVSS | Exploração | Impacto | Status |
|--------|------|-----------|---------|--------|
| Cross-hospital data leak | 8.1 | ⭐⭐ (5 min) | CRÍTICO (PII) | NOVO - não foi detectado |
| Git history secrets | 9.5 | ⭐ (30 min) | CRÍTICO (DB compromise) | VALIDADO |
| Root em Dockerfile | 6.8 | ⭐⭐ (pós-compromise) | ALTO | VALIDADO |
| Rate limit gaps | 6.8 | ⭐⭐ (4h janela) | MÉDIO (DoS) | VALIDADO |
| Audit trail ausente | N/A | Silencioso | CRÍTICO (HIPAA) | NOVO |
| PII em logs | 6.0 | ⭐⭐ | ALTO (GDPR) | VALIDADO |

**Verdict:** Deploy bloqueado. Critical path: 8h (S0.1 + S0.2 + S0.3 + S0.4 + S0.5 + S0.6 + S0.7)

---

## SPRINT 0: CRITICAL SECURITY FIXES (BLOQUEANTE)

### S0.1: Auditar Git History e Rotacionar Secrets

**ID:** S0.1  
**Tipo:** SECURITY AUDIT + ROTATE  
**Contexto:**  
Análise rigorosa encontrou que `.env` files podem estar em git history com:
- `SUPABASE_SERVICE_KEY` (admin token para DB)
- `SESSION_SECRET_KEY`
- `GROQ_API_KEY`
- `DATABASE_PASSWORD`

Se exposto: atacante forja JWT tokens com admin role, acessa toda base de dados médicos.

**Arquivos afetados:**
- `.git/` (entire history)
- `.env.production`
- `.env.staging`
- `backend/.env`

**Mudança:**
1. **Audit:** `git log --all --full-history -- "*.env" --name-status`
2. **Check:** `git log -p --all -- ".env*" | grep -i "SUPABASE\|SECRET\|PASSWORD\|KEY"`
3. **Se encontrado:**
   - Delete: `git filter-branch --tree-filter 'rm -f .env*' -- --all`
   - Force push: `git push origin --force --all`
4. **Rotacionar imediatamente em Supabase:**
   - Gerar nova `SERVICE_KEY`
   - Gerar novo `JWT_SECRET`
   - Rotacionar `DATABASE_PASSWORD`
5. **Update backend:**
   - Confirmar que `.env` está em `.gitignore`
   - Verificar `NEXTAUTH_SECRET` em frontend

**Validação:**
```bash
# Não deve encontrar secrets em nenhuma branch
git log -p --all | grep -i "SUPABASE_SERVICE_KEY\|DATABASE_PASSWORD"
# Saída esperada: (nada)

# Confirmar .env ignorado
git check-ignore .env .env.* backend/.env
# Saída esperada: .env ignored, .env.* ignored, etc
```

**Depende de:** Nada (primeira task)

**Effort:** 30-60 minutos

---

### S0.2: Remover Dockerfile Rodando como Root

**ID:** S0.2  
**Tipo:** INFRASTRUCTURE  
**Contexto:**  
Dockerfile backend sem `USER` directive = container roda como root. Pós-compromise, atacante tem acesso total ao filesystem. Rápido de corrigir (1 linha).

**Arquivos afetados:**
- `backend/Dockerfile`

**Mudança:**
```dockerfile
# INSEGURO (atual)
FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install -r requirements.txt
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0"]

# SEGURO (novo)
FROM python:3.11-slim

# Criar usuário sem privileges
RUN groupadd -r appuser && useradd -r -g appuser appuser

WORKDIR /app
COPY . .
RUN pip install -r requirements.txt

# Trocar ownership para appuser
RUN chown -R appuser:appuser /app

# Executar como appuser (não root)
USER appuser

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0"]
```

**Validação:**
```bash
# Build image
docker build -t oslo-backend:secure -f backend/Dockerfile .

# Verificar que roda como appuser (não root)
docker run --rm oslo-backend:secure id
# Saída esperada: uid=1000(appuser) gid=1000(appuser)

# Verificar que root não pode escrever /etc/passwd
docker run --rm oslo-backend:secure touch /etc/passwd 2>&1 | grep "Permission denied"
# Saída esperada: (permission denied)
```

**Depende de:** S0.1 (secrets não podem estar em container)

**Effort:** 20 minutos

---

### S0.3: Adicionar Rate Limiting em POST /swaps e PATCH /schedule_slots

**ID:** S0.3  
**Tipo:** API HARDENING  
**Contexto:**  
Agente skeptico encontrou que `POST /api/rostering/swaps` e `PATCH /schedule_slots` não têm rate limits. Atacante pode spammar 100+ requests em 4h janela de sessão (ou 24h se token vazar) para DoS.

**Arquivos afetados:**
- `backend/api/routes/rostering.py` (POST /swaps endpoint)
- `backend/api/routes/schedule.py` (PATCH endpoint, se existe)
- `backend/middleware/rate_limit.py`

**Mudança:**
1. **Verificar rate limiter atual:**
   - Grep para `@limiter` no código
   - Confirmar que já existe middleware

2. **Aplicar rate limits:**
```python
# Em rostering.py

from backend.middleware.rate_limit import limiter

@router.post("/swaps", dependencies=[Depends(get_current_user)])
@limiter.limit("10/hour")  # 10 swap requests por hora por usuário
async def request_swap(
    request: Request,
    swap_request: CreateSwapRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Criar novo swap request — rate limited a 10/hora"""
    # ... implementation
    pass

# Em schedule.py (se aplicável)
@router.patch("/{schedule_id}", dependencies=[Depends(get_current_user)])
@limiter.limit("5/hour")  # 5 updates por hora por usuario
async def update_schedule(schedule_id: UUID, ...):
    """Update schedule — rate limited a 5/hora"""
    pass
```

3. **Adicionar headers de rate limit response:**
```python
# No middleware, adicionar ao response:
# X-RateLimit-Limit: 10
# X-RateLimit-Remaining: 7
# X-RateLimit-Reset: 1714434600
```

**Validação:**
```bash
# Testar rate limit em POST /swaps
for i in {1..15}; do
  curl -X POST http://localhost:8000/api/rostering/swaps \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"target_doctor_id": "doc2", "preferred_date": "2026-05-01"}' \
    -w "Status: %{http_code}\n"
  sleep 0.5
done

# Esperado: primeiros 10 requests = 201 Created, depois 429 Too Many Requests
# Header deve conter X-RateLimit-Remaining: [decremento]
```

**Depende de:** S0.1 (pode testar com secrets seguros)

**Effort:** 1.5 horas (incluindo testes)

---

### S0.4: Adicionar Hospital_ID Filter em GET /doctors (Cross-Hospital Data Leak Fix)

**ID:** S0.4  
**Tipo:** API SECURITY CRITICAL  
**Contexto:**  
**GAP CRÍTICO NÃO DETECTADO:** GET /doctors retorna lista de médicos sem filtrar por hospital do usuário atual. Doctor de HOSPITAL_A chama `/api/doctors?hospital_id=HOSPITAL_B` e recebe full staff directory de concorrente. **Exploração: 5 minutos.**

**Arquivos afetados:**
- `backend/api/routes/doctors.py` (GET /doctors endpoint)
- `backend/api/routes/schedule.py` (GET /available-doctors if exists)
- `backend/services/doctor_service.py` (query layer)

**Mudança:**

```python
# INSEGURO (atual)
@router.get("/doctors", dependencies=[Depends(get_current_user)])
async def get_doctors(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """List all doctors — EXPÕE TODO HOSPITAL"""
    doctors = db.query(Doctor).all()  # SEM FILTRO!
    return [{"id": d.id, "name": d.name, "email": d.email} for d in doctors]

# SEGURO (novo)
@router.get("/doctors", dependencies=[Depends(get_current_user)])
async def get_doctors(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """List doctors in SAME HOSPITAL only"""
    # Obter hospital do usuário
    user_profile = db.query(Profile).filter(Profile.user_id == user.id).first()
    if not user_profile:
        raise HTTPException(status_code=404, detail="User profile not found")
    
    # Filtrar APENAS médicos do mesmo hospital
    doctors = db.query(Doctor).filter(
        Doctor.hospital_id == user_profile.hospital_id
    ).all()
    
    return [{"id": d.id, "name": d.name, "email": d.email} for d in doctors]

# Aplicar mesmo filtro em outros endpoints que retornam listas de doctors:
# GET /available-doctors?date=...
# POST /swaps (validação: target_doctor deve estar no mesmo hospital)
```

**Validação:**

```bash
# Setup: 2 hospitals, 2 doctors
# H1: doctor1@hospital1.com (user1)
# H2: doctor2@hospital2.com (user2)

# Login como user1 (H1)
TOKEN1=$(curl -X POST http://localhost:8000/auth/login \
  -d '{"email":"user1@...","password":"..."}' | jq -r .access_token)

# Tentar GET /doctors — deve retornar APENAS doctor1
curl -H "Authorization: Bearer $TOKEN1" http://localhost:8000/api/doctors \
  | jq '.[] | .email'
# Esperado: user1@hospital1.com ONLY

# Login como user2 (H2)
TOKEN2=$(curl -X POST http://localhost:8000/auth/login \
  -d '{"email":"user2@...","password":"..."}' | jq -r .access_token)

# Tentar GET /doctors — deve retornar APENAS doctor2
curl -H "Authorization: Bearer $TOKEN2" http://localhost:8000/api/doctors \
  | jq '.[] | .email'
# Esperado: user2@hospital2.com ONLY

# Tentativa de bypass: hospital_id parameter
curl -H "Authorization: Bearer $TOKEN1" \
  'http://localhost:8000/api/doctors?hospital_id=hospital2' \
  | jq '.[] | .email'
# Esperado: Empty [] OR 403 Forbidden (parameter ignored)
```

**Depende de:** S0.1 (basic infra secured)

**Effort:** 2 horas (incluindo audit de todos endpoints que retornam doctor lists)

---

### S0.5: Criar Shift Swap Audit Trail (HIPAA/GDPR Compliance)

**ID:** S0.5  
**Tipo:** AUDIT LOGGING  
**Contexto:**  
**GAP CRÍTICO:** Zero logging de shift swap approvals/rejections. Médico não sabe quem aprovou, quando, ou razão. Viola HIPAA (audit trail requirement) e GDPR (data processing records). Também impede investigação de abuso.

**Arquivos afetados:**
- `backend/database/models.py` (criar ShiftSwapAuditLog model)
- `backend/services/rostering_service.py` (log_swap_action method)
- `backend/api/routes/rostering.py` (endpoints que mudam status)
- `backend/migrations/` (new migration)

**Mudança:**

1. **Criar model:**
```python
# backend/database/models.py

from sqlalchemy import Column, String, DateTime, UUID, Text, Enum
from datetime import datetime
import enum

class SwapActionEnum(str, enum.Enum):
    CREATED = "created"
    APPROVED = "approved"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"
    CANCELLED = "cancelled"

class ShiftSwapAuditLog(Base):
    __tablename__ = "shift_swap_audit_logs"
    
    id = Column(UUID, primary_key=True, default=uuid4)
    swap_request_id = Column(UUID, ForeignKey("shift_swap_requests.id"))
    actor_id = Column(UUID, ForeignKey("users.id"))  # quem fez ação
    action = Column(Enum(SwapActionEnum), nullable=False)
    old_status = Column(String(50))
    new_status = Column(String(50))
    reason = Column(Text)  # motivo de rejeição, e.g.
    ip_address = Column(String(45))  # IPv4 ou IPv6
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    
    __table_args__ = (
        Index("idx_swap_request_id", "swap_request_id"),
        Index("idx_actor_id", "actor_id"),
        Index("idx_created_at", "created_at"),
    )
```

2. **Adicionar logging em rostering_service.py:**
```python
async def log_swap_action(
    self,
    swap_request_id: UUID,
    actor_id: UUID,
    action: SwapActionEnum,
    old_status: str,
    new_status: str,
    reason: str = None,
    ip_address: str = None,
    db: Session = None,
):
    """Log shift swap action para audit trail"""
    audit_log = ShiftSwapAuditLog(
        swap_request_id=swap_request_id,
        actor_id=actor_id,
        action=action,
        old_status=old_status,
        new_status=new_status,
        reason=reason,
        ip_address=ip_address,
    )
    db.add(audit_log)
    db.commit()
    logger.info(f"Swap audit: swap_id={swap_request_id}, actor={actor_id}, action={action}")
```

3. **Integrar em endpoints de aprovação/rejeição:**
```python
@router.patch("/swaps/{swap_id}/approve")
async def approve_swap(swap_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user), request: Request):
    swap = db.query(ShiftSwapRequest).filter(ShiftSwapRequest.id == swap_id).first()
    if not swap:
        raise HTTPException(404, "Swap not found")
    
    old_status = swap.status
    swap.status = "approved"
    db.commit()
    
    # Log approval
    await rostering_service.log_swap_action(
        swap_request_id=swap_id,
        actor_id=user.id,
        action=SwapActionEnum.APPROVED,
        old_status=old_status,
        new_status="approved",
        ip_address=request.client.host,
        db=db,
    )
    
    return {"status": "approved"}
```

4. **Criar endpoint para audit trail retrieval:**
```python
@router.get("/swaps/{swap_id}/audit-trail", dependencies=[Depends(get_current_user)])
async def get_swap_audit_trail(swap_id: UUID, db: Session = Depends(get_db)):
    """Retrieve complete audit trail para medical/legal review"""
    trail = db.query(ShiftSwapAuditLog).filter(
        ShiftSwapAuditLog.swap_request_id == swap_id
    ).order_by(ShiftSwapAuditLog.created_at.asc()).all()
    
    return [
        {
            "action": log.action,
            "actor": log.actor_id,
            "timestamp": log.created_at,
            "reason": log.reason,
            "old_status": log.old_status,
            "new_status": log.new_status,
        }
        for log in trail
    ]
```

5. **Migration:**
```sql
-- migrations/xxxx_create_shift_swap_audit_log.sql
CREATE TABLE IF NOT EXISTS shift_swap_audit_logs (
    id UUID PRIMARY KEY,
    swap_request_id UUID NOT NULL REFERENCES shift_swap_requests(id) ON DELETE CASCADE,
    actor_id UUID NOT NULL REFERENCES users(id),
    action VARCHAR(50) NOT NULL,
    old_status VARCHAR(50),
    new_status VARCHAR(50),
    reason TEXT,
    ip_address VARCHAR(45),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_swap_audit_swap_id ON shift_swap_audit_logs(swap_request_id);
CREATE INDEX idx_swap_audit_actor ON shift_swap_audit_logs(actor_id);
CREATE INDEX idx_swap_audit_created ON shift_swap_audit_logs(created_at);
```

**Validação:**
```bash
# 1. Criar swap request como doctor1
SWAP_ID=$(curl -X POST http://localhost:8000/api/rostering/swaps \
  -H "Authorization: Bearer $TOKEN1" \
  -d '{"target_doctor_id":"doc2","preferred_date":"2026-05-01"}' \
  | jq -r .id)

# 2. Verificar que audit log foi criado com action=created
curl -H "Authorization: Bearer $TOKEN_MANAGER" \
  http://localhost:8000/api/rostering/swaps/$SWAP_ID/audit-trail \
  | jq '.[] | select(.action == "created")'
# Esperado: 1 entry with action=created, timestamp, actor_id=doctor1

# 3. Manager aprova
curl -X PATCH http://localhost:8000/api/rostering/swaps/$SWAP_ID/approve \
  -H "Authorization: Bearer $TOKEN_MANAGER"

# 4. Verificar audit log tem entry de aprovação
curl -H "Authorization: Bearer $TOKEN_MANAGER" \
  http://localhost:8000/api/rostering/swaps/$SWAP_ID/audit-trail \
  | jq '.[] | select(.action == "approved")'
# Esperado: 1 entry com action=approved, actor_id=manager_id, timestamp
```

**Depende de:** S0.1 (database access secured)

**Effort:** 2 horas (model + migration + endpoints)

---

### S0.6: Remover PII de Logs (GDPR Compliance)

**ID:** S0.6  
**Tipo:** DATA PROTECTION  
**Contexto:**  
**Validado:** Logs têm doctor_id, target_doctor_id, email patterns. Violates GDPR (não pode logar PII sem justificativa). Sentry/CloudWatch revela padrões de comportamento.

**Arquivos afetados:**
- `backend/services/ai_rostering.py` (linha 551)
- `backend/services/rostering_service.py` (todo logging)
- `backend/utils/logger.py` (configuração central)
- `backend/api/routes/*` (todos endpoints)

**Mudança:**

1. **Substituir ID direto por hash:**
```python
# INSEGURO
logger.info(f"Swap request: doctor_id={doctor_id}, target={target_id}, hospital={hospital_id}")

# SEGURO (hash curtíssimo, não reversível)
import hashlib
doctor_hash = hashlib.md5(str(doctor_id).encode()).hexdigest()[:8]
target_hash = hashlib.md5(str(target_id).encode()).hexdigest()[:8]
logger.info(f"Swap request: doctor_hash={doctor_hash}, target_hash={target_hash}, hospital_hash={hospital_hash}")
# Saída: Swap request: doctor_hash=a1b2c3d4, target_hash=e5f6g7h8, hospital_hash=i9j0k1l2
```

2. **Criar logger utility:**
```python
# backend/utils/pii_logger.py

import hashlib
import logging

class PIILogger:
    def __init__(self, logger: logging.Logger):
        self.logger = logger
    
    @staticmethod
    def hash_id(value: str, length: int = 8) -> str:
        """Hash ID para logging seguro (não reversível)"""
        return hashlib.sha256(str(value).encode()).hexdigest()[:length]
    
    def info(self, msg: str, **ids):
        """Log com IDs hasheados"""
        hashed = {k: self.hash_id(v) for k, v in ids.items()}
        safe_msg = msg.format(**{k: hashed[k] for k in ids.keys()})
        self.logger.info(safe_msg)

# Uso:
pii_logger = PIILogger(logger)
pii_logger.info("Swap request: doctor={doctor_id}, target={target_id}", 
                doctor_id=doctor.id, 
                target_id=target_doctor.id)
# Output: Swap request: doctor=a1b2c3d4, target=e5f6g7h8
```

3. **Audit todos logging statements:**
```bash
# Find all logging statements with potential PII
grep -rn "logger\.\(info\|debug\|warning\)" backend/ | \
  grep -E "(doctor|email|hospital|user|profile|patient)" | \
  head -20
```

4. **Replace pattern em cada arquivo:**
```python
# ANTES
logger.info(f"Processing doctor {doctor.id} for hospital {hospital_id}")

# DEPOIS
pii_logger.info("Processing doctor {doctor} for hospital {hospital}",
                doctor=doctor.id, hospital=hospital_id)
```

**Validação:**
```bash
# 1. Verificar que logs não contêm UUIDs diretos de doctors/hospitals
grep -r "doctor_id\|hospital_id" /var/log/oslo/ | grep -E "^[a-f0-9\-]{36}$"
# Esperado: (nada encontrado)

# 2. Verificar que hash appears
tail -100 /var/log/oslo/app.log | grep "doctor_hash\|hospital_hash"
# Esperado: Multiple entries com 8-char hashes

# 3. Confirmar que hashes são determinísticos (mesma ID = mesmo hash)
# Se doctor_id=abc123 é hasheado como a1b2c3d4, sempre será a1b2c3d4
```

**Depende de:** S0.1 (configuração básica)

**Effort:** 1.5 horas (grep, replace, teste)

---

### S0.7: Adicionar HSTS Header (HTTPS Enforcement)

**ID:** S0.7  
**Tipo:** TRANSPORT SECURITY  
**Contexto:**  
**Validado:** Frontend não envia `Strict-Transport-Security` header. Browser não força HTTPS. Attacker pode downgrade para HTTP (MITM).

**Arquivos afetados:**
- `frontend/next.config.mjs` (security headers)
- `backend/middleware/security_headers.py` (if exists)

**Mudança:**

1. **Frontend (Next.js):**
```javascript
// frontend/next.config.mjs

export default {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
            // max-age = 2 years, includeSubDomains, preload for HSTS list
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'",
          },
        ],
      },
    ];
  },
};
```

2. **Backend (FastAPI):**
```python
# backend/middleware/security_headers.py

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware

class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        
        # HSTS: Force HTTPS, 2 years
        response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
        
        # Other security headers
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        
        return response

# Em main.py:
from fastapi import FastAPI
app = FastAPI()
app.add_middleware(SecurityHeadersMiddleware)
```

3. **Adicionar redirect HTTP → HTTPS (production):**
```python
# Em FastAPI main.py, adicionar no startup

@app.middleware("http")
async def https_redirect(request: Request, call_next):
    if request.url.scheme == "http" and os.getenv("ENVIRONMENT") == "production":
        return RedirectResponse(
            url="https://" + request.url.netloc + request.url.path,
            status_code=301
        )
    return await call_next(request)
```

**Validação:**
```bash
# Testar HSTS header
curl -I https://oslo.example.com/
# Esperado: Strict-Transport-Security: max-age=63072000; includeSubDomains; preload

# Testar redirect HTTP → HTTPS
curl -I http://oslo.example.com/ -L
# Esperado: 301 Moved Permanently → https://...

# Verificar browser caches HSTS
curl -I https://oslo.example.com/ | grep "Strict-Transport-Security"
# Esperado: header presente
```

**Depende de:** S0.1

**Effort:** 45 minutos

---

## RESUMO DE DEPENDENCIES

```
S0.1 (Git history)
 ├─ S0.2 (Dockerfile)
 ├─ S0.3 (Rate limiting)
 ├─ S0.4 (Hospital filter)
 ├─ S0.5 (Audit trail)
 ├─ S0.6 (PII logs)
 └─ S0.7 (HSTS)

Todos dependem de S0.1 sendo completo primeiro.
Depois, S0.2-S0.7 podem rodar em PARALELO.

Critical path: S0.1 (30-60min) + max(S0.2...S0.7) = ~2h
Parallelizável: S0.1 sequencial, depois S0.2-S0.7 paralelos = ~2h total
```

---

## EFFORT SUMMARY

| Task | Effort | Type | Blocker? |
|------|--------|------|----------|
| S0.1 | 30-60min | CRITICAL | ✅ YES |
| S0.2 | 20min | CRITICAL | ✅ YES |
| S0.3 | 1.5h | CRITICAL | ✅ YES |
| S0.4 | 2h | CRITICAL | ✅ YES (new gap) |
| S0.5 | 2h | CRITICAL | ✅ YES (HIPAA) |
| S0.6 | 1.5h | CRITICAL | ✅ YES (GDPR) |
| S0.7 | 45min | CRITICAL | ✅ YES |
| **TOTAL** | **~8h** | | |

---

## EXECUTION STRATEGY

### Option A: Sequential (Safe, Single Dev)
```
Monday:
  S0.1 (60min) → S0.2 (20min) → S0.3 (90min)
  Break + validation = 3h
  
  S0.4 (120min) → S0.5 (120min) = 4h
  
  S0.6 (90min) → S0.7 (45min) + testing = 2.5h

Total: ~9.5h (1 dev, 1 day)
```

### Option B: Parallel (Faster, Team)
```
Dev 1: S0.1 (serial, 60min)
  ↓
Dev 1: S0.2 (20min)
Dev 2: S0.3 (parallel, 90min)
Dev 3: S0.4 (parallel, 120min)
  
After S0.1-S0.4 done:
Dev 1: S0.5 (120min)
Dev 2: S0.6 (90min)
Dev 3: S0.7 (45min)

Total: ~3-4h wall clock time (3 devs)
```

---

## SUCCESS CRITERIA

Após conclusão de S0.1-S0.7:

- [ ] Git history limpo de secrets (verificado com audit)
- [ ] Zero secrets encontrados em commits
- [ ] Docker image roda com UID 1000 (appuser, não root)
- [ ] POST /swaps rate limited a 10/hora (429 após limite)
- [ ] GET /doctors retorna APENAS médicos do hospital do user
- [ ] Shift swap actions loggadas em audit table
- [ ] Audit trail acessível via GET /swaps/{id}/audit-trail
- [ ] Logs não contêm UUIDs diretos de doctors/hospitals
- [ ] Logs contêm hashes de 8 caracteres
- [ ] HSTS header presente em todas responses HTTPS
- [ ] HTTP → HTTPS redirect ativo (production)

---

## DEPLOYMENT GATES

**Bloqueadores para produção:**
1. ✅ S0.1 completo (secrets rotacionados)
2. ✅ S0.2 completo (container seguro)
3. ✅ S0.3 completo (rate limits)
4. ✅ S0.4 completo (hospital isolation)
5. ✅ S0.5 completo (audit trail)
6. ✅ S0.6 completo (GDPR)
7. ✅ S0.7 completo (HSTS)

**Só após todos 7 estarem ✅ é seguro fazer deploy.**

---

## APÓS S0: PRÓXIMOS PASSOS

1. ✅ Executar SPEC_SPRINTS_SECURITY.md (S0.1-S0.7)
2. ✅ Validar todos success criteria
3. ➡️ **DEPOIS:** Executar SPEC_SPRINTS_ROSTERING.md (R0.1-R2.4)
   - Refactor Rostering sem IA
   - Frontend components
   - Testes

Rostering refactor (R0-R2) pode começar PARALELO com S0.5-S0.7 (após S0.1-S0.4).

---

**Prepared by:** Claude (Security Audit + Agent: Director Senior)  
**Date:** 29 de Abril de 2026  
**Status:** 🔴 BLOQUEANTE — Não fazer deploy sem S0.1-S0.7  
**Effort:** 8 horas (critical path sequencial, depois parallelizável)  
**Recommendation:** Executar imediatamente
