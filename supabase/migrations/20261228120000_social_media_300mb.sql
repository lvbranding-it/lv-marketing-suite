-- Social Publisher: videos up to 300 MB, the most Instagram takes for a Reel.
-- The bucket held 100 MB.
--
-- The project's own "Global file size limit" (Supabase dashboard, Storage,
-- Settings) applies on top of this one and must be at least 300 MB too; it
-- cannot be set from SQL.
update storage.buckets set file_size_limit = 314572800 where id = 'social-media';
