/**
 * TransactionHistoryScreen — Riwayat transaksi lengkap dengan filter,
 * detail per invoice, status pembayaran, dan cetak invoice.
 */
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
  Share,
  TouchableWithoutFeedback,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard, GradientButton } from '../components/ui';
import { DatePickerInput } from '../components/ui/DatePickerInput';
import { ProofImageUploader } from '../components/ui/ProofImageUploader';
import { salesService } from '../services/sales.service';
import { toLocalDateString } from '../utils/dates';
import type { Sale, PaymentMethod, SaleStatus } from '../types';
import { printInvoice, shareInvoicePdf } from '../utils/invoicePdf';
import { useRoute, useFocusEffect, useNavigation } from '@react-navigation/native';
import { AppToast } from '../utils/toast';
import { useNotificationCenterStore } from '../stores/notificationCenter.store';
import * as Clipboard from 'expo-clipboard';
import * as LocalAuthentication from 'expo-local-authentication';

// Badge warna untuk status pembayaran
const STATUS_CONFIG: Record<string, { color: string; bg: string; label: string; icon: string }> = {
  COMPLETED: { color: Colors.success, bg: Colors.successLight, label: 'Lunas', icon: 'checkmark-circle' },
  PENDING: { color: Colors.warning, bg: Colors.warningLight, label: 'Menunggu', icon: 'time' },
  CANCELLED: { color: Colors.error, bg: Colors.errorLight, label: 'Dibatalkan', icon: 'close-circle' },
  RETURN: { color: Colors.info, bg: Colors.infoLight, label: 'Return', icon: 'return-up-back' },
};

const PAYMENT_LABEL: Record<string, string> = {
  CASH: 'Tunai',
  TRANSFER: 'Transfer',
  CREDIT: 'Piutang',
  DEBIT_CARD: 'Kartu Debit',
  QRIS: 'QRIS',
};

interface FilterState {
  search: string;
  status: SaleStatus | '';
  paymentMethod: PaymentMethod | '';
  dateFrom: Date | null;
  dateTo: Date | null;
  sortOrder: 'asc' | 'desc';
}

export const TransactionHistoryScreen: React.FC = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const [activeCustomerId, setActiveCustomerId] = useState<string | undefined>(route.params?.customerId);

  const handleEditTransaction = async (sale: Sale) => {
    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();

      if (hasHardware && isEnrolled) {
        const result = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Autentikasi diperlukan untuk mengedit transaksi',
          fallbackLabel: 'Gunakan PIN/Password',
        });

        if (!result.success) {
          AppToast.error('Akses Ditolak', 'Autentikasi gagal.');
          return;
        }
      }
      
      setShowDetail(false);
      navigation.navigate('EditTransaction', { saleId: sale.id });
    } catch (error) {
      AppToast.error('Error', 'Terjadi kesalahan saat memverifikasi akses.');
    }
  };

  // WS-2 (25 Nov 2026): deep-link dari notifikasi pesanan baru. Dulu efek
  // ini hanya memfilter daftar berdasarkan invoiceNumber — pengguna masih
  // harus mengetuk barisnya sendiri. Sekarang kalau params membawa saleId
  // (dikirim server onNewOrder + polling), langsung buka modal detail
  // penjualan itu. Dijaga ref supaya tidak terbuka ulang setiap kali layar
  // difokuskan kembali (params bertahan di navigator). Kalau saleId tidak
  // ketemu (mis. penjualan sudah dihapus), jatuh ke filter invoice seperti
  // sebelumnya.
  const handledSaleNavRef = useRef<string>('');
  useEffect(() => {
    if (route.params?.customerId) {
      setActiveCustomerId(route.params.customerId);
    }
    const searchParam = route.params?.search || route.params?.invoiceNumber;
    if (searchParam) {
      setSearchInput(searchParam);
      setFilters((prev) => ({ ...prev, search: searchParam }));
      setPendingFilters((prev) => ({ ...prev, search: searchParam }));
    }
    const saleId = route.params?.saleId as string | undefined;
    if (saleId && handledSaleNavRef.current !== `id:${saleId}`) {
      handledSaleNavRef.current = `id:${saleId}`;
      (async () => {
        try {
          const res = await salesService.getSaleById(saleId);
          if (res.success && res.data) {
            openDetail(res.data);
          } else {
            console.warn('[TRANSACTIONS] Penjualan notifikasi tidak ditemukan:', saleId);
          }
        } catch (e) {
          console.warn('[TRANSACTIONS] Gagal membuka penjualan dari notifikasi:', e);
        }
      })();
    }
  }, [route.params?.customerId, route.params?.search, route.params?.invoiceNumber, route.params?.saleId]);

  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  // UI-006: gagal jaringan dulu tampil sebagai "Belum ada transaksi".
  const [loadError, setLoadError] = useState(false);
  // UI-104: teks yang diketik (langsung) vs filter search yang dipakai
  // fetch (debounce 400ms) — tanpa ini tiap huruf memicu fetch + spinner
  // fullscreen sehingga daftar berkedip hilang-muncul.
  const [searchInput, setSearchInput] = useState('');
  // UI-104: sesudah muat pertama berhasil, ganti filter/search tidak lagi
  // menampilkan spinner fullscreen (daftar lama dipertahankan + indikator
  // kecil RefreshControl).
  const hasLoadedRef = useRef(false);

  // Filter states
  const [filters, setFilters] = useState<FilterState>({
    search: '',
    status: '',
    paymentMethod: '',
    dateFrom: null,
    dateTo: null,
    sortOrder: 'desc',
  });
  const [showFilter, setShowFilter] = useState(false);
  const [pendingFilters, setPendingFilters] = useState<FilterState>(filters);

  // Detail modal
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  // UI-006: detail gagal dimuat dulu diam-diam (daftar produk kosong,
  // tombol cetak tetap aktif). detailError menampilkan pesan + retry dan
  // mematikan tombol cetak/bagikan.
  const [detailError, setDetailError] = useState(false);
  const [updatingProof, setUpdatingProof] = useState(false);

  const handleUpdateProof = async (saleId: string, newUrl: string | null) => {
    setUpdatingProof(true);
    try {
      const res = await salesService.updateProof(saleId, newUrl);
      if (res.success && res.data) {
        setSelectedSale((prev) => (prev ? { ...prev, notes: res.data?.notes || '' } : null));
        setSales((prev) =>
          prev.map((s) => (s.id === saleId ? { ...s, notes: res.data?.notes || '' } : s))
        );
        AppToast.success('Berhasil', newUrl ? 'Foto bukti pembayaran tersimpan' : 'Foto bukti dihapus');
      } else {
        AppToast.error('Gagal', res.error || 'Gagal memperbarui bukti');
      }
    } catch (e: any) {
      AppToast.error('Gagal', e?.message || 'Terjadi kesalahan sistem');
    } finally {
      setUpdatingProof(false);
    }
  };


  const fetchSales = useCallback(
    async (pageNum = 1, resetList = true, isSilent = false) => {
      if (!isSilent) {
        if (pageNum === 1) {
          // UI-104: spinner fullscreen hanya di muat pertama; sesudahnya
          // daftar lama dipertahankan + indikator kecil.
          if (resetList && !hasLoadedRef.current) {
            setLoading(true);
          } else {
            setRefreshing(true);
          }
        } else {
          setLoadingMore(true);
        }
      }

      try {
        const res = await salesService.getSales({
          search: filters.search || undefined,
          status: filters.status || undefined,
          paymentMethod: filters.paymentMethod || undefined,
          dateFrom: filters.dateFrom ? toLocalDateString(filters.dateFrom) : undefined,
          dateTo: filters.dateTo ? toLocalDateString(filters.dateTo) : undefined,
          sortOrder: filters.sortOrder,
          customerId: activeCustomerId || undefined,
          page: pageNum,
          limit: 15,
        });

        if (res.success && res.data) {
          const newSales = (res.data as any).sales || res.data;
          setLoadError(false);
          hasLoadedRef.current = true;
          if (resetList || pageNum === 1) {
            setSales(Array.isArray(newSales) ? newSales : []);
          } else {
            setSales((prev) => [...prev, ...(Array.isArray(newSales) ? newSales : [])]);
          }
          const pagination = (res as any).pagination || (res.data as any).pagination;
          if (pagination) {
            setTotalPages(pagination.totalPages || 1);
          }
        } else {
          setLoadError(true);
        }
      } catch (e) {
        console.warn('[TRANSACTIONS] Error:', e);
        setLoadError(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [filters, activeCustomerId]
  );

  // UI-104: debounce pencarian 400ms (pola yang sama dipakai POS).
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((f) => (f.search === searchInput ? f : { ...f, search: searchInput }));
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    fetchSales(1, true);
  }, [filters, activeCustomerId]);

  const lastNotificationTimestamp = useNotificationCenterStore((s) => s.lastNotificationTimestamp);

  useEffect(() => {
    if (lastNotificationTimestamp > 0) {
      // Auto-refresh silent saat notifikasi pesanan/transaksi masuk di background/foreground
      fetchSales(1, false, true);
    }
  }, [lastNotificationTimestamp, fetchSales]);

  useFocusEffect(
    useCallback(() => {
      // Refresh silently when screen comes into focus
      fetchSales(1, false, true);
    }, [fetchSales])
  );

  const onRefresh = () => {
    setPage(1);
    fetchSales(1, false, false);
  };

  const loadMore = () => {
    if (!loadingMore && page < totalPages) {
      const nextPage = page + 1;
      setPage(nextPage);
      fetchSales(nextPage, false);
    }
  };

  const applyFilters = () => {
    setFilters(pendingFilters);
    setShowFilter(false);
  };

  const resetFilters = () => {
    const empty: FilterState = {
      search: '',
      status: '',
      paymentMethod: '',
      dateFrom: null,
      dateTo: null,
      sortOrder: 'desc',
    };
    setSearchInput('');
    setPendingFilters(empty);
    setFilters(empty);
    setShowFilter(false);
  };

  const openDetail = async (sale: Sale) => {
    setSelectedSale(sale);
    setShowDetail(true);
    setLoadingDetail(true);
    setDetailError(false);
    try {
      const res = await salesService.getSaleById(sale.id);
      if (res.success && res.data) {
        setSelectedSale(res.data);
      } else {
        setDetailError(true);
      }
    } catch (e) {
      console.warn('[DETAIL] Error:', e);
      setDetailError(true);
    } finally {
      setLoadingDetail(false);
    }
  };

  const shareInvoice = async (sale: Sale) => {
    try {
      const lines: string[] = [
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `  TB MASDAR UTAMA`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `Invoice : ${sale.invoiceNumber}`,
        `Tanggal : ${new Date(sale.createdAt).toLocaleDateString('id-ID', { timeZone: 'Asia/Makassar' })}`,
        `Kasir   : ${sale.cashier?.name || '-'}`,
        `Pembeli : ${sale.customer?.name || 'Umum'}`,
        `─────────────────────────`,
      ];

      if (sale.saleItems) {
        sale.saleItems.forEach((item) => {
          lines.push(`${item.product.name}`);
          lines.push(`  ${item.quantity} x Rp ${item.unitPrice.toLocaleString('id-ID')} = Rp ${item.subtotal.toLocaleString('id-ID')}`);
        });
      }

      lines.push(`─────────────────────────`);
      lines.push(`Total    : Rp ${sale.totalAmount.toLocaleString('id-ID')}`);
      if (sale.discount > 0) {
        lines.push(`Diskon   : Rp ${sale.discount.toLocaleString('id-ID')}`);
      }
      lines.push(`Grand Total: Rp ${sale.grandTotal.toLocaleString('id-ID')}`);
      lines.push(`Bayar    : Rp ${sale.paidAmount.toLocaleString('id-ID')}`);
      lines.push(`Kembalian: Rp ${sale.changeAmount.toLocaleString('id-ID')}`);
      lines.push(`Metode   : ${PAYMENT_LABEL[sale.paymentMethod] || sale.paymentMethod}`);
      lines.push(`Status   : ${STATUS_CONFIG[sale.status]?.label || sale.status}`);
      lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━━`);
      lines.push(`Terima kasih atas kepercayaan Anda!`);

      await Share.share({
        message: lines.join('\n'),
        title: `Invoice ${sale.invoiceNumber}`,
      });
    } catch (e) {
      AppToast.error('Error', 'Gagal membagikan invoice.');
    }
  };

  const hasActiveFilters =
    filters.search || filters.status || filters.paymentMethod || filters.dateFrom || filters.dateTo;

  const renderSaleCard = ({ item, index }: { item: Sale; index: number }) => {
    let status = STATUS_CONFIG[item.status] || STATUS_CONFIG.PENDING;
    if (item.status === 'COMPLETED' && item.paymentMethod === 'CREDIT' && item.paidAmount < item.grandTotal) {
      status = { ...status, label: 'Piutang', bg: Colors.errorLight, color: Colors.error };
    }
    const isEven = index % 2 === 0;

    return (
      <TouchableOpacity 
        onPress={() => openDetail(item)} 
        activeOpacity={0.7}
        style={[styles.tableRow, isEven && styles.tableRowEven]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Detail transaksi ${item.invoiceNumber}, ${item.customer?.name || 'Umum'}, total Rp ${item.grandTotal.toLocaleString('id-ID')}, status ${status.label}`}
      >
        <Text style={[styles.tableCell, { flex: 1.4 }]} numberOfLines={1}>
          {new Date(item.createdAt || item.saleDate).toLocaleDateString('id-ID', {
            day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'Asia/Makassar',
          })}
        </Text>
        {/* UI-106: nomor invoice dipotong tengah (ellipsizeMode middle)
            supaya ujung tanggal + nomor urut tetap terbaca di 360px. */}
        <Text style={[styles.tableCell, { flex: 2.6, fontWeight: 'bold' }]} numberOfLines={1} ellipsizeMode="middle">
          {item.invoiceNumber}
        </Text>
        <Text style={[styles.tableCell, { flex: 1.9 }]} numberOfLines={1}>
          {item.customer?.name || 'Umum'}
        </Text>
        <Text style={[styles.tableCell, { flex: 2.3, textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {item.grandTotal.toLocaleString('id-ID')}
        </Text>
        <View style={{ flex: 1.8, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.statusBadgeSm, { backgroundColor: status.bg }]}>
            <Text style={[styles.statusTextSm, { color: status.color }]}>{status.label}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      {/* Search + Filter Bar */}
      <View style={styles.searchBar}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={18} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari invoice / pelanggan..."
            placeholderTextColor={Colors.textTertiary}
            value={searchInput}
            onChangeText={setSearchInput}
            returnKeyType="search"
            accessibilityLabel="Cari invoice atau pelanggan"
          />
          {searchInput ? (
            <TouchableOpacity
              onPress={() => { setSearchInput(''); setFilters((f) => ({ ...f, search: '' })); }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
            >
              <Ionicons name="close-circle" size={18} color={Colors.textTertiary} />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity
          style={[styles.filterBtn, hasActiveFilters && styles.filterBtnActive]}
          onPress={() => {
            setPendingFilters(filters);
            setShowFilter(true);
          }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Filter transaksi"
        >
          <Ionicons
            name="options-outline"
            size={20}
            color={hasActiveFilters ? '#fff' : Colors.primaryStart}
          />
        </TouchableOpacity>
      </View>

      {/* Active filter chips */}
      {hasActiveFilters && (
        <View style={styles.activeFilters}>
          <Text style={styles.activeFiltersLabel}>Filter aktif:</Text>
          {filters.status ? (
            <View style={styles.chip}>
              <Text style={styles.chipText}>{STATUS_CONFIG[filters.status]?.label}</Text>
            </View>
          ) : null}
          {filters.paymentMethod ? (
            <View style={styles.chip}>
              <Text style={styles.chipText}>{PAYMENT_LABEL[filters.paymentMethod]}</Text>
            </View>
          ) : null}
          <TouchableOpacity onPress={resetFilters}>
            <Text style={styles.clearFilter}>Hapus semua</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Active Customer Filter */}
      {activeCustomerId && (
        <View style={styles.activeFilters}>
          <Text style={styles.activeFiltersLabel}>Pelanggan Terpilih:</Text>
          <View style={styles.chip}>
            <Text style={styles.chipText}>Satu Pelanggan</Text>
          </View>
          <TouchableOpacity onPress={() => setActiveCustomerId(undefined)}>
            <Text style={styles.clearFilter}>Lihat Semua Pelanggan</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={Colors.primaryStart} />
          <Text style={styles.loadingText}>Memuat transaksi...</Text>
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Header Tabel */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, { flex: 1.4 }]}>Tgl</Text>
            <Text style={[styles.tableHeaderText, { flex: 2.6 }]}>No. Ref</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.9 }]}>Pelanggan</Text>
            <Text style={[styles.tableHeaderText, { flex: 2.3, textAlign: 'right' }]}>Total (Rp)</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.8, textAlign: 'center' }]}>Status</Text>
          </View>
          
          <FlatList
            data={sales}
            keyExtractor={(item) => item.id}
            renderItem={renderSaleCard}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={Colors.primaryStart}
              />
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            
            // Optimasi FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}

            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator size="small" color={Colors.primaryStart} style={{ padding: 16 }} />
              ) : null
            }
            ListEmptyComponent={
              loadError ? (
                <View style={styles.emptyBox}>
                  <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
                  <Text style={styles.emptyTitle}>Gagal memuat transaksi</Text>
                  <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
                  <GradientButton
                    title="Coba Lagi"
                    onPress={() => { setPage(1); fetchSales(1, true); }}
                    size="sm"
                    style={{ marginTop: Spacing.sm }}
                  />
                </View>
              ) : (
                <View style={styles.emptyBox}>
                  <Ionicons name="receipt-outline" size={48} color={Colors.textTertiary} />
                  <Text style={styles.emptyTitle}>Belum ada transaksi</Text>
                  <Text style={styles.emptyDesc}>
                    {hasActiveFilters
                      ? 'Tidak ada transaksi sesuai filter yang dipilih.'
                      : 'Transaksi yang sudah dilakukan akan tampil di sini.'}
                  </Text>
                </View>
              )
            }
          />
        </View>
      )}

      {/* ── FILTER MODAL ── */}
      <Modal visible={showFilter} animationType="slide" transparent onRequestClose={() => setShowFilter(false)}>
        {/* UI-007 (kat. A): tap area gelap menutup sheet filter. */}
        <TouchableWithoutFeedback onPress={() => setShowFilter(false)}>
          <View style={styles.filterOverlay}>
            <TouchableWithoutFeedback>
              <GlassCard padding={0} intensity={70} style={styles.filterSheet}>
            <View style={styles.filterHeader}>
              <Text style={styles.filterTitle}>Filter Transaksi</Text>
              <TouchableOpacity
                onPress={() => setShowFilter(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Tutup filter"
              >
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.filterContent, { flexGrow: 1 }]}>
              {/* Status */}
              <Text style={styles.filterLabel}>Status Transaksi</Text>
              <View style={styles.filterChips}>
                {(['', 'COMPLETED', 'PENDING', 'CANCELLED', 'RETURN'] as const).map((s) => (
                  <TouchableOpacity
                    key={s}
                    style={[
                      styles.filterChip,
                      pendingFilters.status === s && styles.filterChipActive,
                    ]}
                    onPress={() => setPendingFilters((f) => ({ ...f, status: s }))}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        pendingFilters.status === s && styles.filterChipTextActive,
                      ]}
                    >
                      {s === '' ? 'Semua' : STATUS_CONFIG[s]?.label || s}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Metode Pembayaran */}
              <Text style={styles.filterLabel}>Metode Pembayaran</Text>
              <View style={styles.filterChips}>
                {(['', 'CASH', 'TRANSFER', 'CREDIT', 'DEBIT_CARD', 'QRIS'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[
                      styles.filterChip,
                      pendingFilters.paymentMethod === m && styles.filterChipActive,
                    ]}
                    onPress={() => setPendingFilters((f) => ({ ...f, paymentMethod: m }))}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        pendingFilters.paymentMethod === m && styles.filterChipTextActive,
                      ]}
                    >
                      {m === '' ? 'Semua' : PAYMENT_LABEL[m]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Filter Tanggal dengan DatePickerInput */}
              <Text style={styles.filterLabel}>Rentang Waktu</Text>
              <View style={{flexDirection: 'row', gap: 12}}>
                <DatePickerInput 
                  value={pendingFilters.dateFrom} 
                  onChange={(d) => setPendingFilters((f) => ({ ...f, dateFrom: d }))} 
                  placeholder="Dari Tanggal" 
                  style={{flex: 1}} 
                />
                <DatePickerInput 
                  value={pendingFilters.dateTo} 
                  onChange={(d) => setPendingFilters((f) => ({ ...f, dateTo: d }))} 
                  placeholder="Sampai Tanggal" 
                  style={{flex: 1}} 
                />
              </View>

              {/* Urutan Waktu */}
              <Text style={styles.filterLabel}>Urutan Waktu</Text>
              <View style={styles.filterChips}>
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    pendingFilters.sortOrder === 'desc' && styles.filterChipActive,
                  ]}
                  onPress={() => setPendingFilters((f) => ({ ...f, sortOrder: 'desc' }))}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      pendingFilters.sortOrder === 'desc' && styles.filterChipTextActive,
                    ]}
                  >
                    Terbaru
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    pendingFilters.sortOrder === 'asc' && styles.filterChipActive,
                  ]}
                  onPress={() => setPendingFilters((f) => ({ ...f, sortOrder: 'asc' }))}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      pendingFilters.sortOrder === 'asc' && styles.filterChipTextActive,
                    ]}
                  >
                    Terlama
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={styles.filterFooter}>
              <GradientButton title="Reset" onPress={resetFilters} variant="outline" fullWidth />
              <View style={{ height: 8 }} />
              <GradientButton title="Terapkan Filter" onPress={applyFilters} variant="primary" fullWidth />
            </View>
              </GlassCard>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* ── DETAIL / INVOICE MODAL ── */}
      <Modal visible={showDetail} animationType="slide" onRequestClose={() => setShowDetail(false)}>
        <SafeAreaView style={styles.detailContainer}>
          <View style={styles.detailHeader}>
            <TouchableOpacity
              onPress={() => setShowDetail(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kembali ke riwayat"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.detailHeaderTitle}>Detail Transaksi</Text>
            {selectedSale && (
              <TouchableOpacity
                onPress={() => shareInvoicePdf(selectedSale)}
                disabled={detailError}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Bagikan PDF invoice"
              >
                <Ionicons name="share-social-outline" size={24} color={detailError ? Colors.textTertiary : Colors.primaryStart} />
              </TouchableOpacity>
            )}
          </View>

          {loadingDetail ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={Colors.primaryStart} />
            </View>
          ) : detailError ? (
            <View style={styles.emptyBox}>
              <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
              <Text style={styles.emptyTitle}>Gagal memuat detail</Text>
              <Text style={styles.emptyDesc}>Detail transaksi tidak bisa dimuat. Periksa koneksi, lalu coba lagi.</Text>
              <GradientButton
                title="Coba Lagi"
                onPress={() => selectedSale && openDetail(selectedSale)}
                size="sm"
                style={{ marginTop: Spacing.sm }}
              />
            </View>
          ) : selectedSale ? (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.detailContent, { flexGrow: 1 }]}>
              {/* Invoice Info */}
              <GlassCard padding={20} style={styles.invoiceCard} tinted>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, width: '100%' }}>
                  <Text style={styles.invoiceNo}>{selectedSale.invoiceNumber}</Text>
                  
                  <TouchableOpacity 
                    onPress={async () => {
                      await Clipboard.setStringAsync(selectedSale.invoiceNumber);
                      AppToast.success('Tersalin', 'Nomor invoice berhasil disalin ke clipboard.');
                    }}
                    style={{ 
                      padding: 6, 
                      backgroundColor: Colors.primaryStart + '15', 
                      borderRadius: BorderRadius.sm,
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name="copy-outline" size={16} color={Colors.primaryStart} />
                  </TouchableOpacity>
                </View>

                <Text style={styles.invoiceDateBig}>
                  {new Date(selectedSale.createdAt || selectedSale.saleDate).toLocaleDateString('id-ID', {
                    timeZone: 'Asia/Makassar',
                    weekday: 'long',
                    day: '2-digit',
                    month: 'long',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Text>
                <View style={styles.invoiceStatusRow}>
                  {(() => {
                    let s = STATUS_CONFIG[selectedSale.status] || STATUS_CONFIG.PENDING;
                    if (selectedSale.status === 'COMPLETED' && selectedSale.paymentMethod === 'CREDIT' && selectedSale.paidAmount < selectedSale.grandTotal) {
                      s = { ...s, label: 'Piutang', bg: Colors.errorLight, color: Colors.error };
                    }
                    return (
                      <View style={[styles.statusBadge, { backgroundColor: s.bg }]}>
                        <Ionicons name={s.icon as any} size={12} color={s.color} />
                        <Text style={[styles.statusText, { color: s.color }]}>{s.label}</Text>
                      </View>
                    );
                  })()}
                  <Text style={styles.detailPayMethod}>
                    {PAYMENT_LABEL[selectedSale.paymentMethod] || selectedSale.paymentMethod}
                  </Text>
                </View>
              </GlassCard>

              {/* Customer & Cashier */}
              <GlassCard padding={16} style={styles.detailSection}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Pelanggan</Text>
                  <Text style={styles.detailValue}>{selectedSale.customer?.name || 'Umum'}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Kasir</Text>
                  <Text style={styles.detailValue}>{selectedSale.cashier?.name || '-'}</Text>
                </View>
              </GlassCard>

              {/* Items */}
              <Text style={styles.itemsLabel}>Daftar Produk</Text>
              {selectedSale.saleItems?.map((item, idx) => (
                <GlassCard key={item.id || idx} padding={12} style={styles.itemCard}>
                  <View style={styles.itemRow}>
                    <View style={styles.itemInfo}>
                      <Text style={styles.itemName}>{item.product.name}</Text>
                      <Text style={styles.itemCode}>{item.product.code}</Text>
                      <Text style={styles.itemQty}>
                        {item.quantity} × Rp {item.unitPrice.toLocaleString('id-ID')}
                        {item.unit ? ` / ${item.unit.name}` : ''}
                      </Text>
                      {item.discount > 0 && (
                        <Text style={styles.itemDiscount}>
                          Diskon: Rp {item.discount.toLocaleString('id-ID')}
                        </Text>
                      )}
                    </View>
                    <Text style={styles.itemSubtotal}>
                      Rp {item.subtotal.toLocaleString('id-ID')}
                    </Text>
                  </View>
                </GlassCard>
              ))}

              {/* Summary */}
              <GlassCard padding={16} style={styles.summaryCard}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Subtotal</Text>
                  <Text style={styles.detailValue}>
                    Rp {selectedSale.totalAmount.toLocaleString('id-ID')}
                  </Text>
                </View>
                {selectedSale.discount > 0 && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Diskon</Text>
                    <Text style={[styles.detailValue, { color: Colors.error }]}>
                      - Rp {selectedSale.discount.toLocaleString('id-ID')}
                    </Text>
                  </View>
                )}
                {selectedSale.tax > 0 && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Pajak</Text>
                    <Text style={styles.detailValue}>
                      Rp {selectedSale.tax.toLocaleString('id-ID')}
                    </Text>
                  </View>
                )}
                <View style={[styles.detailRow, styles.grandTotalRow]}>
                  <Text style={styles.grandTotalLabel}>Grand Total</Text>
                  <Text style={styles.grandTotalVal}>
                    Rp {selectedSale.grandTotal.toLocaleString('id-ID')}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Bayar</Text>
                  <Text style={styles.detailValue}>
                    Rp {selectedSale.paidAmount.toLocaleString('id-ID')}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Kembalian</Text>
                  <Text style={[styles.detailValue, { color: Colors.success }]}>
                    Rp {selectedSale.changeAmount.toLocaleString('id-ID')}
                  </Text>
                </View>
              </GlassCard>

              {/* Bukti Transfer / Pembayaran & Pengunggahan Setelah Transaksi */}
              {(() => {
                const proofMatch = selectedSale.notes?.match(/\[BUKTI_TF\]:\s*([^\s\]\n]+)/);
                const proofUrl = proofMatch ? proofMatch[1] : null;
                const cleanNotes = (selectedSale.notes || '').replace(/\[BUKTI_TF\]:\s*[^\s\]\n]+/g, '').trim();

                return (
                  <>
                    <GlassCard padding={16} style={{ marginTop: Spacing.md }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm }}>
                        <Text style={{ fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.textSecondary, textTransform: 'uppercase' }}>
                          Bukti Pembayaran / Struk Transfer
                        </Text>
                        {updatingProof && (
                          <ActivityIndicator size="small" color={Colors.primaryStart} />
                        )}
                      </View>

                      <ProofImageUploader
                        label="Foto Bukti Transaksi"
                        imageUrl={proofUrl}
                        folder="proofs_payment"
                        onImageUploaded={(url) => handleUpdateProof(selectedSale.id, url)}
                      />

                    </GlassCard>

                    {cleanNotes ? (
                      <GlassCard padding={12} style={styles.notesCard}>
                        <Text style={styles.notesLabel}>Catatan:</Text>
                        <Text style={styles.notesText}>{cleanNotes}</Text>
                      </GlassCard>
                    ) : null}
                  </>
                );
              })()}


              {/* Share & Print Buttons */}
              <View style={{ marginTop: Spacing.xl, marginBottom: Spacing['3xl'], gap: Spacing.md }}>
                {selectedSale.status !== 'CANCELLED' && selectedSale.status !== 'RETURN' && (
                  <GradientButton
                    title="Edit Transaksi (Butuh Sidik Jari)"
                    onPress={() => handleEditTransaction(selectedSale)}
                    variant="secondary"
                    fullWidth
                    icon={<Ionicons name="create-outline" size={18} color="#fff" />}
                  />
                )}
                <GradientButton
                  title="Cetak Struk / PDF"
                  onPress={() => printInvoice(selectedSale)}
                  disabled={detailError}
                  variant="success"
                  fullWidth
                  icon={<Ionicons name="print-outline" size={18} color="#fff" />}
                />
                <GradientButton
                  title="Bagikan PDF Invoice"
                  onPress={() => shareInvoicePdf(selectedSale)}
                  disabled={detailError}
                  variant="primary"
                  fullWidth
                  icon={<Ionicons name="share-social-outline" size={18} color="#fff" />}
                />
              </View>
            </ScrollView>
          ) : null}
        </SafeAreaView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },  // WS-6: tembus ke AppBackground app-wide
  searchBar: {
    flexDirection: 'row',
    padding: Spacing.lg,
    gap: Spacing.sm,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  searchWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceLight,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    height: 44,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.sm,
  },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.primaryStart,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  activeFilters: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    backgroundColor: Colors.surfaceLight,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  activeFiltersLabel: { fontSize: FontSize.xs, color: Colors.textTertiary },
  chip: {
    backgroundColor: Colors.primaryStart + '18',
    borderRadius: BorderRadius.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: Colors.primaryStart + '30',
  },
  chipText: { fontSize: 11, color: Colors.primaryStart, fontWeight: FontWeight.semibold },
  clearFilter: { fontSize: FontSize.xs, color: Colors.error, fontWeight: FontWeight.semibold },
  tableContainer: { flex: 1 },
  listContent: { paddingBottom: Spacing.xl },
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
    fontSize: 11,
    color: Colors.textPrimary,
  },
  statusBadgeSm: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTextSm: { fontSize: 9, fontWeight: 'bold' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  statusText: { fontSize: 10, fontWeight: FontWeight.bold },
  // WS-6: DIHAPUS — style paymentMethod tidak pernah dipakai (metode bayar
  // ditampilkan lewat chip/filter, bukan style ini).
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 40 },
  loadingText: { color: Colors.textSecondary, fontSize: FontSize.sm },
  emptyBox: { alignItems: 'center', justifyContent: 'center', padding: 48, gap: 12 },
  emptyTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  emptyDesc: { fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center' },
  filterOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: Colors.overlay,
  },
  filterSheet: {
    borderTopLeftRadius: BorderRadius['2xl'],
    borderTopRightRadius: BorderRadius['2xl'],
    overflow: 'hidden',
    maxHeight: '80%',
  },
  filterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.lg,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  filterTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  filterContent: { padding: Spacing.lg },
  filterLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: Spacing.sm,
    marginTop: Spacing.md,
  },
  filterChips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  filterChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterChipActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  filterChipText: { fontSize: FontSize.xs, color: Colors.textSecondary, fontWeight: FontWeight.medium },
  filterChipTextActive: { color: '#fff', fontWeight: FontWeight.bold },
  filterFooter: { padding: Spacing.lg, borderTopWidth: 1, borderColor: Colors.border },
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
  invoiceCard: { alignItems: 'flex-start', gap: 4 },
  invoiceNo: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: Colors.primaryStart },
  invoiceDateBig: { fontSize: FontSize.sm, color: Colors.textSecondary },
  invoiceStatusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: 4 },
  detailPayMethod: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    fontWeight: FontWeight.medium,
  },
  detailSection: { gap: 8 },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  detailLabel: { fontSize: FontSize.sm, color: Colors.textTertiary },
  detailValue: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textPrimary, flex: 1, flexShrink: 1, textAlign: 'right' },
  itemsLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginTop: Spacing.sm,
  },
  itemCard: {},
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  itemInfo: { flex: 1 },
  itemName: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  itemCode: { fontSize: 10, color: Colors.textTertiary, marginTop: 2 },
  itemQty: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4 },
  itemDiscount: { fontSize: FontSize.xs, color: Colors.error, marginTop: 2 },
  itemSubtotal: { fontSize: FontSize.md, fontWeight: FontWeight.bold, color: Colors.success, flexShrink: 1, textAlign: 'right' },
  summaryCard: { gap: 4 },
  grandTotalRow: {
    borderTopWidth: 1,
    borderColor: Colors.border,
    paddingTop: Spacing.sm,
    marginTop: 4,
  },
  grandTotalLabel: { fontSize: FontSize.md, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  grandTotalVal: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: Colors.primaryStart },
  notesCard: {},
  notesLabel: { fontSize: FontSize.xs, color: Colors.textTertiary, fontWeight: FontWeight.bold },
  notesText: { fontSize: FontSize.sm, color: Colors.textPrimary, marginTop: 4 },
});
