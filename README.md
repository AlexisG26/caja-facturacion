# Caja y Facturación

Punto de venta móvil (PWA) para tienda / mini súper: venta con fotos o íconos y escáner de códigos de barras, facturas con correlativo por caja (formato SAR Honduras), ISV 15 % / 18 % / exento, inventario, cierres de caja, clientes con RTN, informes y bitácora.

- **Frontend:** https://caja.corporaciongutierrez.com (GitHub Pages, este repo)
- **API:** https://api-caja.corporaciongutierrez.com (Cloudflare Worker `caja-facturacion-api`)
- **Datos:** D1 `caja-facturacion-db` · archivos en R2 privado `caja-facturacion-archivos`

## Roles
| Rol | Puede |
|---|---|
| `dueno` | Todo: productos y precios, inventario, anulaciones, ajustes, usuarios, bitácora, respaldo, informes. También vender si tiene caja asignada. |
| `vendedor` | Vender, facturar, ver sus facturas del día y hacer su cierre. No cambia precios ni ajustes (el servidor lo bloquea). |

## Estructura
```
index.html              app completa (una sola página)
manifest.webmanifest    PWA
sw.js                   service worker (navegación red primero; la API nunca se guarda)
icons/                  íconos generados desde icons/icon.svg
api/src/worker.js       API (módulo ES)
api/schema.sql          esquema D1
api/wrangler.toml       configuración (sin secretos)
tests/                  pruebas: API con D1 simulada (node:sqlite) y navegador con Playwright
```

## Ventas y depósitos
Sección del dueño (**Ventas › Ventas y depósitos**, colección `dias`, un documento por fecha). Cada día: venta en efectivo y por transferencia, pagos tomados de la venta (planilla, compras, gas, anticipos), depósito y comprobante (foto en R2, número y monto de la boleta). Compara con lo facturado y con el cierre de caja de ese día. Un día «verificado y cerrado» (`cerrado: true`) ya no se puede cambiar ni borrar: el servidor responde 409, también al dueño. `libreta-2026.json` trae sept.–dic. 2026 de la libreta para pasarlos una sola vez.

## Secretos (nunca en el repo)
`TOKEN_SECRET` (48+ caracteres) y `SETUP_KEY`, con `wrangler secret put`.

## Pruebas locales
```
node tests/api.test.mjs          # API: 104 pruebas
node tests/server.mjs &          # API simulada :8787 + sitio :8080
python3 tests/e2e.py             # navegador: 31 pruebas
python3 tests/faceid.py          # Face ID con autenticador virtual
python3 tests/aagg.py            # segunda empresa (AAGG): factura completa, PDF, rango, cierre de mes
python3 tests/depositos.py       # ventas y depósitos: libreta, revisión, pagos, comprobante, candado
MOCK_AI=1 node tests/server.mjs & python3 tests/foto.py   # productos por foto (IA simulada)
```
