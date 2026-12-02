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

type KitchenFilter = "open" | "pending" | "preparing" | "ready" | "done_tables";
type DoneScope = "today" | "all";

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
    let preparing = 0;
    let ready = 0;
    for (const order of openOrders) {
      if (order.status === "pending") pending += 1;
      else if (order.status === "confirmed" || order.status === "preparing") preparing += 1;
      else if (order.status === "ready") ready += 1;
    }
    return { open: openOrders.length, pending, preparing, ready };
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
    if (filter === "preparing") {
      return openOrders.filter((order) => order.status === "preparing" || order.status === "confirmed");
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

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <StaffHeader
        subtitle={`Bếp · ${counts.open} đơn đang xử lý · ${completedStats.orderCount} đơn đã xong (${completedStats.tableCount} bàn)`}
        title="Him Lam Restaurants - ベトナム料理"
        tone="dark"
      />

      <main className="mx-auto max-w-6xl space-y-5 p-4">
        {error && <p className="rounded-xl bg-red-500/20 px-4 py-3 text-sm text-red-200">{error}</p>}

        {/* Kitchen Sound & Voice Alert Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-800 bg-gray-900/90 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                soundEnabled
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30"
                  : "bg-gray-800 text-gray-400 hover:bg-gray-700"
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
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40 hover:bg-sky-500/30"
                  : "bg-gray-800 text-gray-400 hover:bg-gray-700"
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400/20 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/40 transition hover:bg-amber-400/30"
                type="button"
                onClick={() => void handleEnableAndTestAlert()}
              >
                <BellRing className="h-3.5 w-3.5 animate-bounce" />
                <span>Bấm vào đây để kích hoạt âm thanh</span>
              </button>
            )}
          </div>

          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-gray-800 px-3 py-1.5 text-xs font-semibold text-gray-200 transition hover:bg-gray-700"
            type="button"
            onClick={() => void handleEnableAndTestAlert()}
          >
            <BellRing className="h-3.5 w-3.5 text-yellow-400" />
            <span>Thử chuông</span>
          </button>
        </div>

        {/* Live Incoming Order Toast Banner */}
        {recentAlert && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-yellow-400/50 bg-yellow-400/15 px-4 py-3 text-yellow-100 shadow-lg">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-yellow-400 text-black">
                <BellRing className="h-5 w-5 animate-bounce" />
              </span>
              <div>
                <p className="text-sm font-bold text-yellow-200">{recentAlert.title}</p>
                <p className="text-xs text-yellow-100/80">{recentAlert.detail}</p>
              </div>
            </div>
            <button
              aria-label="Đóng thông báo"
              className="rounded-lg p-1.5 text-yellow-200/80 transition hover:bg-yellow-400/20 hover:text-white"
              type="button"
              onClick={() => setRecentAlert(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Quick Status Filter & Summary Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <FilterPill
            active={filter === "open"}
            colorClass="bg-white text-gray-900"
            count={counts.open}
            icon={<ChefHat className="h-4 w-4" />}
            label="Đang xử lý"
            onClick={() => setFilter("open")}
          />
          <FilterPill
            active={filter === "pending"}
            colorClass="bg-yellow-400 text-black"
            count={counts.pending}
            icon={<Bell className="h-4 w-4" />}
            label="Chờ nhận"
            pulse={counts.pending > 0}
            onClick={() => setFilter("pending")}
          />
          <FilterPill
            active={filter === "preparing"}
            colorClass="bg-orange-400 text-black"
            count={counts.preparing}
            icon={<Flame className="h-4 w-4" />}
            label="Đang làm"
            onClick={() => setFilter("preparing")}
          />
          <FilterPill
            active={filter === "ready"}
            colorClass="bg-emerald-400 text-black"
            count={counts.ready}
            icon={<CheckCircle2 className="h-4 w-4" />}
            label="Sẵn sàng"
            onClick={() => setFilter("ready")}
          />
          <FilterPill
            active={filter === "done_tables"}
            colorClass="bg-violet-400 text-black"
            count={completedStats.tableCount}
            icon={<CheckCircle2 className="h-4 w-4" />}
            label="Đã làm theo bàn"
            onClick={() => setFilter("done_tables")}
          />
        </div>

        {/* Active Orders Grid */}
        {filter !== "done_tables" && (
          <section>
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
                    className={`flex flex-col overflow-hidden rounded-2xl border-2 bg-gray-900 shadow-lg transition ${theme.cardBorder} ${
                      isNewAlert ? "ring-2 ring-yellow-300 ring-offset-2 ring-offset-gray-950" : ""
                    }`}
                    key={order.id}
                  >
                    {/* Colored Card Header */}
                    <div className={`flex items-start justify-between gap-3 px-4 py-3 ${theme.headerBg}`}>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-bold text-white">Bàn {order.tableNumber}</h2>
                          {distinctTableName && (
                            <span className="text-xs font-medium text-gray-300">{distinctTableName}</span>
                          )}
                          {isNewAlert && (
                            <span className="animate-pulse rounded-md bg-yellow-400 px-1.5 py-0.5 text-[10px] font-extrabold text-black">
                              MỚI
                            </span>
                          )}
                          <span className="rounded-md bg-black/30 px-1.5 py-0.5 text-[11px] text-gray-300">
                            {order.orderCode}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 ${
                              isUrgent ? "font-semibold text-red-400" : "text-gray-300"
                            }`}
                          >
                            <Clock className="h-3.5 w-3.5" />
                            {formatAge(order.createdAt, now) || "Vừa xong"}
                          </span>
                          <span className="text-gray-500">·</span>
                          <span className="text-gray-300">
                            {doneItems}/{activeItems.length} món xong
                          </span>
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold ${theme.badge}`}>
                        {orderStatusLabel[order.status]}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="h-1 w-full bg-gray-800">
                      <div className={`h-full transition-all ${theme.bar}`} style={{ width: `${progressPct}%` }} />
                    </div>

                    <div className="flex flex-1 flex-col p-4">
                      {order.note && (
                        <p className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                          Ghi chú: {order.note}
                        </p>
                      )}

                      {/* Dish items - tap to advance */}
                      <div className="flex-1 space-y-2">
                        {order.items.map((item, index) => {
                          const itemStyle = itemTheme(item.status);
                          const isDisabled = busyId === order.id || item.status === "cancelled" || item.status === "served";
                          const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                          return (
                            <button
                              className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition hover:brightness-110 disabled:cursor-default disabled:opacity-70 ${itemStyle.row}`}
                              disabled={isDisabled}
                              key={`${item.productId}-${index}`}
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
                                <span className={`font-medium ${itemStyle.text}`}>
                                  <span className="mr-1.5 inline-block rounded bg-white/10 px-1.5 py-0.5 text-xs font-bold">
                                    {item.quantity}×
                                  </span>
                                  {item.productName}
                                </span>
                                {nameJa && <span className="mt-0.5 block text-sm font-medium text-amber-200/90">{nameJa}</span>}
                                {item.note ? (
                                  <span className="mt-1 block text-xs text-amber-300/90">Ghi chú: {item.note}</span>
                                ) : null}
                              </span>
                              <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${itemStyle.badge}`}>
                                {itemStatusLabel[item.status]}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Action Buttons */}
                      <div className="mt-4 flex gap-2">
                        {next && (
                          <button
                            className={`flex-1 rounded-xl py-2.5 text-sm font-bold transition hover:brightness-110 disabled:opacity-60 ${theme.actionBtn}`}
                            disabled={busyId === order.id}
                            type="button"
                            onClick={() => void run(order, next.items, next.status)}
                          >
                            {advanceLabel[order.status]}
                          </button>
                        )}
                        <button
                          aria-label="Hủy đơn"
                          className="inline-flex items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-300 transition hover:bg-red-500/20 disabled:opacity-60"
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

            {visibleOpenOrders.length === 0 && !error && (
              <div className="rounded-2xl border border-dashed border-gray-800 py-16 text-center text-gray-500">
                Không có đơn nào ở trạng thái này.
              </div>
            )}
          </section>
        )}

        {/* Completed Statistics by Table */}
        {(filter === "done_tables" || filter === "open") && (
          <section className="rounded-2xl border border-gray-800 bg-gray-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-white">
                  <CheckCircle2 className="h-5 w-5 text-violet-400" />
                  Thống kê theo bàn đã làm xong
                </h2>
                <p className="mt-0.5 text-xs text-gray-400">
                  {completedStats.tableCount} bàn · {completedStats.orderCount} đơn hoàn tất · {completedStats.totalDishes} món đã làm
                </p>
              </div>
              <div className="flex gap-2 text-xs">
                <button
                  className={
                    doneScope === "today"
                      ? "rounded-lg bg-violet-500 px-3 py-1.5 font-semibold text-white"
                      : "rounded-lg bg-gray-800 px-3 py-1.5 text-gray-300 hover:bg-gray-700"
                  }
                  type="button"
                  onClick={() => setDoneScope("today")}
                >
                  Hôm nay
                </button>
                <button
                  className={
                    doneScope === "all"
                      ? "rounded-lg bg-violet-500 px-3 py-1.5 font-semibold text-white"
                      : "rounded-lg bg-gray-800 px-3 py-1.5 text-gray-300 hover:bg-gray-700"
                  }
                  type="button"
                  onClick={() => setDoneScope("all")}
                >
                  Tất cả
                </button>
              </div>
            </div>

            {completedStats.tables.length > 0 ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {completedStats.tables.map((entry) => (
                  <div
                    className="rounded-xl border border-violet-500/20 bg-gray-950/70 p-3.5"
                    key={entry.tableNumber}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-white">Bàn {entry.tableNumber}</h3>
                      <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                        {entry.orderCount} đơn · {entry.totalDishes} món
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-400">
                      Xong gần nhất: {formatAge(entry.lastDoneAt, now) || "Vừa xong"}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {entry.dishList.map(([dishName, qty]) => (
                        <span
                          className="rounded-md bg-gray-800 px-2 py-1 text-xs text-gray-200"
                          key={dishName}
                        >
                          <strong className="text-violet-300">{qty}×</strong> {dishName}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-gray-500">Chưa có bàn nào hoàn tất trong khoảng thời gian này.</p>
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
        active ? colorClass : "bg-gray-900 text-gray-300 ring-1 ring-gray-800 hover:bg-gray-800"
      }`}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      <span
        className={`relative inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold ${
          active ? "bg-black/15" : "bg-gray-800 text-gray-200"
        }`}
      >
        {pulse && !active && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 animate-ping rounded-full bg-yellow-400" />
        )}
        {count}
      </span>
    </button>
  );
}

function nextItemStatus(status: OrderItem["status"]): OrderItem["status"] {
  if (status === "pending") return "preparing";
  if (status === "preparing") return "ready";
  if (status === "ready") return "served";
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
      cardBorder: "border-yellow-400/70",
      headerBg: "bg-yellow-400/15",
      badge: "bg-yellow-400 text-black",
      bar: "bg-yellow-400",
      actionBtn: "bg-sky-400 text-black",
    };
  }
  if (status === "confirmed" || status === "preparing") {
    return {
      cardBorder: "border-orange-400/70",
      headerBg: "bg-orange-400/15",
      badge: "bg-orange-400 text-black",
      bar: "bg-orange-400",
      actionBtn: "bg-emerald-400 text-black",
    };
  }
  return {
    cardBorder: "border-emerald-400/70",
    headerBg: "bg-emerald-400/15",
    badge: "bg-emerald-400 text-black",
    bar: "bg-emerald-400",
    actionBtn: "bg-emerald-500 text-black",
  };
}

function itemTheme(status: OrderItem["status"]) {
  if (status === "pending") {
    return {
      row: "border-yellow-400/30 bg-yellow-400/5",
      text: "text-white",
      badge: "bg-yellow-400/20 text-yellow-300",
    };
  }
  if (status === "preparing") {
    return {
      row: "border-orange-400/40 bg-orange-400/10",
      text: "text-white",
      badge: "bg-orange-400/25 text-orange-300",
    };
  }
  if (status === "ready") {
    return {
      row: "border-emerald-400/40 bg-emerald-400/10",
      text: "text-emerald-100",
      badge: "bg-emerald-400/25 text-emerald-300",
    };
  }
  if (status === "served") {
    return {
      row: "border-emerald-800/40 bg-emerald-950/40",
      text: "text-gray-400 line-through",
      badge: "bg-emerald-900/60 text-emerald-400",
    };
  }
  return {
    row: "border-red-900/40 bg-red-950/30",
    text: "text-gray-500 line-through",
    badge: "bg-red-950/80 text-red-400",
  };
}
