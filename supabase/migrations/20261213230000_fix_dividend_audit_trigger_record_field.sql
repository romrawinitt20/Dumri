-- Fix PL/pgSQL runtime error `record "new" has no field "id"` (and `"user_id"`)
-- in `public.fn_log_dividend_audit()` caused by PL/pgSQL binding all branches of a
-- single `CASE WHEN ... THEN NEW.id ELSE NEW.user_id END` expression simultaneously.
-- Also fix C-style `%.3f%%` format placeholder inside `public.fn_validate_total_share_percent()`.

CREATE OR REPLACE FUNCTION public.fn_log_dividend_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_entity_type TEXT := CASE WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN 'policy' ELSE 'shareholder' END;
  v_entity_id TEXT;
  v_new_json JSONB;
  v_old_json JSONB;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_new_json := to_jsonb(NEW);
    v_entity_id := CASE
      WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN COALESCE(v_new_json->>'id', '1')
      ELSE COALESCE(v_new_json->>'user_id', '')
    END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'create', auth.uid(), NULL, v_new_json);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);
    v_entity_id := CASE
      WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN COALESCE(v_new_json->>'id', '1')
      ELSE COALESCE(v_new_json->>'user_id', '')
    END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'update', auth.uid(), v_old_json, v_new_json);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_old_json := to_jsonb(OLD);
    v_entity_id := CASE
      WHEN TG_TABLE_NAME = 'dividend_policy_settings' THEN COALESCE(v_old_json->>'id', '1')
      ELSE COALESCE(v_old_json->>'user_id', '')
    END;
    INSERT INTO public.dividend_policy_audit_logs (entity_type, entity_id, action, actor_auth_uid, before_snapshot, after_snapshot)
    VALUES (v_entity_type, v_entity_id, 'delete', auth.uid(), v_old_json, NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validate_total_share_percent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_founder NUMERIC(10, 3) := 0;
  v_investors NUMERIC(10, 3) := 0;
  v_total NUMERIC(10, 3) := 0;
BEGIN
  IF TG_TABLE_NAME = 'investor_shareholders' THEN
    SELECT COALESCE(founder_share_percent, 0) INTO v_founder
    FROM public.dividend_policy_settings
    WHERE id = 1;

    SELECT COALESCE(SUM(share_percent), 0) INTO v_investors
    FROM public.investor_shareholders
    WHERE is_active = TRUE AND user_id <> COALESCE(NEW.user_id, -1);

    v_total := v_founder + v_investors + CASE WHEN NEW.is_active THEN COALESCE(NEW.share_percent, 0) ELSE 0 END;
    NEW.updated_at := now();
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  ELSE
    SELECT COALESCE(SUM(share_percent), 0) INTO v_investors
    FROM public.investor_shareholders
    WHERE is_active = TRUE;

    v_total := COALESCE(NEW.founder_share_percent, 0) + v_investors;
    NEW.updated_at := now();
    NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  END IF;

  IF v_total > 100.000 THEN
    RAISE EXCEPTION 'สัดส่วนหุ้นรวมทั้งหมด (%) เกิน 100%% ไม่ได้', to_char(v_total, 'FM999990.##') || '%';
  END IF;

  RETURN NEW;
END;
$$;
