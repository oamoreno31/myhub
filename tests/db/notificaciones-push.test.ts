/** Notificaciones push: registro por dispositivo y a quién le llega el aviso de las 9 a. m. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ANA = "00000000-0000-4000-8000-000000000001";
const BETO = "00000000-0000-4000-8000-000000000002";
const HOY = "2027-01-05";
let db: PGlite;

const registrar = (endpoint: string, nombre = "iPhone") =>
  db.query("select registrar_dispositivo_push($1, $2, $3, $4)", [endpoint, "B".repeat(87), "a".repeat(22), nombre]);
const url = (n: string | number) => `https://web.push.apple.com/${n}`;
const mios = async () =>
  (await db.query<{ endpoint: string }>("select endpoint from suscripciones_push order by endpoint")).rows.map(
    (r) => r.endpoint,
  );
const avisos = async (dia = HOY) => {
  await comoServicio(db);
  return (
    await db.query<{ user_id: string; vencen: number; dispositivos: { endpoint: string }[] }>(
      "select * from recordatorios_push_hoy($1)",
      [dia],
    )
  ).rows.map((r) => [r.user_id, r.vencen, r.dispositivos.map((d) => d.endpoint).sort()]);
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, BETO, "beto@example.com");
  for (const u of [ANA, BETO]) {
    await comoUsuario(db, u);
    await db.query(
      `insert into obligaciones (nombre, tipo, categoria_id, monto_estimado, dia_vencimiento, fecha_inicio)
       select v.nombre, 'otro', k.id, 50000, v.dia, '2027-01-01'
       from (values ('Internet', 5), ('Agua', 5), ('Gas', 6)) as v(nombre, dia),
            (select id from categorias where nombre = 'Arriendo') k`,
    );
    await db.query("select generar_periodo('2027-01-01')");
  }
}, 60_000);

beforeEach(async () => {
  await db.exec("reset role; delete from suscripciones_push; update parametros set recordatorios_push = true;");
});

describe("dispositivos", () => {
  it("un dispositivo pertenece a una sola persona: la última que lo activó", async () => {
    await comoUsuario(db, ANA);
    await registrar(url("celular"));
    await registrar(url("celular"));
    expect(await mios()).toEqual([url("celular")]);
    await comoUsuario(db, BETO);
    await registrar(url("celular"));
    expect(await mios()).toEqual([url("celular")]);
    await comoUsuario(db, ANA);
    expect(await mios()).toEqual([]);
  });

  it("conserva los 10 más recientes sin tocar los de otros", async () => {
    await comoUsuario(db, BETO);
    await registrar(url("beto"));
    await comoUsuario(db, ANA);
    for (let i = 10; i < 22; i++) await registrar(url(i));
    expect(await mios()).toEqual(Array.from({ length: 10 }, (_, i) => url(i + 12)));
    await comoUsuario(db, BETO);
    expect(await mios()).toEqual([url("beto")]);
  });

  it("rechaza direcciones que no son de un servicio de avisos", async () => {
    await comoUsuario(db, ANA);
    for (const u of [
      "http://web.push.apple.com/x",
      "https://localhost/x",
      "https://fcm.googleapis.com.malo.co/x",
      "https://malopush.apple.com/x",
    ])
      await expect(registrar(u), u).rejects.toThrow(/endpoint/);
    for (const u of ["https://fcm.googleapis.com/fcm/send/x", "https://wns2-bl2p.notify.windows.com/w/?token=x"])
      await registrar(u);
  });

  it("nadie inserta directo en la tabla ni borra lo ajeno", async () => {
    await comoUsuario(db, ANA);
    await registrar(url("ana"));
    await expect(
      db.query("insert into suscripciones_push (endpoint, p256dh, auth, nombre) values ('x', 'x', 'x', 'x')"),
    ).rejects.toThrow(/permission denied/);
    await comoUsuario(db, BETO);
    await db.query("delete from suscripciones_push");
    await comoUsuario(db, ANA);
    expect(await mios()).toEqual([url("ana")]);
  });
});

describe("recordatorios_push_hoy", () => {
  it("avisa a cada quien en todos sus dispositivos, solo si algo vence ese día", async () => {
    await comoUsuario(db, ANA);
    await registrar(url("a1"));
    await registrar(url("a2"));
    expect(await avisos()).toEqual([[ANA, 2, [url("a1"), url("a2")]]]);
    expect(await avisos("2027-01-06")).toEqual([[ANA, 1, [url("a1"), url("a2")]]]);
    expect(await avisos("2027-01-07")).toEqual([]);
  });

  it("apagar la notificación no apaga el correo, y al revés", async () => {
    const correos = async () => {
      await comoServicio(db);
      return (await db.query<{ user_id: string }>("select user_id from recordatorios_hoy($1)", [HOY])).rows
        .map((r) => r.user_id)
        .includes(ANA);
    };
    await comoUsuario(db, ANA);
    await registrar(url("a1"));
    await db.query("update parametros set recordatorios_push = false");
    expect(await avisos()).toEqual([]);
    expect(await correos()).toBe(true);
    await comoUsuario(db, ANA);
    await db.query("update parametros set recordatorios_push = true, recordatorios_email = false");
    expect(await avisos()).toHaveLength(1);
    expect(await correos()).toBe(false);
  });

  it("un usuario bloqueado no recibe avisos", async () => {
    await comoUsuario(db, BETO);
    await registrar(url("beto"));
    expect(await avisos()).toHaveLength(1);
    await db.exec(
      `reset role; update perfiles set estado = 'bloqueado', bloqueado_en = now() where user_id = '${BETO}';`,
    );
    expect(await avisos()).toEqual([]);
  });

  it("el servidor puede borrar los dispositivos vencidos", async () => {
    await comoUsuario(db, ANA);
    await registrar(url("a1"));
    await comoServicio(db);
    await db.query("delete from suscripciones_push where endpoint = $1", [url("a1")]);
    expect(await avisos()).toEqual([]);
  });
});
