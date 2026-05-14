-- Sprint 3 Fix: Adicionar policy de UPDATE para schedule_slots.
-- Necessária para que gestores (e o sistema de auto-aprovação) possam reassinar
-- doctor_id quando uma troca de plantão é aprovada.
-- Sem esta policy, UPDATE com JWT de usuário era silenciosamente ignorado
-- (RLS habilitado sem policy de UPDATE = operação bloqueada).

-- Managers podem atualizar slots do seu hospital (aprovação de trocas, correções)
CREATE POLICY "Managers can update slots"
  ON schedule_slots FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
        AND public.is_manager()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
    )
  );
