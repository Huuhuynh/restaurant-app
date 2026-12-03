"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import {
  Bell,
  BellRing,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  LayoutGrid,
  List,
  Megaphone,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import { StaffHeader } from "@/components/staff-header";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { createdSeconds, formatAge, normalizeTableKey, orderMatchesTable, timestampKey, todayKey } from "@/lib/format";
import {
  announceKitchenOrders,
  isKitchenAudioUnlocked,
  isSpeechSupported,
  stopKitchenSpeech,
  unlockKitchenAudio,
  warmUpSpeechVoices,
} from "@/lib/kitchen-alert";
import { advanceLabel, itemStatusLabel, orderStatusLabel } from "@/lib/labels";
import { advanceOrder, deriveOrderStatus, saveOrderState } from "@/lib/orders";
import type { Order, OrderItem, Product, Table } from "@/types";

type KitchenFilter = "open" | "pending" | "accepted" | "done_tables";
type DoneScope = "today" | "all";
type KitchenViewMode = "grid" | "list";

const openStatusSet = new Set<Order["status"]>(["pending", "confirmed", "preparing", "ready"]);
const SOUND_PREF_KEY = "himlam_kitchen_sound";
const VOICE_PREF_KEY = "himlam_kitchen_voice";

const prefListeners = new Set<() => void>();
const subscribeNoop = () => () => {};

function subscribePrefs(listener: () => void) {
  prefListeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    prefListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function readStoredBool(key: string, fallback = true) {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1";
  } catch {
    return fallback;
  }
}

function writeStoredBool(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Ignore storage quota or private mode errors
  }
  for (const listener of prefListeners) listener();
}

export function KitchenBoard() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [filter, setFilter] = useState<KitchenFilter>("open");
  const [viewMode, setViewMode] = useState<KitchenViewMode>("grid");
  const [doneScope, setDoneScope] = useState<DoneScope>("today");
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [now, setNow] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(() => isKitchenAudioUnlocked());
  const [recentAlert, setRecentAlert] = useState<{ title: string; detail: string } | null>(null);
  const [highlightedOrderIds, setHighlightedOrderIds] = useState<Set<string>>(() => new Set());

  const soundEnabled = useSyncExternalStore(
    subscribePrefs,
    () => readStoredBool(SOUND_PREF_KEY, true),
    () => true,
  );
  const voiceEnabled = useSyncExternalStore(
    subscribePrefs,
    () => readStoredBool(VOICE_PREF_KEY, true),
    () => true,
  );
  const speechSupported = useSyncExternalStore(subscribeNoop, isSpeechSupported, () => true);

  const tablesRef = useRef<Table[]>([]);
  const alertPrefsRef = useRef({ sound: true, voice: true });
  const ordersInitializedRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const alertBannerTimerRef = useRef<number | null>(null);
  const highlightTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    tablesRef.current = tables;
  }, [tables]);

  useEffect(() => {
    alertPrefsRef.current = { sound: soundEnabled, voice: voiceEnabled };
  }, [soundEnabled, voiceEnabled]);

  useEffect(() => {
    warmUpSpeechVoices();
    const highlightTimers = highlightTimersRef.current;
    return () => {
      stopKitchenSpeech();
      if (alertBannerTimerRef.current !== null) {
        window.clearTimeout(alertBannerTimerRef.current);
      }
      for (const timer of highlightTimers.values()) {
        window.clearTimeout(timer);
      }
      highlightTimers.clear();
    };
  }, []);

  useEffect(() => {
    if ((!soundEnabled && !voiceEnabled) || audioUnlocked) return;
    const handleUnlock = async () => {
      const unlocked = await unlockKitchenAudio();
      if (unlocked) setAudioUnlocked(true);
    };
    window.addEventListener("pointerdown", handleUnlock, { passive: true });
    window.addEventListener("keydown", handleUnlock);
    return () => {
      window.removeEventListener("pointerdown", handleUnlock);
      window.removeEventListener("keydown", handleUnlock);
    };
  }, [soundEnabled, voiceEnabled, audioUnlocked]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data);
        setError(null);

        if (!ordersInitializedRef.current) {
          ordersInitializedRef.current = true;
          seenOrderIdsRef.current = new Set(data.map((item) => item.id));
          return;
        }

        const newPendingOrders = data
          .filter((item) => !seenOrderIdsRef.current.has(item.id) && item.status === "pending")
          .sort((a, b) => createdSeconds(a.createdAt) - createdSeconds(b.createdAt));

        seenOrderIdsRef.current = new Set(data.map((item) => item.id));

        if (newPendingOrders.length === 0) return;

        const alertEntries = newPendingOrders.map((order) => {
          const matchedTable = tablesRef.current.find((table) => orderMatchesTable(order, table));
          return {
            tableNumber: order.tableNumber,
            tableName: matchedTable?.tableName,
          };
        });

        setHighlightedOrderIds((prev) => {
          const next = new Set(prev);
          for (const order of newPendingOrders) next.add(order.id);
          return next;
        });

        for (const order of newPendingOrders) {
          const existingTimer = highlightTimersRef.current.get(order.id);
          if (existingTimer !== undefined) window.clearTimeout(existingTimer);
          const timerId = window.setTimeout(() => {
            highlightTimersRef.current.delete(order.id);
            setHighlightedOrderIds((prev) => {
              if (!prev.has(order.id)) return prev;
              const next = new Set(prev);
              next.delete(order.id);
              return next;
            });
          }, 12000);
          highlightTimersRef.current.set(order.id, timerId);
        }

        const tableSummary = newPendingOrders
          .map((order) => {
            const matchedTable = tablesRef.current.find((table) => orderMatchesTable(order, table));
            const distinctName =
              matchedTable?.tableName &&
              normalizeTableKey(matchedTable.tableName) !== normalizeTableKey(order.tableNumber)
                ? ` (${matchedTable.tableName})`
                : "";
            return `Bàn ${order.tableNumber}${distinctName}`;
          })
          .join(", ");

        const totalNewItems = newPendingOrders.reduce(
          (sum, order) =>
            sum + order.items.filter((item) => item.status !== "cancelled").reduce((s, item) => s + item.quantity, 0),
          0,
        );

        setRecentAlert({
          title: newPendingOrders.length === 1 ? `Đơn mới: ${tableSummary}` : `${newPendingOrders.length} đơn mới: ${tableSummary}`,
          detail: `${newPendingOrders.map((order) => order.orderCode).join(", ")} · ${totalNewItems} món`,
        });

        if (alertBannerTimerRef.current !== null) {
          window.clearTimeout(alertBannerTimerRef.current);
        }
        alertBannerTimerRef.current = window.setTimeout(() => {
          alertBannerTimerRef.current = null;
          setRecentAlert(null);
        }, 10000);

        const prefs = alertPrefsRef.current;
        if (prefs.sound || prefs.voice) {
          void announceKitchenOrders(alertEntries, {
            sound: prefs.sound,
            voice: prefs.voice,
          }).then((result) => {
            if (prefs.sound) setAudioUnlocked(result.soundPlayed);
          });
        }
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product));
    });
    const unsubTables = onSnapshot(collection(db, "tables"), (snap) => {
      const data = snap.docs
        .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
        .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
      tablesRef.current = data;
      setTables(data);
    });
    return () => {
      unsubOrders();
      unsubProducts();
      unsubTables();
    };
  }, []);

  const productNameJaMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of products) {
      if (product.nameJa) map.set(product.id, product.nameJa);
    }
    return map;
  }, [products]);

  const refDayKey = useMemo(() => {
    const localToday = todayKey();
    if (orders.some((order) => timestampKey(order.createdAt ?? order.updatedAt) === localToday)) return localToday;
    const latest = [...orders].sort(
      (a, b) => createdSeconds(b.createdAt ?? b.updatedAt) - createdSeconds(a.createdAt ?? a.updatedAt),
    )[0];
    return latest ? timestampKey(latest.createdAt ?? latest.updatedAt) : localToday;
  }, [orders]);

  const openOrders = useMemo(
    () =>
      orders
        .filter((order) => openStatusSet.has(order.status))
        .sort((a, b) => createdSeconds(a.createdAt) - createdSeconds(b.createdAt)),
    [orders],
  );

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    for (const order of openOrders) {
      if (order.status === "pending") pending += 1;
      else accepted += 1;
    }
    return { open: openOrders.length, pending, accepted };
  }, [openOrders]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = counts.pending > 0 ? `🔔 (${counts.pending}) Đơn mới · Bếp` : "Bếp · Him Lam Restaurants";
    return () => {
      document.title = previousTitle;
    };
  }, [counts.pending]);

  const handleToggleSound = async () => {
    const next = !soundEnabled;
    writeStoredBool(SOUND_PREF_KEY, next);
    if (next) {
      const unlocked = await unlockKitchenAudio();
      setAudioUnlocked(unlocked);
    }
  };

  const handleToggleVoice = () => {
    const next = !voiceEnabled;
    writeStoredBool(VOICE_PREF_KEY, next);
    if (!next) stopKitchenSpeech();
  };

  const handleEnableAndTestAlert = async () => {
    const unlocked = await unlockKitchenAudio();
    setAudioUnlocked(unlocked);
    const sampleTable = tables.find((table) => table.isActive) ?? tables[0];
    const result = await announceKitchenOrders(
      [
        {
          tableNumber: sampleTable?.tableNumber ?? "1",
          tableName: sampleTable?.tableName,
        },
      ],
      {
        sound: true,
        voice: speechSupported,
        cancelPreviousSpeech: true,
      },
    );
    setAudioUnlocked(result.soundPlayed);
  };

  const visibleOpenOrders = useMemo(() => {
    if (filter === "open") return openOrders;
    if (filter === "done_tables") return [];
    if (filter === "accepted") {
      return openOrders.filter((order) => order.status !== "pending");
    }
    return openOrders.filter((order) => order.status === filter);
  }, [filter, openOrders]);

  const completedStats = useMemo(() => {
    const completedOrders = orders
      .filter((order) => {
        if (order.status !== "completed") return false;
        if (doneScope === "all") return true;
        return timestampKey(order.updatedAt ?? order.createdAt) === refDayKey;
      })
      .sort((a, b) => createdSeconds(b.updatedAt ?? b.createdAt) - createdSeconds(a.updatedAt ?? a.createdAt));

    const byTable = new Map<
      string,
      {
        tableNumber: string;
        orderCount: number;
        totalDishes: number;
        dishes: Map<string, number>;
        lastDoneAt: Order["updatedAt"] | Order["createdAt"];
        orderCodes: string[];
      }
    >();

    let totalDishes = 0;

    for (const order of completedOrders) {
      const tableKey = order.tableNumber || "Không rõ";
      const current = byTable.get(tableKey) ?? {
        tableNumber: tableKey,
        orderCount: 0,
        totalDishes: 0,
        dishes: new Map<string, number>(),
        lastDoneAt: order.updatedAt ?? order.createdAt,
        orderCodes: [],
      };
      current.orderCount += 1;
      current.orderCodes.push(order.orderCode);
      for (const item of order.items) {
        if (item.status === "cancelled") continue;
        current.totalDishes += item.quantity;
        totalDishes += item.quantity;
        current.dishes.set(item.productName, (current.dishes.get(item.productName) ?? 0) + item.quantity);
      }
      byTable.set(tableKey, current);
    }

    const tables = [...byTable.values()]
      .map((entry) => ({
        ...entry,
        dishList: [...entry.dishes.entries()].sort((a, b) => b[1] - a[1]),
      }))
      .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));

    return {
      orderCount: completedOrders.length,
      tableCount: tables.length,
      totalDishes,
      tables,
    };
  }, [doneScope, orders, refDayKey]);

  const run = async (order: Order, items: OrderItem[], status = deriveOrderStatus(items, order.status)) => {
    setBusyId(order.id);
    try {
      ensureFirebase();
      await saveOrderState(order.id, status, items);
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  const cancelDish = (order: Order, index: number) => {
    const target = order.items[index];
    if (!target || target.status === "cancelled" || target.status === "served") return;
    if (!window.confirm(`Hủy món "${target.productName}" (hết nguyên liệu) của Bàn ${order.tableNumber}?`)) return;
    const items = order.items.map((current, itemIndex) =>
      itemIndex === index ? { ...current, status: "cancelled" as const } : current,
    );
    void run(order, items);
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <StaffHeader
        subtitle={`Bếp · ${counts.open} đơn đang xử lý · ${completedStats.orderCount} đơn đã xong (${completedStats.tableCount} bàn)`}
        title="Him Lam Restaurants - ベトナム料理"
        tone="light"
      />

      <main className="mx-auto max-w-6xl space-y-5 p-4">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        {/* Kitchen Sound & Voice Alert Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-100 bg-white px-3.5 py-2.5 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                soundEnabled
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
                  : "bg-gray-100 text-gray-500 hover:bg-gray-200"
              }`}
              type="button"
              onClick={() => void handleToggleSound()}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span>Chuông ting ting: {soundEnabled ? "Bật" : "Tắt"}</span>
            </button>

            <button
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                voiceEnabled && speechSupported
                  ? "bg-sky-50 text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
                  : "bg-gray-100 text-gray-500 hover:bg-gray-200"
              }`}
              disabled={!speechSupported}
              title={speechSupported ? "Bật hoặc tắt đọc tên bàn khi có đơn mới" : "Trình duyệt không hỗ trợ đọc giọng nói"}
              type="button"
              onClick={handleToggleVoice}
            >
              <Megaphone className="h-3.5 w-3.5" />
              <span>
                Đọc tên bàn: {!speechSupported ? "Không hỗ trợ" : voiceEnabled ? "Bật" : "Tắt"}
              </span>
            </button>

            {soundEnabled && !audioUnlocked && (
              <button
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 transition hover:bg-amber-100"
                type="button"
                onClick={() => void handleEnableAndTestAlert()}
              >
                <BellRing className="h-3.5 w-3.5 animate-bounce text-amber-600" />
                <span>Bấm vào đây để kích hoạt âm thanh</span>
              </button>
            )}
          </div>

          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-200"
            type="button"
            onClick={() => void handleEnableAndTestAlert()}
          >
            <BellRing className="h-3.5 w-3.5 text-amber-500" />
            <span>Thử chuông</span>
          </button>
        </div>

        {/* Live Incoming Order Toast Banner */}
        {recentAlert && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-gray-900">
                <BellRing className="h-5 w-5 animate-bounce" />
              </span>
              <div>
                <p className="text-sm font-bold text-amber-900">{recentAlert.title}</p>
                <p className="text-xs text-amber-800/90">{recentAlert.detail}</p>
              </div>
            </div>
            <button
              aria-label="Đóng thông báo"
              className="rounded-lg p-1.5 text-amber-700 transition hover:bg-amber-200/60"
              type="button"
              onClick={() => setRecentAlert(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Quick Status Filter & View Mode Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-100 bg-white p-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <FilterPill
              active={filter === "open"}
              colorClass="bg-blue-600 text-white shadow-sm"
              count={counts.open}
              icon={<ChefHat className="h-4 w-4" />}
              label="Đang xử lý"
              onClick={() => setFilter("open")}
            />
            <FilterPill
              active={filter === "pending"}
              colorClass="bg-amber-400 text-gray-950 shadow-sm"
              count={counts.pending}
              icon={<Bell className="h-4 w-4" />}
              label="Chờ nhận"
              pulse={counts.pending > 0}
              onClick={() => setFilter("pending")}
            />
            <FilterPill
              active={filter === "accepted"}
              colorClass="bg-orange-500 text-white shadow-sm"
              count={counts.accepted}
              icon={<Flame className="h-4 w-4" />}
              label="Đã nhận"
              onClick={() => setFilter("accepted")}
            />
            <FilterPill
              active={filter === "done_tables"}
              colorClass="bg-violet-600 text-white shadow-sm"
              count={completedStats.tableCount}
              icon={<CheckCircle2 className="h-4 w-4" />}
              label="Đã làm theo bàn"
              onClick={() => setFilter("done_tables")}
            />
          </div>

          <div className="flex shrink-0 rounded-xl bg-gray-100 p-1 text-xs font-semibold">
            <button
              className={
                viewMode === "grid"
                  ? "inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-blue-600 shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setViewMode("grid")}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Thẻ
            </button>
            <button
              className={
                viewMode === "list"
                  ? "inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-blue-600 shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setViewMode("list")}
            >
              <List className="h-3.5 w-3.5" />
              Danh sách
            </button>
          </div>
        </div>

        {/* Active Orders Grid or Table */}
        {filter !== "done_tables" && (
          <section>
            {viewMode === "list" && visibleOpenOrders.length > 0 ? (
              <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                    <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-4 py-3">Bàn / Mã đơn</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th className="px-4 py-3">Thời gian</th>
                        <th className="px-4 py-3">Món ăn (bấm để đổi trạng thái)</th>
                        <th className="px-4 py-3">Tiến độ</th>
                        <th className="px-4 py-3 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {visibleOpenOrders.map((order) => {
                        const next = advanceOrder(order);
                        const theme = orderTheme(order.status);
                        const activeItems = order.items.filter((item) => item.status !== "cancelled");
                        const doneItems = activeItems.filter(
                          (item) => item.status === "ready" || item.status === "served",
                        ).length;
                        const progressPct = activeItems.length > 0 ? Math.round((doneItems / activeItems.length) * 100) : 0;
                        const ageMins = ageMinutes(order.createdAt, now);
                        const isUrgent = ageMins >= 15 && order.status !== "ready";
                        const isNewAlert = highlightedOrderIds.has(order.id);
                        const matchedTable = tables.find((table) => orderMatchesTable(order, table));
                        const distinctTableName =
                          matchedTable?.tableName &&
                          normalizeTableKey(matchedTable.tableName) !== normalizeTableKey(order.tableNumber)
                            ? matchedTable.tableName
                            : null;

                        return (
                          <tr
                            className={`transition hover:bg-gray-50/80 ${isNewAlert ? "bg-amber-50/70" : ""}`}
                            key={order.id}
                          >
                            <td className={`border-l-4 px-4 py-3 align-top ${theme.leftBorder}`}>
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-gray-900">Bàn {order.tableNumber}</span>
                                {isNewAlert && (
                                  <span className="animate-pulse rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-gray-950">
                                    MỚI
                                  </span>
                                )}
                              </div>
                              {distinctTableName && <div className="text-xs text-gray-500">{distinctTableName}</div>}
                              <div className="mt-0.5 text-[11px] text-gray-400">{order.orderCode}</div>
                            </td>

                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <span className={`inline-block rounded-lg px-2.5 py-1 text-xs font-bold ${theme.badge}`}>
                                {orderStatusLabel[order.status]}
                              </span>
                            </td>

                            <td className="px-4 py-3 align-top whitespace-nowrap text-xs">
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  isUrgent ? "font-bold text-red-600" : "text-gray-600"
                                }`}
                              >
                                <Clock className="h-3.5 w-3.5" />
                                {formatAge(order.createdAt, now) || "Vừa xong"}
                              </span>
                            </td>

                            <td className="px-4 py-3 align-top">
                              {order.note && (
                                <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
                                  Ghi chú: {order.note}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-1.5">
                                {order.items.map((item, index) => {
                                  const itemStyle = itemTheme(item.status);
                                  const canToggle =
                                    busyId !== order.id && item.status !== "cancelled" && item.status !== "served";
                                  const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                                  return (
                                    <div
                                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${itemStyle.row}`}
                                      key={`${item.productId}-${index}`}
                                    >
                                      <button
                                        className="inline-flex items-center gap-1.5 text-left transition hover:opacity-80 disabled:cursor-default disabled:opacity-75"
                                        disabled={!canToggle}
                                        title="Bấm để chuyển trạng thái món"
                                        type="button"
                                        onClick={() => {
                                          const items = order.items.map((current, itemIndex) =>
                                            itemIndex === index
                                              ? { ...current, status: nextItemStatus(current.status) }
                                              : current,
                                          );
                                          void run(order, items);
                                        }}
                                      >
                                        <span>
                                          <span className={`font-semibold ${itemStyle.text}`}>
                                            <strong className="mr-1">{item.quantity}×</strong>
                                            {item.productName}
                                          </span>
                                          {nameJa && <span className="ml-1 text-[11px] text-amber-800/90">({nameJa})</span>}
                                          {item.note && (
                                            <span className="block text-[11px] text-amber-700">* {item.note}</span>
                                          )}
                                        </span>
                                        <span
                                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${itemStyle.badge}`}
                                        >
                                          {itemStatusLabel[item.status]}
                                        </span>
                                      </button>
                                      {canToggle && (
                                        <button
                                          aria-label={`Hủy món ${item.productName}`}
                                          className="ml-0.5 inline-flex items-center gap-0.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700 transition hover:bg-red-200"
                                          title="Hủy món này (hết nguyên liệu)"
                                          type="button"
                                          onClick={() => cancelDish(order, index)}
                                        >
                                          <X className="h-3 w-3" />
                                          Hủy
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </td>

                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="text-xs font-semibold text-gray-700">
                                {doneItems}/{activeItems.length} món
                              </div>
                              <div className="mt-1.5 h-1.5 w-20 overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className={`h-full transition-all ${theme.bar}`}
                                  style={{ width: `${progressPct}%` }}
                                />
                              </div>
                            </td>

                            <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {next && (
                                  <button
                                    className={`rounded-xl px-3 py-1.5 text-xs font-bold shadow-sm transition hover:brightness-105 disabled:opacity-60 ${theme.actionBtn}`}
                                    disabled={busyId === order.id}
                                    type="button"
                                    onClick={() => void run(order, next.items, next.status)}
                                  >
                                    {advanceLabel[order.status]}
                                  </button>
                                )}
                                <button
                                  aria-label="Hủy đơn"
                                  className="inline-flex items-center justify-center rounded-xl border border-red-200 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-60"
                                  disabled={busyId === order.id}
                                  title="Hủy đơn"
                                  type="button"
                                  onClick={() => {
                                    if (!window.confirm(`Hủy đơn ${order.orderCode} của Bàn ${order.tableNumber}?`)) return;
                                    void run(
                                      order,
                                      order.items.map((item) => ({ ...item, status: "cancelled" })),
                                      "cancelled",
                                    );
                                  }}
                                >
                                  <XCircle className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {visibleOpenOrders.map((order) => {
                  const next = advanceOrder(order);
                  const theme = orderTheme(order.status);
                  const activeItems = order.items.filter((item) => item.status !== "cancelled");
                  const doneItems = activeItems.filter((item) => item.status === "ready" || item.status === "served").length;
                  const progressPct = activeItems.length > 0 ? Math.round((doneItems / activeItems.length) * 100) : 0;
                  const ageMins = ageMinutes(order.createdAt, now);
                  const isUrgent = ageMins >= 15 && order.status !== "ready";
                  const isNewAlert = highlightedOrderIds.has(order.id);
                  const matchedTable = tables.find((table) => orderMatchesTable(order, table));
                  const distinctTableName =
                    matchedTable?.tableName &&
                    normalizeTableKey(matchedTable.tableName) !== normalizeTableKey(order.tableNumber)
                      ? matchedTable.tableName
                      : null;

                return (
                  <article
                    className={`flex flex-col overflow-hidden rounded-2xl border-2 bg-white shadow-sm transition hover:shadow-md ${theme.cardBorder} ${
                      isNewAlert ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-gray-50" : ""
                    }`}
                    key={order.id}
                  >
                    {/* Colored Card Header */}
                    <div className={`flex items-start justify-between gap-3 px-4 py-3 ${theme.headerBg}`}>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-bold text-gray-900">Bàn {order.tableNumber}</h2>
                          {distinctTableName && (
                            <span className="text-xs font-medium text-gray-600">{distinctTableName}</span>
                          )}
                          {isNewAlert && (
                            <span className="animate-pulse rounded-md bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-gray-950">
                              MỚI
                            </span>
                          )}
                          <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 ring-1 ring-gray-200/80">
                            {order.orderCode}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 ${
                              isUrgent ? "font-bold text-red-600" : "text-gray-600"
                            }`}
                          >
                            <Clock className="h-3.5 w-3.5" />
                            {formatAge(order.createdAt, now) || "Vừa xong"}
                          </span>
                          <span className="text-gray-300">·</span>
                          <span className="font-medium text-gray-600">
                            {doneItems}/{activeItems.length} món xong
                          </span>
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold ${theme.badge}`}>
                        {orderStatusLabel[order.status]}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="h-1.5 w-full bg-gray-100">
                      <div className={`h-full transition-all ${theme.bar}`} style={{ width: `${progressPct}%` }} />
                    </div>

                    <div className="flex flex-1 flex-col p-4">
                      {order.note && (
                        <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                          Ghi chú: {order.note}
                        </p>
                      )}

                      {/* Dish items - tap to advance or cancel single dish */}
                      <div className="flex-1 space-y-2">
                        {order.items.map((item, index) => {
                          const itemStyle = itemTheme(item.status);
                          const canToggle =
                            busyId !== order.id && item.status !== "cancelled" && item.status !== "served";
                          const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                          return (
                            <div
                              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm ${itemStyle.row}`}
                              key={`${item.productId}-${index}`}
                            >
                              <button
                                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left transition hover:opacity-80 disabled:cursor-default disabled:opacity-75"
                                disabled={!canToggle}
                                title="Bấm để chuyển trạng thái món"
                                type="button"
                                onClick={() => {
                                  const items = order.items.map((current, itemIndex) =>
                                    itemIndex === index ? { ...current, status: nextItemStatus(current.status) } : current,
                                  );
                                  void run(order, items);
                                }}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className={`font-semibold ${itemStyle.text}`}>
                                    <span className="mr-1.5 inline-block rounded bg-white px-1.5 py-0.5 text-xs font-bold text-gray-800 ring-1 ring-gray-200">
                                      {item.quantity}×
                                    </span>
                                    {item.productName}
                                  </span>
                                  {nameJa && <span className="mt-0.5 block text-sm font-medium text-amber-800/90">{nameJa}</span>}
                                  {item.note ? (
                                    <span className="mt-1 block text-xs text-amber-700">Ghi chú: {item.note}</span>
                                  ) : null}
                                </span>
                                <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${itemStyle.badge}`}>
                                  {itemStatusLabel[item.status]}
                                </span>
                              </button>
                              {canToggle && (
                                <button
                                  aria-label={`Hủy món ${item.productName}`}
                                  className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-600 transition hover:bg-red-100"
                                  title="Hủy món này (hết nguyên liệu)"
                                  type="button"
                                  onClick={() => cancelDish(order, index)}
                                >
                                  <X className="h-3.5 w-3.5" />
                                  <span>Hủy</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Action Buttons */}
                      <div className="mt-4 flex gap-2">
                        {next && (
                          <button
                            className={`flex-1 rounded-xl py-2.5 text-sm font-bold shadow-sm transition hover:brightness-105 disabled:opacity-60 ${theme.actionBtn}`}
                            disabled={busyId === order.id}
                            type="button"
                            onClick={() => void run(order, next.items, next.status)}
                          >
                            {advanceLabel[order.status]}
                          </button>
                        )}
                        <button
                          aria-label="Hủy đơn"
                          className="inline-flex items-center justify-center rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-600 transition hover:bg-red-100 disabled:opacity-60"
                          disabled={busyId === order.id}
                          title="Hủy đơn"
                          type="button"
                          onClick={() => {
                            if (!window.confirm(`Hủy đơn ${order.orderCode} của Bàn ${order.tableNumber}?`)) return;
                            void run(
                              order,
                              order.items.map((item) => ({ ...item, status: "cancelled" })),
                              "cancelled",
                            );
                          }}
                        >
                          <XCircle className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
              </div>
            )}

            {visibleOpenOrders.length === 0 && !error && (
              <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-16 text-center text-sm text-gray-500">
                Không có đơn nào ở trạng thái này.
              </div>
            )}
          </section>
        )}

        {/* Completed Statistics by Table */}
        {(filter === "done_tables" || filter === "open") && (
          <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                  <CheckCircle2 className="h-5 w-5 text-violet-600" />
                  Thống kê theo bàn đã làm xong
                </h2>
                <p className="mt-0.5 text-xs text-gray-500">
                  {completedStats.tableCount} bàn · {completedStats.orderCount} đơn hoàn tất · {completedStats.totalDishes} món đã làm
                </p>
              </div>
              <div className="flex gap-1.5 rounded-xl bg-gray-100 p-1 text-xs">
                <button
                  className={
                    doneScope === "today"
                      ? "rounded-lg bg-white px-3 py-1.5 font-semibold text-violet-700 shadow-sm"
                      : "rounded-lg px-3 py-1.5 font-medium text-gray-600 hover:text-gray-900"
                  }
                  type="button"
                  onClick={() => setDoneScope("today")}
                >
                  Hôm nay
                </button>
                <button
                  className={
                    doneScope === "all"
                      ? "rounded-lg bg-white px-3 py-1.5 font-semibold text-violet-700 shadow-sm"
                      : "rounded-lg px-3 py-1.5 font-medium text-gray-600 hover:text-gray-900"
                  }
                  type="button"
                  onClick={() => setDoneScope("all")}
                >
                  Tất cả
                </button>
              </div>
            </div>

            {completedStats.tables.length > 0 ? (
              viewMode === "list" ? (
                <div className="mt-4 overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                    <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-4 py-2.5">Bàn</th>
                        <th className="px-4 py-2.5">Số đơn</th>
                        <th className="px-4 py-2.5">Tổng món</th>
                        <th className="px-4 py-2.5">Chi tiết món đã làm</th>
                        <th className="px-4 py-2.5 text-right">Xong gần nhất</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {completedStats.tables.map((entry) => (
                        <tr className="hover:bg-gray-50/80" key={entry.tableNumber}>
                          <td className="px-4 py-2.5 font-bold text-gray-900 whitespace-nowrap">
                            Bàn {entry.tableNumber}
                          </td>
                          <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{entry.orderCount} đơn</td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                              {entry.totalDishes} món
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              {entry.dishList.map(([dishName, qty]) => (
                                <span
                                  className="rounded-lg bg-gray-50 px-2 py-0.5 text-xs text-gray-700 ring-1 ring-gray-200/80"
                                  key={dishName}
                                >
                                  <strong className="text-violet-700">{qty}×</strong> {dishName}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-gray-500 whitespace-nowrap">
                            {formatAge(entry.lastDoneAt, now) || "Vừa xong"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {completedStats.tables.map((entry) => (
                    <div
                      className="rounded-xl border border-violet-100 bg-violet-50/40 p-3.5"
                      key={entry.tableNumber}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-gray-900">Bàn {entry.tableNumber}</h3>
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          {entry.orderCount} đơn · {entry.totalDishes} món
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-gray-500">
                        Xong gần nhất: {formatAge(entry.lastDoneAt, now) || "Vừa xong"}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {entry.dishList.map(([dishName, qty]) => (
                          <span
                            className="rounded-lg bg-white px-2 py-1 text-xs text-gray-700 ring-1 ring-gray-200/80"
                            key={dishName}
                          >
                            <strong className="text-violet-700">{qty}×</strong> {dishName}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <p className="py-8 text-center text-sm text-gray-400">Chưa có bàn nào hoàn tất trong khoảng thời gian này.</p>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function FilterPill({
  label,
  count,
  active,
  colorClass,
  icon,
  pulse,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  colorClass: string;
  icon: React.ReactNode;
  pulse?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
        active ? colorClass : "bg-gray-100/80 text-gray-700 hover:bg-gray-200/70"
      }`}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      <span
        className={`relative inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold ${
          active ? "bg-black/15" : "bg-white text-gray-600"
        }`}
      >
        {pulse && !active && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 animate-ping rounded-full bg-amber-500" />
        )}
        {count}
      </span>
    </button>
  );
}

function nextItemStatus(status: OrderItem["status"]): OrderItem["status"] {
  if (status === "pending") return "preparing";
  if (status === "preparing" || status === "ready") return "served";
  return status;
}

function ageMinutes(value: { toDate?: () => Date; seconds?: number } | null | undefined, now: number) {
  let ms: number | null = null;
  if (value && typeof value.toDate === "function") ms = value.toDate().getTime();
  else if (value && typeof value.seconds === "number") ms = value.seconds * 1000;
  if (ms == null) return 0;
  return Math.max(0, Math.floor((now - ms) / 60000));
}

function orderTheme(status: Order["status"]) {
  if (status === "pending") {
    return {
      cardBorder: "border-amber-300",
      leftBorder: "border-l-amber-400",
      headerBg: "bg-amber-50",
      badge: "bg-amber-400 text-gray-950",
      bar: "bg-amber-400",
      actionBtn: "bg-blue-600 text-white",
    };
  }
  if (status === "confirmed" || status === "preparing") {
    return {
      cardBorder: "border-orange-300",
      leftBorder: "border-l-orange-500",
      headerBg: "bg-orange-50",
      badge: "bg-orange-500 text-white",
      bar: "bg-orange-500",
      actionBtn: "bg-emerald-600 text-white",
    };
  }
  return {
    cardBorder: "border-emerald-300",
    leftBorder: "border-l-emerald-500",
    headerBg: "bg-emerald-50",
    badge: "bg-emerald-600 text-white",
    bar: "bg-emerald-500",
    actionBtn: "bg-emerald-600 text-white",
  };
}

function itemTheme(status: OrderItem["status"]) {
  if (status === "pending") {
    return {
      row: "border-amber-200 bg-amber-50/50",
      text: "text-gray-900",
      badge: "bg-amber-100 text-amber-800",
    };
  }
  if (status === "preparing") {
    return {
      row: "border-orange-200 bg-orange-50/60",
      text: "text-gray-900",
      badge: "bg-orange-100 text-orange-800",
    };
  }
  if (status === "ready") {
    return {
      row: "border-emerald-200 bg-emerald-50/60",
      text: "text-emerald-950",
      badge: "bg-emerald-100 text-emerald-700",
    };
  }
  if (status === "served") {
    return {
      row: "border-gray-200 bg-gray-50",
      text: "text-gray-400 line-through",
      badge: "bg-emerald-50 text-emerald-600",
    };
  }
  return {
    row: "border-red-100 bg-red-50/40",
    text: "text-gray-400 line-through",
    badge: "bg-red-100 text-red-600",
  };
}
