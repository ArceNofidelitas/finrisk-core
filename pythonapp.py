import os
import io
import sqlite3
from datetime import datetime, date
import pandas as pd
from flask import Flask, render_template, request, jsonify, send_file

app = Flask(__name__)
DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "finanzas_riesgo.db")


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS risk_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            currency TEXT NOT NULL DEFAULT '$',
            initial_capital REAL NOT NULL DEFAULT 10000.0,
            daily_loss_limit REAL NOT NULL DEFAULT 300.0,
            max_single_tx_limit REAL NOT NULL DEFAULT 500.0,
            circuit_breaker INTEGER NOT NULL DEFAULT 1
        )
    """)
    cur.execute("""
        INSERT OR IGNORE INTO risk_config (id, currency, initial_capital, daily_loss_limit, max_single_tx_limit, circuit_breaker)
        VALUES (1, '$', 10000.0, 300.0, 500.0, 1)
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tx_date TEXT NOT NULL,
            tx_type TEXT NOT NULL CHECK (tx_type IN ('Ingreso', 'Gasto')),
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            amount REAL NOT NULL CHECK (amount >= 0),
            source TEXT NOT NULL DEFAULT 'Manual',
            created_at TEXT NOT NULL
        )
    """)
    conn.commit()
    conn.close()


def evaluate_risk_state(conn):
    config = dict(conn.execute("SELECT * FROM risk_config WHERE id = 1").fetchone())
    rows = [dict(r) for r in conn.execute("SELECT * FROM transactions ORDER BY tx_date DESC, id DESC").fetchall()]

    today_str = date.today().isoformat()
    total_ingresos = sum(r["amount"] for r in rows if r["tx_type"] == "Ingreso")
    total_gastos = sum(r["amount"] for r in rows if r["tx_type"] == "Gasto")
    net_balance = config["initial_capital"] + total_ingresos - total_gastos

    today_gastos = sum(r["amount"] for r in rows if r["tx_type"] == "Gasto" and r["tx_date"] == today_str)
    today_ingresos = sum(r["amount"] for r in rows if r["tx_type"] == "Ingreso" and r["tx_date"] == today_str)

    gastos_list = [r["amount"] for r in rows if r["tx_type"] == "Gasto"]
    max_single_outflow = max(gastos_list) if gastos_list else 0.0

    # Risk calculations
    daily_limit = config["daily_loss_limit"]
    single_limit = config["max_single_tx_limit"]
    daily_usage_pct = (today_gastos / daily_limit * 100) if daily_limit > 0 else 0.0

    alerts = []
    risk_level = "NORMAL"

    if daily_limit > 0 and today_gastos > daily_limit:
        risk_level = "CRITICO"
        alerts.append(
            f"Límite diario excedido: los egresos/pérdidas de hoy ({config['currency']}{today_gastos:,.2f}) "
            f"superan el máximo permitido ({config['currency']}{daily_limit:,.2f})."
        )
    elif daily_limit > 0 and daily_usage_pct >= 75.0:
        risk_level = "PRECAUCION"
        alerts.append(
            f"Alerta preventiva: has consumido el {daily_usage_pct:.1f}% de tu límite diario de riesgo."
        )

    oversized_txs = [r for r in rows if r["tx_type"] == "Gasto" and single_limit > 0 and r["amount"] > single_limit]
    if oversized_txs:
        if risk_level == "NORMAL":
            risk_level = "PRECAUCION"
        alerts.append(
            f"Exposición individual elevada: {len(oversized_txs)} movimiento(s) superan el límite por operación "
            f"({config['currency']}{single_limit:,.2f})."
        )

    if net_balance < 0:
        risk_level = "CRITICO"
        alerts.append("Capital neto negativo: las salidas totales superan el capital disponible.")

    circuit_breaker_triggered = bool(
        config["circuit_breaker"] and daily_limit > 0 and today_gastos >= daily_limit
    )

    # Category summary
    categories = {}
    for r in rows:
        cat = r["category"]
        if cat not in categories:
            categories[cat] = {"category": cat, "ingresos": 0.0, "gastos": 0.0, "neto": 0.0, "count": 0}
        if r["tx_type"] == "Ingreso":
            categories[cat]["ingresos"] += r["amount"]
            categories[cat]["neto"] += r["amount"]
        else:
            categories[cat]["gastos"] += r["amount"]
            categories[cat]["neto"] -= r["amount"]
        categories[cat]["count"] += 1

    category_summary = sorted(categories.values(), key=lambda x: abs(x["neto"]), reverse=True)

    return {
        "config": config,
        "metrics": {
            "initial_capital": config["initial_capital"],
            "total_ingresos": round(total_ingresos, 2),
            "total_gastos": round(total_gastos, 2),
            "net_balance": round(net_balance, 2),
            "today_ingresos": round(today_ingresos, 2),
            "today_gastos": round(today_gastos, 2),
            "daily_usage_pct": round(daily_usage_pct, 1),
            "max_single_outflow": round(max_single_outflow, 2),
            "risk_level": risk_level,
            "circuit_breaker_triggered": circuit_breaker_triggered,
            "alerts": alerts,
            "today_date": today_str,
        },
        "category_summary": category_summary,
        "transactions": rows,
    }


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/dashboard", methods=["GET"])
def get_dashboard():
    conn = get_db()
    data = evaluate_risk_state(conn)
    conn.close()
    return jsonify(data)


@app.route("/api/config", methods=["POST"])
def update_config():
    payload = request.get_json(silent=True) or {}
    try:
        currency = str(payload.get("currency", "$")).strip()[:5] or "$"
        initial_capital = float(payload.get("initial_capital", 10000.0))
        daily_loss_limit = float(payload.get("daily_loss_limit", 300.0))
        max_single_tx_limit = float(payload.get("max_single_tx_limit", 500.0))
        circuit_breaker = 1 if payload.get("circuit_breaker") else 0
    except (ValueError, TypeError):
        return jsonify({"error": "Valores numéricos inválidos en la configuración."}), 400

    if initial_capital < 0 or daily_loss_limit < 0 or max_single_tx_limit < 0:
        return jsonify({"error": "Los límites y el capital no pueden ser negativos."}), 400

    conn = get_db()
    conn.execute(
        """
        UPDATE risk_config
        SET currency = ?, initial_capital = ?, daily_loss_limit = ?, max_single_tx_limit = ?, circuit_breaker = ?
        WHERE id = 1
        """,
        (currency, initial_capital, daily_loss_limit, max_single_tx_limit, circuit_breaker),
    )
    conn.commit()
    data = evaluate_risk_state(conn)
    conn.close()
    return jsonify({"message": "Parámetros de riesgo actualizados.", "data": data})


@app.route("/api/transactions", methods=["POST"])
def add_transaction():
    payload = request.get_json(silent=True) or {}
    tx_date = str(payload.get("tx_date", date.today().isoformat())).strip()
    tx_type = str(payload.get("tx_type", "")).strip()
    category = str(payload.get("category", "General")).strip() or "General"
    description = str(payload.get("description", "")).strip()
    force_override = bool(payload.get("force_override", False))

    try:
        amount = float(payload.get("amount", 0))
    except (ValueError, TypeError):
        return jsonify({"error": "El monto debe ser un número válido."}), 400

    if tx_type not in ("Ingreso", "Gasto"):
        return jsonify({"error": "El tipo debe ser 'Ingreso' o 'Gasto'."}), 400
    if not description:
        return jsonify({"error": "La descripción es obligatoria."}), 400
    if amount <= 0:
        return jsonify({"error": "El monto debe ser mayor a 0."}), 400

    try:
        datetime.strptime(tx_date, "%Y-%m-%d")
    except ValueError:
        return jsonify({"error": "Formato de fecha inválido. Usa YYYY-MM-DD."}), 400

    conn = get_db()
    state = evaluate_risk_state(conn)
    config = state["config"]

    # Circuit breaker enforcement for today's expenses/losses
    if (
        tx_type == "Gasto"
        and tx_date == date.today().isoformat()
        and config["circuit_breaker"]
        and config["daily_loss_limit"] > 0
        and not force_override
    ):
        projected_today = state["metrics"]["today_gastos"] + amount
        if projected_today > config["daily_loss_limit"]:
            conn.close()
            return jsonify({
                "error": (
                    f"Bloqueo preventivo (Circuit Breaker): este egreso llevaría el gasto de hoy a "
                    f"{config['currency']}{projected_today:,.2f}, superando el límite diario de "
                    f"{config['currency']}{config['daily_loss_limit']:,.2f}. Marca 'Forzar registro' si deseas omitir el bloqueo."
                ),
                "blocked": True
            }), 403

    conn.execute(
        """
        INSERT INTO transactions (tx_date, tx_type, category, description, amount, source, created_at)
        VALUES (?, ?, ?, ?, ?, 'Manual', ?)
        """,
        (tx_date, tx_type, category, description, round(amount, 2), datetime.now().isoformat(timespec="seconds")),
    )
    conn.commit()
    new_state = evaluate_risk_state(conn)
    conn.close()
    return jsonify({"message": "Movimiento registrado correctamente.", "data": new_state})


@app.route("/api/transactions/<int:tx_id>", methods=["DELETE"])
def delete_transaction(tx_id):
    conn = get_db()
    conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
    conn.commit()
    new_state = evaluate_risk_state(conn)
    conn.close()
    return jsonify({"message": "Movimiento eliminado.", "data": new_state})


@app.route("/api/transactions/clear", methods=["DELETE"])
def clear_transactions():
    conn = get_db()
    conn.execute("DELETE FROM transactions")
    conn.commit()
    new_state = evaluate_risk_state(conn)
    conn.close()
    return jsonify({"message": "Historial limpiado.", "data": new_state})


def normalize_column_name(col):
    c = str(col).strip().lower()
    mapping = {
        "fecha": "tx_date",
        "date": "tx_date",
        "dia": "tx_date",
        "tipo": "tx_type",
        "type": "tx_type",
        "movimiento": "tx_type",
        "categoria": "category",
        "categoría": "category",
        "category": "category",
        "descripcion": "description",
        "descripción": "description",
        "description": "description",
        "detalle": "description",
        "concepto": "description",
        "monto": "amount",
        "amount": "amount",
        "valor": "amount",
        "importe": "amount",
    }
    return mapping.get(c, c)


def normalize_tx_type(val):
    v = str(val).strip().lower()
    if v in ("ingreso", "ingresos", "income", "ganancia", "abono", "entrada", "+"):
        return "Ingreso"
    if v in ("gasto", "gastos", "expense", "perdida", "pérdida", "egreso", "salida", "cargo", "-"):
        return "Gasto"
    return None


@app.route("/api/upload", methods=["POST"])
def upload_excel():
    if "file" not in request.files:
        return jsonify({"error": "No se envió ningún archivo."}), 400

    file = request.files["file"]
    if not file.filename:
        return jsonify({"error": "Nombre de archivo vacío."}), 400

    filename = file.filename.lower()
    try:
        if filename.endswith(".csv"):
            df = pd.read_csv(file)
        elif filename.endswith((".xlsx", ".xls")):
            df = pd.read_excel(file)
        else:
            return jsonify({"error": "Formato no soportado. Sube un archivo .xlsx, .xls o .csv."}), 400
    except Exception as e:
        return jsonify({"error": f"No se pudo leer el archivo: {str(e)}"}), 400

    if df.empty:
        return jsonify({"error": "El archivo está vacío."}), 400

    df.columns = [normalize_column_name(c) for c in df.columns]
    required_cols = {"tx_date", "tx_type", "amount"}
    missing = required_cols - set(df.columns)
    if missing:
        return jsonify({
            "error": (
                f"Faltan columnas obligatorias en el archivo: {', '.join(missing)}. "
                "Asegúrate de incluir: Fecha, Tipo, Categoría, Descripción y Monto."
            )
        }), 400

    if "category" not in df.columns:
        df["category"] = "Importado"
    if "description" not in df.columns:
        df["description"] = "Registro desde Excel"

    conn = get_db()
    inserted = 0
    skipped = 0
    now_str = datetime.now().isoformat(timespec="seconds")

    for _, row in df.iterrows():
        if pd.isna(row.get("amount")) or pd.isna(row.get("tx_type")):
            skipped += 1
            continue

        tx_type = normalize_tx_type(row.get("tx_type"))
        if not tx_type:
            skipped += 1
            continue

        try:
            raw_amount = str(row.get("amount")).replace(",", "").replace("$", "").replace("₡", "").strip()
            amount = float(raw_amount)
            if amount < 0:
                amount = abs(amount)
            if amount == 0:
                skipped += 1
                continue
        except ValueError:
            skipped += 1
            continue

        raw_date = row.get("tx_date")
        try:
            if pd.isna(raw_date):
                tx_date = date.today().isoformat()
            else:
                parsed_date = pd.to_datetime(raw_date)
                tx_date = parsed_date.strftime("%Y-%m-%d")
        except Exception:
            tx_date = date.today().isoformat()

        category = str(row.get("category")).strip() if not pd.isna(row.get("category")) else "Importado"
        if not category or category.lower() == "nan":
            category = "Importado"

        description = str(row.get("description")).strip() if not pd.isna(row.get("description")) else "Registro desde Excel"
        if not description or description.lower() == "nan":
            description = "Registro desde Excel"

        conn.execute(
            """
            INSERT INTO transactions (tx_date, tx_type, category, description, amount, source, created_at)
            VALUES (?, ?, ?, ?, ?, 'Excel', ?)
            """,
            (tx_date, tx_type, category, description, round(amount, 2), now_str),
        )
        inserted += 1

    conn.commit()
    new_state = evaluate_risk_state(conn)
    conn.close()

    return jsonify({
        "message": f"Importación completada: {inserted} registros cargados ({skipped} filas omitidas).",
        "inserted": inserted,
        "skipped": skipped,
        "data": new_state,
    })


@app.route("/api/template", methods=["GET"])
def download_template():
    today = date.today().isoformat()
    sample_data = [
        {"Fecha": today, "Tipo": "Ingreso", "Categoría": "Ventas", "Descripción": "Cobro de factura #104", "Monto": 1250.00},
        {"Fecha": today, "Tipo": "Gasto", "Categoría": "Infraestructura", "Descripción": "Servidor cloud mensual", "Monto": 85.50},
        {"Fecha": today, "Tipo": "Gasto", "Categoría": "Operaciones", "Descripción": "Licencias de software", "Monto": 140.00},
        {"Fecha": today, "Tipo": "Ingreso", "Categoría": "Inversión", "Descripción": "Retorno operación intraday", "Monto": 310.00},
    ]
    df = pd.DataFrame(sample_data)
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Movimientos")
    output.seek(0)
    return send_file(
        output,
        as_attachment=True,
        download_name="plantilla_control_financiero.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.route("/api/export", methods=["GET"])
def export_excel():
    conn = get_db()
    state = evaluate_risk_state(conn)
    conn.close()

    txs = state["transactions"]
    cats = state["category_summary"]
    metrics = state["metrics"]
    cfg = state["config"]

    df_txs = pd.DataFrame(txs)
    if not df_txs.empty:
        df_txs = df_txs[["id", "tx_date", "tx_type", "category", "description", "amount", "source"]]
        df_txs.columns = ["ID", "Fecha", "Tipo", "Categoría", "Descripción", "Monto", "Origen"]
    else:
        df_txs = pd.DataFrame(columns=["ID", "Fecha", "Tipo", "Categoría", "Descripción", "Monto", "Origen"])

    df_cats = pd.DataFrame(cats)
    if not df_cats.empty:
        df_cats.columns = ["Categoría", "Total Ingresos", "Total Gastos", "Balance Neto", "Cantidad Movimientos"]

    df_summary = pd.DataFrame([
        {"Indicador": "Capital Inicial", "Valor": metrics["initial_capital"]},
        {"Indicador": "Total Ingresos", "Valor": metrics["total_ingresos"]},
        {"Indicador": "Total Gastos", "Valor": metrics["total_gastos"]},
        {"Indicador": "Balance Neto Actual", "Valor": metrics["net_balance"]},
        {"Indicador": "Gastos de Hoy", "Valor": metrics["today_gastos"]},
        {"Indicador": "Límite Diario Configurado", "Valor": cfg["daily_loss_limit"]},
        {"Indicador": "Límite por Operación", "Valor": cfg["max_single_tx_limit"]},
        {"Indicador": "Estado de Riesgo", "Valor": metrics["risk_level"]},
    ])

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        df_summary.to_excel(writer, index=False, sheet_name="Resumen_Riesgo")
        df_txs.to_excel(writer, index=False, sheet_name="Movimientos")
        if not df_cats.empty:
            df_cats.to_excel(writer, index=False, sheet_name="Por_Categoria")
    output.seek(0)

    return send_file(
        output,
        as_attachment=True,
        download_name=f"reporte_riesgo_financiero_{date.today().isoformat()}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


if __name__ == "__main__":
    init_db()
    print("Servidor iniciado en http://127.0.0.1:5000")
    app.run(host="127.0.0.1", port=5000, debug=True)
else:
    init_db()
