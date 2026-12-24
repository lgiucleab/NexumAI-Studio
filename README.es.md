<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Logo de NexumAI Studio">

# NexumAI Studio

**Claude Code, Codex, Gemini CLI y OpenCode, con todas tus cuentas, en una sola app de escritorio.**

[![Última versión](https://img.shields.io/github/v/release/lgiucleab/NexumAI-Studio?label=versión)](https://github.com/lgiucleab/NexumAI-Studio/releases/latest)
[![Licencia: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licencia-PolyForm_Noncommercial_1.0.0-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/plataforma-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)

[Descargar](https://github.com/lgiucleab/NexumAI-Studio/releases/latest) · [Privacidad](docs/PRIVACY.es.md) · [Contribuir](CONTRIBUTING.md) · [English](README.md)

<img src="docs/images/chat.png" alt="NexumAI Studio: un chat con Claude Code, su diff y el control de código" width="860">

</div>

## Qué es

NexumAI Studio ejecuta las CLI oficiales de programación con IA que ya tienes instaladas y muestra cada una como un chat o una terminal. Cada cuenta tiene su propia carpeta de configuración, así que puedes usar varias cuentas a la vez, en proyectos distintos o en el mismo, cada sesión en su propio git worktree.

Nunca llama a la API de un modelo ni te pide una clave de API. Tus inicios de sesión de las CLI se quedan donde las CLI los guardan.

## Funciones

- **Todas las CLI, todas las cuentas.** Claude Code, Codex CLI, Gemini CLI y OpenCode, más otros 16 agentes en beta (Copilot, Cursor, Grok, Qwen Code…), con todas las cuentas que tengas. Cuando una llega a su límite, el chat puede pasar a la cuenta con más margen.
- **Chat o terminal.** Un chat legible con diffs, Markdown y diagramas, o la terminal de la propia CLI, para la misma sesión. Lo que hablas con Claude Code o Codex en la terminal aparece en el chat cuando vuelves.
- **Una terminal a tu gusto.** Comandos rápidos para un proyecto o para todos, una terminal flotante sobre cualquier pantalla, un historial de la shell por proyecto, rutas de archivos que se abren con ⌘-clic (Ctrl en los demás sistemas) y colores importados de Ghostty o Warp.
- **El trabajo sigue cuando sales.** Cierra la app y tus agentes y terminales siguen en marcha, aquí y en tus hosts SSH; ábrela de nuevo y están donde los dejaste. Si se reinicia tu ordenador, los terminales vuelven con su último texto y una shell nueva. Un agente que necesita tu permiso te espera. **Salir por completo** lo detiene todo, y en Ajustes → Terminal se desactiva. (Desactivado de entrada en Windows, donde es nuevo).
- **Pestañas y divisiones.** Arrastra chats, terminales, archivos y el navegador a grupos lado a lado o apilados.
- **Control de código.** Prepara, confirma y sube cambios sin salir de la app. **Crear PR** lo hace todo con un clic, con los textos ya escritos.
- **Revisión.** Compara con cualquier rama o commit, comenta una o varias líneas y envía los comentarios a un agente, mira qué líneas escribieron los agentes y sigue las comprobaciones e hilos de un pull request en una pestaña. Un grafo de Git muestra el historial.
- **Código y archivos.** Edita con guardado automático y un aviso cuando un agente cambia el mismo archivo, ve a las definiciones, encuentra cualquier archivo con ⌘P / Ctrl+P y gestiona los archivos desde el árbol. El Markdown se edita con formato, los CSV como tablas, y los cuadernos de Jupyter se ejecutan con tu propio Python. Visores de PDF, imágenes, sonido y vídeo.
- **Un navegador integrado.** Páginas en pestañas, cada una con su historial, búsqueda en la página, zoom, descargas y tamaños de móvil, tableta y portátil. Con Anotar puedes elegir una parte de la página, o dibujar sobre ella, y pasarla a un chat con una nota. Los perfiles mantienen sesiones separadas, las cookies se importan de Chrome sitio a sitio y los accesos guardados solo se rellenan cuando eliges uno.
- **Actividad y uso.** Mira qué agentes te necesitan y cuánto queda de cada límite, desde la barra lateral y la barra de estado. Activa el uso en vivo para preguntar directamente a cada proveedor.
- **Notificaciones.** Solo cuando un agente te necesita o algo ha fallado; una respuesta terminada solo marca el chat como no leído. Mientras usas la app, los demás chats te avisan en su esquina. Un sonido para cada tipo, o tu propio archivo, y silencio para un chat o un worktree entero.
- **Recursos.** El procesador y la memoria que usa cada chat y cada terminal, con un botón para terminarlos.
- **Dictado.** Habla en vez de escribir. La voz se convierte en texto en tu ordenador, con un modelo que tú decides descargar.
- **Equipos y colas.** Pasa trabajo entre agentes, deja que un coordinador ponga a trabajar a otros en worktrees separados y deja mensajes en cola para cuando se renueve un límite.
- **Automatizaciones.** Mensajes que se ejecutan con un horario, cada uno como un chat normal, también con la app cerrada si lo marcas.
- **Tareas.** Incidencias y pull requests de GitHub, GitLab, Linear y Jira, y un worktree a partir de cualquier incidencia.
- **Servidores MCP y skills.** Una sola lista de servidores MCP para todos tus agentes, y skills que puedes compartir con un enlace.
- **El comando `nexum`.** Crea worktrees y chats desde una terminal, o deja que lo haga un agente.
- **Tu propio bot de Telegram.** Escríbele desde el móvil; el agente trabaja en tu ordenador y te pregunta antes de editar.
- **Temas.** Colores de un repositorio de git o de una carpeta, en el formato de Orca, y tres iconos de la app.
- **Tus propios atajos.** Cambia cualquiera en los ajustes o en `keybindings.json`.
- **Agentes en otros ordenadores.** Ejecuta un chat o una terminal en un ordenador con Linux o macOS al que llegues por SSH, o en una distribución de Linux de WSL. Sus archivos, cambios, commits y puertos se ven aquí, y los agentes siguen trabajando si se corta la conexión. Ajustes → Agentes y Cuentas muestra los de cada ordenador. La app instala allí un pequeño ayudante, solo si aceptas.
- **Máquinas en la nube (experimental).** Las crean y las destruyen tus propios scripts: mira [Máquinas en la nube](#máquinas-en-la-nube).
- **Ventanas.** Lleva un chat, una terminal o un archivo a su propia ventana.
- **Sincronización y móvil.** Sincronización cifrada de extremo a extremo entre tus dispositivos, y control desde el móvil.
- **Salta a cualquier sitio.** ⌘K / Ctrl+K encuentra cualquier chat, archivo o acción; los ajustes también se pueden buscar.
- **11 idiomas.** Inglés y español revisados a mano; el resto, traducción automática.

## Instalar

Descarga el instalador para tu sistema desde la [última versión](https://github.com/lgiucleab/NexumAI-Studio/releases/latest):

| Sistema | Archivo              |
| ------- | -------------------- |
| macOS   | `.dmg`               |
| Windows | `.msi` o `.exe`      |
| Linux   | `.AppImage` o `.deb` |

La app se actualiza sola: cuando sale una versión nueva, un aviso ofrece **Reiniciar para actualizar**. En **Ajustes → Actualizaciones** puedes hacer que solo te avise, que nunca busque por su cuenta o que espere unos días desde que sale una versión.

Las versiones aún no están firmadas, así que la primera apertura necesita un paso más:

- **macOS:** haz clic derecho en NexumAI Studio en Aplicaciones, elige **Abrir** y luego **Abrir** otra vez.
- **Windows:** si aparece SmartScreen, haz clic en **Más información** y luego en **Ejecutar de todas formas**.

También necesitas al menos una de las CLI. NexumAI Studio puede instalarlas desde **Ajustes → Cuentas → Este dispositivo**.

## Máquinas en la nube

Experimental. En el `nexum.yaml` del proyecto, da a cada máquina un script que la crea y otro que la elimina:

```yaml
machines:
  sandbox:
    create: ./scripts/vm-up.sh
    destroy: ./scripts/vm-down.sh
```

Se ejecutan en tu ordenador, después de que la app te los muestre y los aceptes. `create` imprime cómo llegar a la máquina por SSH, por ejemplo `root@203.0.113.7`, en su última línea, cuando SSH ya responde. Si falla o lo detienes, también se ejecuta `destroy`. Ambos reciben `NEXUM_ROOT_PATH`, `NEXUM_MACHINE_ID` y `NEXUM_MACHINE_NAME`; `destroy` recibe además `NEXUM_MACHINE_ADDRESS`. Quitar el host de la lista no elimina la máquina: usa **Destruir la máquina**. Tu proveedor puede cobrarte mientras exista.

## Política de empresa

Un administrador puede decidir tres cosas en un ordenador:

```json
{ "telemetry": false, "updates": "check", "allowedClis": ["claude", "codex"] }
```

- `telemetry`: `false` mantiene desactivados los datos de uso anónimos.
- `updates`: `off`, `check` o `install`. Con `off` la app nunca busca por su cuenta; el botón de los ajustes sigue funcionando.
- `allowedClis`: las únicas CLI que la app puede iniciar.

| Sistema | Dónde                                                                                              |
| ------- | -------------------------------------------------------------------------------------------------- |
| macOS   | Preferencias gestionadas de `io.github.lgiucleab.nexum`                                            |
| Windows | `HKLM\SOFTWARE\Policies\NexumAI\Studio` (`telemetry` como 0, `allowedClis` con comas o como lista) |
| Linux   | `/etc/nexum/policy.json`, propiedad de root                                                        |

Se lee al abrir la app. Si no se puede leer, se aplica lo más estricto: sin datos de uso, sin actualización automática y sin iniciar ninguna CLI, y la app dice por qué. No impide que alguien escriba el nombre de una CLI en un terminal.

## Privacidad y principios

1. **Sin APIs ni claves de API de proveedores de IA.** Solo las CLI oficiales. La única excepción es el endpoint de uso de cada proveedor, para mostrar tus límites.
2. **Tus credenciales no se mueven.** El inicio de sesión siempre lo hace la CLI oficial, en la terminal integrada o en tu navegador. Si activas el uso en vivo, la app lee en memoria el token de una CLI y lo envía solo al endpoint de uso de ese proveedor. El navegador integrado guarda sus cookies y los accesos guardados en la base de datos cifrada de la app. Los accesos guardados solo se sincronizan si lo activas, cifrados de extremo a extremo con claves poscuánticas. Las claves que pegas para Linear, Jira o Telegram se quedan en el almacén de secretos de tu sistema y solo van a ese servicio.
3. **Cambiar de cuenta solo cambia de carpeta.** La CLI pasa a usar la carpeta de configuración de otra cuenta, con una copia de esa única conversación para poder seguirla, y nunca se copian credenciales.
4. **Los datos de uso anónimos están desactivados** hasta que los actives.

Lee la [política de privacidad](docs/PRIVACY.es.md) completa.

## Compilar desde el código

Necesitas [Rust](https://rustup.rs) (estable), [bun](https://bun.sh) y los [requisitos de Tauri 2](https://tauri.app/start/prerequisites/) para tu sistema.

```bash
bun install
bun run tauri dev
```

Ejecuta las comprobaciones:

```bash
bun run lint && bun run test && bun run e2e
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

## Contribuir

Los issues y pull requests son bienvenidos. Consulta [CONTRIBUTING.md](CONTRIBUTING.md); las contribuciones requieren firmar el [CLA](CLA.md).

## Agradecimientos

Gran parte de la interfaz sigue a [Orca](https://github.com/stablyai/orca) (MIT), y parte de su código está portado aquí; consulta [LICENSES/orca.txt](LICENSES/orca.txt).

El dictado funciona con [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0). Sus modelos se descargan de Hugging Face cuando los pides: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), de NVIDIA (CC-BY-4.0, convertido a ONNX), y [Whisper](https://github.com/openai/whisper), de OpenAI (MIT, convertido a ONNX).

## Licencia

**Gratis para uso no comercial**, con la [PolyForm Noncommercial License 1.0.0](LICENSE). Puedes usar, modificar y compartir el código para cualquier fin no comercial. Para uso comercial, contacta con nosotros abriendo una [incidencia](https://github.com/lgiucleab/NexumAI-Studio/issues). Las versiones ya publicadas conservan su licencia: AGPL-3.0 hasta la 0.2.0 y FSL-1.1-ALv2 la 0.3.0.
