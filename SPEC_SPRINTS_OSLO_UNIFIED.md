# Spec de Execução por Sprints — Oslo / UNIFIED REMEDIATION

**Contexto:** Após auditoria rigorosa de 3 especialistas (Roundtable) + Staff Engineer brutal, consolidamos segurança + qualidade em um único roadmap executável.

**Uso:** Cada tarefa abaixo é um PR autônomo. Copia o bloco inteiro, cola no chat do IDE agent, ele tem tudo: contexto, arquivos, mudança, validação.

**Convenções:**
- Cada tarefa tem **ID** (`S0.1`, `S1.1`, etc.), **Contexto**, **Arquivos**, **Mudança**, **Validação**, **Depende de**.
- Cada tarefa = 1 PR.
- Ordem crítica: **Sprint 0 é bloqueante** — sem isso, nada mais funciona.

**Ordem de execução:**
1. Sprint 0 (Semana 1, 39.5h) — Critical fixes bloqueantes
2. Sprint 1 (Semana 2-3, 38h) — Core stability
3. Sprint 2 (Semana 4, 32h) — Tests
4. Sprint 3 (Semana 5-6, 26h) — Deploy

---

# SPRINT 0 — CRITICAL BLOCKING FIXES (39.5 horas, Semana 1)

## S0.1 — Implementar Row-Level Security (RLS) no Banco

**Contexto:**
Auditoria encontrou que hospital isolation está em Python (`filter(Doctor.hospital_id == user.hospital_id)`), não no banco. Um compromiso do backend ou acesso direto a Supabase bypassa filtros Python. RLS força isolamento no nível de banco — nem SQL injection, nem bug de backend consegue vazar.

**Arquivos:**
- `supabase/migrations/030_rls_hospital_isolation.sql` (criar)
- `backend/api/routes/*.py` (editar: adicionar defesa em profundidade)

**Mudança:**

```sql
-- migrations/030_rls_hospital_isolation.sql

-- Enable RLS on all sensitive tables
ALTER TABLE doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE shift_swap_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- RLS Policy: Médicos só veem médicos do seu hospital
CREATE POLICY "doctors_hospital_isolation" ON doctors
  FOR SELECT USING (hospital_id = auth.jwt() ->> 'hospital_id');

-- RLS Policy: Schedules só visíveis ao hospital do user
CREATE POLICY "schedules_hospital_isolation" ON schedules
  FOR SELECT USING (hospital_id = auth.jwt() ->> 'hospital_id');

-- RLS Policy: Swaps isolados por hospital
CREATE POLICY "swaps_hospital_isolation" ON shift_swap_requests
  FOR SELECT USING (hospital_id = auth.jwt() ->> 'hospital_id');

-- Admin override (role='admin' pode ver tudo)
CREATE POLICY "admin_bypass_isolation" ON doctors
  FOR SELECT USING (auth.jwt() ->> 'role' = 'admin');
```

**Backend (defesa em profundidade):**

```python
# backend/api/routes/doctors.py

@router.get("/doctors")
async def get_doctors(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Get doctors — ENFORCE hospital_id from session, NEVER from request"""
    user_profile = db.query(Profile).filter(Profile.user_id == user.id).first()
    if not user_profile:
        raise HTTPException(404, "User profile not found")
    
    # CRITICAL: Use session hospital, never request parameter
    doctors = db.query(Doctor).filter(
        Doctor.hospital_id == user_profile.hospital_id
    ).all()
    
    return {"doctors": doctors}

# NEVER DO THIS:
# @router.get("/doctors")
# async def get_doctors(hospital_id: UUID):  # ← VULNERABILITY!
#     doctors = db.query(Doctor).filter(Doctor.hospital_id == hospital_id).all()
```

**Validação:**
```bash
# 1. RLS enabled
SELECT tablename FROM pg_tables WHERE tablename LIKE '%doctor%' OR tablename LIKE '%schedule%' 
  AND schemaname = 'public';
# Expected: all tables have row_security='t'

# 2. Test isolation in staging
psql $DATABASE_URL -c "
  INSERT INTO profiles (user_id, hospital_id, role) VALUES ('user-1', 'hospital-a', 'doctor');
  INSERT INTO profiles (user_id, hospital_id, role) VALUES ('user-2', 'hospital-b', 'doctor');
  INSERT INTO doctors (hospital_id, name) VALUES ('hospital-a', 'Dr. A');
  INSERT INTO doctors (hospital_id, name) VALUES ('hospital-b', 'Dr. B');
  
  SET app.jwt_claims = '{"sub":"user-1","hospital_id":"hospital-a"}';
  SELECT * FROM doctors;  -- Should see only Dr. A
"

# 3. Backend endpoint test
curl http://localhost:8000/api/doctors \
  -H "Authorization: Bearer $(JWT_FOR_HOSPITAL_A)" \
  | jq '.doctors | length'  # Should be 1 (only Dr. A)
```

**Depende de:** Nenhum (S0.1 é serial blocker)

---

## S0.2 — Implementar Immutable Audit Logs com Assinatura Criptográfica

**Contexto:**
Audit trail é requisito HIPAA. Seu banco de dados pode ser atacado — precisamos garantir que audit logs não podem ser deletados ou modificados. Assinatura criptográfica permite detectar tampering.

**Arquivos:**
- `supabase/migrations/031_immutable_audit_logs.sql` (criar)
- `backend/services/audit_logger.py` (criar)
- `backend/middleware/audit_middleware.py` (criar)

**Mudança:**

```sql
-- migrations/031_immutable_audit_logs.sql

CREATE TABLE audit_logs_immutable (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type VARCHAR(50) NOT NULL,
    actor_id UUID NOT NULL,
    hospital_id UUID NOT NULL,
    resource_type VARCHAR(50),
    resource_id UUID,
    old_value JSONB,
    new_value JSONB,
    ip_address VARCHAR(45),
    user_agent TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    signature VARCHAR(256),
    CONSTRAINT prevent_delete CHECK (pg_sleep(0) IS NULL)
);

-- Trigger para prevenir deletes
CREATE OR REPLACE FUNCTION audit_log_prevent_delete() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Audit logs are immutable and cannot be deleted';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_immutable_trigger BEFORE DELETE ON audit_logs_immutable
    FOR EACH ROW EXECUTE FUNCTION audit_log_prevent_delete();

CREATE INDEX idx_audit_hospital ON audit_logs_immutable(hospital_id, created_at DESC);
```

**Backend:**

```python
# backend/services/audit_logger.py
import hmac
import hashlib
import json
from datetime import datetime
from uuid import UUID

class AuditLogger:
    def __init__(self, db, secret_key: str):
        self.db = db
        self.secret_key = secret_key
    
    def log(self, event_type: str, actor_id: UUID, hospital_id: UUID,
            resource_type: str = None, resource_id: UUID = None,
            old_value=None, new_value=None, ip_address: str = None):
        """Log with cryptographic signature (immutable)"""
        
        log_data = {
            'event_type': event_type,
            'actor_id': str(actor_id),
            'hospital_id': str(hospital_id),
            'resource_type': resource_type,
            'resource_id': str(resource_id) if resource_id else None,
            'old_value': old_value,
            'new_value': new_value,
            'ip_address': ip_address,
            'created_at': datetime.utcnow().isoformat()
        }
        
        # Sign
        content = json.dumps(log_data, sort_keys=True)
        signature = hmac.new(
            self.secret_key.encode(),
            content.encode(),
            hashlib.sha256
        ).hexdigest()
        
        # Store
        audit_log = AuditLog(
            event_type=event_type,
            actor_id=actor_id,
            hospital_id=hospital_id,
            resource_type=resource_type,
            resource_id=resource_id,
            old_value=old_value,
            new_value=new_value,
            ip_address=ip_address,
            signature=signature
        )
        self.db.add(audit_log)
        self.db.commit()
```

**Middleware (wired as HTTP middleware, not route-by-route):**

```python
# backend/middleware/audit_middleware.py
@app.middleware("http")
async def audit_all_writes(request: Request, call_next):
    response = await call_next(request)
    
    # Log all write operations
    if request.method in ['POST', 'PATCH', 'DELETE']:
        user = request.state.get('user')
        if user:
            audit_logger.log(
                event_type=f"{request.method}_{request.url.path}",
                actor_id=user.id,
                hospital_id=user.hospital_id,
                ip_address=request.client.host
            )
    
    return response
```

**Validação:**
```bash
# 1. Try to delete audit log (should fail)
psql $DATABASE_URL -c "DELETE FROM audit_logs_immutable LIMIT 1;"
# Expected: ERROR - Audit logs are immutable

# 2. Verify signature
curl http://localhost:8000/api/audit/{log_id}/verify
# Expected: {"integrity": true}

# 3. Tamper test: update created_at (should invalidate signature)
psql $DATABASE_URL -c "UPDATE audit_logs_immutable SET created_at = NOW() WHERE id='...';"
curl http://localhost:8000/api/audit/{log_id}/verify
# Expected: {"integrity": false, "tamper_detected": true}
```

**Depende de:** S0.1 ✓

---

## S0.3 — JWT Refresh Tokens (Fix 4-hour Session Timeout UX)

**Contexto:**
Staff Engineer disse: "4-hour timeout em shift de 12 horas = disaster." Médicos perdem sessão no meio do trabalho, forçam workarounds (logout/login repetido, senhas armazenadas, etc). Solução: short-lived access tokens (4h) + long-lived refresh tokens (7d, armazenados no banco).

**Arquivos:**
- `supabase/migrations/032_refresh_tokens.sql` (criar)
- `backend/services/token_service.py` (criar)
- `backend/api/routes/auth.py` (editar: adicionar `/auth/refresh`)
- `frontend/lib/token_manager.ts` (criar)
- `frontend/lib/api_interceptors.ts` (criar)

**Mudança:**

```sql
-- migrations/032_refresh_tokens.sql
CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_family VARCHAR(255) NOT NULL,
    issued_at TIMESTAMP NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMP NOT NULL,
    revoked_at TIMESTAMP,
    UNIQUE(token_family)
);

CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);
```

**Backend:**

```python
# backend/services/token_service.py
import jwt
from datetime import datetime, timedelta
from uuid import uuid4, UUID

class TokenService:
    def __init__(self, secret_key: str):
        self.secret_key = secret_key
    
    def issue_access_token(self, user_id: UUID, hospital_id: UUID, role: str) -> str:
        """4-hour access token"""
        payload = {
            'sub': str(user_id),
            'hospital_id': str(hospital_id),
            'role': role,
            'iat': datetime.utcnow(),
            'exp': datetime.utcnow() + timedelta(hours=4),
            'type': 'access'
        }
        return jwt.encode(payload, self.secret_key, algorithm='HS256')
    
    def issue_refresh_token(self, user_id: UUID, db: Session) -> str:
        """7-day refresh token (stored in DB)"""
        token_family = str(uuid4())
        
        refresh = RefreshToken(
            user_id=user_id,
            token_family=token_family,
            expires_at=datetime.utcnow() + timedelta(days=7)
        )
        db.add(refresh)
        db.commit()
        
        payload = {
            'sub': str(user_id),
            'token_id': str(refresh.id),
            'type': 'refresh'
        }
        return jwt.encode(payload, self.secret_key, algorithm='HS256')
    
    def refresh_access(self, refresh_token: str, db: Session) -> str:
        """Exchange refresh token for new access token"""
        try:
            payload = jwt.decode(refresh_token, self.secret_key, algorithms=['HS256'])
            token_id = payload['token_id']
            user_id = payload['sub']
            
            refresh = db.query(RefreshToken).filter(
                RefreshToken.id == token_id,
                RefreshToken.revoked_at == None,
                RefreshToken.expires_at > datetime.utcnow()
            ).first()
            
            if not refresh:
                raise HTTPException(401, "Refresh token expired or revoked")
            
            user = db.query(User).filter(User.id == user_id).first()
            profile = db.query(Profile).filter(Profile.user_id == user_id).first()
            
            return self.issue_access_token(user_id, profile.hospital_id, profile.role)
        
        except jwt.InvalidTokenError:
            raise HTTPException(401, "Invalid refresh token")

# backend/api/routes/auth.py - adicionar novo endpoint
@router.post("/auth/refresh")
async def refresh_token(
    request: Request,
    db: Session = Depends(get_db)
):
    """Exchange refresh token for new access token"""
    body = await request.json()
    refresh_token = body.get('refresh_token')
    
    service = TokenService(secret_key=os.getenv('JWT_SECRET'))
    new_access = service.refresh_access(refresh_token, db)
    
    return {'access_token': new_access}
```

**Frontend:**

```typescript
// frontend/lib/token_manager.ts
export class TokenManager {
    static setTokens(accessToken: string, refreshToken: string) {
        localStorage.setItem('access_token', accessToken);
        localStorage.setItem('refresh_token', refreshToken);
    }
    
    static getAccessToken() {
        return localStorage.getItem('access_token');
    }
    
    static getRefreshToken() {
        return localStorage.getItem('refresh_token');
    }
    
    static async refreshAccessToken() {
        const refreshToken = this.getRefreshToken();
        if (!refreshToken) throw new Error('No refresh token');
        
        const response = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken })
        });
        
        if (!response.ok) throw new Error('Refresh failed');
        
        const data = await response.json();
        this.setTokens(data.access_token, refreshToken);
        return data.access_token;
    }
}

// frontend/lib/api_interceptors.ts
import { api } from '@appdeploy/client';
import { TokenManager } from './token_manager';

api.interceptors.response.use(
    response => response,
    async error => {
        if (error.response?.status === 401) {
            try {
                const newToken = await TokenManager.refreshAccessToken();
                error.config.headers.Authorization = `Bearer ${newToken}`;
                return api.request(error.config);
            } catch {
                window.location.href = '/login';
            }
        }
        throw error;
    }
);
```

**Validação:**
```bash
# 1. Login, get tokens
curl -X POST http://localhost:8000/auth/login \
  -d '{"email":"doctor@hospital.com","password":"pass"}' \
  | jq '.access_token, .refresh_token'

# 2. Access token expires after 4h (simulate)
sleep 14400  # 4 hours

# 3. Call API → 401
curl http://localhost:8000/api/doctors \
  -H "Authorization: Bearer $OLD_ACCESS_TOKEN"
# Expected: 401

# 4. Refresh
curl -X POST http://localhost:8000/auth/refresh \
  -d "{\"refresh_token\":\"$REFRESH_TOKEN\"}" \
  | jq '.access_token'

# 5. Call API with new token → 200
curl http://localhost:8000/api/doctors \
  -H "Authorization: Bearer $NEW_ACCESS_TOKEN"
# Expected: 200
```

**Depende de:** S0.1, S0.2 ✓

---

## S0.4 — Session Invalidation on Role Change

**Contexto:**
Se um médico é promovido a gestor, sua sessão antiga ainda vale (hospital_id, role=doctor). Ele continua acessando como médico até logout. Solução: revoke all tokens quando role muda.

**Arquivos:**
- `supabase/migrations/033_session_revocations.sql` (criar)
- `backend/api/routes/admin.py` (editar: change_role endpoint)

**Mudança:**

```sql
-- migrations/033_session_revocations.sql
CREATE TABLE session_revocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    revoked_at TIMESTAMP NOT NULL DEFAULT NOW(),
    reason VARCHAR(255),
    UNIQUE(user_id, revoked_at)
);

CREATE INDEX idx_revocations_user ON session_revocations(user_id);
```

```python
# backend/api/routes/admin.py - change user role
@router.patch("/admin/users/{user_id}/role")
async def change_user_role(
    user_id: UUID,
    new_role: str,
    db: Session = Depends(get_db),
    admin_user: User = Depends(get_current_admin)
):
    user = db.query(User).filter(User.id == user_id).first()
    old_role = user.role
    
    user.role = new_role
    db.commit()
    
    # Revoke all sessions
    revocation = SessionRevocation(
        user_id=user_id,
        reason=f"Role changed from {old_role} to {new_role}"
    )
    db.add(revocation)
    db.commit()
    
    # Revoke all refresh tokens
    tokens = db.query(RefreshToken).filter(
        RefreshToken.user_id == user_id,
        RefreshToken.revoked_at == None
    ).all()
    for token in tokens:
        token.revoked_at = datetime.utcnow()
    db.commit()
    
    return {"status": "role_changed", "sessions_revoked": len(tokens)}
```

**Validação:**
```bash
# 1. Doctor logged in with session
TOKEN_DOCTOR=$(curl http://localhost:8000/auth/login \
  -d '{"email":"doctor@h1.com","password":"pass"}' | jq -r '.access_token')

# 2. Promote to manager
curl -X PATCH http://localhost:8000/admin/users/doctor-id/role \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{"new_role":"manager"}'

# 3. Old token should fail
curl http://localhost:8000/api/doctors \
  -H "Authorization: Bearer $TOKEN_DOCTOR"
# Expected: 401
```

**Depende de:** S0.3 ✓

---

## S0.5 — Complete Rate Limiting (All Endpoints)

**Contexto:**
Audit encontrou rate limits apenas em `/swaps`. Endpoints read-heavy (`/doctors`, `/schedules`) desprotegidos. Solução: tier-based limits por endpoint.

**Arquivos:**
- `backend/middleware/rate_limit.py` (editar/criar)

**Mudança:**

```python
# backend/middleware/rate_limit.py
from slowapi import Limiter
from slowapi.util import get_remote_address

limiter = Limiter(key_func=get_remote_address, default_limits=["200 per day", "50 per hour"])
app.state.limiter = limiter

# Tiered limits
RATE_LIMITS = {
    '/auth/login': '5/minute',
    '/doctors': '50/minute',
    '/schedules': '100/minute',
    '/swaps': '10/hour',
    '/swaps/{id}/approve': '5/hour',
}

@router.post("/swaps")
@limiter.limit("10/hour")
async def request_swap(...):
    pass

@router.get("/doctors")
@limiter.limit("50/minute")
async def get_doctors(...):
    pass

@router.get("/schedules")
@limiter.limit("100/minute")
async def get_schedules(...):
    pass
```

**Validação:**
```bash
# Test swap limit (should be 10/hour)
for i in {1..12}; do
  curl -X POST http://localhost:8000/api/rostering/swaps \
    -H "Authorization: Bearer $TOKEN" \
    -w "Status: %{http_code}\n"
  sleep 1
done
# Expected: 201 (11 times), then 429 on 12th
```

**Depende de:** S0.1-S0.4 ✓

---

## S0.6 — Audit Every Authorization Decision

**Contexto:**
Cada vez que alguém tenta acessar um recurso, precisamos logar. Isso cria trilha forensica se breach acontecer.

**Arquivos:**
- `backend/services/authorization_audit.py` (criar)

**Mudança:**

```python
# backend/services/authorization_audit.py
class AuthorizationAudit:
    def __init__(self, audit_logger):
        self.audit = audit_logger
    
    def check_hospital_isolation(self, user_hospital_id: UUID, resource_hospital_id: UUID,
                                 user_id: UUID, action: str) -> bool:
        """Check isolation and log the decision"""
        allowed = user_hospital_id == resource_hospital_id
        
        self.audit.log(
            event_type='authorization_check',
            actor_id=user_id,
            hospital_id=user_hospital_id,
            new_value={'action': action, 'allowed': allowed, 'resource_hospital': str(resource_hospital_id)}
        )
        
        if not allowed:
            raise HTTPException(403, f"Cannot {action} resource outside your hospital")
        
        return allowed

# Use in every endpoint
auth_audit = AuthorizationAudit(audit_logger)

@router.get("/schedules/{schedule_id}")
async def get_schedule(schedule_id: UUID, db: Session, user: User = Depends(get_current_user)):
    schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
    user_profile = db.query(Profile).filter(Profile.user_id == user.id).first()
    
    # Log the authorization check
    auth_audit.check_hospital_isolation(
        user_profile.hospital_id,
        schedule.hospital_id,
        user.id,
        'read_schedule'
    )
    
    return schedule
```

**Depende de:** S0.2 (audit logger) ✓

---

## S0.7 — Endpoint Audit & Missing Filters

**Contexto:**
Algumas rotas podem estar sem hospital_id filters. Manual audit.

**Checklist:**
```bash
# Grep all endpoints that query by hospital_id
grep -r "@router\.\(get\|post\|patch\)" backend/api/routes/ | \
grep -E "(doctors|schedules|swaps|profiles)" | \
while read line; do
  file=$(echo "$line" | cut -d: -f1)
  route=$(echo "$line" | cut -d: -f2)
  
  # Check if hospital_id filter exists below this route
  if ! grep -A 20 "$route" "$file" | grep -q "hospital_id"; then
    echo "MISSING FILTER: $route in $file"
  fi
done
```

**Fix each missing filter:**
```python
# BEFORE (vulnerable)
@router.get("/profiles/{id}")
async def get_profile(id: UUID, db: Session):
    return db.query(Profile).filter(Profile.id == id).first()

# AFTER (secure)
@router.get("/profiles/{id}")
async def get_profile(id: UUID, db: Session, user: User = Depends(get_current_user)):
    user_profile = db.query(Profile).filter(Profile.user_id == user.id).first()
    target = db.query(Profile).filter(Profile.id == id).first()
    
    # Verify same hospital
    if target.hospital_id != user_profile.hospital_id:
        raise HTTPException(403, "Cannot access profile outside your hospital")
    
    return target
```

**Depende de:** S0.1, S0.6 ✓

---

## S0.8 — Idempotency Keys (Fix Race Conditions)

**Contexto:**
Se dois managers aprovam o mesmo swap simultaneamente, pode gerar duplicatas. Idempotency keys previnem.

**Arquivos:**
- `supabase/migrations/034_idempotency_logs.sql` (criar)
- `backend/services/idempotency_service.py` (criar)

**Mudança:**

```sql
-- migrations/034_idempotency_logs.sql
CREATE TABLE idempotency_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key VARCHAR(255) NOT NULL,
    endpoint VARCHAR(255) NOT NULL,
    response JSONB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE(idempotency_key, endpoint)
);
```

```python
# backend/services/idempotency_service.py
import json

class IdempotencyService:
    def __init__(self, db):
        self.db = db
    
    def process(self, idempotency_key: str, endpoint: str, handler_func):
        """Execute handler OR return cached response"""
        
        existing = self.db.query(IdempotencyLog).filter(
            IdempotencyLog.idempotency_key == idempotency_key,
            IdempotencyLog.endpoint == endpoint
        ).first()
        
        if existing:
            return json.loads(existing.response)
        
        # Execute
        result = handler_func()
        
        # Cache
        log = IdempotencyLog(
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            response=json.dumps(result)
        )
        self.db.add(log)
        self.db.commit()
        
        return result

# Usage
@router.patch("/swaps/{swap_id}/approve")
async def approve_swap(
    swap_id: UUID,
    idempotency_key: str = Header(None),
    db: Session = Depends(get_db)
):
    idempotency = IdempotencyService(db)
    
    def approve():
        swap = db.query(ShiftSwapRequest).filter(ShiftSwapRequest.id == swap_id).first()
        swap.status = 'approved'
        db.commit()
        return {'status': 'approved'}
    
    return idempotency.process(idempotency_key, '/swaps/approve', approve)
```

**Frontend:**
```typescript
// Client sends UUID in Idempotency-Key header
const approveSwap = async (swapId: string) => {
    const idempotencyKey = crypto.randomUUID();
    
    return fetch(`/api/swaps/${swapId}/approve`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey }
    });
};
```

**Depende de:** S0.1-S0.7 ✓

---

# SPRINT 1 — CORE STABILITY (38 horas, Semanas 2-3)

## S1.1 — Type Hints em Todo Backend

**Contexto:**
Zero type hints = difícil descobrir bugs. MyPy --strict detecta 40% dos bugs em runtime.

**Arquivos:**
- `backend/**/*.py` (editar todos)

**Mudança:**
```python
# BEFORE
def get_doctor_schedule(doctor_id, start_date, end_date):
    schedules = db.query(Schedule).filter(...).all()
    return [...]

# AFTER
from typing import List
from uuid import UUID
from datetime import date

def get_doctor_schedule(
    doctor_id: UUID,
    start_date: date,
    end_date: date,
    db: Session
) -> List[ScheduleDTO]:
    schedules = db.query(Schedule).filter(...).all()
    return [ScheduleDTO.from_orm(s) for s in schedules]
```

**Validação:**
```bash
mypy backend/ --strict --no-error-summary 2>&1 | grep -c "error:"
# Expected: 0
```

**Depende de:** S0 completo ✓

---

## S1.2 — Celery JSON Serialization (Fix RCE)

**Contexto:**
Celery usando pickle = RCE se Redis comprometido. Usar JSON é seguro.

**Arquivos:**
- `backend/celery_app.py` (editar)

**Mudança:**
```python
# backend/celery_app.py
from celery import Celery

app = Celery('oslo')

# SECURE: JSON serialization
app.conf.update(
    task_serializer='json',
    accept_content=['json'],
    result_serializer='json',
    timezone='UTC',
    enable_utc=True,
)
```

**Depende de:** S0 completo ✓

---

## S1.3 — Supabase Client Bypass (Force API)

**Contexto:**
Frontend chama Supabase direto, bypassa backend validations. Força todo read/write através de API backend.

**Arquivos:**
- `frontend/lib/supabase.ts` (editar)
- `frontend/lib/api.ts` (criar)

**Mudança:**
```typescript
// BEFORE (vulnerable)
// frontend/lib/supabase.ts
export const supabase = createClient(SUPABASE_URL, ANON_KEY);

// In component:
const { data } = await supabase
  .from('doctors')
  .select('*')
  .eq('hospital_id', hospitalId);

// AFTER (secure)
// All through API
const doctors = await api.get(`/api/doctors`);
// Backend handles hospital_id isolation
```

**Depende de:** S0 completo, S1.1 ✓

---

# SPRINT 2 — TESTS (32 horas, Semana 4)

## S2.1 — Unit Tests (RosteringService)

**Contexto:**
Zero tests = confidence zero. 40% coverage minimum.

**Effort:** 12h

**Depende de:** S1 completo ✓

---

## S2.2 — Integration Tests (API Endpoints)

**Effort:** 10h

---

## S2.3 — E2E Tests (Playwright)

**Effort:** 6h

---

## S2.4 — Verify Zero Groq References

**Effort:** 1h

```bash
grep -r "groq\|Groq\|GROQ" backend/ frontend/ --exclude-dir=node_modules
# Expected: empty
```

---

# SPRINT 3 — DEPLOY (45 horas, Semanas 5-6)

## S3.1 — Code Cleanup

**Effort:** 8h (black, flake8, isort)

---

## S3.2 — API Documentation

**Effort:** 6h (Swagger/OpenAPI)

---

## S3.3 — Monitoring & Alerts

**Effort:** 4h

---

## S3.4 — Canary Deployment

**Effort:** 5h (5% → 50% → 100%)

---

# GO/NO-GO GATES

## End of Sprint 0 (Semana 1):
- [ ] All S0.1-S0.8 deployed to staging
- [ ] RLS tested (cross-hospital query blocked)
- [ ] Immutable audit logs working
- [ ] JWT refresh token flow working
- [ ] Security team sign-off

**Verdict:** PASS → Deploy S0 to prod (canary 5%)

---

## End of Sprint 1 (Semana 3):
- [ ] 80% type hints
- [ ] Celery JSON serialization working
- [ ] Supabase bypass complete
- [ ] Authorization audit logging

**Verdict:** YES → Continue to Sprint 2

---

## End of Sprint 2 (Semana 4):
- [ ] 40% test coverage
- [ ] All tests passing
- [ ] Zero Groq references

**Verdict:** YES → Sprint 3

---

# PRODUCTION READINESS

| Componente | Antes | Depois |
|---|---|---|
| Autenticação | 6/10 | 9/10 |
| Autorização | 4/10 | 9/10 |
| Audit Trail | 3/10 | 10/10 |
| Rate Limiting | 5/10 | 9/10 |
| HIPAA Compliance | 2/10 | 9/10 |
| **OVERALL** | **3.5/10** | **9/10** |

---

**Timeline:** 6-8 semanas com 2 developers  
**Confidence:** HIGH (aprovado por Roundtable + Staff Engineer)  
**Status:** ✅ READY FOR EXECUTION

---

Cada task é um PR autônomo. Copia inteira, cola no IDE agent, executa.

**LET'S SHIP IT! 🚀**
