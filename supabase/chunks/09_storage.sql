
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
  ('kyc-documents', 'kyc-documents', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
  ('payment-slips', 'payment-slips', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
  ('menu-items', 'menu-items', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('delivery-proofs', 'delivery-proofs', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public Access Menu Items" ON storage.objects;
CREATE POLICY "Public Access Menu Items" ON storage.objects FOR SELECT TO public USING (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Insert Menu Items" ON storage.objects;
CREATE POLICY "Public Insert Menu Items" ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Update Menu Items" ON storage.objects;
CREATE POLICY "Public Update Menu Items" ON storage.objects FOR UPDATE TO public USING (bucket_id = 'menu-items');

DROP POLICY IF EXISTS "Public Access Delivery Proofs" ON storage.objects;
CREATE POLICY "Public Access Delivery Proofs" ON storage.objects FOR SELECT TO public USING (bucket_id = 'delivery-proofs');

DROP POLICY IF EXISTS "Public Insert Delivery Proofs" ON storage.objects;
CREATE POLICY "Public Insert Delivery Proofs" ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = 'delivery-proofs');

DROP POLICY IF EXISTS "Customers upload own payment slips" ON storage.objects;
CREATE POLICY "Customers upload own payment slips" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  (bucket_id = 'payment-slips') AND 
  (array_length(storage.foldername(name), 1) = 2) AND 
  ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)
);

DROP POLICY IF EXISTS "Customers and admins read payment slips" ON storage.objects;
CREATE POLICY "Customers and admins read payment slips" ON storage.objects FOR SELECT TO authenticated
USING (
  (bucket_id = 'payment-slips') AND (
    ((array_length(storage.foldername(name), 1) = 2) AND ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)) OR 
    (public.fn_my_role() = 'admin'::public.user_role)
  )
);
