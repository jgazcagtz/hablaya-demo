# Donaciones, idiomas y experiencia oral — 12 de septiembre de 2026

Esta auditoría documenta la implementación y las pruebas locales previas a su publicación. La publicación se verifica por separado mediante el SHA de `main`, el estado del despliegue y los dominios de producción.

## Cambios para el usuario

| Flujo | Resultado implementado |
| --- | --- |
| Cambiar idioma y recibir `language_unlock_required` | Mensaje localizado y apertura de la donación; se conserva la selección para volver a guardar. |
| Descubrir la donación | CTA junto al idioma en Ajustes, tarjeta visible en Hoy y acceso contextual al repetir la prueba. Se ocultan ofertas de desbloqueo para donantes activos. |
| Primera evaluación | Prueba oral gratuita de cuatro preguntas; entrada A0 conservada para principiantes o quien no pueda usar el micrófono. |
| Repetir la evaluación | Requiere donación después de una evaluación completada. Una prueba cancelada/incompleta no consume el primer intento gratuito. |
| Cambiar de idioma de práctica | Una donación desde US$1 (USD), una sola vez, permite cambiar entre los 16 idiomas de práctica con IA. No crea una suscripción. La disponibilidad de cursos estructurados es independiente. |
| Promociones internas | Zentix y MiniTiendAI en Hoy y Ajustes, con textos en los 16 idiomas, apertura en otra pestaña y enlaces sin datos del estudiante ni scripts externos. |
| Actividades de voz | Historia por turnos; aclarar y confirmar; explicar y comparar. Los temas, niveles y turnos aceptados se validan en el servidor. |

## Auditoría y correcciones

La recuperación visual del bloqueo de idioma existía en `saveProfile`, pero faltaba en `savePrefs`, que es donde se cambia el idioma. Ahora ambos caminos abren la donación.

Stripe usa Checkout embebido, SDK 22.6.2 y API `2026-08-26.dahlia`. El webhook y la recuperación autenticada comparten el registro de pagos. Se comprueban la finalidad HablaYa, moneda, estado pagado e identidad del usuario. El retorno no concede acceso por parámetros del navegador. La consulta de recuperación verifica el cargo para no reactivar una donación completamente reembolsada, incluso si el evento de reembolso se retrasa. Los retornos pendientes conservan su referencia para reintentar; los reembolsados o expirados terminan con un mensaje adecuado.

Se corrigieron reintentos tras fallos de carga de Stripe, el montaje tardío al cerrar la ventana, la reutilización de una clave de idempotencia con otro importe y las respuestas tardías después de cambiar de cuenta. La selección inicial del idioma gratuito se fija mediante una transacción. La finalización de la evaluación usa una reserva por cuenta para impedir que sesiones abiertas en paralelo permitan repetirla gratuitamente.

Las respuestas de la prueba oral se graban y se envían a ElevenLabs desde el servidor para transcripción. No se acepta una respuesta escrita como evidencia oral. Las grabaciones tienen límites de duración/tamaño y el cierre cancela captura y subida. El resultado es una **estimación oral provisional**, como máximo B2 con estas cuatro tareas; no se inventan puntuaciones de pronunciación, comprensión auditiva, lectura o escritura. La interfaz permite leer las instrucciones para accesibilidad. Se corrigió la dirección de preguntas en otro idioma dentro de la interfaz árabe.

Chat y Voz conservan Cerebras para las respuestas interactivas. La desconexión del cliente cancela la solicitud al proveedor, también antes de recibir cabeceras. Los cuerpos de respuesta detenidos tienen un límite de inactividad de 8 segundos y un límite total de 45 segundos; una cancelación no guarda ni presenta una respuesta de recuperación no solicitada. Los tokens temporales de voz se sirven con `no-store`.

## Evidencia

Validación final: **2.526 pruebas aprobadas en 227 archivos**, **44 pruebas de navegador de Chat/Voz** y **6 pruebas de navegador de evaluación oral**. Build y las siete auditorías de release aprobados. Se limitó Vitest a cuatro procesos para evitar saturar la máquina durante la batería completa.

QA adicional de donación: un Checkout pendiente cancelado no se monta al llegar la respuesta; cambiar de US$5 a US$3 tras un fallo usa IDs diferentes y monta una sola vez. Donación y anuncios en árabe no desbordan a 320 px; los anuncios también se comprobaron a 1440 px. Evidencia en `output/playwright/donation-browser-qa-2026-09-12.json` y capturas `settings-ads-ar-320.png` / `settings-ads-ar-1440.png`.

| Tipo de comprobación | Alcance |
| --- | --- |
| Pruebas automáticas del backend | Permisos, primera prueba/repeticiones, respuestas orales, concurrencia, reembolsos, pagos pendientes, identidad e idempotencia. |
| Navegador con entradas controladas | Componentes reales de la aplicación con API y micrófono simulados; español y árabe, móvil, cancelación, recuperación y navegación entre preguntas. |
| Proveedores reales | Una muestra sintética en español con variables de producción: Cerebras, ElevenLabs TTS y ElevenLabs STT. No se utilizaron datos personales. |
| Sitio actual | `/api/health` y `/api/config` respondieron HTTP 200; la configuración pública muestra mínimo de donación de 100 centavos USD y los 16 idiomas. |
| Stripe en producción | Vercel lista las variables necesarias, pero los valores Stripe no están disponibles mediante `env run`; el conector accesible corresponde a MiniTiendAI sandbox. No se confirmó el dashboard de HablaYa, eventos configurados, cobro real ni entrega real del webhook. |

Muestra de proveedores tomada el 12 de septiembre a las 20:04 UTC desde Windows:

| Medición | Resultado |
| --- | ---: |
| Cerebras `gpt-oss-120b`, primer texto visible | 2.444 s |
| Cerebras, respuesta completa | 2.598 s |
| ElevenLabs Flash 2.5, primeros bytes de audio | 0.747 s |
| ElevenLabs, transcripción de la muestra | 0.848 s |

Estas cifras son una sola muestra por proveedor; **no son percentiles ni latencia completa de una conversación autenticada con micrófono**. El detalle local está en `.cache/voice-provider-smoke-2026-09-12.json`.

Los registros de build, auditoría y pruebas están en `output/support-voice-build.log`, `output/support-voice-audit-release.log`, `output/support-voice-full-tests.log` y `output/support-chat-voice-browser.log`.

## Comprobaciones de producción

El despliegue debe verificarse contra el SHA de `main` y los dominios de producción. Una donación real en la cuenta Stripe correcta y una conversación autenticada con micrófono real requieren comprobaciones adicionales: las pruebas locales y la muestra de proveedores no las sustituyen.

Referencia de integración: [Stripe — fulfillment de Checkout](https://docs.stripe.com/checkout/fulfillment). Los anuncios enlazan a [Zentix](https://zentixchatbot.cloud/) y [MiniTiendAI](https://minitiendai.com/).
