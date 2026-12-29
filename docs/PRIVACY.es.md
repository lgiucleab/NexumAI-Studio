<!-- Borrador: lo revisa el propietario antes de publicarlo; no es asesoramiento legal. -->

# Política de privacidad de NexumAI Studio

Versión 2026-12-28

Esta política cubre el servicio de inicio de sesión y sincronización que usa la aplicación de escritorio de NexumAI Studio. NexumAI Studio se ejecuta en tu ordenador; el servicio solo existe para que puedas iniciar sesión y sincronizar tus dispositivos.

## Quién gestiona el servicio

El proyecto NexumAI Studio. Para contactarnos, abre una incidencia en el repositorio: [https://github.com/lgiucleab/NexumAI-Studio](https://github.com/lgiucleab/NexumAI-Studio)

## Qué guarda el servidor

- Tu nombre, tu correo electrónico y la URL de tu foto de perfil, tal como los da GitHub o Google al iniciar sesión, o el correo que escribes para entrar con un código.
- Registros de inicio de sesión y tokens.
- Datos de sincronización cifrados. Se cifran en tu ordenador y el servidor no puede leerlos.
- Las claves públicas de tus dispositivos y las solicitudes de emparejamiento.
- Conexiones de retransmisión para el control desde el móvil. Pasan mensajes entre tu ordenador y tu móvil sin guardarlos.
- Las skills que compartes con un enlace: su nombre, su descripción y sus archivos. No van cifradas: cualquiera con el enlace puede leerlas. Consulta «Skills compartidas» más abajo.
- Si te suscribiste a Studio Pro antes de que la sincronización fuera gratis: el estado de tu suscripción, su precio y sus fechas de renovación o fin. Los datos de tarjeta y de facturación se quedan en Stripe.

## Qué nunca sale de tu ordenador

- Tus inicios de sesión y credenciales de las CLI (Claude Code, Codex, Gemini, OpenCode y las demás de Ajustes → Cuentas y agentes). Iniciar sesión en ellas lo hace siempre la CLI oficial en tu ordenador. La única excepción es el uso en vivo, si lo activas: mira más abajo.
- Lo que dices al dictar. La voz se convierte en texto en tu ordenador y el audio no se guarda. El dictado necesita un modelo de voz, que la app descarga de Hugging Face solo cuando pulsas Descargar; Hugging Face ve entonces tu dirección IP, como en cualquier descarga.
- Lo que escribes en los terminales. El historial de la shell de cada proyecto se guarda en la carpeta de datos de la app, salvo que lo desactives en Ajustes → Código y terminal. Importar colores lee los archivos de Ghostty o Warp solo cuando pulsas el botón.
- Lo que hablas con un agente en su propia terminal. Cuando vuelves de la vista de terminal al chat, la app lee el archivo de conversación que guardó Claude Code o Codex, solo el de ese chat, y añade al chat lo que se dijo mientras tanto, en la base de datos cifrada de la app. Para esto nunca lee sus archivos de inicio de sesión. Desde entonces son mensajes del chat como los demás.
- Lo que hacen los agentes y los terminales mientras la app está cerrada. Un pequeño programa que viene con la app los mantiene en marcha, salvo que lo desactives en Ajustes → General. Solo funciona en tu ordenador, no abre ningún puerto de red, no guarda ningún inicio de sesión y solo tu usuario puede acceder a él. Lo que dicen los agentes mientras tanto se queda en su memoria; si termina antes de que vuelvas a abrir la app, escribe lo que aún no has visto en archivos de la carpeta de datos de la app. Lo que muestra un terminal, hasta sus últimas 5000 líneas, se escribe ahí cada 30 segundos mientras cambia, también con la app abierta, para que lo encuentres de nuevo cuando se reinicie tu ordenador. Esos archivos no van cifrados, pero solo tu usuario puede leerlos. El archivo de un terminal se borra cuando cierras ese terminal, los demás cuando la app los ha leído, y todos cuando usas Salir por completo o desactivas esto y vuelves a abrir la app; los de más de 30 días desaparecen la próxima vez que arranca el programa. Termina solo 30 minutos después de su último agente o terminal.
- La copia de la base de datos de la app que hace una actualización antes de cambiarla. Está cifrada con la misma clave, se queda en la carpeta de datos de la app y se borra al abrir la app cuando pasan 30 días. Hasta entonces conserva los chats que borres después.
- Los archivos de proyecto que abres y editas. El texto que aún no has guardado se conserva en la base de datos cifrada de la app hasta que lo guardas o lo descartas. Los cuadernos se ejecutan con el Python de tu ordenador, solo después de que lo permitas para ese cuaderno; lo que haga el código de un cuaderno depende de ese código. Si a tu Python le falta `ipykernel`, la app lo descarga de PyPI solo cuando pulsas el botón; PyPI ve entonces tu dirección IP.
- Las mitades privadas de tus claves.

## Uso en vivo (desactivado salvo que lo actives)

La aplicación puede preguntar a cada proveedor cuánto queda de tus límites. Solo lo hace después de que digas que sí, y puedes desactivarlo, para todos o para un proveedor, en Ajustes → Cuentas y agentes.

- **Qué lee.** El inicio de sesión que la CLI de ese proveedor ya guarda en tu ordenador. Si está en el llavero de macOS, tu sistema te pregunta antes, y solo tú puedes responder.
- **Adónde va.** Directamente de tu ordenador a ese proveedor y a ningún otro sitio: Anthropic, OpenAI, Cursor, Google, xAI o Kimi. Algunos necesitan también el id de tu cuenta con ellos. Para Copilot, la aplicación pregunta a GitHub con tu propio `gh`.
- **Cada cuánto.** Cada 15 minutos mientras la aplicación está a la vista, o cuando pulsas actualizar.
- **Qué se guarda.** El inicio de sesión se queda en memoria, nunca se escribe ni se registra, y se olvida cuando caduca, cuando desactivas el uso en vivo o cuando cierras la aplicación. La aplicación nunca lo renueva. Los porcentajes y las horas de reinicio que recibe se guardan en tu ordenador.

## El navegador integrado

El navegador abre las páginas que le pides, y esos sitios te ven como en cualquier navegador: tu dirección IP, sus propias cookies y lo que escribes en ellos. Siguen sus propias políticas de privacidad. Lo que escribes en la barra de direcciones y no es una dirección va al buscador elegido en Ajustes → Navegador y contraseñas. La app no añade ningún rastreo ni nos envía nada sobre las páginas que visitas.

Qué se guarda en tu ordenador:

- **Cookies.** Las cookies con fecha de caducidad se guardan en la base de datos cifrada de la app, cuya clave está en el llavero de tu sistema, por separado para cada perfil del navegador. Las que no la tienen terminan al cerrar la app.
- **Todo lo demás que guarda un sitio** (su caché, almacenamiento local y bases de datos) se queda solo en memoria y desaparece al cerrar la app.
- **Accesos guardados.** El sitio, el nombre de usuario y la contraseña que guardas están en la misma base de datos cifrada. Un acceso se rellena solo cuando lo eliges, y solo en el sitio exacto para el que se guardó.
- **Pestañas.** Las direcciones de tus pestañas abiertas, para poder abrirlas de nuevo.
- **Descargas.** Los archivos van a tu carpeta de Descargas y nunca se abren solos.

Qué hacen algunas de sus funciones:

- **Ofrecer guardar una contraseña.** Mientras «Ofrecer guardar» esté activado en Ajustes → Navegador y contraseñas (viene activado), la app busca formularios de inicio de sesión en las páginas que abres, solo en tu ordenador. Conserva en memoria lo que enviaste con uno hasta que respondas si quieres guardarlo o cierres la pestaña. Si lo desactivas, no se miran las páginas.
- **Importar cookies.** La app lee las cookies de Chrome solo cuando inicias una importación, y solo las de los sitios que elijas. En macOS, el sistema te pide antes permiso para la clave con la que Chrome protege sus cookies; la app la usa una vez y no la guarda. También puedes importarlas desde un archivo.
- **Importar o exportar accesos.** Un archivo exportado no va cifrado: quien lo abra puede leer todas las contraseñas.
- **Anotar.** La app lee las partes de la página que eliges, y hace una imagen de ella, solo mientras Anotar está activado. Van al cuadro de mensaje de tu chat, y al proveedor de tu CLI solo si envías ese mensaje.

Las cookies nunca salen de tu ordenador a través de nuestra sincronización. Los accesos guardados solo se sincronizan si activas «Sincronizar con mis otros dispositivos» en Ajustes → Navegador y contraseñas, en cada dispositivo. Entonces se cifran de extremo a extremo en tu ordenador, con claves poscuánticas, y el servidor no puede leerlos. Al desactivarlo, cada dispositivo conserva los accesos que tiene.

Para borrar estos datos: Ajustes → Navegador y contraseñas cierra la sesión de un perfil en sus sitios o lo elimina, y borra los accesos guardados.

## Automatizaciones, integraciones y bots

- **Automatizaciones.** Se guardan en tu ordenador. Si marcas que también se ejecuten con la app cerrada, la app añade a tu sistema un temporizador (launchd, Programador de tareas o systemd) que la abre sin ventana para esa ejecución. Al desactivar la opción, el temporizador se quita.
- **GitHub y GitLab.** La página Tareas usa tus propios `gh` y `glab`, con su propio inicio de sesión.
- **Linear y Jira.** La clave que pegas se guarda en el almacén de secretos de tu sistema y se envía solo a ese servicio, directamente desde tu ordenador. Al desconectar, se borra de tu ordenador.
- **Servidores MCP.** La app los añade y los quita con los comandos de cada CLI. Si un servidor necesita una clave, das el nombre de una variable de entorno; la app lee su valor de tu shell, en memoria, y lo pasa solo a las CLI en las que activaste ese servidor. La app no guarda el valor.
- **El comando `nexum`.** Habla con la app abierta por una conexión local a la que solo llega tu ordenador, con una clave aleatoria guardada en un archivo de la carpeta de datos de la app. Nada pasa por internet.
- **Bots de Telegram.** El token del bot se guarda en el almacén de secretos de tu sistema y se envía solo a Telegram. Mientras la app está abierta, lee los mensajes del bot directamente de Telegram. Lo que escribes al bot, las respuestas del agente y lo que pide hacer, como comandos y el texto de las ediciones, pasan por Telegram, que puede leerlos según su propia política de privacidad. La app guarda tu id de Telegram y tu nombre, para responderte solo a ti. Los mensajes de otras personas se ignoran y no se guardan. Al quitar el bot, su token se borra de tu ordenador; sus mensajes siguen en Telegram hasta que los borres allí.
- **Temas.** Un tema se descarga de la dirección de git que indiques, cuyo sitio ve tu dirección IP. Los temas solo cambian colores y se quedan en tu ordenador.

## Actualizaciones, sonidos, recursos y política de empresa

- **Actualizaciones.** La aplicación busca versiones nuevas en las publicaciones de este proyecto en GitHub, que ve tu dirección IP. En Ajustes → General puedes hacer que no busque por su cuenta. También ejecuta los comandos de actualización de los agentes que tienen uno, como Claude Code y Codex, cuando no están en marcha, y estos se conectan con sus fabricantes; el interruptor «Actualizar los agentes automáticamente», en el mismo sitio, lo desactiva.
- **Sonidos.** Si eliges tu propio archivo para una notificación, la aplicación solo guarda dónde está.
- **Recursos.** Para mostrar el procesador y la memoria en uso, la aplicación mira los programas que ha iniciado. Nada de eso se guarda ni se envía.
- **Política de empresa.** Un administrador puede desactivar los datos de uso anónimos, elegir cómo funcionan las actualizaciones, limitar qué CLI se inician y lo poco que pueden preguntar, y desactivar el control desde el móvil, la sincronización, los bots, la importación de cookies y el cambio automático de cuenta. La aplicación lo lee de los ajustes del propio ordenador al abrirse y no envía nada sobre ello.
- **Informes de problemas.** La aplicación anota los problemas en un pequeño registro que se queda en tu ordenador: cuándo, qué parte y un código o número de error, nunca tus mensajes, código, correos ni contraseñas. Si la aplicación se cerró de golpe, al abrirla de nuevo te pregunta si quieres avisar y te enseña el texto completo. Solo si dices que sí abre en tu navegador una incidencia pública de GitHub con ese texto ya escrito; GitHub recibe el texto en ese momento, y se publica cuando la envías.

## Tu móvil

El control desde el móvil está desactivado hasta que añades un móvil. El móvil abre una página web de nuestro servidor; no hay ninguna app que instalar.

- **Qué pasa por nuestro servidor.** Todo lo que va entre tu ordenador y tu móvil se cifra en uno y se abre en el otro: chats, fotos, cambios y lo que pides. Nuestro servidor pasa los mensajes cifrados sin guardarlos. Ve que los dos están conectados, cuándo y el tamaño de los mensajes.
- **Claves.** Cada móvil tiene su propia clave. Va en el código que escaneas, y la app te pide comparar un número antes de que un móvil nuevo pueda ver nada. Quitar un móvil no afecta a los demás.
- **Avisos.** Solo si los activas, en el móvil. Tu ordenador cifra cada aviso para ese móvil y lo envía por el servicio de notificaciones del navegador del móvil, como el de Apple, Google o Mozilla. Ese servicio ve cuándo llega un aviso a tu móvil, no lo que dice. Un aviso lleva el nombre del chat y qué ha pasado, nunca lo que escribió el agente.
- **Qué se queda en el móvil.** Los últimos 20 chats que abriste, la lista de chats y los mensajes que escribiste sin conexión, todo cifrado, para que puedas leerlos sin conexión. Se borran cuando quitas el móvil y la página se entera, o cuando borras los datos del sitio en el navegador.
- **Cuando cierras la ventana.** Si activas «Seguir funcionando al cerrar la ventana», la app se queda junto al reloj y el móvil sigue funcionando. Si sales de la app, el móvil deja de funcionar.

## Otros ordenadores (SSH, WSL y máquinas en la nube)

- **Hosts SSH.** La app se conecta directamente desde tu ordenador a los hosts que añades; nada pasa por nuestro servidor. Lo que escribes a un agente de allí, y los archivos y comandos con los que trabaja, están en ese ordenador. El chat se guarda en la base de datos cifrada de tu ordenador. Los hosts y sus chats no se sincronizan.
- **El ayudante.** Si aceptas, la app pone un pequeño programa en `~/.nexum-helper`, en el host. No abre ningún puerto ni necesita permisos de administrador. Mientras estás desconectado, o con la app cerrada, mantiene en marcha los agentes y los terminales y guarda lo que dicen hasta que vuelves; escribe eso, y lo que muestran tus terminales de allí, en archivos del host que solo tu usuario de allí puede leer, y borra los de más de 30 días la próxima vez que arranca. La app lo descarga de las versiones publicadas de este proyecto en GitHub, que ve tu dirección IP, y comprueba su firma. Se quita en Ajustes → Conexiones. Los worktrees creados en el host se quedan en `~/.nexum/worktrees` hasta que los borres.
- **Inicios de sesión allí.** Inicias sesión en el host con la CLI oficial, en una terminal. Ninguna credencial se copia al host ni desde él.
- **Claves de los hosts.** Cuando confías en un host nuevo, su clave se añade a tu archivo `known_hosts`, como hace `ssh`.
- **WSL.** El mismo ayudante, dentro de la distribución de Linux de tu propio ordenador.
- **Máquinas en la nube (experimental).** Las crean y las destruyen los scripts de tu proyecto, en tu ordenador, después de que los veas y los aceptes. La app no habla con ningún proveedor de nube ni te pide una clave. Lo que envíen tus scripts depende de ellos.

## Skills compartidas

Al compartir una skill, sus archivos van a nuestro servidor solo después de que veas la lista y pulses el botón para crear el enlace. Tienes que haber iniciado sesión. Los archivos no van cifrados de extremo a extremo y cualquiera con el enlace puede leerlos, así que no compartas nada secreto. Los archivos ocultos se dejan fuera. Al retirar el enlace, los archivos se borran del servidor, y también al eliminar tu cuenta. Quien ya añadió la skill conserva su copia.

## Dónde se ejecuta

En Cloudflare: Workers, D1 y Durable Objects. Los códigos de acceso se envían por correo a través de Resend, que recibe tu dirección y el código. La app ya no vende nada. Las suscripciones a Studio Pro de antes están en Stripe, el vendedor oficial (merchant of record, con Stripe Managed Payments), que tiene los datos de pago, las facturas, el correo y el identificador aleatorio de cuenta de esos suscriptores según su propia política de privacidad.

## Cuánto tiempo se guardan los datos

Tus datos se guardan hasta que elimines tu cuenta. Cerrar sesión no elimina la cuenta. Tras eliminarla, solo queda una marca: el identificador aleatorio de la cuenta y la hora de eliminación. Se conserva para que tus otros ordenadores no puedan volver a escribir en la cuenta eliminada. Otras dos cosas pueden quedar durante poco tiempo: los registros de verificación del inicio de sesión, que caducan en pocos minutos, y los canales de retransmisión del control desde el móvil de tus otros ordenadores, hasta que se desactive el control desde el móvil en cada uno de ellos.

## Cómo eliminarlo todo

En la aplicación, ve a Ajustes → Sincronización y privacidad → Eliminar cuenta. Esto cancela una suscripción a Studio Pro que siga activa y borra del servidor tu inicio de sesión, el estado de tu suscripción, tus datos sincronizados cifrados, las skills que compartiste y tus dispositivos y móviles emparejados. Stripe conserva sus propios registros de pagos anteriores, como exige la ley. Todo lo que hay en tus ordenadores, y tus inicios de sesión en las CLI, se queda donde está.

## Datos de uso anónimos (desactivados salvo que los actives)

La aplicación no envía nada sobre cómo la usas salvo que actives Ajustes → Sincronización y privacidad → «Compartir datos de uso anónimos». Viene desactivado, y sigue desactivado en un ordenador donde esté definido `DO_NOT_TRACK` o `NEXUM_TELEMETRY_DISABLED`, donde tu organización los haya desactivado, o en ejecuciones automáticas (CI).

Si lo activas, la aplicación envía estos eventos, y nada más, a la nube europea de PostHog, sin localizarte por tu dirección IP y sin perfiles de personas:

- Con cada evento: la versión de la aplicación, el sistema operativo y su versión, el tipo de procesador, un id de instalación aleatorio y un id aleatorio para esta ejecución.
- Aplicación abierta.
- Sesión iniciada o creada: qué CLI (Claude Code, Codex, Gemini, OpenCode y las demás de Ajustes → Cuentas y agentes), y chat o terminal.
- Mensaje enviado: qué CLI.
- Error del agente: qué CLI y una categoría (inicio de sesión, límite, red, cierre inesperado, otro).
- Proyecto añadido: cómo (una carpeta) y si es un repositorio Git.
- Panel dividido: cuántos paneles hay abiertos.
- Ajuste cambiado: qué ajuste (tema, idioma, Usar el SSH del sistema) y su nuevo valor.
- Datos de uso activados.

Nunca incluye tu código, instrucciones, respuestas, salida del terminal, nombres de archivos o proyectos, rutas, nombres de ramas, ids de cuenta ni correos. El id de instalación es aleatorio y solo está en tu ordenador; Ajustes → Sincronización y privacidad → Restablecer lo sustituye, así que los eventos posteriores no se pueden relacionar con los anteriores. Al desactivarlos, el envío se detiene en el acto; no se envía nada para avisarlo.

## Qué no hace nunca NexumAI Studio

- Ni anuncios.
- Ni venta de datos.
- Ni analítica, salvo que actives los datos de uso anónimos (ver arriba).

## Cambios

Los cambios de esta política se publican como versiones con fecha en el repositorio.
