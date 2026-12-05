-- The schema-only Preview import copies public objects but omits this
-- user-defined trigger on Supabase's auth.users table. Without it, new
-- signups authenticate successfully but never receive a public.users row,
-- account, location, or default templates, so the app correctly hides data.
--
-- Keep the standard account-provisioning trigger in every environment.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();
