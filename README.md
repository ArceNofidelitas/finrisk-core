# FinRisk Core — Gobernanza Contable y Control de Riesgo Financiero

Aplicación web desarrollada en **Python (Flask)** y **SQLite** para el monitoreo de flujo de caja, conciliación de auxiliares contables en Excel y validación automática de límites de riesgo operativo en tiempo real.

![Vista previa de la plataforma](docs/preview.png)

## Características Principales

* **Ingesta Dual de Datos:** Permite registrar asientos manualmente desde la interfaz o importar bases de datos masivas en formato **Excel (`.xlsx`, `.xls`)** y **`.csv`** con normalización automática de columnas.
* **Motor de Reglas de Riesgo:** Evalúa en tiempo real el consumo del techo diario de pérdidas/egresos, la exposición máxima por partida individual y el balance patrimonial neto.
* **Circuit Breaker (Bloqueo Preventivo):** Bloquea automáticamente nuevos egresos diarios cuando se alcanza el umbral de riesgo configurado, incluyendo opción de autorización excepcional auditada.
* **Reportes Ejecutivos Multi-Hoja:** Exporta estados financieros consolidados en Excel (`.xlsx`) estructurados en tres hojas (`Resumen_Riesgo`, `Movimientos` y `Por_Categoria`), además de generar plantillas listas para llenar.
* **Analítica Visual y Libro Mayor:** Gráficas interactivas con Chart.js sobre la evolución del capital y balanza por centro de costo, acompañadas de un libro mayor filtrable con alertas visuales en partidas que exceden el límite.

## Stack Tecnológico

* **Backend:** Python 3, Flask, SQLite, `pandas`, `openpyxl`.
* **Frontend:** HTML5, CSS3 (diseño editorial contable con cifras tabulares), JavaScript Vanilla (Fetch API) y Chart.js.

## Cómo ejecutar en Localhost

1. **Abrir una terminal dentro de la carpeta del proyecto:**
   ```bash
   cd plataforma_riesgo_financiero