# 09 · Mejoras: tarjetas, notificaciones, deudas entre usuarios y "El parche"

> Diseño y decisiones **antes de construir**. Escrito el 30-dic-2026. F9.1 a F9.5 están publicadas.
> Cada decisión trae una recomendación (**R**); es la que se usa si no se dice otra cosa.
> **Confirmado por Omar (30-dic-2026):** decisiones 1 (pago mínimo alterno), 4 (cada quien ve solo sus deudas), 5 (la invitación llega al superadmin) y dólares por tarjeta, con deudas y pagos mínimos separados (§6). En las demás se usa la recomendación.

## 1. Orden propuesto

| Fase | Qué | Por qué en ese orden |
|---|---|---|
| F9.1 | Pago mínimo alterno | Cambio pequeño y aislado |
| F9.2 | Notificaciones push | Las solicitudes de deuda vencen en 2 días: sin aviso, se vencerían sin que nadie las vea |
| F9.3 | Amigos y deudas compartidas | Crea la base de datos entre usuarios que "El parche" también usa |
| F9.4 | El parche (grupos) | Reutiliza amigos, avisos y la contabilización de F9.3 |
| F9.5 | Tarjetas en dólares | Es el cambio más delicado: toca el libro de la tarjeta (doc 03) y su espejo en SQL |

## 2. Pago mínimo alterno (F9.1)

Algunos bancos (p. ej. Banco de Bogotá) lo ofrecen: se paga **menos que el mínimo** sin entrar en mora y el saldo se difiere (allí, a 36 cuotas). No se puede deshacer. Cada banco tiene sus condiciones.

- El extracto recibe un campo opcional *Pago mínimo alterno* (menor que el mínimo).
- Al pagar aparece la opción *Alterno*, solo si el extracto lo trae. La vista previa avisa: "el saldo se difiere y no se puede revertir".
- Un pago entre el alterno y el mínimo se clasifica `alterno` (no `inferior_minimo`) y la obligación queda cubierta.
- La imputación no cambia: primero otros cargos, luego capital.

**Decisión 1.** ¿"Pago alternativo" es este pago del banco? **R: sí.** Si era pagar cualquier otro valor, ya existe: *Otro valor*.
**Decisión 2.** Tras un pago alterno, ¿la app recalcula las cuotas futuras? **R: no al comienzo**; se muestra el aviso y el siguiente extracto trae el valor real. Las cuotas nuevas dependen de cada banco.

## 3. Notificaciones push (F9.2)

**Es posible, con límites:** en Android funciona en el navegador y en la app instalada; en iPhone, solo con iOS 16.4 o superior y con la app **agregada a la pantalla de inicio**. Cada persona debe dar permiso en cada dispositivo.

- Tabla `suscripciones_push` (una por dispositivo, RLS del propietario) y manejador `push` en `public/sw.js`.
- *Configuración → Notificaciones*: activar en este dispositivo, enviar una de prueba y elegir qué avisos llegan.
- El texto **no lleva montos**: se ve con el celular bloqueado ("Hoy vence 1 pago").
- El aviso diario sale con el cron de las 9 a. m.; los de deudas y grupos salen al momento.
- La llave privada la crea y la pone Omar en Vercel. No cuesta nada.

**Decisión 3.** ¿El correo de las 9 a. m. se mantiene además del push? **R: sí**, y cada quien puede apagar cualquiera de los dos.

## 4. Amigos y deudas compartidas (F9.3)

### Flujo

1. **Amigo:** se envía una solicitud al correo de otra cuenta. La otra persona acepta o rechaza.
2. **Deuda:** cualquiera de los dos la registra ("le presté" o "me prestó"), con monto, fecha y nota. Queda *por aceptar* y no afecta saldos.
3. **Aceptar:** la otra persona la acepta y cada una elige su cuenta. Ahí se contabiliza: *Me deben* para quien prestó y *Debo* para quien recibió.
4. **Pago:** lo registra cualquiera y también espera la confirmación del otro. Al confirmarse baja el saldo en ambos lados.
5. **Vencimiento:** lo que no se acepta en 48 horas queda *cancelado*. Se calcula con la hora al leer, así no depende del cron (que corre una vez al día).

### Privacidad

- Se comparte **solo la deuda**: nombre de ambos, monto, fecha, nota, pagos y estado. Nunca cuentas, saldos, categorías ni otras deudas.
- La búsqueda por correo responde siempre lo mismo, exista o no la cuenta: no sirve para averiguar quién usa la app.
- El superadmin no gana acceso a ninguna de estas cifras.
- Las tablas viven en el esquema `compartido`, que la API no expone: ni siquiera las partes las leen directamente. Se llega solo con funciones que comprueban a cada parte y devuelven lo justo.
- Al contabilizar se crean los registros normales de cada quien (préstamo otorgado o deuda). Análisis, patrimonio y respaldo siguen iguales, y prestar **no es gasto** (doc 02).

**Decisión 4.** "Ambas personas podrán ver si hay deudas con otras personas": ¿cada quien ve **las suyas** con todos, o también ve las que el otro tiene **con terceros**? **R: solo las propias.** Lo segundo expone las finanzas de alguien que no aceptó mostrarlas.
**Decisión 5.** Invitar a quien no tiene cuenta: **R: la invitación te llega a ti como solicitud** en *Usuarios* y tú creas la cuenta, porque no hay registro público y el tope es de 10.
**Decisión 6.** Si la deuda ya existía (la plata salió hace meses): **R: opción "no mover ninguna cuenta"**, que solo registra el saldo.
**Decisión 7.** Con un mes ya cerrado: **R: se contabiliza con la fecha de aceptación**, porque los meses cerrados no se tocan.

**Al construirla se definió además:**

- El registro propio de una deuda compartida (préstamo o deuda) no se edita, borra ni abona por su cuenta: la base lo impide y la pantalla lleva a *Amigos*.
- **Anular** una deuda ya aceptada (p. ej. con el monto equivocado) requiere a los dos y solo si no tiene pagos confirmados.
- Una amistad no se puede quitar mientras haya deudas sin saldar.
- Los pagos siempre eligen cuenta; "no mover ninguna cuenta" es solo para el monto inicial.
- Los avisos llegan a los dispositivos activados o, si no hay ninguno, por correo. Se apagan en *Configuración → Notificaciones*.
- Las deudas compartidas no van en el respaldo (son de dos personas), pero el registro propio sí, y al restaurarlo recupera el vínculo.

## 5. El parche (F9.4)

- Un grupo tiene nombre, fechas e integrantes: amigos con cuenta o **invitados** (solo un nombre, no entran a la app).
- Cualquier integrante con cuenta registra gastos: qué, cuánto, quién pagó y entre quiénes se divide.
- Pestañas: *Gastos*, *Quién pagó qué*, *Cuentas claras* (quién le debe a quién) y *Auditoría*.
- *Cuentas claras* usa la menor cantidad razonable de pagos: si Ana debe a Luis y Luis a Eva lo mismo, Ana paga a Eva.
- El reparto se hace en centavos; los que sobran se asignan en orden fijo, para que siempre sume exacto.
- Quien debe marca *Ya pagué* y elige su cuenta. Quien recibe confirma y elige la suya: ahí se contabiliza en ambos lados.
- Solo quien creó el grupo anula gastos o pagos. Nada se borra: queda anulado, con quién, cuándo y por qué en *Auditoría*.
- Quien creó el grupo lo cierra. Si hay deudas sin saldar, debe confirmarlo; un grupo cerrado es de solo lectura.

**Contabilidad sin doble conteo:** si pagas $ 300.000 por tres personas, tu gasto es $ 100.000 y te deben $ 200.000. Cuando te paguen, eso recupera la deuda y **no es un ingreso nuevo**. A quien te debe le queda un gasto de $ 100.000.

**Al cerrar**, si alguien puso plata y también le tocaba parte de lo que pusieron otros, lo que se compensó pasa de préstamo a gasto: entra y sale el mismo valor de una de sus cuentas, así que ningún saldo cambia y su gasto queda igual a lo que consumió. Lo que de verdad le quedaron debiendo sigue como préstamo suyo.

**Mientras el parche está abierto**, los registros que creó en las cuentas de cada quien no se editan ni borran por fuera. Si quien lo creó pierde el acceso a la app, lo administra el integrante activo más antiguo.

**Decisión 8.** ¿Cómo se divide? **R: partes iguales entre quienes se elijan, y valores distintos por persona si se necesita.** Porcentajes, después.
**Decisión 9.** Pagos de invitados: **R: los confirma quien recibe la plata**; si también es invitado, quien creó el grupo.
**Decisión 10.** ¿Los gastos del grupo entran solos a las cuentas de quien pagó? **R: no; se le pregunta** ("¿de qué cuenta salió?") para no duplicar un gasto que ya registró.

## 6. Tarjetas en dólares (F9.5)

**Cómo funciona de verdad:** según Bancolombia, sus Mastercard y American Express pueden traer un extracto en pesos y **otro en dólares**, y el pago se liquida con la TRM del día. Sus Visa facturan siempre en pesos. Por eso se configura por tarjeta.

- La tarjeta recibe *Maneja deuda en dólares* (apagado por defecto: nada cambia en las actuales).
- Si está activo, lleva **dos libros separados**, pesos y dólares, cada uno con sus compras, extractos y pagos, con las mismas reglas del doc 03.
- El extracto se registra por moneda. Un corte puede tener dos extractos y dos obligaciones en el mes.
- Al pagar la parte en dólares se escribe cuántos dólares y la TRM; de la cuenta salen los pesos.
- El gasto se cuenta en pesos con la TRM del día de compra. La diferencia al pagar va a *Costos financieros TC* (diferencia en cambio), para que nada se cuente dos veces.
- Los totales (deuda, cupo, patrimonio) usan pesos, con la última TRM conocida y su fecha a la vista.

**Decisión 11.** ¿De dónde sale la TRM? **R: automática de datos abiertos (datos.gov.co), con opción de cambiarla a mano.** Al pagar manda la que cobró el banco.
**Decisión 12.** ¿Hay cuentas en dólares para pagar? **R: no al comienzo**; se paga desde cuentas en pesos.
**Decisión 13.** Las compras en dólares ya registradas: **R: se quedan en pesos**, como están; la configuración aplica desde que se activa.

**Construido:** las reglas y un ejemplo con cifras están en docs/03 §10. Una tarjeta con saldo en dólares no deja apagar la opción. Los atajos del iPhone no cambian: registran en pesos.

## 7. Riesgos

| Riesgo | Mitigación |
|---|---|
| Fuga de datos entre usuarios (hoy el aislamiento es total) | Tablas compartidas aparte, funciones que validan a cada parte y ampliar `tests/db/aislamiento.test.ts` con un tercero que no debe ver nada |
| Libros en SQL y TypeScript distintos | Misma prueba de contrato, con casos en dólares y pago alterno |
| Respaldos: una deuda compartida pertenece a dos personas | El respaldo guarda los registros propios; restaurar no cambia los del otro |
| Una cuenta bloqueada con deudas compartidas | Queda visible para la otra persona, que puede cerrarla con motivo |
