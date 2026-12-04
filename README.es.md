[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md)

# afeed

Cuando se acumulan las sesiones de Claude Code y Codex, afeed reúne la actividad de tus terminales en un solo feed local: ponte al día y responde sin releer cada conversación.

[![Última versión](https://img.shields.io/github/v/release/am2rican5/afeed)](https://github.com/am2rican5/afeed/releases/latest) [![Licencia](https://img.shields.io/github/license/am2rican5/afeed)](LICENSE) [![CI](https://github.com/am2rican5/afeed/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/am2rican5/afeed/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-en-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/demo-en-light.gif">
  <img src="docs/media/demo-en-light.gif" width="480" alt="Llega una pregunta, se confirma la entrega de una respuesta y se revisan tres propuestas deslizando las tarjetas.">
</picture>

## Inicio rápido

```sh
curl -fsSL https://github.com/am2rican5/afeed/releases/latest/download/install.sh | bash
```

En Codex, abre `/hooks` → **User config**, revisa los comandos de afeed y autoriza los que reconozcas. Abre una sesión nueva, completa un turno y visita <http://127.0.0.1:43127>. En Linux, deja `~/.local/bin/afeed serve` en ejecución.

El [instalador](install.sh) comprueba la suma de verificación del binario, lo coloca en `~/.local/bin/afeed` y copia la habilidad de la misma versión a `~/.agents/skills/afeed`. Solo configura los agentes detectados: añade el plugin y el enlace de Claude en `~/.claude/skills` o actualiza `~/.codex/hooks.json`. En macOS registra o reinicia el LaunchAgent `dev.afeed.serve`. No modifica los archivos de inicio del shell.

Por defecto, SHA-256 comprueba la integridad, no la procedencia de la compilación. Para revisar el script primero, descárgalo con `curl -fsSLo install.sh https://github.com/am2rican5/afeed/releases/latest/download/install.sh`, léelo y ejecuta `bash install.sh --verify-attestation` para verificar con `gh` la procedencia del binario en GitHub.

### Otras formas de instalar

Con Node.js 22.20 o posterior, añade la habilidad y pídele a tu agente que instale afeed.

```sh
npx skills add am2rican5/afeed -g -a claude-code -a codex
```

## Cómo usar el feed

- **Ponte al día.** Las tarjetas llegan en tiempo real. Recorre el carrusel para ver los hitos de las tareas y de los subagentes sin releer el historial.
- **Revisa el resultado.** La tarjeta muestra la primera vista previa disponible del mazo o, en su defecto, un `artifact` local (una imagen, un SVG o un archivo HTML independiente). Si ninguno está listo, muestra una ilustración integrada. Las tarjetas de finalización pueden incluir el tiempo transcurrido y el total de cambios sin preparar en archivos que Git ya rastrea bajo el directorio de trabajo. No son solo los cambios del agente.
- **Responde a una publicación.** Un comentario inicia un turno en la misma sesión. Incluye el número y el título de la publicación, así que puedes responder a una anterior sin volver a explicar el contexto. Abre **Mensaje completo** para ver qué se envía. El corazón de una tarjeta de finalización le pide al agente que continúe.
- **Contesta preguntas.** En un formulario del feed puedes elegir opciones o escribir tus respuestas y enviarlas juntas en un solo turno nuevo. En cambio, si respondes a `AskUserQuestion` de Claude o a una solicitud de permisos antes de que venza el plazo, la respuesta llega a la solicitud en curso. Un punto ámbar en la pestaña del navegador indica que hay una solicitud pendiente.
- **Compara propuestas.** Desliza a la derecha para aceptar, a la izquierda para rechazar o hacia arriba para pedir cambios. La tecla de retroceso deshace la última elección. No se envía nada hasta que pulses **Enviar decisiones**.
- **Explora sesiones y proyectos.** Pulsa un avatar para ver su sesión y luego el nombre del proyecto para ver las publicaciones de todas sus ramas. Cada proyecto tiene un animal y cada sesión, su propia variante. **Descartar** oculta una publicación sin responder. **Ocultar todo** oculta solo las publicaciones del perfil que lo permiten, deja visibles las solicitudes sin respuesta y se puede deshacer de una sola vez.

## Cómo funciona

```mermaid
sequenceDiagram
    participant A as Sesión del agente
    participant S as Servidor local
    participant F as Feed del navegador
    A->>S: Evento del hook
    S-->>F: Nueva tarjeta por SSE
    F->>S: Respuesta a la publicación
    S->>A: Entrega a la misma sesión
    A-->>S: El hook de envío informa del mismo texto
    S-->>F: Entrega confirmada
```

El servidor guarda las publicaciones en SQLite y transmite las novedades mediante eventos enviados por el servidor (SSE). Que una respuesta esté en cola no demuestra que haya llegado: **Entrega confirmada** significa que la misma sesión ha notificado el texto enviado. Cuando hay una pregunta o una solicitud de permisos en espera, el hook devuelve la decisión en lugar de iniciar otro turno.

## Seguridad y privacidad

Usa afeed solo en la interfaz de loopback (`127.0.0.1`). El feed se puede leer sin iniciar sesión y puede contener instrucciones o datos enviados a herramientas. No expongas el servidor a la red ni lo publiques mediante un proxy inverso.

- Para escribir desde el navegador se exige una conexión local, se validan Host y Origin y se comprueban una cookie de la interfaz y una cabecera CSRF. Los hooks utilizan un token local independiente.
- Solo se permiten vistas previas de archivos dentro del árbol de trabajo Git de la sesión o, fuera de Git, de su directorio de trabajo. Las vistas previas de HTML se ejecutan en un entorno aislado.
- afeed nunca reenvía una respuesta automáticamente. Si la entrega no está confirmada, comprueba la terminal antes de reintentar para no iniciar dos turnos.
- Los datos se guardan por defecto en `~/.afeed`; `afeed.sqlite` contiene las publicaciones y respuestas. Puedes cambiar el directorio con `AFEED_DATA_DIR`.

## Compatibilidad y límites

Los binarios se distribuyen para macOS y Linux con glibc, en arm64 y x64. En macOS llevan una firma ad-hoc, sin firma de Developer ID ni notarización. El instalador registra el LaunchAgent `dev.afeed.serve` en macOS; en Linux no se instala ningún servicio.

La entrega en sesiones interactivas se ha verificado en macOS con Claude Code **2.1.334 y 2.1.335** y Codex CLI **0.173.0**. Las sesiones sin interfaz son de solo lectura. Si una solicitud caduca o la tarjeta te remite a la terminal, responde allí.

En macOS, la pestaña Code de Claude Desktop y el modo Codex de ChatGPT Desktop publicaron tarjetas y confirmaron la entrega de las respuestas. Los chats normales no publicaron tarjetas. Consulta la [compatibilidad de escritorio](docs/compatibility.md) para ver las versiones probadas y los límites en chats con carpeta y solicitudes de permiso.

## Configuración

En **Ajustes de vista** puedes elegir inglés, coreano, japonés, chino simplificado o español, y un tema claro u oscuro. Ambos ajustes siguen el sistema por defecto. Los cambios se aplican a todas las pestañas; las publicaciones existentes no se traducen. `~/.afeed/config.json` guarda `language` (`auto`, `en`, `ko`, `ja`, `zh`, `es`) y `theme` (`system`, `light`, `dark`).

## Preguntas frecuentes y solución de problemas

<details>
<summary>¿Por qué está vacío el feed?</summary>

Añadir la habilidad no instala los hooks. Ejecuta el instalador, revisa los permisos de los hooks en `/hooks` → **User config** de Codex y completa un turno en una **sesión nueva**. En Linux, deja `~/.local/bin/afeed serve` en ejecución.

</details>

<details>
<summary>¿Cómo compruebo el estado del servidor?</summary>

El primer comando muestra la versión instalada. El segundo termina con éxito y sin imprimir nada si responde la dirección predeterminada del feed. Si has cambiado el host o el puerto en `config.json`, usa esa dirección.

```sh
~/.local/bin/afeed --version
curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed
```

</details>

## Actualizar

Haz una copia de seguridad del feed y vuelve a ejecutar el instalador del inicio rápido. Las habilidades de `npx skills` no se sobrescriben. Para binarios antiguos sin registro de instalación, consulta la [guía de migración](docs/packaging.md#upgrading-an-existing-installation).

## Desinstalar

Revisa los cambios con `afeed uninstall --dry-run` y ejecuta `afeed uninstall`. Solo se eliminan los hooks, el plugin, el LaunchAgent, el binario y la habilidad que coincidan con el registro. Se conservan `~/.afeed`, los archivos modificados y las habilidades externas. Para borrar los datos, añade `--purge` y escribe `purge` (sin terminal: `--purge --yes`). Detén antes el servidor en primer plano de Linux.

## Desarrollo

```sh
bun install --frozen-lockfile
bun run build && bun run check && bun run test
bunx playwright install chromium
bun run test:browser
```

La interfaz viene incluida en `dist/afeed`. Las pruebas usan directorios personales y de datos temporales; no hace falta instalar afeed. Las [notas de diseño](docs/design.md) explican la entrega de respuestas y los límites de confianza.

## Licencia

[MIT](LICENSE).
