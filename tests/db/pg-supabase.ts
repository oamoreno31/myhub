/**
 * Postgres en memoria (PGlite) con un "stub" mínimo de Supabase:
 * roles anon/authenticated/service_role, esquema auth con auth.users y auth.uid(), esquema storage,
 * y los privilegios que Supabase concede por defecto a esos roles sobre todo lo nuevo de public
 * (así una tabla o función que olvide su `revoke` hace fallar las pruebas).
 * Permite validar migraciones, triggers y RLS sin Docker.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create schema extensions;
  create table auth.users (
    id uuid primary key,
    email text unique,
    created_at timestamptz default now(),
    last_sign_in_at timestamptz
  );
  create function auth.uid() returns uuid
    language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

  create schema storage;
  create table storage.buckets (
    id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text
  );
  create function storage.foldername(name text) returns text[]
    language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated, service_role;
  grant all on storage.objects to authenticated, service_role;
  grant execute on function storage.foldername(text) to authenticated, service_role;
`;

async function aplicar(db: PGlite, incluir: (archivo: string) => boolean) {
  const archivos = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && incluir(f))
    .sort();
  for (const archivo of archivos) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf8");
    try {
      await db.exec(sql);
    } catch (error) {
      throw new Error(`Falló la migración ${archivo}: ${(error as Error).message}`);
    }
  }
}

/** Base con todas las migraciones o, con `antesDe`, solo las anteriores a ese archivo (para probar un backfill). */
export async function crearBaseDePruebas({ antesDe }: { antesDe?: string } = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await aplicar(db, (f) => !antesDe || f < antesDe);
  return db;
}

/** Aplica las migraciones desde ese archivo (inclusive) sobre una base creada con `antesDe`. */
export async function aplicarDesde(db: PGlite, desde: string) {
  await db.exec("reset role;");
  await aplicar(db, (f) => f >= desde);
}

/** Crea un usuario en auth.users (dispara la inicialización de datos). */
export async function crearUsuario(db: PGlite, id: string, email: string) {
  await db.exec("reset role;");
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
}

/** Ejecuta como un usuario autenticado (RLS activo). */
export async function comoUsuario(db: PGlite, id: string) {
  await db.exec("reset role;");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec("set role authenticated;");
}

/** Ejecuta como anónimo (RLS activo, sin sesión). */
export async function comoAnonimo(db: PGlite) {
  await db.exec("reset role;");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec("set role anon;");
}

/** Ejecuta como el servidor con la llave secreta (salta RLS, pero no los permisos). */
export async function comoServicio(db: PGlite) {
  await db.exec("reset role;");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec("set role service_role;");
}
