import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius, Shadow } from '../constants/theme';
import { GlassCard, GradientButton } from '../components/ui';
import { DatePickerInput } from '../components/ui/DatePickerInput';
import { debtService, DebtPaymentPayload } from '../services/debt.service';
import { masterService } from '../services/master.service';
import { useSidebarStore } from '../stores/sidebar.store';
import { useAuthStore } from '../stores/auth.store';
import { useDebouncedValue } from '../utils/debounce';
import { getOrCreateIntent, clearIntent, stableFingerprint } from '../utils/intentKey';
import { parseRupiah } from '../utils/moneyInput';
import { formatCurrency } from '../utils/formatters';
import { AppToast } from '../utils/toast';

// Helper WITA Timezone formatting
// Guard tanggal invalid: new Date('rusak') tidak throw, tapi
// toLocaleDateString menghasilkan "Invalid Date" — tampilkan '-' saja.
const formatWitaDate = (dateString: string | null | undefined) => {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return '-';
  try {
    return d.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Makassar',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '-';
  }
};

// Versi singkat untuk baris tabel (tgl/bln/thn 2 digit, zona WITA).
const formatWitaDateShort = (dateString: string | null | undefined) => {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return '-';
  try {
    return d.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Makassar',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  } catch {
    return '-';
  }
};

const STATUS_CONFIG: Record<string, { color: string; bg: string; label: string; icon: string }> = {
  UNPAID: { color: Colors.error, bg: Colors.errorLight, label: 'Belum Lunas', icon: 'close-circle-outline' },
  PARTIAL: { color: Colors.warning, bg: Colors.warningLight, label: 'Dicicil', icon: 'hourglass-outline' },
  PAID: { color: Colors.success, bg: Colors.successLight, label: 'Lunas', icon: 'checkmark-circle-outline' },
  OVERDUE: { color: '#7F1D1D', bg: '#FEE2E2', label: 'Jatuh Tempo', icon: 'alert-circle-outline' },
};

const PAYMENT_LABEL: Record<string, string> = {
  CASH: 'Tunai',
  TRANSFER: 'Transfer',
  DEBIT_CARD: 'Kartu Debit',
  QRIS: 'QRIS',
};

export const DebtScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { openSidebar } = useSidebarStore();
  const { isAdmin } = useAuthStore();

  // Deep link (tbmasdarutama://utang?jenis=supplier|customer) bisa membawa
  // tab awal lewat route.params.tab.
  const tabParam = (t: unknown): 'customer' | 'supplier' | undefined =>
    t === 'customer' || t === 'supplier' ? t : undefined;
  const [activeTab, setActiveTab] = useState<'customer' | 'supplier'>(() => tabParam(route.params?.tab) ?? 'customer');

  // Kalau layar sudah terbuka lalu deep link lain masuk, params berubah —
  // pindah tab mengikuti param terbaru.
  useEffect(() => {
    const t = tabParam(route.params?.tab);
    if (t) setActiveTab(t);
  }, [route.params?.tab]);
  const [debts, setDebts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  // UI: gagal muat jangan tampil daftar kosong palsu — tampilkan pesan
  // gagal + tombol "Coba Lagi".
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  // QA fix m-24: pencarian di-debounce 300ms supaya tidak memanggil API
  // di setiap ketikan.
  const debouncedSearch = useDebouncedValue(search, 300);

  // Auto-filter berdasarkan ref nama / customer dari notifikasi
  useEffect(() => {
    const searchParam = route.params?.search || route.params?.customerName;
    if (searchParam) {
      setSearch(searchParam);
    }
    // Ronde 3 (D-03): notifikasi utang jatuh tempo membuka layar ini
    // dengan filter OVERDUE — sebelumnya param status dibuang dan tap
    // notifikasi hanya membuka daftar tanpa filter.
    const statusParam = route.params?.status;
    if (typeof statusParam === 'string' && statusParam) {
      setStatusFilter(statusParam);
    }
  }, [route.params?.search, route.params?.customerName, route.params?.status]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  // Ronde 3 (F-09): rentang tanggal akhir < awal tidak valid — tampilkan
  // peringatan dan jangan memfilter (daftar kosong tanpa penjelasan
  // membuat pengguna mengira tidak ada tagihan).
  const dateRangeInvalid = Boolean(startDate && endDate && endDate < startDate);

  // Repayment Modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [selectedDebt, setSelectedDebt] = useState<any | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'TRANSFER' | 'DEBIT_CARD' | 'QRIS'>('CASH');
  const [payNotes, setPayNotes] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);
  // Ronde 3 (LOG-B): kunci niat bayar kini dipersist via `intentKey`
  // (AsyncStorage) + fingerprint isi — lihat `handlePaySubmit`.

  // Detail Modal (pola tabel TransactionHistoryScreen, Nov 2026): baris
  // tabel hanya menampilkan info paling penting; semua info lengkap ada
  // di modal detail per baris. State ini terpisah dari selectedDebt yang
  // dipakai modal bayar, supaya modal bayar tidak terganggu.
  const [detailDebt, setDetailDebt] = useState<any | null>(null);
  const [showDetail, setShowDetail] = useState(false);

  // Stats summaries
  const [totalDebtSummary, setTotalDebtSummary] = useState(0);
  const [totalPaidSummary, setTotalPaidSummary] = useState(0);
  const [totalRemainingSummary, setTotalRemainingSummary] = useState(0);

  // ── Paging daftar hutang (Nov 2026) ───────────────────────────────────
  // Sama seperti daftar DO: backend saat ini MENGABAIKAN page/limit, jadi
  // hybrid — kirim page+limit; kalau halaman 1 mengembalikan LEBIH dari
  // limit, berarti backend mengabaikan paging: simpan semua di ref dan iris
  // client-side lewat onEndReached.
  const DEBT_PAGE_SIZE = 30;
  const [debtHasMore, setDebtHasMore] = useState(false);
  const [debtLoadingMore, setDebtLoadingMore] = useState(false);
  const debtPageRef = useRef(1);
  const debtServerPagedRef = useRef<boolean | null>(null);
  const debtAllRef = useRef<any[]>([]);

  /** Filter tanggal (client-side, seperti sebelumnya) + hitung total ringkasan. */
  const applyDebtFilterAndTotals = (list: any[]) => {
    let finalData = list;
    // Ronde 3 (F-09): rentang tidak valid -> jangan memfilter; daftar
    // kosong tanpa penjelasan lebih menyesatkan daripada tanpa filter.
    const rangeInvalid = Boolean(startDate && endDate && endDate < startDate);
    if ((startDate || endDate) && !rangeInvalid) {
      finalData = finalData.filter((d: any) => {
        const txDate = new Date(d.createdAt);
        if (startDate && txDate < startDate) return false;
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          if (txDate > end) return false;
        }
        return true;
      });
    }
    let totalDebt = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    finalData.forEach((d: any) => {
      totalDebt += Number(d.totalDebt || 0);
      totalPaid += Number(d.paidAmount || 0);
      totalRemaining += Number(d.remainingDebt || 0);
    });
    setTotalDebtSummary(totalDebt);
    setTotalPaidSummary(totalPaid);
    setTotalRemainingSummary(totalRemaining);
    return finalData;
  };

  /** Terapkan hasil fetch halaman 1 ke state paging. */
  const applyDebtFirstPage = (items: any[]) => {
    debtPageRef.current = 1;
    if (items.length > DEBT_PAGE_SIZE) {
      // Backend mengabaikan page/limit — mode client-side.
      debtServerPagedRef.current = false;
      debtAllRef.current = items;
      const filtered = applyDebtFilterAndTotals(items);
      setDebts(filtered.slice(0, DEBT_PAGE_SIZE));
      setDebtHasMore(filtered.length > DEBT_PAGE_SIZE);
    } else {
      debtServerPagedRef.current = true;
      debtAllRef.current = [];
      const filtered = applyDebtFilterAndTotals(items);
      setDebts(filtered);
      setDebtHasMore(filtered.length === DEBT_PAGE_SIZE);
    }
  };

  /** Muat halaman berikut (dipanggil FlatList onEndReached). */
  const loadMoreDebts = async () => {
    if (loading || debtLoadingMore || !debtHasMore) return;
    if (debtServerPagedRef.current === false) {
      // Mode client-side: iris dari data yang sudah di-fetch semua.
      const nextPage = debtPageRef.current + 1;
      const filtered = applyDebtFilterAndTotals(debtAllRef.current);
      setDebts(filtered.slice(0, nextPage * DEBT_PAGE_SIZE));
      debtPageRef.current = nextPage;
      setDebtHasMore(filtered.length > nextPage * DEBT_PAGE_SIZE);
      return;
    }
    setDebtLoadingMore(true);
    try {
      const fetcher = activeTab === 'customer'
        ? debtService.getCustomerDebts
        : debtService.getSupplierDebts;
      const res = await fetcher({
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        page: debtPageRef.current + 1,
        limit: DEBT_PAGE_SIZE,
      });
      if (res.success && res.data) {
        const items = res.data as any[];
        // WS-3 (paket ke-5): sama seperti DO — backend mengabaikan
        // page/limit, jadi kalau total tagihan pas 30, halaman berikut
        // mengembalikan 30 baris YANG SAMA dan daftar jadi ganda tanpa
        // henti tiap scroll. Saring id yang sudah tampil; kalau tidak ada
        // yang baru, berarti sudah habis.
        const seenIds = new Set(debts.map((d: any) => d.id));
        const freshItems = items.filter((d: any) => !seenIds.has(d.id));
        if (freshItems.length === 0) {
          setDebtHasMore(false);
          return;
        }
        const accumulated = [...debts, ...freshItems];
        setDebts(applyDebtFilterAndTotals(accumulated));
        debtPageRef.current += 1;
        setDebtHasMore(freshItems.length === DEBT_PAGE_SIZE);
      }
    } catch (e) {
      console.warn('[DEBT] Error loading more debts:', e);
    } finally {
      setDebtLoadingMore(false);
    }
  };

  const fetchDebts = useCallback(async (isSilent = false) => {
    if (!isSilent) setLoading(true);
    setLoadError(false);
    try {
      let res;
      if (activeTab === 'customer') {
        res = await debtService.getCustomerDebts({
          search: debouncedSearch || undefined,
          status: statusFilter || undefined,
          page: 1,
          limit: DEBT_PAGE_SIZE,
        });
      } else {
        res = await debtService.getSupplierDebts({
          search: debouncedSearch || undefined,
          status: statusFilter || undefined,
          page: 1,
          limit: DEBT_PAGE_SIZE,
        });
      }

      if (res.success && res.data) {
        // Paging hybrid (Nov 2026): applyDebtFirstPage mendeteksi apakah
        // backend mem-page server-side atau mengabaikan page/limit.
        applyDebtFirstPage(res.data as any[]);
      } else {
        setLoadError(true);
      }
    } catch (e) {
      console.warn('[DEBT] Error loading debts:', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeTab, debouncedSearch, statusFilter, startDate, endDate]);

  // QA fix m-23: sebelumnya ada useEffect kedua yang juga memanggil
  // fetchDebts() dengan dependensi hampir sama, sehingga layar ini
  // memanggil API 2x setiap kali dibuka / filter berubah. useFocusEffect
  // di bawah ini sudah mencakup mount + kembali fokus, jadi cukup satu.
  useFocusEffect(
    useCallback(() => {
      fetchDebts();
    }, [fetchDebts])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchDebts(true);
  };

  const handleOpenPayModal = (debt: any) => {
    setSelectedDebt(debt);
    // Ronde 3 (F-19): remainingDebt bisa null — String(null) = "null"
    // lalu tampil sebagai "null" di input. Kosongkan saja bila tak ada.
    const remaining = Number(debt.remainingDebt);
    setPayAmount(Number.isFinite(remaining) ? String(Math.round(remaining)) : '');
    setPayMethod('CASH');
    setPayNotes('');
    setShowPayModal(true);
  };

  const handlePaySubmit = async () => {
    // Ronde 3 (M-12): guard di dalam fungsi, bukan hanya di tombol —
    // dua ketukan cepat tetap hanya memproses satu pembayaran.
    if (submittingPayment) return;
    // Ronde 3 (M-15/F-23): "100.000" = Rp 100.000 (bukan Rp 100);
    // huruf/pecahan/negatif ditolak sebelum terkirim.
    const amountNum = parseRupiah(payAmount);
    if (amountNum === null || amountNum <= 0) {
      AppToast.info('Perhatian', 'Masukkan jumlah pembayaran yang valid (angka Rupiah bulat, mis. 100000).');
      return;
    }

    // Ronde 3 (F-19): remainingDebt bisa null/undefined — cek hanya bila
    // nilainya ada; bila tidak ada, serahkan ke server (jangan crash di
    // .toLocaleString() pada null).
    const remainingNum = Number(selectedDebt.remainingDebt);
    if (Number.isFinite(remainingNum) && amountNum > remainingNum) {
      Alert.alert(
        'Perhatian',
        `Pembayaran melebihi sisa tagihan (Maksimal ${formatCurrency(remainingNum)}).`
      );
      return;
    }

    setSubmittingPayment(true);
    try {
      // Ronde 3 (LOG-B): kunci niat dipersist + fingerprint isi; tanggal
      // bayar dicatat SEKALI per niat (di `extra`) supaya retry tidak
      // mengubah isi payload dan tidak selalu 409.
      const intent = await getOrCreateIntent(
        'debt-pay',
        stableFingerprint({
          type: activeTab,
          debtId: selectedDebt.id,
          amount: amountNum,
          paymentMethod: payMethod,
          notes: payNotes || undefined,
        }),
        { paymentDate: new Date().toISOString() },
      );
      const payload: DebtPaymentPayload = {
        type: activeTab,
        debtId: selectedDebt.id,
        amount: amountNum,
        paymentMethod: payMethod,
        paymentDate: intent.extra?.paymentDate || new Date().toISOString(),
        notes: payNotes || `Cicilan via Mobile App: ${PAYMENT_LABEL[payMethod]}`,
        idempotencyKey: intent.key,
      };

      const res = await debtService.payDebt(payload);
      if (res.success) {
        await clearIntent('debt-pay');
        Alert.alert('Sukses', `Pembayaran sebesar Rp ${amountNum.toLocaleString('id-ID')} berhasil dicatat!`);
        setShowPayModal(false);
        fetchDebts();
      } else {
        AppToast.error('Gagal', res.error || 'Terjadi kesalahan saat mencatat cicilan.');
      }
    } catch (e) {
      AppToast.error('Error', 'Gagal memproses pembayaran utang.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const openDetail = (debt: any) => {
    setDetailDebt(debt);
    setShowDetail(true);
  };

  // Dari modal detail: tutup detail dulu, lalu buka modal bayar yang sama
  // seperti sebelumnya (tidak ada perubahan logika pembayaran).
  const handlePayFromDetail = (debt: any) => {
    setShowDetail(false);
    handleOpenPayModal(debt);
  };

  // Pola tabel TransactionHistoryScreen: satu baris = info paling penting
  // saja (tanggal, no. tagihan, nama, sisa, status), zebra striping,
  // ketuk baris untuk membuka modal detail lengkap.
  const renderDebtRow = ({ item, index }: { item: any; index: number }) => {
    const status = STATUS_CONFIG[item.status] || STATUS_CONFIG.UNPAID;
    const name = activeTab === 'customer' ? item.customer?.name : item.supplier?.name;
    const isEven = index % 2 === 0;

    return (
      <TouchableOpacity
        onPress={() => openDetail(item)}
        activeOpacity={0.7}
        style={[styles.tableRow, isEven && styles.tableRowEven]}
      >
        <Text style={[styles.tableCell, { flex: 1.1 }]} numberOfLines={1}>
          {formatWitaDateShort(item.createdAt)}
        </Text>
        <Text style={[styles.tableCell, { flex: 2, fontWeight: 'bold' }]} numberOfLines={1}>
          {item.debtNumber}
        </Text>
        <Text style={[styles.tableCell, { flex: 2.4 }]} numberOfLines={1}>
          {name || 'Umum'}
        </Text>
        <Text
          style={[styles.tableCell, { flex: 2.3, textAlign: 'right', fontWeight: 'bold', color: Colors.error }]}
          numberOfLines={1}
        >
          {Number(item.remainingDebt || 0).toLocaleString('id-ID')}
        </Text>
        <View style={{ flex: 1.7, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.statusBadgeSm, { backgroundColor: status.bg }]}>
            <Text style={[styles.statusTextSm, { color: status.color }]} numberOfLines={1} adjustsFontSizeToFit>
              {status.label}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  // Ada filter aktif? Dipakai teks kosong yang jujur (bukan "tidak ada
  // tagihan" padahal hanya filter yang tidak cocok).
  const hasActiveFilter = search !== '' || statusFilter !== '' || !!startDate || !!endDate;

  return (
    <SafeAreaView style={styles.container}>
      {/* Premium Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={openSidebar}
          style={styles.menuButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Buka menu"
        >
          <Ionicons name="menu-outline" size={26} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>UTANG & PIUTANG</Text>
        <View style={{ width: 44 }} />
      </View>

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'customer' && styles.tabActive]}
          onPress={() => {
            setActiveTab('customer');
            setStatusFilter('');
          }}
        >
          <Ionicons
            name="people-outline"
            size={18}
            color={activeTab === 'customer' ? '#FFFFFF' : Colors.textSecondary}
          />
          <Text style={[styles.tabLabel, activeTab === 'customer' && styles.tabLabelActive]}>
            Piutang Pelanggan
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'supplier' && styles.tabActive]}
          onPress={() => {
            setActiveTab('supplier');
            setStatusFilter('');
          }}
        >
          <Ionicons
            name="business-outline"
            size={18}
            color={activeTab === 'supplier' ? '#FFFFFF' : Colors.textSecondary}
          />
          <Text style={[styles.tabLabel, activeTab === 'supplier' && styles.tabLabelActive]}>
            Utang Supplier
          </Text>
        </TouchableOpacity>
      </View>

      {/* Top Stats Cards */}
      <View style={styles.summaryContainer}>
        <GlassCard padding={12} style={styles.summaryCard} tinted>
          <Text style={styles.summaryTitle}>Total Tagihan</Text>
          <Text style={styles.summaryAmount} numberOfLines={1} adjustsFontSizeToFit>
            Rp {totalDebtSummary.toLocaleString('id-ID')}
          </Text>
        </GlassCard>
        <GlassCard padding={12} style={StyleSheet.flatten([styles.summaryCard, { flex: 1.1 }])}>
          <Text style={[styles.summaryTitle, { color: Colors.error }]}>Sisa {activeTab === 'customer' ? 'Piutang' : 'Utang'}</Text>
          <Text style={[styles.summaryAmount, { color: Colors.error }]} numberOfLines={1} adjustsFontSizeToFit>
            Rp {totalRemainingSummary.toLocaleString('id-ID')}
          </Text>
        </GlassCard>
      </View>
      {/* Ronde 3 (F-04): total ringkasan hanya dihitung dari tagihan yang
          sudah dimuat — kalau masih ada halaman berikut, beri tahu supaya
          kasir tidak mengira total ini total keseluruhan. */}
      {debtHasMore ? (
        <Text style={{ paddingHorizontal: Spacing.lg, color: Colors.textSecondary, fontSize: FontSize.sm, marginBottom: Spacing.sm }}>
          * Total di atas dihitung dari tagihan yang sudah dimuat. Gulir ke bawah untuk memuat sisanya.
        </Text>
      ) : null}

      {/* Search and Filters — 2 baris: baris 1 pencarian lebar penuh,
          baris 2 filter tanggal, supaya tidak sempit di layar 360px. */}
      <View style={styles.filterBar}>
        <View style={{ paddingHorizontal: Spacing.lg, marginBottom: Spacing.sm }}>
          <View style={[styles.searchWrapper, { marginHorizontal: 0, marginBottom: 0 }]}>
            <Ionicons name="search-outline" size={18} color={Colors.textTertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder={`Cari nama / nomor...`}
              placeholderTextColor={Colors.textTertiary}
              value={search}
              onChangeText={setSearch}
              onSubmitEditing={() => fetchDebts()}
              returnKeyType="search"
              accessible
              accessibilityLabel="Cari nama atau nomor tagihan"
            />
            {search ? (
              <TouchableOpacity
                onPress={() => setSearch('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Hapus pencarian"
              >
                <Ionicons name="close-circle" size={18} color={Colors.textTertiary} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: Spacing.sm, paddingHorizontal: Spacing.lg, marginBottom: Spacing.sm }}>
          <View style={{ flex: 1 }}>
            <DatePickerInput
              value={startDate}
              onChange={setStartDate}
              placeholder="Dari Tgl"
              compact={true}
            />
          </View>
          <View style={{ flex: 1 }}>
            <DatePickerInput
              value={endDate}
              onChange={setEndDate}
              placeholder="s/d Tgl"
              compact={true}
            />
          </View>
        </View>
        {/* Ronde 3 (F-09): beri tahu rentang tidak valid; filter tanggal
            dilewati sampai pengguna memperbaikinya. */}
        {dateRangeInvalid ? (
          <Text style={{ paddingHorizontal: Spacing.lg, color: Colors.error, fontSize: FontSize.sm, marginBottom: Spacing.sm }}>
            Tanggal akhir lebih awal dari tanggal awal — filter tanggal tidak dipakai sampai diperbaiki.
          </Text>
        ) : null}
        
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={styles.statusScroll} contentContainerStyle={styles.statusContent}>
          {[
            { value: '', label: 'Semua' },
            { value: 'UNPAID', label: 'Belum Lunas' },
            { value: 'PARTIAL', label: 'Dicicil' },
            { value: 'PAID', label: 'Lunas' },
            // QA fix m-22: chip filter OVERDUE (Jatuh Tempo) — status ini
            // ada di backend (DebtStatus.OVERDUE) tapi tidak bisa dipilih.
            { value: 'OVERDUE', label: 'Jatuh Tempo' },
          ].map((item) => (
            <TouchableOpacity
              key={item.value}
              style={[styles.filterChip, statusFilter === item.value && styles.filterChipActive]}
              onPress={() => setStatusFilter(item.value)}
            >
              <Text style={[styles.filterChipText, statusFilter === item.value && styles.filterChipTextActive]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Main List */}
      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={Colors.primaryStart} />
          <Text style={styles.loadingText}>Memuat data utang piutang...</Text>
        </View>
      ) : loadError && debts.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyTitle}>Gagal memuat tagihan</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <GradientButton
            title="Coba Lagi"
            onPress={() => fetchDebts()}
            size="sm"
            style={{ marginTop: Spacing.sm }}
          />
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Header Tabel — pola TransactionHistoryScreen */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, { flex: 1.1 }]} numberOfLines={1}>Tgl</Text>
            <Text style={[styles.tableHeaderText, { flex: 2 }]} numberOfLines={1}>No. Tagihan</Text>
            <Text style={[styles.tableHeaderText, { flex: 2.4 }]} numberOfLines={1}>
              {activeTab === 'customer' ? 'Pelanggan' : 'Supplier'}
            </Text>
            <Text style={[styles.tableHeaderText, { flex: 2.3, textAlign: 'right' }]} numberOfLines={1}>Sisa (Rp)</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.7, textAlign: 'center' }]} numberOfLines={1}>Status</Text>
          </View>

          <FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
            data={debts}
            keyExtractor={(item) => item.id}
            renderItem={renderDebtRow}
            contentContainerStyle={styles.listContent}
            onEndReached={loadMoreDebts}
            onEndReachedThreshold={0.5}
            ListFooterComponent={
              debtLoadingMore ? (
                <View style={{ paddingVertical: Spacing.md, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={Colors.primaryStart} />
                </View>
              ) : null
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={Colors.primaryStart}
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="journal-outline" size={48} color={Colors.textTertiary} />
                <Text style={styles.emptyTitle}>
                  {hasActiveFilter ? 'Tidak ditemukan' : 'Tidak ada tagihan'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {hasActiveFilter
                    ? 'Coba kata kunci atau filter lain.'
                    : 'Semua transaksi kredit lunas atau belum ada tagihan.'}
                </Text>
              </View>
            }
          />
        </View>
      )}

      {/* ── DETAIL TAGIHAN MODAL (pola TransactionHistoryScreen) ── */}
      {/* Semua info yang dulu tampil di kartu kini tampil lengkap di sini,
          supaya baris tabel tetap lega. Tidak ada info yang dihapus. */}
      <Modal visible={showDetail} animationType="slide" onRequestClose={() => setShowDetail(false)}>
        <SafeAreaView style={styles.detailContainer}>
          <View style={styles.detailHeader}>
            <TouchableOpacity
              onPress={() => setShowDetail(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.detailHeaderTitle}>Detail Tagihan</Text>
            <View style={{ width: 24 }} />
          </View>

          {detailDebt ? (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.detailContent, { flexGrow: 1 }]}>
              {/* Nomor tagihan + tanggal + status + no. dokumen */}
              <GlassCard padding={20} style={styles.detailDebtCard} tinted>
                <Text style={styles.detailDebtNo} numberOfLines={1}>{detailDebt.debtNumber}</Text>
                <Text style={styles.detailDateBig}>{formatWitaDate(detailDebt.createdAt)}</Text>
                <View style={styles.detailStatusRow}>
                  {(() => {
                    const s = STATUS_CONFIG[detailDebt.status] || STATUS_CONFIG.UNPAID;
                    return (
                      <View style={[styles.statusBadge, { backgroundColor: s.bg }]}>
                        <Ionicons name={s.icon as any} size={12} color={s.color} />
                        <Text style={[styles.statusText, { color: s.color }]}>{s.label}</Text>
                      </View>
                    );
                  })()}
                  <Text style={styles.detailDocRef} numberOfLines={1}>
                    {activeTab === 'customer' ? 'No. Invoice' : 'No. PO'}: {activeTab === 'customer'
                      ? detailDebt.sale?.invoiceNumber || '-'
                      : detailDebt.purchase?.poNumber || '-'}
                  </Text>
                </View>
              </GlassCard>

              {/* Pelanggan / Supplier */}
              <GlassCard padding={16} style={styles.detailSection}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>
                    {activeTab === 'customer' ? 'Pelanggan' : 'Supplier'}
                  </Text>
                  <Text style={styles.detailValue} numberOfLines={1}>
                    {activeTab === 'customer'
                      ? detailDebt.customer?.name || 'Umum'
                      : detailDebt.supplier?.name || 'Umum'}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Kode</Text>
                  <Text style={styles.detailValue}>
                    {activeTab === 'customer'
                      ? detailDebt.customer?.code || '-'
                      : detailDebt.supplier?.code || '-'}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Telepon</Text>
                  <Text style={styles.detailValue}>
                    {activeTab === 'customer'
                      ? detailDebt.customer?.phone || '-'
                      : detailDebt.supplier?.phone || '-'}
                  </Text>
                </View>
              </GlassCard>

              {/* Tanggal */}
              <GlassCard padding={16} style={styles.detailSection}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Tanggal Transaksi</Text>
                  <Text style={styles.detailValue}>{formatWitaDate(detailDebt.createdAt)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Jatuh Tempo</Text>
                  <Text
                    style={[
                      styles.detailValue,
                      detailDebt.status === 'OVERDUE' && { color: Colors.error, fontWeight: 'bold' },
                    ]}
                  >
                    {formatWitaDate(detailDebt.dueDate)}
                  </Text>
                </View>
              </GlassCard>

              {/* Ringkasan angka — sama persis seperti di kartu lama */}
              <GlassCard padding={16} style={styles.detailSummaryCard}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Total Tagihan</Text>
                  <Text style={styles.detailValue}>
                    Rp {Number(detailDebt.totalDebt || 0).toLocaleString('id-ID')}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Sudah Dibayar</Text>
                  <Text style={[styles.detailValue, { color: Colors.success }]}>
                    Rp {Number(detailDebt.paidAmount || 0).toLocaleString('id-ID')}
                  </Text>
                </View>
                <View style={[styles.detailRow, styles.grandTotalRow]}>
                  <Text style={styles.grandTotalLabel}>Sisa Tagihan</Text>
                  <Text style={[styles.grandTotalVal, { color: Colors.error }]}>
                    Rp {Number(detailDebt.remainingDebt || 0).toLocaleString('id-ID')}
                  </Text>
                </View>
              </GlassCard>

              {/* Riwayat pembayaran / cicilan */}
              <Text style={styles.itemsLabel}>Riwayat Pembayaran</Text>
              {(detailDebt.payments || []).length > 0 ? (
                (detailDebt.payments || []).map((p: any) => (
                  <GlassCard key={p.id || `${p.paymentDate}-${p.amount}`} padding={12} style={styles.paymentCard}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailValue}>{formatWitaDate(p.paymentDate)}</Text>
                      <Text style={styles.detailValue}>
                        Rp {Number(p.amount || 0).toLocaleString('id-ID')}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        {PAYMENT_LABEL[p.paymentMethod] || p.paymentMethod}
                        {p.admin?.name ? ` • ${p.admin.name}` : ''}
                      </Text>
                    </View>
                    {p.notes ? (
                      <Text style={styles.paymentNotes}>{p.notes}</Text>
                    ) : null}
                  </GlassCard>
                ))
              ) : (
                <GlassCard padding={12} style={styles.paymentCard}>
                  <Text style={styles.detailLabel}>Belum ada pembayaran.</Text>
                </GlassCard>
              )}

              {/* Catatan tagihan (utang supplier) */}
              {detailDebt.notes ? (
                <GlassCard padding={12} style={styles.notesCard}>
                  <Text style={styles.notesLabel}>Catatan:</Text>
                  <Text style={styles.notesText}>{detailDebt.notes}</Text>
                </GlassCard>
              ) : null}

              {/* QA fix M-39: tombol Bayar Cicilan hanya untuk ADMIN/SUPER_ADMIN.
                  Backend selalu menolak (403) kalau kasir yang membayar, jadi
                  tombolnya disembunyikan dari kasir supaya tidak menyesatkan.
                  Pindah dari kartu ke modal detail; syarat & aksi sama. */}
              {isAdmin() && detailDebt.remainingDebt > 0 && (
                <View style={{ marginTop: Spacing.xl, marginBottom: Spacing['3xl'] }}>
                  <GradientButton
                    title="Bayar Cicilan / Pelunasan"
                    onPress={() => handlePayFromDetail(detailDebt)}
                    variant="success"
                    fullWidth
                  />
                </View>
              )}
            </ScrollView>
          ) : null}
        </SafeAreaView>
      </Modal>

      {/* Repayment Payment Modal */}
      <Modal
        visible={showPayModal}
        animationType="slide"
        transparent
        onRequestClose={() => setShowPayModal(false)}
      >
        <View style={styles.modalOverlay}>
          {/* Ketuk latar gelap untuk menutup lembar bayar */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowPayModal(false)}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Tutup lembar bayar"
          />
          <SafeAreaView edges={['bottom']} style={styles.paySheetSafe}>
            <GlassCard padding={24} intensity={70} style={styles.paySheet}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Catat Pembayaran</Text>
                <TouchableOpacity
                  onPress={() => setShowPayModal(false)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Tutup"
                >
                  <Ionicons name="close" size={24} color={Colors.textPrimary} />
                </TouchableOpacity>
              </View>

              {selectedDebt && (
                <KeyboardAvoidingView
                  behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                  style={{ flex: 1 }}
                >
                  <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={[styles.modalScroll, { flexGrow: 1 }]}
                    keyboardShouldPersistTaps="handled"
                  >
                <View style={styles.modalSummary}>
                  <Text style={styles.modalSumLabel}>Sisa Tagihan Saat Ini</Text>
                  <Text style={styles.modalSumVal} numberOfLines={1} adjustsFontSizeToFit>
                    {formatCurrency(Number(selectedDebt.remainingDebt) || 0)}
                  </Text>
                </View>

                {/* Amount input */}
                <Text style={styles.inputLabel}>Jumlah Bayar / Cicilan (Rp)</Text>
                <TextInput
                  style={styles.payInput}
                  keyboardType="numeric"
                  placeholder="Masukkan nominal bayar"
                  placeholderTextColor={Colors.textTertiary}
                  value={payAmount}
                  onChangeText={setPayAmount}
                  returnKeyType="done"
                  accessible
                  accessibilityLabel="Jumlah Bayar atau Cicilan dalam Rupiah"
                />
                {/* Teks bantu: jumlah yang diketik dalam format Rupiah,
                    supaya kasir bisa cek ketikannya sebelum menyimpan. */}
                {(() => {
                  const hint = parseRupiah(payAmount);
                  return hint !== null ? (
                    <Text style={styles.amountHint}>
                      Rp {hint.toLocaleString('id-ID')}
                    </Text>
                  ) : null;
                })()}

                {/* Method selector */}
                <Text style={styles.inputLabel}>Metode Pembayaran</Text>
                <View style={styles.methodGrid}>
                  {(['CASH', 'TRANSFER', 'DEBIT_CARD', 'QRIS'] as const).map((m) => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.methodBtn, payMethod === m && styles.methodBtnActive]}
                      onPress={() => setPayMethod(m)}
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={`Metode pembayaran ${PAYMENT_LABEL[m]}`}
                      accessibilityState={{ selected: payMethod === m }}
                    >
                      <Text style={[styles.methodBtnText, payMethod === m && styles.methodBtnTextActive]}>
                        {PAYMENT_LABEL[m]}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Notes */}
                <Text style={styles.inputLabel}>Catatan Pembayaran (Opsional)</Text>
                <TextInput
                  style={[styles.payInput, { height: 60, textAlignVertical: 'top', paddingVertical: 8 }]}
                  multiline
                  numberOfLines={3}
                  placeholder="Contoh: Cicilan ke-2 transfer lunas"
                  placeholderTextColor={Colors.textTertiary}
                  value={payNotes}
                  onChangeText={setPayNotes}
                  returnKeyType="done"
                  accessible
                  accessibilityLabel="Catatan Pembayaran, opsional"
                />

                {/* Confirm Pay Button */}
                <View style={{ marginTop: 20 }}>
                  {submittingPayment ? (
                    <ActivityIndicator size="small" color={Colors.primaryStart} />
                  ) : (
                    <GradientButton
                      title="Proses Bayar & Update Laporan"
                      onPress={handlePaySubmit}
                      variant="success"
                      fullWidth
                    />
                  )}
                </View>
                  </ScrollView>
                </KeyboardAvoidingView>
              )}
            </GlassCard>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  // Koordinator (26 Nov 2026): container transparan supaya background kaca app-wide (AppBackground di App.tsx) terlihat di layar ini juga.
  container: { flex: 1, backgroundColor: 'transparent' },
  // Header
  header: {
    flexDirection: 'row',
    height: 60,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  menuButton: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.extrabold,
    color: Colors.textPrimary,
    letterSpacing: 1,
  },
  // Tabs
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    gap: 8,
  },
  tabActive: {
    borderBottomWidth: 3,
    borderColor: Colors.primaryStart,
    backgroundColor: Colors.primaryStart + '10',
  },
  tabLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
  },
  tabLabelActive: {
    color: Colors.primaryStart,
    fontWeight: FontWeight.extrabold,
  },
  // Summaries
  summaryContainer: {
    flexDirection: 'row',
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  summaryCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 70,
  },
  summaryTitle: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
  },
  summaryAmount: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.extrabold,
    color: Colors.textPrimary,
  },
  // Search & filters
  filterBar: {
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingTop: Spacing.sm,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceLight,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    height: 40,
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.sm,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.sm,
  },
  statusScroll: {
    paddingBottom: Spacing.sm,
  },
  statusContent: {
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  filterChip: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 5,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterChipActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  filterChipText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  // Tabel — pola TransactionHistoryScreen: header kolom + baris zebra,
  // teks singkat satu baris, detail lengkap di modal per baris.
  tableContainer: { flex: 1 },
  listContent: {
    paddingBottom: Spacing.xl,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  tableHeaderText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 12,
    backgroundColor: Colors.background,
    borderBottomWidth: 1,
    borderColor: Colors.border + '80',
  },
  tableRowEven: {
    backgroundColor: Colors.surface,
  },
  tableCell: {
    fontSize: 12,
    color: Colors.textPrimary,
  },
  statusBadgeSm: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTextSm: { fontSize: 9, fontWeight: 'bold' },
  // Modal detail — pola TransactionHistoryScreen
  detailContainer: { flex: 1, backgroundColor: Colors.background },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.lg,
  },
  detailHeaderTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  detailContent: { padding: Spacing.lg, gap: Spacing.md },
  detailDebtCard: { alignItems: 'flex-start', gap: 4 },
  detailDebtNo: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: Colors.primaryStart },
  detailDateBig: { fontSize: FontSize.sm, color: Colors.textSecondary },
  detailStatusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: 4 },
  detailDocRef: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    fontWeight: FontWeight.medium,
  },
  detailSection: { gap: 8 },
  detailSummaryCard: { gap: 4 },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  detailLabel: { fontSize: FontSize.sm, color: Colors.textTertiary },
  detailValue: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textPrimary, flexShrink: 1 },
  grandTotalRow: {
    borderTopWidth: 1,
    borderColor: Colors.border,
    paddingTop: Spacing.sm,
    marginTop: 4,
  },
  grandTotalLabel: { fontSize: FontSize.md, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  grandTotalVal: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: Colors.primaryStart },
  itemsLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginTop: Spacing.sm,
  },
  paymentCard: {},
  paymentNotes: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
  notesCard: {},
  notesLabel: { fontSize: FontSize.xs, color: Colors.textTertiary, fontWeight: FontWeight.bold },
  notesText: { fontSize: FontSize.sm, color: Colors.textPrimary, marginTop: 4 },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  statusText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
  },
  // Empty
  loadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 40,
  },
  loadingText: {
    color: Colors.textSecondary,
    fontSize: FontSize.sm,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 48,
    gap: 12,
    marginTop: 20,
  },
  emptyTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  emptyDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  // Modal pay sheet
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: Colors.overlay,
  },
  // Pembungkus lembar bayar: tinggi dibatasi 90% layar supaya isi yang
  // panjang bisa di-scroll di dalam kartu, bukan meluber keluar layar.
  paySheetSafe: {
    width: '100%',
    maxHeight: '90%',
  },
  paySheet: {
    flex: 1,
    borderTopLeftRadius: BorderRadius['2xl'],
    borderTopRightRadius: BorderRadius['2xl'],
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingBottom: Spacing.md,
    marginBottom: Spacing.md,
  },
  modalTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.extrabold,
    color: Colors.textPrimary,
  },
  modalScroll: {
    gap: Spacing.md,
    paddingBottom: Spacing.xl,
  },
  modalSummary: {
    alignItems: 'center',
    backgroundColor: Colors.errorLight,
    padding: 16,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.error + '15',
  },
  modalSumLabel: {
    fontSize: FontSize.xs,
    color: Colors.error,
    fontWeight: FontWeight.bold,
    textTransform: 'uppercase',
  },
  modalSumVal: {
    fontSize: FontSize.xl,
    fontWeight: '900',
    color: Colors.error,
    marginTop: 4,
  },
  inputLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
  },
  payInput: {
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 46,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.sm,
    color: Colors.textPrimary,
  },
  // Teks bantu di bawah field jumlah: jumlah ketikan dalam format Rupiah.
  amountHint: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    marginTop: 4,
  },
  methodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  methodBtn: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodBtnActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  methodBtnText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.semibold,
  },
  methodBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.extrabold,
  },
});
