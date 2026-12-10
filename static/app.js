let currentState = null;
let cashflowChartInstance = null;
let categoryChartInstance = null;

function formatMoney(amount, currency) {
    const num = Number(amount || 0);
    return `${currency}${num.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
}

function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transition = "opacity 0.25s ease";
        setTimeout(() => toast.remove(), 250);
    }, 4200);
}

function setFeedback(elementId, message, isError = false) {
    const el = document.getElementById(elementId);
    el.textContent = message;
    el.className = isError ? "feedback feedback-err" : "feedback feedback-ok";
}

function renderCharts(data) {
    if (typeof Chart === "undefined") return;

    const isDark = document.documentElement.getAttribute("data-theme") !== "light";
    const textColor = isDark ? "#94a3b8" : "#475569";
    const gridColor = isDark ? "rgba(148, 163, 184, 0.1)" : "rgba(15, 23, 42, 0.08)";
    const cur = data.config.currency;

    // 1. Chronological Capital Curve
    const sortedTxs = [...data.transactions].sort((a, b) => {
        if (a.tx_date === b.tx_date) return a.id - b.id;
        return a.tx_date.localeCompare(b.tx_date);
    });

    const labels = ["Base"];
    const equitySeries = [Number(data.config.initial_capital)];
    let runningCapital = Number(data.config.initial_capital);

    sortedTxs.forEach(tx => {
        const delta = tx.tx_type === "Ingreso" ? Number(tx.amount) : -Number(tx.amount);
        runningCapital += delta;
        labels.push(tx.tx_date.slice(5)); // MM-DD
        equitySeries.push(Number(runningCapital.toFixed(2)));
    });

    const ctxCash = document.getElementById("cashflowChart").getContext("2d");
    if (cashflowChartInstance) cashflowChartInstance.destroy();

    cashflowChartInstance = new Chart(ctxCash, {
        type: "line",
        data: {
            labels: labels,
            datasets: [{
                label: `Capital Neto (${cur})`,
                data: equitySeries,
                borderColor: "#3b82f6",
                backgroundColor: "rgba(59, 130, 246, 0.15)",
                borderWidth: 2.2,
                pointRadius: sortedTxs.length > 25 ? 0 : 3.5,
                pointHoverRadius: 5,
                fill: true,
                tension: 0.25
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => ` ${formatMoney(ctx.parsed.y, cur)}`
                    }
                }
            },
            scales: {
                x: {
                    ticks: { color: textColor, font: { family: "JetBrains Mono", size: 11 } },
                    grid: { display: false }
                },
                y: {
                    ticks: {
                        color: textColor,
                        font: { family: "JetBrains Mono", size: 11 },
                        callback: (val) => `${cur}${val.toLocaleString()}`
                    },
                    grid: { color: gridColor }
                }
            }
        }
    });

    // 2. Category Breakdown Chart
    const cats = (data.category_summary || []).slice(0, 6);
    const catLabels = cats.length ? cats.map(c => c.category) : ["Sin datos"];
    const catIngresos = cats.length ? cats.map(c => c.ingresos) : [0];
    const catGastos = cats.length ? cats.map(c => c.gastos) : [0];

    const ctxCat = document.getElementById("categoryChart").getContext("2d");
    if (categoryChartInstance) categoryChartInstance.destroy();

    categoryChartInstance = new Chart(ctxCat, {
        type: "bar",
        data: {
            labels: catLabels,
            datasets: [
                {
                    label: "Ingresos",
                    data: catIngresos,
                    backgroundColor: "#10b981",
                    borderRadius: 4
                },
                {
                    label: "Egresos",
                    data: catGastos,
                    backgroundColor: "#ef4444",
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: "top",
                    labels: { color: textColor, boxWidth: 12, font: { size: 11 } }
                },
                tooltip: {
                    callbacks: {
                        label: (ctx) => ` ${ctx.dataset.label}: ${formatMoney(ctx.parsed.y, cur)}`
                    }
                }
            },
            scales: {
                x: {
                    ticks: { color: textColor, font: { size: 11 } },
                    grid: { display: false }
                },
                y: {
                    ticks: {
                        color: textColor,
                        font: { family: "JetBrains Mono", size: 11 },
                        callback: (val) => `${cur}${val.toLocaleString()}`
                    },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

function renderDashboard(data) {
    currentState = data;
    const cfg = data.config;
    const m = data.metrics;
    const cur = cfg.currency;

    // Telemetry Risk Banner
    const banner = document.getElementById("riskBanner");
    const riskText = document.getElementById("riskLevelText");
    const cbBadge = document.getElementById("circuitBreakerBadge");
    const alertsList = document.getElementById("alertsList");
    const progressBar = document.getElementById("dailyRiskProgressBar");
    const pctLabel = document.getElementById("bannerPctLabel");

    banner.className = "telemetry-panel";
    if (m.risk_level === "CRITICO") {
        banner.classList.add("telemetry-critico");
    } else if (m.risk_level === "PRECAUCION") {
        banner.classList.add("telemetry-precaucion");
    } else {
        banner.classList.add("telemetry-normal");
    }

    riskText.textContent = m.risk_level;

    const clampedPct = Math.min(100, Math.max(0, Number(m.daily_usage_pct || 0)));
    pctLabel.textContent = `${m.daily_usage_pct}%`;
    progressBar.style.width = `${clampedPct}%`;
    if (m.daily_usage_pct >= 100) {
        progressBar.style.backgroundColor = "var(--crimson)";
    } else if (m.daily_usage_pct >= 75) {
        progressBar.style.backgroundColor = "var(--amber)";
    } else {
        progressBar.style.backgroundColor = "var(--emerald)";
    }

    cbBadge.className = "cb-badge";
    if (!cfg.circuit_breaker) {
        cbBadge.textContent = "Circuit Breaker: INACTIVO";
    } else if (m.circuit_breaker_triggered) {
        cbBadge.textContent = "Circuit Breaker: BLOQUEANDO";
        cbBadge.classList.add("cb-blocked");
    } else {
        cbBadge.textContent = "Circuit Breaker: ACTIVO";
        cbBadge.classList.add("cb-active");
    }

    alertsList.innerHTML = "";
    if (!m.alerts || m.alerts.length === 0) {
        const li = document.createElement("li");
        li.textContent = "Todos los indicadores operan dentro de los umbrales de tolerancia configurados.";
        alertsList.appendChild(li);
    } else {
        m.alerts.forEach(alertMsg => {
            const li = document.createElement("li");
            li.textContent = alertMsg;
            alertsList.appendChild(li);
        });
    }

    // KPI Cards
    const netEl = document.getElementById("kpiNetBalance");
    netEl.textContent = formatMoney(m.net_balance, cur);
    netEl.className = m.net_balance < 0 ? "kpi-value mono text-crimson" : "kpi-value mono";
    document.getElementById("kpiCapitalInfo").textContent = `Capital base: ${formatMoney(m.initial_capital, cur)}`;

    document.getElementById("kpiTodayOutflow").textContent = formatMoney(m.today_gastos, cur);
    document.getElementById("kpiDailyUsage").textContent = `${m.daily_usage_pct}% del límite diario (${formatMoney(cfg.daily_loss_limit, cur)})`;

    document.getElementById("kpiTotalInflow").textContent = formatMoney(m.total_ingresos, cur);
    document.getElementById("kpiTodayInflow").textContent = `Ingresos hoy: ${formatMoney(m.today_ingresos, cur)}`;

    document.getElementById("kpiMaxSingle").textContent = formatMoney(m.max_single_outflow, cur);
    document.getElementById("kpiSingleLimitInfo").textContent = `Límite por operación: ${formatMoney(cfg.max_single_tx_limit, cur)}`;

    // Sync Risk Config Form
    document.getElementById("cfgCurrency").value = cfg.currency;
    document.getElementById("cfgCapital").value = cfg.initial_capital;
    document.getElementById("cfgDailyLimit").value = cfg.daily_loss_limit;
    document.getElementById("cfgSingleLimit").value = cfg.max_single_tx_limit;
    document.getElementById("cfgCircuitBreaker").checked = Boolean(cfg.circuit_breaker);

    // Category Summary Table
    const catBody = document.getElementById("categoryTableBody");
    catBody.innerHTML = "";
    if (!data.category_summary || data.category_summary.length === 0) {
        catBody.innerHTML = '<tr><td colspan="5" class="empty-cell">Sin datos consolidados.</td></tr>';
    } else {
        data.category_summary.forEach(cat => {
            const tr = document.createElement("tr");
            const netClass = cat.neto >= 0 ? "text-emerald" : "text-crimson";
            tr.innerHTML = `
                <td><strong>${cat.category}</strong></td>
                <td class="num-col mono">${cat.count}</td>
                <td class="num-col mono text-emerald">${formatMoney(cat.ingresos, cur)}</td>
                <td class="num-col mono text-crimson">${formatMoney(cat.gastos, cur)}</td>
                <td class="num-col mono ${netClass}"><strong>${formatMoney(cat.neto, cur)}</strong></td>
            `;
            catBody.appendChild(tr);
        });
    }

    renderTransactionsTable();
    renderCharts(data);
}

function renderTransactionsTable() {
    if (!currentState) return;
    const cur = currentState.config.currency;
    const singleLimit = currentState.config.max_single_tx_limit;
    const typeFilter = document.getElementById("filterType").value;
    const searchFilter = document.getElementById("filterSearch").value.trim().toLowerCase();

    const filtered = currentState.transactions.filter(tx => {
        const matchesType = typeFilter === "ALL" || tx.tx_type === typeFilter;
        const matchesText =
            !searchFilter ||
            tx.description.toLowerCase().includes(searchFilter) ||
            tx.category.toLowerCase().includes(searchFilter);
        return matchesType && matchesText;
    });

    const txBody = document.getElementById("txTableBody");
    txBody.innerHTML = "";

    if (filtered.length === 0) {
        txBody.innerHTML = '<tr><td colspan="7" class="empty-cell">No hay movimientos que coincidan con los criterios de búsqueda.</td></tr>';
        return;
    }

    filtered.forEach(tx => {
        const tr = document.createElement("tr");
        const isOversized = tx.tx_type === "Gasto" && singleLimit > 0 && tx.amount > singleLimit;
        if (isOversized) {
            tr.classList.add("row-risk-flag");
        }
        const flowBadge = tx.tx_type === "Ingreso"
            ? '<span class="flow-pill flow-in">INGRESO</span>'
            : '<span class="flow-pill flow-out">EGRESO</span>';
        const amountClass = tx.tx_type === "Ingreso" ? "text-emerald" : "text-crimson";
        const riskTag = isOversized ? '<span class="risk-flag-badge">EXCEDE LÍMITE</span>' : "";

        tr.innerHTML = `
            <td class="mono">${tx.tx_date}</td>
            <td>${flowBadge}</td>
            <td><strong>${tx.category}</strong></td>
            <td>${tx.description}${riskTag}</td>
            <td class="num-col mono ${amountClass}"><strong>${formatMoney(tx.amount, cur)}</strong></td>
            <td><span class="source-tag">${tx.source}</span></td>
            <td class="action-col">
                <button type="button" class="btn btn-danger-outline btn-sm" onclick="deleteTx(${tx.id})">Eliminar</button>
            </td>
        `;
        txBody.appendChild(tr);
    });
}

async function fetchDashboard() {
    try {
        const res = await fetch("/api/dashboard");
        const data = await res.json();
        renderDashboard(data);
    } catch (err) {
        showToast("Error de conexión con el servidor local.", "error");
    }
}

async function deleteTx(id) {
    const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" });
    const result = await res.json();
    if (res.ok) {
        renderDashboard(result.data);
        showToast("Registro eliminado del libro mayor.", "info");
    }
}

// Tabs Interaction
document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => {
            b.classList.remove("active");
            b.setAttribute("aria-selected", "false");
        });
        document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));

        btn.classList.add("active");
        btn.setAttribute("aria-selected", "true");
        const targetId = btn.getAttribute("data-tab");
        document.getElementById(targetId).classList.add("active");
    });
});

// Category Preset Chips
document.querySelectorAll(".chip").forEach(chip => {
    chip.addEventListener("click", () => {
        document.getElementById("txCategory").value = chip.getAttribute("data-cat");
    });
});

// Excel Dropzone UX
const excelFileInput = document.getElementById("excelFile");
const dropzoneArea = document.getElementById("dropzoneArea");
const fileLabelTitle = document.getElementById("fileLabelTitle");
const fileLabelSub = document.getElementById("fileLabelSub");

excelFileInput.addEventListener("change", () => {
    if (excelFileInput.files.length > 0) {
        const file = excelFileInput.files[0];
        fileLabelTitle.textContent = file.name;
        fileLabelSub.textContent = `${(file.size / 1024).toFixed(1)} KB • Listo para procesar`;
    }
});

["dragenter", "dragover"].forEach(evtName => {
    dropzoneArea.addEventListener(evtName, (e) => {
        e.preventDefault();
        dropzoneArea.classList.add("dragover");
    });
});

["dragleave", "drop"].forEach(evtName => {
    dropzoneArea.addEventListener(evtName, (e) => {
        e.preventDefault();
        dropzoneArea.classList.remove("dragover");
    });
});

dropzoneArea.addEventListener("drop", (e) => {
    if (e.dataTransfer.files.length > 0) {
        excelFileInput.files = e.dataTransfer.files;
        const file = e.dataTransfer.files[0];
        fileLabelTitle.textContent = file.name;
        fileLabelSub.textContent = `${(file.size / 1024).toFixed(1)} KB • Listo para procesar`;
    }
});

// Theme Toggle (Dark Institutional / Light Corporate)
const themeToggleBtn = document.getElementById("themeToggleBtn");
const themeLabel = document.getElementById("themeLabel");

themeToggleBtn.addEventListener("click", () => {
    const htmlEl = document.documentElement;
    const currentTheme = htmlEl.getAttribute("data-theme");
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    htmlEl.setAttribute("data-theme", nextTheme);
    themeLabel.textContent = nextTheme === "dark" ? "Modo Claro" : "Modo Oscuro";
    if (currentState) {
        renderCharts(currentState);
    }
});

// Form Submissions
document.getElementById("manualForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
        tx_date: document.getElementById("txDate").value,
        tx_type: document.getElementById("txType").value,
        category: document.getElementById("txCategory").value,
        amount: document.getElementById("txAmount").value,
        description: document.getElementById("txDescription").value,
        force_override: document.getElementById("forceOverride").checked,
    };

    const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const result = await res.json();

    if (!res.ok) {
        setFeedback("manualFeedback", result.error || "Operación rechazada.", true);
        showToast(result.error || "Operación bloqueada por política de riesgo.", "error");
        return;
    }

    setFeedback("manualFeedback", result.message, false);
    showToast(result.message, "success");
    document.getElementById("txAmount").value = "";
    document.getElementById("txDescription").value = "";
    document.getElementById("forceOverride").checked = false;
    renderDashboard(result.data);
});

document.getElementById("excelForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!excelFileInput.files.length) return;

    const formData = new FormData();
    formData.append("file", excelFileInput.files[0]);

    setFeedback("excelFeedback", "Analizando e importando registros...", false);
    const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
    });
    const result = await res.json();

    if (!res.ok) {
        setFeedback("excelFeedback", result.error || "Error al importar archivo.", true);
        showToast(result.error || "Error en importación Excel.", "error");
        return;
    }

    setFeedback("excelFeedback", result.message, false);
    showToast(result.message, "success");
    excelFileInput.value = "";
    fileLabelTitle.textContent = "Haz clic para seleccionar o arrastra tu archivo Excel";
    fileLabelSub.textContent = "Soporta .xlsx, .xls y .csv hasta 50 MB";
    renderDashboard(result.data);
});

document.getElementById("configForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
        currency: document.getElementById("cfgCurrency").value,
        initial_capital: document.getElementById("cfgCapital").value,
        daily_loss_limit: document.getElementById("cfgDailyLimit").value,
        max_single_tx_limit: document.getElementById("cfgSingleLimit").value,
        circuit_breaker: document.getElementById("cfgCircuitBreaker").checked,
    };

    const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const result = await res.json();

    if (!res.ok) {
        setFeedback("configFeedback", result.error || "Error al actualizar parámetros.", true);
        showToast(result.error || "Error en configuración.", "error");
        return;
    }

    setFeedback("configFeedback", result.message, false);
    showToast(result.message, "success");
    renderDashboard(result.data);
});

document.getElementById("filterType").addEventListener("change", renderTransactionsTable);
document.getElementById("filterSearch").addEventListener("input", renderTransactionsTable);

document.getElementById("clearAllBtn").addEventListener("click", async () => {
    if (!confirm("¿Confirmas que deseas purgar todos los movimientos del libro mayor?")) return;
    const res = await fetch("/api/transactions/clear", { method: "DELETE" });
    const result = await res.json();
    if (res.ok) {
        renderDashboard(result.data);
        showToast("Libro mayor reiniciado.", "info");
    }
});

// Initialize today's date & fetch initial state
document.getElementById("txDate").valueAsDate = new Date();
fetchDashboard();
