import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '../services/api';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useNotificationCenterStore } from './notificationCenter.store';
import { scheduleLocalNotification } from '../hooks/usePushNotifications';
import { debtService } from '../services/debt.service';
import { deliveryService } from '../services/delivery.service';
import { formatDate } from '../utils/formatters';

interface NotificationState {
  deliveriesPending: number;
  overdueDebts: number;
  pendingPurchases: number;
  lastFetched: number | null;
  isPolling: boolean;
  // Snapshot sebelumnya untuk deteksi perubahan
  _prevOverdueDebts: number;
  _prevPendingPurchases: number;
  // Ronde 3 (S-N05/D-04): pemicu berbasis IDENTITAS utang/PO, bukan
  // jumlah — jumlah yang sama dengan isi berbeda harus tetap bunyi,
  // jumlah yang turun tidak boleh bunyi. Disimpan sebagai JSON array id.
  _prevOverdueDebtIds: string;
  _pendingDebtIds: string;
  _prevPendingPoIds: string;
  _pendingPoIds: string;
  // Penjaga putaran polling tumpang tindih (S-N12).
  _fetchingCounts: boolean;
  // Timestamp terakhir tiap jenis notifikasi (untuk dedup 5 menit)
  _lastDebtNotifAt: number;
  _lastPoNotifAt: number;
  _lastStockNotifAt: number;
  // FIX (Nov 2026): pelacak pesanan terbaru untuk polling penjualan baru
  _prevLastSaleId: string;
  _lastSaleNotifAt: number;
  resetBaselines: () => void;
  startPolling: () => void;
  stopPolling: () => void;
  fetchCounts: () => Promise<void>;
}


// ── Pengingat utang terjadwal (ronde 3, D-01) ─────────────────────────────
// Polling hanya jalan saat app foreground — utang yang jatuh tempo saat
// app mati/ditutup tidak pernah bunyi. Solusi: tiap kali polling
// menemukan utang jatuh tempo, jadwalkan SATU notifikasi lokal untuk
// besok 08:00 (waktu toko buka) dengan ringkasan saat itu. Jadwal lama
// dibatalkan dulu supaya tidak menumpuk. Kalau sudah tidak ada utang,
// jadwal yang ada dibatalkan.
let lastDebtReminderSignature: string | null = null;

async function scheduleDebtReminder(count: number, totalAmount: number): Promise<void> {
  try {
    const signature = count > 0 ? `${count}:${totalAmount}` : '';
    if (signature === lastDebtReminderSignature) return;
    lastDebtReminderSignature = signature;
    const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
    for (const n of scheduled) {
      if ((n.content.data as any)?.kind === 'debt-reminder') {
        await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {});
      }
    }
    if (count === 0) return;
    const next = new Date();
    next.setHours(8, 0, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '⏰ Pengingat Utang Jatuh Tempo',
        body: `${count} utang/piutang jatuh tempo. Total Rp ${totalAmount.toLocaleString('id-ID')} — ketuk untuk melihat.`,
        data: { screen: 'Debt', params: { status: 'OVERDUE' }, kind: 'debt-reminder' },
        sound: 'masdar_utama.mp3',
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: next },
    });
  } catch (e) {
    console.warn('[Notification Store] Gagal menjadwalkan pengingat utang:', e);
  }
}

let intervalId: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;

// Jeda minimum antar notifikasi jenis yang sama: 5 menit
const NOTIF_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * shouldSendNotif — Cek apakah notifikasi layak dikirim.
 * Mencegah double notif dan konten kosong.
 */
const shouldSendNotif = (
  lastNotifAt: number,
  title: string,
  body: string,
): boolean => {
  // Skip notifikasi dengan konten kosong
  if (!title || !body || title.trim() === '' || body.trim() === '') return false;

  // Cooldown: jangan kirim notif jenis yang sama dalam 5 menit terakhir
  const timeSinceLast = Date.now() - lastNotifAt;
  if (timeSinceLast < NOTIF_COOLDOWN_MS) return false;

  return true;
};

export const useNotificationStore = create<NotificationState>()(
  persist(
    (set, get) => ({
      deliveriesPending: 0,
      overdueDebts: 0,
      pendingPurchases: 0,
      lastFetched: null,
      isPolling: false,
      _prevOverdueDebts: -1,
      _prevPendingPurchases: -1,
      _prevOverdueDebtIds: '[]',
      _pendingDebtIds: '[]',
      _prevPendingPoIds: '[]',
      _pendingPoIds: '[]',
      _fetchingCounts: false,
      _lastDebtNotifAt: 0,
      _lastPoNotifAt: 0,
      _lastStockNotifAt: 0,
      _prevLastSaleId: '',
      _lastSaleNotifAt: 0,

      fetchCounts: async () => {
        // Ronde 3 (S-N12): jangan tumpuk putaran polling — AppState
        // + interval bisa memanggil fetchCounts bersamaan.
        if (get()._fetchingCounts) return;
        set({ _fetchingCounts: true });
        try {
          const state = get();
          const addNotif = useNotificationCenterStore.getState().addNotification;
          type PendingLocalNotif = { title: string; body: string; dedupKey: string; id?: string; data: Record<string, unknown> };
          const pending: PendingLocalNotif[] = [];
          // Ronde 3 (S-E01): lastFetched hanya maju bila minimal satu
          // sumber berhasil — sebelumnya maju walau semua gagal.
          let anyBranchOk = false;
          const parseIds = (raw: string): string[] => {
            try {
              const arr = JSON.parse(raw);
              return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
            } catch {
              return [];
            }
          };

          // 1. Hutang / Piutang Jatuh Tempo — pelanggan (piutang) DAN
          // supplier (hutang). Ronde 3 (S-N03/S-N04/S-N05/S-N06/D-02/
          // D-04/D-05/D-06): satu notifikasi PER UTANG (bukan agregat
          // per jumlah) dengan nama + jumlah + tanggal jatuh tempo,
          // dedup per ID utang, pemicu = utang BARU muncul (bukan jumlah
          // berubah), dan yang tertahan cooldown TIDAK hilang.
          try {
            const [custRes, suppRes] = await Promise.all([
              debtService.getCustomerDebts({ status: 'OVERDUE', limit: 50 }),
              debtService.getSupplierDebts({ status: 'OVERDUE', limit: 50 }),
            ]);
            const readList = (res: any): { list: any[]; total: number } => {
              const list = Array.isArray(res?.data) ? res.data : [];
              const total = typeof res?.pagination?.total === 'number' ? res.pagination.total : list.length;
              return { list, total };
            };
            const cust = readList(custRes);
            const supp = readList(suppRes);
            if (custRes.success || suppRes.success) {
              anyBranchOk = true;
              const debts = [
                ...cust.list.map((d: any) => ({
                  id: String(d.id),
                  kind: 'customer' as const,
                  name: d.customer?.name || d.customerName || 'Pelanggan',
                  remaining: Number(d.remainingDebt ?? d.amount ?? 0) || 0,
                  dueDate: d.dueDate || d.createdAt,
                })),
                ...supp.list.map((d: any) => ({
                  id: String(d.id),
                  kind: 'supplier' as const,
                  name: d.supplier?.name || d.supplierName || 'Supplier',
                  remaining: Number(d.remainingDebt ?? d.amount ?? 0) || 0,
                  dueDate: d.dueDate || d.createdAt,
                })),
              ];
              const ids = debts.map((d) => `${d.kind}:${d.id}`).sort();
              const prevIds = parseIds(state._prevOverdueDebtIds);
              const prevSet = new Set(prevIds);
              const newIds = ids.filter((id) => !prevSet.has(id));
              const stillOverdue = new Set(ids);
              const pendingIds = [...new Set([...parseIds(state._pendingDebtIds), ...newIds])]
                .filter((id) => stillOverdue.has(id));
              const totalCount = cust.total + supp.total;
              const totalAmount = debts.reduce((sum, d) => sum + d.remaining, 0);
              if (pendingIds.length > 0 && shouldSendNotif(state._lastDebtNotifAt, 'x', 'x')) {
                for (const pid of pendingIds) {
                  const debt = debts.find((d) => `${d.kind}:${d.id}` === pid);
                  if (!debt) continue;
                  const title = debt.kind === 'customer' ? '⚠️ Piutang Jatuh Tempo!' : '⚠️ Hutang Jatuh Tempo!';
                  const dueStr = debt.dueDate ? ` — jatuh tempo ${formatDate(debt.dueDate)}` : '';
                  const body = debt.kind === 'customer'
                    ? `${debt.name} — piutang Rp ${debt.remaining.toLocaleString('id-ID')}${dueStr}`
                    : `${debt.name} — hutang Rp ${debt.remaining.toLocaleString('id-ID')}${dueStr}`;
                  pending.push({
                    title,
                    body,
                    dedupKey: `debt-overdue-${debt.kind}-${debt.id}`,
                    data: { screen: 'Debt', params: { search: debt.name, status: 'OVERDUE', debtId: debt.id } },
                  });
                }
                set({ _lastDebtNotifAt: Date.now(), _pendingDebtIds: '[]' });
              } else {
                set({ _pendingDebtIds: JSON.stringify(pendingIds) });
              }
              set({ overdueDebts: totalCount, _prevOverdueDebts: totalCount, _prevOverdueDebtIds: JSON.stringify(ids) });
              // Ronde 3 (D-01): jadwalkan pengingat lokal besok 08:00
              // supaya utang tetap diingatkan walau app ditutup — polling
              // foreground saja tidak pernah bunyi saat app mati.
              await scheduleDebtReminder(totalCount, totalAmount);
            }
          } catch (e) {
            console.warn('[Notification Store] Gagal cek utang jatuh tempo:', e);
          }

          // 0. Surat Jalan pending — untuk badge drawer "Surat Jalan"
          // (S-N09: deliveriesPending sebelumnya TIDAK PERNAH diisi).
          try {
            const doRes = await deliveryService.getDeliveryOrders({ status: 'PENDING', limit: 1 });
            if (doRes.success) {
              anyBranchOk = true;
              const total = typeof (doRes as any).pagination?.total === 'number'
                ? (doRes as any).pagination.total
                : (Array.isArray(doRes.data) ? doRes.data.length : 0);
              set({ deliveriesPending: total });
            }
          } catch (e) {
            console.warn('[Notification Store] Gagal cek surat jalan pending:', e);
          }

          // 3. Purchase Order pending — per PO, bukan per jumlah
          // (alasan sama seperti utang: S-N05/S-N06/D-04/D-05).
          try {
            const poRes = await api.get('/api/purchases?status=PENDING&limit=50');
            if (poRes.data?.success || poRes.data?.status === 'success') {
              anyBranchOk = true;
              const poList = poRes.data?.data || poRes.data?.purchases || [];
              const list = Array.isArray(poList) ? poList : [];
              const total = typeof poRes.data?.pagination?.total === 'number'
                ? poRes.data.pagination.total
                : list.length;
              const ids = list.map((p: any) => String(p.id)).sort();
              const prevSet = new Set(parseIds(state._prevPendingPoIds));
              const newIds = ids.filter((id) => !prevSet.has(id));
              const stillPending = new Set(ids);
              const pendingIds = [...new Set([...parseIds(state._pendingPoIds), ...newIds])]
                .filter((id) => stillPending.has(id));
              if (pendingIds.length > 0 && shouldSendNotif(state._lastPoNotifAt, 'x', 'x')) {
                for (const pid of pendingIds) {
                  const po = list.find((p: any) => String(p.id) === pid);
                  if (!po) continue;
                  const supplierName = po.supplier?.name || po.supplierName || 'Supplier';
                  pending.push({
                    title: '🛒 Purchase Order Pending',
                    body: `PO ${po.poNumber || po.id} — ${supplierName} belum dikonfirmasi/diterima.`,
                    dedupKey: `po-pending-${pid}`,
                    data: { screen: 'Purchase', params: { search: po.poNumber || undefined } },
                  });
                }
                set({ _lastPoNotifAt: Date.now(), _pendingPoIds: '[]' });
              } else {
                set({ _pendingPoIds: JSON.stringify(pendingIds) });
              }
              set({ pendingPurchases: total, _prevPendingPurchases: total, _prevPendingPoIds: JSON.stringify(ids) });
            }
          } catch (e) {
            console.warn('[Notification Store] Gagal cek PO pending:', e);
          }

          // 2. Pesanan / penjualan baru (FIX Nov 2026: sebelumnya tidak dicek
          // sama sekali — tidak ada api.get /api/sales di file ini, jadi
          // pesanan masuk tidak pernah jadi notifikasi lokal. Sekarang dicek
          // tiap polling: kalau ID penjualan terbaru berubah, bunyikan.
          // Fetch pertama hanya jadi patokan, supaya penjualan lama tidak
          // membunyikan notifikasi setiap kali login.)
          try {
            const salesRes = await api.get('/api/sales?limit=1&sortOrder=desc');
            if (salesRes.data?.success) {
              anyBranchOk = true;
              const latest = salesRes.data?.data?.sales?.[0] as
                | { id?: string; invoiceNumber?: string; grandTotal?: number; customer?: { name?: string } | null }
                | undefined;
              const prevSaleId = get()._prevLastSaleId;
              if (latest?.id) {
                if (latest.id !== prevSaleId && prevSaleId !== '') {
                  const title = '🛒 Pesanan Baru Masuk!';
                  const body = `${latest.customer?.name || 'Pelanggan'} — Invoice #${latest.invoiceNumber || ''} (Rp ${Number(latest.grandTotal || 0).toLocaleString('id-ID')})`;
                  if (shouldSendNotif(get()._lastSaleNotifAt, title, body)) {
                    // WS-2: params membawa saleId juga (dulu hanya invoiceNumber)
                    // supaya ketukan notifikasi membuka DETAIL penjualan itu di
                    // History, bukan sekadar daftar yang difilter.
                    pending.push({ id: `local-sale-${latest.id}`, dedupKey: `sale-${latest.id}`, title, body, data: { screen: 'History', params: { saleId: latest.id, invoiceNumber: latest.invoiceNumber } } });
                    set({ _lastSaleNotifAt: Date.now(), _prevLastSaleId: latest.id });
                  }
                  // Ronde 3 (D-05): cooldown menahan bunyi — JANGAN majukan
                  // patokan, supaya penjualan ini tetap dibunyikan saat
                  // cooldown lewat (sebelumnya hilang selamanya).
                } else if (prevSaleId === '') {
                  set({ _prevLastSaleId: latest.id });
                }
              }
            }
          } catch (e) {
            console.warn('[Notification Store] Gagal cek penjualan baru:', e);
          }

          // 4. Stok rendah (1x per hari max)
          try {
            const stockRes = await api.get('/api/products?lowStock=true&limit=50');
            if (stockRes.data?.success || stockRes.data?.status === 'success') {
              anyBranchOk = true;
              const stockList = Array.isArray(stockRes.data?.data) ? stockRes.data.data : (stockRes.data?.data?.products || stockRes.data?.products || []);
              const count = Array.isArray(stockList) ? stockList.length : 0;
              if (count > 0) {
                const title = '📉 Stok Rendah!';
                const body = `${count} produk di bawah stok minimum. Segera lakukan pembelian.`;
                // Cooldown 1 hari untuk stok rendah (tidak perlu tiap 5 menit)
                const timeSinceLast = Date.now() - get()._lastStockNotifAt;
                if (timeSinceLast > 24 * 60 * 60 * 1000 && shouldSendNotif(get()._lastStockNotifAt, title, body)) {
                  // WS-2: kalau hanya 1 produk yang rendah, bawa productId-nya
                  // supaya ketukan notifikasi membuka DETAIL produk itu (bukan
                  // daftar umum). Kalau banyak, tetap buka daftar produk.
                  const singleProductId = count === 1 ? (stockList[0] as any)?.id : undefined;
                  const stockParams = singleProductId ? { productId: singleProductId } : {};
                  // Dedup per produk kalau hanya 1 produk (bukan per jumlah):
                  // kalau produknya berganti tapi jumlahnya tetap 1, kunci
                  // `low-stock-1` yang lama akan menelan notifikasi baru.
                  const stockDedupKey = singleProductId ? `low-stock-${singleProductId}` : `low-stock-${count}`;
                  pending.push({ dedupKey: stockDedupKey, title, body, data: { screen: 'Products', params: stockParams } });
                  set({ _lastStockNotifAt: Date.now() });
                }
              }
            }
          } catch (e) {
            console.warn('[Notification Store] Gagal cek stok rendah:', e);
          }

          // Coalescer: gabungkan bunyi jadi MAKSIMAL SATU per putaran polling.
          // Semua kejadian tetap masuk sebagai baris sendiri di pusat notifikasi;
          // kalau >1 kejadian, bunyikan satu notifikasi ringkasan saja.
          if (pending.length > 0) {
            const seenKeys = new Set<string>();
            const unique = pending.filter((p) => { if (seenKeys.has(p.dedupKey)) return false; seenKeys.add(p.dedupKey); return true; });
            for (const p of unique) {
              addNotif({ id: p.id, dedupKey: p.dedupKey, title: p.title, body: p.body, data: p.data });
            }
            if (unique.length === 1) {
              const p = unique[0];
              scheduleLocalNotification(p.title, p.body, { ...p.data, dedupKey: p.dedupKey }, 'masdar_channel_v3');
            } else {
              const clean = (t: string) => t.replace(/^[^\p{L}\p{N}]+/u, '').replace(/!$/, '');
              const summaryTitle = `🔔 ${unique.length} update baru`;
              const summaryBody = unique.map((p) => clean(p.title)).join(', ') + ' — ketuk untuk melihat.';
              // Ronde 3 (D-12): ringkasan hanya banner suara — tandai
              // kind 'system' supaya tidak jadi baris di pusat notifikasi.
              scheduleLocalNotification(summaryTitle, summaryBody, { screen: 'NotificationCenter', kind: 'system' }, 'masdar_channel_v3');
            }
          }

          if (anyBranchOk) {
            set({ lastFetched: Date.now() });
          }
        } catch (error) {
          console.warn('[Notification Store] Failed to fetch counts', error);
        } finally {
          set({ _fetchingCounts: false });
        }
      },

      resetBaselines: () => {
        lastDebtReminderSignature = null;
        set({ _prevLastSaleId: '', _prevOverdueDebts: -1, _prevPendingPurchases: -1, _prevOverdueDebtIds: '[]', _pendingDebtIds: '[]', _prevPendingPoIds: '[]', _pendingPoIds: '[]', _lastSaleNotifAt: 0, _lastDebtNotifAt: 0, _lastPoNotifAt: 0, _lastStockNotifAt: 0 });
      },

      startPolling: () => {
        if (get().isPolling) return;

        // Ronde 3 (S-N11): cabang `_prevWaPending` lama sudah mati
        // (kedua cabangnya melakukan hal yang sama) — langsung fetch.
        get().fetchCounts();

        // Interval setiap 60 detik (hemat baterai)
        intervalId = setInterval(() => {
          get().fetchCounts();
        }, 60000);

        // Pause saat background, resume saat aktif kembali
        appStateSubscription = AppState.addEventListener('change', (nextAppState) => {
          if (nextAppState === 'active') {
            if (!intervalId) {
              // App kembali aktif: fetch segera
              get().fetchCounts();
              intervalId = setInterval(() => get().fetchCounts(), 60000);
            }
          } else {
            if (intervalId) {
              clearInterval(intervalId);
              intervalId = null;
            }
          }
        });

        set({ isPolling: true });
      },

      stopPolling: () => {
        if (intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
        if (appStateSubscription) {
          appStateSubscription.remove();
          appStateSubscription = null;
        }
        set({ isPolling: false });
      },
    }),
    {
      name: 'notification-store-storage-v3', // bump version untuk reset
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        _prevOverdueDebts: state._prevOverdueDebts,
        _prevPendingPurchases: state._prevPendingPurchases,
        _prevOverdueDebtIds: state._prevOverdueDebtIds,
        _pendingDebtIds: state._pendingDebtIds,
        _prevPendingPoIds: state._prevPendingPoIds,
        _pendingPoIds: state._pendingPoIds,
        _lastDebtNotifAt: state._lastDebtNotifAt,
        _lastPoNotifAt: state._lastPoNotifAt,
        _lastStockNotifAt: state._lastStockNotifAt,
        _prevLastSaleId: state._prevLastSaleId,
        _lastSaleNotifAt: state._lastSaleNotifAt,
      }),
    }
  )
);
