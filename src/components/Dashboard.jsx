import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import axios from "axios";
import Sidebar from "./Sidebar";
import TeslaMapPanel from "./TeslaMapPanel";
import BookingModal from "./BookingModal";
import TicketModal from "./TicketModal";
import Toast, { useToast } from "./Toast";
import ParkingVerificationModal from "./ParkingVerificationModal";
import { useBookings } from "../hooks/useBookings";
import { useWallet } from "../hooks/useWallet";
import { useNotifications } from "../hooks/useNotifications";
import BookingHistoryPanel from "./BookingHistoryPanel";
import WalletPanel from "./WalletPanel";
import {
  calculateOvertime,
  calculateEarlyExitRefund,
  BASE_RATE_PER_HOUR,
} from "../services/paymentService";
import { onNotificationAction } from "../services/notificationService";

const THINGSPEAK_CHANNEL_ID = "3317554";
const THINGSPEAK_WRITE_KEY = "2Y54O69A6Z59DWPC";

// Guaranteed ThingSpeak push queue (respects 15s free-tier rate limit, never drops final state)
let _lastTsPushTime = 0;
let _pendingTsStatuses = null;
let _tsRetryTimer = null;

const flushThingSpeakPush = async () => {
  if (!_pendingTsStatuses) return;
  const now = Date.now();
  const waitMs = Math.max(0, 16000 - (now - _lastTsPushTime));

  if (waitMs > 0) {
    if (_tsRetryTimer) clearTimeout(_tsRetryTimer);
    _tsRetryTimer = setTimeout(flushThingSpeakPush, waitMs + 250);
    return;
  }

  const statusesToSend = _pendingTsStatuses;
  _pendingTsStatuses = null;

  try {
    const params = statusesToSend
      .slice(0, 6)
      .map((val, i) => `field${i + 1}=${val ? "1" : "0"}`)
      .join("&");
    const res = await axios.get(
      `https://api.thingspeak.com/update?api_key=${THINGSPEAK_WRITE_KEY}&${params}`
    );
    // ThingSpeak returns "0" (entry_id 0) if rate-limited by another client (e.g. Wokwi)
    if (String(res.data).trim() === "0") {
      if (!_pendingTsStatuses) _pendingTsStatuses = statusesToSend;
      _lastTsPushTime = Date.now();
      if (_tsRetryTimer) clearTimeout(_tsRetryTimer);
      _tsRetryTimer = setTimeout(flushThingSpeakPush, 16500);
    } else {
      _lastTsPushTime = Date.now();
    }
  } catch {
    if (!_pendingTsStatuses) _pendingTsStatuses = statusesToSend;
    if (_tsRetryTimer) clearTimeout(_tsRetryTimer);
    _tsRetryTimer = setTimeout(flushThingSpeakPush, 16500);
  }
};

const pushToThingSpeak = (slotStatuses) => {
  _pendingTsStatuses = [...slotStatuses];
  flushThingSpeakPush();
};

const isThingSpeakPushPending = () =>
  _pendingTsStatuses !== null || Date.now() - _lastTsPushTime < 8000;

// ── Demo Car Fleet for Auto-Parking (Kiểu A + Wokwi Sensor Auto-Drive) ───────
const DEMO_CARS = [
  { id: "car-1", name: "Xe 1", plate: "51A-123.45", model: "VinFast VF8", color: "#c6ff00" },
  { id: "car-2", name: "Xe 2", plate: "51G-678.90", model: "Tesla Model 3", color: "#38bdf8" },
  { id: "car-3", name: "Xe 3", plate: "30K-456.78", model: "Hyundai Ioniq 5", color: "#fb923c" },
  { id: "car-4", name: "Xe 4", plate: "29A-999.88", model: "Kia EV6", color: "#c084fc" },
];

const EXTRA_COLORS = ["#f472b6", "#34d399", "#38bdf8", "#facc15", "#a78bfa", "#fb7185"];
const EXTRA_SENSOR_CARS = Array.from({ length: 44 }, (_, idx) => {
  const num = idx + 5;
  const prefix = num % 2 === 0 ? "51H" : "30G";
  const plateNum = String(100 + num * 7).slice(0, 3);
  const plateTail = String(10 + ((num * 13) % 89)).padStart(2, "0");
  return {
    id: `car-${num}`,
    name: `Xe ${num}`,
    plate: `${prefix}-${plateNum}.${plateTail}`,
    model: "Smart EV",
    color: EXTRA_COLORS[idx % EXTRA_COLORS.length],
  };
});

const ALL_FLEET_CARS = [...DEMO_CARS, ...EXTRA_SENSOR_CARS];
const findCarMeta = (carId) => ALL_FLEET_CARS.find((c) => c.id === carId);

const formatClockTime = (ts) =>
  new Date(ts).toLocaleTimeString("vi-VN", { hour12: false });

const formatElapsed = (ms) => {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(totalSecs / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSecs % 3600) / 60)).padStart(2, "0");
  const s = String(totalSecs % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
};

const FIXED_PARKING_FEE = 5000;
const formatVnd = (amount) => `${Number(amount || 0).toLocaleString("vi-VN")} VNĐ`;

// ── 12 sensor-backed slots per level (6 top row + 6 bottom row) ─────────────
const makeLevelSlots = (lvl) => [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `P${lvl}-0${i + 1}`, status: "available" })),
  ...Array.from({ length: 6 }, (_, i) => ({ id: `P${lvl}-B0${i + 1}`, status: "available" })),
];

const LEVEL_SLOTS = {
  1: makeLevelSlots(1),
  2: makeLevelSlots(2),
  3: makeLevelSlots(3),
  4: makeLevelSlots(4),
};

// Helper: convert "HH:MM" to total minutes
const timeToMins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

// ── Live Badge ───────────────────────────────────────────────────────────────
const LiveBadge = () => (
  <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-[#c6ff00] bg-[#c6ff00]/10 px-2.5 py-1 rounded-full border border-[#c6ff00]/20">
    <span className="w-1.5 h-1.5 rounded-full bg-[#c6ff00] animate-ping inline-block" />
    Live
  </span>
);

// ── Animated stat chip ───────────────────────────────────────────────────────
const StatChip = ({ label, value, color, bg }) => {
  const [displayVal, setDisplayVal] = useState(value);
  const [animKey, setAnimKey] = useState(0);
  useEffect(() => { setAnimKey((k) => k + 1); setDisplayVal(value); }, [value]);
  return (
    <div className={`flex flex-col items-center px-4 py-2 rounded-xl ${bg} border border-white/5`}>
      <span key={animKey} className={`text-base font-black ${color} animate-[count-up_0.35s_ease_forwards]`}>
        {displayVal}
      </span>
      <span className="text-[9px] text-gray-600 font-medium tracking-widest uppercase">{label}</span>
    </div>
  );
};

// ── Real-time Clock ──────────────────────────────────────────────────────────
const LiveClock = () => {
  const [time, setTime] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const hh = time.getHours().toString().padStart(2, "0");
  const mm = time.getMinutes().toString().padStart(2, "0");
  const ss = time.getSeconds().toString().padStart(2, "0");
  return (
    <div className="flex items-center gap-1 font-mono text-xs text-gray-600 bg-[#161616] border border-white/5 rounded-xl px-3 py-1.5">
      <span className="text-white font-bold">{hh}:{mm}</span>
      <span className="text-[#c6ff00] font-black w-5 text-center">{ss}</span>
    </div>
  );
};

// ── Animated Price Display ───────────────────────────────────────────────────
const AnimatedPrice = ({ value }) => {
  const [key, setKey] = useState(0);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current !== value) { setKey((k) => k + 1); prev.current = value; }
  }, [value]);
  return (
    <span key={key} className="text-xl font-black text-[#c6ff00] animate-[bounce-in_0.4s_ease_forwards]">
      {formatVnd(value)}
    </span>
  );
};

// ── Notification Bell ────────────────────────────────────────────────────────
const NotificationBell = ({ count, permissionStatus, onRequest }) => (
  <button
    onClick={permissionStatus !== "granted" ? onRequest : undefined}
    title={permissionStatus !== "granted" ? "Enable push notifications" : "Notifications active"}
    className="relative w-8 h-8 flex items-center justify-center rounded-xl bg-[#161616] border border-white/5 hover:border-[#c6ff00]/30 text-gray-500 hover:text-[#c6ff00] transition-all"
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-4 h-4">
      <path strokeLinecap="round" d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0" />
    </svg>
    {count > 0 && (
      <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#c6ff00] text-[#0f0f0f] text-[8px] font-black flex items-center justify-center">
        {count > 9 ? "9+" : count}
      </span>
    )}
    {permissionStatus !== "granted" && (
      <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-red-500 border border-[#0a0a0a]" />
    )}
  </button>
);

// ── Main Dashboard ───────────────────────────────────────────────────────────
const Dashboard = ({ onLogout, session, onOpenAdmin }) => {
  const [activeLevel, setActiveLevel] = useState(1);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [selectedRange, setSelectedRange] = useState({ startTime: null, endTime: null });
  const [liveStatus, setLiveStatus] = useState([]);
  const [levelSensors, setLevelSensors] = useState({
    1: Array(12).fill(0),
    2: Array(12).fill(0),
    3: Array(12).fill(0),
    4: Array(12).fill(0),
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [bookingsOpen, setBookingsOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [lastBookingData, setLastBookingData] = useState(null);
  const [verifyModal, setVerifyModal] = useState(null); // { bookingId, slotId, level, vehicleNumber, name }
  const [notifCount, setNotifCount] = useState(0);
  const [simulatingSensor, setSimulatingSensor] = useState(false);

  // ── 4-Car Auto-Parking & Real-Time Entry/Exit State ──────────────────────
  const [parkedCars, setParkedCars] = useState({}); // { [carId]: { carId, slotId, level, entryTime } }
  const [navigatingCarColor, setNavigatingCarColor] = useState("#c6ff00");
  const [liveLogs, setLiveLogs] = useState([]); // completed entry/exit logs
  const [nowTick, setNowTick] = useState(Date.now());
  const parkedCarsRef = useRef({});
  const prevSensorSnapshotRef = useRef([]);
  const navClearTimerRef = useRef(null);

  useEffect(() => {
    parkedCarsRef.current = parkedCars;
  }, [parkedCars]);

  useEffect(() => {
    const hasAnyParked = Object.keys(parkedCars).length > 0;
    if (!hasAnyParked) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [parkedCars]);

  const { toasts, removeToast, success, error, info } = useToast();

  // ── Hooks ─────────────────────────────────────────────────────────────────
  const {
    bookings,
    addBooking,
    confirmParking,
    reassignSlot,
    markParkedUnverified,
    handleWrongSlot,
    autoAssignSlot,
    triggerReminder,
    cancelBooking,
    activateBooking,
    completeBooking,
    deleteBooking,
    getActiveReservation,
    reservedBookings,
    unverifiedBookings,
    getTimedOutBookings,
    VERIFY_TIMEOUT_MS,
  } = useBookings(session);

  const {
    walletBalance, transactions, addMoney, withdrawMoney, deductWallet, processRefund,
  } = useWallet(session);

  const {
    permissionStatus,
    requestAndSetup,
    fireParking,
    fireReminder,
    fireCancelled,
    fireWarning,
    fireAutoConf,
  } = useNotifications(session);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const processedSensorActionsRef = useRef(new Set());
  const lastLiveStatusKeyRef = useRef(null);
  const warnedBookingsRef = useRef(new Set());
  const verifyTimersRef = useRef({}); // bookingId -> { reminder, autoConfirm }
  const pendingVerifyRef = useRef(new Set()); // prevent double-trigger

  // ── Live IoT fetch ────────────────────────────────────────────────────────
  const fetchLiveData = async () => {
    if (isThingSpeakPushPending()) return;
    try {
      const res = await axios.get(
        `https://api.thingspeak.com/channels/${THINGSPEAK_CHANNEL_ID}/feeds.json?results=1&_t=${Date.now()}`
      );
      if (isThingSpeakPushPending()) return;
      const data = res.data.feeds?.[0];
      if (!data) return;
      setLiveStatus([
        String(data.field1 ?? "0").trim(),
        String(data.field2 ?? "0").trim(),
        String(data.field3 ?? "0").trim(),
        String(data.field4 ?? "0").trim(),
        String(data.field5 ?? "0").trim(),
        String(data.field6 ?? "0").trim(),
      ]);
    } catch { /* silently fail */ }
  };

  useEffect(() => {
    fetchLiveData();
    const interval = setInterval(fetchLiveData, 3000);
    return () => clearInterval(interval);
  }, []);

  // ── Listen for SW notification action clicks ──────────────────────────────
  useEffect(() => {
    const unsub = onNotificationAction((msg) => {
      const { action, bookingId } = msg;
      if (!bookingId) return;

      if (action === "confirm") {
        handleConfirmParking(bookingId);
      } else if (action === "wrong_slot") {
        handleWrongSlotAction(bookingId);
      }
    });
    return unsub;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Keyboard shortcut for Admin Panel ────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if (e.shiftKey && e.key === "A" && onOpenAdmin) onOpenAdmin();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onOpenAdmin]);

  // ── 15-minute entry timeout + auto-refund ────────────────────────────────
  useEffect(() => {
    const checkTimeouts = setInterval(async () => {
      const timedOut = getTimedOutBookings();
      for (const b of timedOut) {
        await cancelBooking(b.id);
        fireCancelled({ slotId: b.slotId, bookingId: b.id });
        if (b.paymentMethod === "wallet") {
          const refundAmt = Number(b.amountPaid || b.total || 0);
          if (refundAmt > 0) {
            await processRefund(refundAmt, b.id, `Refund — no arrival at ${b.slotId}`);
            info("Wallet Refunded", `₹${refundAmt.toFixed(2)} returned — no vehicle detected.`);
          }
        }
        error("Reservation Expired", `Spot ${b.slotId} cancelled — no vehicle detected in 15min.`);
      }
    }, 10000);
    return () => clearInterval(checkTimeouts);
  }, [getTimedOutBookings, cancelBooking, processRefund, error, info, fireCancelled]);

  // ── 5-minute expiry warning ───────────────────────────────────────────────
  useEffect(() => {
    const checkWarnings = setInterval(() => {
      const WARN_WINDOW = 5 * 60 * 1000;
      const now = Date.now();
      bookings.forEach((b) => {
        if (b.status === "confirmed" && b.expectedEnd) {
          const timeLeft = new Date(b.expectedEnd).getTime() - now;
          const warnKey = `warn:${b.id}`;
          if (timeLeft > 0 && timeLeft <= WARN_WINDOW && !warnedBookingsRef.current.has(warnKey)) {
            warnedBookingsRef.current.add(warnKey);
            const minsLeft = Math.ceil(timeLeft / 60000);
            fireWarning({ slotId: b.slotId, bookingId: b.id, minutesLeft: minsLeft });
            info("⏰ Parking Expiring Soon",
              `${b.slotId} expires in ${minsLeft} min. Move vehicle or face overtime.`);
          }
          if (b.status !== "confirmed") warnedBookingsRef.current.delete(warnKey);
        }
      });
    }, 30000);
    return () => clearInterval(checkWarnings);
  }, [bookings, info, fireWarning]);

  // ── Clear verification timers ─────────────────────────────────────────────
  const clearVerifyTimers = useCallback((bookingId) => {
    const timers = verifyTimersRef.current[bookingId];
    if (timers) {
      clearTimeout(timers.reminderTimer);
      clearTimeout(timers.autoTimer);
      delete verifyTimersRef.current[bookingId];
    }
  }, []);

  // ── Trigger verification flow for a booking ───────────────────────────────
  const triggerVerificationFlow = useCallback((booking) => {
    const { id: bookingId, slotId, level, vehicleNumber, name } = booking;

    if (pendingVerifyRef.current.has(bookingId)) return;
    pendingVerifyRef.current.add(bookingId);

    // Fire push notification
    fireParking({ slotId, bookingId, vehicleNumber });
    setNotifCount((c) => c + 1);

    // Open in-app modal for this tab
    setVerifyModal({ bookingId, slotId, level, vehicleNumber, name });

    // Clear any old timers for this booking
    clearVerifyTimers(bookingId);

    // Reminder at 4-minute mark (1 min remaining)
    const reminderTimer = setTimeout(async () => {
      const current = bookings.find((b) => b.id === bookingId);
      if (current?.status !== "parked_unverified") return;
      await triggerReminder(bookingId);
      fireReminder({ slotId, bookingId, minutesLeft: 1 });
      info("⏰ Reminder", `Please confirm your parking at Slot ${slotId} — 1 min left.`);
    }, 4 * 60 * 1000);

    // Auto-confirm after 5 minutes
    const autoTimer = setTimeout(async () => {
      const current = bookings.find((b) => b.id === bookingId);
      if (current?.status !== "parked_unverified") return;
      await autoAssignSlot(bookingId);
      fireAutoConf({ slotId, bookingId });
      pendingVerifyRef.current.delete(bookingId);
      setVerifyModal((prev) => (prev?.bookingId === bookingId ? null : prev));
      success("✅ Auto-Confirmed", `Slot ${slotId} auto-activated after no response.`);
    }, VERIFY_TIMEOUT_MS);

    verifyTimersRef.current[bookingId] = { reminderTimer, autoTimer };
  }, [bookings, clearVerifyTimers, fireParking, fireReminder, fireAutoConf,
      triggerReminder, autoAssignSlot, info, success, VERIFY_TIMEOUT_MS]);

  // ── User confirms parking ─────────────────────────────────────────────────
  const handleConfirmParking = useCallback(async (bookingId) => {
    clearVerifyTimers(bookingId);
    pendingVerifyRef.current.delete(bookingId);
    await confirmParking(bookingId);
    setVerifyModal((prev) => (prev?.bookingId === bookingId ? null : prev));
    success("✅ Parking Confirmed!", "Your session is now active. Timer has started.");
    setNotifCount(0);
  }, [clearVerifyTimers, confirmParking, success]);

  // ── User says wrong slot ──────────────────────────────────────────────────
  const handleWrongSlotAction = useCallback(async (bookingId) => {
    clearVerifyTimers(bookingId);
    pendingVerifyRef.current.delete(bookingId);
    await handleWrongSlot(bookingId);
    setVerifyModal((prev) => (prev?.bookingId === bookingId ? null : prev));
    info("↩️ Re-parking Required", "Please park your vehicle in your booked slot and wait for re-detection.");
  }, [clearVerifyTimers, handleWrongSlot, info]);

  // ── Auto-confirm when timer expires in modal ──────────────────────────────
  const handleAutoConfirmFromModal = useCallback(async () => {
    if (!verifyModal?.bookingId) return;
    const bookingId = verifyModal.bookingId;
    clearVerifyTimers(bookingId);
    pendingVerifyRef.current.delete(bookingId);
    await autoAssignSlot(bookingId);
    fireAutoConf({ slotId: verifyModal.slotId, bookingId });
    setVerifyModal(null);
    success("✅ Auto-Confirmed", `Slot ${verifyModal.slotId} activated after timer expired.`);
  }, [verifyModal, clearVerifyTimers, autoAssignSlot, fireAutoConf, success]);

  // ── Simulate sensor detection (for non-IoT levels) ───────────────────────
  const handleSimulateSensor = async () => {
    const myBooking = reservedBookings.find(
      (b) => b.userId === session?.user?.id
    );
    if (!myBooking) {
      error("No Booking", "You have no active reserved booking to simulate.");
      return;
    }
    setSimulatingSensor(true);
    await markParkedUnverified(myBooking.id);
    setTimeout(() => {
      triggerVerificationFlow(myBooking);
      setSimulatingSensor(false);
    }, 500);
  };

  // ── Handle sensor booking verification & departure (Level 1 top 6) ───────
  useEffect(() => {
    const statusKey = liveStatus.join(",");
    if (lastLiveStatusKeyRef.current !== statusKey) {
      processedSensorActionsRef.current = new Set();
      lastLiveStatusKeyRef.current = statusKey;
    }

    if (activeLevel === 1 && liveStatus.length === 6) {
      reservedBookings.forEach((b) => {
        const fieldIdx = b.level === 1 ? LEVEL_SLOTS[1].slice(0, 6).findIndex((s) => s.id === b.slotId) : -1;
        const key = `unverified:${b.id}`;
        if (
          b.level === 1 && fieldIdx >= 0 &&
          liveStatus[fieldIdx] === "1" &&
          !processedSensorActionsRef.current.has(key)
        ) {
          processedSensorActionsRef.current.add(key);
          markParkedUnverified(b.id).then(() => {
            triggerVerificationFlow(b);
          });
        }
      });

      const confirmedBookings = bookings.filter((b) => b.status === "confirmed" && b.level === 1);
      confirmedBookings.forEach((b) => {
        const fieldIdx = b.level === 1 ? LEVEL_SLOTS[1].slice(0, 6).findIndex((s) => s.id === b.slotId) : -1;
        const key = `depart:${b.id}`;
        if (fieldIdx >= 0 && liveStatus[fieldIdx] === "0" &&
          !processedSensorActionsRef.current.has(key)) {
          processedSensorActionsRef.current.add(key);
          cancelBooking(b.id);
          info("Vehicle Departed", `Spot ${b.slotId} is now available again.`);
        }
      });
    }
  }, [activeLevel, liveStatus, bookings, getActiveReservation, reservedBookings,
    markParkedUnverified, cancelBooking, info, triggerVerificationFlow]);

  const allLevelsSlots = useMemo(
    () => ({
      1: LEVEL_SLOTS[1].map((s, i) => {
        const res = getActiveReservation(s.id, 1);
        const parkedEntry = Object.values(parkedCars).find((p) => p.slotId === s.id && p.level === 1);
        const parkedCarMeta = parkedEntry ? findCarMeta(parkedEntry.carId) : null;
        const sensorOccupied = liveStatus[i] !== undefined ? liveStatus[i] === "1" : levelSensors[1][i] === 1;
        if (parkedCarMeta) return { ...s, status: "occupied", parkedCar: parkedCarMeta };
        if (res) return { ...s, status: res.status, reservedAt: res.reservedAt };
        return { ...s, status: sensorOccupied ? "occupied" : "available" };
      }),
      2: LEVEL_SLOTS[2].map((s, i) => {
        const res = getActiveReservation(s.id, 2);
        const parkedEntry = Object.values(parkedCars).find((p) => p.slotId === s.id && p.level === 2);
        const parkedCarMeta = parkedEntry ? findCarMeta(parkedEntry.carId) : null;
        const sensorOccupied = levelSensors[2][i] === 1;
        if (parkedCarMeta) return { ...s, status: "occupied", parkedCar: parkedCarMeta };
        if (res) return { ...s, status: res.status, reservedAt: res.reservedAt };
        return { ...s, status: sensorOccupied ? "occupied" : "available" };
      }),
      3: LEVEL_SLOTS[3].map((s, i) => {
        const res = getActiveReservation(s.id, 3);
        const parkedEntry = Object.values(parkedCars).find((p) => p.slotId === s.id && p.level === 3);
        const parkedCarMeta = parkedEntry ? findCarMeta(parkedEntry.carId) : null;
        const sensorOccupied = levelSensors[3][i] === 1;
        if (parkedCarMeta) return { ...s, status: "occupied", parkedCar: parkedCarMeta };
        if (res) return { ...s, status: res.status, reservedAt: res.reservedAt };
        return { ...s, status: sensorOccupied ? "occupied" : "available" };
      }),
      4: LEVEL_SLOTS[4].map((s, i) => {
        const res = getActiveReservation(s.id, 4);
        const parkedEntry = Object.values(parkedCars).find((p) => p.slotId === s.id && p.level === 4);
        const parkedCarMeta = parkedEntry ? findCarMeta(parkedEntry.carId) : null;
        const sensorOccupied = levelSensors[4][i] === 1;
        if (parkedCarMeta) return { ...s, status: "occupied", parkedCar: parkedCarMeta };
        if (res) return { ...s, status: res.status, reservedAt: res.reservedAt };
        return { ...s, status: sensorOccupied ? "occupied" : "available" };
      }),
    }),
    [liveStatus, levelSensors, parkedCars, getActiveReservation]
  );

  const slots = allLevelsSlots[activeLevel];

  // ── Auto-exit parked car when Wokwi sensor is OFF (0) or manual exit ───────
  const handleCarExit = useCallback((carId, fromSensor = false) => {
    const record = parkedCarsRef.current[carId];
    if (!record) return;

    const car = findCarMeta(carId);
    const exitTime = Date.now();
    const durationMs = Math.max(1000, exitTime - record.entryTime);
    const fee = FIXED_PARKING_FEE;

    const nextParked = { ...parkedCarsRef.current };
    delete nextParked[carId];
    parkedCarsRef.current = nextParked;
    setParkedCars(nextParked);

    setLiveLogs((logs) => [
      {
        id: `${carId}-${exitTime}`,
        carName: car?.name || carId,
        plate: car?.plate || "",
        color: car?.color || "#c6ff00",
        slotId: record.slotId,
        level: record.level,
        entryTime: record.entryTime,
        exitTime,
        durationMs,
        fee,
      },
      ...logs.slice(0, 9),
    ]);

    setSelectedSlot((cur) => (cur === record.slotId ? null : cur));

    // Automatically credit parking revenue (+5.000 VNĐ) into wallet on completion
    addMoney(
      fee,
      `Thu phí đỗ xe · ${car?.name || carId} (${car?.plate || ""}) · ${record.slotId}`
    ).catch((err) => {
      console.error("Wallet credit error:", err);
    });

    info(
      `${car?.name || "Xe"} đã rời ${record.slotId}`,
      `Vào ${formatClockTime(record.entryTime)} → Ra ${formatClockTime(exitTime)} · +${formatVnd(fee)} vào ví`
    );

    const idxInLevel = LEVEL_SLOTS[record.level]?.findIndex((s) => s.id === record.slotId) ?? -1;
    if (idxInLevel >= 0) {
      setLevelSensors((prev) => {
        const arr = [...(prev[record.level] || Array(12).fill(0))];
        arr[idxInLevel] = 0;
        return { ...prev, [record.level]: arr };
      });
    }

    // 2-way sync: push updated slot state (0) back to ThingSpeak only on manual exit for Level 1 top row
    if (!fromSensor && record.level === 1 && idxInLevel >= 0 && idxInLevel < 6) {
      const nextStatuses = [0, 1, 2, 3, 4, 5].map((i) => {
        if (i === idxInLevel) return 0;
        const slotId = LEVEL_SLOTS[1][i].id;
        const hasCar = Object.values(nextParked).some((p) => p.level === 1 && p.slotId === slotId);
        return hasCar || liveStatus[i] === "1" ? 1 : 0;
      });
      setLiveStatus(nextStatuses.map(String));
      pushToThingSpeak(nextStatuses);
    }
  }, [info, liveStatus, addMoney]);

  // ── Shared helper: drive a car into a slot (from Web click or sensor) ─────
  const parkCarInSlot = useCallback((car, slotId, level, { fromSensor = false, animate = true, customNotice } = {}) => {
    const entryTime = Date.now();
    const nextParked = {
      ...parkedCarsRef.current,
      [car.id]: {
        carId: car.id,
        slotId,
        level,
        entryTime,
        fromSensor,
      },
    };
    parkedCarsRef.current = nextParked;
    setParkedCars(nextParked);
    setNowTick(entryTime);

    const idxInLevel = LEVEL_SLOTS[level]?.findIndex((s) => s.id === slotId) ?? -1;
    if (idxInLevel >= 0) {
      setLevelSensors((prev) => {
        const arr = [...(prev[level] || Array(12).fill(0))];
        arr[idxInLevel] = 1;
        return { ...prev, [level]: arr };
      });
    }

    if (animate) {
      setNavigatingCarColor(car.color);
      setSelectedSlot(slotId);
      if (navClearTimerRef.current) clearTimeout(navClearTimerRef.current);
      navClearTimerRef.current = setTimeout(() => {
        setSelectedSlot((cur) => (cur === slotId ? null : cur));
      }, 1900);
    }

    if (!fromSensor && level === 1 && idxInLevel >= 0 && idxInLevel < 6) {
      const nextStatuses = [0, 1, 2, 3, 4, 5].map((i) => {
        if (i === idxInLevel) return 1;
        const sId = LEVEL_SLOTS[1][i].id;
        const hasCar = Object.values(nextParked).some((p) => p.level === 1 && p.slotId === sId);
        return hasCar || liveStatus[i] === "1" ? 1 : 0;
      });
      setLiveStatus(nextStatuses.map(String));
      pushToThingSpeak(nextStatuses);
    }

    success(
      `${car.name} (${car.plate}) đã vào ô ${slotId}`,
      customNotice ||
        (fromSensor
          ? `Cảm biến phát hiện xe · Giờ vào: ${formatClockTime(entryTime)}`
          : `Giờ vào thực tế: ${formatClockTime(entryTime)}`)
    );
  }, [liveStatus, success]);

  // ── Auto-drive & auto-exit cars when Wokwi sensor changes (0 ↔ 1) ────────
  useEffect(() => {
    if (liveStatus.length !== 6 || isThingSpeakPushPending()) return;
    const prevSnapshot = prevSensorSnapshotRef.current;
    const isInitialLoad = prevSnapshot.length !== 6;

    // 1. Sensor ON (1): auto-drive an available car into that slot if empty
    LEVEL_SLOTS[1].slice(0, 6).forEach((slotDef, i) => {
      if (liveStatus[i] !== "1") return;
      const alreadyOccupiedByCar = Object.values(parkedCarsRef.current).some(
        (p) => p.level === 1 && p.slotId === slotDef.id
      );
      if (alreadyOccupiedByCar) return;
      if (getActiveReservation(slotDef.id, 1)) return;

      const freeCar = ALL_FLEET_CARS.find((c) => !parkedCarsRef.current[c.id]);
      if (!freeCar) return;

      const shouldAnimate = !isInitialLoad && prevSnapshot[i] === "0";
      parkCarInSlot(freeCar, slotDef.id, 1, { fromSensor: true, animate: shouldAnimate });
    });

    // 2. Sensor OFF (0): auto-exit parked car in that slot (Level 1 top 6 Wokwi slots)
    Object.values(parkedCarsRef.current).forEach((p) => {
      if (p.level !== 1) return;
      if (!p.fromSensor && nowTick - p.entryTime < 22000) return;
      const idx = LEVEL_SLOTS[1].slice(0, 6).findIndex((s) => s.id === p.slotId);
      if (idx >= 0 && liveStatus[idx] === "0") {
        handleCarExit(p.carId, true);
      }
    });

    prevSensorSnapshotRef.current = [...liveStatus];
  }, [liveStatus, parkedCars, nowTick, handleCarExit, parkCarInSlot, getActiveReservation]);

  // ── Toggle sensor directly on any slot across all 4 levels (48 slots) ────
  const handleToggleSlotSensor = useCallback((slotId, lvl = activeLevel) => {
    const idx = LEVEL_SLOTS[lvl]?.findIndex((s) => s.id === slotId) ?? -1;
    if (idx < 0) return;

    const existingCar = Object.values(parkedCarsRef.current).find(
      (p) => p.level === lvl && p.slotId === slotId
    );
    if (existingCar) {
      handleCarExit(existingCar.carId, false);
      return;
    }

    const slotObj = allLevelsSlots[lvl]?.[idx];
    if (slotObj?.status === "occupied") {
      setLevelSensors((prev) => {
        const arr = [...(prev[lvl] || Array(12).fill(0))];
        arr[idx] = 0;
        return { ...prev, [lvl]: arr };
      });
      if (lvl === 1 && idx < 6) {
        const nextStatuses = [0, 1, 2, 3, 4, 5].map((i) =>
          i === idx ? 0 : liveStatus[i] === "1" ? 1 : 0
        );
        setLiveStatus(nextStatuses.map(String));
        pushToThingSpeak(nextStatuses);
      }
      info(`Cảm biến ${slotId} đã trống`, "Khoảng cách ≥ 150cm · Đèn LED xanh");
      return;
    }

    const freeCar = ALL_FLEET_CARS.find((c) => !parkedCarsRef.current[c.id]);
    if (!freeCar) {
      error("Hết xe mẫu!", "Tất cả 48 xe đang ở trong bãi.");
      return;
    }
    const isWokwiSlot = lvl === 1 && idx < 6;
    parkCarInSlot(freeCar, slotId, lvl, { fromSensor: !isWokwiSlot, animate: true });
  }, [activeLevel, allLevelsSlots, liveStatus, handleCarExit, parkCarInSlot, info, error]);

  const handleCarEnter = (car) => {
    if (parkedCars[car.id]) {
      handleCarExit(car.id);
      return;
    }
    let targetLevel = activeLevel;
    let freeSlot = allLevelsSlots[activeLevel]?.find((s) => s.status === "available");

    if (!freeSlot) {
      // Automatically overflow to next level (e.g., Level 1 full -> Level 2 -> 3 -> 4)
      const searchOrder = [1, 2, 3, 4].filter((l) => l !== activeLevel);
      for (const lvl of searchOrder) {
        const candidate = allLevelsSlots[lvl]?.find((s) => s.status === "available");
        if (candidate) {
          targetLevel = lvl;
          freeSlot = candidate;
          break;
        }
      }
    }

    if (!freeSlot) {
      error("Toàn bộ 4 tầng đã đầy!", "Không còn ô trống nào trong cả 48 vị trí.");
      return;
    }

    if (targetLevel !== activeLevel) {
      setActiveLevel(targetLevel);
      parkCarInSlot(car, freeSlot.id, targetLevel, {
        fromSensor: false,
        animate: true,
        customNotice: `Tầng ${activeLevel} hết chỗ · Tự chuyển lên Tầng ${targetLevel} (${freeSlot.id})`,
      });
    } else {
      parkCarInSlot(car, freeSlot.id, targetLevel, { fromSensor: false, animate: true });
    }
  };

  useEffect(() => { setSelectedSlot(null); }, [activeLevel]);

  const availableCount = slots.filter((s) => s.status === "available").length;
  const occupiedCount = slots.filter((s) => s.status === "occupied" || s.status === "confirmed").length;

  const freeByLevel = Object.fromEntries(
    [1, 2, 3, 4].map((lvlNum) => [
      lvlNum,
      (allLevelsSlots[lvlNum] || []).filter((s) => s.status === "available").length,
    ])
  );

  const activeParkedList = Object.values(parkedCars).map((p) => {
    const car = findCarMeta(p.carId);
    const elapsedMs = Math.max(0, nowTick - p.entryTime);
    return {
      ...p,
      carName: car?.name || p.carId,
      plate: car?.plate || "",
      color: car?.color || "#c6ff00",
      elapsedMs,
      liveFee: 0,
    };
  });
  const totalAllFees = liveLogs.reduce((sum, log) => sum + log.fee, 0);

  // ── Booking Confirm (with payment) ────────────────────────────────────────
  const handleConfirmBooking = async ({ total, timeRange, duration, name, vehicleNumber, paymentMethod }) => {
    const fieldIndex = activeLevel === 1 ? LEVEL_SLOTS[1].findIndex((s) => s.id === selectedSlot) : 0;
    const expectedEnd = new Date(Date.now() + duration * 60 * 60 * 1000).toISOString();

    try {
      if (paymentMethod === "wallet") {
        await deductWallet(total, null, `Booking payment · ${selectedSlot}`);
      }
      try {
        await addBooking({
          slotId: selectedSlot, fieldIndex, level: activeLevel,
          name, vehicleNumber, times: [], timeRange,
          duration, total, paymentMethod, amountPaid: total, expectedEnd,
        });
      } catch (bookingErr) {
        if (paymentMethod === "wallet") {
          await processRefund(total, null, `Booking failed refund · ${selectedSlot}`);
        }
        throw bookingErr;
      }
      setModalOpen(false);
      setLastBookingData({
        bookingName: name, vehicleNumber, slotId: selectedSlot, level: activeLevel,
        timeRange, total,
        date: new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
      });
      setTicketModalOpen(true);
    } catch (err) {
      error("Booking Failed", err.message);
    }
  };

  // ── Complete Booking (Exit & Pay) ────────────────────────────────────────
  const handleCompleteBooking = async (bookingId) => {
    const booking = bookings.find((b) => b.id === bookingId);
    if (!booking) return;
    const { extraMinutes, extraCharge } = calculateOvertime(booking.expectedEnd);
    const earlyRefund = extraCharge === 0 ? calculateEarlyExitRefund(booking.expectedEnd) : 0;
    try {
      if (extraCharge > 0) {
        try { await deductWallet(extraCharge, bookingId, `Overtime ${extraMinutes}min · ${booking.slotId}`); }
        catch { info("Overtime via UPI", `Processing ₹${extraCharge.toFixed(2)} overtime payment…`); }
        await completeBooking(bookingId, extraCharge);
        success("Parking Completed", `Overtime: ${extraMinutes}min · ₹${extraCharge.toFixed(2)} charged.`);
      } else {
        if (earlyRefund > 0) {
          await processRefund(earlyRefund, bookingId, `Early exit refund · ${booking.slotId}`);
          success("Parking Completed", `Early exit! ₹${earlyRefund.toFixed(2)} refunded to wallet.`);
        } else {
          success("Parking Completed", `Spot ${booking.slotId} is now free.`);
        }
        await completeBooking(bookingId, 0);
      }
    } catch (err) { error("Completion Failed", err.message); }
  };

  const handleCloseTicket = () => {
    setTicketModalOpen(false);
    success(`Slot Reserved! 🟡`, `Waiting for ${lastBookingData?.vehicleNumber} at ${lastBookingData?.slotId}.`);
    setSelectedSlot(null);
    setSelectedRange({ startTime: null, endTime: null });
  };

  const hasReserved = reservedBookings.some((b) => b.userId === session?.user?.id);

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen w-screen bg-[#0a0a0a] overflow-hidden relative selection:bg-[#c6ff00] selection:text-black font-['Inter']">
      {/* Background grid */}
      <div className="absolute inset-0 z-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_60%_60%_at_50%_50%,#000_60%,transparent_100%)] pointer-events-none opacity-50" />
      <div className="absolute top-0 right-[-100px] w-[500px] h-[500px] bg-[#c6ff00] rounded-full blur-[200px] opacity-[0.03] pointer-events-none mix-blend-screen" />

      <Sidebar
        onBookingsClick={() => setBookingsOpen(!bookingsOpen)}
        bookings={bookings}
        onLogout={onLogout}
        walletBalance={walletBalance}
        onWalletClick={() => setWalletOpen(!walletOpen)}
        session={session}
        onAdminClick={onOpenAdmin}
      />

      {/* ── Main layout ── */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden min-w-0">

        {/* ── LEFT PANEL ── */}
        <main className="flex flex-col w-full lg:flex-1 lg:max-w-[650px] lg:min-w-[450px] flex-shrink-0 lg:overflow-y-auto p-4 sm:p-6 lg:p-8 gap-5"
          style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}>

          {/* Header */}
          <header className="flex flex-wrap items-center justify-between flex-shrink-0 gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-base sm:text-lg font-bold text-white tracking-tight">SmartParking</h1>
                <LiveBadge />
              </div>
              <p className="text-[10px] sm:text-xs text-gray-600 mt-0.5">Downtown District · Block B-7</p>
            </div>
            <div className="flex items-center gap-2">
              <LiveClock />
              <NotificationBell
                count={notifCount}
                permissionStatus={permissionStatus}
                onRequest={async () => {
                  const ok = await requestAndSetup();
                  if (ok) {
                    success("🔔 Notifications Enabled!", "You'll get push alerts for parking events.");
                    setNotifCount(0);
                  } else {
                    info("Notifications", "Please allow notifications in browser settings.");
                  }
                }}
              />
              <StatChip label="Free" value={availableCount} color="text-[#c6ff00]" bg="bg-[#c6ff00]/5" />
              <StatChip label="Taken" value={occupiedCount} color="text-red-400" bg="bg-red-500/5" />
            </div>
          </header>

          {/* Level Tabs */}
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {[1, 2, 3, 4].map((lvl) => (
              <button
                key={lvl}
                onClick={() => setActiveLevel(lvl)}
                className={`flex flex-col items-center px-3 py-1.5 rounded-xl text-xs font-bold border transition-all duration-200 ${activeLevel === lvl
                    ? "bg-[#c6ff00] text-[#0f0f0f] border-[#c6ff00] shadow-[0_0_14px_rgba(198,255,0,0.35)]"
                    : "bg-[#161616] text-gray-500 border-white/[0.08] hover:border-[#c6ff00]/40 hover:text-[#c6ff00]"
                  }`}
              >
                <span>Level {lvl}</span>
                <span className={`text-[8px] font-semibold mt-0.5 ${activeLevel === lvl ? "text-[#0f0f0f]/70" : "text-gray-600"}`}>
                  {freeByLevel[lvl]} free
                </span>
              </button>
            ))}
            <div className="ml-auto flex items-center gap-3 text-[10px] text-gray-600">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#c6ff00]" />Free</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" />Taken</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-yellow-500" />Booked</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-400" />Verifying</span>
            </div>
          </div>

          {/* 4-Car Auto-Parking Selector (Kiểu A) */}
          <div className="flex items-center justify-between flex-shrink-0 gap-2">
            <div>
              <h2 className="text-sm font-bold text-white tracking-wide">Chọn xe vào bãi (Tự động tìm ô trống)</h2>
              <p className="text-xs text-gray-300 mt-0.5">
                Bấm chọn xe để tự chạy vào ô trống đầu tiên theo cảm biến · Bấm lần nữa để cho xe ra
              </p>
            </div>
            <span className="text-xs text-[#c6ff00] font-bold bg-[#c6ff00]/15 border border-[#c6ff00]/30 px-3 py-1 rounded-full flex-shrink-0">
              {Object.keys(parkedCars).length}/4 đang đỗ
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-shrink-0">
            {DEMO_CARS.map((car) => {
              const parked = parkedCars[car.id];
              const elapsedMs = parked ? Math.max(0, nowTick - parked.entryTime) : 0;
              const isParked = !!parked;

              return (
                <div
                  key={car.id}
                  onClick={() => handleCarEnter(car)}
                  className={`relative flex flex-col justify-between rounded-2xl p-3 border transition-all duration-200 cursor-pointer select-none ${
                    isParked
                      ? "bg-[#171717] shadow-lg"
                      : "bg-[#141414] border-white/[0.1] hover:border-white/30 hover:bg-[#1a1a1a]"
                  }`}
                  style={isParked ? { borderColor: car.color, boxShadow: `0 0 18px ${car.color}25` } : undefined}
                >
                  {/* Top row: Car name + status dot */}
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sm font-black" style={{ color: car.color }}>
                      {car.name}
                    </span>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                        isParked
                          ? "bg-red-500/20 text-red-300 border border-red-500/35"
                          : "bg-[#c6ff00]/15 text-[#c6ff00] border border-[#c6ff00]/30"
                      }`}
                    >
                      {isParked ? parked.slotId : "Sẵn sàng"}
                    </span>
                  </div>

                  {/* Car icon */}
                  <div className="flex flex-col items-center my-2.5">
                    <svg viewBox="0 0 40 64" className="w-8 h-12 drop-shadow-md">
                      <rect x="6" y="6" width="28" height="52" rx="9" fill={car.color} fillOpacity={isParked ? "0.95" : "0.75"} />
                      <rect x="10" y="13" width="20" height="13" rx="3" fill="rgba(0,0,0,0.55)" />
                      <rect x="10" y="38" width="20" height="10" rx="3" fill="rgba(0,0,0,0.45)" />
                      <rect x="2" y="12" width="4" height="12" rx="2" fill={car.color} opacity="0.6" />
                      <rect x="2" y="40" width="4" height="12" rx="2" fill={car.color} opacity="0.6" />
                      <rect x="34" y="12" width="4" height="12" rx="2" fill={car.color} opacity="0.6" />
                      <rect x="34" y="40" width="4" height="12" rx="2" fill={car.color} opacity="0.6" />
                    </svg>
                    <span className="text-xs font-extrabold text-white mt-1 tracking-wide">{car.plate}</span>
                    <span className="text-[11px] text-gray-300">{car.model}</span>
                  </div>

                  {/* Live timer info if parked */}
                  {isParked ? (
                    <div className="flex flex-col gap-1 bg-black/60 rounded-xl p-2 mb-2 border border-white/10 text-[11px]">
                      <div className="flex justify-between text-gray-300">
                        <span>Vào:</span>
                        <span className="font-mono text-white font-bold">{formatClockTime(parked.entryTime)}</span>
                      </div>
                      <div className="flex justify-between text-gray-300">
                        <span>Đã đỗ:</span>
                        <span className="font-mono font-bold" style={{ color: car.color }}>{formatElapsed(elapsedMs)}</span>
                      </div>
                      <div className="flex justify-between text-gray-300">
                        <span>Phí khi ra:</span>
                        <span className="font-bold text-white">{formatVnd(FIXED_PARKING_FEE)}</span>
                      </div>
                    </div>
                  ) : null}

                  {/* Action button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCarEnter(car);
                    }}
                    className={`w-full py-2 rounded-xl text-xs font-bold transition-all active:scale-95 ${
                      isParked
                        ? "bg-red-500/20 text-red-300 border border-red-500/35 hover:bg-red-500/30"
                        : "bg-white/10 text-white border border-white/15 hover:bg-[#c6ff00] hover:text-black hover:border-[#c6ff00]"
                    }`}
                  >
                    {isParked ? "Cho xe ra" : "Vào ô trống"}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Divider */}
          <div className="h-px bg-white/10 flex-shrink-0" />

          {/* Biển số xe · Giờ vào · Giờ ra của từng xe (thay Pick a timeslot) */}
          <div className="flex-shrink-0 bg-[#141414] border border-white/[0.1] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-bold text-white tracking-wide">
                  Biển số xe · Giờ vào · Giờ ra
                </h3>
                <p className="text-xs text-gray-300 mt-0.5">
                  Tự động ghi nhận thời gian thực khi xe vào và rời bãi
                </p>
              </div>
              <span className="text-xs text-gray-200 bg-white/10 border border-white/15 px-3 py-1 rounded-lg font-bold">
                {activeParkedList.length} đang đỗ · {liveLogs.length} đã ra
              </span>
            </div>

            {activeParkedList.length === 0 && liveLogs.length === 0 ? (
              <div className="text-center py-6 text-xs text-gray-300 bg-black/35 rounded-xl border border-dashed border-white/15">
                Chưa có xe nào vào bãi. Hãy bấm chọn một xe phía trên để vào ô trống.
              </div>
            ) : (
              <div className="flex flex-col gap-2 max-h-[220px] overflow-y-auto" style={{ scrollbarWidth: "none" }}>
                {/* Header row */}
                <div className="grid grid-cols-12 gap-2 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-gray-300">
                  <span className="col-span-4">Biển số xe</span>
                  <span className="col-span-2 text-center">Ô đỗ</span>
                  <span className="col-span-2 text-center">Giờ vào</span>
                  <span className="col-span-2 text-center">Giờ ra</span>
                  <span className="col-span-2 text-right">Trạng thái</span>
                </div>

                {/* Currently parked cars */}
                {activeParkedList.map((item) => (
                  <div
                    key={`active-${item.carId}`}
                    className="grid grid-cols-12 gap-2 items-center bg-black/50 rounded-xl px-3 py-2.5 border border-white/10 text-xs"
                  >
                    <div className="col-span-4 flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: item.color }} />
                      <div className="flex flex-col min-w-0">
                        <span className="font-extrabold text-white truncate">{item.plate}</span>
                        <span className="text-[11px] text-gray-300">{item.carName} · {formatElapsed(item.elapsedMs)}</span>
                      </div>
                    </div>
                    <span className="col-span-2 text-center font-extrabold text-[#c6ff00]">{item.slotId}</span>
                    <span className="col-span-2 text-center font-mono font-semibold text-white">{formatClockTime(item.entryTime)}</span>
                    <span className="col-span-2 text-center font-mono text-gray-300">--:--:--</span>
                    <div className="col-span-2 flex justify-end">
                      <span className="px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[11px] font-bold">
                        Đang đỗ
                      </span>
                    </div>
                  </div>
                ))}

                {/* Exited cars */}
                {liveLogs.map((log) => (
                  <div
                    key={log.id}
                    className="grid grid-cols-12 gap-2 items-center bg-white/[0.04] rounded-xl px-3 py-2.5 border border-white/[0.08] text-xs"
                  >
                    <div className="col-span-4 flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: log.color }} />
                      <div className="flex flex-col min-w-0">
                        <span className="font-extrabold text-white truncate">{log.plate}</span>
                        <span className="text-[11px] text-gray-300">{log.carName} · {formatElapsed(log.durationMs)}</span>
                      </div>
                    </div>
                    <span className="col-span-2 text-center font-bold text-gray-200">{log.slotId}</span>
                    <span className="col-span-2 text-center font-mono font-semibold text-gray-100">{formatClockTime(log.entryTime)}</span>
                    <span className="col-span-2 text-center font-mono font-bold text-[#c6ff00]">{formatClockTime(log.exitTime)}</span>
                    <div className="col-span-2 flex justify-end">
                      <span className="px-2.5 py-1 rounded-md bg-[#c6ff00]/20 text-[#d8ff4d] border border-[#c6ff00]/40 text-[11px] font-bold">
                        Đã ra
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1" />

          {/* Box dưới: Tính tiền & Trạng thái từng xe (khớp 1-1 số dòng với box trên) */}
          <div className="flex-shrink-0 bg-[#161616] border border-white/[0.1] rounded-2xl p-4 relative overflow-hidden">
            {liveLogs.length > 0 && (
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#c6ff00]/5 to-transparent animate-[sweep_3s_ease-in-out_infinite] pointer-events-none" />
            )}

            <div className="flex items-center justify-between mb-3 relative z-10">
              <div>
                <h3 className="text-sm font-bold text-white tracking-wide">
                  Tính tiền từng xe
                </h3>
                <p className="text-xs text-gray-300 mt-0.5">
                  Hiển thị đồng bộ theo danh sách xe vào / ra phía trên
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-200 font-semibold">Tổng cộng:</span>
                <AnimatedPrice value={totalAllFees} />
              </div>
            </div>

            {activeParkedList.length === 0 && liveLogs.length === 0 ? (
              <div className="flex items-center justify-between bg-black/35 rounded-xl px-3.5 py-3 border border-dashed border-white/15 relative z-10 text-xs text-gray-300">
                <span>Chưa có xe tính tiền</span>
                <span className="px-3 py-1 rounded-lg bg-[#222] text-gray-200 border border-white/10 text-xs font-bold">
                  Chờ xe vào
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-2 max-h-[220px] overflow-y-auto relative z-10" style={{ scrollbarWidth: "none" }}>
                <div className="grid grid-cols-12 gap-2 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-gray-300">
                  <span className="col-span-4">Biển số xe</span>
                  <span className="col-span-4 text-center">Giờ vào → Ra</span>
                  <span className="col-span-2 text-right">Tiền</span>
                  <span className="col-span-2 text-right">Trạng thái</span>
                </div>

                {/* Currently parked cars in billing box */}
                {activeParkedList.map((item) => (
                  <div
                    key={`bill-active-${item.carId}`}
                    className="grid grid-cols-12 gap-2 items-center bg-black/50 rounded-xl px-3 py-2.5 border border-white/10 text-xs"
                  >
                    <div className="col-span-4 flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: item.color }} />
                      <div className="flex flex-col min-w-0">
                        <span className="font-extrabold text-white truncate">{item.plate}</span>
                        <span className="text-[11px] text-gray-300">{item.carName} · {item.slotId}</span>
                      </div>
                    </div>
                    <div className="col-span-4 text-center font-mono text-[11px] text-gray-100">
                      <span>{formatClockTime(item.entryTime)}</span>
                      <span className="text-amber-300 font-semibold"> → Đang đỗ</span>
                    </div>
                    <span className="col-span-2 text-right font-bold text-gray-300">
                      0 VNĐ
                    </span>
                    <div className="col-span-2 flex justify-end">
                      <span className="px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[11px] font-bold">
                        Đang đỗ
                      </span>
                    </div>
                  </div>
                ))}

                {/* Exited cars in billing box */}
                {liveLogs.map((log) => (
                  <div
                    key={`bill-exit-${log.id}`}
                    className="grid grid-cols-12 gap-2 items-center bg-white/[0.04] rounded-xl px-3 py-2.5 border border-white/[0.08] text-xs"
                  >
                    <div className="col-span-4 flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: log.color }} />
                      <div className="flex flex-col min-w-0">
                        <span className="font-extrabold text-white truncate">{log.plate}</span>
                        <span className="text-[11px] text-gray-300">{log.carName} · {log.slotId}</span>
                      </div>
                    </div>
                    <div className="col-span-4 text-center font-mono text-[11px] text-gray-100">
                      <span>{formatClockTime(log.entryTime)}</span>
                      <span className="text-[#c6ff00] font-bold"> → {formatClockTime(log.exitTime)}</span>
                    </div>
                    <span className="col-span-2 text-right font-extrabold text-[#c6ff00]">
                      {formatVnd(log.fee)}
                    </span>
                    <div className="col-span-2 flex justify-end">
                      <span className="px-2.5 py-1 rounded-md bg-[#c6ff00] text-[#0f0f0f] text-[11px] font-extrabold">
                        ✓ Hoàn thành
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>

        {/* ── RIGHT PANEL – Tesla Map ── */}
        <div className="w-full lg:flex-1 p-4 lg:pl-0 min-w-0 min-h-[450px] lg:min-h-0">
          <TeslaMapPanel
            slots={slots}
            allLevelsSlots={allLevelsSlots}
            selectedSlot={selectedSlot}
            activeLevel={activeLevel}
            occupiedCount={occupiedCount}
            availableCount={availableCount}
            navigatingCarColor={navigatingCarColor}
            onSlotClick={(slotId) => handleToggleSlotSensor(slotId, activeLevel)}
          />
        </div>
      </div>

      {/* ── Modals ── */}
      <BookingModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onConfirm={handleConfirmBooking}
        selectedSlot={selectedSlot}
        selectedRange={selectedRange}
        level={activeLevel}
        session={session}
        walletBalance={walletBalance}
      />
      <TicketModal
        isOpen={ticketModalOpen}
        onClose={handleCloseTicket}
        {...(lastBookingData || {})}
      />
      <BookingHistoryPanel
        isOpen={bookingsOpen}
        onClose={() => setBookingsOpen(false)}
        bookings={bookings}
        cancelBooking={cancelBooking}
        deleteBooking={deleteBooking}
        activateBooking={activateBooking}
        completeBooking={handleCompleteBooking}
        onOpenVerify={(b) => setVerifyModal({ bookingId: b.id, slotId: b.slotId, level: b.level, vehicleNumber: b.vehicleNumber, name: b.name })}
      />
      <WalletPanel
        isOpen={walletOpen}
        onClose={() => setWalletOpen(false)}
        walletBalance={walletBalance}
        transactions={transactions}
        addMoney={addMoney}
        withdrawMoney={withdrawMoney}
      />

      {/* ── Parking Verification Modal (Full-Screen Lockdown) ── */}
      <ParkingVerificationModal
        isOpen={!!verifyModal}
        booking={verifyModal}
        bookings={bookings}
        levelSlots={LEVEL_SLOTS}
        onConfirm={() => handleConfirmParking(verifyModal?.bookingId)}
        onRebook={async (newSlotId, newLevel) => {
          await reassignSlot(verifyModal?.bookingId, newSlotId, newLevel);
          success("Rebooked", `Transferred your session to ${newSlotId} safely.`);
          setVerifyModal(null);
        }}
        onAutoConfirm={handleAutoConfirmFromModal}
      />

      {/* Admin Panel is now a separate page, AdminOverridePanel removed from DOM */}

      {/* ── Toasts ── */}
      <Toast toasts={toasts} removeToast={removeToast} />
    </div>
  );
};

export default Dashboard;
