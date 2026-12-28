<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Logo de NexumAI Studio">

# NexumAI Studio

**Todos tus agentes de programación y todas tus cuentas, en una sola app de escritorio.**

Claude Code, Codex, Gemini CLI, OpenCode y 16 más. Gratis para uso no comercial.

[![Última versión](https://img.shields.io/github/v/release/lgiucleab/NexumAI-Studio?label=versión)](https://github.com/lgiucleab/NexumAI-Studio/releases/latest)
[![CI](https://github.com/lgiucleab/NexumAI-Studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/lgiucleab/NexumAI-Studio/actions/workflows/ci.yml)
[![Licencia: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licencia-PolyForm_Noncommercial_1.0.0-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/plataforma-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)

[Descargar](https://github.com/lgiucleab/NexumAI-Studio/releases/latest) · [Web](https://nexumai.dev) · [Privacidad](docs/PRIVACY.es.md) · [Contribuir](CONTRIBUTING.md) · [English](README.md)

<img src="docs/images/chat.png" alt="Un chat con Claude Code en NexumAI Studio, con el cambio que hizo y los archivos modificados al lado" width="900">

</div>

## Qué es

NexumAI Studio ejecuta las CLI oficiales de programación con IA que ya tienes y muestra cada una como un chat o una terminal. Cada cuenta tiene su propia carpeta de configuración, así que puedes trabajar con varias a la vez, en proyectos distintos o en el mismo.

Nunca llama a la API de un modelo ni te pide una clave de API. Tus inicios de sesión de las CLI se quedan donde las CLI los guardan.

[Instalar](#instalar) · [Funciones](#funciones) · [Privacidad y principios](#privacidad-y-principios) · [Compilar desde el código](#compilar-desde-el-código) · [Licencia](#licencia)

## Funciones

### Todos los agentes, todas las cuentas

Claude Code, Codex CLI, Gemini CLI y OpenCode ya funcionan, y hay 16 más en beta: GitHub Copilot, Cursor, Grok, Factory Droid, Kiro, Antigravity, Kimi Code, Qwen Code, Kilo Code, Goose, Auggie, Hermes, MiMo Code, DeepSeek Harness, Pi y OMP.

Añade todas las cuentas que tengas. Para entrar en Claude basta un clic y tu navegador. La barra de estado muestra cuánto queda de cada límite y, cuando una cuenta se agota, el chat puede pasar a la que tenga más margen. En Claude ese cambio está desactivado hasta que lo actives.

<div align="center">
<img src="docs/images/usage.png" alt="El menú de uso: cuándo se renuevan los límites de Claude, Codex y Gemini, y cuánto se ha gastado" width="452">
</div>

### Chats y terminales

- La misma sesión es un chat legible, con diffs, Markdown y diagramas, o la terminal de la propia CLI. Lo que hablas con Claude Code o Codex en la terminal aparece en el chat cuando vuelves.
- Cierra la app y tus agentes y terminales siguen en marcha. Un agente que necesita tu permiso te espera. (Desactivado de entrada en Windows, donde es nuevo. **Salir por completo** lo detiene todo).
- Las terminales tienen comandos rápidos, un historial de la shell por proyecto, rutas de archivos en las que puedes hacer clic y una ventana flotante sobre cualquier pantalla. Los colores pueden venir de Ghostty o Warp.
- Los chats, las terminales, los archivos y el navegador se colocan lado a lado, apilados o en su propia ventana.
- Puedes dictar. La voz se convierte en texto en tu ordenador, con un modelo que tú decides descargar, y puedes enseñarle las palabras que oye mal. Las respuestas se pueden leer en voz alta con las voces de tu propio ordenador.
- Adjunta archivos con `@` y otros chats con `#`, pasa un chat a otro agente y trae los chats que ya tienes en Claude Code y Codex.
- ⌘K / Ctrl+K encuentra cualquier chat, archivo o acción.

### Código y revisión

- Mira qué ha cambiado, prepara, confirma y sube. **Crear pull request** lo hace todo con un clic, con los textos ya escritos.
- Compara con cualquier rama o commit, comenta las líneas que quieras cambiar y envía los comentarios a un agente. También puedes ver qué líneas escribieron los agentes y seguir las comprobaciones e hilos de un pull request en una pestaña.
- Edita archivos con guardado automático y un aviso cuando un agente cambia el mismo. Ve a las definiciones, edita Markdown con formato y CSV como tablas, ejecuta cuadernos de Jupyter con tu propio Python y abre PDF, imágenes, sonido y vídeo.
- El navegador integrado tiene pestañas, perfiles y tamaños de móvil, tableta y portátil. Elige una parte de la página, o dibuja sobre ella, y pásala a un chat con una nota.

### Varios agentes a la vez

<div align="center">
<img src="docs/images/crew.png" alt="El chat de un coordinador con tres trabajadores: uno ha terminado, otro trabaja y otro hace una pregunta" width="760">
</div>

- Cada chat puede trabajar en su propio git worktree, así que los agentes no se pisan.
- Un coordinador divide un objetivo y pone en marcha a sus propios trabajadores, y ves qué hace o pregunta cada uno.
- **Comparar** pregunta lo mismo a entre dos y seis agentes y te deja quedarte con la mejor respuesta.
- Los mensajes esperan en cola hasta que se renueva un límite, y las automatizaciones ejecutan mensajes con un horario.
- Las incidencias y pull requests de GitHub, GitLab, Linear y Jira están en un solo sitio, y cualquier incidencia puede iniciar un worktree.

### Lejos de tu mesa

<div align="center">
<img src="docs/images/phone.png" alt="La página del móvil: la lista de chats y un chat en el que Claude pide ejecutar las pruebas" width="560">
</div>

- Responde a tus agentes desde el móvil. No hay que instalar nada: escaneas un código y se abre en el navegador. El ordenador tiene que estar encendido y con la app abierta, y cada lado muestra cuándo alguien escribe en el otro. Desde el móvil también puedes empezar chats, poner mensajes en cola, enviar fotos, ver los cambios, hacer commit, push y merge, y recibir un aviso cuando un chat te necesita. La app puede seguir junto al reloj cuando cierras su ventana.
- Sincroniza tus chats y ajustes entre ordenadores, con cifrado de extremo a extremo y gratis.
- Ejecuta agentes en un ordenador con Linux o macOS al que llegues por SSH, o en WSL. Siguen trabajando si se corta la conexión. La app instala allí un pequeño ayudante, solo si aceptas.
- Configura tu propio bot de Telegram y escríbele desde donde quieras. El agente trabaja en tu ordenador y te pregunta antes de editar.

### A tu gusto

- Una sola lista de servidores MCP para todos tus agentes, y skills que puedes compartir con un enlace.
- El comando `nexum` crea worktrees y chats desde una terminal, y los agentes también pueden usarlo.
- Un enlace `nexumai:new?prompt=…&repo=owner/name` abre la app con un mensaje ya escrito. No se envía nada hasta que tú lo haces.
- Temas de un repositorio de git o de una carpeta, en el formato de Orca, y atajos que cambias en los ajustes o en `keybindings.json`.
- Notificaciones solo cuando un agente te necesita o algo ha fallado, con un sonido para cada tipo y silencio por chat.
- Una lista del procesador y la memoria que usa cada chat y cada terminal, con un botón para terminarlos.
- 11 idiomas. El inglés y el español están revisados a mano; el resto son traducciones automáticas.

## Instalar

Descarga el instalador para tu sistema desde la [última versión](https://github.com/lgiucleab/NexumAI-Studio/releases/latest):

| Sistema | Archivo     |
| ------- | ----------- |
| macOS   | `.dmg`      |
| Windows | `.exe`      |
| Linux   | `.AppImage` |

La app se actualiza sola: cuando sale una versión nueva, un aviso ofrece **Reiniciar para actualizar**. En **Ajustes → General** puedes hacer que solo te avise, que nunca busque por su cuenta o que espere unos días desde que sale una versión.

Las versiones aún no están firmadas, así que la primera apertura necesita un paso más:

- **macOS:** ábrela una vez y cierra el aviso. Después ve a **Ajustes del Sistema → Privacidad y seguridad** y haz clic en **Abrir igualmente**. En macOS 14 o anterior, haz clic derecho en la app y elige **Abrir**.
- **Windows:** si aparece SmartScreen, haz clic en **Más información** y luego en **Ejecutar de todas formas**.

También necesitas al menos una de las CLI. NexumAI Studio puede instalarlas desde **Ajustes → Cuentas y agentes**.

## Avanzado

### Máquinas en la nube

<details>
<summary>Máquinas que crean y eliminan tus propios scripts (experimental)</summary>

Experimental. En el `nexum.yaml` del proyecto, da a cada máquina un script que la crea y otro que la elimina:

```yaml
machines:
  sandbox:
    create: ./scripts/vm-up.sh
    destroy: ./scripts/vm-down.sh
```

Se ejecutan en tu ordenador, después de que la app te los muestre y los aceptes. `create` imprime cómo llegar a la máquina por SSH, por ejemplo `root@203.0.113.7`, en su última línea, cuando SSH ya responde. Si falla o lo detienes, también se ejecuta `destroy`. Ambos reciben `NEXUM_ROOT_PATH`, `NEXUM_MACHINE_ID` y `NEXUM_MACHINE_NAME`; `destroy` recibe además `NEXUM_MACHINE_ADDRESS`. Quitar el host de la lista no elimina la máquina: usa **Destruir la máquina**. Tu proveedor puede cobrarte mientras exista.

</details>

### Política de empresa

<details>
<summary>Lo que un administrador puede decidir en un ordenador</summary>

Un administrador puede decidir estas cosas en un ordenador. Todas son opcionales:

```json
{
  "organization": "Acme",
  "telemetry": false,
  "updates": "check",
  "allowedClis": ["claude", "codex"],
  "maxPermissionMode": "ask",
  "phone": false,
  "sync": false,
  "bots": false,
  "cookieImport": false,
  "autoAccountSwitch": false
}
```

- `telemetry`: `false` mantiene desactivados los datos de uso anónimos.
- `updates`: `off`, `check` o `install`. Con `off` la app nunca busca por su cuenta; el botón de los ajustes sigue funcionando.
- `allowedClis`: las únicas CLI que la app puede iniciar.
- `maxPermissionMode`: lo poco que puede preguntar un chat. `plan` solo planifica, `ask` pregunta antes de editar, `acceptEdits` edita archivos sin preguntar. Vale para Claude Code, Codex y OpenCode; las demás CLI se quedan con su modo por defecto. Codex y OpenCode no tienen un modo que pregunte antes de cada edición, así que con `ask` solo leen.
- `phone`, `sync`, `bots`, `cookieImport`, `autoAccountSwitch`: `false` lo desactiva: el control desde el teléfono, la sincronización entre ordenadores, los bots, la importación de cookies y el paso a otra cuenta al llegar a un límite.
- `organization`: el nombre que muestran los ajustes, como en «Definido por Acme».

| Sistema | Dónde                                                                                                       |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| macOS   | Preferencias gestionadas de `io.github.lgiucleab.nexum`                                                     |
| Windows | `HKLM\SOFTWARE\Policies\NexumAI\Studio` (`true` y `false` como 1 y 0, `allowedClis` con comas o como lista) |
| Linux   | `/etc/nexum/policy.json`, propiedad de root                                                                 |

Se lee al abrir la app. Si no se puede leer, se aplica lo más estricto: sin datos de uso, sin actualización automática, sin iniciar ninguna CLI y con todo lo anterior desactivado, y la app dice por qué. No impide que alguien escriba el nombre de una CLI en un terminal ni que cambie allí los ajustes de la propia CLI.

</details>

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

Los issues y pull requests son bienvenidos. Consulta [CONTRIBUTING.md](CONTRIBUTING.md); las contribuciones requieren firmar el [CLA](CLA.md). ¿Has encontrado un problema de seguridad? Comunícalo en privado: mira [SECURITY.md](SECURITY.md).

## Agradecimientos

Gran parte de la interfaz sigue a [Orca](https://github.com/stablyai/orca) (MIT), y parte de su código está portado aquí; consulta [LICENSES/orca.txt](LICENSES/orca.txt).

El dictado funciona con [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0). Sus modelos se descargan de Hugging Face cuando los pides: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), de NVIDIA (CC-BY-4.0, convertido a ONNX), y [Whisper](https://github.com/openai/whisper), de OpenAI (MIT, convertido a ONNX).

## Licencia

**Gratis para uso no comercial**, con la [PolyForm Noncommercial License 1.0.0](LICENSE). Puedes usar, modificar y compartir el código para cualquier fin no comercial. Para uso comercial, contacta con nosotros abriendo una [incidencia](https://github.com/lgiucleab/NexumAI-Studio/issues). Las versiones ya publicadas conservan su licencia: AGPL-3.0 hasta la 0.2.0 y FSL-1.1-ALv2 la 0.3.0.
