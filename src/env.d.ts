/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase proje adresi, örn. https://abcd.supabase.co */
  readonly PUBLIC_SUPABASE_URL?: string;
  /** Supabase herkese açık (publishable / anon) anahtar */
  readonly PUBLIC_SUPABASE_KEY?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }
