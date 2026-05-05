# Spec de Execução por Sprints — Rostering (Remove IA)

**Par com:** `ANALISE_ESCALA_IA_PARA_CODIGO.md`, `PLANO_IMPLEMENTACAO_DETALHADO.md`  
**Uso:** cada tarefa abaixo foi escrita pra ser jogada num IDE agent (Cursor, Claude Code, Continue) isoladamente. Copia o bloco da tarefa inteira, cola no chat do agente, e ele tem tudo: contexto, arquivos, mudança, validação.

**Convenções:**
- Cada tarefa tem ID (`R0.1`, `R1.2`, …), **Contexto**, **Arquivos**, **Mudança**, **Validação**, **Depende de**.
- Cada tarefa é um PR.
- Objetivo: remover dependência de IA (Groq), transformar em endpoints estruturados com código puro.

**Ordem crítica:** Sprint 0 remove a IA — **não pular**. Depois a ordem pode ser flexibilizada.

---

## Sprint 0 — CRÍTICO (4.5h)

> Objetivo: remover IA (Groq) do backend e criar camada de serviço com endpoints estruturados.

### R0.1 — Create `backend/services/rostering_service.py` (Service Layer)

**Contexto:**
Hoje `backend/services/ai_rostering.py` (598 linhas) orquestra tudo com Groq function calling. A lógica das 4 tools (get_doctor_schedule, get_available_doctors, request_shift_swap, get_swap_requests) está misturada com IA, system prompt, PII scrubber e function calling loop. Precisa extrair a lógica pura em `RosteringService` — uma classe sem Groq, determinística, testável.

**Arquivos:**
- `backend/services/rostering_service.py` (criar — ~250 linhas)

**Mudança:**
Criar classe `RosteringService(hospital_id, user_id=None)` com 5 métodos async + 1 helper:

```python
class RosteringService:
    """Pure rostering logic — NO AI, NO function calling"""
    
    def __init__(self, hospital_id: str, user_id: str = None):
        self.hospital_id = hospital_id
        self.user_id = user_id
        self.db = Database.get_client()
    
    async def get_doctor_schedule(
        self, doctor_id: str, start_date: str, end_date: str
    ) -> List[Dict[str, Any]]:
        """Fetch scheduled shifts for doctor (date range)"""
        # Copy from ai_rostering.py:261-284
        # Hospital isolation: check schedules.hospital_id == self.hospital_id
        # Return: [{slot_id, slot_date, shift, notes, week_start}, ...]
    
    async def get_available_doctors(
        self, slot_date: str, shift: str
    ) -> List[Dict[str, Any]]:
        """List doctors NOT already scheduled + credential validation"""
        # Copy from ai_rostering.py:286-341
        # Filter: all active doctors in hospital, exclude busy IDs, check credentials
        # Return: [{doctor_id, full_name, email}, ...]
    
    async def request_shift_swap(
        self, requester_id: str, slot_id: str, target_doctor_id: str, reason: str = None
    ) -> Dict[str, Any]:
        """Create pending shift swap request"""
        # Copy from ai_rostering.py:343-414
        # Validations: slot belongs to requester, no pending swap exists, credential check
        # Return: {swap_request_id, status: "pending", message} or {error}
    
    async def get_swap_requests(
        self, requester_id: str, status: str = "all"
    ) -> List[Dict[str, Any]]:
        """Fetch doctor's swap requests"""
        # Copy from ai_rostering.py:416-425
        # Return: [{id, status, reason, created_at, target_id, slot_id}, ...]
    
    async def _check_credentials(
        self, doctor_id: str, track_id: str
    ) -> tuple[bool, str]:
        """Validate doctor holds certification for track"""
        # Copy from ai_rostering.py:173-242
        # Return: (passed: bool, reason: str)
```

**Validação:**
```bash
# Unit tests (will create in R2.1)
pytest backend/tests/test_rostering_service.py::TestGetDoctorSchedule -v
pytest backend/tests/test_rostering_service.py::TestGetAvailableDoctors -v
pytest backend/tests/test_rostering_service.py::TestRequestShiftSwap -v
pytest backend/tests/test_rostering_service.py::TestGetSwapRequests -v
pytest backend/tests/test_rostering_service.py::TestCheckCredentials -v

# All pass without errors
```

**Depende de:** nenhum.

---

### R0.2 — Refactor `backend/api/routes/rostering.py` (Remove IA, Add Structured Endpoints)

**Contexto:**
`backend/api/routes/rostering.py` (367 linhas) tem `POST /chat` que enfileira IA via Celery. Precisa remover esse endpoint + `GET /tasks/{id}` de polling e criar 3 novos endpoints estruturados: `GET /schedule`, `GET /available-doctors`, `POST /swaps`. Todos integrados com `RosteringService` novo.

**Arquivos:**
- `backend/api/routes/rostering.py` (refactor — remover 60+ linhas, adicionar ~100)

**Mudança:**

1. **DELETE (lines 145-188):**
```python
# Remove:
@router.post("/chat")  # 44 linhas
@router.get("/tasks/{task_id}")  # 33 linhas
# Models: ChatMessage, ChatRequest, ChatResponse, TaskAccepted, TaskStatusResponse
# Imports: from tasks.ai_tasks import rostering_chat_task
#         from celery.result import AsyncResult
#         from core.celery_app import celery_app
```

2. **ADD (new endpoints):**
```python
class CreateSwapRequest(BaseModel):
    slot_id: UUID
    target_doctor_id: UUID
    reason: Optional[str] = None

@router.get("/schedule", response_model=List[Dict[str, Any]])
async def get_doctor_schedule(
    doctor_id: Optional[str] = Query(None),
    start_date: str = Query(..., description="YYYY-MM-DD"),
    end_date: str = Query(..., description="YYYY-MM-DD"),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """Fetch doctor's scheduled shifts between dates.
    
    Authorization: doctors see own schedule, managers see all.
    """
    if not doctor_id:
        doctor_id = current_user["user_id"]
    
    if current_user["role"] == "doctor" and doctor_id != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    
    from services.rostering_service import RosteringService
    service = RosteringService(hospital_id=current_user["hospital_id"])
    return await service.get_doctor_schedule(doctor_id, start_date, end_date)

@router.get("/available-doctors", response_model=List[Dict[str, Any]])
async def get_available_doctors(
    slot_date: str = Query(..., description="YYYY-MM-DD"),
    shift: str = Query(..., description="morning|afternoon|night"),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """List doctors available for date+shift."""
    if shift not in ["morning", "afternoon", "night"]:
        raise HTTPException(status_code=400, detail="Invalid shift")
    
    from services.rostering_service import RosteringService
    service = RosteringService(hospital_id=current_user["hospital_id"])
    return await service.get_available_doctors(slot_date, shift)

@router.post("/swaps", response_model=Dict[str, Any])
async def create_swap_request(
    body: CreateSwapRequest,
    current_user: dict = Depends(get_current_user),
) -> Dict[str, Any]:
    """Create pending shift swap request (manager approval needed)."""
    from services.rostering_service import RosteringService
    service = RosteringService(hospital_id=current_user["hospital_id"])
    
    result = await service.request_shift_swap(
        requester_id=current_user["user_id"],
        slot_id=str(body.slot_id),
        target_doctor_id=str(body.target_doctor_id),
        reason=body.reason
    )
    
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])
    
    return result
```

3. **KEEP (no changes):**
```python
@router.get("/swaps")  # lines 226-263 — MANTER
@router.patch("/swaps/{swap_id}/approve")  # lines 266-331 — MANTER
@router.patch("/swaps/{swap_id}/reject")  # lines 334-366 — MANTER
```

**Validação:**
```bash
# Test new endpoints locally
curl -H "Authorization: Bearer <token>" \
  "http://localhost:8000/api/rostering/schedule?doctor_id=<id>&start_date=2026-04-29&end_date=2026-05-15"
# Returns: [{slot_id, slot_date, shift, notes, week_start}, ...]

curl -H "Authorization: Bearer <token>" \
  "http://localhost:8000/api/rostering/available-doctors?slot_date=2026-05-10&shift=morning"
# Returns: [{doctor_id, full_name, email}, ...]

curl -X POST -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"slot_id": "<uuid>", "target_doctor_id": "<uuid>", "reason": "..."}'  \
  "http://localhost:8000/api/rostering/swaps"
# Returns: {swap_request_id, status: "pending", message}

# Existing endpoints still work
curl -H "Authorization: Bearer <token>" \
  "http://localhost:8000/api/rostering/swaps"
# Returns: [{id, hospital_id, requester_id, target_id, ...}, ...]
```

**Depende de:** R0.1 (RosteringService criada).

---

### R0.3 — Remove Celery Task `rostering_chat_task` from `backend/tasks/ai_tasks.py`

**Contexto:**
`backend/tasks/ai_tasks.py` (352 linhas) tem `rostering_chat_task` (lines 160-213) que enfileira a IA. Remover. Manter outras 5 tasks (embed_*, cdss_*, recommend_*, assistant_*).

**Arquivos:**
- `backend/tasks/ai_tasks.py` (modify — remove 54 linhas)

**Mudança:**
```python
# DELETE lines 160-213:
# @celery_app.task(
#     bind=True,
#     name="tasks.rostering_chat",
#     ...
# )
# def rostering_chat_task(...):
#     ...

# KEEP everything else:
# - embed_single_lesson_task ✓
# - embed_all_lessons_task ✓
# - cdss_ask_task ✓
# - recommend_lessons_task ✓
# - assistant_chat_task ✓
```

**Validação:**
```bash
# Verify no references to rostering_chat_task
grep -rn "rostering_chat_task" backend/ --exclude-dir=.venv
# Output: (empty)

# Verify other tasks still importable
python -c "from backend.tasks.ai_tasks import embed_single_lesson_task, cdss_ask_task, recommend_lessons_task, assistant_chat_task; print('OK')"
```

**Depende de:** nenhum.

---

### R0.4 — Delete `backend/services/ai_rostering.py`

**Contexto:**
File 598 linhas - agora não é mais usado. Guardar um backup em git history mas remover.

**Arquivos:**
- `backend/services/ai_rostering.py` (delete)

**Mudança:**
```bash
rm backend/services/ai_rostering.py
```

**Validação:**
```bash
# Verify no imports
grep -rn "ai_rostering\|AIRosteringService" backend/ --exclude-dir=.venv --include='*.py'
# Output: (empty)

# Verify file gone
ls -la backend/services/ai_rostering.py
# Output: cannot access (expected)
```

**Depende de:** R0.1, R0.2, R0.3.

---

## Sprint 1 — ALTO (7h)

> Objetivo: criar UI frontend com componentes e integração com novos endpoints.

### R1.1 — Create `frontend/components/rostering/MyScheduleTable.tsx`

**Contexto:**
Frontend precisa de tabela mostrando plantões do médico. Nova UI em lugar do "Em manutenção".

**Arquivos:**
- `frontend/components/rostering/MyScheduleTable.tsx` (criar — ~150 linhas)

**Mudança:**
```typescript
import { DashboardLayout } from '@/components/DashboardLayout';
import { useEffect, useState } from 'react';
import { useRostering } from '@/hooks/useRostering';

interface MyScheduleTableProps {
  doctorId: string;
  hospitalId: string;
  onSwapClick: (slotId: string, slotDate: string, shift: string) => void;
}

export function MyScheduleTable({ doctorId, hospitalId, onSwapClick }: MyScheduleTableProps) {
  const { getSchedule, loading, error } = useRostering(hospitalId, doctorId);
  const [slots, setSlots] = useState([]);

  useEffect(() => {
    const loadSchedule = async () => {
      const today = new Date();
      const in4weeks = new Date(today.getTime() + 28 * 24 * 60 * 60 * 1000);
      const start = today.toISOString().split('T')[0];
      const end = in4weeks.toISOString().split('T')[0];
      
      const data = await getSchedule(start, end);
      setSlots(data || []);
    };
    loadSchedule();
  }, [doctorId]);

  if (loading) return <div className="p-4">Carregando...</div>;
  if (error) return <div className="p-4 text-red-600">Erro: {error}</div>;

  return (
    <div className="w-full">
      <h2 className="text-xl font-bold mb-4">Meus Plantões</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse border border-gray-300">
          <thead className="bg-gray-100">
            <tr>
              <th className="border p-2 text-left">Data</th>
              <th className="border p-2 text-left">Turno</th>
              <th className="border p-2 text-left">Status</th>
              <th className="border p-2 text-center">Ações</th>
            </tr>
          </thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slot.slot_id} className="border">
                <td className="border p-2">{new Date(slot.slot_date).toLocaleDateString('pt-BR')}</td>
                <td className="border p-2">{slot.shift}</td>
                <td className="border p-2">Confirmado</td>
                <td className="border p-2 text-center">
                  <button
                    onClick={() => onSwapClick(slot.slot_id, slot.slot_date, slot.shift)}
                    className="bg-blue-500 text-white px-3 py-1 rounded text-sm hover:bg-blue-600"
                  >
                    Trocar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {slots.length === 0 && <div className="p-4 text-gray-500">Nenhum plantão nos próximos 4 semanas.</div>}
    </div>
  );
}
```

**Validação:**
```bash
# Component renders without error
npm run dev
# Navigate to /manager/rostering
# Table displays with data
# "Trocar" button calls onSwapClick callback
```

**Depende de:** R1.4 (useRostering hook).

---

### R1.2 — Create `frontend/components/rostering/SwapRequestForm.tsx`

**Contexto:**
Form para solicitar troca. 4 seções: confirmação do plantão, seleção de médico, motivo, botões.

**Arquivos:**
- `frontend/components/rostering/SwapRequestForm.tsx` (criar — ~200 linhas)

**Mudança:**
Criar form com:
- Read-only fields (data, turno do plantão)
- Dropdown para médicos disponíveis (fetch GET `/api/rostering/available-doctors`)
- Textarea para motivo
- Submit/Cancel buttons
- Loading state durante POST
- Success/error messages

Integração:
```typescript
const onSubmit = async (e) => {
  e.preventDefault();
  const result = await createSwapRequest(slotId, targetDoctorId, reason);
  if (result.swap_request_id) {
    toast.success("Pedido criado e enviado para aprovação");
    onSuccess?.();
  } else {
    toast.error("Erro: " + result.error);
  }
};
```

**Validação:**
```bash
# Form displays correctly
# Available doctors dropdown loads
# Submit disabled until target doctor selected
# POST /api/rostering/swaps called with correct params
# Success toast shows on creation
```

**Depende de:** R1.4 (useRostering hook), R0.2 (endpoints).

---

### R1.3 — Create `frontend/components/rostering/SwapHistoryTable.tsx`

**Contexto:**
Tabela mostrando histórico de trocas solicitadas (pending, approved, rejected).

**Arquivos:**
- `frontend/components/rostering/SwapHistoryTable.tsx` (criar — ~120 linhas)

**Mudança:**
Tabela com:
- Columns: Data Solicitação | Status | Médico Alvo | Data do Plantão | Ações
- Status filter (buttons: Todos, Pendentes, Aprovados, Rejeitados)
- Fetch GET `/api/rostering/swaps?status=X`
- Status badges (colors: pending=yellow, approved=green, rejected=red)

**Validação:**
```bash
# Table displays with correct status colors
# Filter buttons work
# GET /api/rostering/swaps called with correct status param
```

**Depende de:** R1.4 (useRostering hook), R0.2 (endpoints).

---

### R1.4 — Create `frontend/hooks/useRostering.ts`

**Contexto:**
Custom hook com todas as chamadas API do rostering. Centraliza lógica de fetch, loading, error.

**Arquivos:**
- `frontend/hooks/useRostering.ts` (criar — ~100 linhas)

**Mudança:**
```typescript
export function useRostering(hospitalId: string, doctorId?: string) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getSchedule = async (startDate: string, endDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/rostering/schedule?doctor_id=${doctorId || 'self'}&start_date=${startDate}&end_date=${endDate}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(await res.text());
      return await res.json();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  const getAvailableDoctors = async (slotDate: string, shift: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/rostering/available-doctors?slot_date=${slotDate}&shift=${shift}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(await res.text());
      return await res.json();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  const createSwapRequest = async (slotId: string, targetDoctorId: string, reason?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/rostering/swaps`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot_id: slotId, target_doctor_id: targetDoctorId, reason })
      });
      if (!res.ok) throw new Error(await res.text());
      return await res.json();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  const getSwapRequests = async (status?: string) => {
    setLoading(true);
    setError(null);
    try {
      const url = `/api/rostering/swaps${status ? `?status=${status}` : ''}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(await res.text());
      return await res.json();
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  return { getSchedule, getAvailableDoctors, createSwapRequest, getSwapRequests, loading, error };
}
```

**Validação:**
```bash
# Hook exports all 4 functions
# Each function handles loading/error states
# API calls use correct endpoints
```

**Depende de:** nenhum.

---

### R1.5 — Refactor `frontend/app/manager/rostering/page.tsx`

**Contexto:**
Remove "Em manutenção" e integra 3 componentes em abas.

**Arquivos:**
- `frontend/app/manager/rostering/page.tsx` (refactor — 28 → ~120 linhas)

**Mudança:**
```typescript
'use client';

import { DashboardLayout } from '@/components/DashboardLayout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { MyScheduleTable } from '@/components/rostering/MyScheduleTable';
import { SwapRequestForm } from '@/components/rostering/SwapRequestForm';
import { SwapHistoryTable } from '@/components/rostering/SwapHistoryTable';
import { useState } from 'react';
import { useAuthContext } from '@/lib/contexts/AuthContext';

export default function RosteringPage() {
  const { user } = useAuthContext();
  const [selectedSlot, setSelectedSlot] = useState<{id: string, date: string, shift: string} | null>(null);

  if (!user) return null;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Gestão de Plantões</h1>
          <p className="text-gray-500 mt-1">Consulte seus plantões e solicite trocas</p>
        </div>

        <Tabs defaultValue="schedule" className="w-full">
          <TabsList>
            <TabsTrigger value="schedule">Meus Plantões</TabsTrigger>
            <TabsTrigger value="swap">Solicitar Troca</TabsTrigger>
            <TabsTrigger value="history">Histórico de Trocas</TabsTrigger>
          </TabsList>

          <TabsContent value="schedule">
            <MyScheduleTable
              doctorId={user.id}
              hospitalId={user.hospital_id}
              onSwapClick={(slotId, date, shift) => {
                setSelectedSlot({ id: slotId, date, shift });
                // Navigate to swap tab (imperative)
                document.querySelector('[value="swap"]')?.click();
              }}
            />
          </TabsContent>

          <TabsContent value="swap">
            {selectedSlot ? (
              <SwapRequestForm
                doctorId={user.id}
                hospitalId={user.hospital_id}
                slotId={selectedSlot.id}
                slotDate={selectedSlot.date}
                shiftType={selectedSlot.shift}
                onSuccess={() => {
                  setSelectedSlot(null);
                  // Switch to history tab
                  document.querySelector('[value="history"]')?.click();
                }}
                onCancel={() => setSelectedSlot(null)}
              />
            ) : (
              <p className="text-gray-500 text-center py-8">
                Selecione um plantão da aba "Meus Plantões" para solicitar troca
              </p>
            )}
          </TabsContent>

          <TabsContent value="history">
            <SwapHistoryTable doctorId={user.id} hospitalId={user.hospital_id} />
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
```

**Validação:**
```bash
# npm run dev
# Navigate to /manager/rostering
# 3 tabs display correctly
# Tab switching works
# All components render without errors
# User can interact with all sections
```

**Depende de:** R1.1, R1.2, R1.3, R1.4.

---

## Sprint 2 — TESTES (7h)

> Objetivo: tests unit, integration, E2E.

### R2.1 — Create Unit Tests `backend/tests/test_rostering_service.py`

**Contexto:**
Test each method of RosteringService.

**Arquivos:**
- `backend/tests/test_rostering_service.py` (criar — ~250 linhas)

**Mudança:**
Tests com mocks de Supabase:
- `test_get_doctor_schedule_valid()`
- `test_get_doctor_schedule_empty()`
- `test_get_available_doctors_valid()`
- `test_get_available_doctors_filters_scheduled()`
- `test_get_available_doctors_filters_credentials()`
- `test_request_shift_swap_valid()`
- `test_request_shift_swap_invalid_slot()`
- `test_request_shift_swap_credential_check_fails()`
- `test_request_shift_swap_duplicate_pending()`
- `test_get_swap_requests_all()`
- `test_get_swap_requests_filtered_pending()`
- `test_check_credentials_pass()`
- `test_check_credentials_fail()`

**Validação:**
```bash
pytest backend/tests/test_rostering_service.py -v --cov=backend/services/rostering_service
# Output: all tests PASSED
# Coverage: ≥85%
```

**Depende de:** R0.1 (RosteringService exists).

---

### R2.2 — Create Integration Tests `backend/tests/test_rostering_routes.py`

**Contexto:**
Test HTTP endpoints (request/response).

**Arquivos:**
- `backend/tests/test_rostering_routes.py` (criar — ~200 linhas)

**Mudança:**
Tests com TestClient:
- `test_get_schedule_endpoint_doctor()`
- `test_get_schedule_endpoint_manager()`
- `test_get_schedule_unauthorized()`
- `test_get_schedule_invalid_dates()`
- `test_get_available_doctors_endpoint()`
- `test_get_available_doctors_invalid_shift()`
- `test_create_swap_request_endpoint()`
- `test_create_swap_request_unauthorized()`
- `test_list_swaps_endpoint()`
- `test_approve_swap_endpoint()`
- `test_reject_swap_endpoint()`

**Validação:**
```bash
pytest backend/tests/test_rostering_routes.py -v --cov=backend/api/routes/rostering
# Output: all tests PASSED
# Coverage: ≥80%
```

**Depende de:** R0.2 (endpoints exist).

---

### R2.3 — Create E2E Tests `frontend/e2e/rostering.spec.ts` (Playwright)

**Contexto:**
Test full user flow (login → view schedule → request swap → check history).

**Arquivos:**
- `frontend/e2e/rostering.spec.ts` (criar — ~200 linhas)

**Mudança:**
Scenarios:
- `test('doctor can view schedule')`
- `test('doctor can request swap')`
- `test('manager can see all swaps')`
- `test('invalid swap shows error')`
- `test('form validation works')`
- `test('mobile responsive')`
- `test('loading states display')`

```typescript
test('doctor can request swap', async ({ page, context }) => {
  // Login as doctor
  await page.goto('/login');
  // Fill credentials, submit
  // Navigate to /manager/rostering
  // Click "Trocar" button
  // Fill form
  // Submit
  // Check success message
  // Verify in history
});
```

**Validação:**
```bash
npx playwright test frontend/e2e/rostering.spec.ts
# Output: all tests PASSED
# Mobile tests PASSED
```

**Depende de:** R1.5 (UI pages exist).

---

### R2.4 — Verify Zero Groq References

**Contexto:**
Ensure IA is completely removed.

**Arquivos:**
- N/A (verificação)

**Mudança:**
```bash
# Verify no Groq references
grep -rn "groq\|Groq\|groq_api_key\|openai\|OpenAI" backend/ frontend/ \
  --exclude-dir=node_modules --exclude-dir=.venv --include='*.py' --include='*.ts' --include='*.tsx'

# Expected: ZERO matches (except in comments about removal)
```

**Validação:**
```bash
# Command above returns empty (or only comments about "removed")
# Verify imports removed:
grep -rn "from services.ai_rostering\|AIRosteringService" backend/
# Expected: empty

# Verify task removed:
grep -rn "rostering_chat_task" backend/
# Expected: empty
```

**Depende de:** R0.2, R0.3, R0.4.

---

## Cross-sprint — Ordem sugerida

```
R0.1  ─┐
R0.2   │
R0.3   ├── Sprint 0 (4.5h) — Backend
R0.4  ─┘

R1.1  ─┐
R1.2   │
R1.3   ├── Sprint 1 (7h) — Frontend
R1.4   │
R1.5  ─┘

R2.1  ─┐
R2.2   │
R2.3   ├── Sprint 2 (7h) — Tests
R2.4  ─┘
```

---

## Como jogar pro IDE agent

Pra cada tarefa:

1. Abre o chat do agente na IDE.
2. Cola o bloco **inteiro** (ID + Contexto + Arquivos + Mudança + Validação).
3. Acrescenta a linha final: *"Siga exatamente o escopo. Não refatore fora dos arquivos listados. Rode a validação no final e me mostra o output."*
4. Revisa o diff antes do commit.
5. Abre PR com o ID da tarefa no título: `[R0.1] Create RosteringService without AI`.

**Anti-pattern:** não pedir pro agente fazer duas tarefas no mesmo prompt — ele mistura contexto e a validação vira impossível de isolar.

---

## Resumo numérico

| Sprint | Tarefas | Horas estimadas | Risco |
|---|---|---|---|
| 0 | 4 | 4.5 | **Crítico** — remove IA do core |
| 1 | 5 | 7 | Alto — UI precisa ser responsiva |
| 2 | 4 | 7 | Médio — testes |
| **Total** | **13** | **18.5h** | |

---

**Timeline realista:**
```
Segunda:  R0.1 + R0.2 + R0.3 + R0.4  (4.5h)
Terça:    R1.1 + R1.2 + R1.3         (3h)
Quarta:   R1.4 + R1.5                (2h)
Quinta:   R2.1 + R2.2                (4h)
Sexta:    R2.3 + R2.4 + validação    (3h)

Total: ~18.5h = 1 dev, ~1 semana
```

---

**Created:** 2026-04-29  
**Status:** ✅ READY FOR IDE AGENT EXECUTION  
**Modelo:** Par with SPEC_SPRINTS (Oslo/SL Academy)
