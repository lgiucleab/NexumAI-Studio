<!-- Borrador: lo revisa el propietario antes de publicarlo; no es asesoramiento legal. -->

# Política de privacidad de NexumAI Studio

Versión 2026-12-22

Esta política cubre el servicio de inicio de sesión y sincronización que usa la aplicación de escritorio de NexumAI Studio. NexumAI Studio se ejecuta en tu ordenador; el servicio solo existe para que puedas iniciar sesión y sincronizar tus dispositivos.

## Quién gestiona el servicio

El proyecto NexumAI Studio. Para contactarnos, abre una incidencia en el repositorio: [https://github.com/lgiucleab/NexumAI-Studio](https://github.com/lgiucleab/NexumAI-Studio)

## Qué guarda el servidor

- Tu nombre, tu correo electrónico y la URL de tu foto de perfil, tal como los da GitHub o Google al iniciar sesión, o el correo que escribes para entrar con un código.
- Registros de inicio de sesión y tokens.
- Datos de sincronización cifrados. Se cifran en tu ordenador y el servidor no puede leerlos.
- Las claves públicas de tus dispositivos y las solicitudes de emparejamiento.
- Conexiones de retransmisión para el control desde el móvil. Pasan mensajes entre tu ordenador y tu móvil sin guardarlos.
- Si te suscribes a Studio Pro: el estado de tu suscripción, su precio y sus fechas de renovación o fin. Los datos de tarjeta y de facturación se quedan en Stripe.

## Qué nunca sale de tu ordenador

- Tus inicios de sesión y credenciales de las CLI (Claude Code, Codex, Gemini, OpenCode y las demás de Ajustes › Agentes). Iniciar sesión en ellas lo hace siempre la CLI oficial en tu ordenador.
- Lo que dices al dictar. La voz se convierte en texto en tu ordenador y el audio no se guarda. El dictado necesita un modelo de voz, que la app descarga de Hugging Face solo cuando pulsas Descargar; Hugging Face ve entonces tu dirección IP, como en cualquier descarga.
- Lo que escribes en los terminales. El historial de la shell de cada proyecto se guarda en la carpeta de datos de la app, salvo que lo desactives en Ajustes → Terminal. Importar colores lee los archivos de Ghostty o Warp solo cuando pulsas el botón.
- Los archivos de proyecto que abres y editas. El texto que aún no has guardado se conserva en la base de datos cifrada de la app hasta que lo guardas o lo descartas. Los cuadernos se ejecutan con el Python de tu ordenador, solo después de que lo permitas para ese cuaderno; lo que haga el código de un cuaderno depende de ese código. Si a tu Python le falta `ipykernel`, la app lo descarga de PyPI solo cuando pulsas el botón; PyPI ve entonces tu dirección IP.
- Las mitades privadas de tus claves.

## Dónde se ejecuta

En Cloudflare: Workers, D1 y Durable Objects. Los códigos de acceso se envían por correo a través de Resend, que recibe tu dirección y el código. Studio Pro se vende a través de Stripe, el vendedor oficial (merchant of record, con Stripe Managed Payments): gestiona el pago, tus datos de pago, los impuestos y las facturas según su propia política de privacidad, y recibe tu correo y el identificador aleatorio de tu cuenta para vincular la suscripción a ella.

## Cuánto tiempo se guardan los datos

Tus datos se guardan hasta que elimines tu cuenta. Cerrar sesión no elimina la cuenta. Tras eliminarla, solo queda una marca: el identificador aleatorio de la cuenta y la hora de eliminación. Se conserva para que tus otros ordenadores no puedan volver a escribir en la cuenta eliminada. Otras dos cosas pueden quedar durante poco tiempo: los registros de verificación del inicio de sesión, que caducan en pocos minutos, y los canales de retransmisión del control desde el móvil de tus otros ordenadores, hasta que se desactive el control desde el móvil en cada uno de ellos.

## Cómo eliminarlo todo

En la aplicación, ve a Ajustes → Perfil → Eliminar cuenta. Esto cancela una suscripción activa a Studio Pro y borra del servidor tu inicio de sesión, el estado de tu suscripción, tus datos sincronizados cifrados y tus dispositivos y móviles emparejados. Stripe conserva sus propios registros de pagos anteriores, como exige la ley. Todo lo que hay en tus ordenadores, y tus inicios de sesión en las CLI, se queda donde está.

## Datos de uso anónimos (desactivados salvo que los actives)

La aplicación no envía nada sobre cómo la usas salvo que actives Ajustes → Privacidad → «Compartir datos de uso anónimos». Viene desactivado, y sigue desactivado en un ordenador donde esté definido `DO_NOT_TRACK` o `NEXUM_TELEMETRY_DISABLED`, o en ejecuciones automáticas (CI).

Si lo activas, la aplicación envía estos eventos, y nada más, a la nube europea de PostHog, sin localizarte por tu dirección IP y sin perfiles de personas:

- Con cada evento: la versión de la aplicación, el sistema operativo y su versión, el tipo de procesador, un id de instalación aleatorio y un id aleatorio para esta ejecución.
- Aplicación abierta.
- Sesión iniciada o creada: qué CLI (Claude Code, Codex, Gemini, OpenCode y las demás de Ajustes › Agentes), y chat o terminal.
- Mensaje enviado: qué CLI.
- Error del agente: qué CLI y una categoría (inicio de sesión, límite, red, cierre inesperado, otro).
- Proyecto añadido: cómo (una carpeta) y si es un repositorio Git.
- Panel dividido: cuántos paneles hay abiertos.
- Ajuste cambiado: qué ajuste (tema, idioma, Usar el SSH del sistema) y su nuevo valor.
- Datos de uso activados.

Nunca incluye tu código, instrucciones, respuestas, salida del terminal, nombres de archivos o proyectos, rutas, nombres de ramas, ids de cuenta ni correos. El id de instalación es aleatorio y solo está en tu ordenador; Ajustes → Privacidad → Restablecer lo sustituye, así que los eventos posteriores no se pueden relacionar con los anteriores. Al desactivarlos, el envío se detiene en el acto; no se envía nada para avisarlo.

## Qué no hace nunca NexumAI Studio

- Ni anuncios.
- Ni venta de datos.
- Ni analítica, salvo que actives los datos de uso anónimos (ver arriba).

## Cambios

Los cambios de esta política se publican como versiones con fecha en el repositorio.
