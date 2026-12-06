CREATE OR REPLACE FUNCTION public.fn_admin_financial_reconciliation()
 RETURNS TABLE(check_name text, expected_amount numeric, recorded_amount numeric, difference numeric, check_status text, details text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin();
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH platform_ledger AS (
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE account_code='platform_wallet'),0)::numeric AS wallet,
      COALESCE(SUM(amount) FILTER (WHERE account_code='tax_reserve'),0)::numeric AS tax,
      COALESCE(SUM(amount) FILTER (WHERE account_code='gp_pending_allocation'),0)::numeric AS pending
    FROM public.platform_financial_ledger
  ),
  financial_snapshots AS (
    SELECT
      COALESCE(SUM(wallet_recorded),0)::numeric AS wallet,
      COALESCE(SUM(tax_reserve_recorded),0)::numeric AS tax,
      COALESCE(SUM(unallocated_recorded),0)::numeric AS pending,
      COALESCE(SUM(gp_recorded),0)::numeric AS gp
    FROM public.platform_order_financials
  ),
  qualifying_orders AS (
    SELECT COALESCE(SUM(GREATEST(ROUND(gp_amount,2),0)),0)::numeric AS gp
    FROM public.orders
    WHERE status='delivered'::public.order_status
      AND payment_status='paid'::public.payment_status
      AND gp_excluded=false
  ),
  rider_wallets AS (
    SELECT COALESCE(SUM(balance),0)::numeric AS balance
    FROM public.rider_wallet_accounts
  ),
  rider_transactions AS (
    SELECT COALESCE(SUM(amount),0)::numeric AS balance
    FROM public.rider_wallet_transactions
  ),
  duplicate_cash_debits AS (
    SELECT COUNT(*)::numeric AS n
    FROM (
      SELECT order_id
      FROM public.rider_wallet_transactions
      WHERE transaction_type='cash_order_gp_debit'
      GROUP BY order_id
      HAVING COUNT(*) > 1
    ) d
  ),
  missing_finance_snapshots AS (
    SELECT COUNT(*)::numeric AS n
    FROM public.orders o
    LEFT JOIN public.platform_order_financials f ON f.order_id=o.id
    WHERE o.status='delivered'::public.order_status
      AND o.payment_status='paid'::public.payment_status
      AND o.gp_excluded=false
      AND f.order_id IS NULL
  ),
  rows_to_check AS (
    SELECT 'platform_wallet_ledger_vs_snapshots'::text AS name,
           s.wallet AS expected, l.wallet AS actual,
           'บริษัท: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'::text AS note
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'tax_reserve_ledger_vs_snapshots', s.tax, l.tax,
           'ภาษี: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'pending_gp_ledger_vs_snapshots', s.pending, l.pending,
           'GP รอจัดสรร: ยอดบัญชีแยกประเภทเทียบยอดสแนปช็อต'
    FROM platform_ledger l CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'qualifying_gp_vs_financial_snapshots', q.gp, s.gp,
           'GP จากออเดอร์ที่เข้าเงื่อนไขเทียบยอดที่บันทึก'
    FROM qualifying_orders q CROSS JOIN financial_snapshots s
    UNION ALL
    SELECT 'rider_wallet_accounts_vs_transactions', t.balance, w.balance,
           'ยอดกระเป๋าไรเดอร์เทียบผลรวมรายการเคลื่อนไหว'
    FROM rider_wallets w CROSS JOIN rider_transactions t
  )
  SELECT c.name, c.expected, c.actual,
         ROUND(c.actual-c.expected,2),
         CASE WHEN ABS(c.actual-c.expected) <= 0.01 THEN 'ok' ELSE 'mismatch' END,
         c.note
  FROM rows_to_check c
  UNION ALL
  SELECT 'duplicate_cash_gp_debits', 0, d.n, d.n,
         CASE WHEN d.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่มีรายการหัก GP เงินสดซ้ำ'
  FROM duplicate_cash_debits d
  UNION ALL
  SELECT 'missing_financial_snapshots', 0, m.n, m.n,
         CASE WHEN m.n=0 THEN 'ok' ELSE 'mismatch' END,
         'จำนวนออเดอร์ที่เข้าเงื่อนไขแต่ไม่มีสแนปช็อตการเงิน'
  FROM missing_finance_snapshots m
  ORDER BY 1;
END;
$function$
;
