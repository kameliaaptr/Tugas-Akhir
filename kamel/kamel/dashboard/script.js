async function loadJSON(path) {
	const r = await fetch(path)
	if (!r.ok) throw new Error("Gagal memuat " + path)
	return r.json()
}

function sortDayOrder(data) {
	const order = [
		"Monday",
		"Tuesday",
		"Wednesday",
		"Thursday",
		"Friday",
		"Saturday",
		"Sunday",
	]
	return data.sort(
		(a, b) => order.indexOf(a.day_of_week) - order.indexOf(b.day_of_week)
	)
}

function makeBarChart(ctx, labels, dataset, label, color) {
	return new Chart(ctx, {
		type: "bar",
		data: {
			labels: labels,
			datasets: [
				{
					label: label,
					data: dataset,
					backgroundColor: color,
					borderRadius: 4,
				},
			],
		},
		options: {
			responsive: true,
			plugins: { legend: { display: false } },
			scales: {
				x: { ticks: { color: "#667389" } },
				y: { ticks: { color: "#667389" }, beginAtZero: true },
			},
		},
	})
}
function makeHorizontalBar(ctx, labels, dataset, label, color) {
	return new Chart(ctx, {
		type: "bar",
		data: {
			labels: labels,
			datasets: [
				{
					label: label,
					data: dataset,
					backgroundColor: color,
					borderRadius: 4,
				},
			],
		},
		options: {
			indexAxis: "y",
			responsive: true,
			plugins: { legend: { display: false } },
			scales: {
				x: { ticks: { color: "#667389" }, beginAtZero: true },
				y: { ticks: { color: "#667389" } },
			},
		},
	})
}

// -------------------------
// Cluster helpers (tidak diubah)
// -------------------------
let CLUSTER_LABEL_MAP = {}
function buildClusterLabelMap(summary) {
	CLUSTER_LABEL_MAP = {}
	summary.forEach((r) => {
		CLUSTER_LABEL_MAP[r.original_label] = r.cluster_id
	})
}
function friendlyClusterName(orig) {
	if (orig === -1) return "Noise"
	const d = CLUSTER_LABEL_MAP[orig]
	return d ? `Cluster ${d}` : `Cluster ${orig}`
}
function colorForCluster(id) {
	if (id === -1) return "#94a3b8"
	const palette = [
		"#2563eb",
		"#16a34a",
		"#f59e0b",
		"#7c3aed",
		"#dc2626",
		"#0d9488",
		"#ea580c",
		"#9333ea",
		"#0891b2",
		"#d97706",
		"#059669",
	]
	return palette[id % palette.length]
}

let MAP_INSTANCE = null
let MAP_LAYER_GROUP = null
function initMap(points) {
	if (!MAP_INSTANCE) {
		MAP_INSTANCE = L.map("map")
		L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
			attribution: "&copy; OpenStreetMap",
		}).addTo(MAP_INSTANCE)
	}
	if (MAP_LAYER_GROUP) {
		MAP_LAYER_GROUP.remove()
	}
	MAP_LAYER_GROUP = L.layerGroup().addTo(MAP_INSTANCE)
	const clusterGroups = {}
	points.forEach((p) => {
		if (p.latitude == null || p.longitude == null) return
		const orig = p.cluster ?? -1
		const color = colorForCluster(orig)
		const marker = L.circleMarker([p.latitude, p.longitude], {
			radius: 5,
			color: color,
			fillColor: color,
			fillOpacity: 0.85,
			weight: 1,
		})
		marker.bindPopup(
			`<strong>${friendlyClusterName(
				orig
			)}</strong><br><strong>Attack:</strong> ${
				p["Attack Name"] || "-"
			}<br><strong>Country:</strong> ${
				p.Country || "-"
			}<br><strong>City:</strong> ${p.city || "-"}<br><strong>Jam:</strong> ${
				p.hour
			}`
		)
		marker.addTo(MAP_LAYER_GROUP)
		clusterGroups[orig] = clusterGroups[orig] || []
		clusterGroups[orig].push(p)
	})
	fitToData(points)
	buildLegend(clusterGroups)
}
function fitToData(points) {
	const ll = points.filter((p) => p.latitude != null && p.longitude != null)
	if (!ll.length) return
	const bounds = L.latLngBounds(ll.map((p) => [p.latitude, p.longitude]))
	MAP_INSTANCE.fitBounds(bounds.pad(0.25))
}
function buildLegend(groups) {
	const legend = document.getElementById("clusterLegend")
	legend.innerHTML = ""
	Object.keys(groups)
		.sort((a, b) => +a - +b)
		.forEach((orig) => {
			const color = colorForCluster(+orig)
			const div = document.createElement("div")
			div.className = "badge"
			div.innerHTML = `<span class="color" style="background:${color}"></span> ${friendlyClusterName(
				+orig
			)} (${groups[orig].length})`
			legend.appendChild(div)
		})
}

function applyFilters(data) {
	const cl = document.getElementById("clusterSelect").value
	const co = document.getElementById("countrySelect").value
	const at = document.getElementById("attackSelect").value
	return data.filter(
		(p) =>
			(cl === "all" || String(p.cluster) === cl) &&
			(co === "all" || p.Country === co) &&
			(at === "all" || p["Attack Name"] === at)
	)
}
function repopulateFilters(mapData) {
  const clusters = [...new Set(mapData.map((p) => p.cluster))];
  const countries = [...new Set(mapData.map((p) => p.Country).filter(Boolean))].sort();
  const attacks = [...new Set(mapData.map((p) => p["Attack Name"]).filter(Boolean))].sort();

  const fill = (id, arr, formatter = (x) => x) => {
    const sel = document.getElementById(id);
    sel.innerHTML =
      '<option value="all">Semua</option>' +
      arr
        .sort((a, b) => {
          if (a === -1) return 1; // Noise di akhir
          if (b === -1) return -1;

          // ambil angka dari label "Cluster X"
          const na = parseInt(friendlyClusterName(a).replace(/[^0-9]/g, "")) || 0;
          const nb = parseInt(friendlyClusterName(b).replace(/[^0-9]/g, "")) || 0;
          return na - nb;
        })
        .map((v) => `<option value="${v}">${formatter(v)}</option>`)
        .join("");
  };

  fill("clusterSelect", clusters, (v) => friendlyClusterName(v));
  fill("countrySelect", countries);
  fill("attackSelect", attacks);
}



// -------------------------
// Summaries & cluster cards
// -------------------------
function summarize(hourData, dayData, attacks, countries, mapPoints) {
	const ul = document.getElementById("summaryList")
	ul.innerHTML = ""
	const total = hourData.reduce((s, r) => s + r.total_attacks, 0)
	const clusters = [...new Set(mapPoints.map((p) => p.cluster))]
	const noise = mapPoints.filter((p) => p.cluster === -1).length
	const li = (t) => {
		const e = document.createElement("li")
		e.textContent = t
		ul.appendChild(e)
	}
	li("Total serangan: " + total)
	li("Cluster unik: " + clusters.filter((c) => c !== -1).length)
	li("Noise: " + noise)
	if (hourData.length) {
		const maxHour = hourData.reduce((a, b) =>
			b.total_attacks > a.total_attacks ? b : a
		)
		li("Jam puncak: " + maxHour.hour + " (" + maxHour.total_attacks + ")")
	}
	if (dayData.length) {
		const maxDay = dayData.reduce((a, b) =>
			(b.total_attacks || b.Count) > (a.total_attacks || a.Count) ? b : a
		)
		li("Hari tersibuk: " + (maxDay.day_of_week || "-"))
	}
}

function renderClusterSummary(summary) {
	const wrap = document.getElementById("clusterSummaryPanel")
	wrap.innerHTML = ""
	if (!summary.length) {
		wrap.textContent = "Tidak ada cluster."
		return
	}
	summary.forEach((r) => {
		const div = document.createElement("div")
		div.className = "cluster-card"
		div.innerHTML = `<strong>${friendlyClusterName(
			r.original_label
		)}</strong><div class="meta">Titik: ${
			r.num_points
		}</div><div class="meta">Top Attack: ${
			r.top_attack || "-"
		}</div><div class="meta">Top Country: ${
			r.top_country || "-"
		}</div><div class="meta">Rentang: ${(r.time_start || "").slice(0, 19)} - ${(
			r.time_end || ""
		).slice(0, 19)}</div>`
		wrap.appendChild(div)
	})
}

// simpan instance biar bisa di-destroy pas update
let heatmapChartInstance = null
const DAY_LABELS = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
]

// skala warna halus (HSL): dari abu-abu -> kuning -> oranye -> merah
function heatColorSmooth(v, vmax) {
	if (vmax <= 0 || v <= 0) return "#eef2f6";
	const t = Math.min(1, v / vmax);

	// gradasi lebih variatif: biru → hijau → kuning → oranye → merah
	const stops = [
		{ t: 0.0, color: [37, 99, 235] },   // biru
		{ t: 0.25, color: [16, 163, 74] },  // hijau
		{ t: 0.5, color: [245, 158, 11] },  // kuning
		{ t: 0.75, color: [234, 88, 12] },  // oranye
		{ t: 1.0, color: [220, 38, 38] }    // merah
	];

	let lower = stops[0], upper = stops[stops.length - 1];
	for (let i = 0; i < stops.length - 1; i++) {
		if (t >= stops[i].t && t <= stops[i + 1].t) {
			lower = stops[i];
			upper = stops[i + 1];
			break;
		}
	}
	const ratio = (t - lower.t) / (upper.t - lower.t);
	const r = Math.round(lower.color[0] + (upper.color[0] - lower.color[0]) * ratio);
	const g = Math.round(lower.color[1] + (upper.color[1] - lower.color[1]) * ratio);
	const b = Math.round(lower.color[2] + (upper.color[2] - lower.color[2]) * ratio);

	return `rgb(${r},${g},${b})`;
}

function buildHeatmapFromHourDay(hourDay) {
	const hours = [...new Set(hourDay.map((r) => r.hour))].sort((a, b) => a - b)
	// matrix + cari vmax untuk skala radius & warna
	const matrix = DAY_LABELS.map((d) =>
		hours.map((h) => {
			const row = hourDay.find((r) => r.day_of_week === d && r.hour === h)
			return row ? row.Count || row.total_attacks || 0 : 0
		})
	)
	const vmax = Math.max(1, ...matrix.flat())

	const ctx = document.getElementById("heatmapChart").getContext("2d")
	const points = []
	matrix.forEach((row, di) => {
		row.forEach((val, hi) => {
			points.push({ x: hours[hi], y: DAY_LABELS[di], v: val })
		})
	})

	if (heatmapChartInstance) heatmapChartInstance.destroy()
	heatmapChartInstance = new Chart(ctx, {
		type: "scatter",
		data: {
			datasets: [
				{
					label: "Intensitas",
					data: points.map((p) => ({
  x: p.x,
  y: p.y,
  // radius proporsional (min 6, max 24)
  r: Math.max(6, Math.round(4 + 20 * (p.v / vmax))),
  v: p.v,
})),
backgroundColor: points.map((p) => heatColorSmooth(p.v, vmax)),
borderWidth: 0,
pointStyle: "circle",

				},
			],
		},
		options: {
			animation: { duration: 250 },
			scales: {
				x: {
					type: "linear",
					ticks: { stepSize: 1, color: "#667389" },
					grid: { color: "#eef2f6" },
				},
				y: {
					type: "category",
					labels: DAY_LABELS,
					offset: true,
					ticks: { color: "#667389" },
					grid: { color: "#eef2f6" },
				},
			},
			plugins: {
				legend: { display: false },
				tooltip: {
					callbacks: {
						label: (ctx) =>
							`Hari: ${ctx.raw.y} | Jam: ${ctx.raw.x} | Count: ${ctx.raw.v}`,
					},
				},
			},
			elements: {
				point: {
					hitRadius: 10,
					hoverRadius: 2,
				},
			},
		},
	})
}

// Utility: bikin hourDay dari points (ORIGINAL_MAP_DATA) biar bisa interaktif
function computeHourDayFromPoints(points) {
	const map = new Map()
	points.forEach((p) => {
		if (p.day_of_week && typeof p.hour === "number") {
			const key = `${p.day_of_week}-${p.hour}`
			map.set(key, (map.get(key) || 0) + 1)
		}
	})
	const out = []
	DAY_LABELS.forEach((d) => {
		for (let h = 0; h <= 23; h++) {
			const key = `${d}-${h}`
			out.push({
				day_of_week: d,
				hour: h,
				total_attacks: map.get(key) || 0,
			})
		}
	})
	return out
}

function heatColor(v) {
	// (biar kompatibel sama pemanggilan lama; tak pakai untuk chart baru)
	if (v === 0) return "#e2e8f0"
	const scale = Math.min(1, v / Math.max(5, v))
	const r = 255 - Math.round(155 * scale)
	const g = 255 - Math.round(80 * scale)
	const b = 255 - Math.round(200 * scale)
	return `rgb(${r},${g},${b})`
}

// -------------------------
// Weekly Top-20 data helpers (TAMBAHAN)
// -------------------------
let WEEKLY_COUNTRIES = []
let WEEKLY_ATTACKS = []
let WEEKLY_IPS = []
let overallTopCountries = []
let overallTopAttacks = []
let overallTopIPs = []

function getUniqueMonthsFromWeekly(arr) {
	const months = new Set()
	arr.forEach((r) => months.add(r.month))
	return Array.from(months).sort((a, b) => a - b)
}

function populateMonthWeekSelectorsFromWeekly() {
	// jika tidak ada data weekly, biarkan selector default HTML
	if (!WEEKLY_COUNTRIES.length) return

	const months = getUniqueMonthsFromWeekly(WEEKLY_COUNTRIES)
	const monthSel = document.getElementById("monthSelect")
	monthSel.innerHTML =
		'<option value="all" selected>Semua</option>' +
		months.map((m) => `<option value="${m}">${m}</option>`).join("")

	// Minggu 1..5
	const weekSel = document.getElementById("weekSelect")
	weekSel.innerHTML =
		'<option value="all" selected>Semua</option>' +
		[1, 2, 3, 4, 5].map((w) => `<option value="${w}">${w}</option>`).join("")
}

// Ambil top-20 untuk bulan+minggu tertentu dari array weekly (hasil agregasi)
function top20For(arr, month, week) {
	// jika month/week "all", kembalikan null (nanti fallback ke overall)
	if (month === "all" || week === "all") return null
	const m = Number(month)
	const w = Number(week)
	const filtered = arr.filter(
		(r) => Number(r.month) === m && Number(r.week_of_month) === w
	)
	return filtered
}

// render helper untuk Top-20 charts (menggantikan existing ones saat weekly dipilih)
let attackChartInstance = null
let countryChartInstance = null
let ipChartInstance = null

function renderOrUpdateHorizontal(
	chartInstance,
	canvasId,
	labels,
	data,
	labelText,
	color
) {
	const ctx = document.getElementById(canvasId)
	if (chartInstance) chartInstance.destroy()
	chartInstance = new Chart(ctx, {
		type: "bar",
		data: {
			labels: labels,
			datasets: [{ label: labelText, data: data, backgroundColor: color }],
		},
		options: {
			indexAxis: "y",
			responsive: true,
			plugins: { legend: { display: false } },
			scales: {
				x: { beginAtZero: true, ticks: { color: "#667389" } },
				y: { ticks: { color: "#667389" } },
			},
		},
	})
	return chartInstance
}

// Update top charts either using weekly selection or overall data
function updateTopChartsFromSelectors() {
	const month = document.getElementById("monthSelect").value
	const week = document.getElementById("weekSelect").value

	// Countries
	let countryData = null
	if (WEEKLY_COUNTRIES.length && month !== "all" && week !== "all") {
		const filtered = top20For(WEEKLY_COUNTRIES, month, week)
		if (filtered && filtered.length) {
			countryData = filtered
				.slice(0, 20)
				.map((r) => ({ label: r.Country, value: r.Count }))
		} else {
			console.warn(
				"Tidak ada data Top Country untuk bulan/minggu yang dipilih. Fallback ke overall."
			)
			countryData = overallTopCountries.map((r) => ({
				label: r.Country,
				value: r.Count,
			}))
		}
		
	} else {
		countryData = overallTopCountries.map((r) => ({
			label: r.Country,
			value: r.Count,
		}))
	}
	countryChartInstance = renderOrUpdateHorizontal(
		countryChartInstance,
		"countryChart",
		countryData.map((r) => r.label),
		countryData.map((r) => r.value),
		"Top Country",
		"#7c3aed"
	)

	// Attacks
	let attackData = null
	if (WEEKLY_ATTACKS.length && month !== "all" && week !== "all") {
		const filtered = top20For(WEEKLY_ATTACKS, month, week)
		if (filtered && filtered.length) {
			attackData = filtered
				.slice(0, 20)
				.map((r) => ({ label: r["Attack Name"], value: r.Count }))
		} else {
			console.warn(
				"Tidak ada data Top Attack untuk bulan/minggu yang dipilih. Fallback ke overall."
			)
			attackData = overallTopAttacks.map((r) => ({
				label: r["Attack Name"],
				value: r.Count,
			}))
		}
	} else {
		attackData = overallTopAttacks.map((r) => ({
			label: r["Attack Name"],
			value: r.Count,
		}))
	}
	attackChartInstance = renderOrUpdateHorizontal(
		attackChartInstance,
		"attackChart",
		attackData.map((r) => r.label),
		attackData.map((r) => r.value),
		"Top Attack",
		"#f59e0b"
	)

	// IPs
	let ipData = null
	if (WEEKLY_IPS.length && month !== "all" && week !== "all") {
		const filtered = top20For(WEEKLY_IPS, month, week)
		if (filtered && filtered.length) {
			ipData = filtered
				.slice(0, 20)
				.map((r) => ({ label: r.Source_IP || r["Source IP"], value: r.Count }))
		} else {
			console.warn(
				"Tidak ada data Top IP untuk bulan/minggu yang dipilih. Fallback ke overall."
			)
			ipData = overallTopIPs.map((r) => ({
				label: r.Source_IP || r["Source IP"],
				value: r.Count,
			}))
		}
	} else {
		ipData = overallTopIPs.map((r) => ({
			label: r.Source_IP || r["Source IP"],
			value: r.Count,
		}))
	}
	ipChartInstance = renderOrUpdateHorizontal(
		ipChartInstance,
		"ipChart",
		ipData.map((r) => r.label),
		ipData.map((r) => r.value),
		"Top IP",
		"#0d9488"
	)
}

// -------------------------
// Tambahan: interaktif untuk hourChart & dayChart (ikut Bulan/Minggu)
// -------------------------
let hourChartInstance = null
let dayChartInstance = null

// data sumber untuk update
let OVERALL_BY_HOUR = []
let OVERALL_BY_DAY = []
let WEEKLY_BY_HOUR = [] // {month, week_of_month, hour, Count}
let WEEKLY_BY_DAY = [] // {month, week_of_month, day_of_week, Count}

function updateHourDayChartsFromSelectors() {
	const month = document.getElementById("monthSelect").value
	const week = document.getElementById("weekSelect").value

	// Jika bulanan & mingguan dipilih -> pakai weekly_*; kalau tidak -> pakai overall
	if (
		WEEKLY_BY_HOUR.length &&
		WEEKLY_BY_DAY.length &&
		month !== "all" &&
		week !== "all"
	) {
		const m = Number(month)
		const w = Number(week)

		const byHour = WEEKLY_BY_HOUR.filter(
			(r) => Number(r.month) === m && Number(r.week_of_month) === w
		)
			.sort((a, b) => a.hour - b.hour)
			.map((r) => ({ hour: r.hour, total_attacks: r.Count }))

		const byDay = WEEKLY_BY_DAY.filter(
			(r) => Number(r.month) === m && Number(r.week_of_month) === w
		).map((r) => ({ day_of_week: r.day_of_week, total_attacks: r.Count }))

		if (byHour.length || byDay.length) {
			// render weekly charts if there is data
			if (hourChartInstance) hourChartInstance.destroy()
			hourChartInstance = makeBarChart(
				document.getElementById("hourChart"),
				byHour.map((r) => r.hour),
				byHour.map((r) => r.total_attacks),
				"Serangan per Jam",
				"#2563eb"
			)

			const daySorted = sortDayOrder(byDay)
			if (dayChartInstance) dayChartInstance.destroy()
			dayChartInstance = makeBarChart(
				document.getElementById("dayChart"),
				daySorted.map((r) => r.day_of_week),
				daySorted.map((r) => r.total_attacks),
				"Serangan per Hari",
				"#16a34a"
			)

			// Heatmap versi interaktif: hitung dari ORIGINAL_MAP_DATA tersaring bulan+minggu
			const filteredPoints = filterPointsByMonthWeek(ORIGINAL_MAP_DATA, m, w)
			if (filteredPoints.length) {
				const hourDay = computeHourDayFromPoints(filteredPoints)
				buildHeatmapFromHourDay(hourDay)
			} else {
				// fallback heatmap overall
				if (HOUR_DAY_HM_FROM_FILE.length) {
					buildHeatmapFromHourDay(HOUR_DAY_HM_FROM_FILE)
				} else {
					const hourDay = computeHourDayFromPoints(ORIGINAL_MAP_DATA)
					buildHeatmapFromHourDay(hourDay)
				}
			}
		} else {
			// No weekly data found for this selection -> fallback overall
			if (hourChartInstance) hourChartInstance.destroy()
			hourChartInstance = makeBarChart(
				document.getElementById("hourChart"),
				OVERALL_BY_HOUR.map((r) => r.hour),
				OVERALL_BY_HOUR.map((r) => r.total_attacks),
				"Serangan per Jam",
				"#2563eb"
			)

			const daySorted = sortDayOrder([...OVERALL_BY_DAY])
			if (dayChartInstance) dayChartInstance.destroy()
			dayChartInstance = makeBarChart(
				document.getElementById("dayChart"),
				daySorted.map((r) => r.day_of_week),
				daySorted.map((r) => r.Count || r.total_attacks),
				"Serangan per Hari",
				"#16a34a"
			)

			if (HOUR_DAY_HM_FROM_FILE.length) {
				buildHeatmapFromHourDay(HOUR_DAY_HM_FROM_FILE)
			} else {
				const hourDay = computeHourDayFromPoints(ORIGINAL_MAP_DATA)
				buildHeatmapFromHourDay(hourDay)
			}
		}
	} else {
		// fallback overall
		if (hourChartInstance) hourChartInstance.destroy()
		hourChartInstance = makeBarChart(
			document.getElementById("hourChart"),
			OVERALL_BY_HOUR.map((r) => r.hour),
			OVERALL_BY_HOUR.map((r) => r.total_attacks),
			"Serangan per Jam",
			"#2563eb"
		)

		const daySorted = sortDayOrder([...OVERALL_BY_DAY])
		if (dayChartInstance) dayChartInstance.destroy()
		dayChartInstance = makeBarChart(
			document.getElementById("dayChart"),
			daySorted.map((r) => r.day_of_week),
			daySorted.map((r) => r.Count || r.total_attacks),
			"Serangan per Hari",
			"#16a34a"
		)

		// Heatmap overall: pakai file hour_day_heatmap kalau ada,
		// kalau nggak ada, dihitung dari seluruh mapData
		if (HOUR_DAY_HM_FROM_FILE.length) {
			buildHeatmapFromHourDay(HOUR_DAY_HM_FROM_FILE)
		} else {
			const hourDay = computeHourDayFromPoints(ORIGINAL_MAP_DATA)
			buildHeatmapFromHourDay(hourDay)
		}
	}
}

function filterPointsByMonthWeek(points, month, week) {
	// Some map points may not have month/week fields; return [] to trigger fallback
	return points.filter(
		(p) =>
			p.month != null &&
			p.week_of_month != null &&
			Number(p.month) === Number(month) &&
			Number(p.week_of_month) === Number(week)
	)
}

// -------------------------
// Original state + main
// -------------------------
let ORIGINAL_MAP_DATA = []
let CLUSTER_SUMMARY = []
let HOUR_DAY_HM_FROM_FILE = [] // simpan kalau file heatmap tersedia

function refreshMap() {
	const filtered = applyFilters(ORIGINAL_MAP_DATA)
	initMap(filtered)
}

async function main() {
	try {
		const [
			byHour,
			byDay,
			topCountries,
			topAttacks,
			mapData,
			clusterSummary,
			topIPs,
			hourDayHM,
			top_countries_weekly,
			top_attacks_weekly,
			top_ips_weekly,
			weekly_by_hour,
			weekly_by_day,
		] = await Promise.all([
			loadJSON("../output/attacks_by_hour.json"),
			loadJSON("../output/attacks_by_day.json"),
			loadJSON("../output/top_countries.json"),
			loadJSON("../output/top_attacks.json"),
			loadJSON("../output/map_data.json"),
			loadJSON("../output/cluster_summary.json").catch(() => []),
			loadJSON("../output/top_ips.json").catch(() => []),
			loadJSON("../output/hour_day_heatmap.json").catch(() => []),
			loadJSON("../output/top_countries_weekly.json").catch(() => []),
			loadJSON("../output/top_attacks_weekly.json").catch(() => []),
			loadJSON("../output/top_ips_weekly.json").catch(() => []),
			loadJSON("../output/weekly_attacks_by_hour.json").catch(() => []),
			loadJSON("../output/weekly_attacks_by_day.json").catch(() => []),
		])

		// store weekly and overall datasets for later use
		WEEKLY_COUNTRIES = top_countries_weekly || []
		WEEKLY_ATTACKS = top_attacks_weekly || []
		WEEKLY_IPS = top_ips_weekly || []

		WEEKLY_BY_HOUR = weekly_by_hour || []
		WEEKLY_BY_DAY = weekly_by_day || []

		overallTopCountries = topCountries || []
		overallTopAttacks = topAttacks || []
		overallTopIPs = topIPs || []

		OVERALL_BY_HOUR = byHour || []
		OVERALL_BY_DAY = byDay || []
		HOUR_DAY_HM_FROM_FILE = hourDayHM || []

		if (Array.isArray(clusterSummary)) {
			buildClusterLabelMap(clusterSummary)
			CLUSTER_SUMMARY = clusterSummary
		}
		ORIGINAL_MAP_DATA = mapData
		repopulateFilters(mapData)

		// Render awal hour/day (overall)
		hourChartInstance = makeBarChart(
			document.getElementById("hourChart"),
			byHour.map((r) => r.hour),
			byHour.map((r) => r.total_attacks),
			"Serangan per Jam",
			"#2563eb"
		)

		const daySorted = sortDayOrder(byDay)
		dayChartInstance = makeBarChart(
			document.getElementById("dayChart"),
			daySorted.map((r) => r.day_of_week),
			daySorted.map((r) => r.Count || r.total_attacks),
			"Serangan per Hari",
			"#16a34a"
		)

		// Initial Top charts: if weekly selection not chosen, show overall
		overallTopAttacks = topAttacks || []
		overallTopCountries = topCountries || []
		overallTopIPs = topIPs || []

		// Render initial top charts (overall)
		updateTopChartsFromSelectors()

		// Map and summaries (unchanged)
		initMap(mapData)
		summarize(byHour, daySorted, topAttacks, topCountries, mapData)

		renderClusterSummary(CLUSTER_SUMMARY)

		// Heatmap awal (pakai file kalau ada, kalau nggak hitung dari mapData)
		if (hourDayHM.length) {
			buildHeatmapFromHourDay(hourDayHM)
		} else {
			const hourDay = computeHourDayFromPoints(mapData)
			buildHeatmapFromHourDay(hourDay)
		}

		// populate month/week selectors from weekly data if available
		populateMonthWeekSelectorsFromWeekly()

		// Event listeners for filters and reset button
		;["clusterSelect", "countrySelect", "attackSelect"].forEach((id) =>
			document.getElementById(id).addEventListener("change", () => {
				refreshMap()
				// Top charts biarkan independent dari filter cluster/country/attack (sesuai catatan kamu)
			})
		)
		document.getElementById("resetBtn").addEventListener("click", () => {
			;["clusterSelect", "countrySelect", "attackSelect"].forEach(
				(id) => (document.getElementById(id).value = "all")
			)
			document.getElementById("monthSelect").value = "all"
			document.getElementById("weekSelect").value = "all"
			refreshMap()
			updateTopChartsFromSelectors()
			updateHourDayChartsFromSelectors()
		})

		// When user changes month/week -> update Top charts + hour/day + heatmap
		document.getElementById("monthSelect").addEventListener("change", () => {
			if (document.getElementById("monthSelect").value === "all") {
				document.getElementById("weekSelect").value = "all"
			}
			updateTopChartsFromSelectors()
			updateHourDayChartsFromSelectors()
		})
		document.getElementById("weekSelect").addEventListener("change", () => {
			updateTopChartsFromSelectors()
			updateHourDayChartsFromSelectors()
		})
	} catch (e) {
		console.error(e)
		alert("Gagal memuat data: " + e.message)
	}
}
document.addEventListener("DOMContentLoaded", main)

/* =========================================================
 * Forecast & ML Metrics Module (Appended - do not modify legacy code above)
 * ========================================================= */
;(function () {
	const $ = (sel) => document.querySelector(sel)

	async function loadJSON(url) {
		const res = await fetch(url, { cache: "no-store" })
		if (!res.ok) throw new Error(`Gagal load ${url}: ${res.status}`)
		return res.json()
	}

	function ensureChartJs() {
		if (!(window.Chart && typeof Chart === "function")) {
			console.warn(
				"Chart.js belum ter-load. Tambahkan <script src='https://cdn.jsdelivr.net/npm/chart.js'></script> di index.html"
			)
			return false
		}
		return true
	}

	function toLabelHour(d) {
		return `Minggu-${d.week_of_month} • ${String(d.hour).padStart(2, "0")}:00`
	}

	function toLabelDay(d) {
		return `Minggu-${d.week_of_month} • ${d.day_of_week}`
	}

	function createLineChart(ctx, label, labels, data, borderColor) {
		if (!ctx) return
		if (!ensureChartJs()) return

		if (ctx._chartInstance) {
			ctx._chartInstance.destroy()
		}

		const chart = new Chart(ctx, {
			type: "line",
			data: {
				labels,
				datasets: [
					{
						label,
						data,
						borderColor,
						borderWidth: 2,
						pointRadius: 2,
						fill: false,
						tension: 0.25,
					},
				],
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				interaction: { intersect: false, mode: "index" },
				plugins: {
					legend: { display: true },
					tooltip: {
						callbacks: {
							label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}`,
						},
					},
				},
				scales: {
					x: {
						ticks: { maxRotation: 0, autoSkip: true, autoSkipPadding: 8 },
					},
					y: {
						beginAtZero: true,
						ticks: { precision: 0 },
					},
				},
			},
		})

		ctx._chartInstance = chart
	}
	// ====== Tambahan Filter Prediksi Minggu (Agustus) ======
	let FORECAST_HOUR_RAW = []
	let FORECAST_DAY_RAW = []

	function updateForecastCharts(week) {
		// Filter Hourly
		let filteredHour = FORECAST_HOUR_RAW
		if (week !== "all") {
			filteredHour = FORECAST_HOUR_RAW.filter(
				(d) => String(d.week_of_month) === String(week)
			)
		}
		filteredHour.sort(
			(a, b) => a.week_of_month - b.week_of_month || a.hour - b.hour
		)
		const hourLabels = filteredHour.map(toLabelHour)
		const hourCounts = filteredHour.map((d) => d.Count ?? 0)
		const ctxHour = document
			.getElementById("forecastHourChart")
			?.getContext("2d")
		createLineChart(
			ctxHour,
			"Prediksi Serangan / Jam",
			hourLabels,
			hourCounts,
			"red"
		)

		// Filter Daily
		let filteredDay = FORECAST_DAY_RAW
		if (week !== "all") {
			filteredDay = FORECAST_DAY_RAW.filter(
				(d) => String(d.week_of_month) === String(week)
			)
		}
		const DOW_ORDER = [
			"Monday",
			"Tuesday",
			"Wednesday",
			"Thursday",
			"Friday",
			"Saturday",
			"Sunday",
		]
		filteredDay.sort((a, b) => {
			const w = a.week_of_month - b.week_of_month
			if (w !== 0) return w
			return DOW_ORDER.indexOf(a.day_of_week) - DOW_ORDER.indexOf(b.day_of_week)
		})
		const dayLabels = filteredDay.map(toLabelDay)
		const dayCounts = filteredDay.map((d) => d.Count ?? 0)
		const ctxDay = document.getElementById("forecastDayChart")?.getContext("2d")
		createLineChart(
			ctxDay,
			"Prediksi Serangan / Hari",
			dayLabels,
			dayCounts,
			"blue"
		)
	}

	function renderMetricsPretty(metrics) {
		const pre = document.getElementById("mlMetrics")
		const table = document.getElementById("mlMetricsTable")

		const accuracy = metrics?.accuracy ?? 0
		const accPct = (accuracy * 100).toFixed(2) + "%"

		if (pre) {
			pre.textContent =
				`Akurasi (RandomForest): ${accPct}\n\n` +
				`Ringkasan classification_report (JSON):\n` +
				JSON.stringify(metrics?.report ?? {}, null, 2)
		}

		if (table && metrics?.report) {
			table.innerHTML = ""

			const thead = document.createElement("thead")
			thead.innerHTML = `
        <tr>
          <th style="text-align:left;padding:6px 8px;">Label</th>
          <th style="text-align:right;padding:6px 8px;">Precision</th>
          <th style="text-align:right;padding:6px 8px;">Recall</th>
          <th style="text-align:right;padding:6px 8px;">F1</th>
          <th style="text-align:right;padding:6px 8px;">Support</th>
        </tr>
      `

			const tbody = document.createElement("tbody")

			const entries = Object.entries(metrics.report).filter(
				([k, v]) =>
					typeof v === "object" &&
					!["accuracy", "macro avg", "weighted avg"].includes(k)
			)

			for (const [label, vals] of entries) {
				const tr = document.createElement("tr")
				tr.innerHTML = `
          <td style="text-align:left;padding:6px 8px;">${label}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						vals["precision"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						vals["recall"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						vals["f1-score"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${
						vals["support"] ?? 0
					}</td>
        `
				tbody.appendChild(tr)
			}

			const macro = metrics.report["macro avg"]
			const weighted = metrics.report["weighted avg"]

			if (macro) {
				const tr = document.createElement("tr")
				tr.style.fontWeight = "600"
				tr.innerHTML = `
          <td style="text-align:left;padding:6px 8px;">macro avg</td>
          <td style="text-align:right;padding:6px 8px;">${(
						macro["precision"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						macro["recall"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						macro["f1-score"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${
						macro["support"] ?? 0
					}</td>
        `
				tbody.appendChild(tr)
			}

			if (weighted) {
				const tr = document.createElement("tr")
				tr.style.fontWeight = "600"
				tr.innerHTML = `
          <td style="text-align:left;padding:6px 8px;">weighted avg</td>
          <td style="text-align:right;padding:6px 8px;">${(
						weighted["precision"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						weighted["recall"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${(
						weighted["f1-score"] ?? 0
					).toFixed(2)}</td>
          <td style="text-align:right;padding:6px 8px;">${
						weighted["support"] ?? 0
					}</td>
        `
				tbody.appendChild(tr)
			}

			table.appendChild(thead)
			table.appendChild(tbody)
		}
	}

	async function renderForecastHour() {
		try {
			const data = await loadJSON(
				"../output/predictions/weekly_attacks_by_hour.json"
			)
			FORECAST_HOUR_RAW = data

			data.sort((a, b) => a.week_of_month - b.week_of_month || a.hour - b.hour)
			const labels = data.map(toLabelHour)
			const counts = data.map((d) => d.Count ?? 0)
			const ctx = document.getElementById("forecastHourChart")?.getContext("2d")
			createLineChart(ctx, "Prediksi Serangan / Jam", labels, counts, "red")
		} catch (e) {
			console.error("Gagal render Prediksi per Jam:", e)
		}
	}

	async function renderForecastDay() {
		try {
			const data = await loadJSON(
				"../output/predictions/weekly_attacks_by_day.json"
			)
			FORECAST_DAY_RAW = data
			const DOW_ORDER = [
				"Monday",
				"Tuesday",
				"Wednesday",
				"Thursday",
				"Friday",
				"Saturday",
				"Sunday",
			]
			data.sort((a, b) => {
				const w = a.week_of_month - b.week_of_month
				if (w !== 0) return w
				return (
					DOW_ORDER.indexOf(a.day_of_week) - DOW_ORDER.indexOf(b.day_of_week)
				)
			})
			const labels = data.map(toLabelDay)
			const counts = data.map((d) => d.Count ?? 0)
			const ctx = document.getElementById("forecastDayChart")?.getContext("2d")
			createLineChart(ctx, "Prediksi Serangan / Hari", labels, counts, "blue")
		} catch (e) {
			console.error("Gagal render Prediksi per Hari:", e)
		}
	}

	async function renderMlMetrics() {
		try {
			const metrics = await loadJSON("../output/predictions/ml_metrics.json")
			renderMetricsPretty(metrics)
		} catch (e) {
			console.warn(
				"ml_metrics.json belum ada atau gagal dimuat. Jalankan prediksi.py dulu untuk membuatnya.",
				e
			)
			const pre = document.getElementById("mlMetrics")
			if (pre)
				pre.textContent =
					"ml_metrics.json belum tersedia. Jalankan prediksi.py untuk menghasilkan file ini."
		}
	}

	let PRED_TOP_ATTACKS_RAW = []
	let predTopAttacksChartInstance = null

	function updatePredTopAttacksChart(week) {
		if (!PRED_TOP_ATTACKS_RAW.length) return
		let filtered = PRED_TOP_ATTACKS_RAW
		if (week && week !== "all") {
			filtered = PRED_TOP_ATTACKS_RAW.filter(
				(d) => String(d.week_of_month) === String(week)
			)
		}
		const top = [...filtered]
			.sort((a, b) => (b.Count ?? 0) - (a.Count ?? 0))
			.slice(0, 20)
		const labels = top.map((d) => d["Attack Name"] || d.attack_name || "-")
		const counts = top.map((d) => d.Count ?? 0)
		const ctx = document.getElementById("forecastTopAttacksChart")
		if (!ctx) return
		if (predTopAttacksChartInstance) predTopAttacksChartInstance.destroy()
		predTopAttacksChartInstance = new Chart(ctx, {
			type: "bar",
			data: {
				labels,
				datasets: [
					{
						label: "Top Jenis Serangan (Prediksi)",
						data: counts,
						backgroundColor: "#3b82f6",
						borderRadius: 4,
					},
				],
			},
			options: {
				indexAxis: "y",
				responsive: true,
				plugins: { legend: { display: false } },
				scales: {
					x: { beginAtZero: true, ticks: { color: "#667389" } },
					y: { ticks: { color: "#667389" } },
				},
			},
		})
	}

	async function renderTopAttacks() {
		try {
			const data = await loadJSON(
				"../output/predictions/top_attacks_weekly.json"
			)
			PRED_TOP_ATTACKS_RAW = Array.isArray(data) ? data : []
			// default tampilkan semua (atau minggu terpilih jika ada value selector)
			const predWeekSel = document.getElementById("predWeekSelect")
			const initWeek = predWeekSel ? predWeekSel.value : "all"
			updatePredTopAttacksChart(initWeek)
		} catch (e) {
			console.error("Gagal render Top Attacks (prediksi):", e)
		}
	}

	document.addEventListener("DOMContentLoaded", async () => {
		await Promise.allSettled([
			renderForecastHour(),
			renderForecastDay(),
			renderMlMetrics(),
			renderTopAttacks(),
		])

		const predWeekSel = document.getElementById("predWeekSelect")
		const initWeek = predWeekSel ? predWeekSel.value : "all"
		try {
			updateForecastCharts(initWeek)
		} catch (e) {
			console.warn("updateForecastCharts belum siap:", e)
		}

		if (predWeekSel) {
			predWeekSel.addEventListener("change", (e) => {
				const weekVal = e.target.value
				updateForecastCharts(weekVal)
				updatePredTopAttacksChart(weekVal)
			})
		}
	})
})()
