-- v7.34: Strict 3-Channel Isolated Order Chat (customer_rider | customer_merchant | rider_merchant)
-- Prevents Customer<->Rider messages from ever leaking into Customer<->Merchant or Rider<->Merchant rooms.
-- Enforces 2-party channel isolation + immutability + assigned-rider check at the database RLS layer.

ALTER TABLE public.order_chat_messages
  ADD COLUMN IF NOT EXISTS chat_channel text NOT NULL DEFAULT 'customer_rider';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_order_chat_messages_channel'
      AND conrelid = 'public.order_chat_messages'::regclass
  ) THEN
    ALTER TABLE public.order_chat_messages
      ADD CONSTRAINT chk_order_chat_messages_channel
      CHECK (chat_channel IN ('customer_rider', 'customer_merchant', 'rider_merchant'));
  END IF;
END $$;

-- Backfill existing merchant messages into customer_merchant so historical rooms separate cleanly
UPDATE public.order_chat_messages
SET chat_channel = 'customer_merchant'
WHERE sender_role = 'merchant'
  AND chat_channel = 'customer_rider';

CREATE INDEX IF NOT EXISTS idx_order_chat_messages_order_channel_created
  ON public.order_chat_messages (order_id, chat_channel, created_at DESC);

-- Harden immutability trigger so chat_channel can never be mutated after insert
CREATE OR REPLACE FUNCTION public.fn_guard_order_chat_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.message IS DISTINCT FROM OLD.message
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.sender_role IS DISTINCT FROM OLD.sender_role
       OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
       OR NEW.sender_user_id IS DISTINCT FROM OLD.sender_user_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.chat_channel IS DISTINCT FROM OLD.chat_channel
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'forbidden: order chat content is immutable (only is_read may be updated)'
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(OLD.is_read, false) = true AND COALESCE(NEW.is_read, false) = false THEN
      RAISE EXCEPTION 'forbidden: cannot revert read receipt'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Strict 2-party channel isolation for SELECT (Admin retains full audit visibility)
DROP POLICY IF EXISTS order_chat_select_participants ON public.order_chat_messages;
CREATE POLICY order_chat_select_participants
  ON public.order_chat_messages
  FOR SELECT
  TO authenticated
  USING (
    public.fn_is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND (
          (
            order_chat_messages.chat_channel = 'customer_rider'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.rider_id)
          )
          OR (
            order_chat_messages.chat_channel = 'customer_merchant'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.merchant_id)
          )
          OR (
            order_chat_messages.chat_channel = 'rider_merchant'
            AND (public.fn_my_user_id() = o.rider_id OR public.fn_my_user_id() = o.merchant_id)
          )
        )
    )
  );

-- Strict 2-party channel isolation + assigned-participant guard for INSERT
DROP POLICY IF EXISTS order_chat_insert_participants ON public.order_chat_messages;
CREATE POLICY order_chat_insert_participants
  ON public.order_chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_user_id = public.fn_my_user_id()
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND (
          (
            order_chat_messages.chat_channel = 'customer_rider'
            AND o.rider_id IS NOT NULL
            AND (
              (order_chat_messages.sender_role = 'customer' AND o.customer_id = public.fn_my_user_id())
              OR (order_chat_messages.sender_role = 'rider' AND o.rider_id = public.fn_my_user_id())
            )
          )
          OR (
            order_chat_messages.chat_channel = 'customer_merchant'
            AND o.merchant_id IS NOT NULL
            AND (
              (order_chat_messages.sender_role = 'customer' AND o.customer_id = public.fn_my_user_id())
              OR (order_chat_messages.sender_role = 'merchant' AND o.merchant_id = public.fn_my_user_id())
            )
          )
          OR (
            order_chat_messages.chat_channel = 'rider_merchant'
            AND o.rider_id IS NOT NULL
            AND o.merchant_id IS NOT NULL
            AND (
              (order_chat_messages.sender_role = 'rider' AND o.rider_id = public.fn_my_user_id())
              OR (order_chat_messages.sender_role = 'merchant' AND o.merchant_id = public.fn_my_user_id())
            )
          )
        )
    )
  );

-- Strict 2-party channel isolation for UPDATE (mark is_read only by the other participant in that channel)
DROP POLICY IF EXISTS order_chat_mark_read_participants ON public.order_chat_messages;
CREATE POLICY order_chat_mark_read_participants
  ON public.order_chat_messages
  FOR UPDATE
  TO authenticated
  USING (
    sender_user_id <> public.fn_my_user_id()
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND (
          (
            order_chat_messages.chat_channel = 'customer_rider'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.rider_id)
          )
          OR (
            order_chat_messages.chat_channel = 'customer_merchant'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.merchant_id)
          )
          OR (
            order_chat_messages.chat_channel = 'rider_merchant'
            AND (public.fn_my_user_id() = o.rider_id OR public.fn_my_user_id() = o.merchant_id)
          )
        )
    )
  )
  WITH CHECK (
    sender_user_id <> public.fn_my_user_id()
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_chat_messages.order_id
        AND (
          (
            order_chat_messages.chat_channel = 'customer_rider'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.rider_id)
          )
          OR (
            order_chat_messages.chat_channel = 'customer_merchant'
            AND (public.fn_my_user_id() = o.customer_id OR public.fn_my_user_id() = o.merchant_id)
          )
          OR (
            order_chat_messages.chat_channel = 'rider_merchant'
            AND (public.fn_my_user_id() = o.rider_id OR public.fn_my_user_id() = o.merchant_id)
          )
        )
    )
  );
