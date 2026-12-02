# Tanda bar-y-fixes — P-259, P-260, P-261 y sincronización de barra pending vs drop

Goal: G1

## Alcance
- Sincronización de la barra estricta `pending` vs `drop` (seguridad, integridad, velocidad/rendimiento, escalabilidad y mantenibilidad siempre van a `pending`, nunca a `drop`) en agentes, skills y copias `.claude/`, regenerando `manifest.json` con `node bin/xworkflows.mjs pack`.
- `P-259`, `P-260`, `P-261`: correcciones en `hooks/core/orchestrator.mjs` y pruebas en `hooks/core/orchestrator.test.mjs`, `hooks/core/handback.test.mjs`, `hooks/core/handoff-load.test.mjs`, `skills/design-alarm.test.mjs`, `skills/triage-bar.test.mjs`.

## Verificación
- `node bin/xworkflows.mjs pack`
- `node --test bin/pack-check.test.mjs` (`8/8 pass`)
- Suite completa de hooks, checks y skills (`1221/1221 pass`).

## Revisión
risk-review ok at 3f9e62d
