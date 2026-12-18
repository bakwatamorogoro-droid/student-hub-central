-- The app reads and writes the `exam-media` bucket with the publishable key, so
-- the rules have to exist on `storage.objects` itself.
--
-- That table has RLS enabled, and this project arrived without any policy on it:
-- the policies lived on the previous project and were not carried over with the
-- data. The result was every upload from the browser being refused with
-- "new row violates row-level security policy" — which is what made group
-- submissions look like they were stuck.
--
-- Read, insert and update only: nothing in the app deletes a file, and an
-- anonymous delete policy would let anyone empty the bucket.

create policy "exam-media read" on storage.objects
  for select to public
  using (bucket_id = 'exam-media');

create policy "exam-media insert" on storage.objects
  for insert to public
  with check (bucket_id = 'exam-media');

create policy "exam-media update" on storage.objects
  for update to public
  using (bucket_id = 'exam-media')
  with check (bucket_id = 'exam-media');
