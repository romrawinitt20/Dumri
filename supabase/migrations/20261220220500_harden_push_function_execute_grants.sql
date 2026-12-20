-- Harden EXECUTE privileges on push & notification trigger functions
-- (Supabase default privileges grant EXECUTE to anon unless explicitly revoked)
REVOKE ALL ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_push_token(TEXT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_unregister_push_token(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_unregister_push_token(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.fn_trg_orders_notify_events() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_dispatch_remote_push_on_notification() FROM PUBLIC, anon, authenticated;
