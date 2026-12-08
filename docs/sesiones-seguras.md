# Sesiones seguras (v1.129)

## Qué cambió para el usuario

- **La sesión ya no se guarda donde un script la pueda leer.** Antes el navegador guardaba el
  "pase" de la sesión (token) en `localStorage`; ahora vive en una cookie `httpOnly` que JavaScript
  no puede leer. Si alguna vez entrara código malicioso a la página, no podría robar la sesión.
- **La sesión dura mientras se use.** La cookie vale 24 h y se renueva sola cuando quedan menos de 12 h.
  A los **7 días** del inicio de sesión hay que volver a escribir la contraseña.
- **Botón «Sesiones»** (barra lateral, junto a «Salir»), para todos los usuarios: muestra los últimos
  20 accesos de la cuenta (fecha, navegador/dispositivo, IP, intentos fallidos) y permite
  **Cerrar sesión en los demás dispositivos**. Este dispositivo sigue dentro.
- **Cambiar la contraseña** cierra la sesión en los demás dispositivos.
- Las sesiones de versiones anteriores se migran solas la primera vez que se abre la app: nadie tiene
  que volver a iniciar sesión por la actualización.

## Para el Administrador

**Configuración → Inicios de sesión**:

- Resumen del periodo: inicios de sesión, personas distintas, intentos fallidos y cuentas con más fallos.
- Bitácora filtrable por periodo (hoy y ayer, 7 días, 30 días, 6 meses), «solo fallidos» y búsqueda por
  nombre, correo o IP. Se conserva 6 meses (limpieza diaria a las 4:20 a. m.).
- **Cerrar sesiones** de una persona (por ejemplo, perdió su teléfono): la saca de todos sus
  dispositivos al momento y queda en la Bitácora de cambios.
- **Aviso automático** (campana y push) cuando una cuenta acumula 5 intentos fallidos en 15 minutos.
- Restablecer la contraseña de alguien o darlo de baja también cierra sus sesiones abiertas.

Eventos registrados: inicio de sesión, contraseña incorrecta, usuario inexistente, cuenta dada de baja,
bloqueo por exceso de intentos (10 en 15 min), cierre de sesión, cierre en otros dispositivos, cambio de
contraseña y cierre por un administrador.

## Cómo funciona (técnico)

| Pieza | Detalle |
| --- | --- |
| Cookie | `gtz_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`. `Secure` solo si la petición llegó por HTTPS (directo o con `X-Forwarded-Proto: https`), para que siga funcionando por HTTP en la red local. |
| JWT | Lleva `tv` (versión de sesiones del usuario) y `at` (momento del inicio de sesión). |
| Revocación | `User.token_version` se incrementa al cerrar otras sesiones, cambiar o restablecer la contraseña, dar de baja o cerrar sesiones desde el panel. Todo token con otra `tv` deja de valer. |
| CSRF | Una petición que modifica datos autenticada **solo con la cookie** debe llevar `X-Requested-With: XMLHttpRequest` (la app lo pone siempre). Un formulario de otro sitio no puede ponerlo. |
| Archivos | `/uploads` acepta la cookie. Ya **no** se acepta el token en la URL (`?access_token=`), que quedaba en historiales y registros. |
| Tiempo real | El socket se autentica con la cookie del handshake. Avisos `force_logout` y `session_check` sacan al momento a los dispositivos cerrados. |
| Scripts / API | Siguen funcionando con `Authorization: Bearer`. `POST /api/auth/login` **sin** el encabezado de la app devuelve el token en el cuerpo, como antes. |

Endpoints nuevos: `POST /api/auth/logout`, `POST /api/auth/logout-others`,
`POST /api/auth/upgrade-session` (migración), `GET /api/auth/my-logins`,
`GET /api/security/login-events` y `POST /api/security/users/:id/revoke-sessions` (solo Administrador).

Tabla nueva `LoginEvent` y columna `User.token_version` (se crean con el `db push` del despliegue; sin
pérdida de datos).

## Pruebas

- `backend/tests/session.test.cjs`: lectura de cookie, prioridad Bearer/cookie, HTTPS, renovación y tope,
  CSRF, IP y nombre de dispositivo.
- `backend/scripts/run-session-security-test.sh`: levanta el servidor real contra una base temporal y
  recorre login, CSRF, token en URL, renovación, cerrar en otros dispositivos, cambio y restablecimiento
  de contraseña, cierre por administrador, bitácora, aviso por intentos fallidos, bloqueo, migración y
  cierre de sesión.
