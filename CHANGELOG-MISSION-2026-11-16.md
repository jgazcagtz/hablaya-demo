# Mission CHANGELOG — Retención, Confianza del Flagship y Loop de Decisión (2026-11-16)

Ocho workstreams ejecutados sobre `main` a partir de `3937d251c`. Ground
truth de entrada: auditoría end-to-end del 2026-11-16 (repo + GA4 + Search
Console + Firestore de producción). Cada fila: hallazgo atacado → commit →
cómo se mide el efecto.

## Deployment

- Rollback anchor (pre-mission healthy): `hablayaia-6pud5eg9e`.
- Mission deploy: `hablayaia-8jowquqai` (git `28c1b5a9c`, Ready en 4 min,
  alias hablaya.cloud + hablayaia.vercel.app verificados).
- Post-deploy checks: `/api/health` ok; `/api/config` courseV3 configurado
  (rollout 100, ai_beta); `/api/voice-health` y `/api/referral` responden
  401 sin credenciales (gates vivos); bundle `landing-EHR6UF6T.js` idéntico
  al build local y portando la captura `?ref=`.

## WS1 — Erradicar errores de playback TTS en Talk (`11818e97a`)

- **Hallazgo**: 31 error_tts en etapa playback/14d (29% de turnos).
- **Causa raíz (medida, no supuesta)**: 99/124 eventos eran
  `audio_did_not_advance` emparejados 1:1 con `voice2_audio_recovery_required`
  (salida muteada / pestaña oculta) — bloqueo de salida clasificado como
  defecto de TTS; más 11 AbortErrors de interrupciones deliberadas que
  colaban por el catch de MSE sin guard.
- **Remediación**: reclasificación a ruta de recuperación (panel
  tap-to-continue), guards de abort en los tres paths de stream, y retry
  automático ×1 con re-fetch fresco ante fallo terminal sin audio audible.
- **Métrica**: `report:voice-latency:production` a 7 días — objetivo
  error_tts/turno < 5%. Checkpoint: día 7 post-deploy.
- **Presupuesto**: Talk critical JS 227327/227328 gzip (1 byte de margen;
  el código nuevo se financió deduplicando startBlobPlayback/createMseDrain
  y eliminando ruido de consola duplicativo).

## WS2 — Alertas de salud del flagship (`3fe6fccb4`)

- **Hallazgo**: el 29% de error rate solo se descubrió con auditoría manual
  de 3 agentes; nada lo vigilaba.
- **Remediación**: `lib/voice-health.js` + `api/voice-health.js` (cron diario
  06:00 UTC, CRON_SECRET) — agrega error_tts/error_stt/modos STT por día UTC,
  alerta si error_tts/turno > 8% o realtime < 70% con ≥50 turnos; log
  estructurado + entrada `voiceHealth` en el overview del admin-dashboard.
  `report:voice-health[:production]` para pulls on-demand.
- **Métrica**: la alerta debe permanecer silenciosa post-WS1; si dispara,
  los códigos vienen de errorStages del reporte de latencia.

## WS3 — Baseline del ramp (`85ba47b0e`)

- **Hallazgo de la misión (premisa desactualizada)**: el baseline ya estaba
  cerrado — deployment completo (dpl_9hgKmhwqpbjhYQempMZY5sod39uv, smoke
  16:19 UTC) y el curso vive al 100% desde 2026-07-28.
- **Discrepancia documentada (el repo gana)**: poner
  HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT=5 habría throttled al 95% de los
  learners sin señal de regresión — prohibido por rampPlan.rule del propio
  baseline. El flag queda como throttle instantáneo; el comando REST para
  arrancar el PRÓXIMO idioma al 5% quedó en ownerActionsRequired.
- **objectives.* siguen null** (regla anti-métricas-inventadas); el export
  exacto de GA4/Firestore para el checkpoint del 2026-11-29 está escrito
  en ownerActionsRequired.

## WS4 — Atribución de canal real (`e25d32f86`)

- **Hallazgo**: el canal de ~80% de los registros sin nombre en dashboards.
- **Remediación**: `reportChannel()` une la capa de registros al mismo
  clasificador de sesiones en vivo; rollup por canal que siempre suma el
  total de la ventana (missing → unknown).
- **Respuesta medida (28d, 217 registros)**: orgánico 107 (49.3%),
  **AI-referral 67 (30.9%)**, directo 22 (10.1%), sin atribuir 19 (8.8%),
  referral 2, campañas 0. Cobertura 91.2%. El canal sin nombre era
  ChatGPT/Perplexity/Gemini & co. — casi un tercio de los registros.

## WS5 — Instrumentación de revenue (`ea51df7bb`)

- **Hallazgo**: 2 supporters/US$2 lifetime, cero eventos de checkout;
  voice_summary_donate sin emisor; support_claim_failed fuera de GA4.
- **Remediación**: funnel completo — checkout_started al crear la sesión
  Stripe (value=cents), checkout_completed en la verificación post-retorno
  (GET checkout-session), checkout_abandoned en refunded/expired;
  voice_summary_donate (impresión) en el ask de fin de sesión de voz vía la
  política existente; voice_summary_donate faltaba en la lista ALLOWED
  (habría sido no-op silencioso) — corregido; support_claim_failed a GA4.
- **Métrica**: voice_summary_donate → support_prompt_donate →
  checkout_started → checkout_completed; importes solo vía `value` (cents).

## WS6 — Canal push: decisión OFF documentada (`cf2b69a79`)

- **Hallazgo**: canal construido y apagado.
- **Medición**: 0 dispositivos registrados en 1,869 usuarios (la
  registración solo corre en builds nativos no distribuidos; no hay
  web-push). Muy por debajo del umbral (<20) → NO se enciende.
- **Entregable**: docs/PUSH-CHANNEL-ENABLEMENT-2026-11-16.md — modelo de
  volumen, métrica de desbloqueo (≥20 devices), comando REST exacto,
  off-switch, y el gap real: no existe baja de dispositivo user-facing.

## WS7 — CI mínimo (`44dd99f4b`)

- **Hallazgo**: sin CI (verificado); cada gate corría solo en la máquina
  del maintainer.
- **Remediación**: .github/workflows/ci.yml — npm test (non-browser) +
  test:security-data + audit:release + build, cache npm por lockfile.
  test:browser completo excluido con la razón documentada (flaky ambiental
  incluso en HEAD); ningún gate con continue-on-error — un rojo debe
  significar código.
- **Métrica**: verde/rojo en cada push/PR desde hoy.

## WS8 — Crecimiento barato y probado (`f7b44bea8` + ejecuciones)

- **IndexNow**: `--blog-only --since=2026-10-01` ejecutado: 13 URLs,
  HTTP 200 (output/ws8-indexnow-blog-2026-11-16.json).
- **hreflang 16/16 — discrepancia documentada (el repo gana)**: los 12
  idiomas faltantes son reseñas editoriales humanas pendientes (120
  awaiting + 318 blocked-template), no un gap de configuración;
  fabricar 'reviewed' está prohibido por la disciplina del repo.
  Backlog y camino en docs/seo-growth/hreflang-16-languages-backlog.md.
- **Referral MVP**: share de racha con link de invitación opaco;
  claim server-owned idempotente con +7 días de streak-freeze para ambos;
  caps anti-abuso (self, ventana 30d, 50 joins/inviter);
  referral_joined en analytics+GA4; key i18n en 16 locales.

## Decisiones que siguen siendo del owner

1. **Ramp start real**: el flag 5% se usa para el PRÓXIMO idioma o como
   throttle de regresión — nunca para reducir la cohorte 100% vigente
   (comando exacto en retention-ramp-baseline.json).
2. **Push on/off**: OFF hasta ≥20 dispositivos registrados; requiere
   superficie de registro (build nativo o web-push) y conviene cerrar el
   gap de unsubscribe (docs/PUSH-CHANNEL-ENABLEMENT-2026-11-16.md).
3. **Pricing test**: el funnel de WS5 lo hace medible; diseñar el test
   (montos/posicionamiento) sigue siendo del owner.
4. **Backlog editorial**: 120 reseñas de locale (hreflang) + 240 reseñas
   de audio nativo (course published tier) — desbloquean SEO y curso
   respectivamente.
5. **objectives del ramp**: rellenar con el export del 2026-11-29
   (receta exacta en el baseline).
