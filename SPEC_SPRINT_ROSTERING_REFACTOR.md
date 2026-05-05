# SPEC SPRINT: Transformação Escala (IA → Código)

## Metadados
- **Project:** Oslo - Intelligent Rostering
- **Sprint:** REFACTOR_ROSTERING_REMOVE_AI
- **Objetivo:** Remover dependência de IA (Groq), transformar em endpoints estruturados
- **Timeline:** 18-20 horas (3 fases)
- **Prioridade:** HIGH
- **Owner:** Pablo
- **Status:** BACKLOG → IN_PROGRESS

---

## FASE 1: BACKEND REFACTOR (4.5h)

### Task 1.1: Create Service Layer
**File:** `backend/services/rostering_service.py`  
**Type:** CREATE  
**Effort:** 1.5h  

**Description:**
Extract rostering logic from AI function calling into pure Python service methods.

**Acceptance Criteria:**
- [ ] Create `RosteringService` class with constructor(hospital_id, user_id=None)
- [ ] Implement `get_doctor_schedule(doctor_id, start_date, end_date)` method
- [ ] Implement `get_available_doctors(slot_date, shift)` method
- [ ] Implement `request_shift_swap(requester_id, slot_id, target_doctor_id, reason=None)` method
- [ ] Implement `get_swap_requests(requester_id, status="all")` method
- [ ] Implement `_check_credentials(doctor_id, track_id)` helper method
- [ ] All methods are async
- [ ] Full docstrings with type hints
- [ ] No Groq imports
- [ ] Unit tests pass locally

**Source Code Locations:**
- Copy logic from: `backend/services/ai_rostering.py` lines 261-425
- Copy validation from: `backend/services/ai_rostering.py` lines 173-242
- Database calls: Use Supabase client via `Database.get_client()`

**Testing:**
```bash
pytest backend/tests/test_rostering_service.py -v
```

---

### Task 1.2: Refactor Endpoints
**File:** `backend/api/routes/rostering.py`  
**Type:** MODIFY  
**Effort:** 2h  

**Changes Required:**

#### DELETE (lines 145-188):
```python
@router.post("/chat")  # DELETE
@router.get("/tasks/{task_id}")  # DELETE
# Models: ChatMessage, ChatRequest, ChatResponse, TaskAccepted, TaskStatusResponse
```

#### ADD:
```python
@router.get("/schedule")
async def get_doctor_schedule(
    doctor_id: Optional[str] = Query(None),
    start_date: str = Query(...),
    end_date: str = Query(...),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    Fetch doctor schedule between dates.
    
    Query params:
    - doctor_id: UUID (default: current user)
    - start_date: YYYY-MM-DD (required)
    - end_date: YYYY-MM-DD (required)
    
    Authorization: doctors see own schedule, managers see all
    """
    if not doctor_id:
        doctor_id = current_user["user_id"]
    
    if current_user["role"] == "doctor" and doctor_id != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    
    from services.rostering_service import rostering_service
    service = rostering_service(hospital_id=current_user["hospital_id"])
    
    return await service.get_doctor_schedule(doctor_id, start_date, end_date)


@router.get("/available-doctors")
async def get_available_doctors(
    slot_date: str = Query(...),
    shift: str = Query(...),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    List doctors available for date+shift.
    
    Filters out: already scheduled, lacking credentials
    """
    if shift not in ["morning", "afternoon", "night"]:
        raise HTTPException(status_code=400, detail="Invalid shift")
    
    from services.rostering_service import rostering_service
    service = rostering_service(hospital_id=current_user["hospital_id"])
    
    return await service.get_available_doctors(slot_date, shift)


@router.post("/swaps")
async def create_swap_request(
    body: CreateSwapRequest,
    current_user: dict = Depends(get_current_user),
) -> Dict[str, Any]:
    """Create pending swap request."""
    from services.rostering_service import rostering_service
    service = rostering_service(hospital_id=current_user["hospital_id"])
    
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

#### KEEP (no changes):
```python
@router.get("/swaps")  # KEEP
@router.patch("/swaps/{swap_id}/approve")  # KEEP
@router.patch("/swaps/{swap_id}/reject")  # KEEP
```

#### ADD Model:
```python
class CreateSwapRequest(BaseModel):
    slot_id: UUID
    target_doctor_id: UUID
    reason: Optional[str] = None
```

#### REMOVE Imports:
```python
# Remove:
from tasks.ai_tasks import rostering_chat_task
from celery.result import AsyncResult
from core.celery_app import celery_app
```

**Acceptance Criteria:**
- [ ] POST /chat endpoint removed
- [ ] GET /tasks/{id} endpoint removed
- [ ] GET /schedule endpoint works
- [ ] GET /available-doctors endpoint works
- [ ] POST /swaps endpoint works
- [ ] All GET/PATCH endpoints still work
- [ ] Authorization checks in place
- [ ] Error handling for invalid shifts
- [ ] Integration tests pass

**Testing:**
```bash
pytest backend/tests/test_rostering_routes.py -v
```

---

### Task 1.3: Remove Celery Task
**File:** `backend/tasks/ai_tasks.py`  
**Type:** MODIFY  
**Effort:** 0.5h  

**Changes:**
- [ ] Delete function `rostering_chat_task` (lines 160-213)
- [ ] Keep all other tasks (embed_*, cdss_*, recommend_*, assistant_*)
- [ ] Verify no other files import `rostering_chat_task`

**Testing:**
```bash
grep -r "rostering_chat_task" backend/ --exclude-dir=.venv
# Should return: 0 results
```

---

### Task 1.4: Delete Legacy AI Service
**File:** `backend/services/ai_rostering.py`  
**Type:** DELETE  
**Effort:** 0.25h  

**Changes:**
- [ ] Verify no imports of this file in codebase
- [ ] Delete entire file (598 lines)
- [ ] Verify tests still pass

**Verification:**
```bash
grep -r "ai_rostering" backend/ --exclude-dir=.venv
# Should return: 0 results
```

---

## FASE 2: FRONTEND (7h)

### Task 2.1: Create Schedule Table Component
**File:** `frontend/components/rostering/MyScheduleTable.tsx`  
**Type:** CREATE  
**Effort:** 1.5h  

**Acceptance Criteria:**
- [ ] Component displays doctor's schedule (next 4 weeks)
- [ ] Columns: Data | Turno | Status | Ações
- [ ] "Trocar" button on each row
- [ ] Loading state
- [ ] Error handling
- [ ] Calls `GET /api/rostering/schedule`
- [ ] Responsive design (mobile-friendly)
- [ ] Uses shadcn/ui Table or TanStack React Table

---

### Task 2.2: Create Swap Form Component
**File:** `frontend/components/rostering/SwapRequestForm.tsx`  
**Type:** CREATE  
**Effort:** 2h  

**Acceptance Criteria:**
- [ ] 4 sections:
  1. Slot confirmation (read-only)
  2. Target doctor selection (dropdown from `/available-doctors`)
  3. Reason (textarea, optional)
  4. Actions (Submit, Cancel buttons)
- [ ] Form validation
- [ ] Loading state during submission
- [ ] Success/error messages
- [ ] POST `/api/rostering/swaps` integration
- [ ] Close/reset on success
- [ ] Accessible form labels

---

### Task 2.3: Create Swap History Component
**File:** `frontend/components/rostering/SwapHistoryTable.tsx`  
**Type:** CREATE  
**Effort:** 1.5h  

**Acceptance Criteria:**
- [ ] Displays swap requests (pending, approved, rejected)
- [ ] Columns: Data | Status | Médico Alvo | Data do Plantão | Ações
- [ ] Status filter (buttons or select)
- [ ] Calls `GET /api/rostering/swaps?status=X`
- [ ] Shows correct status badge colors
- [ ] Responsive design
- [ ] Pagination if > 10 items

---

### Task 2.4: Create useRostering Hook
**File:** `frontend/hooks/useRostering.ts`  
**Type:** CREATE  
**Effort:** 1h  

**Acceptance Criteria:**
- [ ] `getSchedule(startDate, endDate)` function
- [ ] `getAvailableDoctors(slotDate, shift)` function
- [ ] `createSwapRequest(slotId, targetDoctorId, reason?)` function
- [ ] `getSwapRequests(status?)` function
- [ ] Loading state management
- [ ] Error state management
- [ ] Return `{ data, loading, error, ...functions }`

---

### Task 2.5: Refactor Main Rostering Page
**File:** `frontend/app/manager/rostering/page.tsx`  
**Type:** MODIFY  
**Effort:** 1h  

**Acceptance Criteria:**
- [ ] Remove "Em manutenção" placeholder
- [ ] Implement Tabs component (Meus Plantões | Solicitar Troca | Histórico)
- [ ] Tab 1: MyScheduleTable
- [ ] Tab 2: SwapRequestForm (pre-populate from selected slot)
- [ ] Tab 3: SwapHistoryTable
- [ ] Auth context integration
- [ ] Responsive layout
- [ ] Loading states on first load

---

## FASE 3: TESTES (7h)

### Task 3.1: Unit Tests Backend
**File:** `backend/tests/test_rostering_service.py`  
**Type:** CREATE  
**Effort:** 2h  

**Tests:**
- [ ] `test_get_doctor_schedule_valid`
- [ ] `test_get_doctor_schedule_empty`
- [ ] `test_get_available_doctors_valid`
- [ ] `test_get_available_doctors_no_availability`
- [ ] `test_request_shift_swap_valid`
- [ ] `test_request_shift_swap_invalid_slot`
- [ ] `test_request_shift_swap_credential_check`
- [ ] `test_request_shift_swap_duplicate_pending`
- [ ] `test_get_swap_requests_all`
- [ ] `test_get_swap_requests_filtered`
- [ ] `test_check_credentials_pass`
- [ ] `test_check_credentials_fail`

**Coverage:** ≥ 85%

---

### Task 3.2: Integration Tests Backend
**File:** `backend/tests/test_rostering_routes.py`  
**Type:** CREATE  
**Effort:** 2h  

**Tests:**
- [ ] `test_get_schedule_endpoint_doctor`
- [ ] `test_get_schedule_endpoint_manager`
- [ ] `test_get_schedule_unauthorized`
- [ ] `test_get_available_doctors_endpoint`
- [ ] `test_get_available_doctors_invalid_shift`
- [ ] `test_create_swap_request_endpoint`
- [ ] `test_create_swap_request_unauthorized`
- [ ] `test_list_swaps_endpoint`
- [ ] `test_approve_swap_endpoint`
- [ ] `test_reject_swap_endpoint`

**Run:**
```bash
pytest backend/tests/test_rostering_routes.py -v --cov=backend/api/routes/rostering
```

---

### Task 3.3: E2E Tests Frontend
**File:** `frontend/e2e/rostering.spec.ts`  
**Type:** CREATE  
**Effort:** 2h  

**Scenarios (Playwright):**
- [ ] Doctor logs in → views schedule
- [ ] Doctor clicks "Trocar" → selects target → submits → sees "pending"
- [ ] Manager approves swap → slot transferred
- [ ] Manager rejects swap → status becomes "rejected"
- [ ] Invalid shift parameter → error message
- [ ] Available doctors list loads correctly
- [ ] Form validation (required fields)
- [ ] Mobile responsiveness

**Run:**
```bash
npx playwright test frontend/e2e/rostering.spec.ts
```

---

### Task 3.4: Data Migration & Validation
**File:** `backend/migrations/archive_rostering_chat.sql`  
**Type:** CREATE  
**Effort:** 1h  

**Actions:**
- [ ] Archive old chat logs (if any) to separate table
- [ ] Verify no data loss
- [ ] Validate foreign key constraints
- [ ] Create rollback script
- [ ] Document migration in CHANGELOG.md

---

## ANTES & DEPOIS

### Antes (com IA):
```
Frontend → POST /api/rostering/chat (user's free-form text)
  ↓
Backend → Celery task (async)
  ↓
Task → Groq API (function calling loop, max 5 iterations)
  ↓
Groq → decides which tools to call
  ↓
Tools → Database queries
  ↓
Response → JSON (reply + tool_calls_made + swap_created)
  ↓
Frontend polls GET /tasks/{id} until ready
```

### Depois (sem IA):
```
Frontend → GET /api/rostering/schedule (structured params)
        → GET /api/rostering/available-doctors (structured params)
        → POST /api/rostering/swaps (structured form)
        → GET /api/rostering/swaps (query param: status)
  ↓
Backend → Routes call RosteringService methods directly
  ↓
Service → Database queries (no IA)
  ↓
Response → JSON (immediate, <500ms)
```

---

## IMPACTO

| Métrica | Antes | Depois | Δ |
|---------|-------|--------|---|
| Code lines (backend) | 1,317 | ~550 | -58% |
| External API calls | Groq ($$) | 0 | -100% |
| Response time | 2-3s | <500ms | -80% |
| Complexity | HIGH | LOW | -70% |
| UX Flexibility | High (NL) | Low (Forms) | -40% |

---

## ROLLOUT PLAN

### Pre-release:
- [ ] Merge Fase 1 to develop
- [ ] Merge Fase 2 to develop
- [ ] Merge Fase 3 tests to develop
- [ ] Deploy to staging

### Staging Testing:
- [ ] Run full E2E test suite
- [ ] Manual testing by PM
- [ ] Load testing (100 concurrent users)
- [ ] Check error logs

### Production:
- [ ] Create feature flag (ROSTERING_NEW_INTERFACE)
- [ ] Canary: 10% users first
- [ ] Monitor metrics (error rate, latency)
- [ ] Canary: 50% users after 1h (no errors)
- [ ] Full rollout: 100%

### Rollback:
- If error rate > 1%: toggle feature flag OFF
- Revert to previous commit
- Investigate in staging

---

## SUCCESS CRITERIA

- ✅ All tests pass (unit + integration + E2E)
- ✅ Error rate < 0.5% in production
- ✅ Average response time < 500ms
- ✅ Zero Groq API calls in logs
- ✅ User feedback: "Simpler UI"
- ✅ No data loss during migration
- ✅ Mobile responsive on iOS/Android

---

## COMMANDS FOR IDE (Claude Code)

### Run All Tests:
```bash
cd backend && pytest -v --cov=api/routes/rostering,services/rostering_service
cd ../frontend && npm run test -- rostering
npx playwright test e2e/rostering.spec.ts
```

### Deploy Staging:
```bash
git checkout develop
git pull origin develop
cd backend && docker build -t rostering:staging .
docker-compose -f docker-compose.staging.yml up -d
cd ../frontend && npm run build && npm run deploy:staging
```

### Verify No Groq Usage:
```bash
grep -r "groq\|Groq\|openai" backend/ frontend/ --exclude-dir=node_modules --exclude-dir=.venv
# Should return 0 results in rostering files
```

---

## REFERENCES

- Original Analysis: `ANALISE_ESCALA_IA_PARA_CODIGO.md`
- Implementation Plan: `PLANO_IMPLEMENTACAO_DETALHADO.md`
- Database Schema: Inferred from Supabase tables
- UI Inspiration: shadcn/ui components

---

**Sprint Master:** Pablo  
**Created:** 2026-04-29  
**Last Updated:** 2026-04-29  
**Status:** READY FOR DEVELOPMENT

