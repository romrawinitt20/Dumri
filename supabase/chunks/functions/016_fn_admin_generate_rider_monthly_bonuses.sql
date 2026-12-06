CREATE OR REPLACE FUNCTION public.fn_admin_generate_rider_monthly_bonuses(p_period_start date, p_period_end date)
 RETURNS TABLE(period_id bigint, rider_id bigint, qualifying_order_count integer, bonus_amount numeric, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'ช่วงวันที่ไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_period_start <> date_trunc('month', p_period_start)::date
     OR p_period_end <> (date_trunc('month', p_period_start) + interval '1 month - 1 day')::date THEN
    RAISE EXCEPTION 'กรุณาระบุช่วงเต็มเดือนปฏิทิน' USING ERRCODE = '22023';
  END IF;

  v_start := p_period_start::timestamp AT TIME ZONE 'Asia/Bangkok';
  v_end := (p_period_end + 1)::timestamp AT TIME ZONE 'Asia/Bangkok';

  -- Create one draft period per rider. Never modify a period already marked paid.
  INSERT INTO public.rider_bonus_periods(rider_id, period_start, period_end, created_by)
  SELECT rp.user_id, p_period_start, p_period_end, v_me
  FROM public.rider_profiles rp
  JOIN public.users u ON u.id = rp.user_id AND u.role = 'rider'::public.user_role
  ON CONFLICT (rider_id, period_start, period_end) DO NOTHING;

  -- For each rider, rank all paid, delivered orders per local calendar day.
  -- Only orders 21+ of that day with total >= 100 THB qualify for a 0.50 THB bonus.
  WITH ranked AS (
    SELECT o.id AS order_id, o.rider_id, o.delivered_at, o.total_amount,
           row_number() OVER (
             PARTITION BY o.rider_id, (o.delivered_at AT TIME ZONE 'Asia/Bangkok')::date
             ORDER BY o.delivered_at, o.id
           )::integer AS daily_order_number
    FROM public.orders o
    WHERE o.status = 'delivered'::public.order_status
      AND o.payment_status = 'paid'::public.payment_status
      AND o.rider_id IS NOT NULL
      AND o.delivered_at >= v_start AND o.delivered_at < v_end
  ),
  eligible AS (
    SELECT r.* FROM ranked r
    JOIN public.rider_bonus_periods bp
      ON bp.rider_id = r.rider_id
     AND bp.period_start = p_period_start AND bp.period_end = p_period_end
     AND bp.status = 'draft'
    WHERE r.daily_order_number > 20 AND r.total_amount >= 100
      AND NOT EXISTS (
        SELECT 1 FROM public.rider_bonus_orders bo WHERE bo.order_id = r.order_id
      )
  )
  INSERT INTO public.rider_bonus_orders(
    bonus_period_id, rider_id, order_id, delivered_at, order_total, daily_order_number, bonus_amount
  )
  SELECT bp.id, e.rider_id, e.order_id, e.delivered_at, e.total_amount, e.daily_order_number, 0.50
  FROM eligible e
  JOIN public.rider_bonus_periods bp
    ON bp.rider_id = e.rider_id
   AND bp.period_start = p_period_start AND bp.period_end = p_period_end
   AND bp.status = 'draft'
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.rider_bonus_periods bp
  SET qualifying_order_count = x.cnt,
      bonus_amount = x.total,
      updated_at = now()
  FROM (
    SELECT bp2.id,
           count(bo.id)::integer AS cnt,
           COALESCE(sum(bo.bonus_amount),0)::numeric(12,2) AS total
    FROM public.rider_bonus_periods bp2
    LEFT JOIN public.rider_bonus_orders bo ON bo.bonus_period_id = bp2.id
    WHERE bp2.period_start = p_period_start AND bp2.period_end = p_period_end
      AND bp2.status = 'draft'
    GROUP BY bp2.id
  ) x
  WHERE bp.id = x.id AND bp.status = 'draft';

  RETURN QUERY
  SELECT bp.id, bp.rider_id, bp.qualifying_order_count, bp.bonus_amount, bp.status
  FROM public.rider_bonus_periods bp
  WHERE bp.period_start = p_period_start AND bp.period_end = p_period_end
  ORDER BY bp.rider_id;
END;
$function$
;
