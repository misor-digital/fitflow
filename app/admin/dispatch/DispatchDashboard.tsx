'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import DispatchTable, { type DispatchOrder } from '@/components/admin/DispatchTable';
import DispatchActions from '@/components/admin/DispatchActions';
import RequestPickupModal from '@/components/admin/RequestPickupModal';
import { IMMEDIATE_QUEUE_LIMIT, IMMEDIATE_SCOPE, isUnassignedStaffPick } from '@/lib/order/immediate';
import {
  BULK_CALCULATE_MAX,
  formatPickupPeriod,
  formatYmdBg,
  getCheaperMode,
  getPickupSkipReason,
  isFinalSpeedyStatus,
  isPickupEligible,
  SENDER_MODE_LABELS,
  type CostEstimate,
  type OrderCostEstimates,
  type SenderMode,
} from '@/lib/constants/speedy';

interface CycleOption {
  id: string;
  delivery_date: string;
  status: string;
  title: string | null;
}

interface DispatchDashboardProps {
  cycles: CycleOption[];
  /** Nearest upcoming cycle (or latest delivered), preselected on load */
  defaultCycleId: string | null;
}

/** Shared empty list, so "no rows loaded for this scope" is always the same array */
const NO_ORDERS: DispatchOrder[] = [];

export default function DispatchDashboard({ cycles, defaultCycleId }: DispatchDashboardProps) {
  const [selectedCycleId, setSelectedCycleId] = useState(
    (defaultCycleId && cycles.some((c) => c.id === defaultCycleId) ? defaultCycleId : cycles[0]?.id) ??
      IMMEDIATE_SCOPE,
  );
  // The loaded rows are tagged with the scope (cycle id or 'immediate') they were loaded for;
  // rows of another scope are never shown or acted on
  const [loaded, setLoaded] = useState<{ scope: string; orders: DispatchOrder[]; truncated: boolean }>({
    scope: '',
    orders: NO_ORDERS,
    truncated: false,
  });
  const orders = loaded.scope === selectedCycleId ? loaded.orders : NO_ORDERS;
  // More special boxes exist than the queue shows (only the earliest ship-by dates are listed)
  const queueTruncated = loaded.scope === selectedCycleId && loaded.truncated;
  const [loading, setLoading] = useState(false);
  const [isBulkCreating, setIsBulkCreating] = useState(false);
  const [bulkResult, setBulkResult] = useState<{ created: number; failed: number } | null>(null);
  // The orders (or cycle) a pickup request is for, fixed when the dialog is opened
  const [pickupTarget, setPickupTarget] = useState<{
    cycleId: string;
    orderIds?: string[];
    eligibleCount: number;
    skippedCount: number;
  } | null>(null);
  const [defaultSenderMode, setDefaultSenderMode] = useState<SenderMode>('pickup');
  const [visitFeeEur, setVisitFeeEur] = useState<number | null>(null);
  const [estimates, setEstimates] = useState<Record<string, OrderCostEstimates>>({});
  const [selectedModes, setSelectedModes] = useState<Record<string, SenderMode>>({});
  const [isCalculating, setIsCalculating] = useState(false);
  const [calcProgress, setCalcProgress] = useState<{ done: number; total: number } | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The scope on screen right now, readable from callbacks that finish later (never a stale closure)
  const currentScope = useRef(selectedCycleId);
  // Bumped on every scope switch (A → B → A counts twice): actions started earlier must stop and apply nothing
  const scopeGeneration = useRef(0);
  // Counts every load and every scope change: only the answer to the newest load may fill the list
  const loadGeneration = useRef(0);

  /** The special boxes scope: orders without a cycle, so bulk actions send order ids, never a cycle id */
  const isImmediate = selectedCycleId === IMMEDIATE_SCOPE;

  /** Loads the orders of the scope on screen now, whatever scope the caller was started in. */
  const fetchOrders = useCallback(async () => {
    const scope = currentScope.current;
    if (!scope) return;
    const generation = ++loadGeneration.current;
    const isCurrent = () => generation === loadGeneration.current && scope === currentScope.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(
        scope === IMMEDIATE_SCOPE
          ? `/api/admin/speedy/dispatch?scope=${IMMEDIATE_SCOPE}`
          : `/api/admin/speedy/dispatch?cycleId=${scope}`,
      );
      if (!isCurrent()) return;
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        if (!isCurrent()) return;
        setLoaded({ scope, orders: NO_ORDERS, truncated: false });
        setLoadError(json?.error ?? `Грешка при зареждане на поръчките (${res.status}).`);
        return;
      }
      const data = await res.json();
      if (!isCurrent()) return;
      setLoaded({ scope, orders: data.orders ?? [], truncated: data.truncated === true });
      if (data.senderMode === 'pickup' || data.senderMode === 'dropoff') {
        setDefaultSenderMode(data.senderMode);
      }
      setVisitFeeEur(typeof data.visitFeeEur === 'number' ? data.visitFeeEur : null);
    } catch {
      if (!isCurrent()) return;
      setLoaded({ scope, orders: NO_ORDERS, truncated: false });
      setLoadError('Мрежова грешка при зареждане на поръчките.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [selectedCycleId, fetchOrders]);

  function handleCycleChange(cycleId: string) {
    if (cycleId === currentScope.current) return;
    // Synchronously: everything started in the old scope is now out of date and its rows are gone
    currentScope.current = cycleId;
    scopeGeneration.current++;
    loadGeneration.current++;
    setLoaded({ scope: '', orders: NO_ORDERS, truncated: false });
    setLoading(true);
    setLoadError(null);
    setSelectedCycleId(cycleId);
    setEstimates({});
    setSelectedModes({});
    setCalcError(null);
    setBulkResult(null);
  }

  const handleSelectMode = useCallback((orderId: string, mode: SenderMode) => {
    setSelectedModes((prev) => ({ ...prev, [orderId]: mode }));
  }, []);

  function modeFor(orderId: string): SenderMode {
    return selectedModes[orderId] ?? defaultSenderMode;
  }

  async function handleCalculatePrices() {
    // Stale once the scope is switched, even if staff switch back to the same scope later
    const generation = scopeGeneration.current;
    const isStale = () => generation !== scopeGeneration.current;
    const ids = orders.filter((o) => !o.speedy_waybill_id).map((o) => o.id);
    if (ids.length === 0) return;

    setIsCalculating(true);
    setCalcError(null);
    setCalcProgress({ done: 0, total: ids.length });
    const merged: Record<string, OrderCostEstimates> = {};

    try {
      for (let i = 0; i < ids.length; i += BULK_CALCULATE_MAX) {
        if (isStale()) return;
        const chunk = ids.slice(i, i + BULK_CALCULATE_MAX);
        const res = await fetch('/api/admin/speedy/calculate/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderIds: chunk }),
        });
        const json = await res.json().catch(() => null);
        // The scope was changed while waiting: these prices belong to a list that is gone
        if (isStale()) return;
        if (!res.ok) {
          setCalcError(json?.error ?? `Грешка при изчисляване (${res.status}).`);
          break;
        }
        Object.assign(merged, json.results);
        setEstimates((prev) => ({ ...prev, ...json.results }));
        if (json.visitFeeEur === null || typeof json.visitFeeEur === 'number') {
          setVisitFeeEur(json.visitFeeEur);
        }
        setCalcProgress({ done: Math.min(i + chunk.length, ids.length), total: ids.length });
      }

      // Preselect the cheaper mode per order (still editable per row)
      setSelectedModes((prev) => {
        const next = { ...prev };
        for (const [orderId, est] of Object.entries(merged)) {
          const cheaper = getCheaperMode(est, defaultSenderMode);
          if (cheaper) next[orderId] = cheaper;
        }
        return next;
      });

      const all: CostEstimate[] = Object.values(merged).flatMap((e) => [e.pickup, e.dropoff]);
      const failed = all.filter((e): e is Extract<CostEstimate, { ok: false }> => !e.ok);
      if (all.length > 0 && failed.length === all.length) {
        setCalcError(`Нито една цена не беше изчислена. ${failed[0].error}`);
      }
    } catch {
      if (!isStale()) setCalcError('Мрежова грешка при изчисляване на цените.');
    } finally {
      setIsCalculating(false);
      setCalcProgress(null);
    }
  }

  /** Create waybills for the given orders, or for every pending order in the cycle. */
  async function handleBulkCreate(orderIds?: string[]) {
    const scope = currentScope.current;
    const generation = scopeGeneration.current;
    const isStale = () => generation !== scopeGeneration.current;
    const pendingIds =
      orderIds ?? orders.filter((o) => !o.speedy_waybill_id && !isUnassignedStaffPick(o)).map((o) => o.id);
    if (pendingIds.length === 0) return;
    const senderModes = Object.fromEntries(pendingIds.map((id) => [id, modeFor(id)]));
    const pickupCount = pendingIds.filter((id) => senderModes[id] === 'pickup').length;
    const dropoffCount = pendingIds.length - pickupCount;
    const confirmText = orderIds
      ? `Създаване на товарителници за ${pendingIds.length} избрани поръчки?`
      : isImmediate
        ? 'Създаване на товарителници за всички чакащи специални кутии?'
        : 'Създаване на товарителници за всички чакащи поръчки?';
    if (
      !confirm(
        `${confirmText}\n` +
          `${SENDER_MODE_LABELS.pickup}: ${pickupCount}, ${SENDER_MODE_LABELS.dropoff}: ${dropoffCount}`,
      )
    ) {
      return;
    }
    setIsBulkCreating(true);
    setBulkResult(null);
    try {
      // Special boxes have no cycle: always send the order ids
      const idsToSend = orderIds ?? (isImmediate ? pendingIds : undefined);
      const res = await fetch('/api/admin/speedy/shipment/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          idsToSend ? { orderIds: idsToSend, senderModes } : { cycleId: scope, senderModes },
        ),
      });
      if (res.ok) {
        const data = await res.json();
        // Show the result only on the scope it was for; the list is refreshed for the scope on screen
        if (!isStale()) setBulkResult({ created: data.created, failed: data.failed });
        fetchOrders();
      }
    } finally {
      setIsBulkCreating(false);
    }
  }

  // Stats
  const total = orders.length;
  const withWaybill = orders.filter((o) => o.speedy_waybill_id).length;
  const pending = total - withWaybill;
  const totalMargin = orders.reduce((sum, o) => {
    if (o.delivery_fee_actual_eur != null) {
      return sum + (o.delivery_fee_eur - o.delivery_fee_actual_eur);
    }
    return sum;
  }, 0);

  // Courier pickup
  const pickupEligibleCount = orders.filter((o) => isPickupEligible(o)).length;
  const pickupSkippedCount = orders.filter((o) => {
    if (!o.speedy_waybill_id) return false;
    const reason = getPickupSkipReason(o);
    return reason === 'dropoff_waybill' || reason === 'already_requested';
  }).length;
  const requestedPickups = Array.from(
    new Map(
      orders
        .filter((o) => o.speedy_pickup_request_id && o.speedy_pickup_requests?.status === 'requested')
        .map((o) => [o.speedy_pickup_request_id!, o.speedy_pickup_requests!]),
    ).entries(),
  );
  const pendingDropoffCount = orders.filter(
    (o) =>
      o.speedy_waybill_id &&
      o.speedy_sender_mode === 'dropoff' &&
      !o.speedy_pickup_request_id &&
      !isFinalSpeedyStatus(o.speedy_status),
  ).length;

  return (
    <div className="space-y-6">
      {/* Cycle Selector */}
      <div className="flex flex-wrap items-center gap-4">
        <label className="text-sm font-semibold text-[var(--color-brand-navy)]">Цикъл:</label>
        <select
          value={selectedCycleId}
          onChange={(e) => handleCycleChange(e.target.value)}
          // The pickup dialog is for the orders that were listed when it was opened
          disabled={!!pickupTarget}
          className="border rounded-lg px-3 py-2 text-sm min-w-[200px] disabled:opacity-60"
        >
          <option value={IMMEDIATE_SCOPE}>Специални кутии (без цикъл)</option>
          {cycles.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title || c.delivery_date} ({c.status})
            </option>
          ))}
        </select>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-4 shadow-sm border">
          <div className="text-xs text-gray-500 mb-1">Общо поръчки</div>
          <div className="text-2xl font-bold text-[var(--color-brand-navy)]">{total}</div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border">
          <div className="text-xs text-gray-500 mb-1">С товарителница</div>
          <div className="text-2xl font-bold text-green-600">{withWaybill}</div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border">
          <div className="text-xs text-gray-500 mb-1">Без товарителница</div>
          <div className="text-2xl font-bold text-yellow-600">{pending}</div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border">
          <div className="text-xs text-gray-500 mb-1">Марж</div>
          <div className={`text-2xl font-bold ${totalMargin >= 0 ? 'text-green-600' : 'text-red-600'}`}>
            {totalMargin.toFixed(2)} €
          </div>
        </div>
      </div>

      {/* Actions */}
      <DispatchActions
        cycleId={selectedCycleId}
        orderIds={isImmediate ? orders.map((o) => o.id) : undefined}
        startRequest={() => {
          const generation = scopeGeneration.current;
          return () => generation !== scopeGeneration.current;
        }}
        hasPendingOrders={pending > 0}
        hasWaybills={withWaybill > 0}
        onBulkCreate={() => handleBulkCreate()}
        isBulkCreating={isBulkCreating}
        pickupEligibleCount={pickupEligibleCount}
        onRequestPickup={() =>
          setPickupTarget({
            cycleId: selectedCycleId,
            orderIds: isImmediate ? orders.map((o) => o.id) : undefined,
            eligibleCount: pickupEligibleCount,
            skippedCount: pickupSkippedCount,
          })
        }
        calculableCount={pending}
        onCalculatePrices={handleCalculatePrices}
        isCalculating={isCalculating}
        calcProgress={calcProgress}
      />

      {/* Courier pickup info */}
      {requestedPickups.map(([requestId, pickup]) => {
        const period = formatPickupPeriod(pickup.pickup_period_from, pickup.pickup_period_to);
        return (
          <div
            key={requestId}
            className="bg-blue-50 border border-blue-200 text-blue-700 px-4 py-3 rounded-lg text-sm"
          >
            🚚 Куриер заявен за {formatYmdBg(pickup.pickup_date)}
            {period ? ` ${period}` : ''}
          </div>
        );
      })}
      {pendingDropoffCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
          {pendingDropoffCount} товарителници са създадени за предаване в офис — занесете ги в офис
          или ги анулирайте и създайте отново.
        </div>
      )}

      {calcError && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {calcError}
        </div>
      )}

      {/* Bulk result */}
      {bulkResult && (
        <div className="bg-blue-50 border border-blue-200 text-blue-700 px-4 py-3 rounded-lg text-sm">
          Резултат: {bulkResult.created} създадени, {bulkResult.failed} неуспешни
        </div>
      )}

      {/* Table */}
      {queueTruncated && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
          Показани са първите {IMMEDIATE_QUEUE_LIMIT} поръчки (най-ранна дата за изпращане). Останалите ще се появят, когато по-ранните бъдат доставени или отказани.
        </div>
      )}
      {loading ? (
        <div className="text-center py-8 text-gray-500">Зареждане...</div>
      ) : loadError ? (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {loadError}
        </div>
      ) : (
        <DispatchTable
          orders={orders}
          onRefresh={fetchOrders}
          estimates={estimates}
          defaultSenderMode={defaultSenderMode}
          selectedModes={selectedModes}
          onSelectMode={handleSelectMode}
          visitFeeEur={visitFeeEur}
          onCreateSelected={(orderIds) => handleBulkCreate(orderIds)}
          isBulkCreating={isBulkCreating}
          emptyMessage={isImmediate ? 'Няма специални кутии за изпращане.' : undefined}
        />
      )}

      {pickupTarget && (
        <RequestPickupModal
          cycleId={pickupTarget.cycleId}
          orderIds={pickupTarget.orderIds}
          eligibleCount={pickupTarget.eligibleCount}
          skippedCount={pickupTarget.skippedCount}
          onClose={() => setPickupTarget(null)}
          onDone={fetchOrders}
        />
      )}
    </div>
  );
}
