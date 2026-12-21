import { useState, useEffect, useRef } from "react";
import { Text, Badge, Button, SimpleGrid, useToast } from "@chakra-ui/react";
import pm5350Photo from "../assets/scada/schneider-pm5350.png";

// ═══════════════════════════════════════════════════════════════════
// EnergyMeter — Tab "Energy Meter" pada Scadamonitor.jsx
// 3x Ultrasonic Flow Meter + 10x Power Meter (Schneider PM5350),
// display model SCADA — value tampil langsung di dalam gambar device
// (SVG), sama seperti tab EMS.
//
// Alur data:
//   1) connectWS()  → subscribe ke Node-RED via WebSocket, payload:
//        { data: { <TAG>: <value>, ... } }
//      persis pola yang sama dengan EnvironmentManagementSystem.jsx.
//   2) Selama WebSocket belum "live" (Node-RED belum jalan/belum
//      dikonfigurasi), komponen ini men-generate angka random tiap
//      2 detik supaya tampilan tetap "hidup" — begitu WS live, generator
//      random otomatis berhenti dan value asli dari PLC/Meter yang dipakai.
//
// Tag naming — SUDAH disamakan persis dengan nama yang dipakai di flow
// Node-RED (function "Simpan Data Power Meter Terbaru" & "Simpan Data
// Flow Meter Terbaru"). <NAMA> = tag persis seperti di POWER_METERS /
// FLOW_METERS di bawah (mis. "SDP1-OFC1", "PP_Chiller", "PWG_Return"):
//   Flow meter (SW_Supplay, PWG_Return, PDAM_Supplay):
//     <NAMA>_Flow    → laju alir realtime, m³/h
//     <NAMA>_Total   → totalizer akumulatif, m³
//     <NAMA>_Status  → "RUN" | "STOP"
//   Power meter (PP_UTY1, PP_LAPI1, SDP2-PRO1, SDP1-OFC1, PP_Chiller,
//                SDP1-OFC23, SDP2-PRO2, SDP1-OFC45, SDP2-OFC45, SDP-MC):
//     <NAMA>_V       → tegangan, V
//     <NAMA>_A       → arus, A
//     <NAMA>_kW      → daya aktif, kW
//     <NAMA>_kWh     → energi kumulatif, kWh
// ═══════════════════════════════════════════════════════════════════

// Endpoint Node-RED khusus Energy Meter — path terpisah dari /ws/scada (AHU),
// dilayani websocket-listener baru "/ws/energy" + node "WS Out - /ws/energy",
// dipicu dari function "Simpan Data Power Meter Terbaru" & "Simpan Data
// Flow Meter Terbaru". Sesuaikan host/port kalau Node-RED tidak jalan di
// 10.163.0.66:1880.
const ENERGY_WS_URL = "ws://10.163.0.66:1880/ws/energy";

const STATUS_DOT_COLOR = {
  live: "bg-green-500",
  connecting: "bg-orange-500",
  down: "bg-red-500",
};

const FLOW_METERS = [
  { tag: "SW_Supplay", label: "SW_Supplay" ,    model: "blue"},
  // { tag: "PWG_Return", label: "PWG_Input" },
  { tag: "PDAM_Supplay", label: "PDAM_Supplay" ,    model: "blue"},
    { tag: "flow_meter_1", label: "PWG Train 1",    model: "blue"},
      { tag: "flow_meter_2", label: "PWG Train 2" ,    model: "blue"},
      { tag: "flow_meter_lt1", label: "Mezanine Lt 1" ,    model: "white"},
      { tag: "flow_meter_lt2", label: "Mezanine Lt 2" ,    model: "white"},
];

const POWER_METERS = [
  { tag: "PP_UTY1", label: "PP_UTY1" },
  { tag: "PP_LAPI1", label: "PP_LAPI1" },
  { tag: "SDP2-PRO1", label: "SDP2-PRO1" },
  { tag: "SDP1-OFC1", label: "SDP1-OFC1" },
  { tag: "PP_Chiller", label: "PP_Chiller" },
  { tag: "SDP1-OFC23", label: "SDP1-OFC23" },
  { tag: "SDP2-PRO2", label: "SDP2-PRO2" },
  { tag: "SDP1-OFC45", label: "SDP1-OFC45" },
  { tag: "SDP2-OFC45", label: "SDP2-OFC45" },
  { tag: "SDP-MC", label: "SDP-MC" },
    { tag: "PP_HVAC_Mezzanine3", label: "PP_HVAC_Mezzanine3" },
  { tag: "PP_LP", label: "PP_LP"},
  { tag: "SDP2_Pro3", label: "SDP2_Pro3" },
];

const getFlowTags = (tag) => ({
  flow: `${tag}_Flow`,
  total: `${tag}_Total`,
  status: `${tag}_Status`,
});
const getPowerTags = (tag) => ({
  v: `${tag}_V`,
  a: `${tag}_A`,
  kw: `${tag}_kW`,
  kwh: `${tag}_kWh`,
});

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

// ─────────────────────────────────────────────────────────────────
export default function EnergyMeter() {
  const [data, setData] = useState({});
  const [status, setStatus] = useState("down");
  const [lastUpdate, setLastUpdate] = useState(null);
  const [now, setNow] = useState(Date.now());

  const wsRef = useRef(null);
  const simRef = useRef({}); // penyimpan angka simulasi per tag (persist antar tick)
  const toast = useToast();

  // ──────────────── WebSocket ────────────────────────────────────
  const connectWS = () => {
    setStatus("connecting");
    wsRef.current?.close();
    const ws = new WebSocket(ENERGY_WS_URL);

    ws.onopen = () => setStatus("live");
    ws.onclose = () => setStatus("down");
    ws.onerror = () => setStatus("down");

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.data) {
          setData((prev) => ({ ...prev, ...payload.data }));
          setLastUpdate(Date.now());
        }
      } catch (e) {
        console.error("WS Parse Error:", e);
      }
    };

    wsRef.current = ws;
  };

  useEffect(() => {
    connectWS();
    return () => wsRef.current?.close();
  }, []);

  // Tick tiap 1 detik untuk "X detik lalu"
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ──────────────── Simulasi angka random ────────────────────────
  // Aktif selama status !== "live". Begitu WS Node-RED benar-benar
  // konek & kirim data, simulasi berhenti otomatis (lihat guard di atas).
  useEffect(() => {
    const id = setInterval(() => {
      if (status === "live") return;

      setData((prev) => {
        const next = { ...prev };

        FLOW_METERS.forEach(({ tag }) => {
          const t = getFlowTags(tag);
          if (!simRef.current[tag]) {
            simRef.current[tag] = { flow: 30 + Math.random() * 40, total: Math.random() * 20000 };
          }
          const s = simRef.current[tag];
          s.flow = clamp(s.flow + (Math.random() - 0.5) * 8, 0, 180);
          s.total += s.flow / 1800; // akumulasi per 2 detik (m³/h → m³)

          next[t.flow] = s.flow;
          next[t.total] = s.total;
          next[t.status] = s.flow > 2 ? "RUN" : "STOP";
        });

        POWER_METERS.forEach(({ tag }, i) => {
          const t = getPowerTags(tag);
          if (!simRef.current[tag]) {
            simRef.current[tag] = {
              v: 218 + Math.random() * 6,
              a: 8 + i * 7 + Math.random() * 5,
              pf: 0.88 + Math.random() * 0.08,
              kwh: Math.random() * 50000,
            };
          }
          const s = simRef.current[tag];
          s.v = clamp(s.v + (Math.random() - 0.5) * 2, 200, 240);
          s.a = clamp(s.a + (Math.random() - 0.5) * 4, 0, 160);
          const kw = (s.v * s.a * 1.732 * s.pf) / 1000;
          s.kwh += kw / 1800; // akumulasi per 2 detik (kW → kWh)

          next[t.v] = s.v;
          next[t.a] = s.a;
          next[t.kw] = kw;
          next[t.kwh] = s.kwh;
        });

        return next;
      });

      // Simulasi juga "menghidupkan" jam terakhir-update supaya status bar masuk akal
      setLastUpdate(Date.now());
    }, 2000);

    return () => clearInterval(id);
  }, [status]);

  // ──────────────── Format waktu ─────────────────────────────────
  const elapsedSec = lastUpdate ? Math.floor((now - lastUpdate) / 1000) : null;
  const fmtElapsed = (s) => (s < 60 ? `${s} detik lalu` : `${Math.floor(s / 60)} menit lalu`);
  const simulating = status !== "live";

  const handleReconnect = () => {
    connectWS();
    toast({ title: "Mencoba konek ulang WebSocket…", status: "info", duration: 2000 });
  };

  // ══════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════
  return (
    <div className="flex flex-col min-h-screen bg-background">
      {/* ── Top bar ───────────────────────────────────────────── */}
      <div className="p-4 flex gap-4 items-center flex-wrap">
        <Button onClick={handleReconnect} size="sm" colorScheme="blue">
          Reconnect WS
        </Button>

        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {status !== "down" && (
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${STATUS_DOT_COLOR[status]}`}
              />
            )}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${STATUS_DOT_COLOR[status]}`} />
          </span>
          <Text fontSize="sm" fontWeight="semibold">{status.toUpperCase()}</Text>
        </div>

        {simulating && (
          <Badge colorScheme="yellow">Data simulasi — menunggu WebSocket Node-RED</Badge>
        )}

        {elapsedSec !== null && (
          <Text fontSize="xs" color="gray.500">
            Data terakhir: {fmtElapsed(elapsedSec)}
          </Text>
        )}
      </div>

      {/* ── Ultrasonic Flow Meter ────────────────────────────────── */}
      <div className="mx-6 mb-6">
        <Text fontSize="md" fontWeight="bold" mb={3}>
          Ultrasonic Flow Meter
        </Text>
        <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} spacing={6}>
          {FLOW_METERS.map(({ tag, label, model = "white" }) => {
            const t = getFlowTags(tag);
            return (
              <div key={tag} className="bg-card rounded-md shadow-lg flex justify-center">
                <FlowMeterDisplay
                  uid={tag}
                  label={label}
                  model={model}
                  flow={data[t.flow]}
                  status={data[t.status]}
                  total={data[t.total]}
                />
              </div>
            );
          })}
        </SimpleGrid>
      </div>

      {/* ── Power Meter ──────────────────────────────────────────── */}
      <div className="mx-6 mb-6">
        <Text fontSize="md" fontWeight="bold" mb={3}>
          Power Meter
        </Text>
        <SimpleGrid columns={{ base: 1, sm: 2, md: 3, lg: 5 }} spacing={6}>
          {POWER_METERS.map(({ tag, label }) => {
            const t = getPowerTags(tag);
            return (
              <div key={tag} className="bg-card rounded-md shadow-lg p-3 flex justify-center">
                <PowerMeterDisplay
                  label={label}
                  v={data[t.v]}
                  a={data[t.a]}
                  kw={data[t.kw]}
                  kwh={data[t.kwh]}
                />
              </div>
            );
          })}
        </SimpleGrid>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// PowerMeterDisplay — foto Schneider PM5350, value ditulis di atas
// layar LCD kosong pakai <text> SVG (posisi dikalibrasi ke foto asli).
// ═══════════════════════════════════════════════════════════════════
// function PowerMeterDisplay({ label, v, a, kw, kwh }) {
//   const line = (val, digits, unit) =>
//     typeof val === "number" ? `${val.toFixed(digits)} ${unit}` : `— ${unit}`;
function PowerMeterDisplay({ label, v, a, kw, kwh }) {
  // Fungsi ini sekarang hanya memformat angkanya saja, tanpa satuan
  const formatVal = (val, digits) =>
    typeof val === "number" ? val.toFixed(digits) : "—";

  const formatKwh = (val, digits) =>
    typeof val === "number"
      ? val.toLocaleString("en-US", {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        })
      : "—";

  return (
   <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 1280 1120" className="w-full h-auto" style={{ maxWidth: 300 }}>
        <image
          href={pm5350Photo}
          x="0"
          y="0"
          width="1280"
          height="1120"
          preserveAspectRatio="xMidYMid meet"
        />
        <g fontFamily="'Digital-7 Mono', monospace" fontWeight="normal" fill="#1f2a1f">
          
          {/* Kolom Angka - Dimulai di kordinat X=280 */}
          <text x="380" y="380" fontSize="100">{formatVal(v, 1)}</text>
          <text x="380" y="500" fontSize="100">{formatVal(a, 1)}</text>
          <text x="380" y="610" fontSize="100">{formatVal(kw, 2)}</text>
          {/* <text x="380" y="720" fontSize="100">{formatVal(kwh, 1)}</text> */}
          <text x="380" y="720" fontSize="100">{formatKwh(kwh, 1)}</text>
          {/* Kolom Satuan - Sejajar lurus di kordinat X=820 */}
          <text x="820" y="380" fontSize="100">V</text>
          <text x="820" y="500" fontSize="100">A</text>
          <text x="820" y="610" fontSize="100">KW</text>
          <text x="820" y="720" fontSize="100">KWH</text>
          
        </g>
      </svg>
      <Text fontSize="sm" fontWeight="bold">{label}</Text>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// FlowMeterDisplay — dua model ultrasonic flowmeter:
// model="blue" memakai casing biru; model="white" memakai casing putih.
// Keduanya memakai panel hitam, LCD hijau, keypad merah, dan cable gland.
// Nilai Flow dan Totalizer ditampilkan langsung pada LCD.
//
// Tag tetap dikonfigurasi di FLOW_METERS:
//   <tag>_Flow  = laju alir (m³/h)
//   <tag>_Total = totalizer (m³)
//   <tag>_Status = RUN / STOP (opsional, dipakai untuk indikator)
// ═══════════════════════════════════════════════════════════════════
function FlowMeterDisplay({ uid, label, model = "white", flow, status, total, unit = "m³/h" }) {
  const formatNumber = (value, digits) => {
    const number = Number(value);
    return Number.isFinite(number)
      ? number.toLocaleString("en-US", {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        })
      : (0).toFixed(digits);
  };

  const flowText = formatNumber(flow, 4);
  const totalText = formatNumber(total, 3);
  const safeId = String(uid || label || "flowmeter").replace(/[^a-zA-Z0-9_-]/g, "-");
  const bodyGradientId = `flow-body-${safeId}`;
  const bezelGradientId = `flow-bezel-${safeId}`;
  const screenGradientId = `flow-screen-${safeId}`;
  const shadowId = `flow-shadow-${safeId}`;
  const isRunning = String(status || "").toUpperCase() === "RUN";
  const isStopped = String(status || "").toUpperCase() === "STOP";
  // Model menentukan warna fisik casing: biru atau putih.
  const isBlueModel = String(model).toLowerCase() === "blue";

  const keys = [
    { x: 300, y: 445, label: "1" },
    { x: 375, y: 445, label: "2" },
    { x: 450, y: 445, label: "3" },
    { x: 525, y: 445, label: "4" },
    { x: 600, y: 445, label: "5" },
    { x: 675, y: 445, label: "●" },
    { x: 300, y: 520, label: "6" },
    { x: 375, y: 520, label: "7" },
    { x: 450, y: 520, label: "8" },
    { x: 525, y: 520, label: "9" },
    { x: 600, y: 520, label: "0" },
    { x: 675, y: 520, label: "◀" },
    { x: 375, y: 595, label: "M" },
    { x: 450, y: 595, label: "▲" },
    { x: 525, y: 595, label: "▼" },
    { x: 600, y: 595, label: "E" },
  ];

  return (
    <div className="flex flex-col items-center gap-2 w-full px-2 py-3">
      <svg
        viewBox="0 0 1000 850"
        className="w-full h-auto"
        style={{ maxWidth: 470, display: "block" }}
        role="img"
        aria-label={`Ultrasonic flowmeter ${label}: flow ${flowText} ${unit}, totalizer ${totalText} m³`}
      >
        <defs>
          <linearGradient id={bodyGradientId} x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor={isBlueModel ? "#55a7d8" : "#ffffff"} />
            <stop offset="0.55" stopColor={isBlueModel ? "#1674ad" : "#f0f0ee"} />
            <stop offset="1" stopColor={isBlueModel ? "#084b78" : "#d6d6d3"} />
          </linearGradient>
          <linearGradient id={bezelGradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#303030" />
            <stop offset="1" stopColor="#171717" />
          </linearGradient>
          <linearGradient id={screenGradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d8f26c" />
            <stop offset="0.52" stopColor="#c4e853" />
            <stop offset="1" stopColor="#a8d13e" />
          </linearGradient>
          <filter id={shadowId} x="-15%" y="-15%" width="130%" height="140%">
            <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#000000" floodOpacity="0.22" />
          </filter>
        </defs>

        {/* Cable glands di belakang casing */}
        <g>
          {[250, 390, 530, 670].map((x) => (
            <g key={`gland-${x}`} transform={`translate(${x} 735)`}>
              <path d="M0 0h80v35q0 10-10 10H10Q0 45 0 35z" fill="#d4d4d1" stroke="#a7a7a3" strokeWidth="3" />
              <path d="M7 12h66M7 20h66M7 28h66" stroke="#b6b6b2" strokeWidth="3" />
              <path d="M12 45h56v25q0 12-12 12H24Q12 82 12 70z" fill="#eeeeeb" stroke="#c7c7c3" strokeWidth="3" />
              <path d="M21 49v25M30 49v28M40 49v29M50 49v28M59 49v25" stroke="#d0d0cc" strokeWidth="2" />
            </g>
          ))}
        </g>

        {/* Casing putih */}
        <g filter={`url(#${shadowId})`}>
          <rect x="28" y="20" width="944" height="720" rx="28" fill={isBlueModel ? "#063d64" : "#bdbdb9"} opacity="0.7" />
          <rect x="20" y="12" width="944" height="710" rx="26" fill={`url(#${bodyGradientId})`} stroke={isBlueModel ? "#0a4d78" : "#c9c9c6"} strokeWidth="5" />
          <path d="M35 45Q35 25 58 25h884q22 0 22 22v28H35z" fill={isBlueModel ? "#b9e5fb" : "#ffffff"} opacity="0.35" />
          <path d="M45 690h894q-18 19-42 19H88q-25 0-43-19z" fill={isBlueModel ? "#032f50" : "#cfcfcb"} opacity="0.38" />

          {/* Detail/bevel di sisi casing */}
          <path d="M22 120l72 62v205l-72 62" fill="none" stroke={isBlueModel ? "#75b9df" : "#e5e5e2"} strokeWidth="8" opacity="0.8" />
          <path d="M962 120l-72 62v205l72 62" fill="none" stroke={isBlueModel ? "#75b9df" : "#e5e5e2"} strokeWidth="8" opacity="0.8" />

          {/* Baut sudut */}
          {[
            [88, 86], [896, 86], [88, 650], [896, 650],
          ].map(([x, y], index) => (
            <g key={`screw-${index}`}>
              <circle cx={x} cy={y} r="23" fill="#aeb0af" stroke="#777b7a" strokeWidth="4" />
              <circle cx={x} cy={y} r="16" fill="#e9eae8" stroke="#555a59" strokeWidth="3" />
              <circle cx={x - 4} cy={y - 5} r="5" fill="#ffffff" opacity="0.95" />
              <path d={`M${x - 8} ${y + 7}l16 -14`} stroke="#656968" strokeWidth="3" strokeLinecap="round" />
            </g>
          ))}

          {/* Panel hitam bagian depan */}
          <rect x="145" y="132" width="710" height="500" rx="5" fill="#242424" stroke={isBlueModel ? "#0b4c75" : "#d2d2cf"} strokeWidth="10" />

          {/* Label merah di atas layar */}
          <path d="M320 132h360l-42 48q-10 12-28 12H390q-18 0-28-12z" fill="#f6f6f4" stroke="#dededb" strokeWidth="4" />
          <path d="M342 132l50 48h216l50-48" fill="none" stroke="#c90d19" strokeWidth="6" />
          <text x="500" y="157" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="22" fill="#b10b16">
            Ultrasonic flowmeter
          </text>

          {/* Bezel dan LCD hijau */}
          <rect x="225" y="230" width="550" height="142" rx="4" fill="#343434" stroke="#111111" strokeWidth="5" />
          <rect x="239" y="242" width="522" height="118" rx="2" fill={`url(#${screenGradientId})`} stroke="#718c29" strokeWidth="3" />
          <rect x="248" y="250" width="504" height="102" fill="#d5f36a" opacity="0.12" />

          {/* Dua baris nilai pada LCD */}
          <g fontFamily="'Digital-7', 'Courier New', monospace" fill="#526d2b" opacity="0.95">
            <text x="270" y="291" fontSize="31" fontWeight="700">TOTAL:</text>
            <text x="735" y="291" textAnchor="end" fontSize="31" fontWeight="700">{totalText} m³</text>
            <text x="270" y="340" fontSize="31" fontWeight="700">FLOW:</text>
            <text x="735" y="340" textAnchor="end" fontSize="31" fontWeight="700">{flowText} {unit}</text>
          </g>

          {/* Keypad merah dengan dudukan putih */}
          {keys.map((key, index) => (
            <g key={`key-${index}`}>
              <rect x={key.x - 23} y={key.y - 22} width="46" height="46" rx="10" fill="#f1f2f1" stroke="#c8ccca" strokeWidth="2" />
              <circle cx={key.x} cy={key.y} r="17" fill="#c8101b" stroke="#a70c15" strokeWidth="2" />
              <text
                x={key.x}
                y={key.y + 7}
                textAnchor="middle"
                fontFamily="Arial, sans-serif"
                fontSize={key.label.length > 1 ? 17 : 23}
                fontWeight="700"
                fill="#ffffff"
              >
                {key.label}
              </text>
            </g>
          ))}

          {/* Status kecil di area panel */}
          <circle cx="790" cy="605" r="6" fill={isRunning ? "#38a34a" : isStopped ? "#c62828" : "#8b8b8b"} />
          <text x="805" y="611" fontFamily="Arial, sans-serif" fontSize="12" fill="#d4d4d4">
            {isRunning ? "RUN" : isStopped ? "STOP" : ""}
          </text>
        </g>
      </svg>

      <div className="flex items-center justify-center gap-2 text-center">
        <span className="text-sm font-semibold">{label}</span>
        {status && (
          <span
            className="text-xs font-semibold px-2 py-0.5 rounded"
            style={{
              color: isRunning ? "#166534" : isStopped ? "#991b1b" : "#6b7280",
              background: isRunning ? "#dcfce7" : isStopped ? "#fee2e2" : "#f3f4f6",
            }}
          >
            {String(status).toUpperCase()}
          </span>
        )}
      </div>
    </div>
  );
}
